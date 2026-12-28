import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { PNG } from 'pngjs';
import type { FlowTransition } from '../../src/core/flow-transitions';
import { linePreviewSnapshot } from '../../src/core/line-preview';
import type { PassageNode, PerformancePlayback, Project, StageAction, VisualObject } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { validateProject } from '../../src/core/validate';
import { createVisualObject } from '../../src/core/visual-object';
import { createGodotSession, godotExecutable } from '../../src/desktop/godot-session';
import { compileGodotStory } from '../../src/runtime/godot-story';
import { saveAuthorUiFixture } from './author-ui-desktop-fixture';

const paints = { red: '#e82820', blue: '#1848e8', green: '#18c050', gold: '#ffdc18' };
const oldInk = '#ff68de', newInk = '#64fff4';
const lamp = { x: .25, y: .375, width: .125, height: .2 };
const cut = { mode: 'none' } as const;
const dissolve = (duration: number) => ({ mode: 'dissolve', duration } as const);
const color = { mode: 'color', color: '#cc20c8', outDuration: .5, hold: .25, inDuration: .75 } as const;
const performance = { ...color, mode: 'dissolve', outDuration: .625 } as const;
const sceneTransition = { mode: 'dissolve', duration: .75, color: '#000000' } as const;
const prefix = 'story-flow-transition';

function lantern(moving: boolean): VisualObject {
  const image = createVisualObject('image', 'gold');
  const pose = { ...image.keyframes[0], x: moving ? .125 : lamp.x, y: lamp.y };
  return { ...image, instanceId: 'lantern', name: '引航灯', width: lamp.width, height: lamp.height, persistent: true, duration: 0,
    keyframes: moving ? [pose, { ...pose, x: .875, duration: 1.5 }] : [pose] };
}

