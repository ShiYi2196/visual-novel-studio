import assert from 'node:assert/strict';
import test from 'node:test';
import { availableEditorPages, editorPageExtension, editorPagePresets } from '../src/core/editor-pages';
import { planExtension } from '../src/core/extensions';
import { gamePresetCall } from '../src/core/game-presets';
import { synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createProject, newNode } from '../src/core/model';
import { compileGodotStory } from '../src/runtime/godot-story';
import { godotUiEvents } from '../src/runtime/godot-ui-events';
import { bundledSource, control, expectCandidate, install, pageGraphOf } from './helpers/extension-packages';

test('扩展场景的工作区随安装启用，解除关联后仍能使用相同的游戏页、结果和确认操作', () => {
  const original = createProject('场景扩展边界');
  const source = bundledSource('studio.tide-archive-1.3.0');
  const packageId = source.manifest.id;
  assert.deepEqual(availableEditorPages(original), []);
  const project = expectCandidate(install(original, source));
  const [page] = availableEditorPages(project);
  assert.equal(editorPageExtension(project, page.id)?.id, packageId);
  const scene = editorPagePresets(project, page.id).find(item => item.scene)!;
  assert.ok(scene);
  const removed = expectCandidate(planExtension(project, { kind: 'remove', packageId }));
  assert.deepEqual(availableEditorPages(removed), []);
  assert.ok(!removed.gamePresets?.some(item => item.id === scene.id));
  assert.deepEqual(compileGodotStory(project, {}, 'installed').diagnostics, []);
  const call = newNode('minigame', project.scenes[0].id);
  assert.ok(call.kind === 'minigame');
  Object.assign(call, { template: 'preset', presetId: scene.id, success: project.entryId, cancel: project.entryId });
  project.nodes.push(call);
  assert.equal(planExtension(project, { kind: 'remove', packageId }).canApply, false);
  const detached = expectCandidate(planExtension(project, { kind: 'detach', packageId }));
  assert.equal(editorPageExtension(detached, page.id), undefined);
  assert.deepEqual(gamePresetCall(detached, call), gamePresetCall(project, call));
  for (const work of [project, detached]) {
    const before = structuredClone(work);
    const { diagnostics, book, warnings } = compileGodotStory(work, { entryId: call.id }, 'scene');
    assert.deepEqual(diagnostics, []);
    assert.deepEqual(warnings.filter(item => item.ui?.customPageId === scene.pageId), []);
    const node: (typeof book.nodes)[string] = book.nodes[call.id];
    assert.ok(node?.kind === 'gamePage');
    assert.equal(node.page.pageId, scene.pageId);
    assert.deepEqual(node.page.outputs, { clue: '', point_id: '' });
    assert.equal(node.success, project.entryId);
    assert.equal(node.cancel, project.entryId);
    assert.equal(node.page.layers.filter(item => item.button?.events?.length).length, 5);
    assert.equal(book.ui.confirmations?.length, 1);
    const instructions = book.uiEvents?.entries.flatMap(entry => entry.blocks.flatMap(block => block.statements)) ?? [];
    assert.ok(instructions.some(item => item.kind === 'suspend' && item.suspendKind === 'confirm'));
    assert.ok(instructions.some(item => item.kind === 'effect' && item.effectId === 'writePageOutputs'));
    assert.deepEqual(work, before);
  }
  call.presetOutputs = { clue: 'gone' };
  const issue = compileGodotStory(project, { entryId: call.id }, 'bad-result').diagnostics.find(item => item.nodeId === call.id);
  assert.ok(issue && issue.message.includes(scene.name));
  assert.match(issue.message, /同类型且可写/);
});

