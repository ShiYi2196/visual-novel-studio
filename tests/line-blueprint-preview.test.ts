import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { blueprintFromPerformance, exposePerformanceInputs, performanceInputs } from '../src/core/blueprint-authoring';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import { linePlaybackPlan, linePreviewSnapshot } from '../src/core/line-preview';
import { createMediaVisual } from '../src/core/media-command';
import { createProject, type BlueprintGraph, type BlueprintNode, type LineCueAction, type LinePerformance } from '../src/core/model';
import { previewLineCueExpansion } from '../src/core/preview-actions';
import { previewRoute } from '../src/core/preview-route';
import { createStoryObjectBlueprint } from '../src/core/story-object-authoring';
import { calculate } from './fixtures/godot-ui-events';
import { lineStoryFixture, storyCue } from './fixtures/line-story-cue';

function fixture() {
  const project = createProject('本句蓝图静态预演');
  project.variables = ['score', 'result'].map(id => ({ id, name: id, type: 'number', initial: 0, persistent: false }));
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const line = passage.lines[0];
  line.text = '开始。';
  passage.lines.push({ id: 'next', text: '下一句。', actions: [] });
  const read = (lineId = line.id) => linePreviewSnapshot(project, { nodeId: passage.id, lineId });
  return { project, passage, line, read };
}

function cue(sheet: LinePerformance, at: number, action: LineCueAction) {
  const track = addLineTrack(sheet, action.kind === 'lineText' ? 'dialogue' : 'command');
  return putLineCue(sheet, track.id, at, action);
}

const call = (graph: BlueprintGraph) => ({ kind: 'blueprint' as const, blueprintId: graph.id });
const write = (value: number, mode: 'set' | 'add' = 'set') => storyCue({ operation: 'set', variableId: 'score', mode, value });

function append(graph: BlueprintGraph, previous: BlueprintNode, type: BlueprintNode['type'], properties: BlueprintNode['properties']) {
  const node = blueprintNodeDefaults(type, graph.nodes.length);
  Object.assign(node.properties, properties);
  graph.nodes.push(node);
  assert.equal(connectBlueprintPins(graph, previous.id, previous.type === 'event' ? 'exec' : 'exec_out', node.id, 'exec_in'), undefined);
  return node;
}

function copy(graph: BlueprintGraph, previous: BlueprintNode, source: string, target: string, type: 'number' | 'string' = 'number') {
  const read = blueprintNodeDefaults('getVariable');
  read.properties = { variableId: source, scope: source === 'local' ? 'call' : 'project' };
  read.pins[0].dataType = type;
  graph.nodes.push(read);
  const set = append(graph, previous, 'setVariable', { variableId: target, scope: target === 'local' ? 'call' : 'project' });
  set.pins.find(pin => pin.id === 'value')!.dataType = type;
  assert.equal(connectBlueprintPins(graph, read.id, 'value', set.id, 'value'), undefined);
  return set;
}

function sample(snapshot: ReturnType<typeof linePreviewSnapshot>, at: number) {
  const clock = snapshot.context.storyObjects!;
  return clock.sampleVariables(clock.sampleIndex(at), snapshot.context.variables);
}

test('主图在等待时让出时间；同刻已登记点先于续跑，主图最后读取', () => {
  const { project, line, read } = fixture();
  project.assets = ['early', 'late'].map(id => ({ id, name: id, kind: 'image', path: id + '.png' }));
  const delayed = createBlueprintGraph('function', '先加一，醒来再加十');
  const first = calculate(delayed, delayed.nodes[0], 'score', 'add', 1);
  const pause = append(delayed, first, 'delay', { seconds: .2 });
  const last = calculate(delayed, pause, 'score', 'add', 10);
  append(delayed, last, 'showBackground', { assetId: 'late', transition: 'none', duration: 0, wait: false });
  const main = createBlueprintGraph('function', '主指令');
  const start = append(main, main.nodes[0], 'setVariable', { variableId: 'score', value: 20 });
  const resume = append(main, start, 'delay', { seconds: .3 });
  calculate(main, resume, 'score', 'add', 100);
  project.blueprints.push(delayed, main);
  const firstSheet = createLinePerformance('first'), secondSheet = createLinePerformance('second');
  cue(firstSheet, .1, call(delayed));
  cue(secondSheet, .2, write(2, 'add'));
  cue(secondSheet, .3, write(5));
  cue(secondSheet, .3, { kind: 'background', assetId: 'early', transition: 'none', duration: 0, wait: false });
  line.actions = [firstSheet, secondSheet, call(main)];
  const original = structuredClone(project);
  const snapshot = read();
  const plan = linePlaybackPlan(snapshot.before, snapshot.actions, project);
  assert.equal(snapshot.context.incomplete, false);
  assert.deepEqual([0, 99, 100, 200, 300, 150].map(at => sample(snapshot, at).score), [20, 20, 21, 23, 115, 21]);
  assert.deepEqual(plan.steps.flatMap(step => step.action.kind === 'background' ? [[step.at, step.action.assetId]] : []), [[300, 'early'], [300, 'late']]);
  assert.equal(plan.actionsEnd, 300);
  assert.equal(read('next').context.variables.score, 115);
  assert.deepEqual(project, original);
});

