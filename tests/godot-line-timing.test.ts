import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { createAudioClip } from '../src/core/audio-clip';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import { createMediaVisual } from '../src/core/media-command';
import { createProject, projectSchema, type StageAction } from '../src/core/model';
import { latestProjectFormat } from '../src/core/project-format';
import { validateProject } from '../src/core/validate';
import { createVisualObject } from '../src/core/visual-object';
import { createGodotSession, godotQuickSave } from '../src/desktop/godot-session';
import type { GodotVideoInfo } from '../src/desktop/godot-video';
import { GodotVideoCache } from '../src/desktop/godot-video-cache';
import { resolveGodotLineTiming } from '../src/runtime/godot-line-timing';
import { compileGodotStory } from '../src/runtime/godot-story';

type Book = ReturnType<typeof compileGodotStory>['book'];

function fixture(...actions: StageAction[]) {
  const project = createProject('夜航');
  project.schemaVersion = latestProjectFormat;
  project.assets.push(
    { id: 'signal', name: '信号灯', kind: 'video', path: 'assets/signal.mp4' },
    { id: 'ocean', name: '海面', kind: 'video', path: 'assets/ocean.webm' },
    { id: 'waves', name: '海浪', kind: 'audio', path: 'assets/waves.ogg' },
  );
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [{ id: 'first', text: '看见灯了。', actions }, { id: 'next', text: '快靠岸了。', actions: [] }];
  const compile = () => {
    ensureAssetAssignments(project);
    const parsed = projectSchema.parse(project);
    assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
    const snapshot = structuredClone(parsed);
    const story = compileGodotStory(parsed, {}, 'timing');
    assert.deepEqual(story.diagnostics, []);
    assert.deepEqual(parsed, snapshot);
    return { story, source: parsed };
  };
  const lines = (book: Book) => book.nodes[passage.id]!.lines!;
  const timeline = (book: Book, index = 0) => {
    const action = lines(book)[0].actions[index];
    assert.ok(action.kind === 'linePerformance');
    return action;
  };
  return { project, compile, lines, timeline };
}

function videoSheet(id: string, sourceDuration?: number) {
  const sheet = createLinePerformance(id);
  sheet.waitForEnd = true;
  const track = addLineTrack(sheet, 'image');
  putLineCue(sheet, track.id, 0, { ...createMediaVisual('video', 'signal', { duration: 4 }), mediaOffset: .5, sourceDuration });
  return sheet;
}

test('整表等待按本次视频时长扣除入点并受设定时长限制，缓存偏短、偏长或缺失均可重算', () => {
  const { compile, lines, timeline } = fixture(videoSheet('short', .25), videoSheet('long', 20), videoSheet('unknown'));
  const { story, source } = compile();
  const original = structuredClone(story.book), snapshot = structuredClone(source);
  const prepare = (duration: number) => resolveGodotLineTiming(story.book, new Map([['signal', { video: { duration } }]]));
  const first = prepare(2), second = prepare(10), exhausted = prepare(.5);
  for (const index of [0, 1, 2]) {
    const sheet = timeline(first, index);
    assert.equal(sheet.hold, 1.5);
    assert.equal(timeline(second, index).hold, 4);
    assert.equal(timeline(exhausted, index).hold, 0);
    assert.equal('timingPlan' in sheet, false);
    assert.deepEqual(sheet.cues, timeline(original, index).cues);
  }
  assert.equal(lines(first)[1], lines(story.book)[1]);
  assert.equal(resolveGodotLineTiming(first, new Map()), first);
  assert.deepEqual(story.book, original);
  assert.deepEqual(source, snapshot);
});

test('效果内部连续等待只移动同一触发点的后续动作，重排后同刻仍按展开顺序触发', () => {
  const sheet = createLinePerformance('arrival');
  const command = addLineTrack(sheet, 'command');
  putLineCue(sheet, addLineTrack(sheet, 'dialogue').id, 3.5, { kind: 'lineText' });
  putLineCue(sheet, command.id, .25, { kind: 'effect', effectId: 'landing' });
  putLineCue(sheet, command.id, 2.5, { kind: 'showInterface' });
  const { project, compile, timeline } = fixture(sheet);
  project.effects.push({ id: 'landing', name: '靠岸', commands: [], actions: [
    { kind: 'pause', seconds: .25 },
    { ...createMediaVisual('video', 'signal', { duration: 8, wait: true }), mediaOffset: .5, sourceDuration: 10 },
    { kind: 'pause', seconds: .25 },
    { ...createMediaVisual('video', 'ocean', { duration: 4, wait: true }), mediaOffset: .25, sourceDuration: .5 },
    { kind: 'musicVolume', track: 1, volume: .5, fade: .75 },
    { kind: 'hideInterface' },
  ] });
  const assets = new Map([['signal', { video: { duration: 2 } }], ['ocean', { video: { duration: 1.5 } }]]);
  for (const waitForEnd of [false, true]) {
    sheet.waitForEnd = waitForEnd;
    const { story } = compile();
    const resolved = timeline(resolveGodotLineTiming(story.book, assets));
    assert.equal(resolved.hold, waitForEnd ? 4.25 : 0);
    assert.deepEqual(resolved.cues.map(cue => [cue.at, cue.action.kind]), [
      [.25, 'pause'], [.5, 'visual'], [2, 'pause'], [2.25, 'visual'], [2.5, 'showInterface'],
      [3.5, 'musicVolume'], [3.5, 'hideInterface'], [3.5, 'lineText'],
    ]);
  }
});

