import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizeProblemTriage as triage } from '../src/model/problemTriage.ts';

const problem = (id, kind, message, location, target = null, help = null) =>
  ({ id, kind, message, location, target, help, code: null });
const first = problem('a', 'test', 'test first', 'first.srp', { kind: 'test' });
const unknown = problem('b', 'compiler', 'compile issue', '/outside.srp', null, 'check Δ');
const last = problem('c', 'test', 'test last', 'last.srp', { kind: 'test' });
const rows = Object.freeze([first, unknown, last]);

test('groups in stable order, preserving order inside each kind', () => {
  const result = triage(rows, 'all', '', false, false);
  assert.deepEqual(result.groups.map(group => [group.kind, group.rows]), [['compiler', [unknown]], ['test', [first, last]]]);
  assert.deepEqual([result.shown, result.compiler, result.tests, result.navigable], [3, 1, 2, 2]);
});
test('composes kind, text and source availability without treating paths as targets', () => {
  assert.equal(triage(rows, 'compiler', 'OUTSIDE', true, false).shown, 0);
  assert.equal(triage(rows, 'compiler', ' CHECK δ ', false, false).shown, 1);
  assert.deepEqual(triage(rows, 'test', 'LAST', true, false).groups[0].rows, [last]);
});
test('historical upstream problems never surface as navigable groups', () => {
  assert.deepEqual(triage(rows, 'all', '', false, true), {groups: [], shown: 0, compiler: 0, tests: 0, navigable: 0});
});
test('empty, no-match, and capped query behave deterministically', () => {
  assert.equal(triage([], 'all', '', false, false).shown, 0);
  assert.deepEqual(triage(rows, 'all', 'missing', false, false).groups, []);
  assert.equal(triage(rows, 'all', ' '.repeat(155) + 'last ' + 'extra', false, false).shown, 1);
});
