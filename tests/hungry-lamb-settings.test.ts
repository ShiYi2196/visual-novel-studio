import assert from 'node:assert/strict';
import test from 'node:test';
import { migrateBundledUiObjects } from '../scripts/lib/bundled-ui-objects';
import { applyHungryLambSettings } from '../scripts/lib/hungry-lamb-settings';
import type { HungryLambAssetLoader } from '../scripts/lib/hungry-lamb-source';
import { shareablePages } from '../src/core/extension-authoring';
import { createProject, type Asset, type UiComponent } from '../src/core/model';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { nativePreferencePreview } from '../src/core/ui-native-preview';

function fixture() {
  const project = createProject('系统设定对照'), sources = new Map<string, Asset>();
  project.width = 1920; project.height = 1080;
  const load: HungryLambAssetLoader = async (root, relative, category) => {
    const key = `${root}/${relative}`, cached = sources.get(key);
    if (cached) return cached;
    const id = `lamb_asset_${sources.size}`, kind = category === 'sound' ? 'audio' : category === 'font' ? 'font' : 'image';
    const asset: Asset = { id, name: relative, category, kind, path: `assets/${id}.${kind === 'audio' ? 'ogg' : kind === 'font' ? 'otf' : 'png'}` };
    sources.set(key, asset); project.assets.push(asset);
    return asset;
  };
  return { project, sources, load };
}

function findControl(controls: UiComponent[], id: string) {
  const result = controls.find(control => control.id === id);
  assert.ok(result, id);
  return result;
}

test('系统设定的八条滑杆、六个二选一按钮和分辨率都使用实际玩家设置', async () => {
  const { project, load, sources } = fixture();
  const unrelated: UiComponent = { id: 'my_story_caption', kind: 'text', page: 'say', text: '正文', x: 0, y: 0, width: 1, height: .1 };
  project.ui.components.push(unrelated);
  const story = structuredClone(project.nodes);
  await applyHungryLambSettings(project, load);
  const controls = project.ui.components.filter(control => control.page === 'preferences');
  const get = (key: string) => findControl(controls, `hl_settings_${key}`);
  const sliders = controls.filter(control => control.kind === 'preference');
  assert.deepEqual(sliders.map(slider => slider.preference), ['textSpeed', 'autoForwardTime', 'dialogueOpacity', 'masterVolume', 'musicVolume', 'soundVolume', 'ambientVolume', 'voiceVolume']);
  assert.deepEqual(sliders.filter(slider => slider.slider?.reverse).map(slider => slider.preference), ['autoForwardTime', 'dialogueOpacity']);
  const track = sources.get('sprites/Settings/sys_progressbar_bg.png'), thumb = sources.get('sprites/Settings/sys_progressbar_button_click.png');
  assert.ok(track && thumb);
  assert.ok(sliders.every(slider => slider.slider?.trackId === track.id && slider.slider?.thumb?.pressed === thumb.id));
  assert.equal(controls.filter(control => control.id.startsWith('hl_settings_ink_')).length, 13);
  assert.deepEqual(controls.filter(control => control.action === 'setPlayerPreference').map(control => [control.preference, control.preferenceValue]),
    [['fullscreen', true], ['fullscreen', false], ['skipAll', false], ['skipAll', true], ['voiceSustain', false], ['voiceSustain', true]]);
  assert.deepEqual([get('language_value').kind, get('language_value').text, get('voice_language_value').kind, get('voice_language_value').text], ['text', '简体中文', 'text', '作品原声']);
  assert.deepEqual(get('resolution').selector?.options?.map(option => option.value), ['1920x1080', '1600x900', '1280x720', '640x360']);
  assert.equal(get('resolution').preference, 'windowSize');
  assert.deepEqual(project.nodes, story);
  assert.ok(project.ui.components.includes(unrelated));
});

