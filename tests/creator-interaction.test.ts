import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, callablePins, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { creatorChoiceProblem, insertCreatorChoice, readCreatorChoice, type DirectCreatorChoice } from '../src/core/creator-choice';
import { creatorInteractionProblem, insertCreatorInteraction } from '../src/core/creator-interaction';
import { insertInteractionBlueprint, interactionBlueprintCall, interactionBlueprintCandidate, interactionBlueprintOtherUses, separateInteractionBlueprint, updateInteractionBlueprintInputs } from '../src/core/interaction-blueprint';
import { rewriteScopedProjectIdentity } from '../src/core/project-references';
import { createProject, newNode, projectSchema, type Project, type StoryNode } from '../src/core/model';
import { previewRoute } from '../src/core/preview-route';
import { createStoryGroup } from '../src/core/story-groups';
import { removeStoryModule } from '../src/core/story-modules';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { validateProject } from '../src/core/validate';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';
import { compileGodotStory } from '../src/runtime/godot-story';

function find<Kind extends StoryNode['kind']>(project: Project, id: string | undefined, kind: Kind) {
  const node = project.nodes.find(item => item.id === id);
  assert.ok(node?.kind === kind);
  return node as Extract<StoryNode, { kind: Kind }>;
}

function fixture() {
  const project = createProject('站台');
  const passage = find(project, find(project, project.entryId, 'start').next, 'passage');
  const after = newNode('passage', passage.sceneId);
  assert.ok(after.kind === 'passage');
  passage.lines[0].text = '我环顾四周。';
  after.lines[0].text = '列车进站了。';
  after.next = passage.next;
  passage.next = after.id;
  project.nodes.splice(project.nodes.indexOf(passage) + 1, 0, after);
  return { project, passage, after };
}

function bindingFixture() {
  const { project, passage } = fixture();
  const interaction = find(project, insertCreatorInteraction(project, passage.id), 'interaction');
  const [left, right] = interaction.hotspots;
  const request = { nodeId: interaction.id, hotspotId: left.id, expectedTarget: left.target };
  return { project, passage, interaction, left, right, request };
}

test('点击后执行蓝图只改一个出口，同一后文、取消、过渡和调用范围保留，删除演出重接原路', () => {
  const { project, passage, interaction, left, right, request } = bindingFixture();
  const graph = createBlueprintGraph('function', '站台广播');
  project.blueprints.push(graph);
  right.target = left.target;
  interaction.storyOwnerId = passage.id;
  interaction.transitions = { [left.id]: { mode: 'none' } };
  const group = createStoryGroup(project, { name: '站台', sceneId: interaction.sceneId, nodeIds: [interaction.id], groupIds: [] });
  const before = structuredClone(project);
  const binding = insertInteractionBlueprint(project, { ...request, graphId: graph.id });
  const call = find(project, left.target, 'passage');
  assert.equal(call.id, binding.nodeId);
  assert.equal(call.next, request.expectedTarget);
  assert.equal(call.storyOwnerId, passage.id);
  assert.equal(project.nodes[project.nodes.indexOf(interaction) + 1], call);
  assert.deepEqual(group.nodeIds, [interaction.id, call.id]);
  assert.ok(call.lines[0].silent && call.textHeading === false);
  assert.equal(interactionBlueprintCall(call)?.graphId, graph.id);
  assert.deepEqual(interaction, { ...find(before, interaction.id, 'interaction'), hotspots: [{ ...left }, right] });
  assert.equal(right.target, request.expectedTarget);
  assert.throws(() => insertInteractionBlueprint(project, { ...request, expectedTarget: call.id }), /已经连接蓝图/);
  assert.ok(removeStoryModule(project, call.id));
  assert.deepEqual(project, before);
});

test('新建并绑定是单次撤销，自动避开重名与剧本符号，重做后仍能按 ID 找回调用', () => {
  const { project, left, request } = bindingFixture();
  left.name = '站牌，\n@#【】';
  project.blueprints.push(createBlueprintGraph('function', '点击站牌'));
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  history.commit('新建并绑定互动蓝图', draft => { insertInteractionBlueprint(draft, request); }, { separate: true });
  const edited = history.project;
  const graph = edited.blueprints[1];
  assert.equal(graph.name, '点击站牌 2');
  assert.equal(graph.nodes[0].type, 'event');
  const hotspot = find(edited, request.nodeId, 'interaction').hotspots[0];
  const call = find(edited, hotspot.target, 'passage');
  assert.equal(call.name, '站牌 · 点击演出');
  assert.equal(interactionBlueprintCall(call)?.graphId, graph.id);
  history.undo();
  assert.equal(history.project, project);
  assert.equal(history.canUndo, false);
  history.redo();
  assert.equal(history.project, edited);
});

