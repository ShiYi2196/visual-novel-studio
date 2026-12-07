import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintTypesCompatible, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { blueprintCardSummary } from '../src/core/blueprint-card-summary';
import { captureBlueprintFragment, parseBlueprintFragment, pasteBlueprintFragment, serializeBlueprintFragment } from '../src/core/blueprint-clipboard';
import { blueprintFragmentWarnings } from '../src/core/blueprint-clipboard-references';
import { prepareBlueprintInsertion, type BlueprintWireOrigin } from '../src/core/blueprint-insertion';
import { blueprintStaticInput, unknownBlueprintValue, type StaticValueContext } from '../src/core/blueprint-static-values';
import { prepareUiBlueprintMemberOperation, uiBlueprintObjectWireMenu } from '../src/core/blueprint-ui-object-menu';
import { validateBlueprints } from '../src/core/blueprint-validation';
import { createProject, type BlueprintGraph, type BlueprintNode, type UiComponent } from '../src/core/model';
import { projectReferences, projectShape } from '../src/core/project-references';
import { rewriteReferences } from '../src/core/reference-shapes';
import { resolveUiBlueprintMember, resolveUiBlueprintObject, uiBlueprintObjectProblems, uiBlueprintObjectTarget } from '../src/core/ui-blueprint-object-reference';

function fixture() {
  const project = createProject(), graph = createBlueprintGraph('ui', '窗口显示');
  project.blueprints.push(graph);
  graph.uiPageId = 'ui:main'; graph.uiInstanceId = 'base';
  const panel = (id: string, name: string, patch: Partial<UiComponent> = {}): UiComponent => ({ id, name, page: 'main', kind: 'panel', objectRoot: true, text: '', x: 0, y: 0, width: 1, height: 1, ...patch });
  const root = panel('window_root', '弹窗窗口'), child = panel('child_root', '子对象', { parentId: root.id });
  const text = panel('text_a', '标题', { objectRoot: undefined, objectId: root.id, kind: 'text' });
  const second = { ...text, id: 'text_b' }, other = { ...text, id: 'child_text', objectId: child.id };
  const video = { ...text, kind: 'video' as const, id: 'movie', name: '过场视频' };
  project.ui.components.push(root, child, text, second, other, video);
  const getter = blueprintNodeDefaults('getUiObject'); getter.properties = { pageId: graph.uiPageId, objectId: root.id }; graph.nodes.push(getter);
  const wire = (source: BlueprintNode): BlueprintWireOrigin => ({ nodeId: source.id, pinId: source.type === 'getUiObject' ? 'object' : 'component', direction: 'output' });
  const choose = (source: BlueprintNode, id: string) => {
    const origin = wire(source), choice = uiBlueprintObjectWireMenu(project, graph, origin)?.choices.find(option => option.id === id);
    assert.ok(choice, `应列出 ${id}`);
    const draft = blueprintNodeDefaults(choice.type);
    if (draft.pins.some(pin => pin.id === 'componentId')) draft.properties.componentId = child.id;
    Object.assign(draft.properties, choice.properties);
    const insertion = prepareBlueprintInsertion(project, graph, draft, origin);
    assert.equal(insertion.problem, undefined);
    assert.equal(graph.nodes.some(node => node.id === insertion.node.id), false);
    graph.nodes = insertion.graph.nodes; graph.links = insertion.graph.links;
    return insertion.node;
  };
  return { project, graph, root, child, text, second, video, other, getter, wire, choose };
}

