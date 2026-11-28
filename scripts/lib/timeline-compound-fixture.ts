import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { createAudioClip } from '../../src/core/audio-clip';
import { createProject, type StageAction, type VisualObject } from '../../src/core/model';
import { arrangePerformanceTimeline, insertTimelineAction, performanceTimeline } from '../../src/core/performance-timeline';
import { addProjectGraphs } from '../../src/core/project-resources';
import { createTimelinePreset } from '../../src/core/timeline-component';
import { createVisualObject } from '../../src/core/visual-object';

function visual(content: VisualObject['content'], name: string, duration: number, layer = 10) {
  return Object.assign(createVisualObject(content), { name, duration, layer });
}

function solid(name: string, color: string, x: number, layer: number) {
  const object = Object.assign(visual('solid', name, 4, layer), { color, width: .15, height: .24 });
  object.keyframes[0].x = x;
  return object;
}

const source = { dawn: 'coast_dawn', night: 'coast_night', crossing: 'coast_crossing', music: 'coast_music' };
const filenames = { dawn: 'dawn.png', night: 'lighthouse.png', crossing: 'crossing.webm', music: 'tide.wav' };
const frameWidth = 240, frameHeight = 144, frameRate = 8, movieSeconds = 6;

function coastFrame(night: boolean, progress: number) {
  const image = new PNG({ width: frameWidth, height: frameHeight });
  const ink = night ? 0x18324a : 0x49394a, sail = night ? 0xfcd5a2 : 0xfff3d5, horizon = 82;
  const pixel = (column: number, row: number, rgb: number) => {
    const offset = (row * frameWidth + column) * 4;
    image.data[offset] = rgb >> 16; image.data[offset + 1] = rgb >> 8 & 255; image.data[offset + 2] = rgb & 255; image.data[offset + 3] = 255;
  };
  const gradient = (upper: number, lower: number, ratio: number) => [16, 8, 0].reduce((result, shift) => result | Math.round(((upper >> shift) & 255) * (1 - ratio) + ((lower >> shift) & 255) * ratio) << shift, 0);
  const polygon = (points: [number, number][], color: number) => {
    for (let row = Math.max(0, Math.floor(Math.min(...points.map(point => point[1])))); row < Math.min(frameHeight, Math.max(...points.map(point => point[1]))); row++) {
      const crossings = points.flatMap(([column, top], index) => {
        const [nextColumn, bottom] = points[(index + 1) % points.length];
        return top <= row && row < bottom || bottom <= row && row < top ? [column + (row - top) * (nextColumn - column) / (bottom - top)] : [];
      }).sort((left, right) => left - right);
      for (let edge = 0; edge + 1 < crossings.length; edge += 2) for (let column = Math.max(0, Math.ceil(crossings[edge])); column < Math.min(frameWidth, crossings[edge + 1]); column++) pixel(column, row, color);
    }
  };
  const sunX = night ? 164 : 62, sunY = night ? 33 : 51, radius = night ? 16 : 25;
  for (let row = 0; row < frameHeight; row++) {
    const sky = row < horizon, ratio = sky ? row / horizon : (row - horizon) / (frameHeight - horizon);
    const base = sky ? gradient(night ? 0x24446d : 0xe47268, night ? 0x78b7bd : 0xffd99c, ratio) : gradient(night ? 0x5fafa9 : 0x60aaa8, night ? 0x254d68 : 0x2f6875, ratio);
    for (let column = 0; column < frameWidth; column++) pixel(column, row, (column - sunX) ** 2 + (row - sunY) ** 2 < radius ** 2 ? sail : base);
  }
  polygon([[0, 87], [0, 52], [26, 64], [44, 60], [70, 75], [100, 71], [127, 85]], night ? 0x548394 : 0xbe797a);
  polygon([[126, 84], [164, 74], [183, 78], [219, 52], [240, 46], [240, 91], [202, 93]], night ? 0x365f78 : 0x93747c);
  for (let stripe = 0; stripe < 34; stripe++) {
    const row = 85 + stripe * 19 % 55, start = (stripe * 79 + Math.round(progress * (9 + stripe % 9))) % 251 - 8, width = 5 + stripe % 19;
    for (let column = Math.max(0, start); column < Math.min(frameWidth, start + width); column++) pixel(column, row, night ? 0x8bbab0 : 0xc2c7a2);
  }
  const tower = night ? 45 : 197;
  polygon([[tower - 28, 93], [tower - 9, 82], [tower + 6, 82], [tower + 22, 87], [tower + 33, 95]], ink);
  polygon([[tower - 7, 84], [tower - 4, 41], [tower + 4, 41], [tower + 7, 84]], sail);
  polygon([[tower - 5, 55], [tower + 5, 54], [tower + 6, 63], [tower - 6, 65]], 0xc85d53);
  polygon([[tower - 7, 41], [tower - 7, 38], [tower + 7, 38], [tower + 7, 41]], ink);
  polygon([[tower - 4, 38], [tower - 4, 32], [tower + 4, 32], [tower + 4, 38]], 0xffc978);
  polygon([[tower - 7, 32], [tower, 25], [tower + 7, 32]], ink);
  const boat = (night ? 108 : 78) + Math.round(progress * 30);
  polygon([[boat, 102], [boat, 48], [boat - 26, 100]], sail);
  polygon([[boat + 3, 99], [boat + 3, 58], [boat + 24, 98]], 0xd07358);
  polygon([[boat - 33, 103], [boat + 30, 102], [boat + 18, 112], [boat - 18, 113]], ink);
  return PNG.sync.write(image);
}

