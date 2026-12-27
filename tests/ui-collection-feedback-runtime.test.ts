import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type UiComponent } from '../src/core/model';
import { uiClickSound, uiHoverSound } from '../src/core/ui-sound';

test('名单反馈保留组件身份，显式静音和覆盖优先于主题默认值', () => {
  const project = createProject();
  project.assets.push(...['default', 'own'].map(id => ({ id, name: id, kind: 'audio' as const, path: `assets/${id}.ogg` })));
  project.ui.clickSoundId = 'default'; project.ui.hoverSoundId = 'default';
  const lists: [UiComponent['kind'], UiComponent['page']][] = [['flowchart', 'flowchart'], ['chapterList', 'chapterSelect'], ['musicTrackList', 'musicRoom'], ['voiceCollection', 'voiceCollection'], ['historyList', 'history']];
  for (const [kind, page] of lists) project.ui.components.push({ id: `list_${kind}`, kind, page, x: 0, y: 0, width: 1, height: 1, text: '', clickSoundId: 'own', hoverSoundId: null });
  for (const [kind, page] of lists) {
    const component = project.ui.components.find(item => item.id === 'list_' + kind)!;
    assert.equal(uiClickSound(project, component), 'own'); assert.equal(uiHoverSound(project, component), undefined);
  }
});
