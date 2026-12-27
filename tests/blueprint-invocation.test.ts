import test from 'node:test';
import { defaultPageParts } from '../scripts/lib/default-page-parts';
import assert from 'node:assert/strict';
import { createBlueprintInvocationFixture } from '../scripts/lib/blueprint-invocation-fixture';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';

const click = (componentId: string): UiPreviewEvent => ({ kind: 'click', componentId });
const advance = (seconds: number): UiPreviewEvent => ({ kind: 'advance', seconds });
function fixture() {
  const f = createBlueprintInvocationFixture(), before = structuredClone(f.project);
  const sample = (events: UiPreviewEvent[]) => {
    const state = previewUiLogic(f.project, f.root.components, f.root.id, {}, events, { timed: true });
    assert.deepEqual(f.project, before); return state;
  };
  return { ...f, sample };
}

for (const kind of ['snapshot', 'cache', 'loop']) {
  test('preview isolates overlapping module ' + kind + ' invocations', () => {
    const f = fixture(), events = [click('invoke_' + kind + '_a'), advance(.1), click('invoke_' + kind + '_b')];
    const middle = f.sample(events);
    assert.equal(middle.variables.done_a, 0); assert.equal(middle.variables.done_b, 1);
    assert.equal(middle.variables[kind + '_b'], kind === 'loop' ? 1 : 22);
    const final = f.sample([...events, advance(1.2)]);
    assert.equal(final.variables[kind + '_a'], kind === 'loop' ? 6 : 11);
    assert.equal(final.variables.done_a, 1); assert.equal(final.variables.ready, 2);
    assert.equal(final.incomplete, false);
  });
}

test('preview keeps each module page result until that invocation resumes', () => {
  const f = fixture();
  const state = f.sample([click('invoke_page_a'), click(defaultPageParts(f.childA).closeInput.id), advance(.1), click('invoke_page_b'), click(defaultPageParts(f.childB).closeInput.id), advance(1)]);
  assert.equal(state.variables.page_a, 'A'); assert.equal(state.variables.page_b, 'B');
  assert.equal(state.variables.done_a, 1); assert.equal(state.variables.done_b, 1);
  assert.equal(state.incomplete, false);
});
