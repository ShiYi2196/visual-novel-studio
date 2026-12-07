import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createProject, type BlueprintGraph, type BlueprintNode, type CustomUiPage, type Project, type UiComponent, type UiPageParameter } from '../../src/core/model';
import { latestProjectFormat } from '../../src/core/project-format';
import { baseConfirmationInterface, confirmationMessageParameter, defaultConfirmationPageId, systemConfirmationKeys } from '../../src/core/ui-confirmation';
import { buildUiConfirmationLayout } from '../../src/core/ui-confirmation-layout';
import { createUiEventGraph } from '../../src/core/ui-logic';
import { insertUiObjectRecipe } from '../../src/core/ui-object-recipes';
import { uiPageOpeningPresets } from '../../src/core/ui-page-opening';
import { activityAudio, activityTone } from './confirmation-activity-fixture';
import { addUiAnimationTrack, createUiAnimationClip } from '../../src/core/ui-animation-clips';
import { addUiObjectComponent, addUiObjectInputReceiver, insertUiObject } from '../../src/core/ui-objects';

export const openingLine = '集市开门了。';
export const resumedLine = '确认结束，回到同一段剧情。';
export const guardedMessage = '要花掉十二枚代币购买船票吗？';
export const graphMessage = '领取灯塔通行证吗？';
export const longConfirmation = '这次操作会更换所有未保存的选择。请先核对船票、时间与目的地。\n'.repeat(32).trim();
export const confirmationAsset = 'qa_ticket_icon';
export const routeMessages = { quit: '要离开集市吗？', mainMenu: '要放下这一章返回标题吗？', overwriteSave: '要覆盖这份航海记录吗？', deleteSave: '要删除这份航海记录吗？', loadSave: '要读取航海记录吗？', resetPreferences: '要复原港口设置吗？' };
export const purchaseFields: UiPageParameter[] = [
  { id: 'title', name: '标题文字', dataType: 'string', direction: 'input', required: false, defaultValue: '港口售票处' },
  { id: 'icon', name: '提示图标', dataType: 'asset', direction: 'input', required: false, defaultValue: confirmationAsset },
  { id: 'price', name: '票价', dataType: 'number', direction: 'input', required: true, defaultValue: 7 },
  { id: 'window_transform', name: '窗口变换', dataType: 'uiTransform', direction: 'input', required: false, defaultValue: {} },
  { id: 'cancel_caption', name: '取消文字', dataType: 'string', direction: 'input', required: false, defaultValue: '取消' },
];

export function confirmationParts(components: UiComponent[]) {
  const root = (name: string) => { const found = components.find(component => component.objectRoot && component.name === name); assert.ok(found, `确认框缺少对象：${name}`); return found; };
  const member = (owner: UiComponent, kind: UiComponent['kind']) => { const found = components.find(component => component.objectId === owner.id && component.kind === kind); assert.ok(found, `${owner.name} 缺少 ${kind} 组件`); return found; };
  const backdrop = root('全屏遮罩'), window = root('弹窗窗口'), caption = root('提示文字'), yes = root('确定按钮'), no = root('取消按钮');
  assert.ok(!backdrop.parentId && !window.parentId && [caption, yes, no].every(item => item.parentId === window.id));
  assert.ok(window.width > 0 && window.height > 0, '弹窗窗口应有可见面积');
  if (!window.controller) {
    assert.equal(member(yes, 'button').action, 'confirmYes');
    assert.equal(member(no, 'button').action, 'confirmNo');
    assert.equal(member(caption, 'text').propertyControls?.text?.stack?.base.kind, 'pageInput');
  }
  return { backdrop, window, caption, yes, no, message: member(caption, 'text'), backdropImage: member(backdrop, 'image'), windowImage: member(window, 'image'),
    yesClick: member(yes, 'button'), noClick: member(no, 'button'), yesLabel: member(yes, 'text'), noLabel: member(no, 'text'), yesImage: member(yes, 'image'), noImage: member(no, 'image') };
}