test('多个固定输入调用共用作品参数但隔离局部变量，整表只等最晚一次调用结束', () => {
  const { project, line, read } = fixture();
  const graph = createBlueprintGraph('macro', '记住触发时的分数');
  graph.localVariables = [{ id: 'local', name: '当时的分数', type: 'number', initial: 0 }];
  const stored = copy(graph, graph.nodes[0], 'score', 'local');
  const pause = append(graph, stored, 'delay', { seconds: 1 });
  copy(graph, pause, 'local', 'result');
  exposePerformanceInputs(graph, performanceInputs(graph).filter(pin => pin.pinId === 'seconds'));
  const seconds = graph.exposedInputs[0].id;
  const main = createBlueprintGraph('function', '读回等待结果');
  copy(main, main.nodes[0], 'result', 'score');
  project.blueprints.push(graph, main);
  const sheet = createLinePerformance('held');
  sheet.waitForEnd = true;
  cue(sheet, .1, write(1));
  cue(sheet, .1, { ...call(graph), inputs: { [seconds]: .5 } });
  cue(sheet, .2, write(2));
  cue(sheet, .2, { ...call(graph), inputs: { [seconds]: .3 } });
  line.actions = [sheet, call(main), { kind: 'startDialogue' }];
  const snapshot = read();
  const plan = linePlaybackPlan(snapshot.before, snapshot.actions, project);
  assert.deepEqual([499, 500, 599, 600].map(at => sample(snapshot, at).result), [0, 2, 2, 1]);
  assert.equal(plan.dialogueAt, 600);
  assert.equal(plan.actionsEnd, 600);
  assert.equal(plan.performances?.[0].end, 600);
  assert.equal(read('next').context.variables.score, 1);
  assert.equal(snapshot.context.incomplete, false);
});

test('对白按最早可换句时刻取消未启动和等待中的调用，采样与无对白仍可走到末尾', () => {
  const { project, line, read } = fixture();
  const graph = createBlueprintGraph('function', '跨越换句');
  const first = calculate(graph, graph.nodes[0], 'score', 'add', 1);
  const pause = append(graph, first, 'delay', { seconds: .5 });
  calculate(graph, pause, 'score', 'add', 10);
  const future = createBlueprintGraph('effect', '只写参数');
  calculate(future, future.nodes[0], 'score', 'add', 100);
  project.blueprints.push(graph, future);
  const sheet = createLinePerformance('parallel');
  cue(sheet, 0, call(graph));
  cue(sheet, .8, call(future));
  line.actions = [sheet, { kind: 'pause', seconds: .25 }];
  const snapshot = read();
  const plan = linePlaybackPlan(snapshot.before, snapshot.actions, project);
  assert.equal(plan.actionsEnd, 250);
  assert.equal(plan.until, 800);
  assert.equal(snapshot.context.variables.score, 1);
  assert.deepEqual([0, 499, 500, 800, 200].map(at => sample(snapshot, at).score), [1, 1, 11, 111, 1]);
  for (const [at, expected] of [[.8, 111], [.3, 1], [.5, 11]]) {
    const branch = { ...snapshot.context, storyObjects: snapshot.context.storyObjects!.fork(), variables: { ...snapshot.context.variables }, actors: new Map(snapshot.context.actors) };
    branch.storyObjects.finishLine(branch, false, at, true);
    assert.equal(branch.variables.score, expected);
  }
  assert.equal(read('next').context.variables.score, 1);
  cue(sheet, .6, { kind: 'lineText' });
  assert.equal(read('next').context.variables.score, 11);
  sheet.cues.pop();
  line.silent = true;
  line.text = '';
  assert.equal(read('next').context.variables.score, 111);
  line.silent = false;
  sheet.waitForEnd = true;
  assert.equal(read('next').context.variables.score, 111);
});