test('保存与剧本文本往返后保留点击蓝图、原后文和真实过渡，Godot 只编译被引用的图', () => {
  const { project, left, interaction, request } = bindingFixture();
  const graph = createBlueprintGraph('function', '收下车票');
  const mark = blueprintNodeDefaults('setVariable');
  project.variables.push({ id: 'tickets', name: '车票', type: 'number', initial: 0, persistent: false });
  mark.properties = { variableId: 'tickets', value: 1 };
  mark.pins.find(pin => pin.id === 'value')!.dataType = 'number';
  graph.nodes.push(mark);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', mark.id, 'exec_in'), undefined);
  project.blueprints.push(graph, createBlueprintGraph('function', '未用'));
  interaction.transitions = { [left.id]: { mode: 'color', color: '#224466', outDuration: .2, hold: 0, inDuration: .2 } };
  const call = insertInteractionBlueprint(project, { ...request, graphId: graph.id });
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  const restored = applyTextScript(saved, projectToText(saved));
  assert.deepEqual(restored.issues, []);
  assert.deepEqual(restored.project.nodes, saved.nodes);
  assert.deepEqual(validateProject(restored.project).filter(issue => issue.severity === 'error'), []);
  const { book, diagnostics } = compileGodotStory(restored.project, {}, 'session');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(Object.keys(book.programs), [graph.id]);
  assert.deepEqual(book.transitions[interaction.id], interaction.transitions);
  assert.equal(book.nodes[interaction.id]?.hotspots?.[0].target, call.nodeId);
  assert.equal(book.nodes[call.nodeId]?.next, request.expectedTarget);
  assert.equal(book.nodes[call.nodeId]?.lines?.[0].silent, true);
  assert.equal(book.nodes[call.nodeId]?.lines?.[0].actions[0]?.kind, 'blueprint');
});

test('点击蓝图可在插入时填写必填值，修改参数不改共享图、后续剧情或其他区域', () => {
  const { project, interaction, left, right, request } = bindingFixture();
  const graph = createBlueprintGraph('function', '调查物品');
  const amount = { ...blueprintPin('amount', '本次分数', 'input', 'number'), required: true };
  graph.exposedInputs.push(amount, blueprintPin('flag', '显示消息', 'input', 'boolean', true), blueprintPin('hint', '消息', 'input', 'string', '找到线索'));
  project.blueprints.push(graph);
  const before = structuredClone(project);
  assert.throws(() => insertInteractionBlueprint(project, { ...request, graphId: graph.id }), /必填参数.*本次分数/);
  assert.throws(() => insertInteractionBlueprint(project, { ...request, graphId: graph.id, inputs: { amount: '0' } }), /本次分数.*数值/);
  assert.deepEqual(project, before);
  const inputs = { amount: 0, flag: false, hint: '' };
  const { nodeId } = insertInteractionBlueprint(project, { ...request, graphId: graph.id, inputs, expectedPins: graph.exposedInputs });
  const call = find(project, nodeId, 'passage');
  const rightId = insertInteractionBlueprint(project, { nodeId: interaction.id, hotspotId: right.id, expectedTarget: right.target, graphId: graph.id, inputs: { amount: 5 } }).nodeId;
  const otherCall = find(project, rightId, 'passage');
  assert.notEqual(interactionBlueprintCall(call)?.action.inputs, inputs);
  assert.deepEqual(interactionBlueprintCall(call)?.action.inputs, inputs);
  assert.deepEqual(interactionBlueprintOtherUses(project, interaction.id, left.id, nodeId), []);
  const parsed = applyTextScript(project, projectToText(project));
  assert.deepEqual(parsed.issues, []);
  assert.deepEqual(interactionBlueprintCall(find(parsed.project, nodeId, 'passage'))?.action.inputs, inputs);
  const edit = { ...request, expectedTarget: nodeId, expected: structuredClone(call), expectedPins: structuredClone(graph.exposedInputs) };
  updateInteractionBlueprintInputs(project, { ...edit, inputs: { amount: 8 } });
  assert.equal(call.next, request.expectedTarget);
  assert.deepEqual(interactionBlueprintCall(call)?.action.inputs, { amount: 8 });
  assert.deepEqual(interactionBlueprintCall(otherCall)?.action.inputs, { amount: 5 });
  assert.equal(graph.exposedInputs[0].defaultValue, undefined);
  assert.throws(() => updateInteractionBlueprintInputs(project, { ...edit, inputs }), /演出已改变/);
  amount.name = '线索数量';
  assert.throws(() => updateInteractionBlueprintInputs(project, { ...edit, expected: call, inputs }), /参数已改变/);
  assert.throws(() => updateInteractionBlueprintInputs(project, { ...edit, expected: call, expectedPins: graph.exposedInputs }), /必填参数/);
  assert.deepEqual(interactionBlueprintCall(call)?.action.inputs, { amount: 8 });
});

