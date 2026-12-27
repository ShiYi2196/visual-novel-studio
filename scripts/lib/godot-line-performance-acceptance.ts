import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { sampleActorAnimation, type ActorAnimation } from '../../src/core/actor-animation';
import { createAudioClip, type AudioClip } from '../../src/core/audio-clip';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { blueprintFromPerformance, performanceNode } from '../../src/core/blueprint-authoring';
import { createBlueprintInputReader } from '../../src/core/blueprint-input-reader';
import { defaultShowCharacter, resolveShowAction } from '../../src/core/character-presets';
import { addLineTrack, createLinePerformance, linePerformanceDuration, putLineCue } from '../../src/core/line-performance';
import { linePerformanceSchema, type LineCueAction, type LinePerformanceTrack, type Project } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { stageObjectId } from '../../src/core/stage-object-schema';
import { validateProject } from '../../src/core/validate';
import { createVisualObject, visualPose } from '../../src/core/visual-object';
import { createGodotSession, godotExecutable } from '../../src/desktop/godot-session';
import { pngMetadata } from '../../src/desktop/png-metadata';
import { compileGodotStory } from '../../src/runtime/godot-story';
import { calculate } from '../../tests/fixtures/godot-ui-events';
import { saveAuthorUiFixture } from './author-ui-desktop-fixture';
import { writeTestTone } from './test-tone';

const actor = { characterId: 'ning', instanceId: '2' };
const variableId = 'signals';
const startsId = 'signal_starts';
const bell: AudioClip = { ...createAudioClip('chime', '风铃', 4), instanceId: 'bell', offset: .25, duration: 1.125, volume: .5 };
const echo: AudioClip = { ...bell, instanceId: 'echo', offset: 1.5, duration: 1, wait: true };
const slowText = { speed: 'duration', duration: 8 } as const;

function sheet(id: string, waitForEnd: boolean, cues: [number, LinePerformanceTrack['kind'], LineCueAction][]) {
  const result = createLinePerformance(id);
  result.waitForEnd = waitForEnd;
  for (const [at, kind, action] of cues) {
    const track = result.tracks.find(item => item.kind === kind) ?? addLineTrack(result, kind, kind === 'actor' ? actor : {});
    putLineCue(result, track.id, at, action);
  }
  return linePerformanceSchema.parse(result);
}

function write(value: number, mode: 'set' | 'add' | 'subtract' = 'add'): LineCueAction {
  return { kind: 'storyCue', command: { operation: 'set', variableId, mode, value } };
}

