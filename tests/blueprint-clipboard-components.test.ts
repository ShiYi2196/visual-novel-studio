import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { captureBlueprintFragment, parseBlueprintFragment, pasteBlueprintFragment, serializeBlueprintFragment, type BlueprintFragment } from '../src/core/blueprint-clipboard';
import { reviewBlueprintFragmentPaste } from '../src/core/blueprint-clipboard-mapping';
import { assertBlueprintFragmentIntact } from '../src/core/blueprint-clipboard-integrity';
import { createProject, uiComponentSchema, type BlueprintGraph, type BlueprintNode, type Project } from '../src/core/model';
import { mutateProject, projectReadSnapshot } from '../src/core/project-mutation';
import { syncUiBehaviorGraphFromRoutes, syncUiBehaviorRoutesFromGraph } from '../src/core/ui-behavior-graph';

function component(graphName: string, stateName: string, budgetName: string) {
  const project = createProject('不分享作品名称'), graph = createBlueprintGraph('function', graphName);
  graph.id = 'shared_component';
  const definition: Extract<NonNullable<BlueprintGraph['componentDefinition']>, { version: 2 }> = {
    version: 2,
    fields: { budget: { type: 'variable', variableType: 'number', access: 'readWrite' }, limit: { type: 'number', max: 500 }, unused: { type: 'string', defaultValue: '不分享未选字段默认值' } },
    state: [{ id: 'remaining', name: stateName, type: 'number', initial: 8931 }, { id: 'unused_state', name: '不分享未选状态', type: 'string', initial: '不分享状态内容' }],
    messages: [{ name: 'updated', payloadType: 'number', description: `${stateName}已改变` }],
    capabilities: { variables: [{ fieldId: 'budget', access: 'readWrite' }], emits: ['updated'] },
    events: [{ id: 'trigger', event: 'timer', entryNodeId: graph.nodes[0].id, intervalSeconds: 1 }],
  };
  graph.componentDefinition = definition;
  graph.exposedInputs = [blueprintPin('budget', budgetName, 'input', 'string'), blueprintPin('limit', stateName + '限制', 'input', 'number'), blueprintPin('unused', '不分享未用字段名', 'input', 'string')];
  const read = blueprintNodeDefaults('getComponentState'), write = blueprintNodeDefaults('setComponentState');
  const variableRead = blueprintNodeDefaults('getComponentVariable'), variableWrite = blueprintNodeDefaults('setComponentVariable');
  const input = blueprintNodeDefaults('getInput'), emit = blueprintNodeDefaults('sendComponentMessage'), event = blueprintNodeDefaults('getComponentEventValue');
  read.properties.stateId = write.properties.stateId = 'remaining';
  variableRead.properties.fieldId = variableWrite.properties.fieldId = 'budget';
  input.properties.inputId = 'limit'; emit.properties.message = 'updated'; event.properties.key = 'count';
  const nodes = [read, write, variableRead, variableWrite, input, emit, event];
  project.blueprints.push(graph); graph.nodes.push(...nodes); synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, read.id, 'value', write.id, 'value'), undefined);
  return { project, graph, nodes, read, write, variableRead, variableWrite, input, emit, event, definition };
}

const capture = (work: { project: Project; graph: BlueprintGraph }, nodes: BlueprintNode[]) => captureBlueprintFragment(work.project, work.graph, nodes.map(node => node.id));
const review = (work: { project: Project; graph: BlueprintGraph }, fragment: BlueprintFragment) => reviewBlueprintFragmentPaste(work.project, work.graph, fragment, new Map());

