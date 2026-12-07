import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintInputValue, blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintNodeValuePins } from '../src/core/blueprint';
import { createProject, type Project, type UiAnimationPreset, type UiComponent } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { createPageClipFromPreset } from '../src/core/ui-animation-preset-to-clip';
import { applyDesignerPresetUsage, designerPresetClickAvailable, designerPresetUsage, detachDesignerPresetUsage, type DesignerPresetUsage } from '../src/core/ui-designer-preset-usage';
import { uiClickHandlers, uiPageShowGraphIds } from '../src/core/ui-logic';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';

function part(id: string, options: Partial<UiComponent> = {}): UiComponent {
  return { id, name: id, text: '', kind: 'text', page: 'main', x: 0, y: 0, width: 1, height: 1, ...options };
}

function fixture() {
  const project = createProject('共享引用'), pageId = 'ui:main';
  const panel = part('card', { kind: 'panel', objectRoot: true, x: .25, y: .25, width: .5, height: .5 });
  const label = part('caption', { text: '选择', objectId: panel.id }), button = part('hit', { kind: 'button', objectId: panel.id });
  const other = part('other', { x: .5, width: .25, height: .1 });
  project.ui.components = [panel, label, button, other];
  const preset: UiAnimationPreset = { id: 'nudge', name: '轻移', duration: 1, tracks: [{ property: 'x', keys: [{ time: 1, value: .125, easing: 'linear' }] }] };
  project.ui.animationPresets = [preset];
  return { project, pageId, panel, label, button, other, preset };
}

function refuses(project: Project, action: () => unknown, reason: RegExp) {
  const before = structuredClone(project);
  assert.throws(action, reason); assert.deepEqual(project, before);
}

const graphFor = (project: Project, usage: DesignerPresetUsage) => project.blueprints.find(graph => graph.id === usage.graphId)!;
const playFor = (project: Project, usage: DesignerPresetUsage) => graphFor(project, usage).nodes.find(node => node.id === usage.nodeId)!;
const sample = (project: Project, events: UiPreviewEvent[]) => previewUiLogic(project, project.ui.components, 'ui:main', {}, events, { trace: true, timed: true });
const position = (view: ReturnType<typeof sample>, id: string) => view.layers[0].components.find(row => row.component.id === id)!.component.x;
const plays = (view: ReturnType<typeof sample>, usage: DesignerPresetUsage) => view.trace!.entries.filter(row => row.kind === 'node' && row.graphId === usage.graphId && row.nodeId === usage.nodeId).length;
const advance = (seconds: number): UiPreviewEvent => ({ kind: 'advance', seconds });
const click = (componentId: string): UiPreviewEvent => ({ kind: 'click', componentId });

test('只浏览不写工程；点击与显示各有唯一真实入口，重复应用不增加执行次数，所有引用读取共享曲线', () => {
  const { project, pageId, panel, button, label, other, preset } = fixture(), original = structuredClone(project);
  assert.equal(designerPresetUsage(project, pageId, label.id, preset.id, 'click'), undefined);
  assert.equal(designerPresetClickAvailable(project, pageId, button.id), true);
  assert.equal(designerPresetClickAvailable(project, pageId, other.id), false); assert.deepEqual(project, original);
  const onClick = applyDesignerPresetUsage(project, pageId, label.id, preset.id, 'click');
  const onShow = applyDesignerPresetUsage(project, pageId, other.id, preset.id, 'show');
  assert.ok(onClick.created && onShow.created); assert.notEqual(onClick.graphId, onShow.graphId);
  assert.equal(onClick.componentId, panel.id); assert.equal(onClick.clickComponentId, button.id);
  assert.deepEqual(graphFor(project, onClick).nodes.map(node => node.type), ['eventClick', 'playUiAnimationPreset']);
  assert.deepEqual(uiPageShowGraphIds(project, pageId), [onShow.graphId]);
  assert.deepEqual(uiClickHandlers(project, pageId, button.id), [{ source: 'event', graphId: onClick.graphId, nodeId: onClick.eventId }]);
  const used = structuredClone(project);
  for (const item of [panel, button, label]) {
    const repeated = applyDesignerPresetUsage(project, pageId, item.id, preset.id, 'click');
    assert.equal(repeated.created, false); assert.equal(repeated.graphId, onClick.graphId); assert.equal(repeated.nodeId, onClick.nodeId);
  }
  assert.equal(applyDesignerPresetUsage(project, pageId, other.id, preset.id, 'show').created, false);
  assert.deepEqual(project, used);
  const idle = sample(project, [advance(.5)]), pressed = sample(project, [click(button.id), advance(.5)]);
  assert.equal(idle.incomplete, false); assert.equal(pressed.incomplete, false);
  assert.deepEqual([plays(idle, onShow), plays(idle, onClick), plays(pressed, onShow), plays(pressed, onClick)], [1, 0, 1, 1]);
  assert.equal(position(idle, panel.id), panel.x); assert.equal(position(idle, other.id), other.x + .0625);
  assert.equal(position(pressed, panel.id), panel.x + .0625);
  preset.tracks[0].keys[0].value = .25;
  const revised = sample(project, [click(button.id), advance(.5)]);
  assert.equal(position(revised, panel.id), panel.x + .125); assert.equal(position(revised, other.id), other.x + .125);
});