test('对象输出仅列本实例实挂成员，成员只列适用属性、操作和动画；菜单按稳定身份区分同名项', () => {
  const { project, graph, root, text, second, video, getter, wire, choose } = fixture();
  const menu = uiBlueprintObjectWireMenu(project, graph, wire(getter))!.choices;
  assert.deepEqual(menu.filter(item => item.type === 'getUiObjectComponent').map(item => [item.id, item.name]), [[`member:${text.id}`, '获取组件 · 标题 (1)'], [`member:${second.id}`, '获取组件 · 标题 (2)'], [`member:${video.id}`, '获取组件 · 过场视频']]);
  assert.ok(menu.some(item => item.id === 'playUiAnimationPreset')); assert.ok(menu.some(item => item.id === 'animateUiProperty:scaleX'));
  assert.ok(!menu.some(item => item.id === 'setUiProperty:text' || item.id === 'playUiVideo'));
  const member = choose(getter, `member:${second.id}`);
  assert.equal(member.properties.memberKind, 'text'); assert.equal(uiBlueprintObjectTarget(project, graph, member)?.id, second.id);
  assert.deepEqual(graph.links.map(link => [link.fromNodeId, link.fromPinId, link.toNodeId, link.toPinId]), [[getter.id, 'object', member.id, 'object']]);
  const choices = uiBlueprintObjectWireMenu(project, graph, wire(member))!.choices;
  assert.ok(choices.some(item => item.id === 'setUiProperty:text')); assert.ok(choices.some(item => item.id === 'animateUiProperty:opacity'));
  for (const unsupported of ['setUiProperty:x', 'setUiProperty:enabled', 'setUiProperty:image', 'playUiVideo', 'playUiAnimationPreset']) assert.ok(!choices.some(item => item.id === unsupported), unsupported);
  const setter = choose(member, 'setUiProperty:text');
  assert.equal(setter.pins.find(pin => pin.id === 'value')?.dataType, 'string'); assert.equal(setter.properties.componentId, undefined);
  const read: string[] = [], values: StaticValueContext = { project, graph, inputs: new Map(), results: new Map(), onRead: node => read.push(node.id), uiValue: () => unknownBlueprintValue };
  assert.equal(blueprintStaticInput(values, setter, 'componentId'), second.id); assert.deepEqual(read, [member.id, getter.id]);
  assert.match(blueprintCardSummary(project, graph, getter)!, /弹窗窗口/); assert.match(blueprintCardSummary(project, graph, member)!, /标题/);
  const movie = choose(getter, `member:${video.id}`); assert.ok(uiBlueprintObjectWireMenu(project, graph, wire(movie))?.choices.some(item => item.id === 'playUiVideo'));
  assert.deepEqual(uiBlueprintObjectProblems(project, graph, member), []);
  assert.equal(resolveUiBlueprintMember(project.ui.components, root.id, second.id, 'image'), undefined);
});

test('类型约束禁止文字、任意值、普通组件冒充对象及把新成员接到任意值；成员不使用手填或错误对象回落', () => {
  const { project, graph, root, child, text, getter, choose } = fixture(), member = choose(getter, `member:${text.id}`);
  for (const type of ['string', 'any', 'component'] as const) assert.equal(blueprintTypesCompatible(type, 'uiObject'), false);
  assert.equal(blueprintTypesCompatible('uiObject', 'string'), false); assert.equal(blueprintTypesCompatible('uiObject', 'any'), false);
  assert.equal(blueprintTypesCompatible('uiObject', 'component'), true);
  const format = blueprintNodeDefaults('formatText'); graph.nodes.push(format);
  assert.match(connectBlueprintPins(graph, member.id, 'component', format.id, 'value') ?? '', /只能传给界面组件/);
  const reader = choose(member, 'getUiProperty:text'), values: StaticValueContext = { project, graph, inputs: new Map(), results: new Map(), onRead() {}, uiValue: () => unknownBlueprintValue };
  text.objectId = child.id;
  assert.match(uiBlueprintObjectProblems(project, graph, member).join(), /不再是接线对象的直接成员/);
  assert.equal(blueprintStaticInput(values, reader, 'componentId'), unknownBlueprintValue);
  assert.equal(uiBlueprintObjectWireMenu(project, graph, { nodeId: member.id, pinId: 'component', direction: 'output' })?.choices.length, 0);
  text.objectId = root.id; text.kind = 'image'; assert.equal(uiBlueprintObjectTarget(project, graph, member), undefined);
  text.kind = 'text'; graph.links = graph.links.filter(link => link.toNodeId !== member.id); member.properties.object = root.id;
  assert.equal(uiBlueprintObjectTarget(project, graph, member), undefined);
  assert.equal(blueprintStaticInput(values, reader, 'componentId'), unknownBlueprintValue);
  assert.match(uiBlueprintObjectProblems(project, graph, member).join(), /不能填写/);
});

