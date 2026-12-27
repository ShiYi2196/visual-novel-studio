import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { exportSettingsSchema } from '../../src/core/export-settings';
import { createProject, type Project, type StoryLine } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { insertUiObject } from '../../src/core/ui-objects';
import { createOptionalUiPanel } from '../../src/core/ui-optional-panels';
import { saveProject } from '../../src/desktop/project-store';
import { executableIcons } from './windows-icon';

const paper = '#14253e', start = '#127968';
export const scenes = {
  dusk: { id: 'letter_departure', sky: '#d27550', sea: '#633c52', ink: '#ffdf96', text: '暮色落在码头，我把最后一封信交给了船长。' },
  night: { id: 'letter_beacon', sky: '#253975', sea: '#102446', ink: '#8bf9df', text: '午夜，海角的灯塔亮了三次。是你的回信。' },
  dawn: { id: 'letter_return', sky: '#59abac', sea: '#236078', ink: '#ffb3d2', text: '天亮时，归航的白帆已经越过了海湾。' },
};
export type ReleaseScene = 'title' | 'ending' | keyof typeof scenes;

export async function addWebTestFont(project: Project, projectDir: string) {
  const font = process.env.VNS_WEB_TEST_FONT || path.join(process.env.SystemRoot!, 'Fonts', 'simhei.ttf');
  const extension = path.extname(font).toLowerCase();
  assert.ok(/^[a-z]:/i.test(font) && path.isAbsolute(font) && ['.ttf', '.otf'].includes(extension), 'VNS_WEB_TEST_FONT 必须为本机中文字体的绝对路径。');
  const file = 'assets/web-test' + extension;
  await fs.copyFile(font, path.join(projectDir, file));
  project.assets.push({ id: 'web_font', name: '网页验收用字体', kind: 'font', path: file });
  return 'web_font';
}

export const releaseIconAppearance = {
  iconScale: .5, iconX: .125, iconY: -.125, iconBackgroundMode: 'solid' as const, iconBackground: paper,
};

export async function inspectReleaseIcon(directory: string, fileName: string, format: 'exe' | 'pck') {
  const program = await fs.readFile(path.join(directory, fileName + '.exe'));
  const images = executableIcons(program);
  assert.deepEqual(images.map(image => image.id), [1, 2, 3, 4, 5, 6]);
  const sizes = [16, 32, 48, 64, 128, 256];
  for (const [index, image] of images.entries()) {
    const decoded = PNG.sync.read(image.data);
    const size = sizes[index];
    assert.deepEqual([decoded.width, decoded.height], [size, size]);
    const pixel = (column: number, row: number) => {
      const offset = (Math.floor(row * size) * size + Math.floor(column * size)) * 4;
      assert.equal(decoded.data[offset + 3], 255);
      return '#' + decoded.data.toString('hex', offset, offset + 3);
    };
    assert.equal(pixel(.25, .25), paper, '水平偏移后左侧应显示图标底色');
    assert.equal(pixel(.5, .25), scenes.dusk.sky, '图标上半部应为黄昏天空');
    assert.equal(pixel(.5, .4375), scenes.dusk.sea, '图标下半部应为海面');
    assert.equal(pixel(.5, .5625), paper, '垂直偏移后下方应显示图标底色');
  }
  let pack: Buffer;
  if (format === 'exe') {
    const pe = program.readUInt32LE(0x3c);
    const last = pe + 24 + program.readUInt16LE(pe + 20) + (program.readUInt16LE(pe + 6) - 1) * 40;
    assert.equal(program.toString('ascii', last, last + 3), 'pck');
    const start = program.readUInt32LE(last + 20);
    assert.equal(start + program.readUInt32LE(last + 16), program.length);
    assert.equal(program.subarray(-4).toString('ascii'), 'GDPC');
    assert.equal(start, program.length - 12 - Number(program.readBigUInt64LE(program.length - 12)));
    pack = program.subarray(start, -12);
  } else {
    pack = await fs.readFile(path.join(directory, fileName + '.pck'));
  }
  assert.equal(pack.toString('ascii', 0, 4), 'GDPC');
  assert.ok(pack.includes('config/icon="res://game-icon.png"'), '游戏窗口未配置发布图标');
  assert.ok(pack.includes(images[5].data), '资源包中的窗口图标与 EXE 图标不一致');
  return { sizes, format, packBytes: pack.length };
}