test('新增点击事件插在既有注册位，保留前置、回调、主操作的相对顺序与原图，不等待动画才放行', () => {
  const { project, pageId, panel, button, preset } = fixture();
  const graphs = ['前置', '回调', '原主操作'].map(name => createBlueprintGraph('function', name));
  project.blueprints.push(...graphs); button.events = { beforeClick: graphs[0].id, onClick: graphs[1].id };
  button.action = 'blueprint'; button.blueprintId = graphs[2].id;
  const original = structuredClone(graphs), originalButton = structuredClone(button), before = uiClickHandlers(project, pageId, button.id);
  const usage = applyDesignerPresetUsage(project, pageId, panel.id, preset.id, 'click'), handlers = uiClickHandlers(project, pageId, button.id);
  assert.deepEqual(handlers.map(item => item.source), ['beforeClick', 'event', 'callback', 'action']);
  assert.deepEqual(handlers.filter(item => item.graphId !== usage.graphId), before);
  assert.equal(blueprintInputValue(playFor(project, usage), 'wait'), false);
  assert.deepEqual(button, originalButton); assert.deepEqual(graphs, original);
});

test('事件沿用实际按钮确认与启停租约，取消或等待中停用再启用都不执行陈旧点击', () => {
  const { project, pageId, panel, button, preset } = fixture();
  project.variables.push({ id: 'available', name: '可用', type: 'boolean', initial: true, persistent: false });
  button.propertyControls = { active: { mode: 'follow', parameterId: 'available' } };
  button.confirmBeforeClick = { inputs: { message: '播放？' } };
  const usage = applyDesignerPresetUsage(project, pageId, panel.id, preset.id, 'click'), opened = [click(button.id)];
  const pending = sample(project, opened), confirmation = pending.layers.at(-1)!;
  assert.equal(confirmation.pageId, 'ui:messageBox'); assert.equal(plays(pending, usage), 0);
  const answer = (value: boolean): UiPreviewEvent => ({ kind: 'confirm', requestId: confirmation.instance, value });
  assert.equal(plays(sample(project, [...opened, answer(false), advance(.5)]), usage), 0);
  assert.equal(plays(sample(project, [...opened, answer(true), advance(.5)]), usage), 1);
  const invalidated = sample(project, [...opened, { kind: 'parameter', id: 'available', value: false }, { kind: 'parameter', id: 'available', value: true }, answer(true), advance(.5)]);
  assert.equal(plays(invalidated, usage), 0); assert.equal(position(invalidated, panel.id), panel.x);
});

