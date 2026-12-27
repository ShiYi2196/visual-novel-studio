import assert from 'node:assert/strict';
import test from 'node:test';
import { createAudioClip } from '../src/core/audio-clip';
import { blueprintPin, createBlueprintGraph } from '../src/core/blueprint';
import { blueprintFromPerformance, exposePerformanceInputs, performanceInputs } from '../src/core/blueprint-authoring';
import { defaultShowCharacter } from '../src/core/character-presets';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import { initialPreviewStage, linePlaybackPlan, sampleLinePlayback } from '../src/core/line-preview';
import { createMediaVisual } from '../src/core/media-command';
import { actorMotionCompositionSchema, createAuthoringProject, newNode, type LineCueAction, type LinePerformance, type StageAction } from '../src/core/model';
import { maxScheduledStageCues } from '../src/core/stage-playback';
import { validateProject } from '../src/core/validate';
import { compileGodotStory } from '../src/runtime/godot-story';
import { storyPageFixture } from './fixtures/godot-story-page';

function setup() {
  const project = createAuthoringProject('台词演出');
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  project.assets.push({ id: 'rain', kind: 'audio', name: '雨声', path: 'rain.ogg' }, { id: 'sign', kind: 'image', name: '路牌', path: 'sign.png' },
    { id: 'words', kind: 'audio', name: '配音', path: 'voice.wav' }, { id: 'face', kind: 'image', name: '阿宁', path: 'face.png' });
  project.characters.push({ id: 'hero', name: '阿宁', color: '#102030', expressions: [{ id: 'happy', name: '开心', assetId: 'face' }] });
  project.variables.push({ id: 'count', type: 'number', name: '次数', initial: 0, persistent: false });
  const line = passage.lines[0];
  line.text = '雨停了。'; line.voiceId = 'words'; line.speakerId = 'hero';
  const compile = (...actions: StageAction[]) => {
    line.actions = actions;
    const before = structuredClone(project);
    const result = compileGodotStory(project, {}, 'timing');
    assert.deepEqual(project, before);
    return { ...result, steps: result.book.nodes[passage.id]!.lines![0].actions };
  };
  const invalid = (pattern: RegExp, ...actions: StageAction[]) => {
    const { diagnostics } = compile(...actions);
    assert.ok(diagnostics.some(issue => issue.nodeId === passage.id && issue.lineId === line.id && pattern.test(issue.message)), JSON.stringify(diagnostics));
  };
  return { project, passage, line, compile, invalid };
}

function cue(sheet: LinePerformance, at: number, action: LineCueAction) {
  const kind = action.kind === 'lineText' ? 'dialogue' : action.kind === 'lineVoice' ? 'voice' : 'command';
  const track = sheet.tracks.find(item => item.kind === kind) ?? addLineTrack(sheet, kind);
  return putLineCue(sheet, track.id, at, action);
}