function ordinaryPage() {
  const project = createProject('通用游戏页面');
  project.ui.customPages.push({ id: 'counter', name: '计数页', modal: true, components: [control('finish', 'custom', 'button', { text: '提交' })] });
  project.ui.pageInterfaces = { counter: { version: 1,
    inputs: [{ id: 'amount', name: '本轮数量', direction: 'input', dataType: 'number', required: false, defaultValue: 3 }],
    outputs: [{ id: 'total', name: '合计', direction: 'output', dataType: 'number', required: false, defaultValue: 9 }],
  } };
  project.gamePresets = [{ id: 'calculate', name: '计算', pageId: 'counter', inputs: { amount: 2 } }];
  project.variables.push({ id: 'score', name: '分数', type: 'number', initial: 1, persistent: false });
  const graph = pageGraphOf(project, 'counting', '计数图', [
    { id: 'clicked', type: 'eventClick', properties: { componentId: 'finish' } },
    { id: 'amount', type: 'getPageInput', properties: { pageId: 'counter', parameterId: 'amount' } },
    { id: 'store', type: 'setPageOutput', properties: { pageId: 'counter', parameterId: 'total' } },
    { id: 'total', type: 'getPageOutput', properties: { pageId: 'counter', parameterId: 'total' } },
    { id: 'close', type: 'closeUiPage', properties: { pageId: 'counter', result: 'failure', reason: 'completed' } },
  ], [['clicked', 'exec', 'store', 'exec_in'], ['store', 'exec_out', 'close', 'exec_in'],
    ['amount', 'value', 'store', 'value'], ['total', 'value', 'close', 'out_total']], 'counter');
  synchronizeBlueprintSignatures(project);
  const calls = [0, undefined].map(amount => {
    const call = newNode('minigame', project.scenes[0].id);
    assert.ok(call.kind === 'minigame');
    Object.assign(call, { template: 'preset', presetId: 'calculate', presetInputs: amount === undefined ? {} : { amount }, presetOutputs: { total: 'score' } });
    project.nodes.push(call);
    return call;
  });
  calls[0].failure = calls[1].id;
  calls[1].success = project.entryId;
  return { project, graph, calls };
}

test('同页两次调用保留零值与预设输入，复用蓝图且分别交回结果', () => {
  const { project, calls } = ordinaryPage();
  const { book, diagnostics } = compileGodotStory(project, { entryId: calls[0].id }, 'ordinary');
  assert.deepEqual(diagnostics, []);
  const first = book.nodes[calls[0].id], second = book.nodes[calls[1].id];
  assert.ok(first?.kind === 'gamePage' && second?.kind === 'gamePage');
  assert.deepEqual(first.page.inputs, { amount: 0 });
  assert.deepEqual(second.page.inputs, { amount: 2 });
  assert.deepEqual(first.outputs, [{ id: 'total', variableId: 'score', fallback: 9 }]);
  assert.equal(first.failure, calls[1].id);
  assert.equal(book.uiEvents?.entries.length, 1);
  const program = JSON.stringify(book.uiEvents?.entries[0]);
  assert.match(program, /"scope":"pageInput"/);
  assert.match(program, /"scope":"pageOutput"/);
});

test('本页接口与系统页面编译隔离，拒绝越页访问与失效的结果标识', () => {
  const { project, graph, calls } = ordinaryPage();
  const handlers = [{ graphId: graph.id, nodeId: 'clicked' }];
  const events = godotUiEvents(project);
  assert.equal(events.forGamePage(() => events.bind('counter', handlers, 'click')).length, 1);
  assert.throws(() => events.bind('counter', handlers, 'click'), /本次调用/);
  const store = graph.nodes.find(node => node.id === 'store')!;
  for (const setting of [{ pageId: 'ui:say', parameterId: 'total' }, { pageId: 'counter', parameterId: 'gone' }]) {
    store.properties = setting;
    const { diagnostics } = compileGodotStory(project, { entryId: calls[0].id }, 'invalid');
    assert.ok(diagnostics.some(issue => issue.nodeId === calls[0].id && issue.message.includes('计算')));
  }
});