export async function writeCompoundMedia(directory: string) {
  const assets = path.join(directory, 'assets'); await fs.mkdir(assets, { recursive: true });
  await Promise.all([fs.writeFile(path.join(assets, filenames.dawn), coastFrame(false, 0)), fs.writeFile(path.join(assets, filenames.night), coastFrame(true, .8))]);
  const frames = Array.from({ length: movieSeconds * frameRate }, (_, index) => coastFrame(index >= frameRate * 3, index / (movieSeconds * frameRate - 1)));
  execFileSync(process.env.VNS_FFMPEG ?? 'ffmpeg', ['-nostdin', '-v', 'error', '-f', 'image2pipe', '-framerate', String(frameRate), '-vcodec', 'png', '-i', 'pipe:0', '-c:v', 'libvpx', '-pix_fmt', 'yuv420p', '-g', '8', '-deadline', 'realtime', '-an', path.join(assets, filenames.crossing)], { input: Buffer.concat(frames), windowsHide: true, timeout: 30000 });
  const sampleRate = 8000, samples = sampleRate * 12, wave = Buffer.alloc(44 + samples * 2);
  wave.write('RIFF'); wave.writeUInt32LE(wave.length - 8, 4); wave.write('WAVEfmt ', 8); wave.writeUInt32LE(16, 16); wave.writeUInt16LE(1, 20); wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(sampleRate, 24); wave.writeUInt32LE(sampleRate * 2, 28); wave.writeUInt16LE(2, 32); wave.writeUInt16LE(16, 34); wave.write('data', 36); wave.writeUInt32LE(samples * 2, 40);
  const notes = [196, 247, 294, 392, 330, 220, 294, 247];
  for (let index = 0; index < samples; index++) {
    const seconds = index / sampleRate, beat = seconds * 2, note = notes[Math.floor(beat) % notes.length], phase = 2 * Math.PI * note * seconds;
    const envelope = Math.exp(-4 * (beat % 1)) * (.4 + .6 * Math.sin(seconds * .75) ** 2);
    wave.writeInt16LE(Math.round((Math.sin(phase) + .22 * Math.sin(phase * 2)) * envelope * 11000), 44 + index * 2);
  }
  await fs.writeFile(path.join(assets, filenames.music), wave);
}

