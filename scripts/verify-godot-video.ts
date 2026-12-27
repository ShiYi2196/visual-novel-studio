import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PNG } from 'pngjs';
import { blueprintFromPerformance, exposePerformanceInputs, performanceInputs } from '../src/core/blueprint-authoring';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import { createMediaVisual } from '../src/core/media-command';
import type { Project } from '../src/core/model';
import { insertTimelineAction } from '../src/core/performance-timeline';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { addProjectGraphs } from '../src/core/project-resources';
import { createStoryModule, insertStoryModule } from '../src/core/story-modules';
import { createTimelinePreset } from '../src/core/timeline-component';
import { validateProject } from '../src/core/validate';
import { createVisualObject, videoPlaybackState } from '../src/core/visual-object';
import { createGodotSession, godotExecutable, type GodotSession } from '../src/desktop/godot-session';
import { GodotVideoCache } from '../src/desktop/godot-video-cache';
import { compileGodotStory } from '../src/runtime/godot-story';
import { authorPlaybackProject } from './lib/author-playback-project';
import { saveAuthorUiFixture, type AuthorUiFixture } from './lib/author-ui-desktop-fixture';

const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
const resources = path.join(root, 'resources');
const executable = await godotExecutable(resources, true);
const artifacts = path.join(root, 'artifacts');
await fs.mkdir(artifacts, { recursive: true });
assert.equal(await fs.realpath(artifacts), artifacts);
const output = await fs.mkdtemp(path.join(artifacts, 'godot-video-'));
const scratch = path.join(output, 'scratch');
console.log(output);

const execute = promisify(execFile);
const width = 1280, height = 720;
const centers = [.125, .375, .625, .875];
const panel = { y: .4, width: .2, height: .2 };
const assetId = 'signal_video';
const loopTiming = { duration: 5, loop: true, mediaOffset: 1.25 };
const tailOffset = 2.375;
const sheetAt = .375;
const markerAt = .5, markerDuration = 1.5;
const manualDelay = 2.5;
const textPresentation = { speed: 'instant' } as const;
const screenings = [
  { line: 'video_longest', mediaOffset: 1.25, duration: 5, initial: 'green', last: ['yellow', 'black', 'black', 'black'] },
  { line: 'marker_longest', mediaOffset: tailOffset, duration: 5, initial: 'blue', last: ['black', 'black', 'black', 'white'] },
  { line: 'video_trimmed', mediaOffset: .25, duration: 2.25, initial: 'red', last: ['blue', 'black', 'black', 'black'] },
] as const;

function isolatedEnvironment(profile: string) {
  return { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile,
    ...(process.platform === 'win32' ? { HOMEDRIVE: profile.slice(0, 2), HOMEPATH: profile.slice(2) } : {}),
    XDG_CONFIG_HOME: profile, XDG_DATA_HOME: profile, XDG_CACHE_HOME: profile };
}

function timedVideo(instanceId: string, mediaOffset: number, sourceDuration: number) {
  return { ...createMediaVisual('video', assetId, { ...panel, x: centers[0], instanceId, duration: 5 }),
    mediaOffset, sourceDuration, muted: true };
}

function waitingSheet(id: string, sourceDuration: number) {
  const sheet = createLinePerformance(id);
  sheet.waitForEnd = true;
  const track = addLineTrack(sheet, 'image');
  putLineCue(sheet, track.id, sheetAt, timedVideo('sheet_video', tailOffset, sourceDuration));
  return sheet;
}

function appendScreenings(project: Project, sceneId: string, afterId: string) {
  const timeline = createTimelinePreset(project, '信号灯与白色标记');
  const manual = blueprintFromPerformance(project, [timedVideo('manual_video', tailOffset, 8),
    { kind: 'pause', seconds: manualDelay }], '信号灯熄灭后再等片刻');
  addProjectGraphs(project, timeline, manual);
  const videoNode = insertTimelineAction(project, timeline, timedVideo('shared_video', screenings[0].mediaOffset, 3.75), 0);
  const marker = createVisualObject('solid');
  marker.instanceId = 'marker';
  marker.width = panel.width;
  marker.height = panel.height;
  marker.keyframes[0].x = centers[3];
  marker.keyframes[0].y = panel.y;
  marker.duration = markerDuration;
  insertTimelineAction(project, timeline, marker, markerAt);
  const fields = performanceInputs(timeline).filter(field => field.nodeId === videoNode);
  exposePerformanceInputs(timeline, ['object_mediaOffset', 'object_duration'].map(pinId => fields.find(field => field.pinId === pinId)!));
  const [offsetInput, durationInput] = timeline.exposedInputs;
  let previous = afterId;
  for (const { line, mediaOffset, duration } of screenings) {
    const performance = createStoryModule('standalone', sceneId);
    assert.ok(performance.kind === 'passage');
    performance.lines[0].id = line;
    performance.lines[0].actions = [{ kind: 'blueprint', blueprintId: timeline.id,
      inputs: { [offsetInput.id]: mediaOffset, [durationInput.id]: duration } }];
    previous = insertStoryModule(project, performance, sceneId, previous);
  }
  const closing = createStoryModule('dialogue', sceneId);
  assert.ok(closing.kind === 'passage');
  closing.lines = [{ id: 'manual', text: '停了一会儿，信号灯依旧没亮。', textPresentation,
    actions: [{ kind: 'blueprint', blueprintId: manual.id }] }];
  insertStoryModule(project, closing, sceneId, previous);
}