test('工程效果中的调用与其余指令并行，图内非等待转场不会拖住主指令', () => {
  const { project, line, read } = fixture();
  project.assets.push({ id: 'view', name: '景色', kind: 'image', path: 'view.png' });
  const nested = blueprintFromPerformance(project, [{ kind: 'pause', seconds: .5 },
    { kind: 'background', assetId: 'view', transition: 'fade', duration: 2, wait: false }]);
  calculate(nested, nested.nodes.at(-1)!, 'score', 'add', 2);
  project.blueprints.push(nested);
  const parent = blueprintFromPerformance(project, [call(nested)], '调用子图');
  project.blueprints.push(parent);
  project.effects.push({ id: 'group', name: '并行效果', commands: [], actions: [call(parent), { kind: 'pause', seconds: .25 }, write(5)] });
  const sheet = createLinePerformance('group');
  sheet.waitForEnd = true;
  cue(sheet, .125, { kind: 'effect', effectId: 'group' });
  line.actions = [sheet, { kind: 'startDialogue' }];
  const snapshot = read();
  const plan = linePlaybackPlan(snapshot.before, snapshot.actions, project);
  assert.equal(plan.actionsEnd, 625);
  assert.equal(plan.dialogueAt, 625);
  assert.equal(plan.performances?.[0].end, 2625);
  assert.deepEqual(plan.steps.filter(step => step.lineCue).map(step => [step.at, step.action.kind]), [[125, 'pause'], [125, 'pause'], [375, 'storyCue'], [625, 'background']]);
  assert.deepEqual([374, 375, 625].map(at => sample(snapshot, at).score), [0, 5, 7]);
});

test('蓝图中的图片退场沿用实例时长，主图只在退场完成后读取', () => {
  const { project, line, read } = fixture();
  const visual = createMediaVisual('text', '退场前', { visualTransitions: { exit: { mode: 'fade', duration: .375 } } });
  const graph = blueprintFromPerformance(project, [visual, { kind: 'hideVisual', instanceId: visual.instanceId, wait: true }]);
  calculate(graph, graph.nodes.at(-1)!, 'score', 'add', 5);
  project.blueprints.push(graph);
  const sheet = createLinePerformance('visual');
  sheet.waitForEnd = true;
  cue(sheet, .125, call(graph));
  line.actions = [sheet];
  const snapshot = read();
  const plan = linePlaybackPlan(snapshot.before, snapshot.actions, project);
  assert.equal(plan.actionsEnd, 500);
  assert.deepEqual([499, 500].map(at => sample(snapshot, at).score), [0, 5]);
});

test('重复显示相同姿态和隐藏已离场角色不再增加等待', () => {
  const { project, line, read } = fixture();
  project.assets.push({ id: 'face', name: '立绘', kind: 'image', path: 'face.png' });
  project.characters.push({ id: 'actor', name: '角色', color: '#ffffff', expressions: [{ id: 'normal', name: '普通', assetId: 'face' }] });
  const show = { kind: 'show', characterId: 'actor', expressionId: 'normal', x: .5, y: 1, scale: 1, layer: 10,
    transition: 'dissolve', duration: .25, lifetime: 'line', wait: true } as const;
  const hide = { kind: 'hide', characterId: 'actor', transition: 'dissolve', duration: .125, wait: true } as const;
  const graph = blueprintFromPerformance(project, [show, show, hide, hide]);
  calculate(graph, graph.nodes.at(-1)!, 'score', 'add', 7);
  project.blueprints.push(graph);
  const sheet = createLinePerformance('actor');
  sheet.waitForEnd = true;
  cue(sheet, 0, call(graph));
  line.actions = [sheet];
  const snapshot = read();
  assert.equal(snapshot.context.incomplete, false);
  assert.equal(linePlaybackPlan(snapshot.before, snapshot.actions, project).actionsEnd, 375);
  assert.deepEqual([374, 375].map(at => sample(snapshot, at).score), [0, 7]);
});