test('系统页按方案注册，继承不能再挂一次；子方案先挂时保护派生引用；自定义页不随方案复制', () => {
  const { project, pageId, panel, preset } = fixture();
  project.ui.instances = [{ id: 'scheme_a', name: '甲', components: [] }, { id: 'scheme_child', name: '甲的派生', baseUiId: 'scheme_a', components: [] }, { id: 'scheme_b', name: '乙', components: [] }];
  const apply = () => applyDesignerPresetUsage(project, pageId, panel.id, preset.id, 'show');
  const base = apply(); assert.equal(base.uiInstanceId, 'base');
  project.ui.activeInstanceId = 'scheme_a';
  project.ui.instances[1].hiddenComponentIds = [panel.id]; refuses(project, apply, /派生方案.*不兼容/); delete project.ui.instances[1].hiddenComponentIds;
  const parent = apply();
  assert.deepEqual(uiPageShowGraphIds(project, pageId), [parent.graphId]);
  project.ui.activeInstanceId = 'scheme_child'; const inherited = apply();
  assert.equal(inherited.created, false); assert.equal(inherited.graphId, parent.graphId); assert.match(inherited.detachProblem!, /方案/);
  const childClick = applyDesignerPresetUsage(project, pageId, panel.id, preset.id, 'click');
  project.ui.activeInstanceId = 'scheme_a';
  assert.match(designerPresetUsage(project, pageId, panel.id, preset.id, 'show')!.detachProblem!, /派生方案/);
  refuses(project, () => applyDesignerPresetUsage(project, pageId, panel.id, preset.id, 'click'), /重复触发/);
  project.ui.activeInstanceId = 'scheme_b'; const sibling = apply();
  assert.deepEqual(uiPageShowGraphIds(project, pageId), [sibling.graphId]); assert.notEqual(sibling.graphId, base.graphId);
  const clip = createPageClipFromPreset(project, pageId, panel.id, preset.id);
  refuses(project, () => detachDesignerPresetUsage(project, parent, clip), /已变化/);
  assert.equal(graphFor(project, childClick).uiInstanceId, 'scheme_child');
  project.ui.customPages = [{ id: 'overlay', name: '自定义', modal: true, components: [part('in_overlay', { page: 'custom' })] }];
  const custom = applyDesignerPresetUsage(project, 'overlay', 'in_overlay', preset.id, 'show');
  project.ui.activeInstanceId = 'scheme_child';
  assert.equal(applyDesignerPresetUsage(project, 'overlay', 'in_overlay', preset.id, 'show').graphId, custom.graphId);
  assert.equal(graphFor(project, custom).uiInstanceId, undefined);
});

test('不借用子对象、替换模式或重复行的点击，锁定成员、按钮、对象与祖先时拒绝且不留半张图', () => {
  const { project, pageId, panel, label, button, preset } = fixture();
  const parent = part('container', { kind: 'panel', objectRoot: true }); panel.parentId = parent.id; project.ui.components.push(parent);
  const apply = () => applyDesignerPresetUsage(project, pageId, label.id, preset.id, 'click');
  assert.equal(designerPresetClickAvailable(project, pageId, parent.id), false);
  for (const item of [label, button, panel, parent]) {
    item.editor = { locked: true }; refuses(project, apply, /解锁/); delete item.editor;
  }
  button.clickMode = 'replace'; assert.equal(designerPresetClickAvailable(project, pageId, label.id), false); refuses(project, apply, /替换/); delete button.clickMode;
  parent.repeat = { source: 'history' }; refuses(project, apply, /重复/); delete parent.repeat;
  project.ui.components.push({ ...button, id: 'second_click' }); refuses(project, apply, /唯一/); project.ui.components.pop();
  project.ui.activeInstanceId = 'missing'; refuses(project, apply, /方案/); delete project.ui.activeInstanceId;
  refuses(project, () => applyDesignerPresetUsage(project, pageId, panel.id, 'absent', 'show'), /不存在/);
  project.ui.animationPresets!.push({ ...preset }); refuses(project, apply, /编号重复/);
});