test('视频实长重算保留同组章节等待，不误等独立轨道', () => {
  const sheet = createLinePerformance('intro');
  putLineCue(sheet, addLineTrack(sheet, 'command').id, .25, { kind: 'effect', effectId: 'titles' });
  putLineCue(sheet, addLineTrack(sheet, 'voice').id, 6, { kind: 'lineVoice' });
  const { project, compile, timeline } = fixture(sheet);
  project.effects.push({ id: 'titles', name: '章节', commands: [], actions: [
    { ...createMediaVisual('video', 'signal', { duration: 4, wait: true }), mediaOffset: .5 },
    { kind: 'chapter', title: '序章', subtitle: '', duration: 1, wait: true },
    { kind: 'showInterface' },
  ] });
  const { story } = compile();
  assert.equal(timeline(story.book).hold, 5.25);
  const result = timeline(resolveGodotLineTiming(story.book, new Map([['signal', { video: { duration: 2 } }]])));
  assert.equal(result.hold, 2.75);
  assert.deepEqual(result.cues.map(cue => [cue.at, cue.action.kind]), [[.25, 'visual'], [1.75, 'chapter'], [2.75, 'showInterface'], [6, 'lineVoice']]);
});

test('混合轨道取实际最晚结束时刻，循环、常驻、组合子视频和纯指令表保留原有时序', () => {
  const mixed = videoSheet('mixed', 12);
  putLineCue(mixed, addLineTrack(mixed, 'sound').id, .75, { ...createAudioClip('waves', '海浪', 5), offset: 2 });
  const visuals = createLinePerformance('visuals');
  visuals.waitForEnd = true;
  const track = addLineTrack(visuals, 'image');
  putLineCue(visuals, track.id, .25, createMediaVisual('video', 'signal', { duration: 5, loop: true }));
  putLineCue(visuals, track.id, .5, createMediaVisual('video', 'signal', { lifetime: 'persistent', instanceId: 'resident' }));
  putLineCue(visuals, track.id, 1, { ...createVisualObject('group'), duration: 3, children: [createMediaVisual('video', 'signal', { duration: 8 })] });
  const fixed = createLinePerformance('fixed');
  fixed.waitForEnd = true;
  putLineCue(fixed, addLineTrack(fixed, 'command').id, 1, { kind: 'pause', seconds: 2 });
  const { compile, timeline } = fixture(mixed, visuals, fixed);
  const { story } = compile();
  const prepared = resolveGodotLineTiming(story.book, new Map([['signal', { video: { duration: 1 } }]]));
  assert.deepEqual([0, 1, 2].map(index => timeline(prepared, index).hold), [3.75, 5.25, 3]);
  for (const index of [1, 2]) {
    assert.equal('timingPlan' in timeline(story.book, index), false);
    assert.equal(timeline(prepared, index), timeline(story.book, index));
  }
});