async function createFixture() {
  return saveAuthorUiFixture(scratch, 'Godot 时间轴视频', async ({ project, fixtureDirectory, profile }) => {
    const source = 'assets/signal.webm';
    await fs.mkdir(path.join(fixtureDirectory, 'assets'));
    const colors = ['color=c=red:s=160x90:r=16:d=4', ...['lime', 'blue', 'yellow'].map((color, index) =>
      `drawbox=c=${color}:t=fill:enable='gte(t,${index + 1})'`)].join(',');
    await execute(process.env.VNS_FFMPEG?.trim() || 'ffmpeg', ['-nostdin', '-v', 'error', '-n', '-f', 'lavfi', '-i', colors,
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=4',
      '-c:v', 'libvpx', '-pix_fmt', 'yuv420p', '-c:a', 'libvorbis', source], {
      cwd: fixtureDirectory, env: isolatedEnvironment(profile), windowsHide: true, timeout: 30000,
    });
    project.assets.push({ id: assetId, kind: 'video', category: 'video', name: '四盏信号灯', path: source });

    const looped = { ...createMediaVisual('video', assetId, { ...panel, x: centers[0], instanceId: 'looped',
      duration: loopTiming.duration, loop: loopTiming.loop, volume: .6 }), mediaOffset: loopTiming.mediaOffset, fadeIn: 1, fadeOut: 1.5 };
    const resident = { ...createMediaVisual('video', assetId, { ...panel, x: centers[1], instanceId: 'resident',
      lifetime: 'persistent', volume: .3 }), mediaOffset: 2.25 };
    const timeline = createLinePerformance('signal_sheet');
    const track = addLineTrack(timeline, 'image');
    putLineCue(timeline, track.id, .625, { ...createMediaVisual('video', assetId, { ...panel, x: centers[2],
      instanceId: 'muted', duration: 2.25 }), mediaOffset: .875, muted: true });
    const group = createVisualObject('group');
    group.instanceId = 'group';
    group.width = panel.width;
    group.height = panel.height;
    group.keyframes[0].x = centers[3];
    group.keyframes[0].y = panel.y;
    group.duration = 4.75;
    group.children = [{ ...createMediaVisual('video', assetId, { instanceId: 'child', duration: 2.75 }),
      startAt: .75, muted: true }];
    const blocking = { ...createMediaVisual('video', assetId, { ...panel, x: centers[0], instanceId: 'blocking',
      duration: 1.25, wait: true, volume: .4 }), mediaOffset: 1.25 };
    const tail = { ...blocking, instanceId: 'tail', duration: 5, mediaOffset: tailOffset };
    const passage = project.nodes.find(node => node.kind === 'passage')!;
    passage.lines = [
      { id: 'before', text: '信号灯还没亮。', textPresentation, actions: [] },
      { id: 'signal', text: '四盏灯依次亮了起来。', textPresentation, actions: [looped, resident, timeline, group] },
      { id: 'repeat', text: '第二盏灯重新亮起。', textPresentation, actions: [resident] },
      { id: 'wait', text: '信号灯都熄灭了。', textPresentation, actions: [resident, blocking, tail] },
      { id: 'cache_over', text: '灯光比预想的更早熄灭。', textPresentation, actions: [waitingSheet('over_sheet', 8)] },
      { id: 'cache_under', text: '最后一束黄光终于消失了。', textPresentation, actions: [waitingSheet('under_sheet', 2.75)] },
    ];
    appendScreenings(project, passage.sceneId, passage.id);
    requireProjectFormat(project, pageAndBindingFormat(project));
  });
}