function signalGraphs(project: Project) {
  project.variables.push({ id: startsId, name: '报时启动次数', type: 'number', initial: 0, persistent: false });
  const timer = createBlueprintGraph('function', '记录启动再等待');
  const seconds = blueprintPin('seconds', '延时秒数', 'input', 'number', 1);
  timer.exposedInputs.push(seconds);
  const started = calculate(timer, timer.nodes[0], startsId, 'add', 1);
  const duration = createBlueprintInputReader(seconds), wait = blueprintNodeDefaults('delay');
  timer.nodes.push(duration, wait);
  assert.equal(connectBlueprintPins(timer, started.id, 'exec_out', wait.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(timer, duration.id, 'value', wait.id, 'seconds'), undefined);
  project.blueprints.push(timer);

  const signal = createBlueprintGraph('function', '延时报时');
  const amount = blueprintPin('amount', '暗号增量', 'input', 'number', 0);
  signal.exposedInputs.push({ ...seconds }, amount);
  signal.localVariables = [{ id: 'pending_amount', name: '本次暗号', type: 'number', initial: -1 }];
  const store = blueprintNodeDefaults('setVariable'), pending = blueprintNodeDefaults('getVariable');
  pending.properties = { scope: 'call', variableId: 'pending_amount' };
  store.properties = { ...pending.properties, value: 0 };
  const call = performanceNode(project, { kind: 'blueprint', blueprintId: timer.id });
  const interval = createBlueprintInputReader(seconds), increment = createBlueprintInputReader(amount);
  signal.nodes.push(store, pending, call, interval, increment);
  assert.equal(connectBlueprintPins(signal, signal.nodes[0].id, 'exec', store.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(signal, increment.id, 'value', store.id, 'value'), undefined);
  assert.equal(connectBlueprintPins(signal, store.id, 'exec_out', call.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(signal, interval.id, 'value', call.id, 'arg_seconds'), undefined);
  const finish = calculate(signal, call, variableId, 'add', 0);
  const sum = signal.nodes.find(node => node.type === 'math')!;
  assert.equal(connectBlueprintPins(signal, pending.id, 'value', sum.id, 'b'), undefined);

  const effect = blueprintFromPerformance(project, [
    { kind: 'background', assetId: 'market', transition: 'dissolve', duration: .5, wait: true },
  ], '换景后报时');
  calculate(effect, effect.nodes[1], variableId, 'add', 8);
  const macro = createBlueprintGraph('macro', '回应一次');
  calculate(macro, macro.nodes[0], variableId, 'add', 1);
  project.blueprints.push(signal, effect, macro);
  synchronizeBlueprintSignatures(project);
  return {
    send: (amount: number, seconds: number) => ({ kind: 'blueprint', blueprintId: signal.id, inputs: { amount, seconds } } as const),
    effect: { kind: 'blueprint', blueprintId: effect.id } as const,
    macro: { kind: 'blueprint', blueprintId: macro.id } as const,
    breakpoint: { graphId: signal.id, nodeId: finish.id },
  };
}

function buildStory(project: Project) {
  project.name = '风铃渡口';
  project.playerDefaults = { textSpeed: 0, voiceSustain: false, skipAll: true, autoForwardTime: .25 };
  project.variables.push({ id: variableId, name: '渡口暗号', type: 'number', initial: 0, persistent: false });
  project.characters.push({ id: actor.characterId, name: '阿宁', color: '#92d8ca', expressions: [{ id: 'normal', name: '日常', assetId: 'portrait' }] });
  const enter = defaultShowCharacter({ ...actor, expressionId: 'normal', lifetime: 'persistent', presetId: 'left', transition: 'none' });
  const { x, y, scale } = resolveShowAction(project, enter);
  const pose = { x, y, scale, rotation: 0, opacity: 1 };
  const walk: ActorAnimation = { kind: 'animate', ...actor, repeat: false, wait: true,
    keyframes: [{ ...pose, x: x + .16, duration: .75, easing: 'linear' }] };
  const leave = { kind: 'hide', ...actor, transition: 'none', duration: 0 } as const;
  const card = createVisualObject('image', 'boat');
  const frame = { ...card.keyframes[0], x: .76, y: .4 };
  Object.assign(card, { instanceId: 'postcard', name: '渡口画片', width: .34, height: .34, persistent: true, duration: 0 });
  card.keyframes = [frame, { ...frame, x: .66, duration: 1 }];
  const held = sheet('invitation', true, [
    [.125, 'actor', enter], [.125, 'actor', walk], [.25, 'image', card], [.375, 'sound', bell], [.5, 'dialogue', { kind: 'lineText' }],
    [1, 'image', { kind: 'hideVisual', instanceId: card.instanceId }], [1.125, 'actor', leave],
  ]);
  assert.equal(linePerformanceDuration(project, held), 1.5);

  const lead = sheet('lead', false, [
    [0, 'command', write(1)], [.125, 'sound', echo], [.5, 'command', write(5)], [.875, 'command', write(20)],
  ]);
  const reply = sheet('reply', false, [
    [0, 'command', write(2)], [.375, 'voice', { kind: 'lineVoice' }], [.125, 'command', write(7, 'set')], [.125, 'command', write(3)],
    [.125, 'actor', { ...enter, presetId: 'right' }], [.75, 'actor', leave], [.75, 'command', write(1, 'subtract')],
  ]);
  const words = sheet('words', false, [
    [.5, 'dialogue', { kind: 'lineText' }], [.75, 'command', write(100)], [.875, 'sound', { ...bell, instanceId: 'cancelled' }],
  ]);
  const silent = sheet('crossing', false, [[.25, 'command', write(2)], [.75, 'command', write(4)]]);
  const pending = sheet('pending', false, [[.375, 'command', write(200)]]);
  const turn = sheet('turn', true, [
    [.125, 'dialogue', { kind: 'lineText' }],
    [.25, 'command', write(1)], [.25, 'command', { kind: 'storyCue', command: { operation: 'route', targetId: 'quay' } }],
    [.25, 'command', write(400)], [.5, 'voice', { kind: 'lineVoice' }], [.75, 'command', write(800)],
  ]);
  const background = (assetId: string) => ({ kind: 'background', assetId, transition: 'none' } as const);
  const { send, effect, macro, breakpoint } = signalGraphs(project);
  const parallel = sheet('parallel', false, [
    [.125, 'dialogue', { kind: 'lineText' }], [.125, 'command', send(10, .75)], [.25, 'command', send(20, .25)],
    [.375, 'command', write(3)], [.625, 'command', write(4)],
  ]);
  const joined = sheet('joined', true, [
    [0, 'dialogue', { kind: 'lineText' }], [.125, 'command', send(4, .5)], [.25, 'command', write(1)], [.25, 'command', send(2, .125)],
  ]);
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [
    { id: 'letter', speakerId: actor.characterId, text: '看，信里还夹着一张渡口的画片。', textPresentation: slowText, voiceId: 'call',
      actions: [background('home'), held, background('market')] },
    { id: 'answer', speakerId: actor.characterId, text: '等风铃再响一次，我们就出城。', voiceId: 'answer_voice',
      actions: [lead, { kind: 'pause', seconds: .25 }, reply, background('gate')] },
    { id: 'listen', text: '先听见了声音，才听清那句告别。', textPresentation: slowText, voiceId: 'call', actions: [words] },
    { id: 'drift', text: '', silent: true, actions: [silent] },
    { id: 'fork', text: '船还没有来。', voiceId: 'answer_voice', actions: [pending, turn, background('home')] },
  ];
  project.nodes.push({ kind: 'passage', id: 'quay', sceneId: passage.sceneId, name: '渡口', x: 580, y: 350, next: passage.next,
    lines: [
      { id: 'landing', text: '船已靠岸，最后一声风铃消失在水面上。', actions: [] },
      { id: 'boarding', text: '船夫说，先等等。', actions: [sheet('late_words', false, [
        [.25, 'command', write(1)], [.5, 'dialogue', { kind: 'lineText' }], [1, 'command', write(2)],
      ])] },
      { id: 'sailing', text: '船开了。', actions: [{ kind: 'startDialogue' }, { kind: 'pause', seconds: .25 },
        sheet('sail', false, [[.5, 'command', write(10)], [.5, 'command', write(4, 'subtract')]])] },
      { id: 'mist', text: '岸边的影子越来越小。', actions: [] },
      { id: 'horizon', text: '天边透出第一缕光。', voiceId: 'call', actions: [sheet('dawn', false, [
        [.125, 'command', { kind: 'chapter', title: '破晓', subtitle: '渡口', duration: 1, effect: 'none', wait: true }],
        [.375, 'dialogue', { kind: 'lineText' }], [.625, 'command', write(1)],
      ]), background('home')] },
      { id: 'daylight', text: '船已经离岸了。', actions: [sheet('day', false, [
        [0, 'command', { kind: 'chapter', title: '启程', subtitle: '', duration: .5, effect: 'none' }],
        [.25, 'voice', { kind: 'lineVoice' }],
      ])], voiceId: 'answer_voice' },
      { id: 'three_signals', text: '三声暗号从不同方向传来。', actions: [parallel, send(2, .375), background('market')] },
      { id: 'beacons', text: '等两座灯塔都回应再走。', actions: [joined, background('gate')] },
      { id: 'night_watch', text: '', silent: true, actions: [sheet('night_signal', false, [[.125, 'command', send(3, .375)]])] },
      { id: 'interrupt', text: '别等下一声了。', actions: [sheet('interruptible', false, [
        [.125, 'command', send(100, .375)], [.375, 'command', send(200, .125)], [.75, 'command', write(400)],
      ])] },
      { id: 'quiet', text: '海面恢复了平静。', actions: [] },
      { id: 'lights', text: '远处的灯光渐渐变亮。', actions: [sheet('light_change', false, [
        [.125, 'command', effect], [.25, 'command', macro], [.375, 'command', background('home')],
      ])] },
      { id: 'last_signal', text: '最后一次报时，听清了吗？', actions: [sheet('debug_signal', false, [
        [.125, 'command', send(16, .25)], [.5, 'command', write(1)],
      ])] },
    ] });
  requireProjectFormat(project, pageAndBindingFormat(project));
  return { entryId: passage.id, lineId: 'answer', pose, walk, card, breakpoint, right: resolveShowAction(project, { ...enter, presetId: 'right' }).x };
}

function playing(clip: AudioClip, elapsed: number) {
  const { instanceId, assetId, bus, offset, duration } = clip;
  return { instanceId, assetId, bus, offset, duration, elapsed };
}

type Step = {
  lineId: string; background: string; value: number; dialogue: boolean; holding?: boolean; typing?: boolean; remaining?: number;
  actorX?: number; card?: { elapsed: number; x: number }; voice?: string; clip?: ReturnType<typeof playing>; start?: string;
  key?: 'advance' | 'click' | 'pause' | 'resume' | 'save' | 'load' | 'back' | 'seek' | 'auto' | 'skip'; tick?: number; paused?: boolean; decode?: boolean; shot?: string;
  mode?: 'auto' | 'skip' | ''; chapter?: string;
  starts?: number; mainGraph?: boolean; verifyCallOrder?: boolean;
  debug?: 'breakpoints' | 'continue'; breakpoint?: boolean;
};

function blueprintSteps(): Step[] {
  const start: Step = { lineId: 'three_signals', value: 51, background: 'home', starts: 1, dialogue: false, remaining: .375, mainGraph: true };
  const saved: Step = { ...start, value: 56, background: 'market', starts: 3, dialogue: true, remaining: 0, mainGraph: false };
  const complete: Step = { ...saved, value: 90 };
  const join: Step = { lineId: 'beacons', value: 90, starts: 3, dialogue: true, background: 'market', mainGraph: false };
  const both: Step = { ...join, starts: 5, value: 91 };
  const silent: Step = { lineId: 'night_watch', value: 97, starts: 5, dialogue: false, background: 'gate', mainGraph: false };
  const interrupt: Step = { ...silent, lineId: 'interrupt', value: 100, starts: 6, dialogue: true, remaining: 0 };
  const quiet: Step = { ...interrupt, lineId: 'quiet', starts: 7 };
  const lights: Step = { ...quiet, lineId: 'lights' };
  const changed: Step = { ...lights, background: 'home', value: 101 };
  const last: Step = { ...changed, lineId: 'last_signal', value: 109 };
  const delayed: Step = { ...last, starts: 8 };
  const stopped: Step = { ...delayed, paused: true, breakpoint: true };
  return [
    { ...start, key: 'advance' }, { ...start, tick: .125, starts: 2, dialogue: true, remaining: .25 },
    { ...start, tick: .125, starts: 3, dialogue: true, remaining: .125 },
    { ...saved, tick: .125, shot: 'blueprint-parallel' }, { ...saved, key: 'save' },
    { ...saved, tick: .0625 }, { ...saved, tick: .0625, value: 76 }, { ...saved, tick: .125, value: 80 },
    { ...complete, tick: .25, verifyCallOrder: true }, { ...complete, tick: 1 },
    { ...saved, key: 'load' }, { ...saved, tick: 0 }, { ...saved, key: 'pause', paused: true, tick: 1 },
    { ...saved, key: 'resume', tick: .0625 }, { ...saved, tick: .0625, value: 76 },
    { ...saved, tick: .3125, value: 80 }, { ...complete, tick: .0625, shot: 'blueprint-restored' },

    { ...join, key: 'advance' }, { ...both, tick: .25 }, { ...saved, key: 'back' }, { ...complete, tick: .5 },
    { ...join, key: 'advance' }, { ...join, tick: .125, starts: 4 }, { ...both, tick: .125 },
    { ...both, tick: .125, value: 93, shot: 'blueprint-hold' }, { ...both, key: 'advance', value: 93 },
    { ...both, tick: .125, value: 93 }, { ...both, tick: .125, value: 97, background: 'gate', remaining: 0 },
    { ...silent, key: 'advance' }, { ...silent, tick: .125, starts: 6 }, { ...silent, tick: .25, starts: 6 },
    { ...interrupt, tick: .125 }, { ...interrupt, tick: .25, starts: 7 },
    { ...quiet, key: 'advance' }, { ...quiet, tick: 1.5, shot: 'blueprint-cancelled' },

    { ...lights, key: 'advance' }, { ...lights, tick: .125, background: 'market' },
    { ...lights, tick: .125, background: 'market', value: 101 }, { ...changed, tick: .125 },
    { ...changed, key: 'save' }, { ...changed, tick: .25, value: 109 }, { ...changed, key: 'load' },
    { ...changed, tick: 0 }, { ...changed, tick: .125 }, { ...changed, tick: .125, value: 109 },

    { ...last, key: 'advance' }, { ...delayed, tick: .125 }, { ...delayed, debug: 'breakpoints' },
    { ...stopped, tick: .25, shot: 'blueprint-breakpoint' }, { ...stopped, tick: 1 },
    { ...delayed, debug: 'continue', value: 125 }, { ...delayed, tick: .125, value: 126 }, { ...delayed, tick: 1, value: 126 },
  ];
}

function performanceSteps({ pose, walk, card, right }: ReturnType<typeof buildStory>) {
  const letter = (time: number): Step => ({ lineId: 'letter', value: 0, background: time < 1.5 ? 'home' : 'market', dialogue: time >= .5,
    actorX: time >= .125 && time < 1.125 ? sampleActorAnimation(walk, time - .125, pose).x : undefined,
    card: time >= .25 && time < 1 ? { elapsed: time - .25, x: visualPose(card, time - .25).x } : undefined,
    clip: time >= .375 && time < 1.5 ? playing(bell, time - .375) : undefined,
    ...(time === 1.5 ? { voice: 'call', remaining: 0 } : {}) });
  const answer = (time: number, value: number): Step => ({ lineId: 'answer', value, background: time < .25 ? 'market' : 'gate',
    remaining: Math.max(0, .25 - time), dialogue: time >= .25, voice: time >= .625 ? 'answer_voice' : undefined,
    actorX: time >= .375 && time < 1 ? right : undefined, clip: time >= .125 && time < 1.125 ? playing(echo, time - .125) : undefined });
  const hidden: Step = { lineId: 'listen', value: 34, background: 'gate', dialogue: false, holding: true, voice: 'call' };
  const shown: Step = { ...hidden, dialogue: true, holding: false, remaining: 0 };
  const drift: Step = { lineId: 'drift', value: 34, background: 'gate', dialogue: false };
  const fork: Step = { ...drift, lineId: 'fork', value: 40 };
  const landing: Step = { ...fork, lineId: 'landing', value: 41, dialogue: true, remaining: 0 };
  const boarding: Step = { ...landing, lineId: 'boarding', dialogue: false, value: 42 };
  const sailing: Step = { ...landing, lineId: 'sailing', value: 44, mode: 'auto', remaining: .25 };
  const saved = answer(.5, 15), finished = answer(1.125, 34);
  const dawn: Step = { lineId: 'horizon', background: 'gate', dialogue: false, value: 50, remaining: 1.125 };
  const day: Step = { lineId: 'daylight', background: 'home', dialogue: false, value: 51, chapter: '启程', remaining: .5 };
  const steps: Step[] = [
    letter(0), { ...letter(0), key: 'click' }, { ...letter(.4375), tick: .4375, start: 'bell', shot: 'arrival' },
    { ...letter(.5), tick: .0625, typing: true }, { ...letter(.5), key: 'click' }, { ...letter(.5), key: 'click' },
    { ...letter(.75), tick: .25, shot: 'postcard' }, { ...letter(1), tick: .25 }, { ...letter(1.375), tick: .375 },
    { ...letter(1.375), key: 'advance' }, { ...letter(1.5), tick: .125, start: 'call' },

    { ...answer(0, 1), key: 'advance' }, { ...answer(.125, 1), tick: .125, start: 'echo' }, { ...answer(.25, 3), tick: .125 },
    { ...answer(.375, 10), tick: .125, shot: 'answer' }, { ...saved, tick: .125 },
    { ...saved, key: 'pause', paused: true, tick: 2 }, { ...saved, key: 'resume' }, { ...saved, key: 'save' },
    { ...answer(.625, 15), tick: .125, start: 'answer_voice', decode: true }, { ...finished, tick: .5 },
    { ...hidden, key: 'advance', start: 'call' }, { ...shown, tick: .5, typing: true },
    { ...answer(.25, 3), key: 'back', start: 'echo' }, { ...answer(.625, 15), tick: .375, start: 'answer_voice' }, { ...finished, tick: .5 },
    { ...saved, key: 'load', start: 'echo' }, { ...saved, tick: 0 }, { ...answer(.625, 15), tick: .125, start: 'answer_voice' }, { ...finished, tick: .5 },

    { ...hidden, key: 'advance', start: 'call' }, { ...hidden, key: 'advance' }, { ...hidden, tick: .375 },
    { ...shown, tick: .125, typing: true }, { ...shown, key: 'click' }, { ...drift, key: 'click' },
    { ...drift, value: 36, tick: .25 }, { ...drift, value: 36, tick: .375 }, { ...fork, tick: .125 },
    { ...fork, tick: .125, dialogue: true }, { ...landing, tick: .125 }, { ...landing, tick: 1.5 },

    { ...boarding, key: 'advance', tick: .25, holding: true }, { ...boarding, key: 'save', holding: true },
    { ...boarding, tick: .5, dialogue: true }, { ...boarding, key: 'load' },
    { ...boarding, key: 'auto', tick: .5, mode: 'auto', dialogue: true },
    { ...boarding, tick: .25, mode: 'auto', dialogue: true, value: 44 },
    { ...boarding, tick: .125, mode: 'auto', dialogue: true, value: 44 },
    { ...sailing, tick: .125 }, { ...sailing, tick: .25, remaining: 0 },
    { ...sailing, key: 'auto', mode: '', remaining: 0 },
    { ...landing, lineId: 'mist', key: 'skip', mode: 'skip', tick: .125, value: 50 },
    { ...sailing, key: 'back', mode: '', remaining: 0 }, { ...sailing, tick: .5, value: 50, mode: '', remaining: 0 },
    { ...landing, lineId: 'mist', key: 'advance', value: 50 },
    { ...dawn, key: 'advance' }, { ...dawn, tick: .125, chapter: '破晓', remaining: 1 },
    { ...dawn, tick: .25, chapter: '破晓', remaining: .75, dialogue: true, shot: 'chapter-dialogue' },
    { ...dawn, key: 'pause', tick: 2, paused: true, chapter: '破晓', remaining: .75, dialogue: true },
    { ...dawn, key: 'resume', tick: .25, chapter: '破晓', remaining: .5, dialogue: true, value: 51 },
    { ...dawn, tick: .5, remaining: 0, background: 'home', dialogue: true, voice: 'call', start: 'call', value: 51 },
    { ...day, key: 'advance', shot: 'chapter-wait' },
    { ...day, tick: .25, remaining: .25, voice: 'answer_voice', start: 'answer_voice' },
    { ...day, tick: .25, remaining: 0, voice: 'answer_voice', dialogue: true, chapter: undefined },
    ...blueprintSteps(),

    { ...answer(0, 1), key: 'seek' }, { ...answer(.25, 3), tick: .25, start: 'echo' },
    { ...answer(.625, 15), tick: .375, start: 'answer_voice' }, { ...finished, tick: .5 },
  ];
  return steps;
}

export async function checkGodotLinePerformance({ root, resources, scratch, output }: { root: string; resources: string; scratch: string; output: string }) {
  const executable = await godotExecutable(resources, true);
  const session = await createGodotSession(scratch);
  try {
    const relative = path.relative(await fs.realpath(scratch), session.root);
    assert.ok(relative && !path.isAbsolute(relative) && !relative.startsWith('..'), '本句演出验收会话必须位于本次隔离目录内');
    let flow!: ReturnType<typeof buildStory>;
    const fixture = await saveAuthorUiFixture(session.root, 'Godot 本句多轨演出', async ({ project, fixtureDirectory }) => {
      await fs.mkdir(path.join(fixtureDirectory, 'assets'));
      const images = { home: '小院', market: '市集', gate: '城门', boat: '渡口', portrait: '阿宁' };
      for (const [id, name] of Object.entries(images)) {
        const source = id === 'portrait' ? 'portraits/大琼华/109通常.png' : `ai_story_${id}.png`;
        const file = `assets/${id}.png`, destination = path.join(fixtureDirectory, file);
        await fs.copyFile(path.join(resources, 'templates', 'aihong', 'assets', source), destination);
        project.assets.push({ id, name, kind: 'image', path: file, category: id === 'portrait' ? 'portrait' : 'scene',
          ...(id === 'portrait' ? pngMetadata(await fs.readFile(destination)) : {}) });
      }
      for (const [id, name, seconds, frequency] of [['chime', '风铃', 4, 660], ['call', '呼唤', 8, 330], ['answer_voice', '回答', 8, 440]] as const) {
        const file = `assets/${id}.wav`;
        await writeTestTone(path.join(fixtureDirectory, file), seconds, frequency);
        project.assets.push({ id, name, kind: 'audio', path: file, category: id === 'chime' ? 'sound' : 'voice' });
      }
      flow = buildStory(project);
    });
    assert.deepEqual(validateProject(fixture.project).filter(issue => issue.severity === 'error'), []);
    const sessionId = randomUUID();
    const story = compileGodotStory(fixture.project, { blueprintDebug: true }, sessionId);
    const seek = compileGodotStory(fixture.project, { entryId: flow.entryId, lineId: flow.lineId }, sessionId);
    assert.deepEqual(story.diagnostics, []);
    assert.deepEqual(seek.diagnostics, []);
    assert.deepEqual([...seek.media.keys()].sort(), [...story.media.keys()].sort());
    assert.deepEqual(await session.prepare(resources, fixture.project, fixture.fixtureDirectory, story, new AbortController().signal), []);
    const steps = performanceSteps(flow);
    const lines = Object.fromEntries(fixture.project.nodes.flatMap(node => node.kind === 'passage'
      ? node.lines.map(line => [line.id, { nodeId: node.id, text: line.text }] as const) : []));
    const plan = { steps, lines, variableId, startsId, breakpoint: flow.breakpoint,
      actorId: stageObjectId({ kind: 'actor', ...actor }), cardId: flow.card.instanceId, seekBook: seek.book };
    await fs.writeFile(path.join(session.root, 'story-line-performance-plan.json'), JSON.stringify(plan), { flag: 'wx' });
    const script = path.join(session.root, 'story_line_performance_acceptance.gd');
    await fs.copyFile(path.join(root, 'tests', 'godot', path.basename(script)), script, fs.constants.COPYFILE_EXCL);
    const args = ['--path', session.player, '--max-fps', '60', '--script', script, '--', session.book];
    const env = { ...process.env, APPDATA: fixture.profile, LOCALAPPDATA: fixture.profile, USERPROFILE: fixture.profile, HOME: fixture.profile,
      TEMP: scratch, TMP: scratch, TMPDIR: scratch };
    const reportName = 'story-line-performance-report.json';
    const shots = steps.flatMap(step => step.shot ? [`story-line-performance-${step.shot}.png`] : []);
    const { stdout, stderr } = await promisify(execFile)(executable, args, { cwd: session.root, env, windowsHide: true, timeout: 40000, maxBuffer: 4000000 })
      .finally(async () => {
        for (const file of await fs.readdir(session.root)) {
          if (file === reportName || shots.includes(file)) await fs.copyFile(path.join(session.root, file), path.join(output, file));
        }
      });
    const log = (stdout + '\n' + stderr).split(/\r?\n/).filter(line => !line.startsWith('VNS_GODOT:')).join('\n');
    assert.doesNotMatch(log, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)/i);
    assert.match(log, /VNS_STORY_LINE_PERFORMANCE_ACCEPTED/);
    const report = JSON.parse(await fs.readFile(path.join(session.root, reportName), 'utf8'));
    assert.deepEqual(report.errors, []);
    assert.equal(report.samples.length, steps.length);
    for (const shot of shots) {
      const { width, height } = pngMetadata(await fs.readFile(path.join(session.root, shot)));
      assert.ok(width > 0 && height > 0, `${shot} 没有窗口画面`);
    }
    console.log(`Godot 本句多轨演出 ${steps.length} 个采样点通过：图声与对白、并行蓝图、等待与取消、断点、快存读档、回退、转入和本句起播。`);
  } finally { await session.dispose(); }
}