function buildStory(project: Project) {
  project.name = '渡口的引航灯';
  project.playerDefaults = { textSpeed: 0, skipAll: true };
  Object.assign(project.ui, { fontSize: 36, dialogueOpacity: 1, background: '#101622', textColor: '#ffffff' });
  project.variables.push({ id: 'lit', name: '亮灯', type: 'boolean', initial: false, persistent: false });
  const { id: shore, chapterId } = project.scenes[0];
  const background = (assetId: keyof typeof paints): StageAction => ({ kind: 'background', assetId, transition: 'none' });
  const removeLamp: StageAction = { kind: 'hideVisual', instanceId: 'lantern', wait: false };
  project.scenes.push(
    { id: 'empty_bank', name: '空岸', chapterId, entryActions: [removeLamp, background('red')] },
    { id: 'port', name: '港口', chapterId, entryActions: [background('green')] },
  );
  const base = (id: string, sceneId = shore) => ({ id, name: id, sceneId, x: 0, y: 0 });
  const say = (id: string, text: string, next: string, actions: StageAction[], edge?: FlowTransition, sceneId = shore): PassageNode => ({
    ...base(id, sceneId), kind: 'passage', next, transitions: edge && { next: edge },
    lines: [{ id: `${id}_line`, text, actions, textPresentation: { speed: 'instant', color: id === 'opening' ? oldInk : newInk } }],
  });
  const silent = (id: string, asset: keyof typeof paints, next: string, transition: NonNullable<PerformancePlayback['transition']>, edge?: FlowTransition): PassageNode => ({
    ...base(id), kind: 'passage', next, transitions: edge && { next: edge }, lines: [{ id: `${id}_line`, silent: true, text: '',
      actions: [background(asset), { kind: 'pause', seconds: .25 }], playback: { clickSkip: false, onComplete: 'next', transition } }],
  });
  const bound = { name: '引航灯', x: lamp.x - lamp.width / 2, y: lamp.y - lamp.height / 2, width: lamp.width, height: lamp.height,
    objectTarget: { kind: 'visual', instanceId: 'lantern' } } as const;
  const right = { x: .625, y: .25, width: .25, height: .25 };
  project.nodes = [
    { ...base(project.entryId), kind: 'start', next: 'opening' },
    say('opening', '引航灯正向东漂去。', 'night', [background('red'), lantern(true)], dissolve(1)),
    say('night', '天已入夜，水上没有灯了。', 'path', [removeLamp, background('blue')]),
    say('path', '岸边的小路亮了起来。', 'light', [background('green')], color),
    { ...base('light'), kind: 'set', variableId: 'lit', operation: 'set', value: true, next: 'gate', transitions: { next: dissolve(.75) } },
    { ...base('gate'), kind: 'condition', condition: { kind: 'compare', variableId: 'lit', operator: 'eq', value: true },
      yes: 'reset', no: 'direct', transitions: { yes: dissolve(.5), no: cut } },
    { ...base('reset'), kind: 'set', variableId: 'lit', operation: 'set', value: false, next: 'signal' },
    say('signal', '信号只亮了一次。', 'gate', [background('red')], dissolve(1)),
    say('direct', '转眼间，江面一片深蓝。', 'pick', [background('blue')]),
    { ...base('pick'), kind: 'choice', prompt: '要去对岸吗？', choices: [
      { id: 'stay', text: '留在这里', target: 'end' }, { id: 'cross', text: '乘船过江', target: 'across' },
    ], transitions: { stay: color, cross: dissolve(.5) } },
    say('across', '船靠到了对岸。', 'watch', [background('green')]),
    say('watch', '引航灯挂在船边。', 'inspect', [lantern(false)]),
    { ...base('inspect'), kind: 'interaction', prompt: '取下引航灯。', showHints: true, timeoutSeconds: 0, hotspots: [
      { ...right, id: 'wait_here', name: '等候', target: 'end' }, { ...bound, id: 'take', target: 'search' },
    ], transitions: { wait_here: cut, take: dissolve(1) } },
    { ...base('search', 'empty_bank'), kind: 'interaction', prompt: '灯已收好，去右边登船。', showHints: false, timeoutSeconds: 0,
      hotspots: [{ ...bound, id: 'echo', target: 'end' }, { ...right, id: 'sail', name: '登船', target: 'board' }], transitions: { sail: cut } },
    say('board', '小船驶向港口。', 'jump', [background('blue')]),
    { ...base('jump'), kind: 'jump', sceneTransition, target: 'landed' },
    say('landed', '港口的树一片青绿。', 'leave', [], undefined, 'port'),
    say('leave', '夕阳染红了港口。', 'reenter', [background('red')], undefined, 'port'),
    { ...base('reenter', 'port'), kind: 'jump', sceneTransition, target: 'returned', transitions: { target: cut } },
    say('returned', '我们又回到树下。', 'silent_mix', [], undefined, 'port'),
    silent('silent_mix', 'red', 'mix_done', performance),
    say('mix_done', '晚霞渐渐散去。', 'silent_color', [background('blue')]),
    silent('silent_color', 'green', 'color_done', color),
    say('color_done', '雾散后是蓝色的江面。', 'override', [background('blue')]),
    silent('override', 'red', 'replace_color', color),
    { ...base('replace_color'), kind: 'set', variableId: 'lit', operation: 'set', value: true, next: 'edge_done', transitions: { next: dissolve(.25) } },
    say('edge_done', '岸上的草木清晰可见。', 'suppress', [background('green')]),
    silent('suppress', 'blue', 'cut_done', performance, cut),
    say('cut_done', '天边泛起了红光。', 'chapter', [background('red')]),
    { ...base('chapter'), kind: 'chapterTitle', title: '第二章　归航', subtitle: '', effect: 'none', backgroundId: 'green', duration: .5,
      playback: { clickSkip: false, transition: performance }, next: 'finale' },
    say('finale', '船入深蓝。', 'end', [background('blue')]),
    { ...base('end'), kind: 'end' },
  ];
  requireProjectFormat(project, pageAndBindingFormat(project));
}

type Paint = keyof typeof paints | 'veil';
type Frame = { name: string; from: Paint | 'chapter'; to?: Paint; progress?: number; lampX?: number; bare?: boolean };
type Step = {
  node: string; key?: 'advance' | 'pause' | 'resume' | 'back' | 'save' | 'load' | 'skip' | 'second'; tick?: number; width?: number;
  click?: { x: number; y: number }; port?: string; paused?: boolean; cover?: FlowTransition; elapsed?: number; frame?: Frame;
};

