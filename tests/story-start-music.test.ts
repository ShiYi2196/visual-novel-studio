import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject } from '../src/core/model';
import { compileProject } from '../src/runtime/compiler';

test('new stories and previews stop menu music before entering the selected story, while retaining authored BGM', () => {
  const project = createProject();
  project.assets.push({ id: 'story_music', kind: 'audio', name: 'Story', path: 'story.ogg' });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [{ id: 'first', text: 'First line', actions: [{ kind: 'music', assetId: 'story_music', loop: true, fade: .5 }] }];
  for (const options of [{}, { preview: { entryId: passage.id } }]) {
    const built = compileProject(project, options);
    assert.deepEqual(built.diagnostics.filter(issue => issue.severity === 'error'), []);
    const start = built.files['game/story.rpy'].split('label start:')[1].split('\nlabel ')[0];
    assert.match(start, /\$ vn_flow_start_game\(\)\n    \$ vn_bp_async_clear\(\)\n    \$ vn_ui_clear_pages\(\)\n    \$ vn_audio_source_reset\(\)\n    stop music fadeout 0\n/);
    assert.ok(start.indexOf('stop music fadeout 0') < start.indexOf('call vn_new_game_initialize'));
    assert.match(built.files['game/story.rpy'], /vn_audio_story_play\("music", "story\.ogg", True, 0\.5\)/);
  }
});
