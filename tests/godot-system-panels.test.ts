import assert from 'node:assert/strict';
import test from 'node:test';
import { gameRuntimeSlotId } from '../src/core/game-runtime';
import { createProject, type Project, type UiComponent } from '../src/core/model';
import { pageAndBindingFormat } from '../src/core/project-format';
import { buildManagedUiList } from '../src/core/ui-managed-list-build';
import { addUiSystemPresenter } from '../src/core/ui-system-presenter-authoring';
import { compileGodotStory } from '../src/runtime/godot-story';

function button(id: string, page: UiComponent['page'], action: UiComponent['action']): UiComponent {
  return { id, page, kind: 'button', action, text: id, x: .2, y: .3, width: .3, height: .1 };
}

function fixture(mode: 'scroll' | 'pages' = 'scroll') {
  const project = createProject('节目录音');
  project.characters.push({ id: 'pilot', name: '船长', color: '#fe9288', expressions: [] });
  project.assets.push({ id: 'clip', kind: 'audio', category: 'voice', name: '试听', path: 'assets/clip.wav' });
  const host: UiComponent = { page: 'voiceSettings', kind: 'panel', id: 'mixer', objectRoot: true,
    text: '', x: .1, y: .2, width: .8, height: .6 };
  const parts = buildManagedUiList(project, host, 'voice', [
    { narrator: true }, { characterId: 'pilot', sampleAssetId: 'clip' },
  ], { mode, rows: 1 });
  const mount = host.scriptBehaviors![0];
  const list = mount.builtin!.list!;
  project.ui.pages = { main: { layout: 'custom' }, preferences: { layout: 'custom' }, voiceSettings: { layout: 'custom' } };
  project.ui.components.push(button('start', 'main', 'start'), button('setup', 'main', 'preferences'),
    button('audio', 'preferences', 'voiceSettings'), button('about', 'preferences', 'staff'), button('back', 'preferences', 'return'),
    button('parent', 'voiceSettings', 'preferences'), host, ...parts);
  project.schemaVersion = pageAndBindingFormat(project);
  return { project, mount, list };
}

function compile(project: Project, release = false) {
  const result = compileGodotStory(project, { flowStart: 'launch', blueprintDebug: !release }, 'menu');
  assert.deepEqual(result.diagnostics, []);
  return result;
}

test('系统页只按实际入口收录，设置中的角色音量与制作人员在试玩和发布共用同一名单', () => {
  const { project, list } = fixture();
  const original = structuredClone(project);
  for (const release of [false, true]) {
    const { book, media } = compile(project, release);
    const page = book.voiceSettingsPage;
    assert.ok(page && 'layers' in page && page.voiceParts);
    assert.ok(book.staffPage?.layers.length);
    assert.ok(media.has('clip'));
    const part = (index: number, key: 'slider' | 'activate' | 'label') => list.items[index].row!.parts[list.slots[key]!];
    assert.equal(page.controls[part(0, 'slider')].identity, gameRuntimeSlotId('characterVolume'));
    assert.equal(page.controls[part(1, 'slider')].identity, gameRuntimeSlotId('characterVolume', 'pilot'));
    assert.equal(page.layers.find(layer => layer.id === part(1, 'label'))?.text, '船长');
    assert.equal(page.layers.find(layer => layer.id === part(0, 'activate'))?.button?.disabled, true);
    assert.equal(page.layers.find(layer => layer.id === part(1, 'activate'))?.button?.action, 'voiceSample');
    assert.equal(page.voiceParts[part(1, 'activate')].speakerId, 'pilot');
    assert.equal(page.voiceParts[part(1, 'activate')].assetId, 'clip');
    assert.equal(page.layers.find(layer => layer.id === list.chrome.stop)?.button?.action, 'voiceSampleStop');
    assert.equal(page.layers.find(layer => layer.id === 'parent')?.button?.action, 'preferences');
    assert.ok(!page.layers.some(layer => [list.chrome.previousPage, list.chrome.nextPage, list.chrome.pageLabel, list.slots.slider, list.slots.activate].includes(layer.id)));
    assert.equal(Object.keys(page.controls).length, 2);
  }
  assert.deepEqual(project, original);
  const { book, media } = compileGodotStory(project, { entryId: project.nodes.find(node => node.kind === 'passage')!.id }, 'direct');
  assert.equal(book.staffPage, undefined);
  assert.equal(book.voiceSettingsPage, undefined);
  assert.equal(media.has('clip'), false);
});

