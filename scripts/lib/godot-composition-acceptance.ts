import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { resolveActorClip, resolveActorMotion, sampleActorMotion, sampleBlendedActorMotion, type ActorMotionPose, type PlayActorMotion } from '../../src/core/actor-motion';
import { characterMotionSheet, updateCharacterMotionSheet } from '../../src/core/actor-motion-composition';
import { createAudioClip } from '../../src/core/audio-clip';
import { blueprintFromPerformance } from '../../src/core/blueprint-authoring';
import { defaultShowCharacter, resolveShowAction } from '../../src/core/character-presets';
import { addLineTrack, putLineCue } from '../../src/core/line-performance';
import type { ActorMotionDefinition, Project } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { stageObjectId } from '../../src/core/stage-object-schema';
import { validateProject } from '../../src/core/validate';
import { createVisualObject, visualPose } from '../../src/core/visual-object';
import { createGodotSession, godotExecutable } from '../../src/desktop/godot-session';
import { pngMetadata } from '../../src/desktop/png-metadata';
import { compileGodotStory } from '../../src/runtime/godot-story';
import { saveAuthorUiFixture } from './author-ui-desktop-fixture';
import { writeTestTone } from './test-tone';

const owner = { characterId: 'qiong' }, twin = { ...owner, instanceId: '2' }, guest = { characterId: 'liang', instanceId: '2' };
const ownerId = stageObjectId({ kind: 'actor', ...owner }), twinId = stageObjectId({ kind: 'actor', ...twin });
const guestId = stageObjectId({ kind: 'actor', ...guest });
const enterRule = { mode: 'dissolve', duration: .5 } as const;
const guestIn = .25, guestOut = .875, cardIn = .375, cardOut = 1.625, bellIn = .5;
const bell = { ...createAudioClip('chime', '渡口风铃', 8), instanceId: 'bell', offset: .375, duration: 1.25, volume: .5, fadeIn: .25, fadeOut: .25 };

function shift(distance: number): ActorMotionDefinition['curves'] {
  return { x: [{ at: 0, value: 0, easing: 'linear' }, { at: 1, value: distance, easing: 'linear' }] };
}