test('对象读取遵循所属页面和有效方案，隐藏、行模板及已删除目标不冒用同名对象', () => {
  const { project, graph, root, child, text, getter, choose } = fixture(), member = choose(getter, `member:${text.id}`);
  project.ui.instances = [{ id: 'other_ui', name: '另一方案', components: [], hiddenComponentIds: [text.id] }];
  project.ui.activeInstanceId = 'other_ui'; assert.equal(uiBlueprintObjectTarget(project, graph, member)?.id, text.id);
  graph.uiInstanceId = 'other_ui'; assert.equal(uiBlueprintObjectTarget(project, graph, member), undefined);
  graph.uiInstanceId = 'missing'; assert.equal(uiBlueprintObjectTarget(project, graph, getter), undefined);
  graph.uiInstanceId = 'base'; graph.uiPageId = 'ui:save'; assert.match(uiBlueprintObjectProblems(project, graph, getter).join(), /必须属于当前页面/);
  graph.uiPageId = 'ui:main'; root.repeat = { source: 'saveSlots' };
  assert.equal(resolveUiBlueprintObject(project.ui.components, child.id), undefined); assert.equal(uiBlueprintObjectTarget(project, graph, member), undefined);
  delete root.repeat; project.ui.components = project.ui.components.filter(peer => peer.id !== root.id);
  assert.equal(uiBlueprintObjectTarget(project, graph, getter), undefined); assert.equal(uiBlueprintObjectTarget(project, graph, member), undefined);
});

test('根输出菜单按实挂成员直接列出读写、动画与专用操作，准备两个节点两条线且保留既有数据线', () => {
  const { project, graph, getter, text, second, other, video, wire, choose } = fixture(), origin = wire(getter);
  choose(getter, 'getUiProperty:x');
  const menu = uiBlueprintObjectWireMenu(project, graph, origin)!;
  assert.deepEqual(menu.groups.map(group => group.id), [text.id, second.id, video.id]);
  assert.ok(!menu.groups.some(group => group.id === other.id));
  const textGroup = menu.groups.find(group => group.id === second.id)!, movieGroup = menu.groups.find(group => group.id === video.id)!;
  assert.match(textGroup.category, /标题 \(2\).*文字/);
  const entries = textGroup.items();
  for (const operation of ['getUiProperty:text', 'setUiProperty:text', 'animateUiProperty:opacity']) assert.ok(entries.some(item => item.id === `via:${second.id}:${operation}`), operation);
  assert.ok(!entries.some(item => item.type === 'playUiVideo' || item.type === 'setUiProperty' && item.properties.property === 'image'));
  assert.ok(movieGroup.items().some(item => item.type === 'playUiVideo'));
  const direct = entries.find(item => item.via.operationId === 'setUiProperty:text')!, before = structuredClone(graph);
  const plan = prepareUiBlueprintMemberOperation(project, graph, origin, direct.via);
  assert.deepEqual(graph, before); assert.equal(plan.graph.nodes.length, before.nodes.length + 2);
  assert.deepEqual(plan.graph.links.slice(0, before.links.length), before.links);
  assert.deepEqual(plan.links.map(link => [link.fromNodeId, link.fromPinId, link.toNodeId, link.toPinId]), [[getter.id, 'object', plan.member.id, 'object'], [plan.member.id, 'component', plan.operation.id, 'componentId']]);
  assert.deepEqual(plan.member.properties, { pageId: graph.uiPageId, memberId: second.id, memberKind: second.kind });
  assert.equal(plan.operation.properties.property, 'text'); assert.equal(plan.operation.properties.componentId, undefined);
  assert.equal(plan.operation.pins.find(pin => pin.id === 'value')?.dataType, 'string');
  const values: StaticValueContext = { project, graph: plan.graph, inputs: new Map(), results: new Map(), onRead() {}, uiValue: () => unknownBlueprintValue };
  assert.equal(blueprintStaticInput(values, plan.operation, 'componentId'), second.id);
});

test('成员直接操作提交再次校验容量、来源对象、成员及当前可用操作；失败不产生孤点或半条线', () => {
  const { project, graph, root, child, text, getter, wire } = fixture(), origin = wire(getter), before = structuredClone(graph);
  const item = uiBlueprintObjectWireMenu(project, graph, origin)!.groups.find(group => group.id === text.id)!.items()[0].via;
  assert.throws(() => prepareUiBlueprintMemberOperation(project, graph, origin, { ...item, operationId: 'playUiVideo' }), /不支持这项操作/);
  assert.throws(() => prepareUiBlueprintMemberOperation(project, graph, { ...origin, pinId: 'invalid' }, item), /已改变/);
  text.objectId = child.id; assert.throws(() => prepareUiBlueprintMemberOperation(project, graph, origin, item), /已改变/);
  text.objectId = root.id; text.kind = 'button'; assert.throws(() => prepareUiBlueprintMemberOperation(project, graph, origin, item), /已改变/);
  assert.deepEqual(graph, before);
  const full = { ...graph, nodes: Array.from({ length: 511 }, () => getter) };
  assert.throws(() => prepareUiBlueprintMemberOperation(project, full, origin, item), /容量/); assert.equal(full.nodes.length, 511);
});

