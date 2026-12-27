import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { PNG } from 'pngjs';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintNodeValuePins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createBlueprintInputReader } from '../../src/core/blueprint-input-reader';
import { newStartupPage } from '../../src/core/game-flow';
import { addGameFlowStep } from '../../src/core/game-flow-graph';
import { addLineTrack, createLinePerformance, putLineCue } from '../../src/core/line-performance';
import { createMediaVisual } from '../../src/core/media-command';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { createUiEventGraph } from '../../src/core/ui-logic';
import { insertUiObject } from '../../src/core/ui-objects';
import type { GodotVideoInfo } from '../../src/desktop/godot-video';
import { importAsset, saveProject } from '../../src/desktop/project-store';
import { createReleaseProject, observeReleaseFrame, scenes } from './godot-release-fixture';

const ffmpeg = process.env.VNS_FFMPEG?.trim() || 'ffmpeg';
const colors = { red: '#ff0000', green: '#00ff00', blue: '#0000ff' };
const source = { width: 320, height: 180, fps: 12, duration: 3 };
const mebibyte = 1024 * 1024;

export async function createVideoReleaseProject(projectDir: string, outputDir: string) {
  const project = await createReleaseProject(projectDir, outputDir);
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage, '缺少主线剧情段落');
  const line = passage.lines.find(item => item.id === scenes.night.id);
  assert.ok(line, '缺少播放视频的夜景对白');
  const movie = path.join(projectDir, '灯塔信号.mp4');
  const { width, height, fps, duration } = source;
  const segments = Object.entries(colors).map(([name, color]) =>
    `color=c=0x${color.slice(1)}:s=${width}x${height}:r=${fps}:d=1[${name}]`);
  const picture = [...segments, `[red][green][blue]concat=n=3:v=1:a=0,fps=${fps}`].join(';');
  execFileSync(ffmpeg, ['-nostdin', '-v', 'error', '-n', '-f', 'lavfi', '-i', picture,
    '-f', 'lavfi', '-i', `sine=frequency=660:sample_rate=48000:duration=${duration}`,
    '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'mpeg4', '-q:v', '2', '-pix_fmt', 'yuv420p', '-c:a', 'aac', movie],
  { cwd: projectDir, windowsHide: true, timeout: 30000 });
  const asset = await importAsset(projectDir, movie, { category: 'video' });
  assert.equal(asset.kind, 'video');
  project.assets.push(asset);
  addGameFlowStep(project, 'beforeTitle', { id: 'read', ...newStartupPage(project, 'ui:save') });
  addGameFlowStep(project, 'beforeNewGame', { id: 'settings', ...newStartupPage(project, 'ui:preferences') });
  addGameFlowStep(project, 'beforeNewGame', { id: 'opening_movie', kind: 'video', assetId: asset.id, allowSkip: true });
  project.variables.push(
    { id: 'keeper_ready', name: '守望者已就位', type: 'boolean', initial: true, persistent: false },
    { id: 'light_on', name: '灯塔已点亮', type: 'boolean', initial: false, persistent: false },
    { id: 'log_read', name: '已查阅日志', type: 'boolean', initial: false, persistent: false },
  );
  const beacon = createBlueprintGraph('function', '传递灯塔信号');
  const signal = blueprintPin('signal', '收到信号', 'input', 'boolean', false);
  beacon.exposedInputs.push(signal);
  beacon.exposedOutputs.push(blueprintPin('lit', '灯光', 'output', 'boolean', false));
  const reader = createBlueprintInputReader(signal);
  const light = blueprintNodeDefaults('setOutput', 1);
  light.properties = { outputId: 'lit', value: false };
  beacon.nodes.push(reader, light);
  synchronizeBlueprintNodeValuePins(project, beacon, light);
  assert.equal(connectBlueprintPins(beacon, beacon.nodes[0].id, 'exec', light.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(beacon, reader.id, 'value', light.id, 'value'), undefined);
  project.blueprints.push(beacon);
  addGameFlowStep(project, 'beforeNewGame', { id: 'beacon', kind: 'blueprint', graphId: beacon.id, inputBindings: { signal: 'keeper_ready' }, outputs: { lit: 'light_on' } });
  project.ui.customPages.push({ id: 'voyage', name: '出航提示', modal: true, background: '#164653', components: [] });
  insertUiObject(project, 'voyage', 'text', { text: '航海日志已查阅', x: .15, y: .3, width: .7, height: .1,
    visibleWhen: { kind: 'compare', variableId: 'log_read', operator: 'eq', value: true },
    style: { align: 'center', textColor: '#99ffcc', fontSize: 34 } });
  insertUiObject(project, 'voyage', 'text', { text: '灯塔已点亮，准备出发。', x: .15, y: .4, width: .7, height: .2,
    visibleWhen: { kind: 'compare', variableId: 'light_on', operator: 'eq', value: true },
    style: { align: 'center', textColor: '#ffdf96', fontSize: 48 } });
  insertUiObject(project, 'voyage', 'text', { text: '按空格查看航海日志', x: .15, y: .62, width: .7, height: .1,
    style: { align: 'center', textColor: '#f2f6ff', fontSize: 30 } });
  const log = 'lighthouse_log';
  project.nodes.push({ ...passage, id: log, name: '航海日志', next: 'return_to_voyage', lines: [{
    id: 'yesterday', text: '昨日清晨，灯塔守望者在岸边拾到一封信。', textPresentation: { speed: 'instant', color: scenes.dawn.ink },
    actions: [{ kind: 'background', transition: 'none', assetId: 'dawn' },
      { kind: 'blueprint', blueprintId: beacon.id, inputBindings: { signal: 'light_on' }, outputs: { lit: 'log_read' } }],
  }] }, { id: 'return_to_voyage', kind: 'return', name: '返回出航提示', sceneId: passage.sceneId, x: 760, y: 440 });
  const graph = createUiEventGraph(project, 'voyage', '查阅航海日志');
  const key = blueprintNodeDefaults('eventKey');
  key.properties = { pageId: 'voyage', key: 'K_SPACE' };
  const story = blueprintNodeDefaults('playStory');
  story.properties = { mode: 'call', targetKind: 'passage', nodeId: log };
  graph.nodes.push(key, story);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, key.id, 'exec', story.id, 'exec_in'), undefined);
  addGameFlowStep(project, 'beforeNewGame', { id: 'welcome', kind: 'page', pageId: 'voyage', completion: 'confirm', opening: { closeOnEscape: false } });
  const timeline = createLinePerformance();
  const track = addLineTrack(timeline, 'image', { name: '灯塔信号' });
  const clip = createMediaVisual('video', asset.id, { instanceId: 'beacon_signal', lifetime: 'line', loop: true,
    volume: .5, x: .79, y: .2, width: .32, height: .32 });
  putLineCue(timeline, track.id, .25, { ...clip, muted: false, sourceDuration: duration });
  line.actions.push(timeline);
  requireProjectFormat(project, pageAndBindingFormat(project));
  const saved = await saveProject(path.join(projectDir, 'project.vns.json'), project);
  assert.equal(saved.compatibilityNotice, undefined);
  return { project: saved.project, videoId: asset.id };
}