export function createTimelineCompoundFixture() {
  const project = createProject('复合片段剪辑台验收');
  const overview = createTimelinePreset(project, '海岸来信 · 章节片头');
  addProjectGraphs(project, overview);
  const grandchild = solid('纸船反光', '#fae8a5', .2, 1);
  const nested = Object.assign(visual('group', '纸船近景', 4, 3), { children: [grandchild] });
  const foreground = solid('船身', '#e9aa80', .45, 2);
  const middle = solid('海面', '#55adbd', .7, 1);
  const plate = Object.assign(visual('group', '航行镜头', 5), { chapterPresentation: true, children: [nested, foreground, middle] });
  const glint = solid('海面反光', '#90d8ca', .66, 1), light = solid('灯亮', '#f5de8b', .25, 2);
  const outro = Object.assign(visual('group', '灯塔镜头', 4), { children: [light, glint] });
  const title = Object.assign(visual('text', '海岸来信', 3), { text: '海岸来信' });
  const subtitle = Object.assign(visual('text', '序章 · 港口', 2.75), { text: '序章 · 港口' });
  const particles = visual('particles', '浪花', 2.5);
  const splash = visual('particles', '船尾水沫', 2);
  const plateNode = insertTimelineAction(project, overview, plate, 0, 'track_shots');
  const outroNode = insertTimelineAction(project, overview, outro, 5.25, 'track_shots');
  insertTimelineAction(project, overview, title, 0, 'track_titles');
  insertTimelineAction(project, overview, subtitle, 4, 'track_titles');
  insertTimelineAction(project, overview, particles, .5, 'track_effects');
  insertTimelineAction(project, overview, splash, 5.5, 'track_effects');
  arrangePerformanceTimeline(project, overview, performanceTimeline(project, overview).clips, [
    { id: 'track_shots', name: '镜头' }, { id: 'track_titles', name: '题字' }, { id: 'track_effects', name: '效果' },
  ]);

  function pair(mixed: boolean) {
    const graph = createTimelinePreset(project, mixed ? '打组 · 画面与震动' : '打组 · 两个画面');
    addProjectGraphs(project, graph);
    const first = solid('潮汐', '#76c7b6', .22, 1);
    const second: StageAction = mixed ? { kind: 'shake', direction: 'horizontal', duration: 1, wait: false } : solid('船影', '#dca986', .7, 1);
    const firstId = insertTimelineAction(project, graph, first, .5, 'track_front');
    const secondId = insertTimelineAction(project, graph, second, .75, 'track_back');
    const other = mixed ? undefined : insertTimelineAction(project, graph, visual('text', '片尾署名', 1.5), 6, 'track_credit');
    const tracks = [{ id: 'track_front', name: '前景' }, { id: 'track_back', name: '后景' }, { id: 'track_reserved', name: '预留轨' }];
    if (other) tracks.push({ id: 'track_credit', name: '署名' });
    arrangePerformanceTimeline(project, graph, performanceTimeline(project, graph).clips, tracks);
    return { graph, firstId, secondId, other, tracks, childIds: [first.instanceId, ...(second.kind === 'visual' ? [second.instanceId] : [])] };
  }

  const cut = createTimelinePreset(project, '沿岸手记 · 渡海'); addProjectGraphs(project, cut);
  project.assets.push({ id: source.dawn, kind: 'image', name: '朝霞中的船', path: 'assets/' + filenames.dawn, width: frameWidth, height: frameHeight },
    { id: source.night, kind: 'image', name: '入夜的灯塔', path: 'assets/' + filenames.night, width: frameWidth, height: frameHeight },
    { id: source.crossing, kind: 'video', name: '横渡海峡', path: 'assets/' + filenames.crossing, width: frameWidth, height: frameHeight },
    { id: source.music, kind: 'audio', category: 'bgm', name: '潮汐序曲', path: 'assets/' + filenames.music });
  const titles = (text: string, at: number, duration: number) => insertTimelineAction(project, cut, Object.assign(visual('text', text, duration), { text }), at, 'titles');
  const firstTitle = titles('沿岸手记', .4, 3.3); titles('渡过海峡', 4.15, 3.1); titles('下一站，灯塔', 8.5, 3.2);
  const group = Object.assign(visual('group', '灯光与海雾', 5.4), { children: [solid('灯光', '#f3d38c', .8, 2), solid('薄雾', '#bfe2d6', .3, 1)] });
  const groupId = insertTimelineAction(project, cut, group, 4.2, 'atmosphere');
  const imageId = insertTimelineAction(project, cut, Object.assign(visual('image', '启航 · 晨光', 3), { assetId: source.dawn }), 0, 'camera');
  const movieId = insertTimelineAction(project, cut, Object.assign(visual('video', '横渡海峡', 6), { assetId: source.crossing, sourceDuration: movieSeconds, muted: true }), 3, 'camera');
  const nightId = insertTimelineAction(project, cut, Object.assign(visual('image', '靠岸 · 入夜', 3), { assetId: source.night }), 9, 'camera');
  const musicId = insertTimelineAction(project, cut, createAudioClip(source.music, '潮汐序曲', 12, 'music'), 0, 'score');
  arrangePerformanceTimeline(project, cut, performanceTimeline(project, cut).clips, [{ id: 'titles', name: '字幕' }, { id: 'atmosphere', name: '叠加效果' }, { id: 'camera', name: '主画面' }, { id: 'score', name: '配乐' }]);
  return { project, overview, plate, plateNode, outro, outroNode, foreground, middle, nested, grandchild, glint, light, visualPair: pair(false), mixedPair: pair(true), media: { cut, firstTitle, group, groupId, imageId, movieId, nightId, musicId } };
}