test('指令轨可独立调用函数、演出和宏，固定输入与整表等待只作用于对应触发点', () => {
  const { project, passage, line, compile } = setup();
  const sound = blueprintFromPerformance(project, [{ kind: 'sound', assetId: 'rain' }], '雨声子图');
  sound.kind = 'function';
  project.blueprints.push(sound);
  const effect = blueprintFromPerformance(project, [{ kind: 'blueprint', blueprintId: sound.id }], '开始落雨');
  const macro = blueprintFromPerformance(project, [{ kind: 'background', assetId: 'sign', transition: 'none' }], '转向路牌');
  macro.kind = 'macro';
  const delay = blueprintFromPerformance(project, [{ kind: 'pause', seconds: 1 }], '延时回应');
  delay.kind = 'function';
  exposePerformanceInputs(delay, performanceInputs(delay).filter(pin => pin.pinId === 'seconds'));
  const seconds = delay.exposedInputs[0].id;
  project.blueprints.push(delay, effect, macro);
  const first = createLinePerformance('parallel'), second = createLinePerformance('held');
  second.waitForEnd = true;
  const call = { kind: 'blueprint', blueprintId: delay.id, inputs: { [seconds]: .75 } } as const;
  cue(first, .5, call);
  cue(first, .25, { kind: 'blueprint', blueprintId: effect.id });
  cue(first, .5, { kind: 'blueprint', blueprintId: macro.id });
  project.effects.push({ id: 'later', name: '稍后回应', commands: [], actions: [
    { kind: 'pause', seconds: .125 }, { ...call, inputs: { [seconds]: .25 } },
  ] });
  cue(second, .125, { kind: 'effect', effectId: 'later' });
  const { steps, book, diagnostics, media } = compile(first, second, call);
  assert.deepEqual(diagnostics, []);
  for (const graph of [sound, effect, macro, delay]) assert.ok(book.programs[graph.id]?.entries.length, graph.name);
  assert.deepEqual([...media.keys()].sort(), ['rain', 'sign', 'words']);
  const [parallel, held, main] = steps;
  assert.ok(parallel.kind === 'linePerformance' && held.kind === 'linePerformance' && main.kind === 'blueprint');
  assert.equal(parallel.hold, 0);
  assert.equal(held.hold, .25);
  const calls = [...parallel.cues, ...held.cues].flatMap(({ at, action }) => action.kind === 'blueprint'
    ? [[at, action.blueprintId, action.inputs, action.speakerId, 'holdLine' in action ? action.holdLine : undefined]] : []);
  assert.deepEqual(calls, [
    [.25, effect.id, undefined, 'hero', false], [.5, delay.id, call.inputs, 'hero', false],
    [.5, macro.id, undefined, 'hero', false], [.25, delay.id, { [seconds]: .25 }, 'hero', true],
  ]);
  assert.equal(Object.hasOwn(main, 'holdLine'), false);
  assert.deepEqual(main.inputs, call.inputs);
  line.silent = true;
  line.text = '';
  delete line.voiceId;
  const silent = compile(first);
  assert.deepEqual(silent.diagnostics, []);
  assert.equal(silent.book.nodes[passage.id]?.lines?.[0].silent, true);
  const timeline = silent.steps[0];
  assert.ok(timeline.kind === 'linePerformance');
  assert.deepEqual(timeline.cues.map(item => [item.at, item.action.kind]), [[.25, 'blueprint'], [.5, 'blueprint'], [.5, 'blueprint']]);
});

test('蓝图触发点拒绝主指令专属的输入绑定、结果接收和工程效果绕行，错误定位到原句', () => {
  const { project, compile, invalid, line, passage } = setup();
  const graph = blueprintFromPerformance(project, [{ kind: 'pause', seconds: .5 }], '延时计数');
  graph.exposedInputs.push(blueprintPin('amount', '增加次数', 'input', 'number', 1));
  graph.exposedOutputs.push(blueprintPin('result', '总次数', 'output', 'number', 0));
  project.blueprints.push(graph);
  const call = { kind: 'blueprint', blueprintId: graph.id } as const;
  const sheet = createLinePerformance('invalid_bindings');
  const point = cue(sheet, .375, call);
  const cases: [LineCueAction, RegExp][] = [
    [{ ...call, inputBindings: { amount: 'count' } }, /主指令.*绑定蓝图输入/],
    [{ ...call, outputs: { result: 'count' } }, /主指令.*接收蓝图结果/],
  ];
  for (const [action, pattern] of cases) {
    assert.deepEqual(compile(action).diagnostics, []);
    point.action = action;
    invalid(pattern, sheet);
    project.effects = [{ id: 'wrapped', name: '效果中的调用', commands: [], actions: [action] }];
    point.action = { kind: 'effect', effectId: 'wrapped' };
    invalid(pattern, sheet);
  }
  project.effects = [];
  line.actions = [sheet];
  const invalidInputs: Record<string, string | number>[] = [{ amount: '两次' }, { removed: 2 }];
  for (const inputs of invalidInputs) {
    point.action = { ...call, inputs };
    invalid(/0.375 秒.*蓝图.*(?:增加次数|移除.*参数)/, sheet);
    const issues = validateProject(project);
    assert.ok(issues.some(issue => issue.severity === 'error' && issue.nodeId === passage.id && issue.lineId === line.id
      && /增加次数|移除.*参数/.test(issue.message)), JSON.stringify(issues));
  }
});

