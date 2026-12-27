import test from 'node:test';
import assert from 'node:assert/strict';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createProject, nodeSchema, type PassageNode, type StageAction } from '../src/core/model';
import { createPreviewActionExpander } from '../src/core/preview-actions';
import { linePreviewSnapshot } from '../src/core/line-preview';
import { previewRoute } from '../src/core/preview-route';

function chain(length: number, linesPerPassage = 1) {
  const project = createProject();
  const nodes: PassageNode[] = Array.from({ length }, (_, index) => ({
    id: `passage_${index}`, kind: 'passage', name: `段落${index}`, sceneId: project.scenes[0].id, x: 0, y: 0,
    next: index + 1 < length ? `passage_${index + 1}` : undefined,
    lines: Array.from({ length: linesPerPassage }, (_, lineIndex) => ({
      id: `line_${index}_${lineIndex}`, text: `台词${index}·${lineIndex}`, speakerId: lineIndex % 2 ? 'hero' : undefined,
      voiceId: `voice_${index}_${lineIndex}`, actions: [],
    })),
  }));
  project.nodes = [...nodes];
  project.entryId = nodes[0].id;
  return { project, nodes };
}

test('长路径按连接顺序还原原节点引用并保留4096候选上限', () => {
  const { project, nodes } = chain(4097);
  project.nodes = [...nodes].reverse();
  const route = previewRoute(project, nodes[4095].id);
  assert.equal(route?.nodes.length, 4096);
  route?.nodes.forEach((node, index) => assert.equal(node, nodes[index]));
  assert.deepEqual(route?.choices, []);
  assert.deepEqual(route?.decisions, []);
  assert.equal(route?.incomplete, false);
  assert.equal(previewRoute(project, nodes[4096].id), undefined);
});

test('父路径保持广度优先顺序和指定选择，不混入先排队的长分支', () => {
  const { project, nodes } = chain(5);
  const choice = nodeSchema.parse({ id: 'choice', name: '岔路', kind: 'choice', sceneId: project.scenes[0].id, x: 0, y: 0, prompt: '', choices: [
    { id: 'long', text: '长路', target: nodes[0].id }, { id: 'short', text: '短路', target: nodes[3].id },
  ] });
  project.nodes.unshift(choice);
  project.entryId = choice.id;
  const shortest = previewRoute(project, nodes[4].id);
  assert.deepEqual(shortest?.nodes, [choice, nodes[3], nodes[4]]);
  assert.deepEqual(shortest?.choices, ['短路']);
  assert.equal(shortest?.decisions[0].selected, 'short');
  const preferred = previewRoute(project, nodes[4].id, { 'choice:0': 'long' });
  assert.deepEqual(preferred?.nodes, [choice, ...nodes]);
  assert.deepEqual(preferred?.choices, ['长路']);
});

test('合流后的调用返回与变量条件继承正确分支的父路径', () => {
  const { project, nodes } = chain(2, 1);
  const [target, subroutine] = nodes;
  subroutine.next = 'return';
  const specs = [
    { id: 'choice', kind: 'choice', prompt: '', choices: [{ id: 'left', text: '左路', target: 'set_left' }, { id: 'right', text: '右路', target: 'set_right' }] },
    { id: 'set_left', kind: 'set', variableId: 'score', operation: 'set', value: 1, next: 'call' },
    { id: 'set_right', kind: 'set', variableId: 'score', operation: 'set', value: 2, next: 'call' },
    { id: 'call', kind: 'call', target: subroutine.id, next: 'condition' },
    { id: 'return', kind: 'return' },
    { id: 'condition', kind: 'condition', condition: { kind: 'compare', variableId: 'score', operator: 'eq', value: 2 }, yes: target.id, no: 'end' },
    { id: 'end', kind: 'end' },
  ];
  project.variables = [{ id: 'score', name: '分数', type: 'number', initial: 0, persistent: false }];
  project.nodes.push(...specs.map(spec => nodeSchema.parse({ name: spec.id, sceneId: target.sceneId, x: 0, y: 0, ...spec })));
  project.entryId = 'choice';
  const route = previewRoute(project, target.id);
  assert.deepEqual(route?.nodes.map(node => node.id), ['choice', 'set_right', 'call', subroutine.id, 'return', 'condition', target.id]);
  assert.deepEqual(route?.choices, ['右路']);
  assert.equal(route?.decisions[0].selected, 'right');
  const snapshot = linePreviewSnapshot(project, { nodeId: target.id, lineId: target.lines[0].id });
  assert.equal(snapshot.context.variables.score, 2);
  assert.equal(snapshot.before.dialogue, subroutine.lines[0]);
  assert.equal(snapshot.line?.voiceId, target.lines[0].voiceId);
});

