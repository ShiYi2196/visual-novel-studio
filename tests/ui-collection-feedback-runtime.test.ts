import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type UiComponent } from '../src/core/model';
import { createScreens } from '../src/runtime/screens';
import { uiClickSound, uiHoverSound } from '../src/core/ui-sound';
import { createUiPageMediaRuntime } from '../src/runtime/ui-page-media-runtime';

test('名单反馈保留组件身份，显式静音和覆盖优先于主题默认值', () => {
  const project = createProject();
  project.assets.push(...['default', 'own'].map(id => ({ id, name: id, kind: 'audio' as const, path: `assets/${id}.ogg` })));
  project.ui.clickSoundId = 'default'; project.ui.hoverSoundId = 'default';
  const lists: [UiComponent['kind'], UiComponent['page']][] = [['flowchart', 'flowchart'], ['chapterList', 'chapterSelect'], ['musicTrackList', 'musicRoom'], ['voiceCollection', 'voiceCollection'], ['historyList', 'history']];
  for (const [kind, page] of lists) project.ui.components.push({ id: `list_${kind}`, kind, page, x: 0, y: 0, width: 1, height: 1, text: '', clickSoundId: 'own', hoverSoundId: null });
  const screens = createScreens(project);
  for (const [kind, page] of lists) {
    const component = project.ui.components.find(item => item.id === 'list_' + kind)!;
    assert.equal(uiClickSound(project, component), 'own'); assert.equal(uiHoverSound(project, component), undefined);
    const call = screens.split('\n').find(line => line.includes('use vn_collection(') && line.includes(`"vn_component_list_${kind}"`));
    assert.ok(call?.includes(`audioPage="ui:${page}", audioComponent="list_${kind}"`), call);
    const options = kind === 'flowchart' ? screens.split('\n').find(line => line.startsWith('    vn_flow_options_list_flowchart = ')) : call;
    assert.match(options!, /"hoverSoundPath": None, "clickSoundPath": "assets\/own\.ogg"/);
  }
  assert.equal(screens.match(/^    vn_flow_options_list_flowchart = /gm)?.length, 1);
  assert.doesNotMatch(screens, /vn_ui_page_sound_/);
});

test('按钮反馈走同一播放归属，停用只结束当前持有者，不另建页面音效执行器', () => {
  const runtime = createUiPageMediaRuntime(createProject());
  assert.match(runtime, /vn_audio_play\("vn_ui_feedback"/);
  assert.match(runtime, /vn_audio_stop\("vn_ui_feedback", claim=record\["claim"\]\)/);
  assert.match(runtime, /vn_ui_component_task_alive/);
  assert.doesNotMatch(runtime, /def vn_ui_page_sound/);
});
