import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import type { GodotCanvasStoryRequest } from '../src/core/godot-canvas';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import { createProject, projectSchema, type Project } from '../src/core/model';
import { createPreviewActionExpander } from '../src/core/preview-actions';
import { previewRoute } from '../src/core/preview-route';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { addUiObjectStageDisplay, insertUiObject } from '../src/core/ui-objects';
import { createVisualObject } from '../src/core/visual-object';
import { GodotCanvas } from '../src/desktop/godot-canvas';
import { GodotCanvasStoryError, startCanvasProcess } from '../src/desktop/godot-canvas-process';
import { createGodotSession } from '../src/desktop/godot-session';
import { compileGodotStory } from '../src/runtime/godot-story';

const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
const resources = path.join(root, 'resources');
const archive = path.join(root, 'artifacts/godot-canvas/routes');
await fs.mkdir(archive, { recursive: true });
assert.equal(await fs.realpath(archive), archive);
const output = await fs.mkdtemp(path.join(archive, 'run-'));
const scratch = path.join(output, 'scratch');
const fixture = path.join(scratch, 'fixture');
const colors = { red: [224, 40, 48], blue: [30, 86, 230], green: [24, 208, 72], purple: [128, 32, 232] };
const background = (assetId: keyof typeof colors) => ({ kind: 'background', assetId, transition: 'none' } as const);