function readPackResources(pack: Buffer) {
  assert.equal(pack.toString('ascii', 0, 4), 'GDPC');
  assert.deepEqual([4, 8, 12, 16].map(offset => pack.readUInt32LE(offset)), [4, 4, 8, 0], '成品必须使用 Godot 4.8 和 PCK v4');
  assert.equal(pack.readUInt32LE(20), 2, '需要使用相对文件偏移的普通资源包');
  const fileBase = Number(pack.readBigUInt64LE(24));
  const directory = Number(pack.readBigUInt64LE(32));
  assert.ok(fileBase > 0 && fileBase < directory && directory < pack.length);
  const count = pack.readUInt32LE(directory);
  const resources = new Map<string, Buffer>();
  let cursor = directory + 4;
  for (let index = 0; index < count; index++) {
    const length = pack.readUInt32LE(cursor);
    cursor += 4;
    const name = 'res://' + pack.toString('utf8', cursor, cursor + length).replace(/\0+$/, '');
    cursor += length;
    const start = fileBase + Number(pack.readBigUInt64LE(cursor));
    const end = start + Number(pack.readBigUInt64LE(cursor + 8));
    cursor += 8 + 8 + 16;
    assert.equal(pack.readUInt32LE(cursor), 0, `PCK 资源标志异常 ${name}`);
    cursor += 4;
    assert.ok(!resources.has(name) && end <= directory, `PCK 资源重复或越界 ${name}`);
    resources.set(name, pack.subarray(start, end));
  }
  return resources;
}

