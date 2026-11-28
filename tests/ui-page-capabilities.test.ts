import test from 'node:test';
import assert from 'node:assert/strict';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { addGameDataParameter } from '../src/core/game-data';
import { createProject, type BlueprintGraph, type BlueprintNode, type UiComponent, type UiPageInterface } from '../src/core/model';
import { describeUiPageCapabilities, uiPageCapabilities } from '../src/core/ui-page-capabilities';

function control(id: string, page: UiComponent['page'], kind: UiComponent['kind'], extra: Partial<UiComponent> = {}): UiComponent {
  return { id, page, kind, text: '', x: 0, y: 0, width: .5, height: .1, ...extra };
}
function wire(graph: BlueprintGraph, from: BlueprintNode, to: BlueprintNode, fromPinId = 'exec', toPinId = 'exec_in') {
  graph.links.push({ id: `wire${graph.links.length}`, fromNodeId: from.id, toNodeId: to.id, fromPinId, toPinId });
}
const ids = (items: { id: string }[]) => items.map(item => item.id);

test('page host services are distinct from authored bindings, page inputs and results', () => {
  const project = createProject(), before = structuredClone(project);
  const say = uiPageCapabilities(project, 'ui:say');
  assert.deepEqual(ids(say.hostData), ['speaker', 'dialogue', 'stage']);
  assert.deepEqual([say.data, say.actions, say.inputs, say.outputs], [[], [], [], []]);
  const choice = uiPageCapabilities(project, 'ui:choice');
  assert.deepEqual(ids(choice.hostData), ['choices']); assert.match(choice.hostActions.join(''), /剧情决定/);
  assert.ok(!choice.hostActions.join('').includes('写入')); assert.deepEqual(ids(uiPageCapabilities(project, 'ui:history').hostData), ['history']);
  assert.deepEqual(project, before);
  project.ui.pages = { history: { layout: 'custom' }, main: { layout: 'custom' }, messageBox: { layout: 'custom' }, say: { layout: 'custom', showQuickMenu: false } };
  assert.deepEqual(uiPageCapabilities(project, 'ui:main').hostActions, []);
  assert.deepEqual(uiPageCapabilities(project, 'ui:history').hostActions, ['按 Esc 或鼠标右键返回']);
  assert.deepEqual(uiPageCapabilities(project, 'ui:messageBox').hostActions, ['按返回键取消本次询问']);
  assert.deepEqual(uiPageCapabilities(project, 'ui:say').hostActions, ['推进当前对白']);
});

test('the capability list follows effective controls, conditions and two-way sources and drops hidden inherited controls', () => {
  const project = createProject(), dialogue = addGameDataParameter(project, 'dialogue'), speaker = addGameDataParameter(project, 'hasSpeaker');
  project.variables.push({ id: 'volume', name: '自定音量', type: 'number', initial: .5, persistent: false, resetWithSettings: false });
  const text = control('text', 'say', 'text', { name: '正文', propertyControls: { text: { mode: 'follow', parameterId: dialogue } }, visibleWhen: { kind: 'compare', variableId: speaker, operator: 'eq', value: true } });
  const slider = control('slider', 'say', 'preference', { parameterId: 'volume' });
  const button = control('return', 'say', 'button', { action: 'history', name: '查看记录' });
  project.ui.components = [text, slider, button, control('also', 'say', 'button', { action: 'history', name: '快捷键按钮' }), control('foreign', 'main', 'button', { action: 'gallery' })];
  project.ui.instances = [{ id: 'derived', name: '派生', hiddenComponentIds: ['text', 'return', 'also'], components: [{ ...slider, readOnly: true }] }];
  const base = uiPageCapabilities(project, 'ui:say');
  assert.deepEqual(new Set(ids(base.data)), new Set(['game:hasSpeaker', 'game:dialogue', 'variable:volume']));
  assert.deepEqual(new Set(ids(base.actions)), new Set(['action:history', 'variable:volume']));
  assert.deepEqual(base.actions.find(item => item.id === 'action:history')?.sources, ['查看记录', '快捷键按钮']);
  project.ui.activeInstanceId = 'derived';
  const shown = uiPageCapabilities(project, 'ui:say');
  assert.deepEqual(ids(shown.data), ['variable:volume']); assert.deepEqual(shown.actions, []);
  assert.deepEqual(uiPageCapabilities(project, 'ui:say', 'base'), base);
});