test('没有视频源时长时不推断等待终点，未触发就换句也不继承失败', () => {
  const { project, line, read } = fixture();
  project.assets.push({ id: 'movie', name: '影片', kind: 'video', path: 'movie.webm' });
  const video = createMediaVisual('video', 'movie', { duration: 3, wait: true });
  const sheet = createLinePerformance('video');
  const add = (name: string, sourceDuration?: number) => {
    const graph = blueprintFromPerformance(project, [{ ...video, sourceDuration }], name);
    calculate(graph, graph.nodes.at(-1)!, 'score', 'add', 2);
    project.blueprints.push(graph);
    return call(graph);
  };
  const point = cue(sheet, .25, add('未知时长'));
  line.actions = [sheet];
  assert.equal(read().context.incomplete, true);
  assert.equal(read('next').context.incomplete, false);
  sheet.waitForEnd = true;
  assert.equal(read('next').context.variables.score, 0);
  assert.equal(read('next').context.incomplete, true);
  point.action = add('已知时长', .5);
  const known = read();
  assert.equal(known.context.incomplete, false);
  assert.deepEqual([749, 750].map(at => sample(known, at).score), [0, 2]);
});

test('转入剧情和手动换句分开试算，同刻转入后的指令及等待续点不污染任一路径', () => {
  const { project } = lineStoryFixture();
  const arrival = project.nodes.find(node => node.kind === 'passage' && node.id === 'arrival');
  assert.ok(arrival?.kind === 'passage');
  const graph = createBlueprintGraph('function', '扣分再等待');
  const first = calculate(graph, graph.nodes[0], 'score', 'add', -3);
  const wait = append(graph, first, 'delay', { seconds: .25 });
  calculate(graph, wait, 'score', 'add', 100);
  project.blueprints.push(graph);
  const sheet = createLinePerformance('exit');
  cue(sheet, .125, call(graph));
  cue(sheet, .375, storyCue({ operation: 'route', targetId: 'check' }));
  cue(sheet, .375, write(99));
  arrival.lines[0].actions = [sheet];
  arrival.next = 'check';
  assert.deepEqual(previewRoute(project, 'archive')?.nodes.map(node => node.id), ['arrival', 'check', 'pick', 'archive']);
  assert.equal(linePreviewSnapshot(project, { nodeId: 'archive', lineId: 'result' }).context.variables.score, 7);
  assert.equal(linePreviewSnapshot(project, { nodeId: 'missed', lineId: 'miss' }).context.variables.score, 10);
  sheet.cues.splice(1);
  assert.equal(previewRoute(project, 'archive'), undefined);
  cue(sheet, .2, { kind: 'lineText' });
  assert.ok(previewRoute(project, 'archive'));
  assert.equal(linePreviewSnapshot(project, { nodeId: 'archive', lineId: 'result' }).context.variables.score, 7);
});

test('恢复时读取同一时钟上已投递的在场计时器，采样不重复投递', () => {
  const { project, line, read, passage } = fixture();
  const timer = createStoryObjectBlueprint(project, { kind: 'scene', sceneId: passage.sceneId }, 'timer');
  const graph = blueprintFromPerformance(project, [{ kind: 'pause', seconds: 1.125 }]);
  copy(graph, graph.nodes.at(-1)!, timer.variableId!, 'result');
  project.blueprints.push(graph);
  const sheet = createLinePerformance('clock');
  cue(sheet, 0, call(graph));
  line.actions = [sheet];
  const snapshot = read();
  assert.deepEqual([999, 1000, 1125, 0].map(at => {
    const values = sample(snapshot, at);
    return [values[timer.variableId!], values.result];
  }), [[0, 0], [1, 0], [1, 1], [0, 0]]);
  assert.equal(read('next').context.variables.result, 0);
  sheet.waitForEnd = true;
  assert.equal(read('next').context.variables.result, 1);
});

