import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { blueprintCardSummary } from '../src/core/blueprint-card-summary';
import { componentBlueprintPins } from '../src/core/component-v2-blueprint';
import { blueprintGraphSchema, createProject, type BlueprintGraph, type UiComponent } from '../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { projectReferences, projectShape, rewriteReferences } from '../src/core/project-references';
import { uiBehaviorDefinitionProblem, uiBehaviorIsRouteOnly } from '../src/core/ui-behavior-definition';
import { materializeUiBehaviorRouteNodes, materializeUiBehaviorRouteNodesInPlace, parseUiComponentRouteProperty, serializeUiComponentRoute, syncUiBehaviorGraphFromRoutes, syncUiBehaviorRoutesFromGraph, uiComponentRouteNodeProblems, uiComponentRouteSummary } from '../src/core/ui-behavior-graph';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { validateProject } from '../src/core/validate';
import { compileProject } from '../src/runtime/compiler';
import { hungryLambPages, hungryLambVisualRouteVersion } from '../scripts/lib/hungry-lamb-interface';
import { migrateHungryLambPackage } from '../scripts/lib/hungry-lamb-page-logic';

function declaration(): BlueprintGraph {
  return { id: 'page_logic', name: '页面逻辑', kind: 'function', nodes: [], links: [], exposedOutputs: [],
    exposedInputs: [blueprintPin('caption', '正文', 'input', 'component'), blueprintPin('button', '开始按钮', 'input', 'component'), blueprintPin('other', '备用组件', 'input', 'component')],
    componentDefinition: { version: 2, routes: { button: { kind: 'action', action: 'start' }, caption: { kind: 'text', binding: 'dialogue' } } } };
}

function routePair(graph: BlueprintGraph, inputId: string) {
  const reader = graph.nodes.find(node => node.type === 'getInput' && node.properties.inputId === inputId);
  const link = graph.links.find(link => link.fromNodeId === reader?.id && link.toPinId === 'target');
  const node = graph.nodes.find(node => node.id === link?.toNodeId);
  assert.ok(reader && link && node);
  return { reader, link, node };
}

test('旧定义按公开字段顺序投影；节点、连线标识稳定且不会覆盖已有流程或便签', () => {
  const original = declaration(), before = structuredClone(original);
  const graph = materializeUiBehaviorRouteNodes(original);
  assert.deepEqual(original, before);
  assert.deepEqual(materializeUiBehaviorRouteNodes(original), graph);
  assert.equal(graph.nodes.length, 4); assert.equal(graph.links.length, 2);
  const caption = routePair(graph, 'caption'), button = routePair(graph, 'button');
  assert.ok(caption.reader.x < caption.node.x && caption.node.y < button.node.y);
  assert.deepEqual([caption.link.fromPinId, caption.link.toPinId], ['value', 'target']);
  assert.deepEqual(button.node.pins, [blueprintPin('target', '目标组件', 'input', 'component')]);
  assert.equal(blueprintCardSummary(createProject(), graph, button.node), '按钮操作 · 开始新游戏');
  assert.equal(uiComponentRouteSummary(parseUiComponentRouteProperty(caption.node)!), '系统文字 · 对白正文');
  assert.deepEqual(uiComponentRouteNodeProblems(graph), []);
  assert.equal(uiBehaviorIsRouteOnly(graph), true);
  const note = blueprintNodeDefaults('comment'), event = blueprintNodeDefaults('event');
  note.id = caption.node.id; event.id = caption.link.id;
  original.nodes.push(note, event);
  materializeUiBehaviorRouteNodesInPlace(original);
  const ids = [...original.nodes, ...original.links].map(item => item.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every(id => /^[a-z][a-z0-9_]{0,63}$/.test(id)));
  assert.ok(note.y > routePair(original, 'button').node.y && event.y > routePair(original, 'button').node.y);
  assert.equal(blueprintGraphSchema.safeParse(original).success, true);
  assert.deepEqual(materializeUiBehaviorRouteNodes(original), original);
});