test('触发点拒绝无入口、组件定义和坏子图，纯角色动画轨道也不能藏入剧情蓝图', () => {
  const { project, invalid } = setup();
  const empty = createBlueprintGraph('function', '缺少入口');
  empty.nodes = [];
  const component = createBlueprintGraph('function', '挂载事件');
  component.componentDefinition = { version: 2 };
  const broken = blueprintFromPerformance(project, [{ kind: 'sound', assetId: 'missing_bell' }], '坏铃声');
  broken.kind = 'function';
  project.blueprints.push(empty, component, broken);
  const wrapper = blueprintFromPerformance(project, [{ kind: 'blueprint', blueprintId: broken.id }], '间接播放');
  const nested = blueprintFromPerformance(project, [createLinePerformance('inner')], '藏入第二张表');
  project.blueprints.push(wrapper, nested);
  const sheet = createLinePerformance('broken_calls');
  sheet.name = '渡口报时';
  const point = cue(sheet, .375, { kind: 'blueprint', blueprintId: empty.id });
  invalid(/渡口报时.*0.375 秒.*蓝图.*入口/, sheet);
  point.action = { kind: 'blueprint', blueprintId: component.id };
  invalid(/渡口报时.*0.375 秒.*蓝图.*组件/, sheet);
  point.action = { kind: 'blueprint', blueprintId: wrapper.id };
  invalid(/渡口报时.*0.375 秒.*坏铃声.*(?:素材|音效|音频|声音)/, sheet);
  point.action = { kind: 'blueprint', blueprintId: nested.id };
  invalid(/渡口报时.*0.375 秒.*(?:linePerformance|嵌套|本句演出)/, sheet);
  const ordinary = blueprintFromPerformance(project, [{ kind: 'pause', seconds: .25 }], '普通蓝图');
  project.blueprints.push(ordinary);
  point.action = { kind: 'blueprint', blueprintId: ordinary.id };
  const owner = addLineTrack(sheet, 'actor', { characterId: 'hero' });
  sheet.tracks = [owner];
  point.trackId = owner.id;
  const parsed = actorMotionCompositionSchema.safeParse({ sheet, ownerTrackId: owner.id });
  assert.ok(!parsed.success && parsed.error.issues.some(issue => /不能在角色动画/.test(issue.message)));
});

test('同一蓝图在主指令中可以打开页面，在本句时间轴直接或间接调用时都要拒绝', () => {
  const { project, plan } = storyPageFixture();
  const passage = project.nodes.find(node => node.id === plan.callId);
  assert.ok(passage?.kind === 'passage');
  assert.deepEqual(compileGodotStory(project, {}, 'main_page').diagnostics, []);
  const line = passage.lines[0];
  const sheet = createLinePerformance('no_pages');
  line.actions.push(sheet);
  const direct = { kind: 'blueprint', blueprintId: plan.entryId, inputs: plan.inputs.direct } as const;
  const point = cue(sheet, .625, direct);
  for (const call of [direct, { kind: 'blueprint', blueprintId: plan.callerId } as const]) {
    point.action = call;
    const { diagnostics } = compileGodotStory(project, {}, 'cue_page');
    assert.ok(diagnostics.some(issue => issue.nodeId === passage.id && issue.lineId === line.id && /0.625 秒.*打开页面/.test(issue.message)), JSON.stringify(diagnostics));
  }
});