function buildStory(project: Project) {
  project.name = '渡口的两张画片';
  project.playerDefaults = { textSpeed: 0, masterVolume: 1, soundVolume: 1 };
  project.characters.push(
    { id: owner.characterId, name: '琼华', color: '#ffdb9b', expressions: [{ id: 'usual', name: '日常', assetId: 'portrait' }] },
    { id: guest.characterId, name: '良', color: '#93d6d4', expressions: [{ id: 'calm', name: '平静', assetId: 'visitor' }] },
  );
  const left = defaultShowCharacter({ ...owner, expressionId: 'usual', lifetime: 'persistent', presetId: 'left', transition: 'none', wait: false });
  const middle = defaultShowCharacter({ ...left, ...twin, presetId: 'center', framingId: 'full' });
  const right = defaultShowCharacter({ ...left, ...guest, expressionId: 'calm', presetId: 'right' });
  const approach: PlayActorMotion = { kind: 'playActorMotion', ...guest, wait: false, motion: { source: 'inline', duration: .5, curves: shift(-.1) } };
  const replace: PlayActorMotion = { kind: 'playActorMotion', ...owner, wait: false, motion: { source: 'inline', duration: .25, curves: shift(-.08) } };
  const motion: ActorMotionDefinition = { id: 'meeting', name: '相约渡口', phase: 'any', duration: 2, amount: 1, curves: shift(.08) };
  const card = createVisualObject('image', 'boat');
  const frame = { ...card.keyframes[0], x: .33, y: .32 };
  Object.assign(card, { instanceId: 'postcard', name: '渡口画片', width: .18, height: .18, duration: motion.duration - cardIn });
  card.keyframes = [frame, { ...frame, x: .67, duration: cardOut - cardIn }];
  const sheet = characterMotionSheet(project, owner.characterId, motion);
  const visitor = addLineTrack(sheet, 'actor', { ...guest, name: '良的第二个实例' });
  const picture = addLineTrack(sheet, 'image'), sound = addLineTrack(sheet, 'sound');
  putLineCue(sheet, visitor.id, guestIn, right);
  putLineCue(sheet, visitor.id, guestIn, approach);
  putLineCue(sheet, picture.id, cardIn, card);
  putLineCue(sheet, sound.id, bellIn, bell);
  putLineCue(sheet, visitor.id, guestOut, { kind: 'hide', ...guest, transition: 'none', duration: 0, actorMotion: false, wait: false });
  putLineCue(sheet, picture.id, cardOut, { kind: 'hideVisual', instanceId: card.instanceId, wait: false });
  const composition = updateCharacterMotionSheet(project, owner.characterId, motion, sheet);
  assert.equal(composition.duration, motion.duration);
  const departure: ActorMotionDefinition = { id: 'handoff', name: '交接', phase: 'exit', duration: .5, amount: 1, curves: shift(.08) };
  const lastSheet = characterMotionSheet(project, owner.characterId, departure);
  const lastActor = addLineTrack(lastSheet, 'actor', { ...guest, name: '交班的人' });
  putLineCue(lastSheet, lastActor.id, departure.duration, right);
  project.characters.find(character => character.id === owner.characterId)!.actorMotions = [composition,
    updateCharacterMotionSheet(project, owner.characterId, departure, lastSheet)];
  const play = (target: Pick<PlayActorMotion, 'characterId' | 'instanceId'>): PlayActorMotion =>
    ({ kind: 'playActorMotion', ...target, motion: { source: 'preset', id: motion.id }, wait: false });
  const enter = defaultShowCharacter({ ...left, transition: enterRule.mode, duration: enterRule.duration, actorMotion: { id: motion.id, blend: 'after' } });
  const replayGraph = blueprintFromPerformance(project, [play(twin)], '重放渡口相约');
  project.blueprints.push(replayGraph);
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [
    { id: 'quiet', text: '雨后的院子里，回廊空无一人。', actions: [{ kind: 'background', assetId: 'home', transition: 'none' }] },
    { id: 'arrival', text: '琼华从廊下走来。', actions: [enter] },
    { id: 'letter', text: '良赶上来，递给她一张画片。', actions: [] },
    { id: 'before_turn', text: '她原想再问一句。', actions: [left, play(owner)] },
    { id: 'turn', text: '话到嘴边，她却转过身去。', actions: [replace] },
    { id: 'before_departure', text: '脚步在门槛前停了一瞬。', actions: [left, play(owner)] },
    { id: 'departure', text: '院子里又空了。', actions: [{ kind: 'hide', ...owner, transition: 'none', duration: 0, actorMotion: false, wait: false }] },
    { id: 'first', text: '第一张画片上，船刚靠岸。', actions: [left, play(owner)] },
    { id: 'pair', text: '另一张晚了片刻，画的却是同一条船。', actions: [middle, play(twin)] },
    { id: 'replay', text: '铃声再起，旧日的景象又浮现在眼前。', actions: [{ kind: 'blueprint', blueprintId: replayGraph.id }] },
    { id: 'handoff', text: '她们刚走，守夜人便来交班。', actions: [
      { kind: 'hide', ...owner, transition: 'none', duration: 0, actorMotion: false, wait: false },
      { kind: 'hide', ...twin, transition: 'none', duration: 0, actorMotion: { id: departure.id }, wait: false },
    ] },
    { id: 'dawn', text: '天将破晓，守夜人还在原地。', actions: [] },
  ];
  requireProjectFormat(project, pageAndBindingFormat(project));
  return { passage, left, middle, right, enter, approach, replace, card, play: play(owner) };
}