test('共用点击演出能单独分离，保留参数、过渡、播放和剧情组，可按步撤销重做', () => {
  const { project, interaction, left, right, request } = bindingFixture();
  const graph = createBlueprintGraph('function', '区域奖励');
  graph.exposedInputs.push(blueprintPin('amount', '奖励', 'input', 'number', 11));
  project.blueprints.push(graph);
  const group = createStoryGroup(project, { name: '调查', sceneId: interaction.sceneId, nodeIds: [interaction.id], groupIds: [] });
  const { nodeId } = insertInteractionBlueprint(project, { ...request, graphId: graph.id, inputs: { amount: 2 } });
  const original = find(project, nodeId, 'passage');
  original.lines[0].playback = { clickSkip: false };
  original.transitions = { next: { mode: 'none' } };
  right.target = nodeId;
  interaction.cancel = nodeId;
  interaction.timeout = nodeId;
  interaction.timeoutSeconds = 5;
  interaction.transitions = { [right.id]: { mode: 'none' } };
  const select = { nodeId: interaction.id, hotspotId: right.id, expectedTarget: nodeId, expected: structuredClone(original) };
  const uses = interactionBlueprintOtherUses(project, interaction.id, right.id, nodeId);
  assert.equal(uses.length, 3);
  assert.ok(uses.some(label => label.includes(left.name)) && uses.some(label => label.includes('取消')) && uses.some(label => label.includes('超时')));
  const before = structuredClone(project);
  assert.throws(() => updateInteractionBlueprintInputs(project, { ...select, inputs: { amount: 6 } }), /其他入口/);
  assert.deepEqual(project, before);
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  let copiedId = '';
  history.commit('分离点击演出', draft => { copiedId = separateInteractionBlueprint(draft, select); }, { separate: true });
  const copy = find(history.project, copiedId, 'passage');
  const edited = find(history.project, interaction.id, 'interaction');
  assert.notEqual(copiedId, nodeId);
  assert.notEqual(copy.lines[0].id, original.lines[0].id);
  assert.equal(copy.next, original.next);
  assert.deepEqual(copy.lines[0].actions, original.lines[0].actions);
  assert.deepEqual(copy.lines[0].playback, original.lines[0].playback);
  assert.deepEqual(copy.transitions, original.transitions);
  assert.equal(edited.hotspots[0].target, nodeId);
  assert.equal(edited.hotspots[1].target, copiedId);
  assert.equal(edited.cancel, nodeId);
  assert.equal(edited.timeout, nodeId);
  assert.deepEqual(edited.transitions, interaction.transitions);
  assert.deepEqual(history.project.storyGroups?.find(item => item.id === group.id)?.nodeIds, [...group.nodeIds, copiedId]);
  assert.equal(history.project.blueprints.length, project.blueprints.length);
  history.commit('恢复默认', draft => updateInteractionBlueprintInputs(draft, { ...select, expectedTarget: copiedId, expected: copy }), { separate: true });
  assert.equal(interactionBlueprintCall(find(history.project, copiedId, 'passage'))?.action.inputs, undefined);
  assert.deepEqual(interactionBlueprintCall(find(history.project, nodeId, 'passage'))?.action.inputs, { amount: 2 });
  history.undo();
  assert.deepEqual(find(history.project, copiedId, 'passage'), copy);
  history.undo();
  assert.deepEqual(history.project, before);
  history.redo();
  assert.equal(find(history.project, interaction.id, 'interaction').hotspots[1].target, copiedId);
});