test('组件片段只带选中引用的契约，同图无提示，跨作品即使 ID 同样也逐项显示实际含义', () => {
  const source = component('倒计时', '剩余秒数', '秒数来源'), target = component('商店', '剩余购买次数', '余额来源');
  const snapshot = structuredClone(source.project), initial = capture(source, source.nodes);
  assert.equal(initial.version, 5);
  assert.equal(initial.componentReferences[source.read.id]?.kind, 'state');
  const stateReference = initial.componentReferences[source.write.id];
  assert.ok(stateReference.kind === 'state');
  assert.equal(stateReference.owner?.id, source.graph.id);
  const text = serializeBlueprintFragment(initial), fragment = parseBlueprintFragment('```json\n' + text + '\n```');
  assert.deepEqual(fragment, initial);
  assert.doesNotMatch(text, /"initial"|不分享|scriptBehaviors|entryNodeId/);
  assert.deepEqual(source.project, snapshot);
  assert.equal(review(source, fragment).needsReview, false);
  const other = review(target, fragment);
  assert.equal(other.needsReview, true); assert.deepEqual(other.groups, []); assert.deepEqual(other.conflicts, []);
  assert.equal(other.warnings.length, 7);
  assert.match(other.warnings.join('\n'), /实例状态.*来源：.*倒计时.*剩余秒数.*目标：.*商店.*剩余购买次数/);
  assert.match(other.warnings.join('\n'), /组件字段.*秒数来源.*余额来源.*读写/);
  assert.match(other.warnings.join('\n'), /发送组件消息.*updated.*剩余秒数已改变.*剩余购买次数已改变/);
  assert.match(other.warnings.join('\n'), /组件事件数据.*累计次数.*定时/);

  const before = structuredClone(target.graph), pasted = pasteBlueprintFragment(target.graph, other.fragment, { x: 45, y: 25 });
  assertBlueprintFragmentIntact(before, target.graph, other.fragment, pasted);
  assert.deepEqual(target.graph.nodes.slice(-7).map(node => node.properties), source.nodes.map(node => node.properties));
  assert.equal(target.graph.nodes.find(node => node.id === pasted.nodeIds[1])?.properties.stateId, 'remaining');
  assert.deepEqual(target.graph.componentDefinition, before.componentDefinition);
  const sibling = structuredClone(source.graph); sibling.id = 'same_project_other_component'; source.project.blueprints.push(sibling);
  assert.match(review({ project: source.project, graph: sibling }, fragment).warnings.join('\n'), /继续粘贴会使用目标的声明/);
  source.definition.state![0].name = '同图中已改名';
  const changed = review(source, fragment);
  assert.equal(changed.needsReview, true); assert.match(changed.warnings.join('\n'), /剩余秒数.*同图中已改名/);
});

test('目标变更会使旧确认失效；字段权限、状态列表项和消息载荷不兼容时阻止导入', () => {
  const source = component('来源组件', '来源状态', '来源字段'), target = component('目标组件', '目标状态', '目标字段');
  const fragment = capture(source, source.nodes), approval = review(target, fragment);
  target.definition.fields!.limit.max = 899;
  assert.match(review(target, fragment).warnings.join('\n'), /上限 500.*上限 899/);
  assert.notEqual(review(target, fragment).reviewKey, approval.reviewKey);
  target.definition.capabilities!.variables![0].access = 'read';
  target.definition.messages![0].payloadType = 'string';
  target.definition.state = []; synchronizeBlueprintSignatures(target.project);
  const incompatible = review(target, fragment), conflict = incompatible.conflicts.join('\n');
  assert.match(conflict, /没有声明该实例状态/); assert.match(conflict, /目标变量字段只读/); assert.match(conflict, /消息的载荷类型不兼容/);
  assert.equal(incompatible.fragment, fragment);
  assert.ok(!incompatible.conflicts.some(message => message.startsWith(`「${source.variableRead.name}」`)));

  source.definition.state = [{ id: 'remaining', name: '列表状态', type: 'list', itemType: 'number', initial: [35] }];
  target.definition.state = [{ id: 'remaining', name: '列表状态', type: 'list', itemType: 'string', initial: ['not shared'] }];
  synchronizeBlueprintSignatures(source.project); synchronizeBlueprintSignatures(target.project);
  const list = capture(source, [source.read, source.write]);
  assert.match(review(target, list).conflicts.join('\n'), /列表.*数值.*列表.*文字.*列表项类型不兼容/);
  assert.doesNotMatch(serializeBlueprintFragment(list), /"initial"|\[35\]/);
});

test('旧片段可读取但作用域未知时要显式核对；不能伪造或遗漏新契约条目', () => {
  const source = component('来源组件', '剩余秒数', '来源字段'), target = component('目标组件', '剩余次数', '目标字段');
  const fragment = capture(source, [source.read, source.write, source.input]);
  assert.equal(fragment.version, 5);
  const { componentReferences, ...old } = fragment;
  const legacy = parseBlueprintFragment(JSON.stringify({ ...old, version: 1 }));
  assert.equal(legacy.version, 1);
  for (const current of [source, target]) {
    const result = review(current, legacy);
    assert.deepEqual(result.conflicts, []);
    assert.equal(result.warnings.length, 3);
    assert.match(result.warnings.join('\n'), /片段未记录所属组件或页面的契约.*请显式核对作用域/);
  }
  const plain = createBlueprintGraph('function', '普通图'); target.project.blueprints.push(plain);
  assert.match(review({ project: target.project, graph: plain }, legacy).conflicts.join('\n'), /必须是第二版组件的蓝图实现/);
  const read = componentReferences[source.read.id];
  assert.ok(read.kind === 'state');
  const badReferences = [
    {}, { ...componentReferences, arbitrary: read },
    { ...componentReferences, [source.read.id]: undefined },
    { ...componentReferences, [source.input.id]: undefined },
    { ...componentReferences, [source.read.id]: { ...read, id: 'wrong_state' } },
    { ...componentReferences, [source.read.id]: { ...read, owner: { ...read.owner, id: 'wrong_component' } } },
    { ...componentReferences, [source.read.id]: { ...read, extra: 'not a member of the schema' } },
  ];
  for (const references of badReferences) assert.throws(() => parseBlueprintFragment(JSON.stringify({ ...fragment, componentReferences: references })));
  assert.throws(() => parseBlueprintFragment(JSON.stringify({ ...fragment, version: 1 })));
});