type Run = { name: string; time: number; interrupted?: boolean };
type Step = {
  lineId: string; actors: Record<string, ActorMotionPose>; cards: Record<string, { x: number; y: number }>; clips: Record<string, { elapsed: number }>;
  key?: 'advance' | 'pause' | 'resume' | 'save' | 'load' | 'back' | 'seek'; tick?: number; paused?: boolean; start?: string; decode?: boolean; shot?: string;
};

function compositionPlan(project: Project, flow: ReturnType<typeof buildStory>) {
  const pose = (show: typeof flow.left): ActorMotionPose => {
    const { x, y, scale, rotation = 0 } = resolveShowAction(project, show);
    return { x, y, scale, rotation, opacity: 1 };
  };
  const left = pose(flow.left), middle = pose(flow.middle), right = pose(flow.right);
  const entering = resolveActorMotion(project, owner.characterId, 'enter', flow.enter.actorMotion)!;
  assert.ok(entering.stageCues?.some(({ at, action }) => at === guestOut && action.kind === 'hide'
    && action.characterId === guest.characterId && action.instanceId === guest.instanceId && action.actorMotion === false),
  '回退和快存都应保留尚未触发、明确禁用离场动画的隐藏指令');
  const motion = resolveActorClip(project, flow.play), approach = resolveActorClip(project, flow.approach), turn = resolveActorClip(project, flow.replace);
  const moving = (base: ActorMotionPose, time: number) => sampleActorMotion(base, motion, Math.min(1, time / motion.duration));
  const stage = (lineId: string, actors: Step['actors'], ...runs: Run[]): Step => {
    const cards: Step['cards'] = {}, clips: Step['clips'] = {};
    for (const { name, time, interrupted } of runs) {
      if (time >= guestIn && time < guestOut) actors[guestId] = sampleActorMotion(right, approach, Math.min(1, (time - guestIn) / approach.duration));
      if (time >= cardIn && time < (interrupted ? cardIn + flow.card.duration : cardOut)) {
        const { x, y } = visualPose(flow.card, time - cardIn);
        cards[name] = { x, y };
      }
      if (time >= bellIn && time < bellIn + bell.duration) clips[name] = { elapsed: time - bellIn };
    }
    return { lineId, actors, cards, clips };
  };
  const arrival = (time: number) => stage('arrival', { [ownerId]: sampleBlendedActorMotion(left, entering, time, enterRule) });
  const letter = (time: number) => stage('letter', { [ownerId]: moving(left, time) }, { name: 'letter', time });
  const ready = (lineId: string) => stage(lineId, { [ownerId]: moving(left, .125) });
  const turned = stage('turn', { [ownerId]: sampleActorMotion(moving(left, .125), turn, 1) });
  const empty = stage('departure', {});
  const pair = (time: number) => stage('pair', { [ownerId]: moving(left, time), [twinId]: moving(middle, time - .75) },
    { name: 'first', time }, { name: 'second', time: time - .75 });
  const replay = (time: number) => stage('replay', { [ownerId]: moving(left, 1.75 + time), [twinId]: moving(moving(middle, 1), time) },
    { name: 'second', time: 1 + time, interrupted: true }, { name: 'replay', time });
  const lastArrival = arrival(.625);
  const checkpoint = letter(.625 - enterRule.duration);
  const saved = letter(.625);
  assert.deepEqual(checkpoint.actors, lastArrival.actors, '跨句不推进演出时钟，回退点应保留入场过渡后的姿态');
  assert.notDeepEqual(checkpoint.actors, saved.actors, '快存必须覆盖与句首回退点不同的演出时刻');
  const steps: Step[] = [
    stage('quiet', {}), { ...arrival(0), key: 'advance' }, { ...arrival(.375), tick: .375, shot: 'blend' },
    { ...arrival(.5), tick: .125 }, { ...lastArrival, tick: .125 }, { ...checkpoint, key: 'advance' },
    { ...letter(.25), tick: .125 }, { ...letter(.375), tick: .125 }, { ...letter(.5), tick: .125, start: 'letter' },
    { ...saved, tick: .125, decode: true, shot: 'letter' },
    { ...saved, key: 'pause', tick: 2, paused: true, shot: 'paused' }, { ...saved, key: 'resume' }, { ...saved, key: 'save', shot: 'save' },
    { ...letter(.875), tick: .25 }, { ...letter(1.5), tick: .625 }, { ...letter(1.625), tick: .125 },
    { ...letter(1.75), tick: .125 }, { ...letter(2), tick: .25 }, { ...stage('before_turn', { [ownerId]: left }), key: 'advance' },
    { ...checkpoint, key: 'back', shot: 'back' }, { ...saved, tick: .5, start: 'letter' }, { ...letter(2), tick: 1.375 },
    { ...saved, key: 'load', start: 'letter', decode: true, shot: 'restored' }, { ...saved, tick: 0 }, { ...letter(.875), tick: .25 },
    { ...letter(1.625), tick: .75 }, { ...letter(2), tick: .375 },

    { ...ready('before_turn'), key: 'advance', tick: .125 }, { ...stage('turn', { [ownerId]: moving(left, .125) }), key: 'advance' },
    { ...turned, tick: .25 }, { ...turned, tick: .25, shot: 'turned' }, { ...turned, tick: 1.5 },
    { ...ready('before_departure'), key: 'advance', tick: .125 }, { ...empty, key: 'advance' },
    { ...empty, tick: .5, shot: 'empty' }, { ...empty, tick: 1.5 },

    { ...stage('first', { [ownerId]: moving(left, .75) }, { name: 'first', time: .75 }), key: 'advance', tick: .75, start: 'first' },
    { ...pair(.75), key: 'advance' }, { ...pair(.875), tick: .125 }, { ...pair(1.125), tick: .25 },
    { ...pair(1.375), tick: .25, start: 'second', decode: true, shot: 'pair' }, { ...pair(1.625), tick: .25, shot: 'single' },
    { ...pair(1.75), tick: .125 }, { ...replay(0), key: 'advance' }, { ...replay(.375), tick: .375 },
    { ...replay(.625), tick: .25, start: 'replay', shot: 'replay' }, { ...replay(.875), tick: .25 },
    { ...replay(1), tick: .125 }, { ...replay(1.625), tick: .625 }, { ...replay(2), tick: .375 },
    { ...stage('handoff', { [twinId]: moving(moving(middle, 1), 2) }), key: 'advance' },
    { ...stage('handoff', { [guestId]: right }), tick: .5, shot: 'handoff' },
    { ...stage('handoff', { [guestId]: right }), tick: 1 },
    { ...stage('dawn', { [guestId]: right }), key: 'seek' }, { ...stage('dawn', { [guestId]: right }), tick: 3 },
  ];
  const { assetId, bus, offset, duration, volume, fadeIn, fadeOut } = bell;
  return { steps, nodeId: flow.passage.id, lines: Object.fromEntries(flow.passage.lines.map(line => [line.id, line.text])),
    portraits: { [ownerId]: 'portrait', [twinId]: 'portrait', [guestId]: 'visitor' },
    card: { assetId: flow.card.assetId, width: flow.card.width, height: flow.card.height }, bell: { assetId, bus, offset, duration, volume, fadeIn, fadeOut } };
}