test('剧情入口、蓝图里的播放剧情也属于共享使用，陈旧区域无法分离演出', () => {
  const { project, interaction, left, request } = bindingFixture();
  const { nodeId } = insertInteractionBlueprint(project, request);
  const other = createBlueprintGraph('function', '选择调查路线');
  const play = blueprintNodeDefaults('playStory');
  play.properties = { nodeId };
  other.nodes.push(play);
  project.blueprints.push(other);
  project.entryId = nodeId;
  const uses = interactionBlueprintOtherUses(project, interaction.id, left.id, nodeId);
  assert.ok(uses.includes('故事入口'));
  assert.ok(uses.some(label => label.includes(other.name)));
  const expected = find(project, nodeId, 'passage');
  const before = structuredClone(project);
  assert.throws(() => separateInteractionBlueprint(project, { ...request, expected }), /去向已改变/);
  assert.deepEqual(project, before);
});

test('点击演出参数根据公开类型更新素材引用，同名消息保持原样', () => {
  const { project, request } = bindingFixture();
  const graph = createBlueprintGraph('function', '展示线索');
  graph.exposedInputs.push(blueprintPin('art', '线索图片', 'input', 'asset'), blueprintPin('message', '消息', 'input', 'string'));
  project.assets.push({ id: 'note', name: '字条', kind: 'image', path: 'note.png' });
  project.blueprints.push(graph);
  const { nodeId } = insertInteractionBlueprint(project, { ...request, graphId: graph.id, inputs: { art: 'note', message: 'note' } });
  const edited = rewriteScopedProjectIdentity(project, { kind: 'asset', id: 'note' }, 'letter');
  assert.deepEqual(interactionBlueprintCall(find(edited, nodeId, 'passage'))?.action.inputs, { art: 'letter', message: 'note' });
});

test('候选排除页面、对白、直接返回标题、无入口和遗漏必填参数的蓝图，接受零和关的默认值', () => {
  const graph = createBlueprintGraph('function', '可复用');
  assert.ok(interactionBlueprintCandidate(graph));
  assert.ok(!interactionBlueprintCandidate({ ...graph, kind: 'ui' }));
  assert.ok(!interactionBlueprintCandidate({ ...graph, uiPageId: 'shop' }));
  assert.ok(!interactionBlueprintCandidate({ ...graph, performanceKind: 'dialogue' }));
  assert.ok(!interactionBlueprintCandidate({ ...graph, playback: { onComplete: 'title' } }));
  assert.ok(!interactionBlueprintCandidate({ ...graph, requiredCapabilities: ['minigame'] }));
  assert.ok(!interactionBlueprintCandidate({ ...graph, nodes: [] }));
  graph.exposedInputs.push({ id: 'amount', name: '数量', dataType: 'number', direction: 'input', required: true });
  assert.ok(!interactionBlueprintCandidate(graph));
  graph.exposedInputs[0].defaultValue = 0;
  graph.exposedInputs.push({ id: 'on', name: '开关', dataType: 'boolean', direction: 'input', required: true, defaultValue: false });
  assert.ok(interactionBlueprintCandidate(graph));
});

test('过期选择、缺失目标、嵌套的页面能力和达到资源上限时原工程不变', () => {
  const { project, left, request } = bindingFixture();
  const child = createBlueprintGraph('function', '查看页面');
  child.requiredCapabilities = ['page'];
  const parent = createBlueprintGraph('function', '间接调用');
  const call = { ...blueprintNodeDefaults('callFunction'), properties: { graphId: child.id }, pins: callablePins(child) };
  parent.nodes.push(call);
  assert.equal(connectBlueprintPins(parent, parent.nodes[0].id, 'exec', call.id, 'exec_in'), undefined);
  project.blueprints.push(parent, child);
  const reject = (changes: Partial<Parameters<typeof insertInteractionBlueprint>[1]>, reason: RegExp) => {
    const before = structuredClone(project);
    assert.throws(() => insertInteractionBlueprint(project, { ...request, ...changes }), reason);
    assert.deepEqual(project, before);
  };
  reject({ expectedTarget: 'stale' }, /已改变/);
  reject({ graphId: 'gone' }, /独立执行/);
  reject({ graphId: parent.id }, /页面事件/);
  left.target = undefined;
  reject({ expectedTarget: undefined }, /后续剧情/);
  left.target = request.expectedTarget;
  while (project.blueprints.length < 256) project.blueprints.push(createBlueprintGraph('function', `图 ${project.blueprints.length}`));
  reject({}, /256/);
});