test('组件片段同时保留旧版素材变量种类和界面变换节点', () => {
  const source = component('来源组件', '剩余秒数', '来源字段');
  const assetReader = blueprintNodeDefaults('getVariable'), layout = blueprintNodeDefaults('makeUiTransform');
  source.project.variables.push({ id: 'portrait', name: '立绘', type: 'asset', assetKind: 'image', initial: 'hidden_default', persistent: false });
  assetReader.properties.variableId = 'portrait'; source.graph.nodes.push(assetReader, layout);
  synchronizeBlueprintSignatures(source.project);
  const fragment = capture(source, [source.read, assetReader, layout]);
  assert.equal(fragment.version, 5);
  assert.equal(fragment.assetVariableKinds?.[assetReader.id], 'image');
  assert.deepEqual(parseBlueprintFragment(serializeBlueprintFragment(fragment)), fragment);
  assert.doesNotMatch(serializeBlueprintFragment(fragment), /hidden_default/);
});

function messagePage(work: ReturnType<typeof component>, hostPage: 'main' | 'preferences') {
  const graph = createBlueprintGraph('ui', '消息接收'); graph.id = 'message_receiver'; graph.uiPageId = 'ui:main';
  const event = blueprintNodeDefaults('eventComponentMessage'); event.properties = { pageId: graph.uiPageId, message: 'updated' };
  graph.nodes.push(event); work.project.blueprints.push(graph);
  work.project.ui.components.push(uiComponentSchema.parse({ id: 'sender', name: '发送对象', kind: 'panel', page: hostPage, x: .2, y: .2, width: .2, height: .2,
    scriptBehaviors: [{ id: 'attached', graphId: work.graph.id, event: 'click', definition: true, version: 2, inputs: {} }] }));
  synchronizeBlueprintSignatures(work.project);
  return { project: work.project, graph, event };
}

test('页面订阅核对本页发布者及载荷，不把其他页面的同名消息当成本页来源', () => {
  const source = messagePage(component('倒计时', '剩余秒数', '秒数来源'), 'main');
  const target = messagePage(component('商店', '剩余购买次数', '余额来源'), 'preferences');
  target.graph.nodes = target.graph.nodes.filter(node => node.id !== target.event.id);
  const fragment = capture(source, [source.event]);
  assert.equal(fragment.version, 5);
  const comparison = review(target, fragment);
  assert.deepEqual(comparison.conflicts, []);
  assert.match(comparison.warnings.join('\n'), /接收页面消息.*来源：.*倒计时.*目标：.*本页未配置发送组件/);
  const incorrectlyScoped = { ...target.graph, uiPageId: 'ui:preferences' };
  assert.match(review({ ...target, graph: incorrectlyScoped }, fragment).conflicts.join('\n'), /不属于目标图的页面或方案/);
  target.project.ui.components.find(item => item.id === 'sender')!.page = 'main';
  const mounted = review(target, fragment);
  assert.match(mounted.warnings.join('\n'), /本页配置的发送组件：.*倒计时.*本页配置的发送组件：.*商店/);
  assert.notEqual(mounted.reviewKey, comparison.reviewKey);
  const otherGraph = createBlueprintGraph('function', '同名异类型组件');
  otherGraph.componentDefinition = { version: 2, messages: [{ name: 'updated', payloadType: 'string' }], capabilities: { emits: ['updated'] } };
  target.project.blueprints.push(otherGraph);
  assert.match(review(target, fragment).conflicts.join('\n'), /同名消息的载荷类型不一致/);
});