test('设置、可滚动历史与确认框转为对象控制器后保留各自的动作和数据', async () => {
  const { project, load, sources } = fixture();
  await applyHungryLambSettings(project, load);
  const migrated = migrateBundledUiObjects(project);
  const page = (name: UiComponent['page']) => {
    const result = resolveUiControllerPage(migrated, migrated.ui.components.filter(control => control.page === name), `ui:${name}`);
    assert.deepEqual(result.problems, []);
    return (id: string) => findControl(result.components, id);
  };
  const settings = page('preferences'), history = page('history'), confirm = page('messageBox');
  assert.deepEqual(['reset', 'title', 'quit', 'return'].map(key => settings(`hl_settings_nav_${key}`).action), ['resetPreferences', 'mainMenu', 'quit', 'return']);
  assert.equal(settings('hl_settings_characters').action, 'voiceSettings');
  assert.equal(settings('hl_settings_opacity').preference, 'dialogueOpacity');
  assert.deepEqual([settings('hl_settings_skip_all').action, settings('hl_settings_skip_all').preference, settings('hl_settings_skip_all').preferenceValue], ['setPlayerPreference', 'skipAll', true]);
  const list = history('hl_history_items');
  assert.equal(list.kind, 'historyList');
  assert.equal(list.list?.historyLayout, 'columns');
  assert.ok(list.list?.historyScrollbar?.trackId && list.list.voiceReplaySkin?.idle);
  assert.equal(history('hl_history_return').action, 'return');
  assert.equal(confirm('hl_confirm_prompt').binding, 'confirmation');
  assert.deepEqual(['sure', 'cancel'].map(key => confirm(`hl_confirm_${key}`).action), ['confirmYes', 'confirmNo']);
  for (const key of ['sure', 'cancel']) for (const state of ['normal', 'click']) {
    assert.ok(sources.has(`sprite/Assets/Sprite/smallwindow_button_${key}_${state}_1.asset`));
  }
});

test('角色音量入口打开原生列表，不把样品角色或空壳页面放入扩展', async () => {
  const { project, load } = fixture();
  project.characters.push({ id: 'sample_actor', name: '样品角色', color: '#ffffff', expressions: [] });
  await applyHungryLambSettings(project, load);
  assert.equal(project.ui.pages?.voiceSettings?.layout, 'native');
  assert.ok(project.ui.pages?.voiceSettings?.backgroundId);
  assert.ok(!project.ui.components.some(control => control.page === 'voiceSettings' || control.preferenceCharacterId));
  const slots = shareablePages(project).map(page => page.slot);
  assert.ok(['preferences', 'history', 'messageBox'].every(slot => slots.some(offered => offered === slot)));
  assert.ok(!slots.includes('voiceSettings'));
  for (const count of [0, 9]) {
    project.characters = Array.from({ length: count }, (_, index) => ({ id: `recipient_${index}`, name: `接收作品角色${index}`, color: '#ffffff', expressions: [] }));
    const native = nativePreferencePreview(project, 'ui:voiceSettings', []);
    assert.ok(native);
    assert.deepEqual(native.components.filter(part => part.preference === 'characterVolume').map(part => [part.preferenceCharacterId, part.text]),
      [...project.characters.map(character => [character.id, character.name]), [undefined, '旁白及其他']]);
    assert.ok(native.components.some(part => part.action === 'return' && part.text === '返回设置'));
  }
});

test('确认素材缺失时不留下已替换到一半的页面', async () => {
  const { project, load } = fixture();
  project.ui.components.push({ id: 'old_buttons', page: 'messageBox', kind: 'text', text: '原提示', x: 0, y: 0, width: 1, height: 1 });
  const previous = structuredClone(project.ui);
  await assert.rejects(() => applyHungryLambSettings(project, (root, relative, category) => {
    if (relative.endsWith('smallwindow_button_cancel_click_1.asset')) throw new Error('缺少取消状态图');
    return load(root, relative, category);
  }), /缺少取消状态图/);
  assert.deepEqual(project.ui, previous);
});
