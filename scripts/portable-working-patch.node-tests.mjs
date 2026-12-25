import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createPortablePatch, MAX_PATCH_SOURCE_UNITS } from '../src/model/portableWorkingPatch.ts';

const testRoot = fileURLToPath(new URL('../', import.meta.url));
function ready(filename, saved, working) {
  const patch = createPortablePatch(filename, saved, working);
  assert.equal(patch.status, 'ready', JSON.stringify(patch));
  assert.equal(patch.bytes, Buffer.byteLength(patch.text, 'utf8'));
  return patch.text;
}

test('unchanged and unsupported files produce no partial patch', () => {
  assert.equal(createPortablePatch('A.srp', 'same', 'same').status, 'clean');
  for (const name of ['file.txt', 'x\tY.srp', 'x\nY.srp', 'x\u2028Y.srp', 'x'.repeat(193) + '.srp']) {
    assert.equal(createPortablePatch(name, 'before', 'after').status, 'limited');
  }
  for (const bad of ['a\rb', 'a\u0000b', '\ud800', '\udc00']) {
    assert.equal(createPortablePatch('A.srp', 'old', bad).status, 'limited');
  }
  assert.equal(createPortablePatch('A.srp', 'old', 'x'.repeat(MAX_PATCH_SOURCE_UNITS + 1)).status, 'limited');
  assert.equal(createPortablePatch('A.srp', '⭐'.repeat(60_000), '🌙'.repeat(41_000)).status, 'limited');
});

test('patch retains important bytes and includes only a basename', () => {
  const before = '\uFEFFfirst\r\nold\r\ntail';
  const after = '\uFEFFfirst\r\nnew\r\ntail';
  const txt = ready('C:\\private-workspace\\other\\Hello Ω.srp', before, after);
  assert.ok(!txt.includes('private-workspace') && !txt.includes('other\\'));
  assert.ok(txt.includes('Hello \\316\\251.srp'));
  assert.ok(txt.includes(' \uFEFFfirst\r\n-old\r\n+new\r\n tail\n\\ No newline at end of file\n'));
});

test('context is bounded for a small change far into a larger source', () => {
  const rows = Array.from({ length: 250 }, (_, ix) => 'line ' + ix + '\n');
  const working = [...rows];
  working[180] = 'replacement\n';
  const txt = ready('A.srp', rows.join(''), working.join(''));
  assert.ok(txt.includes('@@ -178,7 +178,7 @@'));
  assert.ok(!txt.includes('line 0\n') && !txt.includes('line 249\n'));
});

test('Git exact round-trip and reverse on disposable fixture files', () => {
  const folder = mkdtempSync(join(testRoot, 'working-patch-git-fixture-'));
  const cases = [
    ['newlines.srp', 'old\n', 'new\n'],
    ['unicode Ω with space.srp', '\uFEFFα\r\nfirst\nlast', '\uFEFFΩ\r\nfirst\nlast!\n'],
    ['insert-empty.srp', '', 'first\n'],
    ['remove-all.srp', 'first\n', ''],
    ['only-eof-srp.srp', 'same', 'same\n'],
    ['crlf-only.srp', 'first\r\nold\r\nlast\r\n', 'first\r\nnew\r\nlast\r\n'],
    ['distant-edits.srp', 'a\nb\nc\nd\ne\nf\ng\nh\ni\n', 'A\nb\nc\nd\ne\nf\ng\nh\nI\n'],
  ];
  for (const [i, [name, before, after]] of cases.entries()) {
    const dir = join(folder, String(i));
    mkdirSync(dir);
    const file = join(dir, name);
    const diff = join(dir, 'input.patch');
    writeFileSync(file, before, 'utf8');
    writeFileSync(diff, ready(name, before, after), 'utf8');
    const apply = (...options) => {
      const run = spawnSync('git', ['-c', 'core.autocrlf=false', 'apply', '--whitespace=nowarn', ...options, diff],
        { cwd: dir, encoding: 'utf8', windowsHide: true, timeout: 5000 });
      assert.equal(run.status, 0, name + ': ' + (run.stderr || run.error));
    };
    apply('--check');
    apply();
    assert.deepEqual(readFileSync(file), Buffer.from(after, 'utf8'), name);
    apply('--reverse', '--check');
    apply('--reverse');
    assert.deepEqual(readFileSync(file), Buffer.from(before, 'utf8'), name);
  }
});

test('Working Changes explicitly prepares a current, unsaved snapshot and only downloads on action', () => {
  const panel = readFileSync(new URL('../src/components/WorkingChangesPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /snapshot\.revision === document\.revision/);
  assert.match(panel, /snapshot\.savedContent === document\.savedContent/);
  assert.match(panel, /onClick=\{preparePatch\}>Prepare exact patch/);
  assert.match(panel, /onClick=\{downloadPatch\}>Download \.patch/);
  assert.match(panel, /new Blob\(\[patch\.text\]/);
  assert.doesNotMatch(panel, /navigator\.clipboard|writeTextFile|invoke\(/);
});