test('两个不同名称的同页消息事件不被误判成重复订阅', () => {
  const source = messagePage(component('倒计时', '剩余秒数', '秒数来源'), 'main');
  const sibling = createBlueprintGraph('ui', '新的消息页图'); sibling.uiPageId = source.graph.uiPageId;
  const event = blueprintNodeDefaults('eventComponentMessage'); event.properties = { pageId: sibling.uiPageId!, message: 'not_updated' }; sibling.nodes.push(event);
  source.project.blueprints.push(sibling);
  const fragment = capture(source, [source.event]);
  assert.doesNotMatch(review({ project: source.project, graph: sibling }, fragment).warnings.join('\n'), /相同条件/);
  event.properties.message = 'updated';
  assert.match(review({ project: source.project, graph: sibling }, fragment).warnings.join('\n'), /相同条件/);
});

function routeGraph(project: Project, id: string, field: 'caption' | 'speaker') {
  const graph = createBlueprintGraph('function', id);
  graph.id = id;
  graph.exposedInputs = [blueprintPin('caption', '正文', 'input', 'component'), blueprintPin('speaker', '发言人', 'input', 'component')];
  graph.componentDefinition = { version: 2, routes: { [field]: { kind: 'text', binding: field === 'caption' ? 'dialogue' : 'speaker' } } };
  project.blueprints.push(graph);
  return graph;
}

function pasteRoutes(project: Project, graph: BlueprintGraph, fragment: BlueprintFragment) {
  return mutateProject(project, (draft, before) => {
    const target = draft.blueprints.find(item => item.id === graph.id)!;
    const inserted = pasteBlueprintFragment(target, fragment, { x: 20, y: 40 });
    synchronizeBlueprintSignatures(draft, before);
    assertBlueprintFragmentIntact(graph, projectReadSnapshot(draft).blueprints.find(item => item.id === graph.id)!, fragment, inserted);
    syncUiBehaviorRoutesFromGraph(target, true, inserted.nodeIds);
  });
}

test('组件路由粘贴按公开字段拒绝重复占用，原节点、连线与声明不变', () => {
  const project = createProject(), graph = routeGraph(project, 'source_routes', 'caption');
  syncUiBehaviorGraphFromRoutes(graph);
  const fragment = capture({ project, graph }, graph.nodes.filter(node => node.type !== 'event'));
  assert.equal(fragment.links.length, 1);
  const before = structuredClone(project);
  assert.throws(() => pasteRoutes(project, graph, fragment), /“正文”的页面功能接线重复，未粘贴/);
  assert.deepEqual(project, before);

  const legacy = routeGraph(project, 'legacy_routes', 'caption');
  assert.equal(legacy.links.length, 0);
  const beforeLegacy = structuredClone(project);
  assert.throws(() => pasteRoutes(project, legacy, fragment), /“正文”的页面功能接线重复/);
  assert.deepEqual(project, beforeLegacy);

  delete graph.componentDefinition!.routes;
  const beforeCanvasOnly = structuredClone(project);
  assert.throws(() => pasteRoutes(project, graph, fragment), /“正文”的页面功能接线重复/);
  assert.deepEqual(project, beforeCanvasOnly);
});

test('组件路由粘贴可增加未占用字段，保留既有路由并拒绝片段内部重复', () => {
  const project = createProject(), source = routeGraph(project, 'route_source', 'speaker'), target = routeGraph(project, 'route_target', 'caption');
  const unprojected = routeGraph(project, 'route_unprojected', 'caption');
  for (const graph of [source, target]) syncUiBehaviorGraphFromRoutes(graph);
  const fragment = capture({ project, graph: source }, source.nodes.filter(node => node.type !== 'event'));
  const before = structuredClone(project);
  for (const graph of [target, unprojected]) {
    const added = pasteRoutes(project, graph, fragment).blueprints.find(item => item.id === graph.id)!;
    assert.deepEqual(added.componentDefinition?.routes, { caption: { kind: 'text', binding: 'dialogue' }, speaker: { kind: 'text', binding: 'speaker' } });
    assert.deepEqual(added.componentDefinition?.targets, { speaker: 'text' });
    assert.deepEqual(added.nodes.slice(0, graph.nodes.length), graph.nodes);
    assert.deepEqual(added.links.slice(0, graph.links.length), graph.links);
    assert.equal(added.nodes.length, graph.nodes.length + 2);
    assert.equal(added.links.length, graph.links.length + 1);
  }
  assert.deepEqual(project, before);

  pasteBlueprintFragment(source, fragment, { x: 30, y: 50 });
  const double = capture({ project, graph: source }, source.nodes.filter(node => node.type !== 'event'));
  const beforeDuplicate = structuredClone(project);
  assert.throws(() => pasteRoutes(project, target, double), /“发言人”的页面功能接线重复/);
  assert.deepEqual(project, beforeDuplicate);
});