function transitionSteps(): Step[] {
  const still = (name: string, from: Paint, lampX?: number): Frame => ({ name, from, lampX });
  const mix = (name: string, from: Frame['from'], to: Paint, duration: number, elapsed: number, lampX?: number, bare = false) => ({
    cover: dissolve(duration), elapsed, frame: { name, from, to, progress: elapsed / duration, lampX, bare },
  });
  const night = (name: string, elapsed: number, bare = false): Step => ({ node: 'night', ...mix(name, 'red', 'blue', 1, elapsed, lamp.x, bare) });
  const tint = (name: string, elapsed: number, tick: number, from: Paint, to: Paint, progress: number): Step => ({
    node: elapsed < .75 ? 'silent_color' : 'color_done', tick, cover: color, elapsed, frame: { name, from, to, progress },
  });
  return [
    { node: 'opening', width: 1280, frame: still('opening', 'red', .125) },
    { node: 'opening', tick: .25, frame: still('moving', 'red', lamp.x) },
    { ...night('start', 0, true), key: 'advance' }, { ...night('quarter', .25), tick: .25 },
    { ...night('paused', .25), key: 'pause', tick: 2, paused: true },
    { ...night('blocked', .25), key: 'advance', tick: 1, paused: true }, { ...night('resumed', .25), key: 'resume' },
    { ...night('saved', .25), key: 'save' }, { ...night('half', .5), tick: .25 }, { ...night('small', .5), width: 960 },
    { ...night('small-late', .75), tick: .25 }, { node: 'night', width: 1280, tick: .25, frame: still('finished', 'blue') },
    { node: 'path', key: 'advance', frame: still('other', 'green') }, { ...night('back', 0), key: 'back' },
    { ...night('back-half', .5), tick: .5 }, { node: 'night', key: 'skip', tick: .03125, frame: still('skip-active', 'blue') },
    { node: 'opening', key: 'back', frame: still('back-source', 'red', .125) },
    { ...night('loaded', .25), key: 'load' }, { ...night('loaded-half', .5), tick: .25 },
    { node: 'night', tick: .5, frame: still('loaded-end', 'blue') }, { node: 'opening', key: 'back' },
    { node: 'night', key: 'skip', tick: .125, frame: still('skipped', 'blue') }, { node: 'night', key: 'skip', tick: .25 },

    { node: 'path', key: 'advance', frame: still('before-gate', 'green') },
    { node: 'signal', key: 'advance', ...mix('gate', 'green', 'red', .5, 0) },
    { node: 'signal', tick: .25, ...mix('gate-half', 'green', 'red', .5, .25) },
    { node: 'signal', tick: .25, frame: still('gate-end', 'red') },
    { node: 'direct', key: 'advance', frame: still('gate-cut', 'blue') },
    { node: 'pick', key: 'advance', frame: still('options', 'blue') },
    { node: 'across', key: 'second', ...mix('choice', 'blue', 'green', .5, 0, undefined, true) },
    { node: 'across', tick: .25, ...mix('choice-half', 'blue', 'green', .5, .25) },
    { node: 'across', tick: .25, frame: still('choice-end', 'green') },
    { node: 'watch', key: 'advance', frame: still('lit', 'green', lamp.x) },
    { node: 'inspect', key: 'advance', frame: still('hotspots', 'green', lamp.x) },
    { node: 'search', click: lamp, port: 'take', ...mix('interaction', 'green', 'red', 1, 0, lamp.x) },
    { node: 'search', tick: .5, ...mix('interaction-half', 'green', 'red', 1, .5, lamp.x) },
    { node: 'search', click: lamp, ...mix('ghost-click', 'green', 'red', 1, .5, lamp.x) },
    { node: 'board', click: { x: .75, y: lamp.y }, port: 'sail', frame: still('live-click', 'blue') },

    { node: 'landed', key: 'advance', ...mix('jump', 'blue', 'green', .75, 0) },
    { node: 'landed', tick: .375, ...mix('jump-half', 'blue', 'green', .75, .375) },
    { node: 'landed', tick: .375, frame: still('jump-end', 'green') },
    { node: 'leave', key: 'advance', frame: still('leaving', 'red') },
    { node: 'returned', key: 'advance', frame: still('jump-cut', 'green') },
    { node: 'silent_mix', key: 'advance', frame: still('silent', 'red') },
    { node: 'mix_done', tick: .25, ...mix('performance', 'red', 'blue', .625, 0) },
    { node: 'mix_done', tick: .3125, ...mix('performance-half', 'red', 'blue', .625, .3125) },
    { node: 'mix_done', tick: .3125, frame: still('performance-end', 'blue') },
    { node: 'silent_color', key: 'advance', frame: still('before-color', 'green') },
    tint('color-start', 0, .25, 'green', 'veil', 0), tint('color-out', .25, .25, 'green', 'veil', .5),
    { ...tint('color-blocked', .25, 0, 'green', 'veil', .5), key: 'advance' },
    tint('color-opaque', .5, .25, 'green', 'veil', 1), tint('color-hold', .625, .125, 'green', 'veil', 1),
    tint('color-switch', .75, .125, 'veil', 'blue', 0), tint('color-in', 1.125, .375, 'veil', 'blue', .5),
    { node: 'color_done', tick: .375, frame: still('color-end', 'blue') },
    { node: 'override', key: 'advance', frame: still('before-override', 'red') },
    { node: 'edge_done', tick: .25, ...mix('override', 'red', 'green', .25, 0) },
    { node: 'edge_done', tick: .125, ...mix('override-half', 'red', 'green', .25, .125) },
    { node: 'edge_done', tick: .125, frame: still('override-end', 'green') },
    { node: 'suppress', key: 'advance', frame: still('before-cut', 'blue') },
    { node: 'cut_done', tick: .25, frame: still('performance-cut', 'red') },
    { node: 'chapter', key: 'advance', frame: { name: 'chapter', from: 'chapter' } },
    { node: 'finale', tick: .5, ...mix('chapter-start', 'chapter', 'blue', .625, 0) },
    { node: 'finale', tick: .3125, ...mix('chapter-half', 'chapter', 'blue', .625, .3125) },
    { node: 'finale', tick: .3125, frame: still('chapter-end', 'blue') },
  ];
}

