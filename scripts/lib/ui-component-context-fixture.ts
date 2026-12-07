import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { createProject, type CustomUiPage, type Project, type UiComponent } from '../../src/core/model';
import { uiComponentContextProjectFormat } from '../../src/core/project-format';
import { baseConfirmationInterface } from '../../src/core/ui-confirmation-schema';
import { updateUiButtonClickPlan } from '../../src/core/ui-click-steps-authoring';
import { placeSystemUiPrefab } from '../../src/core/ui-system-prefab-placement';
import { resolveUiControllerPage } from '../../src/core/ui-controller-routes';

export const contextFixtureIds = {
  dialogue: 'context_dialogue', history: 'context_history', settings: 'context_settings', targets: 'context_targets',
  mixed: 'context_mixed', collections: 'context_collections', hub: 'context_hub', confirm: 'context_confirm', choice: 'context_choice', slots: 'context_slots',
  parent: 'context_history_parent', empty: 'context_empty_parent', locked: 'context_locked_parent', occupied: 'context_occupied_parent',
} as const;

const component = (id: string, kind: UiComponent['kind'], patch: Partial<UiComponent> = {}): UiComponent => ({
  id, kind, page: 'custom', name: id, text: '', x: .08, y: .12, width: .84, height: .16, ...patch,
});
const page = (id: string, name: string, components: UiComponent[] = []): CustomUiPage => ({ id, name, modal: false, background: '#16252c', components });
const owner = (id: string, patch: Partial<UiComponent> = {}) => component(id, 'panel', { objectRoot: true, x: 0, y: 0, width: 1, height: 1, ...patch });
const presenter = (id: string, role: string) => owner(id, { scriptBehaviors: [{ id: id + '_mount', graphId: '', event: 'show', inputs: {}, builtin: { type: 'systemPresenter', version: 1, fields: { role } } }] });

