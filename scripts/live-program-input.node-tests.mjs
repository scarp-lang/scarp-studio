import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  appendLiveOutput, awaitOrderedLiveResult, canCloseLiveInput, queueLiveReply, INITIAL_LIVE_TRANSCRIPT, liveReplyLines, remainingLiveReply, supportsLiveScarpProbe,
} from '../src/model/liveProgramInput.ts';

test('explicit blank Send and UTF-8 replies do not alter text', () => {
  assert.deepEqual(liveReplyLines(''), ['']);
  assert.deepEqual(liveReplyLines('  नमस्ते 😀  '), ['  नमस्ते 😀  ']);
});
test('multiline lines preserve blank replies, order and CRLF normalization', () => {
  assert.deepEqual(liveReplyLines('one\r\n\r\nlast\r\n'), ['one', '', 'last']);
  assert.deepEqual(liveReplyLines('one\n\n'), ['one', '']);
  const original = ['first', '', ''];
  assert.deepEqual(liveReplyLines(remainingLiveReply(original, 1)), original.slice(1));
});
test('bounded UTF-8 validation accounts for the native LF per line', () => {
  assert.deepEqual(liveReplyLines('a'.repeat(4095)), ['a'.repeat(4095)]);
  assert.throws(() => liveReplyLines('a'.repeat(4096)), /4096 UTF-8 bytes/);
  assert.throws(() => liveReplyLines('😀'.repeat(1024)), /4096 UTF-8 bytes/);
  assert.throws(() => liveReplyLines('\uD800'), /surrogate/);
  assert.throws(() => liveReplyLines('a\rb'), /carriage return/);
  assert.throws(() => liveReplyLines('a\0b'), /NUL/);
  assert.throws(() => liveReplyLines('\n'.repeat(257)), /size limit/);
});
test('partial stdout stays intact across chunks and stderr is distinguishable', () => {
  let t = appendLiveOutput(INITIAL_LIVE_TRANSCRIPT, 'stdout', 'Enter a ');
  t = appendLiveOutput(t, 'stdout', 'number: ');
  assert.equal(t.text, 'Enter a number: ');
  t = appendLiveOutput(t, 'stderr', 'Warning');
  t = appendLiveOutput(t, 'stdout', '7');
  assert.equal(t.text, 'Enter a number: \n[stderr] Warning\n[stdout] 7');
});
test('transcript cap does not split a surrogate pair and ignores subsequent chunks', () => {
  const text = 'x'.repeat(128 * 1024 - 1) + '😀';
  const bounded = appendLiveOutput(INITIAL_LIVE_TRANSCRIPT, 'stdout', text);
  assert.equal(bounded.truncated, true);
  assert(!bounded.text.endsWith('\uD83D'));
  assert.equal(appendLiveOutput(bounded, 'stdout', 'too late'), bounded);
});
test('only exact verified native probe enables default live runs', () => {
  const supported = 'Scarp 0.0.8-alpha.8 - exec and static verify available';
  assert(supportsLiveScarpProbe(supported));
  for (const probe of [supported.replace('alpha.8','alpha.7'),supported.replace('alpha.8','alpha.9'), supported + ' extra','0.0.8-alpha.8']) {
    assert.equal(supportsLiveScarpProbe(probe), false);
  }
});
test('source wiring fences run identity and waits for ordered terminal channel event', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url),'utf8');
  const ipc = readFileSync(new URL('../src/services/compiler.ts', import.meta.url),'utf8');
  assert.match(app,/mode === 'exec' && !preferPreloadedInput && !promptInputMode && stdinText === ''/);
  assert.match(app,/activeLiveRun\.current !== run \|\| event\.runId !== run\.id \|\| run\.final/);
  assert.match(app,/sendInteractiveScarpLine\(run\.id, line\)/);
  assert.match(app,/remainingLiveReply\(lines, result\.accepted\)/);
  assert.match(app,/event\.nativeEvent\.isComposing/);
  assert.match(ipc,/new Channel<InteractiveScarpEvent>/);
  assert.match(ipc,/awaitOrderedLiveResult/);
  assert.match(ipc,/scarp_stop_interactive/);
});

