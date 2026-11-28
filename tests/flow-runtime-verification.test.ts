import assert from 'node:assert/strict';
import test from 'node:test';
import { recordFlowNativeResult } from '../scripts/lib/flow-runtime-verification';

test('native assertion totals count Ren’Py test statements but not Python instrumentation', () => {
  const source = `init -5 python:
    def trace():
        assert something()
testsuite global:
    before testcase:
        assert screen "main_menu"
    testcase child:
        assert eval (True)
testcase independent:
    python:
        assert some_invariant()
    assert not screen "say"
label start:
    python:
        assert True`;
  const result = (count: number) => ({ code: 0, log: `Test cases: 2 | 2 passed\nAssertions: ${count} | ${count} passed` });
  const report: Record<string, unknown> = {};
  recordFlowNativeResult(report, source, result(3), 2);
  assert.equal(report.expectedAssertions, 3);
  assert.throws(() => recordFlowNativeResult({}, source, result(2), 2), /all authored native assertions must execute/);
});
