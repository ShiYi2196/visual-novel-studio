import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { AudioClip } from '../../src/core/audio-clip';
import { blueprintNodeDefaults, connectBlueprintPins } from '../../src/core/blueprint';
import { blueprintFromPerformance, exposePerformanceInputs, performanceInputs } from '../../src/core/blueprint-authoring';
import type { Project, StageAction } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { validateProject } from '../../src/core/validate';
import { createGodotSession, godotExecutable } from '../../src/desktop/godot-session';
import { pngMetadata } from '../../src/desktop/png-metadata';
import { compileGodotStory } from '../../src/runtime/godot-story';
import { saveAuthorUiFixture } from './author-ui-desktop-fixture';
import { writeTestTone } from './test-tone';

const variableId = 'echo_level';
const bell: AudioClip = { kind: 'audioClip', instanceId: 'bell_intro', name: '檐下风铃', assetId: 'bell', bus: 'sound',
  offset: 3.25, duration: 1, sourceDuration: 3.75, volume: .625, fadeIn: .125, fadeOut: .25, wait: true };
const ripple: AudioClip = { kind: 'audioClip', instanceId: 'ripple', name: '水声', assetId: 'bell', bus: 'voice',
  offset: .25, duration: .75, volume: .875, fadeIn: .25, fadeOut: .125, wait: false };
const echo: AudioClip = { ...bell, instanceId: 'echo', name: '巷中回声', offset: 0, duration: 2 };
const tail: AudioClip = { ...ripple, instanceId: 'tail', name: '余音', bus: 'sound', offset: 1.25, volume: .5 };
const ending: AudioClip = { ...ripple, instanceId: 'ending', name: '最后一声', offset: 2 };

function clips(clip: AudioClip, elapsed: number, duration = clip.duration) {
  const { instanceId, assetId, bus, offset, volume, fadeIn, fadeOut } = clip;
  return { [instanceId]: { assetId, bus, offset, duration, elapsed, volume, fadeIn, fadeOut } };
}

type Track = { volume: number; target?: number; remaining?: number };
type Step = {
  lineId: string; level: number; tracks?: Record<string, Track>; music?: Record<string, string>; clips?: ReturnType<typeof clips>;
  key?: 'advance' | 'pause' | 'resume' | 'save' | 'load' | 'back' | 'restart' | 'skip' | 'seek'; tick?: number; shot?: string;
  remaining?: number; paused?: boolean; skipping?: boolean; breakpoint?: string; nodes?: string[]; start?: string; decode?: boolean;
};

function ramp(start: number, target: number, duration: number) {
  return (elapsed: number): Track => elapsed >= duration ? { volume: target }
    : { volume: start + (target - start) * elapsed / duration, target, remaining: duration - elapsed };
}