const rgb = (hex: string) => [...Buffer.from(hex.slice(1), 'hex')];
const paint = (name: Paint) => rgb(name === 'veil' ? color.color : paints[name]);
const shot = (name: string) => `${prefix}-${name}.png`;

function countInk(image: PNG, tint: string | number[], left: number, top: number, right: number, bottom: number) {
  const target = typeof tint === 'string' ? rgb(tint) : tint;
  let hits = 0;
  for (let row = Math.floor(top * image.height); row < bottom * image.height; row++) {
    for (let column = Math.floor(left * image.width); column < right * image.width; column++) {
      const offset = (row * image.width + column) * 4;
      if (target.every((value, channel) => Math.abs(image.data[offset + channel] - value) <= 38)) hits++;
    }
  }
  return hits;
}

function checkStage(image: PNG, frame: Frame, chapter: PNG | undefined, bare: boolean) {
  const { width, height } = image;
  const base = frame.from === 'chapter' ? undefined : paint(frame.from);
  if (!base) assert.ok(chapter && chapter.width === width && chapter.height === height, '缺少同尺寸章节标题对照帧');
  const target = frame.to && paint(frame.to), progress = frame.progress ?? 0;
  const gold = paint('gold');
  let samples = 0, wrong = 0, first = '';
  for (let row = bare ? 3 : Math.round(height * .24); row < (bare ? height - 3 : height * .64); row += 3) {
    for (let column = 3; column < width - 3; column += 3) {
      const edge = frame.lampX === undefined ? Infinity : Math.max(
        Math.abs(column - frame.lampX * width) - lamp.width * width / 2,
        Math.abs(row - lamp.y * height) - lamp.height * height / 2);
      if (Math.abs(edge) < 3) continue;
      const offset = (row * width + column) * 4;
      const source = edge < 0 ? gold : base ?? chapter!.data.subarray(offset, offset + 3);
      samples++;
      for (let channel = 0; channel < 3; channel++) {
        const expected = target ? source[channel] * (1 - progress) + target[channel] * progress : source[channel];
        const actual = image.data[offset + channel];
        if (Math.abs(expected - actual) <= 6) continue;
        wrong++;
        first ||= `(${column}, ${row}) ${'RGB'[channel]} 应为 ${expected}，实际 ${actual}`;
        break;
      }
    }
  }
  if (frame.from === 'chapter' && target) {
    const tint = target.map(value => 255 * (1 - progress) + value * progress);
    const letters = countInk(chapter!, '#ffffff', .25, .4, .75, .6);
    assert.ok(countInk(image, tint, .25, .4, .75, .6) > letters * .65, `${frame.name} 章节标题没有随前帧叠化`);
  }
  const tolerance = frame.from === 'chapter' ? .01 : .001;
  assert.ok(wrong <= samples * tolerance, `${frame.name}${bare ? ' 隐藏当前界面后' : ''} 舞台混色或冻结位置错误：${wrong}/${samples}，${first}`);
}

