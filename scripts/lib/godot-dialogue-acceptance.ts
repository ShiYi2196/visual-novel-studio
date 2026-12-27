import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { PNG } from 'pngjs';
import type { Project, StoryLine } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { validateProject } from '../../src/core/validate';
import { createGodotSession, godotExecutable } from '../../src/desktop/godot-session';
import { compileGodotStory } from '../../src/runtime/godot-story';
import { saveAuthorUiFixture } from './author-ui-desktop-fixture';
import { writeTestTone } from './test-tone';

const fonts = {
  yan: { name: '喜鹊燕书体简繁版', file: 'ai_ui_3510f58115c3cc3c.ttf' },
  song: { name: '思源宋体半粗', file: 'ai_ui_19cf6f5f583a75ec.otf' },
};
const probes = {
  ttf: { fontAssetId: 'yan', color: '#ff4054' },
  otf: { fontAssetId: 'song', color: '#34ffad' },
  bold: { fontAssetId: 'song', color: '#ffdf36', bold: true },
  italic: { fontAssetId: 'song', color: '#4790ff', italic: true },
  large: { fontAssetId: 'song', color: '#f265ff', sizeScale: 1.5 },
} as const;
const word = '江上月';
const pacedText = '江， 🌙上\n月照归舟夜未央。';
const mix = { masterVolume: .8, soundVolume: .5 };
const typing = { typeSoundId: 'brush', typeSoundEvery: 2, typeSoundVolume: .35 };

function buildStory(project: Project) {
  project.name = '江上月 · 对白验收';
  project.playerDefaults = { textSpeed: 0, skipAll: true, ...mix };
  Object.assign(project.ui, { fontSize: 36, textColor: '#ffffff', background: '#101622', dialogueOpacity: 1, dialogueHeight: .4 });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const examples: StoryLine[] = Object.entries(probes).map(([id, style]) => ({ id, text: word, actions: [],
    textPresentation: { ...style, align: id === 'otf' ? 'right' : 'center' } }));
  const length = Array.from(word).length;
  const prefix = '（渡口）[b]月[/b] {风} 🌙\n[color=red]';
  const start = Array.from(prefix).length;
  passage.lines = [
    { id: 'plain', text: word, actions: [{ kind: 'background', assetId: 'boat', transition: 'none' }] },
    ...examples,
    { id: 'mixed', text: Array(examples.length + 2).fill(word).join(' '), actions: [], textPresentation: { align: 'center' },
      textSpans: Object.values(probes).map((style, index) => {
        const offset = (index + 1) * (length + 1);
        return { start: offset, end: offset + length, style };
      }) },
    { id: 'literal', text: prefix + word + '[/color]', actions: [],
      textSpans: [{ start, end: start + length, style: probes.otf }] },
    { id: 'paced', text: pacedText, actions: [],
      textPresentation: { ...probes.otf, bold: true, italic: true, align: 'right', sizeScale: 1.25, speed: 'cps', cps: 4, ...typing },
      textSpans: [{ start: 6, end: 10, style: { ...probes.ttf, speed: 2, sizeScale: 1.25 } }],
      textPauses: [{ at: 6, seconds: .5 }, { at: Array.from(pacedText).length, seconds: .5 }] },
    { id: 'clean', text: word, actions: [] },
    { id: 'short', text: '风起江上', actions: [], textPresentation: { speed: 'duration', duration: 2, typeSoundId: typing.typeSoundId } },
    { id: 'muted', text: '舟行无声', actions: [], textPresentation: { ...typing, speed: 'cps', cps: 4, typeSoundVolume: 0 } },
    { id: 'instant', text: '月落了。', actions: [], textPresentation: { ...typing, speed: 'instant' } },
    { id: 'fast', text: '潮声渐远天将明', actions: [], textPresentation: { ...typing, speed: 'cps', cps: 4, typeSoundEvery: 1 } },
  ];
  requireProjectFormat(project, pageAndBindingFormat(project));
  const lines = Object.fromEntries(passage.lines.map(line => {
    const style = line.textPresentation ?? {};
    return [line.id, { text: line.text, color: style.color ?? project.ui.textColor, size: Math.round(project.ui.fontSize * (style.sizeScale ?? 1)),
      align: style.align ?? 'left', font: style.fontAssetId ?? '', bold: !!style.bold, italic: !!style.italic }];
  }));
  return { nodeId: passage.id, lines };
}

type Step = {
  lineId: string; key?: 'advance' | 'click' | 'pause' | 'resume' | 'save' | 'load' | 'back' | 'skip'; tick?: number;
  visible?: string; paused?: boolean; skipping?: boolean; gain?: number; decode?: boolean; stopped?: boolean; width?: number; shot?: string;
};