const palette = {
  black: [0, 0, 0], white: [255, 255, 255], red: [255, 0, 0], green: [0, 255, 0], blue: [0, 0, 255], yellow: [255, 255, 0],
  halfGreen: [0, 128, 0], halfBlue: [0, 0, 128],
};
type Color = keyof typeof palette;
type Mode = 'save' | 'load';
type Step = {
  shot: string; line: string; keys?: string[]; seconds?: number; paused?: boolean; remaining?: number; dialogue?: boolean;
  colors: readonly [Color, Color, Color, Color]; gains?: Record<string, number>; positions?: Record<string, number>;
};
const dark = ['black', 'black', 'black', 'black'] as const;
const seek = { colors: ['black', 'blue', 'black', 'black'], gains: { resident: .3 }, positions: { resident: 2.25 } } as const;
const anchor = { line: 'signal', colors: ['blue', 'yellow', 'green', 'red'], gains: { looped: .6, resident: .3 } } as const;
const playingAnchor = { ...anchor, positions: { looped: 2.375, resident: 3.375 } };
const continued = { line: 'signal', seconds: 1, colors: ['yellow', 'black', 'blue', 'green'], gains: { looped: .6 } } as const;

function timingSteps(duration: number): Step[] {
  const steps: Step[] = [];
  const available = duration - tailOffset;
  const finalSlice = .125;
  const blue = ['blue', 'black', 'black', 'black'] as const;
  for (const line of ['cache_over', 'cache_under']) {
    steps.push(
      { shot: line + '-queued', line, keys: ['advance'], remaining: sheetAt + available, colors: dark },
      { shot: line + '-start', line, seconds: sheetAt, remaining: available, colors: blue },
      { shot: line + '-last', line, seconds: available - finalSlice, remaining: finalSlice, colors: ['yellow', 'black', 'black', 'black'] },
      { shot: line + '-done', line, seconds: finalSlice, colors: dark },
    );
  }
  for (const [index, screening] of screenings.entries()) {
    const { line, mediaOffset, initial, last } = screening;
    const videoEnd = Math.min(screening.duration, duration - mediaOffset);
    const end = Math.max(videoEnd, markerAt + markerDuration);
    const start = index === 0 ? { keys: ['advance'] } : { seconds: finalSlice };
    steps.push(
      { shot: line + '-start', line, ...start, dialogue: false, colors: [initial, 'black', 'black', 'black'] },
      { shot: line + '-parallel', line, seconds: markerAt, remaining: end - markerAt, colors: [initial, 'black', 'black', 'white'] },
      { shot: line + '-last', line, seconds: end - markerAt - finalSlice, remaining: finalSlice, colors: last },
    );
  }
  steps.push(
    { shot: 'manual-start', line: 'manual', seconds: finalSlice, remaining: manualDelay, colors: blue },
    { shot: 'manual-hold', line: 'manual', seconds: available, remaining: manualDelay - available, colors: dark },
    { shot: 'manual-last', line: 'manual', seconds: manualDelay - available - finalSlice, remaining: finalSlice, colors: dark },
    { shot: 'manual-done', line: 'manual', seconds: finalSlice, colors: dark },
    { shot: 'back-wait', line: 'wait', keys: ['back', 'back', 'back'], colors: dark },
  );
  return steps;
}

const playbackSteps = (duration: number): Record<Mode, Step[]> => ({
  save: [
    { shot: 'before', line: 'before', colors: dark },
    { shot: 'seek', line: 'signal', keys: ['advance'], ...seek },
    { shot: 'fade-in', line: 'signal', seconds: .5, colors: ['halfGreen', 'blue', 'black', 'black'], gains: { looped: .3, resident: .3 } },
    { shot: 'anchor', seconds: .625, ...playingAnchor },
    { shot: 'paused', keys: ['pause', 'advance'], paused: true, seconds: 6, ...anchor },
    { shot: 'saved', keys: ['resume', 'save'], ...anchor },
    { shot: 'forward', ...continued },
  ],
  load: [
    { shot: 'loaded', keys: ['load'], ...playingAnchor },
    { shot: 'continued', ...continued },
    { shot: 'loop', line: 'signal', seconds: 1, colors: ['green', 'black', 'black', 'blue'], gains: { looped: .6 },
      positions: { looped: videoPlaybackState(loopTiming, 3.125, duration).position } },
    { shot: 'fade-out', line: 'signal', seconds: 1.125, colors: ['halfBlue', 'black', 'black', 'black'], gains: { looped: .3 } },
    { shot: 'expired', line: 'signal', seconds: .75, colors: dark },
    { shot: 'repeat', line: 'repeat', keys: ['advance'], ...seek },
    { shot: 'playing', line: 'repeat', seconds: 1, colors: ['black', 'yellow', 'black', 'black'], gains: { resident: .3 } },
    { shot: 'waiting', line: 'wait', keys: ['advance'], remaining: 1.25, colors: ['green', 'blue', 'black', 'black'],
      gains: { blocking: .4, resident: .3 }, positions: { blocking: 1.25, resident: 2.25 } },
    { shot: 'almost', line: 'wait', seconds: 1, remaining: .25, colors: ['blue', 'yellow', 'black', 'black'], gains: { blocking: .4, resident: .3 } },
    { shot: 'tail', line: 'wait', seconds: .25, remaining: duration - tailOffset, colors: ['blue', 'yellow', 'black', 'black'],
      gains: { tail: .4, resident: .3 }, positions: { tail: tailOffset } },
    { shot: 'last', line: 'wait', seconds: 1, remaining: duration - tailOffset - 1, colors: ['yellow', 'black', 'black', 'black'], gains: { tail: .4 } },
    { shot: 'finished', line: 'wait', seconds: duration - tailOffset - 1, colors: dark },
    ...timingSteps(duration),
    { shot: 'back-repeat', line: 'repeat', keys: ['back'], ...seek },
    { shot: 'back', keys: ['back'], ...playingAnchor },
    { shot: 'replayed', ...continued },
    { shot: 'empty', line: 'before', keys: ['back'], colors: dark },
  ],
});