function inspectSound(track: Buffer, cwd: string) {
  assert.equal(track.toString('ascii', 0, 4), 'OggS');
  assert.ok(track.includes('\x01vorbis'), 'Ogg 中缺少 Vorbis 标识头');
  const sampleRate = 8000;
  const samples = execFileSync(ffmpeg, ['-nostdin', '-v', 'error', '-xerror', '-f', 'ogg', '-i', 'pipe:0',
    '-map', '0:a:0', '-ac', '1', '-ar', String(sampleRate), '-f', 's16le', 'pipe:1'],
  { cwd, input: track, windowsHide: true, timeout: 30000 });
  const seconds = samples.length / 2 / sampleRate;
  assert.ok(Math.abs(seconds - source.duration) < .15, `音轨时长异常，实际 ${seconds} 秒`);
  let energy = 0;
  for (let offset = 0; offset < samples.length; offset += 2) energy += samples.readInt16LE(offset) ** 2;
  const rms = Math.sqrt(energy / (samples.length / 2)) / 32768;
  assert.ok(rms > .01, '从发布包解码出的音轨无有效声音');
  return { seconds, rms };
}

export async function inspectPackedVideo(packFile: string, videoId: string, cwd: string) {
  const resources = readPackResources(await fs.readFile(packFile));
  assert.equal(resources.get('res://.godot/global_script_class_cache.cfg')?.toString('utf8').trim(), 'list=[]');
  const story = resources.get('res://story.json');
  assert.ok(story, '发布包缺少 story.json');
  const book = JSON.parse(story.toString('utf8'));
  assert.equal(book.release, true);
  assert.deepEqual(book.startup.beforeTitle, [{ kind: 'menu', id: 'read', menu: 'load' }]);
  const [settings, intro, beacon, welcome] = book.startup.beforeNewGame;
  assert.equal(book.startup.beforeNewGame.length, 4);
  assert.deepEqual(settings, { kind: 'menu', id: 'settings', menu: 'preferences' });
  assert.deepEqual(intro, { id: 'opening_movie', kind: 'video', assetId: videoId, allowSkip: true });
  assert.equal(book.variables.light_on, false);
  assert.equal(book.variables.keeper_ready, true);
  assert.equal(book.variables.log_read, false);
  assert.equal(beacon.kind, 'blueprint');
  assert.deepEqual(beacon.inputBindings, { signal: 'keeper_ready' });
  assert.deepEqual(beacon.outputs, { lit: 'light_on' });
  assert.equal(book.programs[beacon.blueprintId].outputDefaults.lit, false);
  assert.equal(welcome.page.pageId, 'voyage');
  assert.equal(welcome.completion, 'confirm');
  assert.deepEqual(welcome.page.playbacks, [{ target: 'lighthouse_log', mode: 'call', unified: true }]);
  assert.equal(book.nodes.lighthouse_log.next, 'return_to_voyage');
  const logCall = book.nodes.lighthouse_log.lines[0].actions[1];
  assert.equal(logCall.blueprintId, beacon.blueprintId);
  assert.deepEqual(logCall.inputBindings, { signal: 'light_on' });
  assert.deepEqual(logCall.outputs, { lit: 'log_read' });
  assert.equal(book.nodes.return_to_voyage.kind, 'return');
  const entry = book.assets[videoId];
  assert.equal(entry?.kind, 'video');
  assert.match(entry.path, /^res:\/\/media\/media-\d+\.vnv$/);
  const movies = [...resources.keys()].filter(name => /\.(?:vnv|mp4|ogg)$/i.test(name));
  assert.deepEqual(movies, [entry.path], '有声视频应仅发布一个 .vnv 文件');
  const bytes = resources.get(entry.path);
  assert.ok(bytes && bytes.length > 0 && bytes.length <= 1024 * mebibyte);
  const { width, height, duration, fps, frames, audio }: GodotVideoInfo = entry.video;
  assert.deepEqual([width, height], [source.width, source.height]);
  assert.ok(Number.isFinite(fps) && fps > 0 && fps <= 30);
  assert.ok(Number.isFinite(duration) && duration > 0 && duration <= 600 && Math.abs(duration - source.duration) <= .125);
  assert.ok(Array.isArray(frames) && frames.length % 2 === 0);
  const frameCount = frames.length / 2;
  assert.ok(frameCount >= 3 && frameCount <= 18000 && Math.abs(frameCount - duration * fps) <= 1);
  let previousEnd = 0;
  for (let index = 0; index < frames.length; index += 2) {
    const offset = frames[index], size = frames[index + 1];
    assert.ok(Number.isSafeInteger(offset) && offset >= previousEnd && Number.isSafeInteger(size)
      && size >= 4 && size <= 12 * mebibyte && offset + size <= bytes.length, `第 ${index / 2 + 1} 帧范围异常`);
    assert.equal(bytes.readUInt16BE(offset), 0xffd8, `第 ${index / 2 + 1} 帧缺少 JPEG 起始标记`);
    previousEnd = offset + size;
    assert.equal(bytes.readUInt16BE(previousEnd - 2), 0xffd9, `第 ${index / 2 + 1} 帧缺少 JPEG 结束标记`);
  }
  assert.ok(audio && Number.isSafeInteger(audio.offset) && audio.offset >= previousEnd && Number.isSafeInteger(audio.size)
    && audio.size > 0 && audio.size <= 32 * mebibyte && audio.offset + audio.size <= bytes.length, '音轨缺失或字节范围异常');
  const sound = inspectSound(bytes.subarray(audio.offset, audio.offset + audio.size), cwd);
  return { videoId, path: entry.path, size: bytes.length, width, height, duration, fps, frameCount, audio: { ...audio, ...sound } };
}

export function videoFrame(phase: keyof typeof colors | 'dawn') {
  const scene = phase === 'dawn' ? 'dawn' : 'night';
  const expected = phase === 'dawn' ? scenes.dawn.sky : colors[phase];
  const [red, green, blue] = Buffer.from(expected.slice(1), 'hex');
  return (frame: PNG) => {
    const background = observeReleaseFrame(frame, scene);
    const left = Math.round(frame.width * .66), right = Math.round(frame.width * .92);
    const top = Math.round(frame.height * .07), bottom = Math.round(frame.height * .25);
    let matched = 0;
    for (let row = top; row < bottom; row++) {
      for (let column = left; column < right; column++) {
        const offset = (row * frame.width + column) * 4;
        if (Math.abs(frame.data[offset] - red) <= 32 && Math.abs(frame.data[offset + 1] - green) <= 32
          && Math.abs(frame.data[offset + 2] - blue) <= 32) matched++;
      }
    }
    const coverage = matched / ((right - left) * (bottom - top));
    return { scene, background, phase, expected, coverage, matches: background.matches && coverage > .95 };
  };
}