function seascape(scene: typeof scenes[keyof typeof scenes]) {
  const image = new PNG({ width: 640, height: 360 });
  const sky = Buffer.from(scene.sky.slice(1), 'hex'), sea = Buffer.from(scene.sea.slice(1), 'hex');
  const light = Buffer.from(scene.ink.slice(1), 'hex'), island = Buffer.from('17263c', 'hex');
  const sun = scene === scenes.night ? 92 : 135;
  for (let row = 0; row < image.height; row++) {
    for (let column = 0; column < image.width; column++) {
      const offset = (row * image.width + column) * 4;
      const ridge = 168 - 29 * Math.sin(column / 55) - 12 * Math.sin(column / 19);
      const reflection = row % 9 < 2 && Math.abs(column - 476) < 42 - row / 10;
      const color = row >= 187 ? (reflection ? light : sea) : row > ridge ? island
        : Math.hypot(column - 476, row - sun) <= 36 ? light : sky;
      color.copy(image.data, offset);
      image.data[offset + 3] = 255;
    }
  }
  return PNG.sync.write(image);
}

export async function createReleaseProject(projectDir: string, outputDir: string, includePanels = false) {
  const project = createProject('潮汐来信', { confirmationLayout: includePanels });
  project.exportSettings = exportSettingsSchema.parse({ fileName: 'TideLetter', directory: outputDir,
    platform: 'windows', windows: { engine: 'godot' } });
  project.ui.background = paper;
  project.ui.dialogueOpacity = 1;
  project.ui.fontSize = 36;
  project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' }, gameOver: { layout: 'custom' } };
  project.ui.components = project.ui.components.filter(component => component.page === 'messageBox');
  insertUiObject(project, 'ui:main', 'text', { text: project.name, x: .2, y: .25, width: .6, height: .2,
    style: { align: 'center', textColor: '#ffffff', fontSize: 64 } });
  insertUiObject(project, 'ui:main', 'button', { text: '开始游戏', action: 'start', x: .36, y: .58, width: .28, height: .12,
    style: { align: 'center', textColor: '#ffffff', fontSize: 32, background: start } });
  if (includePanels) {
    project.characters.push({ id: 'captain', name: '船长', color: '#a4f9d5', expressions: [] });
    createOptionalUiPanel(project, 'voiceSettings');
    createOptionalUiPanel(project, 'staff');
    createOptionalUiPanel(project, 'pause');
    createOptionalUiPanel(project, 'chapterSelect');
    project.ui.menuShortcutPage = 'pause';
    project.chapters[0].name = '第一章　潮汐来信';
    for (const part of project.ui.components) {
      if (part.page === 'pause' && part.kind === 'text') part.style = { ...part.style, textColor: '#ffdc85' };
      if (part.page === 'chapterSelect' && part.kind === 'text') part.style = { ...part.style, textColor: '#83f9dc' };
    }
    const roll = project.ui.components.find(component => component.kind === 'staffRoll')!;
    roll.text = '潮汐来信\n\n剧本　林舟\n美术　星野\n配音　叶青';
    roll.style = { ...roll.style, fontSize: 42, textColor: '#ffe2a5' };
    for (const [action, text, shortcut, left] of [['chapterSelect', '章节选择', 'J', .165], ['voiceSettings', '角色音量', 'V', .395], ['staff', '制作人员', 'C', .625]] as const) {
      insertUiObject(project, 'ui:main', 'button', { action, text, shortcut, buttonBehaviors: { shortcut: true }, x: left, y: .76, width: .21, height: .08,
        style: { align: 'center', textColor: '#ffffff', fontSize: 24, background: '#354a66' } });
    }
  }
  insertUiObject(project, 'ui:gameOver', 'text', { text: '归航 · 完', x: .22, y: .24, width: .56, height: .2,
    style: { align: 'center', textColor: '#ffe2a5', fontSize: 64 } });
  insertUiObject(project, 'ui:gameOver', 'button', { text: '重新开始', action: 'start', x: .36, y: .53, width: .28, height: .12,
    style: { align: 'center', textColor: '#ffffff', fontSize: 32, background: '#934265' } });
  insertUiObject(project, 'ui:gameOver', 'button', { text: '返回标题', action: 'return', x: .36, y: .69, width: .28, height: .12,
    style: { align: 'center', textColor: '#ffffff', fontSize: 32, background: start } });
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage);
  await fs.mkdir(path.join(projectDir, 'assets'), { recursive: true });
  const lines: StoryLine[] = [];
  for (const [assetId, scene] of Object.entries(scenes)) {
    const file = `assets/${assetId}.png`;
    await fs.writeFile(path.join(projectDir, file), seascape(scene), { flag: 'wx' });
    project.assets.push({ id: assetId, name: assetId, kind: 'image', width: 640, height: 360, path: file });
    lines.push({ id: scene.id, text: scene.text, textPresentation: { speed: 'instant', color: scene.ink },
      actions: [{ kind: 'background', transition: 'none', assetId }] });
  }
  passage.lines = lines;
  requireProjectFormat(project, pageAndBindingFormat(project));
  const saved = await saveProject(path.join(projectDir, 'project.vns.json'), project);
  assert.equal(saved.compatibilityNotice, undefined);
  return saved.project;
}