test('分页名单保留所有角色和翻页部件，第二页样音不会因为开局不可见而丢失', () => {
  const { project, list } = fixture('pages');
  const { book, media } = compile(project);
  const page = book.voiceSettingsPage;
  assert.ok(page && 'layers' in page && page.voiceParts);
  for (const [position, item] of list.items.entries()) {
    for (const slot of ['activate', 'slider', 'label'] as const) {
      const data: { page?: number; pages: number } = page.voiceParts[item.row!.parts[list.slots[slot]!]];
      assert.equal(data.page, position);
      assert.equal(data.pages, 2);
    }
  }
  assert.equal(page.voiceParts[list.chrome.pageLabel!].pageLabel, true);
  assert.equal(page.layers.find(layer => layer.id === list.chrome.pageLabel)?.fitCaption, true);
  assert.equal(page.layers.find(layer => layer.id === list.chrome.nextPage)?.button?.action, 'nextPage');
  assert.equal(media.has('clip'), true);
});

test('角色音量按页面外观加载底图，透明底图及隐藏角色均不引用资源', () => {
  const { project, list } = fixture();
  project.assets.push({ id: 'desk', kind: 'image', name: '调音台', path: 'assets/desk.png' });
  project.ui.pages!.voiceSettings = { layout: 'custom', backgroundId: 'desk', backgroundOpacity: .5, background: '#334455' };
  const { book, media } = compile(project);
  const page = book.voiceSettingsPage;
  assert.ok(page && 'layers' in page);
  assert.equal(page.backgroundId, 'desk');
  assert.equal(page.background, '#334455');
  assert.equal(page.backgroundOpacity, .5);
  assert.ok(media.has('desk'));
  project.ui.pages!.voiceSettings.backgroundOpacity = 0;
  project.ui.components.find(item => item.id === list.items[1].row!.rootId)!.visible = false;
  const hidden = compile(project);
  assert.equal(hidden.media.has('desk'), false);
  assert.equal(hidden.media.has('clip'), false);
});

test('停用名单不保留试听资源，失效入口给出精确来源，不能误进其他系统页', () => {
  const { project, mount } = fixture();
  mount.enabled = false;
  assert.equal(compile(project).media.has('clip'), false);
  mount.enabled = true;
  project.ui.disabledPages = ['voiceSettings', 'staff'];
  project.ui.components.push(button('credits', 'main', 'staff'));
  const { book, media, warnings } = compile(project);
  assert.equal(book.voiceSettingsPage, undefined);
  assert.equal(book.staffPage, undefined);
  assert.equal(media.has('clip'), false);
  assert.equal(book.title!.items.find(layer => layer.id === 'credits')?.action, 'unsupported');
  for (const componentId of ['audio', 'about', 'credits']) {
    assert.ok(warnings.some(issue => issue.code === 'preview.godot.systemPanel' && issue.ui?.componentId === componentId));
  }
  project.ui.disabledPages = [];
  project.ui.systemPageDefaults = { voiceSettings: 'removed' };
  assert.equal(compile(project).book.voiceSettingsPage, undefined);
});

test('直接进入对白也能打开自定义系统用途的角色音量，与页面名称无关', () => {
  const project = createProject('声音');
  project.ui.pages = { say: { layout: 'custom' } };
  project.ui.components.push(button('open', 'say', 'voiceSettings'), { id: 'body', page: 'say', kind: 'text',
    binding: 'dialogue', text: '', x: .1, y: .75, width: .8, height: .2 });
  const host: UiComponent = { id: 'host', page: 'custom', kind: 'panel', objectRoot: true, text: '', x: 0, y: 0, width: 1, height: 1 };
  project.ui.customPages.push({ id: 'studio', name: '混音台', modal: true, components: [host] });
  addUiSystemPresenter(project, 'studio', host.id, 'voiceSettings', true);
  project.ui.systemPageDefaults = { voiceSettings: 'studio' };
  project.schemaVersion = pageAndBindingFormat(project);
  const { book, diagnostics } = compileGodotStory(project, { entryId: project.nodes.find(node => node.kind === 'passage')!.id }, 'direct');
  assert.deepEqual(diagnostics, []);
  assert.equal(book.title, undefined);
  assert.equal(book.voiceSettingsPage?.pageId, 'studio');
  assert.equal(book.ui.dialogue?.layers.find(layer => layer.id === 'open')?.button?.action, 'voiceSettings');
});
