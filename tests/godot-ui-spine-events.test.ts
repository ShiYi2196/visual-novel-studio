import assert from 'node:assert/strict';
import test from 'node:test';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { blueprintNodeDefaults, blueprintPin, callablePins, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import type { IrExpr, LoweredBlueprintGraph } from '../src/core/blueprints/ir';
import { projectSchema, type BlueprintGraph, type BlueprintNode, type Project } from '../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { addProjectGraphs } from '../src/core/project-resources';
import { ensureUiSpineEvent, ensureUiVideoEvent, uiEventAuthoringGraph } from '../src/core/ui-logic';
import { insertUiAuthoringObject } from '../src/core/ui-object-recipes';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { validateProject } from '../src/core/validate';
import { parseProject, serializeProjectForSave } from '../src/desktop/project-store';
import { prepareGodotCalledPage } from '../src/runtime/godot-game-page';
import { compileGodotStory } from '../src/runtime/godot-story';
import { godotUiEvents } from '../src/runtime/godot-ui-events';
import { spineGamePage } from './fixtures/godot-ui-spine';

function wire(graph: BlueprintGraph, source: BlueprintNode, output: string, target: BlueprintNode, input: string) {
  const problem = connectBlueprintPins(graph, source.id, output, target.id, input);
  assert.equal(problem, undefined);
}

const snapshot = { assetId: 'asset', animation: 'string', skin: 'string', position: 'number', duration: 'number', error: 'string' } as const;

function addSnapshotReceiver(project: Project) {
  const receiver = createBlueprintGraph('function', '接收动画快照');
  receiver.exposedInputs = Object.entries(snapshot).map(([id, type]) => blueprintPin(id.toLowerCase(), id, 'input', type));
  addProjectGraphs(project, receiver);
  return receiver;
}

function connectSnapshot(graph: BlueprintGraph, entry: BlueprintNode, receiver: BlueprintGraph) {
  const call = blueprintNodeDefaults('callFunction');
  call.properties.graphId = receiver.id;
  call.pins = callablePins(receiver);
  graph.nodes.push(call);
  wire(graph, entry, 'exec', call, 'exec_in');
  for (const pin of receiver.exposedInputs) wire(graph, entry, pin.name, call, 'arg_' + pin.id);
  return call;
}

function assertSnapshot(program: LoweredBlueprintGraph, receiver: BlueprintGraph) {
  const statements = program.blocks.flatMap(block => block.statements);
  const call = statements.find(statement => statement.kind === 'callGraph');
  assert.ok(call?.kind === 'callGraph');
  assert.equal(call.graphId, receiver.id);
  assert.deepEqual(program.inputTypes, Object.fromEntries(Object.entries(snapshot).map(([id, type]) => ['spine:' + id, type])));
  for (const [id, dataType] of Object.entries(snapshot)) {
    const argument: IrExpr = call.args[id.toLowerCase()];
    assert.ok(argument.kind === 'readArg');
    assert.equal(argument.inputId, 'spine:' + id);
    assert.equal(argument.dataType, dataType);
  }
  return statements;
}

test('同页骨骼完成和失败分别传递六项快照，视频失败使用独立入口和输入', async () => {
  const { project, page, left, right } = await spineGamePage();
  left.spine = { ...left.spine, loop: false };
  project.assets.push({ id: 'film', name: '影片', kind: 'video', category: 'video', path: 'assets/film.webm' });
  ensureAssetAssignments(project);
  const owner = insertUiObject(project, page.id, undefined, { name: '放映机', x: .1, y: .1, width: .2, height: .2 });
  const video = addUiObjectComponent(project, page.id, owner.id, 'video', { assetId: 'film' });
  const graph = uiEventAuthoringGraph(project, page.id, '播放反馈');
  const close = graph.nodes.find(node => node.type === 'closeUiPage')!;
  const receiver = addSnapshotReceiver(project);
  for (const trigger of ['completed', 'failed'] as const) {
    const entry = ensureUiSpineEvent(project, graph, left.id, page.id, trigger);
    const call = connectSnapshot(graph, entry, receiver);
    wire(graph, call, 'exec_out', close, 'exec_in');
  }
  ensureUiSpineEvent(project, graph, right.id, page.id, 'failed');
  const failed = ensureUiVideoEvent(project, graph, video.id, page.id, 'failed');
  const videoClose = structuredClone(close);
  videoClose.id = blueprintNodeDefaults('closeUiPage').id;
  graph.nodes.push(videoClose);
  wire(graph, failed, 'exec', videoClose, 'exec_in');
  wire(graph, failed, 'error', videoClose, 'result');
  requireProjectFormat(project, pageAndBindingFormat(project));
  const parsed = projectSchema.parse(project);
  const original = structuredClone(parsed);
  const { book, diagnostics, warnings } = compileGodotStory(parsed, {}, 'spine-events');
  assert.deepEqual([...diagnostics, ...warnings], []);
  assert.deepEqual(parsed, original);
  const { layers } = Object.values(book.pageCalls!)[0].variants[0].page;
  const handlers = layers.find(layer => layer.id === left.id)!.spineEvents!;
  const videoHandlers = layers.find(layer => layer.id === video.id)!.videoEvents!;
  assert.equal(layers.find(layer => layer.id === right.id)?.spineEvents, undefined);
  assert.equal(new Set([...handlers.completed!, ...handlers.failed!, ...videoHandlers.failed!]).size, 3);
  assert.deepEqual(book.uiEvents!.entries[videoHandlers.failed![0]].inputTypes, { 'video:error': 'string' });
  for (const indices of [handlers.completed!, handlers.failed!]) {
    assert.equal(indices.length, 1);
    const statements = assertSnapshot(book.uiEvents!.entries[indices[0]], receiver);
    assert.ok(statements.some(statement => statement.kind === 'effect' && statement.effectId === 'writePageOutputs' && statement.args.length === 4));
  }
});

test('只有能自动完成的非循环骨骼动画可以作为唯一关闭途径', async () => {
  const { project, page, left } = await spineGamePage();
  for (const button of page.components.filter(component => component.kind === 'button')) button.visible = false;
  const graph = uiEventAuthoringGraph(project, page.id, '关闭页面');
  const close = graph.nodes.find(node => node.type === 'closeUiPage')!;
  const prepare = () => prepareGodotCalledPage(project, 'spine-close', { pageId: page.id, inputs: {}, outputs: [] },
    () => undefined, [], {}, godotUiEvents(project));
  const failed = ensureUiSpineEvent(project, graph, left.id, page.id, 'failed');
  wire(graph, failed, 'exec', close, 'exec_in');
  assert.throws(prepare, /退出操作/);
  const completed = ensureUiSpineEvent(project, graph, left.id, page.id, 'completed');
  wire(graph, completed, 'exec', close, 'exec_in');
  assert.throws(prepare, /退出操作/);
  left.spine = { ...left.spine, loop: false, autoplay: false };
  assert.throws(prepare, /退出操作/);
  left.spine.autoplay = true;
  left.spine.speed = 0;
  assert.throws(prepare, /退出操作/);
  left.spine.speed = 1;
  const prepared = prepare();
  assert.equal(prepared.page.layers.find(layer => layer.id === left.id)?.spineEvents?.completed?.length, 1);
});

test('标题和常驻画布只接事件也能分别读取完成与失败快照，同素材的普通页不接收回调', async () => {
  const { project, hud, asset } = await spineGamePage();
  const canvas = project.gameRuntime!.pageId;
  assert.ok(canvas);
  project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' } };
  insertUiAuthoringObject(project, 'ui:main', 'button', { text: '开始游戏', action: 'start', y: .85 });
  const owner = insertUiObject(project, 'ui:main', undefined, { name: '开场动画', x: .25, y: .1, width: .5, height: .5 });
  hud.spine = { ...hud.spine, loop: false };
  const title = addUiObjectComponent(project, 'ui:main', owner.id, 'spine', { assetId: asset.id, spine: { ...hud.spine } });
  const receiver = addSnapshotReceiver(project);
  const sources = [{ pageId: 'ui:main', target: title }, { pageId: canvas, target: hud }].map(({ pageId, target }) => {
    const graph = uiEventAuthoringGraph(project, pageId, target.name ?? '动画反馈');
    const completed = ensureUiSpineEvent(project, graph, target.id, pageId, 'completed');
    const failed = ensureUiSpineEvent(project, graph, target.id, pageId, 'failed');
    connectSnapshot(graph, completed, receiver);
    connectSnapshot(graph, failed, receiver);
    return { pageId, graph, target, completed, failed };
  });
  requireProjectFormat(project, pageAndBindingFormat(project));
  const parsed = parseProject(JSON.parse(serializeProjectForSave(project))).project;
  const errors = validateProject(parsed).filter(issue => issue.severity === 'error');
  assert.deepEqual(errors, []);
  const bindings = godotUiEvents(parsed);
  for (const [source, other] of [[sources[0], sources[1]], [sources[1], sources[0]]]) {
    for (const trigger of ['completed', 'failed'] as const) {
      const entry = { graphId: source.graph.id, nodeId: source[trigger].id };
      assert.throws(() => bindings.bind(other.pageId, [entry], trigger), /不能作为当前页面的事件入口/);
    }
  }
  assert.equal(bindings.data(), undefined);
  const { book, warnings, diagnostics } = compileGodotStory(parsed, { flowStart: 'title' }, 'spine-snapshots');
  assert.deepEqual([...diagnostics, ...warnings], []);
  assert.equal(book.title?.spineControls, undefined);
  assert.equal(book.hud?.spineControls, undefined);
  const indices = new Set<number>();
  for (const source of sources) {
    const layers = source.target === title ? book.title!.items : book.hud!.layers;
    const layer = layers.find(item => item.id === source.target.id);
    assert.ok(layer?.spineIndex !== undefined);
    const sample = book.pageSpines![layer.spineIndex];
    assert.equal(sample.assetId, asset.id);
    assert.equal(sample.frame.width, layer.frame.width);
    for (const trigger of ['completed', 'failed'] as const) {
      const handlers: number[] | undefined = layer.spineEvents?.[trigger];
      assert.ok(handlers && handlers.length === 1);
      indices.add(handlers[0]);
      const program: LoweredBlueprintGraph = book.uiEvents!.entries[handlers[0]];
      assert.equal(program.graphId, source.graph.id);
      assert.equal(program.entries[0].id, 'entry:' + source[trigger].id);
      assertSnapshot(program, receiver);
    }
  }
  assert.equal(indices.size, 4);
  const ordinary = Object.values(book.pageCalls!)[0].variants[0].page;
  assert.ok(ordinary.layers.every(layer => !layer.spineEvents));
});

test('普通游戏页报告失效的骨骼目标', async () => {
  const { project, page, left } = await spineGamePage();
  const events = uiEventAuthoringGraph(project, page.id, '骨骼反馈');
  const entry = ensureUiSpineEvent(project, events, left.id, page.id, 'completed');
  wire(events, entry, 'exec', events.nodes.find(node => node.type === 'closeUiPage')!, 'exec_in');
  entry.properties.componentId = 'missing';
  const invalid = compileGodotStory(project, {}, 'missing-spine');
  assert.ok(invalid.diagnostics.some(issue => /找不到骨骼控件.*missing/.test(issue.message)));
});