test('持有稳定节点身份的单处转本页片段保留时序、坐标和连线；同预设其他目标不变且整笔可撤销', () => {
  const { project, pageId, panel, label, other, preset } = fixture();
  const first = applyDesignerPresetUsage(project, pageId, label.id, preset.id, 'show');
  const second = applyDesignerPresetUsage(project, pageId, other.id, preset.id, 'show');
  const originalNode = playFor(project, first); Object.assign(originalNode, { x: 718, y: 92, collapsed: true }); originalNode.properties.speed = 2;
  const original = structuredClone(project), usage = designerPresetUsage(project, pageId, panel.id, preset.id, 'show')!;
  assert.equal(usage.detachProblem, undefined);
  const changed = mutateProject(project, draft => {
    const clip = createPageClipFromPreset(draft, pageId, label.id, preset.id);
    assert.deepEqual(detachDesignerPresetUsage(draft, usage, clip), { graphId: first.graphId, nodeId: first.nodeId, clipId: clip.id });
  });
  const node = playFor(changed, usage), copy = changed.ui.animations![0];
  assert.deepEqual([node.type, node.id, node.x, node.y, node.collapsed, node.properties.animationId, node.properties.wait, node.properties.speed], ['playUiAnimation', first.nodeId, 718, 92, true, copy.id, false, 2]);
  assert.deepEqual(graphFor(changed, usage).links, graphFor(project, first).links);
  assert.equal(graphFor(changed, second), graphFor(project, second)); assert.equal(changed.ui.animationPresets, project.ui.animationPresets);
  assert.equal(designerPresetUsage(changed, pageId, panel.id, preset.id, 'show'), undefined);
  assert.equal(designerPresetUsage(changed, pageId, other.id, preset.id, 'show')!.nodeId, second.nodeId);
  assert.equal(position(sample(project, [advance(.25)]), panel.id), position(sample(changed, [advance(.25)]), panel.id));
  assert.deepEqual(project, original); refuses(changed, () => detachDesignerPresetUsage(changed, usage, copy), /已变化/);
});

test('拒绝过期或不相等的本页副本：同目标、轨道数和时长相同也不能偷换关键帧或缓动', () => {
  const { project, pageId, panel, other, preset } = fixture(), usage = applyDesignerPresetUsage(project, pageId, panel.id, preset.id, 'show');
  const wrongTarget = createPageClipFromPreset(project, pageId, other.id, preset.id), copy = createPageClipFromPreset(project, pageId, panel.id, preset.id);
  const reject = () => detachDesignerPresetUsage(project, usage, copy);
  refuses(project, () => detachDesignerPresetUsage(project, usage, wrongTarget), /当前页面/);
  copy.tracks[0].keys[1].easing = 'step'; refuses(project, reject, /曲线/); copy.tracks[0].keys[1].easing = 'linear';
  copy.tracks[0].keys[0].value += .01; refuses(project, reject, /曲线/); copy.tracks[0].keys[0].value = panel.x;
  preset.tracks[0].keys[0].value += .05; refuses(project, reject, /曲线/);
});

test('动态输入、共享调用与带后续动作的图允许定位但不自动替换；不确定动态目标不能再添加另一条播放', () => {
  const { project, pageId, panel, other, preset } = fixture(), usage = applyDesignerPresetUsage(project, pageId, panel.id, preset.id, 'show');
  const graph = graphFor(project, usage), play = playFor(project, usage), copy = createPageClipFromPreset(project, pageId, panel.id, preset.id);
  const reject = () => detachDesignerPresetUsage(project, usage, copy);
  const next = blueprintNodeDefaults('delay'); graph.nodes.push(next);
  assert.equal(connectBlueprintPins(graph, play.id, 'exec_out', next.id, 'exec_in'), undefined);
  assert.equal(designerPresetUsage(project, pageId, panel.id, preset.id, 'show')?.nodeId, usage.nodeId);
  refuses(project, reject, /接线/); graph.links.pop(); graph.nodes.pop();
  other.events = { onShow: graph.id }; refuses(project, reject, /其他入口/); delete other.events;
  project.scriptText = { format: 'vns-text-1', content: `@蓝图 ${graph.name}` }; refuses(project, reject, /其他入口/); delete project.scriptText;
  project.variables.push({ id: 'offset', type: 'number', name: '水平位置', initial: .25, persistent: false });
  panel.propertyControls = { x: { mode: 'follow', parameterId: 'offset' } };
  refuses(project, reject, /底值/); assert.equal(applyDesignerPresetUsage(project, pageId, panel.id, preset.id, 'show').created, false); delete panel.propertyControls;
  graph.exposedInputs = [blueprintPin('who', '目标', 'input', 'component')];
  const input = blueprintNodeDefaults('getInput'); input.properties.inputId = 'who'; graph.nodes.push(input);
  synchronizeBlueprintNodeValuePins(project, graph, input);
  assert.equal(connectBlueprintPins(graph, input.id, 'value', play.id, 'componentId'), undefined);
  assert.match(designerPresetUsage(project, pageId, other.id, preset.id, 'show')!.detachProblem!, /动态/);
  refuses(project, () => applyDesignerPresetUsage(project, pageId, other.id, preset.id, 'show'), /动态/);
  refuses(project, reject, /动态/);
});