test('手动重接也按已知实挂种类校验，对象不可制作为普通文字常量', () => {
  const { project, graph, text, getter, choose } = fixture(), member = choose(getter, `member:${text.id}`);
  const bad = blueprintNodeDefaults('playUiVideo'), forged = blueprintNodeDefaults('literal'); graph.nodes.push(bad, forged);
  assert.equal(connectBlueprintPins(graph, member.id, 'component', bad.id, 'componentId'), undefined);
  forged.pins[0].dataType = 'uiObject'; forged.properties.value = text.id;
  const issues = validateBlueprints(project);
  assert.ok(issues.some(issue => issue.nodeId === bad.id && issue.message.includes('请选择视频组件')));
  assert.ok(issues.some(issue => issue.nodeId === forged.id && issue.message.includes('不能作为普通值')));
  assert.ok(!issues.some(issue => issue.nodeId === getter.id || issue.nodeId === member.id));
});

test('片段分享保留两条有类型的边、跨页跨作品和脱挂提示；复制工程可统一重映射对象成员引用', () => {
  const { project, graph, getter, root, child, text, choose } = fixture(), member = choose(getter, `member:${text.id}`), setter = choose(member, 'setUiProperty:text');
  const fragment = parseBlueprintFragment(serializeBlueprintFragment(captureBlueprintFragment(project, graph, [getter.id, member.id, setter.id])));
  assert.deepEqual(blueprintFragmentWarnings(project, graph, fragment), []);
  const fresh: BlueprintGraph = { ...graph, nodes: [], links: [] };
  const pasted = pasteBlueprintFragment(fresh, fragment, { x: 100, y: 100 }); assert.equal(pasted.linkIds.length, 2); assert.ok(!pasted.nodeIds.includes(getter.id));
  const importedMember = fresh.nodes.find(node => node.type === 'getUiObjectComponent')!;
  assert.equal(uiBlueprintObjectTarget(project, fresh, importedMember)?.id, text.id);
  const foreign = structuredClone(project); foreign.id = 'another_work'; foreign.ui.components.find(peer => peer.id === text.id)!.objectId = child.id;
  const warnings = blueprintFragmentWarnings(foreign, graph, fragment);
  assert.match(warnings.join('\n'), /实挂组件「标题」/); assert.match(warnings.join('\n'), /不再是接线对象的直接成员/);
  assert.match(blueprintFragmentWarnings(project, { ...graph, uiPageId: 'ui:save' }, fragment).join('\n'), /必须属于当前页面/);
  const partial = captureBlueprintFragment(project, graph, [member.id]); assert.match(blueprintFragmentWarnings(project, graph, partial).join('\n'), /连接到所属对象/);
  const invalid = structuredClone(fragment); invalid.nodes.find(node => node.type === 'getUiObjectComponent')!.pins[0].defaultValue = root.id;
  assert.throws(() => parseBlueprintFragment(JSON.stringify(invalid)), /不能填写文字或默认值/);
  const references = projectReferences(project).filter(item => item.role === 'use' && item.kind === 'component');
  assert.ok(references.some(item => item.id === root.id && item.path.at(-1) === 'objectId'));
  assert.ok(references.some(item => item.id === text.id && item.path.at(-1) === 'memberId'));
  const copy = rewriteReferences(project, projectShape, ref => ref.kind === 'component' && [root.id, text.id].includes(ref.id) ? 'copy_' + ref.id : undefined);
  assert.equal(copy.blueprints[0].nodes.find(node => node.id === getter.id)?.properties.objectId, 'copy_' + root.id);
  assert.equal(uiBlueprintObjectTarget(copy, copy.blueprints[0], copy.blueprints[0].nodes.find(node => node.id === member.id)!)?.id, 'copy_' + text.id);
});