function buildAudio(project: Project) {
  project.variables.push({ id: variableId, name: '回声强度', type: 'number', initial: .25, persistent: false });
  const graph = blueprintFromPerformance(project, [
    { kind: 'musicVolume', track: 2, volume: .875, fade: 2 }, echo, tail,
  ], '长街回声');
  const [, volume, phrase, release] = graph.nodes;
  assert.deepEqual([volume.type, phrase.type, release.type], ['setMusicVolume', 'savedAction', 'savedAction']);
  const read = blueprintNodeDefaults('getVariable'), write = blueprintNodeDefaults('setVariable');
  read.properties.variableId = variableId;
  read.pins[0].dataType = 'number';
  write.properties = { variableId, value: .5 };
  write.pins.find(pin => pin.id === 'value')!.dataType = 'number';
  write.x = release.x + 350;
  write.y = release.y;
  graph.nodes.push(read, write);
  assert.equal(connectBlueprintPins(graph, read.id, 'value', volume.id, 'volume'), undefined);
  assert.equal(connectBlueprintPins(graph, read.id, 'value', phrase.id, 'clip_volume'), undefined);
  assert.equal(connectBlueprintPins(graph, read.id, 'value', phrase.id, 'clip_fadeIn'), undefined);
  assert.equal(connectBlueprintPins(graph, release.id, 'exec_out', write.id, 'exec_in'), undefined);
  const fields = performanceInputs(graph).filter(field => field.nodeId !== release.id);
  const pins = ['fade', 'clip_assetId', 'clip_bus', 'clip_offset', 'clip_duration', 'clip_fadeOut', 'value'] as const;
  exposePerformanceInputs(graph, pins.map(pinId => fields.find(field => field.pinId === pinId)!));
  project.blueprints.push(graph);
  const sources = Object.fromEntries(graph.links.filter(link => link.toPinId !== 'exec_in').map(link =>
    [link.toPinId, { nodeId: link.toNodeId, sourceNodeId: link.fromNodeId }]));
  const call = (values: Record<typeof pins[number], string | number>): StageAction => ({ kind: 'blueprint', blueprintId: graph.id,
    inputs: Object.fromEntries(pins.map((pinId, index) => [graph.exposedInputs[index].id, values[pinId]])) });
  const first = { fade: 1, clip_assetId: 'bell', clip_bus: 'music', clip_offset: .5, clip_duration: .5, clip_fadeOut: .125, value: .75 } as const;
  const second = { fade: .5, clip_assetId: 'reply', clip_bus: 'voice', clip_offset: 3.75, clip_duration: 1, clip_fadeOut: .375, value: .125 } as const;
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [
    { id: 'quiet', text: '雨停了。屋檐下，一串风铃轻轻摇晃。', actions: [{ kind: 'background', assetId: 'home', transition: 'none' }] },
    { id: 'wind_chime', text: '听，第一声落在了水面上。', actions: [
      { kind: 'musicVolume', volume: .375, fade: 0 }, { kind: 'musicVolume', track: 2, volume: .5, fade: 1 }, bell,
      { kind: 'music', assetId: 'harmony', fade: 0, loop: true },
      { kind: 'music', assetId: 'theme', track: 2, fade: 0, loop: true }, ripple,
    ] },
    { id: 'listen', text: '我停下脚步，等着远处的回应。', actions: [{ kind: 'stopMusic', fade: 0 }] },
    { id: 'near', text: '街角传来一声轻响，余音在巷子里打着转。', actions: [call(first)] },
    { id: 'far', text: '这一次，长街的另一头也响了起来。', actions: [call(second)] },
    { id: 'homeward', text: '最后一声风铃，送我踏上归途。', actions: [{ kind: 'pause', seconds: .25 }, ending] },
  ];
  requireProjectFormat(project, pageAndBindingFormat(project));

  const tracks = (track: Track) => ({ music: { volume: .375 }, 'music:2': track });
  const playing = (lineId: string, level: number, track: Track, active?: ReturnType<typeof clips>) =>
    ({ lineId, level, tracks: tracks(track), music: { 'music:2': 'theme' }, clips: active });
  const quiet = { lineId: 'quiet', level: .25 };
  const opening = ramp(1, .5, 1);
  const ringing = (elapsed: number) => ({ lineId: 'wind_chime', level: .25, tracks: tracks(opening(elapsed)),
    remaining: .5 - elapsed, clips: clips(bell, elapsed, .5) });
  const duet = (elapsed: number) => ({ ...playing('wind_chime', .25, opening(.5 + elapsed), clips(ripple, elapsed)),
    music: { music: 'harmony', 'music:2': 'theme' } });
  const listen = playing('listen', .25, opening(1));
  const steps: Step[] = [
    quiet, { ...ringing(0), key: 'advance', start: bell.instanceId }, { ...ringing(.25), tick: .25 },
    { ...duet(0), key: 'advance', start: ripple.instanceId, decode: true },
    { ...duet(.125), tick: .125 }, { ...playing('listen', .25, opening(.625), clips(ripple, .125)), key: 'advance' },
    { ...duet(0), key: 'back', start: ripple.instanceId }, { ...duet(0), key: 'skip', skipping: true },
    { ...listen, tick: .125 }, { ...listen, tick: .25 },
  ];
  function enter(lineId: string, level: number, start: number, inputs: typeof first | typeof second) {
    const track = ramp(start, level, inputs.fade);
    const note = { ...echo, assetId: inputs.clip_assetId, bus: inputs.clip_bus, offset: inputs.clip_offset,
      duration: inputs.clip_duration, volume: level, fadeIn: level, fadeOut: inputs.clip_fadeOut };
    const waiting = (elapsed: number) => ({ ...playing(lineId, level, track(elapsed), clips(note, elapsed)), remaining: note.duration - elapsed });
    const line = (elapsed: number) => playing(lineId, inputs.value, track(note.duration + elapsed), elapsed < tail.duration ? clips(tail, elapsed) : undefined);
    steps.push(
      { ...playing(lineId, level, { volume: start }), key: 'advance', breakpoint: volume.id },
      { ...playing(lineId, level, track(0)), key: 'resume', nodes: [volume.id], breakpoint: phrase.id, tick: 2,
        shot: lineId === 'near' ? 'breakpoint' : undefined },
      { ...waiting(0), key: 'resume', nodes: [phrase.id], start: echo.instanceId },
    );
    return { waiting, line };
  }
  const near = enter('near', .25, .5, first);
  const checkpoint = near.line(0), saved = near.line(.25);
  const afterWait = { nodes: [release.id, write.id], start: tail.instanceId };
  steps.push(
    { ...near.waiting(.25), tick: .25 }, { ...near.waiting(.25), key: 'pause', paused: true, tick: 2 },
    { ...near.waiting(.25), key: 'resume' }, { ...checkpoint, tick: .25, ...afterWait },
    { ...saved, tick: .25 }, { ...saved, key: 'save' }, { ...near.line(.75), tick: .5 },
  );
  const far = enter('far', .75, .25, second);
  const homeward = playing('homeward', .125, { volume: .75 });
  steps.push(
    { ...far.waiting(.25), tick: .25 }, { ...far.waiting(.5), tick: .25 }, { ...far.waiting(.5), key: 'save' },
    { ...far.line(0), key: 'advance', ...afterWait }, { ...far.line(.75), tick: .75 }, { ...checkpoint, key: 'back', start: tail.instanceId },
    { ...near.line(.125), tick: .125 }, { ...quiet, key: 'restart' },
    { ...saved, key: 'load', start: tail.instanceId, shot: 'restored' }, { ...near.line(.375), tick: .125 },
    { ...near.line(.5), tick: .125 }, { ...near.line(.75), tick: .25 },
    { ...homeward, key: 'seek', remaining: .25 }, { ...homeward, tick: .25, clips: clips(ending, 0), start: ending.instanceId },
    { ...homeward, tick: .75 },
  );
  const calls = [
    { invocationId: 1, inputs: { ...first, volume: .25, clip_volume: .25, clip_fadeIn: .25 }, written: .75 },
    { invocationId: 2, inputs: { ...second, volume: .75, clip_volume: .75, clip_fadeIn: .75 }, written: .125 },
  ];
  const breakpoints = [volume, phrase].map(node => ({ graphId: graph.id, nodeId: node.id }));
  return { graphId: graph.id, variableId, sources, steps, calls, breakpoints, entryId: passage.id, lineId: homeward.lineId };
}