test('台词触发前后按显示时刻读取只读参数，不把新台词提前送入调用', () => {
  const { project, line, read } = fixture();
  project.variables.push({ id: 'text', name: '当前台词', type: 'string', source: 'dialogue', initial: '', persistent: false },
    { id: 'before', name: '之前', type: 'string', initial: '尚未读取', persistent: false },
    { id: 'after', name: '之后', type: 'string', initial: '尚未读取', persistent: false });
  const graph = createBlueprintGraph('function', '记录台词');
  const before = copy(graph, graph.nodes[0], 'text', 'before', 'string');
  const pause = append(graph, before, 'delay', { seconds: .5 });
  copy(graph, pause, 'text', 'after', 'string');
  project.blueprints.push(graph);
  const sheet = createLinePerformance('words');
  sheet.waitForEnd = true;
  cue(sheet, 0, call(graph));
  cue(sheet, .25, { kind: 'lineText' });
  line.actions = [sheet];
  const snapshot = read();
  assert.equal(snapshot.context.incomplete, false);
  assert.equal(snapshot.context.variables.before, '');
  assert.equal(snapshot.context.variables.after, line.text);
  assert.deepEqual([249, 250, 100].map(at => sample(snapshot, at).text), ['', line.text, '']);
});

test('遇到无法预演的等待或嵌套本句演出，保留上次确定的写入，不执行后续节点', () => {
  for (const unsupported of ['delay', 'savedAction', 'showUiPage'] as const) {
    const { project, line, read } = fixture();
    const nested = createLinePerformance('inner');
    cue(nested, 0, write(99));
    const graph = createBlueprintGraph('effect', '无法继续');
    const first = calculate(graph, graph.nodes[0], 'score', 'add', 3);
    const pause = append(graph, first, 'delay', { seconds: .25 });
    const request = append(graph, pause, unsupported, unsupported === 'delay' ? { seconds: '不能确定' }
      : unsupported === 'savedAction' ? { action: JSON.stringify(nested) } : { pageId: 'menu', wait: true });
    calculate(graph, request, 'score', 'add', 10);
    project.blueprints.push(graph);
    const sheet = createLinePerformance('outer');
    sheet.waitForEnd = true;
    cue(sheet, 0, call(graph));
    line.actions = [sheet];
    const snapshot = read();
    assert.equal(snapshot.context.incomplete, true, unsupported);
    assert.equal(snapshot.context.variables.score, 3, unsupported);
    assert.equal(sample(snapshot, 1000).score, 3, unsupported);
  }
});

test('未知随机数、失效图和错误固定输入在触发时截断，不伪造值或补跑后续', () => {
  const { project, line, read } = fixture();
  const graph = createBlueprintGraph('function', '不确定的分数');
  const random = blueprintNodeDefaults('random');
  random.properties = { min: 1, max: 2 };
  graph.nodes.push(random);
  const set = append(graph, graph.nodes[0], 'setVariable', { variableId: 'score' });
  assert.equal(connectBlueprintPins(graph, random.id, 'value', set.id, 'value'), undefined);
  project.blueprints.push(graph);
  const sheet = createLinePerformance('uncertain');
  sheet.waitForEnd = true;
  cue(sheet, .125, write(3));
  const point = cue(sheet, .25, call(graph));
  cue(sheet, .5, write(99));
  line.actions = [sheet, { kind: 'startDialogue' }];
  const invalid: LineCueAction[] = [call(graph), { ...call(graph), inputs: { removed: 5 } }, { kind: 'blueprint', blueprintId: 'missing' }];
  for (const action of invalid) {
    point.action = action;
    const snapshot = read();
    const expanded = snapshot.actions[0];
    assert.ok(expanded.kind === 'linePerformance');
    assert.equal(previewLineCueExpansion(expanded.cues[1])?.unknown, true);
    const plan = linePlaybackPlan(snapshot.before, snapshot.actions, project);
    assert.equal(plan.performances?.[0].end, undefined);
    assert.equal(plan.dialogueDeferred, true);
    assert.equal(snapshot.context.incomplete, true);
    assert.equal(snapshot.context.variables.score, 3);
    assert.equal(read('next').context.variables.score, 3);
  }
  point.action = call(graph);
  random.properties.max = 1;
  const known = read();
  assert.equal(known.context.incomplete, false);
  assert.equal(sample(known, 250).score, 1);
  assert.equal(known.context.variables.score, 99);
});