function dialogueSteps(): Step[] {
  const gain = mix.masterVolume * mix.soundVolume, pulse = gain * typing.typeSoundVolume;
  const reveal = (visible: string, tick: number): Step => ({ lineId: 'paced', visible, tick });
  const next = (lineId: string): Step => ({ lineId, key: 'advance', stopped: true });
  const first: Step = { lineId: 'short', visible: '风', tick: .5, gain };
  return [
    { lineId: 'plain', width: 1280, shot: 'plain', stopped: true },
    ...Object.keys(probes).map(id => ({ ...next(id), shot: id })),
    { ...next('mixed'), shot: 'mixed' }, { lineId: 'mixed', width: 960, shot: 'scaled' },
    { ...next('literal'), width: 1280, shot: 'literal' },
    { ...next('paced'), visible: '' }, reveal('', .1875), { ...reveal('江', .0625), gain: pulse, decode: true },
    { ...reveal('江', 2), key: 'pause', paused: true, shot: 'paused' },
    { ...reveal('江', 1), key: 'advance', paused: true }, { ...reveal('江', 0), key: 'resume' },
    reveal('江，', .25), reveal('江， ', .25), reveal('江， 🌙', .25), reveal('江， 🌙上\n', .25),
    { ...reveal('江， 🌙上\n', .5), shot: 'wait' }, reveal('江， 🌙上\n', .0625),
    { ...reveal('江， 🌙上\n月', .0625), gain: pulse, shot: 'partial' },
    { ...reveal('江， 🌙上\n月', 0), key: 'save' }, { ...reveal('江， 🌙上\n月', 0), width: 960, shot: 'partial-small' },
    reveal('江， 🌙上\n月照', .125), { ...reveal('江， 🌙上\n月照归舟夜未', .875), gain: pulse },
    { ...reveal('江， 🌙上\n月照归舟夜未央', .125), gain: pulse }, reveal(pacedText, .25), reveal(pacedText, .4375),
    { lineId: 'paced', tick: .0625, width: 1280, shot: 'full' }, { ...next('clean'), shot: 'clean' },
    { lineId: 'paced', key: 'back', stopped: true, shot: 'back' }, next('clean'),
    { ...next('short'), visible: '' }, { ...first, decode: true },
    { lineId: 'paced', key: 'load', tick: 4, stopped: true, shot: 'loaded' }, { ...next('clean'), shot: 'restored-clean' },
    { ...next('short'), visible: '' }, { lineId: 'short', visible: '', tick: .4375, stopped: true }, { ...first, tick: .0625 },
    { lineId: 'short', visible: '风起', tick: .5 }, { lineId: 'short', key: 'click', stopped: true, shot: 'completed' },
    { lineId: 'short', tick: 3, stopped: true }, { ...next('muted'), visible: '' },
    { lineId: 'muted', tick: .75, visible: '舟行无', stopped: true }, { lineId: 'muted', key: 'advance', stopped: true },
    { ...next('instant'), tick: 1 },
    { ...next('fast'), visible: '' }, { lineId: 'fast', tick: .25, visible: '潮', gain: pulse, decode: true },
    { lineId: 'fast', key: 'skip', visible: '潮', skipping: true, stopped: true },
    { lineId: 'fast', tick: .75, visible: '潮声渐远', skipping: true, stopped: true, shot: 'skip' },
    { lineId: 'fast', tick: .5, visible: '潮声渐远天将', skipping: true, stopped: true },
  ];
}

type Frame = { left: number; top: number; width: number; height: number; windowWidth: number; windowHeight: number };

function ink(image: PNG, color: string) {
  const target = Buffer.from(color.slice(1), 'hex');
  const hits: number[] = [];
  let left = image.width, top = image.height, right = -1, bottom = -1;
  for (let row = 0; row < image.height; row++) {
    for (let column = 0; column < image.width; column++) {
      const index = row * image.width + column;
      if (Math.abs(image.data[index * 4] - target[0]) > 45 || Math.abs(image.data[index * 4 + 1] - target[1]) > 45
        || Math.abs(image.data[index * 4 + 2] - target[2]) > 45) continue;
      hits.push(index);
      left = Math.min(left, column); right = Math.max(right, column);
      top = Math.min(top, row); bottom = Math.max(bottom, row);
    }
  }
  return { left, top, right, bottom, width: right - left + 1, height: bottom - top + 1, stride: image.width,
    pixels: new Set(hits.map(index => index - top * image.width - left)) };
}