async function createFixture() {
  const project = createProject('剧情画布路线验收');
  project.width = 640;
  project.height = 360;
  project.playerDefaults = { textSpeed: 0 };
  await fs.mkdir(path.join(fixture, 'assets'), { recursive: true });
  for (const [id, rgb] of Object.entries(colors)) {
    const image = new PNG({ width: 16, height: 9 });
    image.data.fill(Buffer.from([...rgb, 255]));
    const file = 'assets/' + id + '.png';
    await fs.writeFile(path.join(fixture, file), PNG.sync.write(image), { flag: 'wx' });
    project.assets.push({ id, name: id, kind: 'image', category: 'scene', path: file });
  }

  // 普通推进会取消未到点的指令。只有等待这句的转入触发点才应带着绿色背景抵达码头。
  const sheet = createLinePerformance('signal');
  const track = addLineTrack(sheet, 'command');
  putLineCue(sheet, track.id, .1, background('green'));
  putLineCue(sheet, track.id, .3, { kind: 'storyCue', command: { operation: 'route', targetId: 'quay' } });
  const base = { sceneId: project.scenes[0].id, x: 0, y: 0 };
  project.scenes[0].entryActions = [background('green')];
  project.scenes.push({ id: 'island', chapterId: project.scenes[0].chapterId, name: '远岛', entryActions: [background('purple')] });
  const marker = { ...createVisualObject('solid'), instanceId: 'marker', color: '#18d048' };
  const group = { ...createVisualObject('group'), instanceId: 'panel', children: [marker] };
  const sparks = { ...createVisualObject('particles'), instanceId: 'sparks', width: 1, height: 1 };
  const glyph = { count: 200, seed: 13, emissionStart: 0, timeScale: 1, sizeScale: .35, motionScale: 0,
    rect: { x: .15, y: .1, width: .7, height: .6 } };
  const letters = { ...sparks, instanceId: 'letters', text: 'A', fontSize: 104, glyphParticles: { ...glyph, source: 'text' as const } };
  const image = { ...sparks, instanceId: 'image', glyphParticles: { ...glyph, source: 'image' as const, assetId: 'blue', sizeScale: .02 } };
  project.entryId = 'start';
  project.nodes = [
    { ...base, id: 'start', name: '开始', kind: 'start', next: 'menu' },
    { ...base, id: 'menu', name: '岔路', kind: 'choice', prompt: '走哪一边？', choices: [
      { id: 'west', text: '西岸', target: 'west_bank' },
      { id: 'east', text: '东岸', target: 'ferry' },
    ] },
    { ...base, id: 'west_bank', name: '西岸', kind: 'passage', next: 'join', lines: [
      { id: 'sunset', text: '晚霞铺满河面。', actions: [background('red')] },
    ] },
    { ...base, id: 'ferry', name: '渡河', kind: 'call', target: 'east_bank', next: 'join' },
    { ...base, id: 'east_bank', name: '东岸', kind: 'passage', next: 'back', lines: [
      { id: 'river', text: '河水映着蓝天。', actions: [background('blue')] },
    ] },
    { ...base, id: 'back', name: '回到岸上', kind: 'return' },
    { ...base, id: 'join', name: '汇合', kind: 'passage', next: 'beacon', lines: [
      { id: 'merged', text: '远处传来船笛。', actions: [] },
    ] },
    { ...base, id: 'beacon', name: '信号灯', kind: 'passage', next: 'end', lines: [
      { id: 'watch', text: '等待信号灯变绿。', actions: [sheet] },
      { id: 'missed', text: '船已经离岸。', actions: [background('purple')] },
    ] },
    { ...base, id: 'quay', name: '码头', kind: 'passage', next: 'chapter', lines: [
      { id: 'arrival', text: '码头就在眼前。', actions: [] },
    ] },
    { ...base, id: 'chapter', name: '章节', kind: 'passage', next: 'silent', lines: [
      { id: 'heading', text: '', silent: true, actions: [
        { kind: 'chapter', title: '第一章  夜航', subtitle: '', effect: 'fade', duration: 1.5, backgroundId: 'purple', wait: true },
      ] },
    ] },
    { ...base, id: 'silent', name: '灯光', kind: 'passage', next: 'outro', lines: [
      { id: 'light', text: '', silent: true, actions: [
        { kind: 'pause', seconds: .1 },
        { kind: 'background', assetId: 'red', transition: 'dissolve', duration: .8, wait: true },
        { kind: 'pause', seconds: .3 },
      ] },
    ] },
    { ...base, id: 'outro', name: '离港', kind: 'passage', next: 'inspect', lines: [
      { id: 'depart', text: '船向海上驶去。', textPresentation: { speed: 'duration', duration: 2 }, actions: [] },
    ] },
    { ...base, id: 'inspect', name: '灯塔', kind: 'interaction', prompt: '是否靠岸？', showHints: true,
      timeoutSeconds: 2, timeout: 'late', hotspots: [
        { id: 'land', name: '靠岸', x: .3, y: .25, width: .4, height: .25, target: 'shore' },
      ] },
    { ...base, id: 'late', name: '漂流', kind: 'passage', next: 'end', lines: [
      { id: 'adrift', text: '夜幕降临了。', actions: [background('blue')] },
    ] },
    { ...base, id: 'shore', name: '到岸', kind: 'passage', next: 'end', lines: [
      { id: 'instant', text: '', silent: true, actions: [background('green')] },
      { id: 'light_up', text: '', silent: true, actions: [background('red'), { kind: 'pause', seconds: .25 }],
        playback: { clickSkip: false, onComplete: 'next', transition: {
          mode: 'dissolve', color: '#000000', outDuration: 1, hold: 0, inDuration: .5,
        } } },
      { id: 'morning', text: '天亮了。', actions: [background('blue')] },
      { id: 'sign', text: '岸上的标记。', actions: [group] },
      { id: 'sparkles', text: '灯火。', actions: [background('red'), { kind: 'hideVisual', instanceId: 'panel', wait: false }, sparks] },
      { id: 'letters', text: '灯火。', actions: [{ kind: 'hideVisual', instanceId: 'sparks', wait: false },
        { ...letters, persistent: true }, { kind: 'pause', seconds: .8 }] },
      { id: 'image', text: '灯火。', actions: [{ kind: 'hideVisual', instanceId: 'letters', wait: false }, image] },
    ] },
    { ...base, id: 'island_ref', name: '孤岛参考', kind: 'passage', sceneId: 'island', next: 'end', lines: [
      { id: 'island_line', text: '灯塔的旧照片。', actions: [] },
    ] },
    { ...base, id: 'end', name: '结束', kind: 'end' },
  ];
  project.ui.customPages.push({ id: 'display', name: '演出窗口', components: [], modal: true });
  const screen = insertUiObject(project, 'display', undefined, { x: 0, y: 0, width: 1, height: 1 });
  addUiObjectStageDisplay(project, 'display', screen.id);
  requireProjectFormat(project, pageAndBindingFormat(project));
  const file = path.join(fixture, 'project.vns.json');
  await fs.writeFile(file, JSON.stringify(project), { flag: 'wx' });
  return projectSchema.parse(JSON.parse(await fs.readFile(file, 'utf8')));
}