test('界面显隐在本句指令轨按时间和同刻顺序触发，不增加等待时长', () => {
  const { compile } = setup();
  const sheet = createLinePerformance('interface_sheet');
  sheet.waitForEnd = true;
  cue(sheet, .75, { kind: 'lineText' });
  cue(sheet, .25, { kind: 'hideInterface' });
  cue(sheet, .75, { kind: 'showInterface' });
  const { diagnostics, steps } = compile(sheet);
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(steps, [{ kind: 'linePerformance', id: sheet.id, hold: .75, cues: [
    { at: .25, action: { kind: 'hideInterface' } },
    { at: .75, action: { kind: 'lineText' } },
    { at: .75, action: { kind: 'showInterface' } },
  ] }]);
});

test('本句轨非阻塞标题保留同刻动作和对白顺序，只有等待整轨时才计入标题尾时刻', () => {
  const { project, compile } = setup();
  const sheet = createLinePerformance('chapter_sheet');
  const first = { kind: 'chapter', title: '序章', subtitle: '', duration: 1, wait: false } as const;
  const next = { ...first, title: '第一章', duration: 3, effect: 'ink', backgroundId: 'face', titleImageId: 'sign', soundId: 'rain' } as const;
  project.effects.push({ id: 'titles', name: '开场', commands: [], actions: [next, { kind: 'hideInterface' }] });
  cue(sheet, .25, first);
  cue(sheet, .5, { kind: 'effect', effectId: 'titles' });
  cue(sheet, .5, { kind: 'lineText' });
  const { diagnostics, media, steps } = compile(sheet, { kind: 'showInterface' });
  assert.deepEqual(diagnostics, []);
  assert.deepEqual([...media.keys()].sort(), ['face', 'rain', 'sign', 'words']);
  assert.deepEqual(steps, [{ kind: 'linePerformance', id: sheet.id, hold: 0, cues: [
    { at: .25, action: first }, { at: .5, action: next }, { at: .5, action: { kind: 'hideInterface' } },
    { at: .5, action: { kind: 'lineText' } },
  ] }, { kind: 'showInterface' }]);
  sheet.waitForEnd = true;
  const waited = compile(sheet).steps[0];
  assert.ok(waited.kind === 'linePerformance' && waited.hold === 3.5);
});

test('本句轨标题等待后续主指令和默认对白，独立标记照常播放，素材错误保留原句位置', () => {
  const { project, compile, passage, line } = setup();
  const sheet = createLinePerformance('chapter_sheet');
  sheet.name = '入场标题';
  const chapter = { kind: 'chapter', title: '序章', subtitle: '', duration: 1 } as const;
  const point = cue(sheet, .75, chapter);
  const check = (seconds: number) => {
    const { steps, diagnostics } = compile(sheet, { kind: 'showInterface' });
    assert.deepEqual(diagnostics, []);
    const timeline = steps[0];
    assert.ok(timeline.kind === 'linePerformance');
    assert.equal(timeline.hold, seconds);
    assert.deepEqual(timeline.cues.find(entry => entry.action.kind === 'chapter')?.action, { ...chapter, wait: false });
    const before = initialPreviewStage();
    const plan = linePlaybackPlan(before, line.actions, project);
    assert.equal(plan.steps.find(step => step.action.kind === 'showInterface')?.at, seconds * 1000);
    assert.equal(sampleLinePlayback(before, plan, 1200).state.chapter?.action.title, '序章');
    assert.equal(sampleLinePlayback(before, plan, seconds * 1000).state.chapter, undefined);
    return plan;
  };
  const defaults = check(1.75);
  assert.equal(defaults.dialogueAt, 1750);
  assert.equal(defaults.voiceAt, 1750);
  point.action = { ...chapter, wait: true };
  cue(sheet, .25, { kind: 'lineText' });
  cue(sheet, 1.25, { kind: 'lineVoice' });
  cue(sheet, 4, { kind: 'hideInterface' });
  const explicit = check(1.75);
  assert.equal(explicit.dialogueAt, 250);
  assert.equal(explicit.voiceAt, 1250);
  project.effects.push({ id: 'intro', name: '开场', commands: [], actions: [{ kind: 'pause', seconds: .25 }, point.action, { kind: 'hideInterface' }] });
  point.action = { kind: 'effect', effectId: 'intro' };
  assert.equal(check(2).steps.find(step => step.action.kind === 'hideInterface')?.at, 2000);
  sheet.waitForEnd = true;
  check(4);
  point.action = { ...chapter, wait: false, soundId: 'sign' };
  const { diagnostics } = compile(sheet);
  assert.ok(diagnostics.some(issue => issue.nodeId === passage.id && issue.lineId === line.id && issue.assetId === 'sign' && /类型不符/.test(issue.message)));
});