type Ink = ReturnType<typeof ink>;

function similarity(first: Ink, second: Ink) {
  assert.equal(first.stride, second.stride);
  let best = 0;
  for (const vertical of [-1, 0, 1]) for (const horizontal of [-1, 0, 1]) {
    const offset = vertical * first.stride + horizontal;
    let common = 0;
    for (const pixel of first.pixels) if (second.pixels.has(pixel + offset)) common++;
    best = Math.max(best, 2 * common / (first.pixels.size + second.pixels.size));
  }
  return best;
}

async function verifyPictures(directory: string, steps: Step[], samples: { actual: { frame: Frame } }[]) {
  const pictures: Record<string, PNG> = {};
  for (const [index, step] of steps.entries()) {
    if (!step.shot) continue;
    const frame = samples[index].actual.frame;
    const image = PNG.sync.read(await fs.readFile(path.join(directory, `story-dialogue-${step.shot}.png`)));
    assert.deepEqual([image.width, image.height], [frame.windowWidth, frame.windowHeight], `${step.shot} 截图与实机窗口尺寸不同`);
    const body = new PNG({ width: frame.width, height: frame.height });
    PNG.bitblt(image, body, frame.left, frame.top, frame.width, frame.height, 0, 0);
    pictures[step.shot] = body;
  }
  const measure = (shot: string, color: string) => {
    const result = ink(pictures[shot], color);
    assert.ok(result.pixels.size > 20, `${shot} 正文区没有足够的 ${color} 字形像素`);
    return result;
  };
  const plain = measure('plain', '#ffffff'), ends = measure('mixed', '#ffffff');
  assert.ok(plain.left < pictures.plain.width * .03, '默认对白没有左对齐');
  assert.ok(Math.abs(ends.pixels.size / plain.pixels.size - 2) < .2, '局部样式污染了前后普通文字');
  const whole: Record<string, Ink> = {};
  let previous = ends.left;
  for (const [id, probe] of Object.entries(probes)) {
    const reference = whole[id] = measure(id, probe.color);
    const local = measure('mixed', probe.color), small = measure('scaled', probe.color);
    const margin = pictures[id].width - reference.right - 1;
    assert.ok((id === 'otf' ? margin : Math.abs(margin - reference.left)) < pictures[id].width * .04, `${id} 正文像素未按整句设置对齐`);
    assert.ok(local.left > previous && local.right < ends.right, `${id} 局部字形越界或顺序错误`);
    previous = local.right;
    const match = similarity(reference, local);
    assert.ok(match > .75, `${id} 局部字形与对应整句不一致，相似度 ${match}`);
    assert.ok(Math.abs(small.width / local.width - .75) < .08 && Math.abs(small.height / local.height - .75) < .12,
      `${id} 缩放后字形比例不符`);
  }
  assert.ok(similarity(whole.ttf, whole.otf) < .85, 'TTF 和 OTF 显示了相同字形');
  assert.ok(whole.bold.pixels.size > whole.otf.pixels.size * 1.08, '加粗没有增加笔画覆盖面积');
  assert.ok(similarity(whole.italic, whole.otf) < .85, '斜体与正体的笔画位置没有明显区别');
  assert.ok(Math.abs(whole.large.width / whole.otf.width - 1.5) < .1, '整句字号没有按比例放大');
  const green = probes.otf.color, red = probes.ttf.color;
  assert.ok(similarity(whole.otf, measure('literal', green)) > .75, '非 BMP 字符和换行后的局部字体或范围错误');
  if (process.platform === 'win32') {
    const moon = '#ffcf45';
    assert.equal(ink(pictures.paused, moon).pixels.size, 0, '逐字显示前提前绘制了月亮符号');
    for (const shot of ['literal', 'wait', 'partial', 'partial-small', 'full', 'back', 'loaded']) {
      assert.ok(ink(pictures[shot], moon).pixels.size > 20, `${shot} 正文缺少彩色月亮字形，检查粗斜体与系统字体回退`);
    }
  }
  measure('paused', green);
  measure('wait', green);
  assert.equal(ink(pictures.wait, red).pixels.size, 0, '停顿结束前提前显示了下一行文字');
  const partial = measure('partial', red), full = measure('full', red);
  assert.ok(partial.top > measure('partial', green).bottom && partial.width < full.width * .4, '局部字形未在换行后逐字出现');
  assert.ok(Math.abs(measure('partial-small', red).width / partial.width - .75) < .15, '打字中缩放丢失了当前字形');
  measure('completed', '#ffffff');
  for (const [current, original] of [['clean', 'plain'], ['restored-clean', 'plain'], ['back', 'full'], ['loaded', 'full']]) {
    assert.ok(pictures[current].data.equals(pictures[original].data), `${current} 的正文像素与 ${original} 不一致`);
  }
}