test('左右区域互不重叠，实际预演各经过一句旁白，取消直接回到原后文', () => {
  const { project, passage, after } = fixture();
  assert.equal(creatorInteractionProblem(project, passage.id), undefined);
  const interaction = find(project, insertCreatorInteraction(project, passage.id), 'interaction');
  assert.equal(passage.next, interaction.id);
  assert.equal(interaction.cancel, after.id);
  assert.equal(interaction.timeoutSeconds, 0);
  assert.ok(interaction.showHints && interaction.prompt.trim());
  assert.equal(interaction.hotspots.length, 2);
  const [left, right] = interaction.hotspots;
  assert.notEqual(left.id, right.id);
  assert.notEqual(left.name, right.name);
  assert.ok(left.x + left.width < right.x);
  const replies = interaction.hotspots.map(hotspot => {
    assert.ok(hotspot.width > 0 && hotspot.height > 0);
    assert.ok(hotspot.x >= 0 && hotspot.x + hotspot.width <= 1 && hotspot.y >= 0 && hotspot.y + hotspot.height <= 1);
    const reply = find(project, hotspot.target, 'passage');
    assert.equal(reply.next, after.id);
    assert.deepEqual(reply.lines, [{ id: reply.lines[0].id, text: reply.lines[0].text, actions: [] }]);
    assert.ok(reply.lines[0].text.trim());
    return reply;
  });
  assert.notEqual(replies[0].id, replies[1].id);
  assert.notEqual(replies[0].lines[0].text, replies[1].lines[0].text);
  assert.deepEqual(project.nodes.slice(1, -1), [passage, interaction, ...replies, after]);
  const route = (port: string) => previewRoute(project, after.id, { [`${interaction.id}:0`]: port })?.nodes.map(node => node.id);
  const prefix = [project.entryId, passage.id, interaction.id];
  assert.deepEqual(route(`hotspot:${left.id}`), [...prefix, replies[0].id, after.id]);
  assert.deepEqual(route(`hotspot:${right.id}`), [...prefix, replies[1].id, after.id]);
  assert.deepEqual(route('cancel'), [...prefix, after.id]);
  assert.deepEqual(project.variables, []);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
});

test('继承原段落范围与嵌套分组，三节点连到原结尾并作为一个事务撤销和重做', () => {
  const { project, passage, after } = fixture();
  const end = find(project, after.next, 'end');
  passage.name = '点击互动 1 · 左侧回应';
  after.storyOwnerId = after.id;
  const sceneId = after.sceneId;
  const inner = createStoryGroup(project, { name: '站台', sceneId, nodeIds: [after.id], groupIds: [] });
  createStoryGroup(project, { name: '车站', sceneId, nodeIds: [], groupIds: [inner.id] });
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  let interactionId = '';
  history.commit('在本段后添加点击互动', draft => { interactionId = insertCreatorInteraction(draft, after.id); }, { separate: true });
  const changed = history.project;
  const interaction = find(changed, interactionId, 'interaction');
  const replies = interaction.hotspots.map(hotspot => find(changed, hotspot.target, 'passage'));
  assert.equal(interaction.name, '点击互动 2');
  assert.equal(interaction.cancel, end.id);
  assert.ok(replies.every(reply => reply.next === end.id && reply.x > interaction.x));
  assert.ok(replies[0].y < interaction.y && interaction.y < replies[1].y);
  const added = [interaction, ...replies];
  assert.ok(added.every(node => node.sceneId === sceneId && node.storyOwnerId === after.id && node.y > after.y && node.textHeading === false));
  assert.deepEqual(changed.storyGroups?.find(group => group.id === inner.id), { ...inner, nodeIds: [after.id, ...added.map(node => node.id)] });
  assert.deepEqual(find(changed, after.id, 'passage'), { ...after, next: interactionId });
  assert.equal(find(changed, end.id, 'end'), end);
  assert.equal(changed.variables, project.variables);
  history.undo();
  assert.equal(history.project, project);
  assert.equal(history.canUndo, false);
  history.redo();
  assert.equal(history.project, changed);
});

test('已有手工互动直接复用，保留区域、提示和连线且不增加撤销记录', () => {
  const { project, passage, after } = fixture();
  const existing = newNode('interaction', passage.sceneId);
  assert.ok(existing.kind === 'interaction');
  existing.prompt = '看一下站牌吗？';
  existing.showHints = false;
  existing.hotspots[0].target = after.id;
  existing.cancel = after.next;
  passage.next = existing.id;
  project.nodes.push(existing);
  const before = structuredClone(project);
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  history.commit('再次打开互动', draft => { assert.equal(insertCreatorInteraction(draft, passage.id), existing.id); }, { separate: true });
  assert.deepEqual(history.project, before);
  assert.equal(history.canUndo, false);
});

