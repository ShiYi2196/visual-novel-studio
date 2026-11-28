import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type Project, type UiComponent } from '../src/core/model';
import { addUiObjectPageMedia, insertUiObject } from '../src/core/ui-objects';
import { createScreens } from '../src/runtime/screens';

function addSound(project: Project, pageId: string) {
  const owner = insertUiObject(project, pageId);
  const sound = addUiObjectPageMedia(project, pageId, owner.id, 'sound');
  sound.pageSound = { version: 1, hoverSoundId: 'page_sound', clickSoundId: 'page_sound' };
  sound.active = false;
}

function collectionCall(screens: string, displayId: string) {
  const line = screens.split('\n').find(item => item.includes('use vn_collection(') && item.includes(`, "${displayId}",`));
  assert.ok(line, displayId);
  return line;
}

test('支持音效的列表使用真实组件 ID 动态解析，保留控件显式音效、静音及单份流程数据', () => {
  const project = createProject();
  project.assets.push(...['page_sound', 'own_sound'].map(id => ({ id, name: id, kind: 'audio' as const, path: `assets/${id}.ogg` })));
  const lists: [UiComponent['kind'], UiComponent['page']][] = [['flowchart', 'flowchart'], ['chapterList', 'chapterSelect'], ['musicTrackList', 'musicRoom'], ['voiceCollection', 'voiceCollection'], ['historyList', 'history']];
  for (const [kind, page] of lists) project.ui.components.push({ id: `list_${kind}`, kind, page, x: 0, y: 0, width: 1, height: 1, text: '', ...(kind === 'musicTrackList' ? { clickSoundId: 'own_sound', hoverSoundId: null } : {}) });
  const original = createScreens(project);
  for (const [kind, page] of lists) {
    assert.doesNotMatch(collectionCall(original, `vn_component_list_${kind}`), /vn_ui_page_sound_options\(/);
    addSound(project, 'ui:' + page);
  }
  const screens = createScreens(project);
  for (const [kind, page] of lists) {
    const call = collectionCall(screens, `vn_component_list_${kind}`);
    assert.ok(call.includes('vn_ui_page_sound_options('));
    assert.ok(call.includes(`, "ui:${page}", "list_${kind}"), "vn_component_list_${kind}"`));
  }
  assert.equal(screens.match(/^    vn_flow_options_list_flowchart = /gm)?.length, 1);
  assert.match(collectionCall(screens, 'vn_component_list_flowchart'), /vn_ui_page_sound_options\(vn_flow_options_list_flowchart,/);
  assert.match(collectionCall(screens, 'vn_component_list_musicTrackList'), /"hoverSoundPath": None, "clickSoundPath": "assets\/own_sound\.ogg"/);
});

test('原生语音与子剧情目录、自定义页继续和跳过均按当前页面读取，旧页面保留原调用', () => {
  const project = createProject();
  project.assets.push({ id: 'page_sound', name: '页面音效', kind: 'audio', path: 'assets/page.ogg' });
  project.ui.customPages = [{ id: 'waiting', name: '演出', modal: true, components: [] }];
  const start = project.nodes[0];
  assert.ok(start.kind === 'start');
  const node = { sceneId: start.sceneId, x: 0, y: 0 };
  project.nodes.push({ ...node, kind: 'call', id: 'side_story', name: '子剧情', target: 'return_side', next: start.next }, { ...node, kind: 'return', id: 'return_side', name: '返回' });
  start.next = 'side_story';
  const original = createScreens(project);
  assert.match(collectionCall(original, 'vn_voice_collection'), /\{"favoritesOnly": True\}, "vn_voice_collection"/);
  assert.match(collectionCall(original, 'vn_flow_native'), /globals\(\)\["vn_flow_options_:native-flow"\], "vn_flow_native"/);
  assert.doesNotMatch(original, /textbutton "(?:继续|跳过)"[^\n]*vn_ui_page_sound_path\("waiting"/);
  for (const pageId of ['ui:voiceCollection', 'ui:flowchart', 'waiting']) addSound(project, pageId);
  const screens = createScreens(project);
  assert.match(collectionCall(screens, 'vn_voice_collection'), /vn_ui_page_sound_options\(\{"favoritesOnly": True\}, "ui:voiceCollection"\)/);
  assert.match(collectionCall(screens, 'vn_flow_native'), /vn_ui_page_sound_options\(globals\(\)\["vn_flow_options_:native-flow"\], "ui:flowchart"\)/);
  for (const caption of ['继续', '跳过']) {
    const button = screens.split('\n').find(line => line.includes(`textbutton "${caption}" action Function(vn_ui_close_page, "waiting"`));
    assert.ok(button?.includes('hover_sound vn_ui_page_sound_path("waiting", "hoverSound") activate_sound vn_ui_page_sound_path("waiting", "clickSound")'));
  }
});