async function verifyPictures(directory: string, steps: Step[], project: Project) {
  const read = async (name: string, width: number) => {
    const image = PNG.sync.read(await fs.readFile(path.join(directory, shot(name))));
    assert.deepEqual([image.width, image.height], [width, width * 9 / 16], `${name} 截图尺寸与指定的实机窗口不同`);
    return image;
  };
  const targets: Record<string, string> = { start: 'finished', choice: 'choice-end', performance: 'performance-end', 'chapter-start': 'chapter-end' };
  let width = 1280, chapter: PNG | undefined;
  for (const step of steps) {
    width = step.width ?? width;
    const { frame } = step;
    if (!frame) continue;
    const image = await read(frame.name, width);
    const node = project.nodes.find(item => item.id === step.node)!;
    if (node.kind === 'choice') {
      assert.ok(countInk(image, '#ffffff', .2, .28, .8, .72) > 100, '选择前未绘制选项');
      continue;
    }
    if (step.node === 'inspect') {
      const plain = countInk(image, paints.green, .625, .25, .875, .5);
      assert.ok(plain < image.width * image.height / 16 * .98, '点击前未绘制热点提示');
      continue;
    }
    if (node.kind === 'chapterTitle') {
      assert.ok(countInk(image, '#ffffff', .25, .4, .75, .6) > 300, '章节标题未显示');
      chapter = image;
      continue;
    }
    checkStage(image, frame, chapter, false);
    if (frame.bare) checkStage(await read(`${frame.name}-bare`, width), frame, chapter, true);
    if (node.kind !== 'passage' || node.lines[0].silent || step.cover?.mode === 'color') continue;
    const opening = step.node === 'opening';
    const ink = (picture: PNG, tint: string) => countInk(picture, tint, .05, .7, .95, .96);
    const hits = ink(image, opening ? oldInk : newInk);
    assert.ok(hits > 80, `${frame.name} 没有画出当前句的正文`);
    assert.equal(ink(image, opening ? newInk : oldInk), 0, `${frame.name} 出现了上一句的文字颜色`);
    if (frame.name === 'moving') assert.equal(countInk(image, '#ffffff', .02, .02, .98, .15), 0, '切换前的舞台顶边出现了额外文字');
    if (targets[frame.name]) {
      const complete = ink(await read(targets[frame.name], width), newInk);
      assert.ok(Math.abs(hits - complete) <= complete * .03, `${frame.name} 首帧对白字形像素 ${hits} 与过渡完成时 ${complete} 不符`);
    }
  }
}