test('修改热点与普通旁白后，工程保存和剧本文本往返保留节点与连线', () => {
  const { project, passage } = fixture();
  const interaction = find(project, insertCreatorInteraction(project, passage.id), 'interaction');
  interaction.hotspots[0].name = '站牌';
  interaction.hotspots[0].width = 0.2;
  find(project, interaction.hotspots[0].target, 'passage').lines[0].text = '末班车还有十分钟。';
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  const restored = applyTextScript(saved, projectToText(saved));
  assert.deepEqual(restored.issues, []);
  assert.deepEqual(restored.project.nodes, saved.nodes);
  assert.equal(insertCreatorInteraction(restored.project, passage.id), interaction.id);
});

test('保留玩家选择的快捷编辑，两条选择回应均可定位到同一互动', () => {
  const { project, passage } = fixture();
  const interactionId = insertCreatorInteraction(project, passage.id);
  const content: DirectCreatorChoice = { mode: 'direct', prompt: '站在哪里？', options: ['门边', '窗边'], bridge: '', results: ['我走到门口。', '我站在窗前。'] };
  const choice = find(project, insertCreatorChoice(project, passage.id, content), 'choice');
  assert.deepEqual(readCreatorChoice(project, choice.id), content);
  for (const option of choice.choices) {
    const reply = find(project, option.target, 'passage');
    assert.equal(reply.next, interactionId);
    assert.equal(insertCreatorInteraction(project, reply.id), interactionId);
  }
  assert.equal(project.nodes.filter(node => node.kind === 'interaction').length, 1);
});

test('在原选择前添加互动，两个回应和取消都接回原选择，已有选项与后文不变', () => {
  const { project, passage } = fixture();
  const choiceId = insertCreatorChoice(project, passage.id, {
    mode: 'direct', prompt: '接下来去哪？', options: ['回家', '去学校'], bridge: '', results: ['我踏上了回家的路。', '我向学校走去。'],
  });
  const before = structuredClone(project);
  const interaction = find(project, insertCreatorInteraction(project, passage.id), 'interaction');
  assert.equal(interaction.cancel, choiceId);
  for (const hotspot of interaction.hotspots) assert.equal(find(project, hotspot.target, 'passage').next, choiceId);
  const originalIds = new Set(before.nodes.map(node => node.id));
  find(before, passage.id, 'passage').next = interaction.id;
  assert.deepEqual({ ...project, nodes: project.nodes.filter(node => originalIds.has(node.id)) }, before);
});

test('沿用选择的插入边界，过渡、控制块、调用成员、独立演出和无效出口均不写入工程', () => {
  function reject(project: Project, passageId: string) {
    const before = structuredClone(project);
    const problem = creatorInteractionProblem(project, passageId);
    assert.ok(problem && creatorChoiceProblem(project, passageId));
    assert.throws(() => insertCreatorInteraction(project, passageId), { message: problem });
    assert.deepEqual(project, before);
  }
  const { project, passage, after } = fixture();
  reject(project, 'missing');
  reject(project, project.entryId);
  for (const next of [undefined, 'missing', passage.id, project.entryId]) {
    passage.next = next;
    reject(project, passage.id);
  }
  passage.next = after.id;
  passage.transitions = { next: { mode: 'none' } };
  reject(project, passage.id);
  delete passage.transitions;
  passage.storyOwnerId = after.id;
  reject(project, passage.id);
  delete passage.storyOwnerId;
  passage.lines[0].silent = true;
  reject(project, passage.id);
  passage.lines.push({ id: 'dialogue', text: '还有一句。', actions: [] });
  passage.lines[0].playback = { onComplete: 'title' };
  reject(project, passage.id);
  const block = applyTextScript(createProject(), '@设置：状态 = 1\n@条件：状态 >= 1\n@满足：{\n旁白：分支中。\n}\n旁白：汇合。\n@返回标题界面');
  assert.deepEqual(block.issues, []);
  const condition = block.project.nodes.find(node => node.kind === 'condition');
  assert.ok(condition?.kind === 'condition' && condition.textBlock);
  reject(block.project, condition.textBlock.branches[0].entryId);
  reject(block.project, condition.textBlock.endId);
});