function addDialog(project: Project, id: string, name: string, color: string, preset: 'slide' | 'scale') {
  const layout = buildUiConfirmationLayout({ pageId: id, makeId: role => `${id}_${role}`, colors: { background: color, accent: '#458373' } });
  const page: CustomUiPage = { id, name, modal: true, opening: { ...uiPageOpeningPresets.dialog.value }, components: layout.components,
    dialogMotion: { preset, duration: .65, windowId: layout.windowRootId } };
  project.ui.customPages.push(page);
  const parts = confirmationParts(page.components);
  return { ...parts, page, id, name, color };
}

function node(graph: BlueprintGraph, type: BlueprintNode['type'], properties: BlueprintNode['properties'] = {}) {
  const result = blueprintNodeDefaults(type, graph.nodes.length);
  Object.assign(result.properties, properties);
  graph.nodes.push(result);
  return result;
}

export function createConfirmationFixture() {
  const project = createProject('港口售票处 · 确认框验收', { confirmationLayout: true });
  project.id = 'qa_confirmation_pages'; project.schemaVersion = latestProjectFormat; project.width = 1280; project.height = 720;
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  project.assets.push({ id: confirmationAsset, name: '船票图标', kind: 'image', category: 'ui', path: 'assets/ticket.png', width: 32, height: 32 });
  const standard = confirmationParts(project.ui.components.filter(component => component.page === 'messageBox'));
  project.ui.background = '#648298';
  project.ui.pages = { ...project.ui.pages, main: { layout: 'native', background: '#3d6278' } };
  project.ui.menuShortcutPage = 'pause';
  const danger = addDialog(project, 'qa_danger', '危险操作确认框', '#853e50', 'slide');
  const purchase = addDialog(project, 'qa_ticket', '购票确认框', '#275b53', 'scale');
  const ordinary: CustomUiPage = { id: 'qa_ordinary', name: '不是确认框的独立页面', modal: true, components: [], opening: { ...uiPageOpeningPresets.page.value } };
  project.ui.customPages.push(ordinary);
  project.ui.pageInterfaces = { ...project.ui.pageInterfaces,
    [defaultConfirmationPageId]: { ...baseConfirmationInterface(), inputs: [confirmationMessageParameter(), { ...purchaseFields[0] }], outputs: baseConfirmationInterface().outputs },
    [danger.id]: { version: 1, inputs: [confirmationMessageParameter()], outputs: [] },
    [purchase.id]: { version: 1, inputs: [confirmationMessageParameter(), ...structuredClone(purchaseFields)], outputs: [{ id: 'remember', name: '不再提示', dataType: 'boolean', direction: 'output', required: false, defaultValue: false }] },
  };
  purchase.window.transformInput = { pageId: purchase.id, parameterId: 'window_transform' };
  const content = purchase.page.components;
  const addDisplay = (id: string, kind: 'image' | 'text', horizontal: number, width: number) => {
    const display: UiComponent = { id: 'qa_ticket_' + id, page: 'custom', name: id, kind, parentId: purchase.window.id, x: horizontal, y: .03, width, height: .15,
      text: '', ...(kind === 'text' ? { style: { align: 'center', fontSize: 16 } } : {}) };
    content.push(display); return display;
  };
  const title = addDisplay('title_field', 'text', .08, .48), price = addDisplay('price_field', 'text', .6, .19), icon = addDisplay('icon_field', 'image', .82, .1);
  purchase.window.controller ??= { version: 1, routes: [] };
  purchase.window.controller!.routes.push({ kind: 'pageInput', pageId: purchase.id, parameterId: 'title', property: 'text', targetId: title.id },
    { kind: 'pageInput', pageId: purchase.id, parameterId: 'price', property: 'text', targetId: price.id }, { kind: 'pageInput', pageId: purchase.id, parameterId: 'icon', property: 'asset', targetId: icon.id },
    { kind: 'pageInput', pageId: purchase.id, parameterId: 'cancel_caption', property: 'text', targetId: purchase.noLabel.id });
  const receipt = insertUiObject(project, purchase.id, undefined, { name: '记录本次选择', parentId: purchase.window.id, x: .32, y: .48, width: .36, height: .16 });
  const remember = addUiObjectInputReceiver(project, purchase.id, receipt.id, 'preferenceChoice');
  purchase.window.controller!.routes.push({ kind: 'pageOutput', pageId: purchase.id, parameterId: 'remember', targetId: remember.id });
  const routePages = { quit: danger.id, mainMenu: danger.id, overwriteSave: purchase.id, deleteSave: danger.id, loadSave: purchase.id, resetPreferences: defaultConfirmationPageId };
  project.ui.confirmation = { cancelOnEscape: true, cancelOnBackdrop: true, routes: Object.fromEntries(systemConfirmationKeys.map(key => [key, { enabled: true, message: routeMessages[key], pageId: routePages[key] }])) };
  for (const id of ['ticket_purchases', 'ticket_callbacks', 'yes_path', 'no_path']) project.variables.push({ id, name: id, type: 'number', initial: 0, persistent: false });
  project.variables.push({ id: 'remembered', name: '保存所选结果', type: 'boolean', initial: false, persistent: false });
  const graph = (name: string) => { const value = createBlueprintGraph('function', name); project.blueprints.push(value); return value; };
  const wire = (owner: BlueprintGraph, from: BlueprintNode, output: string, to: BlueprintNode, input = 'exec_in') => {
    synchronizeBlueprintSignatures(project);
    assert.equal(connectBlueprintPins(owner, from.id, output, to.id, input), undefined, `${owner.name}: ${from.type}.${output} → ${to.type}.${input}`);
  };
  const count = (name: string, variableId: string) => {
    const owner = graph(name), read = node(owner, 'getVariable', { variableId }), add = node(owner, 'math', { b: 1 }), set = node(owner, 'setVariable', { variableId });
    wire(owner, read, 'value', add, 'a'); wire(owner, add, 'result', set, 'value'); wire(owner, owner.nodes[0], 'exec', set); return owner;
  };
  const primary = count('领取船票', 'ticket_purchases'), callback = count('记一次出票', 'ticket_callbacks');
  const makeButton = (pageId: string, name: string, x: number, y: number, action: UiComponent['action'], blueprintId?: string) => {
    const root = insertUiObjectRecipe(project, pageId, 'button', { name, text: name, action, blueprintId, x, y, width: .2, height: .085, layer: 20 });
    const click = project.ui.components.find(component => component.objectId === root.id && component.kind === 'button')!;
    return { root, click };
  };
  const guarded = makeButton('ui:say', '现场买票', .74, .11, 'blueprint', primary.id);
  guarded.click.events = { onClick: callback.id };
  guarded.click.confirmBeforeClick = { pageId: purchase.id, inputs: { message: guardedMessage, title: '售票窗口', price: 12, icon: confirmationAsset, window_transform: { x: -.14, width: .43, scaleX: .95 } } };
  const settings = makeButton('ui:preferences', '恢复初始设置', .74, .05, 'resetPreferences');
  const stamp = insertUiObject(project, danger.id, undefined, { name: '安全标记', parentId: danger.window.id, x: .82, y: .06, width: .1, height: .13, layout: { version: 1, pivotX: .5, pivotY: .5 } });
  addUiObjectComponent(project, danger.id, stamp.id, 'image', { name: '标记色块', style: { background: '#ffb52e' } });
  const clip = createUiAnimationClip(project, danger.id); clip.name = '危险窗口印章出现'; clip.duration = 1.4;
  for (const [key, last] of [['scaleX', 1.6], ['scaleY', .6], ['layoutRotation', 35]] as const) addUiAnimationTrack(clip, stamp, key).keys[1].value = last;
  const opening = createUiEventGraph(project, danger.id, '印章入场'), play = node(opening, 'playUiAnimation', { animationId: clip.id, wait: false });
  wire(opening, opening.nodes[0], 'exec', play);
  icon.layout = { version: 1, pivotX: .5, pivotY: .5 };
  const animate = createUiEventGraph(project, purchase.id, '船票图标入场');
  const rotateIcon = node(animate, 'animateUiProperty', { componentId: icon.id, property: 'layoutRotation', value: 12, duration: .25, wait: false });
  wire(animate, animate.nodes[0], 'exec', rotateIcon);
  const call = graph('领取通行证'), confirm = node(call, 'confirmMessage', { pageId: purchase.id, message: graphMessage, arg_title: '蓝图窗口', arg_price: 0 });
  confirm.x = 420; confirm.y = 64;
  const transform = node(call, 'makeUiTransform', { fields: 'x,y,rotation', y: .045, rotation: 0 }); transform.x = 40; transform.y = 330;
  const dynamic = node(call, 'math', { a: -.17, b: .04 }); dynamic.x = -250; dynamic.y = 330;
  wire(call, dynamic, 'result', transform, 'x');
  const structured = transform.pins.find(pin => pin.direction === 'output' && pin.dataType === 'uiTransform'); assert.ok(structured, '组合界面变换应有结构体输出');
  wire(call, transform, structured.id, confirm, 'arg_window_transform'); wire(call, call.nodes[0], 'exec', confirm);
  const result = node(call, 'setVariable', { variableId: 'remembered' }), yes = node(call, 'setVariable', { variableId: 'yes_path', value: 1 }), no = node(call, 'setVariable', { variableId: 'no_path', value: 1 });
  wire(call, confirm, 'out_remember', result, 'value'); wire(call, confirm, 'yes', result); wire(call, result, 'exec_out', yes); wire(call, confirm, 'no', no);
  const graphButton = makeButton('ui:say', '蓝图领票', .74, .23, 'blueprint', call.id);
  const passage = project.nodes.find(item => item.kind === 'passage'); assert.ok(passage && passage.kind === 'passage');
  passage.lines = [{ ...passage.lines[0], text: openingLine, actions: [] }, { ...passage.lines[0], id: 'qa_story_confirmation', text: resumedLine, actions: [{ kind: 'blueprint', blueprintId: call.id }] }];
  const editorGraph = graph('确认框引脚创作'), editedCall = node(editorGraph, 'confirmMessage', { message: '编辑器填写的提示' }); editedCall.x = 280; editedCall.y = 16;
  wire(editorGraph, editorGraph.nodes[0], 'exec', editedCall);
  synchronizeBlueprintSignatures(project);
  return { project, standard, danger, purchase, ordinary, routePages, title, price, icon, remember, stamp, clip, guarded, settings, graphButton, call, confirm, transform, editorGraph, editedCall };
}

export function createLegacyConfirmationFixture() {
  const project = createProject('旧三参确认合约');
  project.id = 'qa_confirmation_legacy'; project.schemaVersion = 1;
  project.ui = { accent: '#1b8a78', background: '#293d4a', textColor: '#f5f7f7', fontSize: 28, dialogueHeight: .27, dialogueOpacity: .88, components: [], customPages: [] };
  return project;
}

export async function writeConfirmationFixture(directory: string, project: Project) {
  await fs.mkdir(path.join(directory, 'assets'), { recursive: true });
  if (project.assets.some(asset => asset.id === confirmationAsset)) {
    const image = new PNG({ width: 32, height: 32 });
    for (let offset = 0; offset < image.data.length; offset += 4) image.data.set([248, 197, 69, 255], offset);
    await fs.writeFile(path.join(directory, 'assets/ticket.png'), PNG.sync.write(image));
  }
  if (project.assets.some(asset => asset.id === activityAudio)) await fs.writeFile(path.join(directory, 'assets/activity.wav'), activityTone());
  const file = path.join(directory, 'project.vns.json'); await fs.writeFile(file, JSON.stringify(project, null, 2)); return file;
}

export type ConfirmationFixture = ReturnType<typeof createConfirmationFixture>;