async function inspectSession(session: GodotSession, profile: string) {
  const { assets, quickSave } = JSON.parse(await fs.readFile(session.book, 'utf8'));
  const asset = assets[assetId];
  assert.equal(asset?.kind, 'video');
  const file = await fs.realpath(asset.path);
  assert.equal(path.dirname(file), session.root);
  assert.match(path.basename(file), /^media-\d+\.vnv$/);
  assert.deepEqual((await fs.readdir(session.root)).filter(name => name.startsWith('media-')), [path.basename(file)],
    '多个视频实例应只生成一个媒体文件');
  assert.ok((await fs.stat(file)).size <= 1024 ** 3, '视频派生文件超过 1 GiB');
  const data = await fs.readFile(file);
  const { width: sourceWidth, height: sourceHeight, duration, fps, frames, audio } = asset.video;
  assert.deepEqual([sourceWidth, sourceHeight], [160, 90]);
  assert.ok(Number.isFinite(duration) && Math.abs(duration - 4) <= .125 && Number.isFinite(fps) && fps > 0 && fps <= 30,
    '视频时长或帧率异常');
  assert.ok(Array.isArray(frames) && frames.length > 0 && frames.length % 2 === 0 && frames.length <= 2 * 18000
    && Math.abs(frames.length / 2 - duration * fps) <= 1, '视频帧索引数量错误');
  let end = 0;
  for (let index = 0; index < frames.length; index += 2) {
    const offset: number = frames[index], size: number = frames[index + 1];
    const label = '第 ' + (index / 2 + 1) + ' 帧';
    assert.ok(Number.isSafeInteger(offset) && offset >= end && Number.isSafeInteger(size) && size >= 4
      && size <= 12 * 1024 ** 2 && offset + size <= data.length, label + ' 字节范围错误');
    end = offset + size;
    assert.equal(data.readUInt16BE(offset), 0xffd8, label + ' 缺少 JPEG 起始标记');
    assert.equal(data.readUInt16BE(end - 2), 0xffd9, label + ' 缺少 JPEG 结束标记');
  }
  assert.ok(audio && Number.isSafeInteger(audio.offset) && audio.offset >= end && Number.isSafeInteger(audio.size)
    && audio.size > 0 && audio.size <= 32 * 1024 ** 2 && audio.offset + audio.size <= data.length, '音轨字节范围错误');
  const track = data.subarray(audio.offset, audio.offset + audio.size);
  assert.equal(track.toString('ascii', 0, 4), 'OggS');
  assert.ok(track.includes('\x01vorbis'), '音轨缺少 Vorbis 标识');
  const saveFile = path.resolve(quickSave.file);
  assert.equal(path.dirname(saveFile), path.join(profile, 'godot-preview-saves'));
  assert.match(path.basename(saveFile), /^[0-9a-f]{64}\.vnsq$/);
  return { duration, saveFile, signature: quickSave.signature };
}

const shotFile = (shot: string) => 'video-' + shot + '.png';