export function uiComponentContextFixture(name: string, runtime = false): Project {
  const project = createProject(name);
  project.id = 'ui_component_context_fixture';
  project.schemaVersion = uiComponentContextProjectFormat;
  project.ui.customPages.push(
    page(contextFixtureIds.dialogue, '自由对白布局'),
    page(contextFixtureIds.history, '自由历史布局', [owner(contextFixtureIds.parent)]),
    page(contextFixtureIds.settings, '自由设置布局'),
    page(contextFixtureIds.targets, '目标安全检查', [owner(contextFixtureIds.empty), owner(contextFixtureIds.locked, { editor: { locked: true } }), owner(contextFixtureIds.occupied), component('context_occupied_text', 'text', { objectId: contextFixtureIds.occupied, x: 0, y: 0, width: 1, height: 1, text: '已有内容不可被覆盖' })]),
    page(contextFixtureIds.mixed, '任意页面的上下文', [
      component('context_mixed_caption', 'text', { text: '全局资料可用 · 请求控件等待真实会话', height: .08, style: { fontSize: 24 } }),
      component('context_mixed_settings', 'preference', { name: '音乐音量', text: '音乐音量', preference: 'musicVolume', y: .25, height: .1 }),
      component('context_mixed_history', 'historyList', { name: '历史记录', y: .4, height: .35 }),
      component('context_mixed_speaker', 'text', { binding: 'speaker', y: .1 }),
      component('context_mixed_words', 'text', { binding: 'dialogue', y: .2 }),
      component('context_mixed_choices', 'choiceList', { y: .3 }),
      component('context_mixed_slots', 'saveSlots', { y: .4 }),
      component('context_mixed_keyboard', 'keyboard', { y: .5 }),
      component('context_mixed_chapter', 'chapterTitle', { y: .6 }),
      component('context_mixed_message', 'text', { propertyControls: { text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'content', binding: 'confirmation' } } } }, y: .7, height: .05 }),
      component('context_mixed_advance', 'button', { text: '继续当前对白', action: 'advanceDialogue', y: .83, width: .26, height: .09 }),
      component('context_mixed_yes', 'button', { text: '确认本次请求', action: 'confirmYes', x: .37, y: .83, width: .26, height: .09 }),
      component('context_mixed_close', 'button', { text: '关闭资料', action: 'return', x: .66, y: .83, width: .26, height: .09 }),
    ]),
  );
  if (!runtime) return project;
  placeSystemUiPrefab(project, 'say', contextFixtureIds.dialogue);
  placeSystemUiPrefab(project, 'history', contextFixtureIds.history, { parentId: contextFixtureIds.parent });
  placeSystemUiPrefab(project, 'preferences', contextFixtureIds.settings);
  project.assets.push({ id: 'context_picture', name: '普通页画廊图片', kind: 'image', path: 'assets/context-picture.png', width: 320, height: 180 },
    { id: 'context_music', name: '普通页音乐试听', kind: 'audio', path: 'assets/context-tone.wav' });
  project.ui.customPages.push(page(contextFixtureIds.collections, '普通页面的画廊和音乐', [
    component('context_collection_caption', 'text', { text: '自由布局中的画廊与音乐', y: .06, height: .08 }),
    component('context_gallery', 'galleryGrid', { x: .06, y: .2, width: .42, height: .5, list: { columns: 1, rows: 1, assetIds: ['context_picture'] } }),
    component('context_music_list', 'musicTrackList', { x: .54, y: .2, width: .4, height: .5, list: { columns: 1, rows: 1, assetIds: ['context_music'] } }),
    component('context_collections_close', 'button', { text: '关闭资料', action: 'return', y: .83, height: .09 }),
  ]));
  project.ui.customPages.push(page(contextFixtureIds.hub, '剧情调用桌', [
    component('context_recall', 'button', { text: '使用自由页面播放剧情', y: .28 }),
    component('context_hub_leave', 'button', { text: '关闭调用桌', action: 'return', y: .55 }),
  ]));
  project.variables.push({ id: 'context_returned', name: '返回次数', type: 'number', initial: 0, persistent: false }, { id: 'context_visited', name: '分支访问', type: 'number', initial: 0, persistent: false });
  const sceneId = project.scenes[0].id, placement = { sceneId, x: 0, y: 0 };
  project.entryId = 'context_intro';
  project.nodes = [
    { ...placement, id: 'context_intro', kind: 'passage', name: '起点', lines: [{ id: 'context_intro_line', text: '上下文验收起点。', actions: [] }], next: 'context_end' },
    { ...placement, id: 'context_called', kind: 'passage', name: '自由布局对白', lines: [{ id: 'context_first', text: '无系统用途的页面正在显示真实对白。', actions: [] }, { id: 'context_second', text: '第二句仍属于同一次剧情调用。', actions: [] }], next: 'context_branch' },
    { ...placement, id: 'context_branch', kind: 'choice', name: '真实选项', prompt: '选择下一步', choices: [{ id: 'context_accept', text: '完成验证', target: 'context_mark' }, { id: 'context_cancel', text: '跳过验证', target: 'context_return' }] },
    { ...placement, id: 'context_mark', kind: 'set', name: '记录选择', variableId: 'context_visited', operation: 'add', value: 1, next: 'context_return' },
    { ...placement, id: 'context_return', kind: 'return', name: '返回调用桌' },
    { ...placement, id: 'context_end', kind: 'end', name: '结束' },
  ];
  updateUiButtonClickPlan(project, contextFixtureIds.hub, 'context_recall', plan => { plan.steps = [
    { id: 'context_play', kind: 'playStory', mode: 'call', nodeId: 'context_called', dialoguePageId: contextFixtureIds.dialogue },
    { id: 'context_done', kind: 'setVariable', variableId: 'context_returned', value: { version: 1, type: 'number', base: { kind: 'variable', variableId: 'context_returned' }, modifiers: [{ id: 'context_return_increment', kind: 'number', operation: 'add', value: 1 }] } },
  ]; });
  const confirmation = page(contextFixtureIds.confirm, '同页确认请求', [
    presenter('context_confirm_role', 'messageBox'),
    component('context_confirm_text', 'text', { propertyControls: { text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'content', binding: 'confirmation' } } } }, y: .24, height: .16 }),
    component('context_confirm_yes', 'button', { text: '确认本次请求', action: 'confirmYes', y: .5, width: .36, height: .12 }),
    component('context_confirm_no', 'button', { text: '取消本次请求', action: 'confirmNo', x: .56, y: .5, width: .36, height: .12 }),
  ]);
  confirmation.modal = true;
  confirmation.opening = { presentation: 'overlay', wait: true, input: 'block', closeOnEscape: true };
  project.ui.customPages.push(confirmation,
    page(contextFixtureIds.choice, '真实选择请求', [presenter('context_choice_role', 'choice'), component('context_choice_list', 'choiceList', { y: .28, height: .45 })]),
    page(contextFixtureIds.slots, '真实存读档请求', [presenter('context_slots_role', 'save'), component('context_slots_list', 'saveSlots', { y: .2, height: .6, list: { columns: 2, rows: 1, pageCount: 2 } })]),
  );
  project.ui.systemPageDefaults = { choice: contextFixtureIds.choice, save: contextFixtureIds.slots, messageBox: contextFixtureIds.confirm };
  project.ui.pageInterfaces = { ...project.ui.pageInterfaces, [contextFixtureIds.confirm]: baseConfirmationInterface() };
  assert.equal(project.ui.customPages.find(item => item.id === contextFixtureIds.dialogue)!.components.some(item => item.scriptBehaviors?.some(mount => mount.builtin?.type === 'systemPresenter')), false);
  return project;
}

export async function writeUiComponentContextAssets(directory: string) {
  const assets = path.join(directory, 'assets');
  await fs.mkdir(assets, { recursive: true });
  const image = new PNG({ width: 320, height: 180 });
  for (let offset = 0; offset < image.data.length; offset += 4) image.data.set([36, 155, 185, 255], offset);
  await fs.writeFile(path.join(assets, 'context-picture.png'), PNG.sync.write(image));
  const rate = 16000, samples = rate * 6, wave = Buffer.alloc(44 + samples * 2);
  wave.write('RIFF'); wave.writeUInt32LE(wave.length - 8, 4); wave.write('WAVEfmt ', 8); wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20); wave.writeUInt16LE(1, 22); wave.writeUInt32LE(rate, 24); wave.writeUInt32LE(rate * 2, 28);
  wave.writeUInt16LE(2, 32); wave.writeUInt16LE(16, 34); wave.write('data', 36); wave.writeUInt32LE(samples * 2, 40);
  for (let sample = 0; sample < samples; sample++) wave.writeInt16LE(Math.round(1200 * Math.sin(sample * Math.PI * 2 * 392 / rate)), 44 + sample * 2);
  await fs.writeFile(path.join(assets, 'context-tone.wav'), wave);
}

export function contextDialogueAdvanceId(project: Project) {
  const page = project.ui.customPages.find(item => item.id === contextFixtureIds.dialogue)!;
  const projected = resolveUiControllerPage(project, page.components, page.id);
  const button = projected.components.find(item => item.kind === 'button' && item.action === 'advanceDialogue');
  assert.ok(button, '跨页对话布局必须有真实的继续对白按钮');
  return button.id;
}