function routeTo(project: Project, targetId: string, bank: 'west' | 'east') {
  const path = previewRoute(project, targetId, { 'menu:0': bank }, createPreviewActionExpander(project, true));
  assert.ok(path, '剧情预览未找到路线 ' + targetId);
  return {
    nodes: path.nodes.map(node => node.id),
    decisions: Object.fromEntries(path.decisions.map(({ key, selected }) => [key, selected])),
    cueExits: Object.fromEntries(path.cueExits ?? []),
  };
}

function expectColor(actual: number[], expected: number[]) {
  assert.ok(expected.every((channel, index) => Math.abs(actual[index] - channel) <= 4),
    '画布像素应为 ' + expected.join(',') + '，实际为 ' + actual.join(','));
}

async function particleCenter(file: string) {
  const { data, width, height } = PNG.sync.read(await fs.readFile(path.join(output, file)));
  let count = 0, totalX = 0;
  // 红色背景上方的白色粒子，避开底部对白。
  for (let i = 0; i < width * height * .66; i++) {
    if (data[i * 4 + 1] <= 120) continue;
    count++;
    totalX += i % width;
  }
  assert.ok(count > 100, file + ' 未显示粒子');
  return totalX / count / width;
}

async function simultaneousSessions(project: Project) {
  const canvas = new GodotCanvas(resources, true, () => ({ directory: fixture, assertCurrent() {}, async assertAvailable() {} }));
  // 模拟预热时切换工程和同一工程的重复初始化。
  canvas.warmUp();
  await canvas.stop();
  canvas.warmUp();
  canvas.openProject();
  await canvas.release(canvas.start());
  const left = canvas.start(), right = canvas.start();
  const request = (sessionId: string, bank: 'west' | 'east', revision = 1) => ({
    kind: 'story', targetId: 'join', lineId: 'merged', sessionId, revision, time: 0,
    project: revision === 1 ? project : undefined, routeChoices: { 'menu:0': bank },
  });
  try {
    const [west, east] = await Promise.all([canvas.render(request(left, 'west')), canvas.render(request(right, 'east'))]);
    assert.notEqual(west.processId, east.processId);
    expectColor([...west.pixels.slice(0, 3)], colors.red);
    expectColor([...east.pixels.slice(0, 3)], colors.blue);
    await canvas.stop(left);
    await assert.rejects(canvas.render(request(left, 'east', 2)), /已关闭/);
    const changed = await canvas.render(request(right, 'west', 2));
    assert.equal(changed.processId, east.processId);
    assert.deepEqual(changed.pixels, west.pixels);
    const references: Record<string, number[]> = {};
    let revision = 2;
    for (const referenceId of ['west_bank', 'east_bank', '', 'island_ref', 'late', undefined]) {
      const frame = await canvas.render({ kind: 'story', sessionId: right, revision: ++revision, time: 0,
        completed: true, targetId: 'inspect', referenceId, routeChoices: {} });
      assert.equal(frame.processId, east.processId);
      references[referenceId === '' ? 'blank' : referenceId ?? 'auto'] = [...frame.pixels.slice(0, 3)];
    }
    expectColor(references.west_bank, colors.red);
    expectColor(references.east_bank, colors.blue);
    expectColor(references.late, colors.blue);
    expectColor(references.island_ref, colors.purple);
    assert.notDeepEqual(references.blank, colors.green);
    assert.notDeepEqual(references.blank, references.east_bank);
    expectColor(references.auto, colors.red);
    await canvas.release(right);
    await assert.rejects(canvas.render(request(right, 'east', revision + 1)), /已关闭/);
    const next = canvas.start();
    const reused = await canvas.render(request(next, 'east'));
    assert.equal(reused.processId, east.processId);
    assert.equal(reused.revision, 1);
    assert.deepEqual(reused.pixels, east.pixels);
    await canvas.release(next);
    canvas.openProject();
    const newProject = canvas.start();
    const fresh = await canvas.render(request(newProject, 'west'));
    assert.notEqual(fresh.processId, reused.processId);
    assert.deepEqual(fresh.pixels, west.pixels);
    const embedded = await canvas.render({ sessionId: newProject, revision: 2, pageId: 'display', changes: [], states: {},
      preview: { stage: { nodeId: 'shore', lineId: 'letters' } } });
    const image = new PNG({ width: project.width, height: project.height });
    image.data.set(embedded.pixels);
    await fs.writeFile(path.join(output, 'embedded.png'), PNG.sync.write(image), { flag: 'wx' });
    expectColor([...embedded.pixels.slice(0, 3)], colors.red);
    const embeddedCenter = await particleCenter('embedded.png');
    assert.ok(Math.abs(embeddedCenter - .5) < .08, '演出窗口首帧未在预期位置显示文字粒子');
    return { left: west.processId, right: east.processId, afterClose: changed.processId, references, embeddedCenter,
      nextView: reused.processId, nextProject: fresh.processId };
  } finally {
    await canvas.stop();
  }
}