function checkFixedRouting(project: Project, plan: ReturnType<typeof buildAudio>) {
  for (const [pinId, type, initial] of [['clip_assetId', 'asset', 'bell'], ['clip_bus', 'string', 'sound']] as const) {
    const sample = structuredClone(project);
    const graph = sample.blueprints.find(item => item.id === plan.graphId)!;
    const reader = graph.nodes.find(node => node.id === plan.sources[pinId].sourceNodeId)!;
    sample.variables.push({ id: pinId, name: '运行时选择', type, initial, persistent: false, ...(type === 'asset' ? { assetKind: 'audio' as const } : {}) });
    reader.type = 'getVariable';
    reader.properties = { variableId: pinId };
    const { diagnostics } = compileGodotStory(sample, {}, randomUUID());
    assert.ok(diagnostics.some(issue => issue.severity === 'error' && issue.nodeId === plan.entryId && issue.lineId === 'near'
      && /启动.*确定/.test(issue.message)), `没有在启动前拒绝动态输入 ${pinId}：${JSON.stringify(diagnostics)}`);
  }
}

export async function checkGodotStoryAudio({ root, resources, scratch, output }: { root: string; resources: string; scratch: string; output: string }) {
  const executable = await godotExecutable(resources, true);
  const session = await createGodotSession();
  try {
    const relative = path.relative(await fs.realpath(scratch), session.root);
    assert.ok(relative && !path.isAbsolute(relative) && !relative.startsWith('..'), '剧情音频验收会话必须位于本次隔离目录内');
    let plan!: ReturnType<typeof buildAudio>;
    const fixture = await saveAuthorUiFixture(session.root, 'Godot 剧情音频', async ({ project, fixtureDirectory }) => {
      project.name = '檐下回声';
      await fs.mkdir(path.join(fixtureDirectory, 'assets'));
      const home = 'assets/ai_story_home.png';
      await fs.copyFile(path.join(resources, 'templates', 'aihong', home), path.join(fixtureDirectory, home));
      project.assets.push({ id: 'home', name: '小院', kind: 'image', category: 'scene', path: home });
      const tones = [['bell', '风铃', 4, 660], ['reply', '回应', 8, 494], ['harmony', '和声', 8, 330], ['theme', '长街', 8, 220]] as const;
      for (const [id, name, seconds, frequency] of tones) {
        const file = `assets/${id}.wav`;
        await writeTestTone(path.join(fixtureDirectory, file), seconds, frequency);
        project.assets.push({ id, name, kind: 'audio', category: id === 'theme' || id === 'harmony' ? 'bgm' : 'sound', path: file });
      }
      plan = buildAudio(project);
    });
    assert.deepEqual(validateProject(fixture.project).filter(issue => issue.severity === 'error'), []);
    const options = { blueprintDebug: true, blueprintBreakpoints: plan.breakpoints };
    const sessionId = randomUUID();
    const story = compileGodotStory(fixture.project, options, sessionId);
    const seek = compileGodotStory(fixture.project, { ...options, entryId: plan.entryId, lineId: plan.lineId }, sessionId);
    assert.deepEqual(story.diagnostics, []);
    assert.deepEqual(seek.diagnostics, []);
    assert.deepEqual([...seek.media.keys()], [...story.media.keys()]);
    checkFixedRouting(fixture.project, plan);
    assert.deepEqual(await session.prepare(resources, fixture.project, fixture.fixtureDirectory, story, new AbortController().signal), []);
    await fs.writeFile(path.join(session.root, 'story-audio-plan.json'), JSON.stringify({ ...plan, seekBook: seek.book }), { flag: 'wx' });
    const script = path.join(root, 'tests', 'godot', 'story_audio_acceptance.gd');
    const args = ['--path', session.player, '--max-fps', '60', '--script', script, '--', session.book];
    const env = { ...process.env, APPDATA: fixture.profile, LOCALAPPDATA: fixture.profile, USERPROFILE: fixture.profile, HOME: fixture.profile,
      TEMP: scratch, TMP: scratch, TMPDIR: scratch };
    const reportName = 'story-audio-report.json';
    const shots = plan.steps.flatMap(step => step.shot ? [`story-audio-${step.shot}.png`] : []);
    const { stdout, stderr } = await promisify(execFile)(executable, args, { cwd: session.root, env, windowsHide: true, timeout: 40000, maxBuffer: 4000000 })
      .finally(async () => {
        for (const file of await fs.readdir(session.root)) {
          if (file === reportName || shots.includes(file)) await fs.copyFile(path.join(session.root, file), path.join(output, file));
        }
      });
    const log = (stdout + '\n' + stderr).split(/\r?\n/).filter(line => !line.startsWith('VNS_GODOT:')).join('\n');
    assert.doesNotMatch(log, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)/i);
    assert.match(log, /VNS_STORY_AUDIO_ACCEPTED/);
    const report = JSON.parse(await fs.readFile(path.join(session.root, reportName), 'utf8'));
    assert.deepEqual(report.errors, []);
    assert.equal(report.samples.length, plan.steps.length);
    assert.deepEqual(report.calls, plan.calls);
    for (const shot of shots) {
      const { width, height } = pngMetadata(await fs.readFile(path.join(session.root, shot)));
      assert.ok(width > 0 && height > 0, `${shot} 没有窗口画面`);
    }
    console.log(`Godot 剧情音频 ${report.samples.length} 个采样点通过：空轨渐变、默认仅停首轨、片段等待、同图传参与变量、断点、暂停、暂存读档、回退、快进和本句起播。`);
  } finally { await session.dispose(); }
}