async function run(mode: Mode, { project, fixtureDirectory, profile }: AuthorUiFixture, cache: GodotVideoCache) {
  const story = compileGodotStory(project, {}, randomUUID());
  assert.deepEqual(story.diagnostics, []);
  const session = await createGodotSession(profile);
  try {
    assert.equal(path.dirname(await fs.realpath(session.root)), scratch, '试玩会话应位于本轮临时目录');
    const progress: string[] = [];
    assert.deepEqual(await session.prepare(resources, project, fixtureDirectory, story, new AbortController().signal, message => progress.push(message), { videos: cache }), []);
    assert.equal(progress.filter(message => message.startsWith('已复用视频')).length, mode === 'load' ? 1 : 0);
    const metadata = await inspectSession(session, profile);
    const steps = playbackSteps(metadata.duration)[mode];
    const script = 'video_acceptance.gd';
    await fs.copyFile(path.join(root, 'tests/godot', script), path.join(session.player, script), constants.COPYFILE_EXCL);
    await fs.writeFile(path.join(session.root, 'video-plan.json'), JSON.stringify({ mode, steps }), { flag: 'wx' });
    const args = ['--path', session.player, '--max-fps', '60', '--log-file', path.join(session.root, 'godot.log'),
      '--script', 'res://' + script, '--', session.book];
    const { stdout, stderr } = await execute(executable, args, {
      cwd: session.root, env: isolatedEnvironment(profile), timeout: 30000, maxBuffer: 4000000, windowsHide: false,
    }).finally(async () => {
      const files = await fs.readdir(session.root);
      for (const { shot } of steps) {
        const name = shotFile(shot);
        if (files.includes(name)) await fs.copyFile(path.join(session.root, name), path.join(output, name), constants.COPYFILE_EXCL);
      }
    });
    const log = stdout + '\n' + stderr;
    assert.doesNotMatch(log, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)|VNS_GODOT:.*"kind":"error"/i);
    assert.ok(stdout.includes('VNS_VIDEO_ACCEPTED ' + mode), '时间轴视频验收未完成 ' + mode + '\n' + log);
    assert.ok((await fs.stat(metadata.saveFile)).size > 0, '隔离目录缺少快存文件');
    return { metadata, steps };
  } finally {
    await session.dispose();
  }
}

async function checkPictures(steps: Step[]) {
  const bands = new Map<string, Buffer>();
  const middle = Math.round(panel.y * height);
  for (const { shot, colors } of steps) {
    const picture = PNG.sync.read(await fs.readFile(path.join(output, shotFile(shot))));
    assert.deepEqual([picture.width, picture.height], [width, height], shot + ' 截图尺寸错误');
    for (const [index, color] of colors.entries()) {
      const center = Math.round(centers[index] * width);
      const expected = palette[color];
      for (const row of [middle - 40, middle, middle + 40]) {
        for (const column of [center - 80, center, center + 80]) {
          const offset = (row * width + column) * 4;
          const actual = picture.data.subarray(offset, offset + 3);
          assert.ok(expected.every((level, channel) => Math.abs(level - actual[channel]) <= 20),
            shot + ' 第 ' + (index + 1) + ' 区像素 (' + column + ', ' + row + ') 期望 ' + expected + '，实际 ' + actual.join(','));
        }
      }
    }
    bands.set(shot, Buffer.from(picture.data.subarray((middle - 72) * width * 4, (middle + 72) * width * 4)));
  }
  for (const [reference, comparisons] of Object.entries({ anchor: ['paused', 'saved', 'loaded', 'back'],
    forward: ['continued', 'replayed'], seek: ['repeat', 'back-repeat'], before: ['expired', 'finished', 'empty'] })) {
    for (const shot of comparisons) assert.ok(bands.get(reference)!.equals(bands.get(shot)!), shot + ' 与 ' + reference + ' 画面不一致');
  }
}

const temporaryPaths = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
await fs.mkdir(scratch);
try {
  Object.assign(process.env, { TEMP: scratch, TMP: scratch, TMPDIR: scratch });
  const fixture = await createFixture();
  fixture.project = authorPlaybackProject(fixture.project);
  assert.deepEqual(validateProject(fixture.project).filter(issue => issue.severity === 'error'), []);
  const cache = new GodotVideoCache();
  const saved = await run('save', fixture, cache);
  const loaded = await run('load', fixture, cache);
  cache.clear();
  assert.deepEqual(loaded.metadata, saved.metadata, '重新准备会话后视频时长、快存位置或签名发生变化');
  await checkPictures([...saved.steps, ...loaded.steps]);
  console.log('Godot 时间轴视频通过，覆盖入点、循环、淡入淡出、组合子层、多实例、静音、常驻重播、本句整表等待、独立演出多次调用、并行片段、手动延迟、暂停、回退与跨进程快存恢复。');
} finally {
  for (const [key, value] of Object.entries(temporaryPaths)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  assert.equal(await fs.realpath(scratch), scratch);
  await fs.rm(scratch, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
}