test('重启沿用相同视频，同名等长换源后重新计算画面、整表等待与快存签名，导出单独转换', async context => {
  const { compile, timeline } = fixture(videoSheet('signal_sheet', 10));
  const { story, source } = compile();
  const workspace = await createGodotSession();
  context.after(() => workspace.dispose());
  const directory = path.join(workspace.root, 'author');
  await fs.mkdir(path.join(directory, 'assets'), { recursive: true });
  const file = path.join(directory, 'assets', 'signal.mp4');
  const movie = (filter: string) => execFileSync(process.env.VNS_FFMPEG?.trim() || 'ffmpeg', [
    '-nostdin', '-v', 'error', '-f', 'lavfi', '-i', filter, '-c:v', 'mpeg4', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1',
  ], { cwd: directory, windowsHide: true, timeout: 30_000 });
  const red = movie('color=c=red:s=96x64:r=8:d=1'), blue = movie('color=c=blue:s=96x64:r=8:d=2');
  const size = Math.max(red.length, blue.length);
  const replace = async (bytes: Buffer) => fs.writeFile(file, Buffer.concat([bytes, Buffer.alloc(size - bytes.length)]));
  const cache = new GodotVideoCache();
  const prepare = async (release = false) => {
    const session = await createGodotSession(path.join(workspace.root, 'profile'), release ? source.id : undefined);
    try {
      const messages: string[] = [];
      assert.deepEqual(await session.prepare(path.resolve('resources'), source, directory, story, context.signal, message => messages.push(message), { videos: cache }), []);
      const book = JSON.parse(await fs.readFile(session.book, 'utf8'));
      const bytes = await fs.readFile(book.assets.signal.path);
      return { hit: messages.some(message => message.startsWith('已复用视频')), hold: timeline(book).hold,
        signature: book.quickSave.signature, image: createHash('sha256').update(bytes).digest('hex') };
    } finally { await session.dispose(); }
  };
  await replace(red);
  const first = await prepare();
  assert.equal(first.hit, false);
  assert.deepEqual(await prepare(), { ...first, hit: true });
  assert.equal((await prepare(true)).hit, false);
  await replace(blue);
  const changed = await prepare();
  assert.equal(changed.hit, false);
  assert.notEqual(changed.image, first.image);
  assert.notEqual(changed.signature, first.signature);
  assert.equal(changed.hold - first.hold, 1);
  await fs.unlink(file);
  const missing = await createGodotSession(path.join(workspace.root, 'profile'));
  context.after(() => missing.dispose());
  const issues = await missing.prepare(path.resolve('resources'), source, directory, story, context.signal, undefined, { videos: cache });
  assert.equal(issues.length, 1);
  assert.equal(issues[0].assetId, 'signal');
  assert.equal(issues[0].lineId, 'first');
  assert.equal(issues[0].code, 'preview.godot.media');
  assert.match(issues[0].message, /找不到素材文件/);
  assert.ok(!issues[0].message.includes(directory));
  await assert.rejects(fs.stat(missing.book), { code: 'ENOENT' });
});

test('试玩和发布使用已重算且移除时序计划的内容签名，复用同一编译结果不会写回工程', async context => {
  const { compile, timeline } = fixture(videoSheet('signal_sheet', 10));
  const { story, source } = compile();
  const original = structuredClone(story.book), snapshot = structuredClone(source);
  const release = await createGodotSession(undefined, source.id);
  context.after(() => release.dispose());
  const directory = path.join(release.root, 'author');
  const profile = path.join(release.root, 'profile');
  const preview = await createGodotSession(profile);
  context.after(() => preview.dispose());
  await fs.mkdir(path.join(directory, 'assets'), { recursive: true });
  const file = path.join(directory, 'assets', 'signal.mp4');
  execFileSync(process.env.VNS_FFMPEG?.trim() || 'ffmpeg', [
    '-nostdin', '-v', 'error', '-n', '-f', 'lavfi', '-i', 'color=c=red:s=96x64:r=8:d=1',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1', '-c:v', 'mpeg4', '-c:a', 'aac', file,
  ], { cwd: directory, windowsHide: true, timeout: 30_000 });
  const digest = createHash('sha256').update(await fs.readFile(file)).digest('hex');
  for (const session of [preview, release]) {
    assert.deepEqual(await session.prepare(path.resolve('resources'), source, directory, story, context.signal), []);
    const data = await fs.readFile(session.book, 'utf8');
    assert.doesNotMatch(data, /"timingPlan"/);
    const player: Book & { assets: { signal: { video: GodotVideoInfo } }; quickSave: { signature: string } } = JSON.parse(data);
    const video = player.assets.signal.video;
    assert.ok(video.audio);
    assert.equal(timeline(player).hold, video.duration - .5);
    const prepared = resolveGodotLineTiming(story.book, new Map([['signal', { video }]]));
    const mediaDigest = createHash('sha256').update(JSON.stringify(['signal', 'video', 'mp4', digest]))
      .update(JSON.stringify(['video-1', video.width, video.height, video.fps, video.duration, video.frames.length, true])).digest('hex');
    const expected = session === preview ? godotQuickSave(profile, directory, source.id, prepared, mediaDigest).signature
      : createHash('sha256').update(JSON.stringify([source.id, prepared, mediaDigest])).digest('hex');
    assert.equal(player.quickSave.signature, expected);
    assert.deepEqual(story.book, original);
    assert.deepEqual(source, snapshot);
  }
});