test('节点选择、改接与断线同步回声明；删除最后一对不会复活，查看空旧图不会清空路由', () => {
  const graph = declaration(), routes = structuredClone(graph.componentDefinition!.routes);
  syncUiBehaviorRoutesFromGraph(graph);
  assert.deepEqual(graph.componentDefinition!.routes, routes);
  materializeUiBehaviorRouteNodesInPlace(graph);
  const button = routePair(graph, 'button'), caption = routePair(graph, 'caption');
  button.node.properties.route = serializeUiComponentRoute({ kind: 'action', action: 'return' });
  syncUiBehaviorRoutesFromGraph(graph);
  assert.deepEqual(graph.componentDefinition!.routes!.button, { kind: 'action', action: 'return' });
  assert.deepEqual(graph.componentDefinition!.targets, { caption: 'text', button: 'button' });
  const other = blueprintNodeDefaults('getInput'); other.properties.inputId = 'other'; other.pins[0].dataType = 'component'; graph.nodes.push(other);
  assert.equal(connectBlueprintPins(graph, other.id, 'value', button.node.id, 'target'), undefined);
  graph.links = graph.links.filter(link => link.id !== caption.link.id);
  syncUiBehaviorRoutesFromGraph(graph);
  assert.deepEqual(graph.componentDefinition!.routes, { other: { kind: 'action', action: 'return' } });
  (graph.componentDefinition!.routes ??= {}).caption = { kind: 'text', binding: 'speaker' };
  syncUiBehaviorGraphFromRoutes(graph);
  assert.equal(routePair(graph, 'caption').node.id, caption.node.id);
  assert.equal(routePair(graph, 'caption').reader.id, caption.reader.id);
  graph.nodes = []; graph.links = [];
  syncUiBehaviorRoutesFromGraph(graph, true);
  assert.equal(graph.componentDefinition!.routes, undefined);
});

test('侧栏增改删路由保留手调位置、共用的读取节点、便签与执行线', () => {
  const graph = materializeUiBehaviorRouteNodes(declaration());
  const caption = routePair(graph, 'caption'), button = routePair(graph, 'button');
  caption.reader.x = -180; caption.node.y = 937;
  const event = blueprintNodeDefaults('event'), finish = blueprintNodeDefaults('return'), note = blueprintNodeDefaults('comment');
  graph.nodes.push(event, finish, note);
  assert.equal(connectBlueprintPins(graph, event.id, 'exec', finish.id, 'exec_in'), undefined);
  const execution = structuredClone(graph.links.at(-1));
  const read = blueprintNodeDefaults('getUiProperty'); graph.nodes.push(read);
  assert.equal(connectBlueprintPins(graph, button.reader.id, 'value', read.id, 'componentId'), undefined);
  graph.componentDefinition!.routes = { caption: { kind: 'text', binding: 'speaker' }, other: { kind: 'stageDisplay' } };
  syncUiBehaviorGraphFromRoutes(graph);
  assert.equal(routePair(graph, 'caption').node.id, caption.node.id);
  assert.equal(caption.reader.x, -180); assert.equal(caption.node.y, 937);
  assert.deepEqual(parseUiComponentRouteProperty(caption.node), { kind: 'text', binding: 'speaker' });
  assert.deepEqual(parseUiComponentRouteProperty(routePair(graph, 'other').node), { kind: 'stageDisplay' });
  assert.ok(graph.nodes.includes(note) && graph.nodes.includes(button.reader) && !graph.nodes.includes(button.node));
  assert.ok(graph.links.some(link => link.fromNodeId === button.reader.id && link.toNodeId === read.id));
  assert.deepEqual(graph.links.find(link => link.id === execution?.id), execution);
  assert.deepEqual(uiComponentRouteNodeProblems(graph), []);
});