for (const preference of ['musicVolume', 'characterVolume'] as const) test(`分支合流时按 ${preference} 区分相同的对白和变量，未调音路线仍能到达目标`, () => {
  const { project, nodes } = chain(4);
  const [quiet, normal, merge, target] = nodes;
  project.characters.push({ id: 'guest', name: '来客', color: '#ffffff', expressions: [] });
  project.variables = [{ id: 'heard', name: '读取的音量', type: 'number', initial: 0, persistent: false }];
  project.playerDefaults = { [preference]: .8 };
  const setting = { preference, ...(preference === 'characterVolume' ? { characterId: 'guest' } : {}) };
  const lower = createBlueprintGraph('function', '调低音量');
  const write = blueprintNodeDefaults('setPlayerPreference');
  write.properties = { ...setting, value: .25 };
  lower.nodes.push(write);
  const inspect = createBlueprintGraph('function', '读取音量');
  const read = blueprintNodeDefaults('getPlayerPreference');
  read.properties = setting;
  const store = blueprintNodeDefaults('setVariable');
  store.properties = { variableId: 'heard', value: 0 };
  inspect.nodes.push(read, store);
  project.blueprints.push(lower, inspect);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(lower, lower.nodes[0].id, 'exec', write.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(inspect, inspect.nodes[0].id, 'exec', store.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(inspect, read.id, 'value', store.id, 'value'), undefined);
  quiet.lines[0].text = normal.lines[0].text;
  quiet.lines[0].actions = [{ kind: 'blueprint', blueprintId: lower.id }];
  quiet.next = merge.id;
  merge.lines[0].actions = [{ kind: 'blueprint', blueprintId: inspect.id }];
  merge.next = 'check';
  project.entryId = 'choice';
  const position = { sceneId: target.sceneId, x: 0, y: 0 };
  project.nodes.push({ ...position, id: 'choice', name: '岔路', kind: 'choice', prompt: '音量', choices: [
    { id: 'lower', text: '调低', target: quiet.id }, { id: 'keep', text: '保持', target: normal.id },
  ] }, { ...position, id: 'check', name: '原音量', kind: 'condition', yes: target.id, no: 'end',
    condition: { kind: 'compare', variableId: 'heard', operator: 'eq', value: .8 } },
  nodeSchema.parse({ ...position, id: 'end', name: '结束', kind: 'end' }));
  const original = structuredClone(project);
  const route = previewRoute(project, target.id);
  assert.deepEqual(route?.choices, ['保持']);
  assert.equal(route?.incomplete, false);
  assert.equal(previewRoute(project, target.id, { 'choice:0': 'lower' }), undefined);
  const quieter = linePreviewSnapshot(project, { nodeId: merge.id, lineId: merge.lines[0].id, routeChoices: { 'choice:0': 'lower' } });
  assert.equal(quieter.context.variables.heard, .25);
  const reached = linePreviewSnapshot(project, { nodeId: target.id, lineId: target.lines[0].id });
  assert.equal(reached.context.incomplete, false);
  assert.equal(reached.context.variables.heard, .8);
  assert.deepEqual(project, original);
});

test('空演出不调用展开器，进入动作与发言人仍按顺序传递', () => {
  const { project, nodes } = chain(3, 3);
  project.scenes[0].entryActions = [{ kind: 'pause', seconds: 0 }];
  nodes[1].lines[1].actions = [{ kind: 'pause', seconds: .5 }];
  const calls: { speakerId?: string; actions: StageAction[] }[] = [];
  const expand = createPreviewActionExpander(project);
  previewRoute(project, nodes[2].id, {}, (actions, context) => {
    calls.push({ speakerId: context.speakerId, actions });
    return expand(actions, context);
  });
  assert.deepEqual(calls, [
    { speakerId: undefined, actions: [{ kind: 'pause', seconds: 0 }] },
    { speakerId: 'hero', actions: [{ kind: 'pause', seconds: .5 }] },
  ]);
});

test('无动作对白仍清理上句临时角色，独立演出保留角色直到下一句', () => {
  const { project, nodes } = chain(2, 1);
  project.characters = [{ id: 'hero', name: '角色', color: '#ffffff', expressions: [{ id: 'normal', name: '通常', assetId: 'portrait' }] }];
  const show: StageAction = { kind: 'show', characterId: 'hero', expressionId: 'normal', x: .5, y: 1, scale: 1, layer: 0, lifetime: 'line', transition: 'none' };
  nodes[0].lines = [{ id: 'performance', text: '', silent: true, actions: [show] }, { id: 'dialogue', text: '空演出对白', actions: [] }];
  const interaction = nodeSchema.parse({ id: 'interaction', name: '查看角色', kind: 'interaction', sceneId: nodes[0].sceneId, x: 0, y: 0, prompt: '', hotspots: [
    { id: 'actor', name: '角色', characterId: 'hero', x: 0, y: 0, width: 1, height: 1, target: nodes[1].id },
  ] });
  nodes[0].next = interaction.id;
  project.nodes.push(interaction);
  assert.equal(previewRoute(project, nodes[1].id), undefined);
  nodes[0].lines[1].silent = true;
  assert.deepEqual(previewRoute(project, nodes[1].id)?.nodes, [nodes[0], interaction, nodes[1]]);
  assert.equal(linePreviewSnapshot(project, { nodeId: interaction.id }).after.actors.size, 1);
});

test('纯文字长路径保留前句、当前句、配音和发言人，且不改写原数据', () => {
  const { project, nodes } = chain(128, 8);
  const last = nodes.at(-1)!, selection = { nodeId: last.id, lineId: last.lines[7].id };
  const original = structuredClone(project);
  const snapshot = linePreviewSnapshot(project, selection);
  assert.equal(snapshot.before.dialogue, last.lines[6]);
  assert.equal(snapshot.before.dialogueNodeId, last.id);
  assert.equal(snapshot.after.dialogue, last.lines[7]);
  assert.equal(snapshot.line, last.lines[7]);
  assert.equal(snapshot.line?.voiceId, 'voice_127_7');
  assert.equal(snapshot.context.speakerId, 'hero');
  assert.equal(snapshot.context.incomplete, false);
  assert.equal(snapshot.after.actors.size, 0);
  assert.equal(snapshot.after.visuals.size, 0);
  assert.equal(snapshot.after.motions.size, 0);
  assert.deepEqual(snapshot.after.audio, []);
  assert.deepEqual(project, original);
  assert.equal(linePreviewSnapshot(project, { ...selection, lineId: last.lines[6].id }).context.speakerId, undefined);
});

test('纯文字快路与零秒动作完整采样的舞台状态一致', () => {
  const { project, nodes } = chain(4, 3);
  const last = nodes.at(-1)!, selection = { nodeId: last.id, lineId: last.lines[2].id };
  const fast = linePreviewSnapshot(project, selection);
  const slowProject = structuredClone(project);
  for (const node of slowProject.nodes) if (node.kind === 'passage') {
    for (const line of node.lines) if (line.id !== selection.lineId) line.actions = [{ kind: 'pause', seconds: 0 }];
  }
  const full = linePreviewSnapshot(slowProject, selection);
  const stageWithoutDialogue = ({ dialogue: _dialogue, ...stage }: typeof fast.after) => stage;
  assert.deepEqual(stageWithoutDialogue(fast.before), stageWithoutDialogue(full.before));
  assert.deepEqual(stageWithoutDialogue(fast.after), stageWithoutDialogue(full.after));
  assert.deepEqual(fast.line, full.line);
  assert.deepEqual(fast.routeDecisions, full.routeDecisions);
  assert.deepEqual(fast.context.variables, full.context.variables);
  assert.equal(fast.context.speakerId, full.context.speakerId);
});

test('有跨句镜头、音频或角色离场时，空对白继续完整采样', () => {
  const { project, nodes } = chain(3, 1);
  project.characters = [{ id: 'hero', name: '角色', color: '#ffffff', expressions: [{ id: 'normal', name: '通常', assetId: 'portrait' }] }];
  nodes[0].lines[0].actions = [
    { kind: 'show', characterId: 'hero', expressionId: 'normal', x: .5, y: 1, scale: 1, layer: 0, lifetime: 'line', transition: 'none', actorTransitions: { enter: { mode: 'none', duration: 0 }, exit: { mode: 'fade', duration: .5 } } },
    { kind: 'camera', x: 1, y: 0, zoom: 1, rotation: 0, duration: 4, easing: 'linear', wait: false },
    { kind: 'music', assetId: 'bgm', loop: true, fade: 4 },
    { kind: 'sound', assetId: 'sound' },
    { kind: 'pause', seconds: 1 },
  ];
  const snapshot = linePreviewSnapshot(project, { nodeId: nodes[2].id, lineId: nodes[2].lines[0].id });
  assert.equal(snapshot.before.actors.size, 0);
  assert.equal(snapshot.before.pendingActorExits?.size, 0);
  assert.equal(snapshot.before.camera.x, .375);
  assert.equal(snapshot.before.cameraMotion?.elapsed, 1.5);
  assert.equal(snapshot.before.audio?.find(event => event.id === 'bgm')?.at, -1500);
  assert.equal(snapshot.before.audio?.find(event => event.id === 'sound')?.at, -1500);
  assert.equal(snapshot.before.dialogue, nodes[1].lines[0]);
});

test('长段纯文字之后仍执行继承的小节入口并保留选中句命令截断', () => {
  const { project, nodes } = chain(3, 8);
  const base = { id: 'base_scene', name: '基础小节', chapterId: project.scenes[0].chapterId, entryActions: [{ kind: 'background' as const, assetId: 'night', transition: 'none' as const }] };
  const inherited = { id: 'inherited_scene', name: '继承小节', chapterId: base.chapterId, baseSceneId: base.id };
  project.scenes.push(base, inherited);
  const target = nodes[2];
  target.sceneId = inherited.id;
  target.lines[0].actions = [{ kind: 'music', assetId: 'bgm', loop: true, fade: 0 }];
  const snapshot = linePreviewSnapshot(project, { nodeId: target.id, lineId: target.lines[0].id }, 0);
  assert.equal(snapshot.before.backgroundId, undefined);
  assert.equal(snapshot.after.backgroundId, 'night');
  assert.equal(snapshot.after.musicId, undefined);
  assert.deepEqual(snapshot.actions.map(action => action.kind), ['background']);
  assert.equal(snapshot.context.actionOrigins?.get(snapshot.actions[0])?.sceneId, base.id);
  assert.equal(snapshot.line, target.lines[0]);
  assert.equal(snapshot.line?.voiceId, target.lines[0].voiceId);
});