async function run(project: Project) {
  const { width, height } = project;
  const sessions = await simultaneousSessions(project);
  const signal = new AbortController().signal;
  const sessionId = randomUUID();
  const id = randomUUID();
  const story = compileGodotStory(project, { entryId: project.entryId, blueprintDebug: false }, id);
  assert.deepEqual(story.diagnostics, []);
  const started = performance.now();
  const canvas = await startCanvasProcess(resources, true, signal);
  const processStartupMs = Math.round(performance.now() - started);
  try {
    assert.equal(path.dirname(await fs.realpath(canvas.root)), scratch);
    assert.match(path.basename(canvas.root), /^vns-canvas-[0-9a-zA-Z]{6}$/);
    const session = await createGodotSession(undefined, undefined, { host: canvas.host, id });
    try {
      assert.equal(path.dirname(await fs.realpath(session.root)), canvas.root);
      assert.deepEqual(await session.prepare(resources, project, fixture, story, signal), []);
      const book = session.book.replaceAll('\\', '/');
      let revision = 0;
      let pid: number | undefined;
      const frames: Record<string, unknown>[] = [];
      type Options = Pick<GodotCanvasStoryRequest, 'visibility' | 'transitionAt' | 'completed' | 'draft'>;
      const draw = (targetId: string, lineId: string | undefined, time: number, route: ReturnType<typeof routeTo>, options?: Options) =>
        canvas.draw({ sessionId, revision: ++revision, kind: 'story', targetId, lineId, time }, { book, route, ...options }, width, height);

      async function sample(name: string, targetId: string, lineId: string | undefined, time: number, bank: 'west' | 'east' = 'east', options?: Options) {
        const route = routeTo(project, targetId, bank);
        const start = performance.now();
        const frame = await draw(targetId, lineId, time, route, options);
        const milliseconds = Math.round(performance.now() - start);
        assert.ok(frame.kind === 'story');
        assert.equal(frame.revision, revision);
        assert.equal(frame.pixels.length, width * height * 4);
        pid ??= frame.processId;
        assert.equal(frame.processId, pid, '拖帧或错误恢复后必须复用同一 Godot 进程');
        const image = new PNG({ width, height });
        image.data.set(frame.pixels);
        const file = name + '.png';
        await fs.writeFile(path.join(output, file), PNG.sync.write(image), { flag: 'wx' });
        const offset = (width * Math.floor(height / 5) + Math.floor(width / 5)) * 4;
        const rgb = [...image.data.subarray(offset, offset + 3)];
        const sha256 = createHash('sha256').update(frame.pixels).digest('hex');
        const result = { revision, targetId, lineId, time, route, options, file, rgb, sha256, milliseconds };
        frames.push(result);
        return result;
      }

      const west = await sample('west', 'join', 'merged', 0, 'west');
      assert.deepEqual(west.route.nodes, ['start', 'menu', 'west_bank', 'join']);
      expectColor(west.rgb, colors.red);
      const east = await sample('east-return', 'join', 'merged', 0);
      assert.deepEqual(east.route.nodes, ['start', 'menu', 'ferry', 'east_bank', 'back', 'join']);
      expectColor(east.rgb, colors.blue);
      const quay = await sample('cue-exit', 'quay', 'arrival', 0);
      assert.deepEqual(quay.route.cueExits, { [quay.route.nodes.indexOf('beacon')]: 'watch' });
      expectColor(quay.rgb, colors.green);

      const opening = await sample('chapter-start', 'chapter', 'heading', 0);
      const fading = await sample('chapter-enter', 'chapter', 'heading', .15);
      const title = await sample('chapter-visible', 'chapter', 'heading', .65);
      expectColor(opening.rgb, colors.green);
      assert.ok(opening.rgb[1] > fading.rgb[1] + 15 && fading.rgb[1] > title.rgb[1] + 15, '章节淡入应包含中间帧');
      assert.ok(title.rgb[2] > title.rgb[1] + 80, '等待章节未绘制紫色背景');

      const before = await sample('silent-before', 'silent', 'light', .05);
      const middle = await sample('silent-middle', 'silent', 'light', .5);
      const after = await sample('silent-after', 'silent', 'light', 1);
      expectColor(before.rgb, colors.green);
      expectColor(after.rgb, colors.red);
      assert.ok(before.rgb[0] + 35 < middle.rgb[0] && middle.rgb[0] + 35 < after.rgb[0], '静默演出的背景应在两种颜色之间溶解');
      assert.equal((await sample('silent-back', 'silent', 'light', .5)).sha256, middle.sha256);
      assert.equal((await sample('silent-repeat', 'silent', 'light', .5)).sha256, middle.sha256);
      const blank = await sample('outro', 'outro', 'depart', 0);
      expectColor(blank.rgb, colors.red);
      const typing = await sample('typing', 'outro', 'depart', 1);
      const full = await sample('complete', 'outro', 'depart', 0, 'east', { completed: true });
      assert.equal(new Set([blank.sha256, typing.sha256, full.sha256]).size, 3, '对白应按时钟逐字出现，静态定位显示全文');
      assert.equal((await sample('typed', 'outro', 'depart', 2.1)).sha256, full.sha256);
      const clean = await sample('no-interface', 'outro', 'depart', 1, 'east', { visibility: { interface: false } });
      assert.notEqual(clean.sha256, typing.sha256);
      expectColor(clean.rgb, colors.red);
      const hidden = await sample('no-background', 'outro', 'depart', 1, 'east', { visibility: { background: false } });
      assert.notDeepEqual(hidden.rgb, colors.red);
      await sample('menu', 'menu', undefined, 0);
      await sample('interaction', 'inspect', undefined, 0);
      const late = await sample('timeout', 'late', 'adrift', 0);
      assert.equal(late.route.decisions['inspect:0'], 'timeout');
      expectColor(late.rgb, colors.blue);
      const shore = await sample('hotspot', 'shore', 'instant', 0);
      assert.equal(shore.route.decisions['inspect:0'], 'hotspot:land');
      expectColor(shore.rgb, colors.green);
      const transition = (name: string, time: number) => sample(name, 'shore', 'light_up', time, 'east', { transitionAt: .25 });
      expectColor((await transition('transition-start', .25)).rgb, colors.red);
      const blend = await transition('transition-middle', .75);
      assert.ok(blend.rgb[0] > 60 && blend.rgb[2] > 90, '演出结束后应逐渐溶解到下一句');
      expectColor((await transition('transition-end', 1.25)).rgb, colors.blue);
      assert.equal((await transition('transition-back', .75)).sha256, blend.sha256);
      expectColor((await sample('after-transition', 'shore', 'morning', 0)).rgb, colors.blue);
      const staticHeading = await sample('chapter-static', 'chapter', 'heading', 1.5, 'east', { completed: true });
      assert.equal(staticHeading.sha256, title.sha256, '章节末尾静态定位应保留完整的标题');
      const isolated = await sample('chapter-hidden', 'chapter', 'heading', .65, 'east', { visibility: { interface: false } });
      expectColor(isolated.rgb, colors.green);
      const sign = await sample('group', 'shore', 'sign', .5);
      expectColor(sign.rgb, colors.green);
      const gesture = await sample('child-drag', 'shore', 'sign', .5, 'east', { draft: {
        kind: 'visual', rootId: 'panel', instanceId: 'marker', x: .78, y: .5, scaleX: .25, scaleY: .5, rotation: 42,
      } });
      expectColor(gesture.rgb, colors.blue);
      assert.equal((await sample('child-cancel', 'shore', 'sign', .5)).sha256, sign.sha256);
      for (const id of ['panel', 'marker']) {
        const hidden = await sample('hidden-' + id, 'shore', 'sign', .5, 'east', { visibility: { hiddenVisualObjects: [id] } });
        expectColor(hidden.rgb, colors.blue);
      }

      for (const [lineId, instanceId] of [['sparkles', 'sparks'], ['letters', 'letters'], ['image', 'image']]) {
        const normal = await sample(lineId, 'shore', lineId, .8);
        const initial = await particleCenter(normal.file);
        if (instanceId === 'letters') {
          const moved = await sample('letters-move', 'shore', lineId, .8, 'east', { draft: {
            kind: 'emission', rootId: instanceId, instanceId, x: .35, y: .1, width: .7, height: .6,
          } });
          assert.ok(Math.abs(await particleCenter(moved.file) - initial - .2) < .005);
        }
        const narrowed = await sample(lineId + '-emission', 'shore', lineId, .8, 'east', { draft: {
          kind: 'emission', rootId: instanceId, instanceId, x: .08, y: .12, width: .36, height: .45,
        } });
        assert.ok(Math.abs(await particleCenter(narrowed.file) - .26) < .08, instanceId + ' 粒子未移动到新区域');
        assert.equal((await sample(lineId + '-cancel', 'shore', lineId, .8)).sha256, normal.sha256);
      }

      // 目标和台词确实存在，但选择东岸时无法进入西岸。请求直接送到 Godot，避免在预览寻路阶段提前结束。
      const impossible = routeTo(project, 'west_bank', 'west');
      impossible.decisions['menu:0'] = 'east';
      let failure = '';
      await assert.rejects(draw('west_bank', 'sunset', 0, impossible), error => {
        assert.ok(error instanceof GodotCanvasStoryError);
        failure = error.message;
        return true;
      });
      const rejected = { revision, route: impossible, failure };
      const recovered = await sample('recovered', 'join', 'merged', 0, 'west');
      assert.equal(recovered.sha256, west.sha256, '错误恢复后的汇合点画面与第一次不同');
      await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ width, height, pid, processStartupMs, sessions, frames, rejected }, null, 2), { flag: 'wx' });
      console.log('Godot 剧情画布路线验收通过，成功取帧 ' + frames.length + ' 次，拒绝不可达路线后同一进程恢复。');
    } finally {
      await session.dispose();
    }
  } finally {
    await canvas.close();
    await assert.rejects(fs.stat(canvas.root), { code: 'ENOENT' });
  }
}

console.log(output);
const previous = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
await fs.mkdir(scratch);
try {
  Object.assign(process.env, { TEMP: scratch, TMP: scratch, TMPDIR: scratch });
  await run(await createFixture());
} finally {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  assert.equal(await fs.realpath(scratch), scratch);
  await fs.rm(scratch, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
}