export async function checkGodotDialogue({ root, resources, scratch, output }: { root: string; resources: string; scratch: string; output: string }) {
  const executable = await godotExecutable(resources, true);
  const session = await createGodotSession();
  try {
    const relative = path.relative(await fs.realpath(scratch), session.root);
    assert.ok(relative && !path.isAbsolute(relative) && !relative.startsWith('..'), '对白验收会话必须位于本次隔离目录内');
    let flow!: ReturnType<typeof buildStory>;
    const fontHashes: Record<string, string> = {};
    const fixture = await saveAuthorUiFixture(session.root, 'Godot 对白展示', async ({ project, fixtureDirectory }) => {
      const source = path.join(resources, 'templates', 'aihong', 'assets');
      await fs.mkdir(path.join(fixtureDirectory, 'assets'));
      for (const [id, font] of Object.entries(fonts)) {
        const file = `assets/${font.file}`;
        const original = path.join(source, font.file);
        assert.ok(await fs.lstat(original).then(info => info.isFile(), () => false), `缺少本项目哀鸿模板的授权测试字体：${font.name}（${font.file}）`);
        await fs.copyFile(original, path.join(fixtureDirectory, file));
        project.assets.push({ id, name: font.name, kind: 'font', category: 'font', path: file });
        fontHashes[id] = createHash('sha256').update(await fs.readFile(original)).digest('hex');
      }
      await fs.copyFile(path.join(source, 'ai_story_boat.png'), path.join(fixtureDirectory, 'assets/boat.png'));
      project.assets.push({ id: 'boat', name: '渡口', kind: 'image', category: 'scene', path: 'assets/boat.png' });
      await writeTestTone(path.join(fixtureDirectory, 'assets/brush.wav'), 4, 520);
      project.assets.push({ id: typing.typeSoundId, name: '落笔', kind: 'audio', category: 'sound', path: 'assets/brush.wav' });
      flow = buildStory(project);
    });
    assert.deepEqual(validateProject(fixture.project).filter(issue => issue.severity === 'error'), []);
    const story = compileGodotStory(fixture.project, {}, randomUUID());
    assert.deepEqual(story.diagnostics, []);
    assert.deepEqual(await session.prepare(resources, fixture.project, fixture.fixtureDirectory, story, new AbortController().signal), []);
    const steps = dialogueSteps();
    const plan = { ...flow, steps, fontHashes, soundId: typing.typeSoundId };
    await fs.writeFile(path.join(session.root, 'story-dialogue-plan.json'), JSON.stringify(plan), { flag: 'wx' });
    const script = path.join(root, 'tests', 'godot', 'story_dialogue_acceptance.gd');
    const args = ['--path', session.player, '--max-fps', '60', '--script', script, '--', session.book];
    const env = { ...process.env, APPDATA: fixture.profile, LOCALAPPDATA: fixture.profile, USERPROFILE: fixture.profile, HOME: fixture.profile,
      TEMP: scratch, TMP: scratch, TMPDIR: scratch };
    const reportName = 'story-dialogue-report.json';
    const shots = steps.flatMap(step => step.shot ? [`story-dialogue-${step.shot}.png`] : []);
    const { stdout, stderr } = await promisify(execFile)(executable, args, { cwd: session.root, env, windowsHide: true, timeout: 40000, maxBuffer: 4000000 })
      .finally(async () => {
        for (const file of await fs.readdir(session.root)) {
          if (file === reportName || shots.includes(file)) await fs.copyFile(path.join(session.root, file), path.join(output, file));
        }
      });
    const log = (stdout + '\n' + stderr).split(/\r?\n/).filter(line => !line.startsWith('VNS_GODOT:')).join('\n');
    assert.doesNotMatch(log, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)/i);
    assert.match(log, /VNS_STORY_DIALOGUE_ACCEPTED/);
    const report = JSON.parse(await fs.readFile(path.join(session.root, reportName), 'utf8'));
    assert.deepEqual(report.errors, []);
    assert.equal(report.samples.length, steps.length);
    await verifyPictures(session.root, steps, report.samples);
    console.log(`Godot 对白展示 ${steps.length} 个采样点、${shots.length} 张截图通过：整句与局部字形、字体回退、换行与字面量、逐字与打字音、暂停补全、回退读档、切句、缩放和快进静音。`);
  } finally { await session.dispose(); }
}
