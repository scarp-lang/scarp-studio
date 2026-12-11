import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const fixtureUrl = name => new URL('../qa/compiler-v008-alpha2/' + name, import.meta.url);
const fixturePath = name => fileURLToPath(fixtureUrl(name));
const read = name => readFile(fixtureUrl(name));
const pin = JSON.parse(await read('release.json'));

if (process.platform !== 'linux' || process.arch !== 'x64' || process.argv.length !== 3) {
  throw new Error('Usage (Linux x64): node scripts/check-compiler-v008-alpha2.mjs /path/to/scarp');
}

function expectedReleaseUrls(p) {
  const base = 'https://github.com/scarp-lang/scarp/releases';
  assert.match(p.tag, /^v0\.0\.8-alpha\.2$/);
  assert.match(p.sourceSha, /^[0-9a-f]{40}$/);
  assert.equal(p.releaseUrl, `${base}/tag/${p.tag}`);
  assert.equal(p.windowsX64Zip.url,
    `${base}/download/${p.tag}/scarp-${p.tag.slice(1)}-x86_64-pc-windows-msvc.zip`);
  assert.equal(p.linuxX64.archiveUrl,
    `${base}/download/${p.tag}/scarp-${p.tag.slice(1)}-x86_64-unknown-linux-gnu.tar.gz`);
}
expectedReleaseUrls(pin);

const nativeSource = await readFile(new URL('../src-tauri/src/compiler_discovery.rs', import.meta.url), 'utf8');
const downloadSection = nativeSource.slice(nativeSource.indexOf('pub fn scarp_download_page'));
const nativeWindows = /#\[cfg\(all\(windows, target_arch = "x86_64"\)\)\]\s*const RELEASES: &str = "([^"]+)";/.exec(downloadSection);
const nativeOther = /#\[cfg\(not\(all\(windows, target_arch = "x86_64"\)\)\)\]\s*const RELEASES: &str = "([^"]+)";/.exec(downloadSection);
assert.equal(nativeWindows?.[1], pin.windowsX64Zip.url);
assert.equal(nativeOther?.[1], pin.releaseUrl);
const job = await readFile(new URL('../.github/workflows/compiler-v008-alpha2-consumer.yml', import.meta.url), 'utf8');
assert.ok(job.includes(pin.linuxX64.archiveUrl) && job.includes(pin.linuxX64.archiveSha256),
  'The separate Linux consumer job must verify the same archive');


const binary = resolve(process.argv[2]);
const hash = createHash('sha256').update(await readFile(binary)).digest('hex');
assert.equal(hash, pin.linuxX64.executableSha256, 'Refusing to execute an unpinned compiler');
function run(args) {
  const r = spawnSync(binary, args, { maxBuffer: 256 * 1024, timeout: 15_000 });
  if (r.error) throw r.error;
  assert.equal(r.signal, null);
  return r;
}
function checkSuccess(result, expected) {
  assert.equal(result.status, 0, result.stderr.toString());
  assert.equal(result.stderr.length, 0);
  assert.deepEqual(result.stdout, expected);
}
const diagnostic = '--diagnostic-format=json';
checkSuccess(run(['--version']), Buffer.from('scarp ' + pin.tag.slice(1) + '\n'));
checkSuccess(run(['verify', diagnostic, '--', fixturePath('numerical.srp')]), Buffer.alloc(0));
checkSuccess(run(['exec', '--max-steps', '200000', '--max-prints', '1000',
  diagnostic, '--', fixturePath('numerical.srp')]), await read('numerical.stdout'));

const invalid = run(['verify', diagnostic, '--', fixturePath('invalid.srp')]);
assert.equal(invalid.status, 1);
assert.equal(invalid.stdout.length, 0, 'Verify must not execute the invalid fixture');
const error = JSON.parse(invalid.stderr.toString('utf8'));
assert.equal(error.schema_version, 1);
assert.equal(error.code, 'E0010');
assert.equal(error.span_encoding, 'utf-8-bytes');
assert.equal(error.column_encoding, 'unicode-scalar');
assert.equal(error.position_base, 1);
assert.deepEqual(error.primary.start, { line: 2, column: 7 });
assert.deepEqual(error.primary.end, { line: 2, column: 19 });
const [start, end] = error.primary.span;
assert.equal((await read('invalid.srp')).subarray(start, end).toString('utf8'), 'missing_name');
console.log(pin.tag + ': pinned manual download targets, real Linux Verify/Run, exact numerical output and UTF-8 diagnostics passed');
