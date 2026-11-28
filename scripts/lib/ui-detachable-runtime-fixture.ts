import assert from 'node:assert/strict';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { setUiButtonBehavior } from '../../src/core/ui-button-behaviors';
import { addUiPart, removeUiPart } from '../../src/core/ui-component-parts';
import { insertUiTemplate, readUiTemplate, setUiTemplateChannel, setUiTemplateIcon, setUiTemplateTitle } from '../../src/core/ui-component-templates';
import type { Project, UiComponent } from '../../src/core/model';

export function detachableRuntimeFixture(project: Project) {
  const settings = 'ui:preferences';
  const row = insertUiTemplate(project, settings, 'volumeRow');
  setUiTemplateChannel(project, settings, row.id, 'voiceVolume');
  Object.assign(row, { x: .43, y: .81, width: .54, height: .115 });
  setUiTemplateTitle(project, settings, row.id, '已卸下的标题');
  const rowBefore = readUiTemplate(project, settings, row.id)!;
  const titleId = rowBefore.title!.id, sliderId = rowBefore.slider!.id;
  removeUiPart(project, settings, row.id, 'title');
  assert.equal(readUiTemplate(project, settings, row.id)!.slider?.id, sliderId);

  const pageId = 'qa_parts_page';
  project.ui.customPages.push({ id: pageId, name: '部件装卸', modal: true, background: '#192528', appearance: { clickSoundId: 'qa_sound' }, components: [] });
  project.assets.push({ id: 'qa_sound', kind: 'audio', category: 'sound', name: '页面点击音', path: 'assets/qa-beep.wav' });
  function record(variableId: string): string {
    project.variables.push({ id: variableId, name: variableId, type: 'number', initial: 0, persistent: false });
    const graph = createBlueprintGraph('function', variableId);
    project.blueprints.push(graph);
    const read = blueprintNodeDefaults('getVariable'), add = blueprintNodeDefaults('math'), write = blueprintNodeDefaults('setVariable');
    read.properties.variableId = variableId; Object.assign(add.properties, { operation: 'add', b: 1 }); write.properties.variableId = variableId;
    graph.nodes.push(read, add, write); synchronizeBlueprintSignatures(project);
    assert.equal(connectBlueprintPins(graph, read.id, 'value', add.id, 'a'), undefined);
    assert.equal(connectBlueprintPins(graph, add.id, 'result', write.id, 'value'), undefined);
    assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', write.id, 'exec_in'), undefined);
    return graph.id;
  }
  const strippedClick = record('qa_stripped_click'), activeClick = record('qa_active_click');
  const panelClick = record('qa_panel_click'), frontClick = record('qa_front_click');
  const [activeId, strippedId] = [0, 1].map(index => {
    const root = insertUiTemplate(project, pageId, 'imageButton');
    Object.assign(root, { text: index ? '静音按钮' : '有提示的按钮', x: index ? .55 : .12, y: .2, width: .32, height: .16,
      events: { onClick: index ? strippedClick : activeClick }, tooltip: '原提示', shortcut: 'K_k', clickSoundId: 'qa_sound' });
    if (index) root.skin = { hideText: true };
    setUiTemplateIcon(project, pageId, root.id, 'qa_icon');
    return root.id;
  });
  const removedIconId = readUiTemplate(project, pageId, strippedId)!.icon!.id;
  removeUiPart(project, pageId, strippedId, 'icon');
  const button = (id: string) => readUiTemplate(project, pageId, id)!.button!;
  for (const id of [activeId, strippedId]) for (const feature of ['tooltip', 'sound', 'shortcut'] as const) {
    setUiButtonBehavior(project, button(id), feature, false);
  }
  // A fresh installation inherits page audio and accepts a newly chosen key and hint.
  for (const feature of ['tooltip', 'sound', 'shortcut'] as const) setUiButtonBehavior(project, button(activeId), feature, true);
  Object.assign(button(activeId), { tooltip: '装回的提示', shortcut: 'K_k' });
  let installedButtonId: string | undefined;
  const panels = [0, 1].map(index => {
    const panel: UiComponent = { id: 'qa_panel_' + index, name: index ? '装回点击' : '卸下点击', page: 'custom', kind: 'panel', text: '', x: index ? .55 : .12, y: .48, width: .32, height: .16, style: { background: '#2b5359' } };
    project.ui.customPages.find(item => item.id === pageId)!.components.push(panel);
    const title = addUiPart(project, pageId, panel.id, 'title');
    Object.assign(title, { text: index ? '重新装回的按钮' : '卸掉点击后仍在', x: .24, y: .20, width: .52, height: .58, style: { fontSize: 21, align: 'center' } });
    const icon = addUiPart(project, pageId, panel.id, 'icon');
    icon.assetId = 'qa_icon';
    const original = addUiPart(project, pageId, panel.id, 'button');
    original.events = { onClick: panelClick };
    removeUiPart(project, pageId, panel.id, 'button');
    const kept = { panelId: panel.id, titleId: title.id, iconId: icon.id, removedId: original.id };
    if (!index) return kept;
    const replacement = addUiPart(project, pageId, panel.id, 'button');
    assert.notEqual(replacement.id, original.id);
    installedButtonId = replacement.id;
    Object.assign(replacement, { events: { onClick: panelClick } });
    project.ui.customPages.find(item => item.id === pageId)!.components.push({ id: 'qa_front_button', parentId: panel.id, childLayer: 'foreground', page: 'custom', kind: 'button', text: '更多', x: .77, y: .28, width: .2, height: .46, style: { fontSize: 19 }, events: { onClick: frontClick } });
    return kept;
  });
  assert.ok(installedButtonId);
  const captionHints = captionHintFixture(project, record('qa_caption_clicks'));
  return { pageId, titleId, sliderId, removedIconId, strippedId, activeId, panels, installedButtonId, captionHints };
}

function captionHintFixture(project: Project, click: string) {
  const pageId = 'qa_caption_hints';
  const plain = 'qa_caption_plain', custom = 'qa_caption_custom', legacy = 'qa_caption_legacy', override = 'qa_caption_override';
  const components: UiComponent[] = [];
  function add(id: string, x: number, y: number, label: string, text: string, options: Pick<UiComponent, 'skin' | 'tooltip'> = {}) {
    components.push({ id: id + '_label', page: 'custom', kind: 'text', text: label, x, y: y - .085, width: .34, height: .07 });
    components.push({ id, page: 'custom', kind: 'button', text, x, y, width: .34, height: .12, events: { onClick: click }, ...options });
  }
  add(plain, .1, .29, '移除文字，未设置提示', '这段文字只作按钮标题');
  add(custom, .56, .29, '移除文字，保留独立提示', '带独立提示的标题', { tooltip: '作者填写的悬停说明' });
  // Old buttons have no component flags. Their hidden caption supplied a hint unless an explicit one replaced it.
  add(legacy, .1, .64, '旧按钮，提示沿用隐藏文字', '旧按钮的隐藏文字', { skin: { hideText: true } });
  add(override, .56, .64, '旧按钮，单独设置了提示', '不应出现的旧文字', { skin: { hideText: true }, tooltip: '替换旧文字的独立提示' });
  project.ui.customPages.push({ id: pageId, name: '按钮文字和悬停提示', modal: true, background: '#192528', components });
  for (const id of [plain, custom]) removeUiPart(project, pageId, id, 'title');
  return { pageId, plain, custom, legacy, override };
}
