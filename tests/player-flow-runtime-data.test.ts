import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, type UiComponent } from '../src/core/model';
import { applyTextScript } from '../src/core/text-script';
import { storyMenuEntries } from '../src/core/story-menu';
import { storyFlowLayout } from '../src/core/story-flow';

function fixture() {
  const project = applyTextScript(createProject(), '#章节：开篇\n旁白：甲\n#章节：相遇\n旁白：乙\n#章节：结尾\n旁白：丙').project;
  const entries = storyMenuEntries(project, 'flowchart');
  const component: UiComponent = { id: 'map', page: 'flowchart', kind: 'flowchart', text: '', x: 0, y: 0, width: 1, height: 1, list: { layout: 'flow' } };
  return { project, entries, component };
}

test('script directories retain chapter location inside hidden dialogue without exporting graph geometry', () => {
  const { project, entries, component } = fixture();
  const [first] = entries, start = project.nodes.find(node => node.id === first.id)!;
  const dialogue = project.nodes.find(node => node.sceneId === start.sceneId && node.kind === 'passage' && node.id !== first.id)!;
  assert.ok(dialogue, 'the first chapter has an unlisted dialogue passage after its start');
  const expected = storyFlowLayout(project, component).locations;
  assert.equal(expected[dialogue.id], first.id);
  for (const layout of [undefined, 'grid'] as const) for (const mode of [undefined, 'script'] as const) {
    component.list = { layout, showProgress: true, ...(mode ? { flowContent: { mode } } : {}) };
  }
});