test('本句时间轴保留同刻顺序、台词和配音独立时刻、说话人绑定及道具和音效素材', () => {
  const { project, compile, line } = setup();
  const sheet = createLinePerformance('rain_sheet');
  sheet.waitForEnd = true;
  cue(sheet, .8, { kind: 'lineText' });
  cue(sheet, 0, defaultShowCharacter());
  cue(sheet, .2, { kind: 'lineVoice' });
  cue(sheet, .8, createMediaVisual('image', 'sign', { duration: .75, wait: true }));
  cue(sheet, .8, { ...createAudioClip('rain', '雨声', 3), offset: 1.25, wait: true });
  const { diagnostics, media, steps } = compile({ kind: 'pause', seconds: .3 }, sheet, { kind: 'startDialogue' });
  assert.deepEqual(diagnostics, []);
  assert.deepEqual([...media.keys()].sort(), ['face', 'rain', 'sign', 'words']);
  const step = steps[1];
  assert.ok(step.kind === 'linePerformance');
  assert.equal(step.hold, 2.55);
  assert.equal(step.id, sheet.id);
  assert.deepEqual(step.cues.map(item => [item.at, item.action.kind]), [[0, 'show'], [.2, 'lineVoice'], [.8, 'lineText'], [.8, 'visual'], [.8, 'audioClip']]);
  const entrance = step.cues[0].action;
  assert.ok(entrance.kind === 'show' && entrance.actor.assetId === 'face' && entrance.followSpeaker);
  const audio = step.cues.at(-1)!.action;
  assert.ok(audio.kind === 'audioClip' && audio.duration === 1.75);
  const plan = linePlaybackPlan(initialPreviewStage(), line.actions, project);
  assert.equal(plan.voiceAt, 500);
  assert.equal(plan.dialogueAt, 1100);
  assert.equal(plan.actionsEnd, 2850);
  assert.equal(steps[2].kind, 'startDialogue');
});

test('本句演出中跟随无立绘说话人的显示触发点会跳过', () => {
  const { project, compile, line } = setup();
  project.characters.push({ id: 'narrator', name: '旁白', color: '#ffffff', expressions: [] });
  line.speakerId = 'narrator';
  const sheet = createLinePerformance('narrator_sheet');
  cue(sheet, 0, defaultShowCharacter());
  const { diagnostics, steps } = compile(sheet);
  assert.deepEqual(diagnostics, []);
  const timeline = steps[0];
  assert.ok(timeline.kind === 'linePerformance');
  assert.deepEqual(timeline.cues, []);
});