export async function checkGodotComposition({ root, resources, scratch, output }: { root: string; resources: string; scratch: string; output: string }) {
  const executable = await godotExecutable(resources, true);
  const session = await createGodotSession();
  try {
    const relative = path.relative(await fs.realpath(scratch), session.root);
    assert.ok(relative && !path.isAbsolute(relative) && !relative.startsWith('..'), '角色组合验收会话必须位于本次隔离目录内');
    let flow!: ReturnType<typeof buildStory>;
    const fixture = await saveAuthorUiFixture(session.root, 'Godot 角色组合', async ({ project, fixtureDirectory }) => {
      await fs.mkdir(path.join(fixtureDirectory, 'assets'));
      const images = [
        ['home', '小院', 'scene', 'ai_story_home.png'], ['boat', '船窗', 'scene', 'ai_story_boat.png'],
        ['portrait', '琼华', 'portrait', 'portraits/大琼华/109通常.png'], ['visitor', '良', 'portrait', 'portraits/良/96通常.png'],
      ] as const;
      for (const [id, name, category, source] of images) {
        const file = `assets/${id}.png`, destination = path.join(fixtureDirectory, file);
        await fs.copyFile(path.join(resources, 'templates', 'aihong', 'assets', source), destination);
        project.assets.push({ id, name, kind: 'image', path: file, category, ...(category === 'portrait' ? pngMetadata(await fs.readFile(destination)) : {}) });
      }
      await writeTestTone(path.join(fixtureDirectory, 'assets/chime.wav'), bell.sourceDuration!, 660);
      project.assets.push({ id: bell.assetId, name: bell.name, kind: 'audio', category: 'sound', path: 'assets/chime.wav' });
      flow = buildStory(project);
    });
    assert.deepEqual(validateProject(fixture.project).filter(issue => issue.severity === 'error'), []);
    const story = compileGodotStory(fixture.project, {}, randomUUID());
    assert.deepEqual(story.diagnostics, []);
    for (const id of ['visitor', 'boat', 'chime']) assert.ok(story.media.has(id), `未收集仅由角色组合引用的素材：${id}`);
    assert.deepEqual(await session.prepare(resources, fixture.project, fixture.fixtureDirectory, story, new AbortController().signal), []);
    const seek = compileGodotStory(fixture.project, { entryId: flow.passage.id, lineId: 'dawn' }, story.book.sessionId);
    assert.deepEqual(seek.diagnostics, []);
    const plan = { ...compositionPlan(fixture.project, flow), seekBook: seek.book };
    await fs.writeFile(path.join(session.root, 'story-composition-plan.json'), JSON.stringify(plan), { flag: 'wx' });
    const script = path.join(root, 'tests', 'godot', 'story_composition_acceptance.gd');
    const args = ['--path', session.player, '--max-fps', '60', '--script', script, '--', session.book];
    const env = { ...process.env, APPDATA: fixture.profile, LOCALAPPDATA: fixture.profile, USERPROFILE: fixture.profile, HOME: fixture.profile,
      TEMP: scratch, TMP: scratch, TMPDIR: scratch };
    const reportName = 'story-composition-report.json';
    const shots = plan.steps.flatMap(step => step.shot ? [`story-composition-${step.shot}.png`] : []);
    const { stdout, stderr } = await promisify(execFile)(executable, args, { cwd: session.root, env, windowsHide: true, timeout: 40000, maxBuffer: 4000000 })
      .finally(async () => {
        for (const file of await fs.readdir(session.root)) {
          if (file === reportName || shots.includes(file)) await fs.copyFile(path.join(session.root, file), path.join(output, file));
        }
      });
    const log = (stdout + '\n' + stderr).split(/\r?\n/).filter(line => !line.startsWith('VNS_GODOT:')).join('\n');
    assert.doesNotMatch(log, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)/i);
    assert.match(log, /VNS_STORY_COMPOSITION_ACCEPTED/);
    const report = JSON.parse(await fs.readFile(path.join(session.root, reportName), 'utf8'));
    assert.deepEqual(report.errors, []);
    assert.equal(report.samples.length, plan.steps.length);
    for (const shot of shots) {
      const { width, height } = pngMetadata(await fs.readFile(path.join(session.root, shot)));
      assert.ok(width > 0 && height > 0, `${shot} 没有窗口画面`);
    }
    console.log(`Godot 角色组合 ${plan.steps.length} 个采样点通过：过渡后触发、跨句图声与角色、暂停、存读、回退、取消与多次调用隔离。`);
  } finally { await session.dispose(); }
}
