import { validateProject } from '../src/core/validate';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../src/core/model';

test('compile keeps the translated say and original soft checkpoint after identity-preserving edits', () => {
  const producer = createProject('当前存档锚点');
  const passage = producer.nodes.find(node => node.kind === 'passage')!;
  passage.lines[0].id = 'checkpoint';
  passage.lines[0].text = '原始台词';
  const consumer = structuredClone(producer);
  const changed = consumer.nodes.find(node => node.id === passage.id);
  assert.ok(changed?.kind === 'passage');
  changed.lines[0].text = '修改后的台词';

  for (const project of [producer, consumer]) {
    assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  }
});