export async function checkGodotFlowTransition({ root, resources, scratch, output }: { root: string; resources: string; scratch: string; output: string }) {
  const executable = await godotExecutable(resources, true);
  const isolated = await fs.realpath(scratch);
  const relative = path.relative(isolated, await fs.realpath(os.tmpdir()));
  assert.ok(!path.isAbsolute(relative) && !relative.startsWith('..'), '剧情过渡验收临时目录必须在本次隔离目录内');
  const session = await createGodotSession();
  try {
    const fixture = await saveAuthorUiFixture(session.root, 'Godot 剧情过渡', async ({ project, fixtureDirectory }) => {
      await fs.mkdir(path.join(fixtureDirectory, 'assets'));
      for (const [id, hex] of Object.entries(paints)) {
        const image = new PNG({ width: 160, height: 90 });
        image.data.fill(Buffer.from([...rgb(hex), 255]));
        const file = `assets/${id}.png`;
        await fs.writeFile(path.join(fixtureDirectory, file), PNG.sync.write(image), { flag: 'wx' });
        project.assets.push({ id, name: id, kind: 'image', category: 'scene', path: file, width: image.width, height: image.height });
      }
      buildStory(project);
    });
    assert.deepEqual(validateProject(fixture.project).filter(issue => issue.severity === 'error'), []);
    const story = compileGodotStory(fixture.project, {}, randomUUID());
    assert.deepEqual(story.diagnostics, []);
    assert.deepEqual(await session.prepare(resources, fixture.project, fixture.fixtureDirectory, story, new AbortController().signal), []);
    const steps = transitionSteps();
    const previewNodes = new Set(['opening', 'night', 'watch', 'board', 'landed', 'leave', 'returned', 'finale']);
    const lines = Object.fromEntries(fixture.project.nodes.filter(node => node.kind === 'passage').map(node => {
      const [line] = node.lines;
      if (!previewNodes.has(node.id)) return [node.id, { id: line.id, text: line.text }];
      const preview = linePreviewSnapshot(fixture.project, { nodeId: node.id, lineId: line.id });
      assert.equal(preview.line?.id, line.id);
      assert.ok(preview.after.backgroundId, node.name + ' 的编辑预演没有背景：' + preview.routeNote);
      return [node.id, { id: line.id, text: line.text, background: preview.after.backgroundId }];
    }));
    const plan = { lines, steps, probes: { background: { x: .5, y: .31 }, lamp, hotspot: { x: .75, y: lamp.y } } };
    await fs.writeFile(path.join(session.root, `${prefix}-plan.json`), JSON.stringify(plan), { flag: 'wx' });
    const reportName = `${prefix}-report.json`;
    const shots = steps.flatMap(({ frame }) => !frame ? [] : frame.bare ? [shot(frame.name), shot(`${frame.name}-bare`)] : [shot(frame.name)]);
    assert.equal(new Set(shots).size, shots.length, '剧情过渡截图名称重复');
    const script = path.join(root, 'tests', 'godot', 'story_flow_transition_acceptance.gd');
    const args = ['--path', session.player, '--max-fps', '60', '--script', script, '--', session.book];
    const env = { ...process.env, APPDATA: fixture.profile, LOCALAPPDATA: fixture.profile, USERPROFILE: fixture.profile, HOME: fixture.profile,
      TEMP: scratch, TMP: scratch, TMPDIR: scratch };
    const { stdout, stderr } = await promisify(execFile)(executable, args, { cwd: session.root, env, windowsHide: true, timeout: 40000, maxBuffer: 4000000 })
      .finally(async () => {
        for (const file of await fs.readdir(session.root)) {
          if (file === reportName || shots.includes(file)) await fs.copyFile(path.join(session.root, file), path.join(output, file));
        }
      });
    const log = (stdout + '\n' + stderr).split(/\r?\n/).filter(line => !line.startsWith('VNS_GODOT:')).join('\n');
    assert.doesNotMatch(log, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)/i);
    assert.match(log, /VNS_STORY_FLOW_TRANSITION_ACCEPTED/);
    const report = JSON.parse(await fs.readFile(path.join(session.root, reportName), 'utf8'));
    assert.deepEqual(report.errors, []);
    assert.equal(report.samples.length, steps.length);
    await verifyPictures(session.root, steps, fixture.project);
    console.log(`Godot 剧情过渡 ${steps.length} 个采样点、${shots.length} 张截图通过：旧舞台冻结与混色、界面分层、暂停存读回退、缩放快进、分支与互动、跳转后备、独立演出和章节标题。`);
  } finally { await session.dispose(); }
}