test('choice, save mode, row fields and list actions describe the placed controls rather than every possible system action', () => {
  const project = createProject(), line = addGameDataParameter(project, 'historyDialogue');
  project.ui.components = [control('choices', 'choice', 'choiceList'), control('row', 'history', 'panel', { repeat: { source: 'history' } }),
    control('line', 'history', 'text', { parentId: 'row', propertyControls: { text: { mode: 'follow', parameterId: line } } }),
    control('slots', 'save', 'saveSlots', { saveMode: 'load', list: { showDelete: false } })];
  const choices = uiPageCapabilities(project, 'ui:choice');
  assert.deepEqual(ids(choices.data), ['host:choices']); assert.deepEqual(ids(choices.actions), ['widget:choiceList']); assert.deepEqual(choices.outputs, []);
  const history = uiPageCapabilities(project, 'ui:history');
  assert.deepEqual(ids(history.data), ['list:history', 'game:historyDialogue']); assert.deepEqual(history.actions, []);
  assert.deepEqual(ids(uiPageCapabilities(project, 'ui:save').actions), ['slots:load']);
});

test('only wired operations on the active page routes are advertised; dynamic targets and called modules are explicitly bounded', () => {
  const project = createProject(), graph = createBlueprintGraph('ui', '共用事件'), other = createBlueprintGraph('function', '公共计算');
  const controlA = control('a', 'say', 'button'), controlB = control('b', 'main', 'button');
  project.ui.components = [controlA, controlB];
  const root = blueprintNodeDefaults('eventClick'), foreign = blueprintNodeDefaults('eventClick');
  root.properties.componentId = 'a'; foreign.properties.componentId = 'b';
  const open = blueprintNodeDefaults('showUiPage'), read = blueprintNodeDefaults('getVariable'), unused = blueprintNodeDefaults('confirmMessage'), call = blueprintNodeDefaults('callFunction');
  open.properties.pageId = 'ui:gallery'; read.properties.variableId = 'where'; call.properties.graphId = other.id;
  project.variables.push({ id: 'where', name: '目标页面', type: 'string', initial: 'ui:gallery', persistent: false, resetWithSettings: false });
  graph.nodes.push(root, foreign, open, read, unused, call); wire(graph, root, open); wire(graph, open, call, 'exec_out'); wire(graph, read, open, 'value', 'pageId'); wire(graph, foreign, unused);
  const hidden = blueprintNodeDefaults('switchScene'); other.nodes.push(hidden); wire(other, other.nodes[0], hidden);
  project.blueprints = [graph, other];
  const view = uiPageCapabilities(project, 'ui:say');
  assert.deepEqual(ids(view.data), ['variable:where']); assert.deepEqual(new Set(ids(view.actions)), new Set(['showUiPage:?', 'call:' + other.id]));
  assert.match(view.actions.find(item => item.id === 'showUiPage:?')!.name, /运行时决定/); assert.match(view.notes.join(''), /不展开被调用/);
  assert.deepEqual(ids(uiPageCapabilities(project, 'ui:main').actions), ['node:confirmMessage']);
  controlA.clickMode = 'replace'; assert.deepEqual(uiPageCapabilities(project, 'ui:say').actions, []);
  controlA.events = { beforeClick: other.id, onClick: graph.id }; controlA.action = 'auto';
  assert.deepEqual(new Set(ids(uiPageCapabilities(project, 'ui:say').actions)), new Set(['action:auto', 'node:switchScene']));
});