test('错误的功能、非组件输入、冲突接线和不适用的函数实现均给出节点级诊断', () => {
  const graph = materializeUiBehaviorRouteNodes(declaration()), button = routePair(graph, 'button');
  const duplicate = blueprintNodeDefaults('uiComponentRoute'); graph.nodes.push(duplicate);
  assert.equal(connectBlueprintPins(graph, button.reader.id, 'value', duplicate.id, 'target'), undefined);
  syncUiBehaviorRoutesFromGraph(graph);
  assert.equal(graph.componentDefinition!.routes!.button, undefined);
  assert.equal(uiComponentRouteNodeProblems(graph).filter(issue => issue.message.includes('重复')).length, 2);
  duplicate.properties.route = '{'; assert.equal(parseUiComponentRouteProperty(duplicate), undefined);
  duplicate.properties.route = '{"kind":"action","action":"blueprint"}';
  assert.ok(uiComponentRouteNodeProblems(graph).some(issue => issue.nodeId === duplicate.id && issue.message.includes('配置无效')));
  button.reader.properties.inputId = 'missing'; delete graph.componentDefinition;
  const problems = uiComponentRouteNodeProblems(graph);
  for (const message of ['函数蓝图', '公开组件输入']) assert.ok(problems.some(issue => issue.nodeId === button.node.id && issue.message.includes(message)));
  const script = declaration(); script.script = { version: 1, language: 'vns-ts', source: 'function on_event(): void { return; }' };
  assert.deepEqual(materializeUiBehaviorRouteNodes(script), script);
});

test('节点化纯路由不编译执行入口；同图添加执行流后既投影按钮操作又编译事件', () => {
  const project = createProject('页面接线与流程'), graph = declaration();
  delete graph.componentDefinition!.routes!.caption;
  graph.nodes.push(blueprintNodeDefaults('comment'));
  materializeUiBehaviorRouteNodesInPlace(graph);
  project.blueprints = [graph]; requireProjectFormat(project, pageAndBindingFormat(project));
  const bounds = { x: 0, y: 0, width: .3, height: .1, text: '', page: 'main' as const };
  project.ui.components = [{ ...bounds, id: 'page_owner', kind: 'panel', objectRoot: true,
    scriptBehaviors: [{ version: 2 as const, id: 'mount_logic', definition: true, graphId: graph.id, event: 'show', inputs: { button: { source: 'component', componentId: 'start_button' } } }] },
  { ...bounds, width: 1, height: 1, id: 'start_button', kind: 'button', objectId: 'page_owner' }];
  project.ui.pages = { main: { layout: 'custom' } };
  assert.equal(uiBehaviorIsRouteOnly(graph), true);
  const pure = compileProject(project);
  assert.deepEqual(pure.diagnostics.filter(issue => issue.severity === 'error'), []);
  assert.doesNotMatch(pure.files['game/story.rpy'], /label vn_blueprint_page_logic/);
  const event = blueprintNodeDefaults('event'), wait = blueprintNodeDefaults('delay');
  graph.componentDefinition!.events = [{ id: 'show', event: 'show', entryNodeId: event.id }];
  event.pins = componentBlueprintPins(project, graph, event)!;
  graph.nodes.push(event, wait); wait.properties.seconds = 3.75;
  assert.equal(connectBlueprintPins(graph, event.id, 'exec', wait.id, 'exec_in'), undefined);
  assert.equal(uiBehaviorIsRouteOnly(graph), false); assert.equal(uiBehaviorDefinitionProblem(graph), undefined);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const resolved = resolveUiControllerPage(project, project.ui.components);
  assert.deepEqual(resolved.problems, []); assert.equal(resolved.components.find(component => component.id === 'start_button')?.action, 'start');
  const mixed = compileProject(project);
  assert.deepEqual(mixed.diagnostics.filter(issue => issue.severity === 'error'), []);
  assert.match(mixed.files['game/story.rpy'], /label vn_blueprint_page_logic[^]*?3\.75/);
  assert.ok(!Object.values(mixed.sourceMap).some(origin => origin.nodeId === routePair(graph, 'button').node.id));
});

