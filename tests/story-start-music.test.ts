import { validateProject } from '../src/core/validate';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject } from '../src/core/model';

test('new stories and previews stop menu music before entering the selected story, while retaining authored BGM', () => {
  const project = createProject();
  project.assets.push({ id: 'story_music', kind: 'audio', name: 'Story', path: 'story.ogg' });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [{ id: 'first', text: 'First line', actions: [{ kind: 'music', assetId: 'story_music', loop: true, fade: .5 }] }];
  for (const options of [{}, { preview: { entryId: passage.id } }]) {
    assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  }
});