test('非阻塞多表不改变主指令次序，工程效果的内部等待只移动本触发点的后续动作', () => {
  const { project, compile } = setup();
  project.effects.push({ id: 'storm', name: '落雨', commands: [], actions: [{ kind: 'sound', assetId: 'rain' }, { kind: 'pause', seconds: .5 }, { kind: 'sound', assetId: 'rain' }] });
  const first = createLinePerformance('first'), second = createLinePerformance('second');
  cue(first, .25, { kind: 'effect', effectId: 'storm' });
  cue(first, .4, { kind: 'lineText' });
  cue(second, .1, { kind: 'lineVoice' });
  const { diagnostics, steps } = compile(first, { kind: 'pause', seconds: .2 }, second);
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(steps.map(item => item.kind), ['linePerformance', 'pause', 'linePerformance']);
  const sound = steps[0];
  assert.ok(sound.kind === 'linePerformance');
  assert.equal(sound.hold, 0);
  assert.deepEqual(sound.cues.map(item => [item.at, item.action.kind]), [[.25, 'sound'], [.25, 'pause'], [.4, 'lineText'], [.75, 'sound']]);
  second.waitForEnd = true;
  const later = compile(first, second).steps[1];
  assert.ok(later.kind === 'linePerformance' && later.hold === .1);
});

test('仅时间轴出口可达的剧情也参与编译和素材检查，失效转入目标在原句报告', () => {
  const { project, passage, compile, invalid } = setup();
  const target = newNode('passage', passage.sceneId);
  assert.ok(target.kind === 'passage');
  target.lines[0].actions = [{ kind: 'background', assetId: 'sign', transition: 'none' }];
  project.nodes.push(target);
  assert.ok(!compile().book.nodes[target.id]);
  const sheet = createLinePerformance('exit');
  cue(sheet, .5, { kind: 'storyCue', command: { operation: 'set', mode: 'add', variableId: 'count', value: 2 } });
  cue(sheet, .5, { kind: 'storyCue', command: { operation: 'route', targetId: target.id } });
  const { book, diagnostics, media } = compile(sheet);
  assert.deepEqual(diagnostics, []);
  assert.equal(book.nodes[target.id]?.kind, 'passage');
  assert.equal(media.get('sign')?.location.nodeId, target.id);
  project.nodes.pop();
  invalid(/目标节点不存在/, sheet);
});

test('触发点嵌套、同一句重复通道、无效时刻、越界对象事件与缺失资源均在启动前诊断', () => {
  const { project, invalid, compile } = setup();
  const first = createLinePerformance('first'), second = createLinePerformance('second');
  const point = cue(first, .2, { kind: 'lineText' });
  cue(second, .8, { kind: 'lineText' });
  invalid(/台词.*重复/, first, second);
  point.at = Infinity;
  invalid(/时刻/, first);
  point.at = .2;
  point.action = { ...defaultShowCharacter(), afterBlueprintId: 'bad_event' };
  invalid(/对象事件/, first);
  point.action = { kind: 'sound', assetId: 'missing' };
  invalid(/素材.*不存在/, first);
  point.action = { kind: 'blueprint', blueprintId: 'unknown' };
  invalid(/0.2 秒.*蓝图/, first);
  point.action = { kind: 'effect', effectId: 'nest' };
  project.effects.push({ id: 'nest', name: '嵌套', commands: [], actions: [second] });
  invalid(/嵌套/, first);
  project.effects[0].actions = [{ kind: 'lineText' }];
  invalid(/台词.*重复/, first, second);
  invalid(/只能放在本句演出/, { kind: 'lineVoice' });
  project.scenes[0].entryActions = [second];
  assert.ok(compile().diagnostics.some(issue => /对白或无对白/.test(issue.message) && !issue.lineId));
});

test('触发点预算按同一句所有表及展开结果合计，不给每张表重新分配', () => {
  const { compile, invalid } = setup();
  const sheet = createLinePerformance('full'), next = createLinePerformance('next');
  for (let index = 0; index < maxScheduledStageCues; index++) cue(sheet, index / 10, { kind: 'sound', assetId: 'rain' });
  assert.deepEqual(compile(sheet).diagnostics, []);
  cue(next, .2, { kind: 'lineVoice' });
  invalid(/超过 1024/, sheet, next);
});