test('declared inputs and results do not imply they are used; only wired reads and writes appear in this page', () => {
  const project = createProject(), graph = createBlueprintGraph('ui', '打开后');
  const pageId = 'ui:history'; graph.uiPageId = pageId; graph.uiInstanceId = 'base';
  const read = blueprintNodeDefaults('getPageInput'), write = blueprintNodeDefaults('setPageOutput');
  read.properties.parameterId = 'ask'; write.properties.parameterId = 'answer'; graph.nodes.push(read, write);
  project.blueprints = [graph]; project.ui.pageInterfaces = { [pageId]: { version: 1,
    inputs: ['ask', 'unused'].map(id => ({ id, name: id === 'ask' ? '询问内容' : '未引用', dataType: 'string', direction: 'input', required: false })),
    outputs: [{ id: 'answer', name: '应答文字', dataType: 'string', direction: 'output', required: false }] } };
  const before = uiPageCapabilities(project, pageId);
  assert.equal(before.inputs.length, 2); assert.equal(before.outputs.length, 1); assert.deepEqual([before.data, before.actions], [[], []]);
  wire(graph, graph.nodes[0], write); wire(graph, read, write, 'value', 'value');
  const after = uiPageCapabilities(project, pageId);
  assert.deepEqual(after.data.map(item => item.name), ['询问内容']); assert.deepEqual(after.actions.map(item => item.name), ['暂存结果：应答文字']);
  assert.match(after.actions[0].detail, /正常完成时才返回/);
});

test('a derived scheme includes shared and parent page events, not base-only events', () => {
  const project = createProject(); project.ui.instances = [{ id: 'parent', name: '另一个外观', components: [] }, { id: 'derived', name: '子方案', baseUiId: 'parent', components: [] }];
  for (const [scheme, screen] of [['base', 'load'], ['parent', 'save'], ['', 'history']] as const) {
    const graph = createBlueprintGraph('ui', screen), open = blueprintNodeDefaults('uiAction');
    graph.uiPageId = 'ui:preferences'; graph.uiInstanceId = scheme || undefined; open.properties.screen = screen;
    graph.nodes.push(open); wire(graph, graph.nodes[0], open); project.blueprints!.push(graph);
  }
  assert.deepEqual(ids(uiPageCapabilities(project, 'ui:preferences', 'derived').actions), ['uiAction:save', 'uiAction:history']);
  assert.deepEqual(ids(uiPageCapabilities(project, 'ui:preferences', 'base').actions), ['uiAction:load', 'uiAction:history']);
});

test('snapshot previews use the supplied graphs, controls and assets without claiming installed IDs or projecting the active page interface', () => {
  const project = createProject(), graph = createBlueprintGraph('function', '包内脚本');
  const close = blueprintNodeDefaults('closeUiPage'); graph.nodes.push(close); wire(graph, graph.nodes[0], close);
  const component = control('bundled', 'main', 'button', { name: '套件按钮', action: 'blueprint', blueprintId: graph.id });
  project.ui.components = [{ ...component, name: '不是这个控件', action: 'music' }];
  const inputs: UiPageInterface['inputs'] = [
    { id: 'button', name: '按钮', direction: 'input', required: false, dataType: 'component', defaultValue: component.id },
    { id: 'asset', name: '图', direction: 'input', required: false, dataType: 'asset', defaultValue: 'bundled-asset' },
    { id: 'legacy', name: '页面', direction: 'input', required: false, dataType: 'ui', defaultValue: 'load' },
    { id: 'required', name: '必填文字', direction: 'input', required: true, dataType: 'string' },
  ];
  const outputs: UiPageInterface['outputs'] = [{ id: 'flag', name: '完成标记', direction: 'output', required: false, dataType: 'boolean', defaultValue: false }];
  const content = { components: [component], pageInterface: { version: 1, inputs, outputs } }, before = structuredClone(content);
  const result = describeUiPageCapabilities(project, 'ui:main', content, [graph], [{ id: 'bundled-asset', name: '套件图片' }]);
  assert.deepEqual(result.inputs.map(parameter => parameter.defaultText), ['套件按钮', '套件图片', '读取存档', '无默认值']); assert.equal(result.outputs[0].defaultText, '关');
  assert.ok(result.actions.some(item => item.name.includes('包内脚本'))); assert.ok(result.actions.some(item => item.id.startsWith('closeUiPage:')));
  assert.ok(!result.actions.some(item => item.id === 'action:music')); assert.deepEqual(content, before);
  assert.equal(describeUiPageCapabilities(project, 'ui:main', { ...content, pageInterface: { ...content.pageInterface, version: 2 } }).interfaceKnown, false);
});