const defer = () => {
  let resolve, reject;
  const promise = new Promise((a,b) => { resolve=a; reject=b; });
  return { promise,resolve,reject };
};
const current = () => ({ ready:true, inputClosed:false, sending:false, stopping:false, final:null });
test('invoke completion can arrive first without dropping ordered late stdout or finished', async () => {
  const c = { onmessage() {} }, ready = defer(), seen = [];
  const runId = 'test-current';
  const result = { runId, status:'completed' };
  const p = awaitOrderedLiveResult(runId, c, () => ready.promise, e => seen.push(e.kind), 100);
  const listener = c.onmessage;
  c.onmessage({ runId:'test-old', kind:'output', text:'stale' });
  ready.resolve(result);
  await Promise.resolve();
  c.onmessage({ runId, kind:'output', text:'answer' });
  c.onmessage({ runId, kind:'finished', result:{...result,runId:'test-old'} });
  c.onmessage({ runId, kind:'finished', result });
  listener({ runId, kind:'output', text:'after terminal' });
  assert.deepEqual(await p, result);
  assert.deepEqual(seen, ['output','finished']);
  c.onmessage({ runId, kind:'ready' });
  assert.deepEqual(seen, ['output','finished']);
});
test('ordered finish arriving before invoke is retained but invoke rejection remains failure', async () => {
  const c = { onmessage() {} }, q = defer();
  const result = { runId:'ordered-run', status:'completed' };
  const wait = awaitOrderedLiveResult(result.runId, c, () => q.promise, () => {}, 100);
  c.onmessage({ runId:result.runId, kind:'finished', result });
  q.resolve(result);
  assert.equal(await wait,result);
  const c2 = { onmessage() {} }, seen=[];
  await assert.rejects(awaitOrderedLiveResult(result.runId,c2,async()=>{throw new Error('native validation failed');}, e=>seen.push(e)), /native validation failed/);
  c2.onmessage({runId:result.runId,kind:'ready'});
  assert.equal(seen.length,0);
});
test('missing or mismatched terminal event times out and detaches', async () => {
  const c={onmessage() {}}, seen=[];
  await assert.rejects(awaitOrderedLiveResult('r',c,async()=>({runId:'r'}),e=>seen.push(e),1), /ordered output event/);
  c.onmessage({runId:'r',kind:'output'});
  assert.equal(seen.length,0);
  await assert.rejects(awaitOrderedLiveResult('r',c,async()=>({runId:'other'}),()=>{}), /did not match/);
});
test('rapid Send claims the queue once; failed multiline retains exact unsent suffix', async () => {
  const r=current(), first=defer(), calls=[];
  const lines=['एक','', 'last',''];
  const write=(line)=>{calls.push(line); if(calls.length===1)return first.promise;return Promise.reject(new Error('native queue full'));};
  const a=queueLiveReply(r,lines,()=>true,write,()=>{});
  assert.equal(r.sending,true);
  assert.equal(canCloseLiveInput(r,''),false);
  assert.equal(await queueLiveReply(r,lines,()=>true,write,()=>{}),null);
  first.resolve();
  const result=await a;
  assert.deepEqual(calls,['एक','']);
  assert.equal(r.sending,false);
  assert.equal(result.accepted,1);
  assert.match(result.error.message,/queue full/);
  assert.deepEqual(liveReplyLines(remainingLiveReply(lines,result.accepted)), lines.slice(1));
});
test('Stop flips fence while write is active: only accepted prior line can survive', async () => {
  const r=current(), gate=defer(),calls=[];
  assert.equal(canCloseLiveInput(r,'draft'),false);
  assert.equal(canCloseLiveInput(r,''),true);
  const run=queueLiveReply(r,['first','next'],()=>true,line=>{calls.push(line);return gate.promise;},()=>{});
  r.stopping=true;gate.resolve();
  assert.equal((await run).accepted,1);
  assert.deepEqual(calls,['first']);
  assert.equal(canCloseLiveInput(r,''),false);
  r.stopping=false;r.inputClosed=true;
  assert.equal(canCloseLiveInput(r,''),false);
  assert.equal(await queueLiveReply(r,['next'],()=>true,()=>assert.fail('EOF cannot write'),()=>{}),null);
});
test('replaced session cannot start or continue queued replies', async () => {
  const r=current(), gate=defer(), got=[];
  let active=true;
  const a=queueLiveReply(r,['first','old'],()=>active,line=>{got.push(line);return gate.promise;},()=>{});
  active=false;gate.resolve();
  assert.equal((await a).accepted,1);
  assert.deepEqual(got,['first']);
  assert.equal(await queueLiveReply(r,['old'],()=>active,()=>assert.fail(),()=>{}),null);
});
test('composer retains accessible naming, clear controls and narrow/dark-compatible source styles', () => {
 const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
 const css=readFileSync(new URL('../src/styles.css',import.meta.url),'utf8');
 assert.match(app,/aria-label="Live program input"/);
 assert.match(app,/htmlFor="scarp-live-reply"/);
 assert.match(app,/aria-describedby="scarp-live-reply-help"/);
 assert.match(app,/liveView\.ready.*readOnly=.*liveView\.sending/);
 assert.match(app,/canCloseLiveInput\(run, liveReply\)/);
 assert.match(css,/\.compiler-live-controls .*flex-wrap: wrap/);
 assert.match(css,/\.compiler-live-input textarea .*width: 100%; min-width: 0/);
 assert.match(css,/\.compiler-live-controls button:focus-visible .*var\(--accent\)/);
});