type Region = [number, number, number, number];
const body: Region = [.06, .71, .72, .94];

export function coverage(frame: PNG, region: Region, color: string, tolerance = 18) {
  const [red, green, blue] = Buffer.from(color.slice(1), 'hex');
  const [left, top, right, bottom] = region.map((edge, index) => Math.round(edge * (index % 2 ? frame.height : frame.width)));
  let matched = 0;
  for (let row = top; row < bottom; row++) {
    for (let column = left; column < right; column++) {
      const offset = (row * frame.width + column) * 4;
      if (Math.abs(frame.data[offset] - red) <= tolerance && Math.abs(frame.data[offset + 1] - green) <= tolerance
        && Math.abs(frame.data[offset + 2] - blue) <= tolerance) matched++;
    }
  }
  return matched / ((right - left) * (bottom - top));
}

export function observeReleaseFrame(frame: PNG, expected: ReleaseScene, seaRegion: Region = [.12, .55, .6, .61]) {
  if (expected === 'ending') {
    const heading = coverage(frame, [.22, .24, .78, .44], '#ffe2a5', 40);
    const restart = coverage(frame, [.37, .54, .63, .64], '#934265');
    const home = coverage(frame, [.37, .70, .63, .80], start);
    return { heading, restart, home, matches: heading > .005 && restart > .7 && home > .7 };
  }
  if (expected === 'title') {
    const backdrop = coverage(frame, [.08, .1, .92, .22], paper);
    const heading = coverage(frame, [.25, .24, .75, .46], '#ffffff', 40);
    const button = coverage(frame, [.37, .59, .63, .69], start);
    const caption = coverage(frame, [.4, .58, .6, .7], '#ffffff', 40);
    return { backdrop, heading, button, caption, matches: backdrop > .95 && heading > .009 && button > .7 && caption > .008 };
  }
  const scene = scenes[expected];
  const sky = coverage(frame, [.1, .17, .58, .32], scene.sky);
  const sea = coverage(frame, seaRegion, scene.sea);
  const ink = coverage(frame, body, scene.ink, 36);
  return { sky, sea, ink, matches: sky > .95 && sea > .95 && ink > .006 };
}

export function compareDialogue(before: PNG, after: PNG) {
  assert.deepEqual([after.width, after.height], [before.width, before.height], '重开后游戏客户区尺寸改变');
  const [left, top, right, bottom] = body;
  let ink = 0, changed = 0;
  for (let row = Math.round(top * before.height); row < bottom * before.height; row++) {
    for (let column = Math.round(left * before.width); column < right * before.width; column++) {
      const offset = (row * before.width + column) * 4;
      const first = before.data[offset + 1], second = after.data[offset + 1];
      if (Math.max(first, second) < 105) continue;
      ink++;
      if (Math.abs(first - second) > 32) changed++;
    }
  }
  assert.ok(ink > 0 && changed / ink < .04, `读回前后对白字形不一致：${changed}/${ink}`);
  return { ink, changed };
}