test('按钮执行蓝图的内嵌引用与声明引用都能追踪和重映射', () => {
  const project = createProject(), graph = declaration(), target = createBlueprintGraph('function', '检查结局');
  target.id = 'check_ending'; graph.componentDefinition!.routes!.button = { kind: 'action', action: 'blueprint', blueprintId: target.id };
  materializeUiBehaviorRouteNodesInPlace(graph); project.blueprints.push(graph, target);
  const references = projectReferences(project).filter(found => found.kind === 'graph' && found.id === target.id && found.role === 'use');
  assert.ok(references.some(found => found.path.includes('properties') && found.path.includes('route')));
  assert.ok(references.some(found => found.path.includes('componentDefinition') && found.path.includes('routes')));
  const renamed = rewriteReferences(project, projectShape, found => found.kind === 'graph' && found.id === target.id ? 'new_ending' : undefined);
  const next = renamed.blueprints[0], expected = { kind: 'action', action: 'blueprint', blueprintId: 'new_ending' } as const;
  assert.deepEqual(parseUiComponentRouteProperty(routePair(next, 'button').node), expected);
  assert.deepEqual(next.componentDefinition!.routes!.button, expected);
  assert.equal(uiComponentRouteSummary(expected, renamed), '按钮操作 · 执行蓝图 · 检查结局');
});

test('当前组件定义的路由投影与落盘使用同一版本契约', () => {
  const project = createProject(), graph = declaration(); project.blueprints.push(graph);
  requireProjectFormat(project, pageAndBindingFormat(project)); assert.equal(project.schemaVersion, 23);
  const projected = materializeUiBehaviorRouteNodes(graph);
  assert.equal(pageAndBindingFormat(project), 23); assert.equal(graph.nodes.length, 0);
  project.ui.components.push({ id: 'music', kind: 'panel', page: 'main', text: '', x: 0, y: 0, width: 1, height: 1,
    audioSource: { version: 1, mixer: 'music', autoplay: false, loop: true, volume: 1, fadeIn: 0, fadeOut: 0 } });
  requireProjectFormat(project, pageAndBindingFormat(project)); assert.equal(project.schemaVersion, 48);
  assert.deepEqual(materializeUiBehaviorRouteNodes(graph), projected); assert.equal(pageAndBindingFormat(project), 48);
  project.blueprints[0] = projected;
  requireProjectFormat(project, pageAndBindingFormat(project)); assert.equal(project.schemaVersion, 48);
});

test('饿殍按目标版本生成：旧包幂等，新包将十一页及共用定义全部节点化', () => {
  const source = createProject('饿殍接线夹具'), shared = declaration();
  shared.id = 'studio_dialogue_presentation'; shared.name = '对白呈现'; source.blueprints.push(shared);
  const bounds = { x: 0, y: 0, width: 1, height: 1, text: '' };
  for (const page of hungryLambPages) {
    const owner = `hl_${page.toLowerCase()}_owner`, target = `hl_${page.toLowerCase()}_part`;
    (source.ui.pages ??= {})[page] = { layout: 'custom' };
    const component: UiComponent = { ...bounds, id: target, page, kind: page === 'say' ? 'text' : 'button', objectId: owner };
    source.ui.components.push({ ...bounds, id: owner, page, kind: 'panel', objectRoot: true,
      controller: { version: 1, routes: [page === 'say' ? { kind: 'text', binding: 'dialogue', targetId: target } : { kind: 'action', action: 'gallery', targetId: target }] } }, component);
  }
  source.assets.push({ id: 'music', name: '配乐', kind: 'audio', path: 'assets/music.ogg' }, { id: 'mark', name: '提示', kind: 'image', path: 'assets/mark.png' });
  source.ui.continueIndicatorId = 'mark'; source.ui.continueIndicatorWidth = 42;
  const legacy = migrateHungryLambPackage(source, '1.1.0'), original = structuredClone(legacy);
  assert.equal(legacy.schemaVersion, 23); assert.deepEqual(migrateHungryLambPackage(legacy, '1.1.0'), legacy);
  const next = migrateHungryLambPackage(legacy, hungryLambVisualRouteVersion);
  assert.deepEqual(legacy, original); assert.equal(next.schemaVersion, 23);
  const definitions = next.blueprints.filter(graph => graph.componentDefinition?.routes);
  assert.equal(definitions.length, 12);
  for (const graph of definitions) {
    assert.equal(graph.links.length, Object.keys(graph.componentDefinition!.routes!).length);
    assert.deepEqual(uiComponentRouteNodeProblems(graph), []);
  }
  assert.deepEqual(migrateHungryLambPackage(next, hungryLambVisualRouteVersion), next);
});
