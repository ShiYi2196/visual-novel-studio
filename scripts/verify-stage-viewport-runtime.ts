import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createProject, type StageAction } from '../src/core/model';
import { setStageViewport } from '../src/core/stage-viewport';
import { pythonLiteral } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { writeTestTone } from './lib/test-tone';
import { addStageInteractionCase, stageViewportInteractionCase } from './lib/stage-viewport-interaction-case';
import { findScreenshot, preserveRenpyScreenshots } from './lib/text-typography';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = fileURLToPath(new URL('..', import.meta.url));
const output = path.join(root, 'artifacts/stage-viewport-2026-11-25/runtime', `${new Date().toISOString().replaceAll(':', '-')}-${randomUUID().slice(0, 8)}`);
const scratch = path.join(output, 'scratch');
const sdk = process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime');
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const layouts = ['fullscreen', 'contain', 'cover'] as const;
type Layout = typeof layouts[number];
type Rgb = readonly [number, number, number];
const stripes: readonly Rgb[] = [[34, 96, 192], [87, 150, 43], [168, 61, 112], [194, 105, 39]];
const portraits = { first: [19, 223, 154], second: [250, 214, 24] } as const;
const mark: Rgb = [230, 16, 248];
const width = 1280, height = 720;
const phrases = { first: '渡口还有一盏灯。', second: '河面传来了桨声。', left: '我们去了渡口。', right: '我们回到路口。', joined: '两条路在这里汇合。' } as const;
const reports: Partial<Record<Layout, Record<string, unknown>>> = {};
const report: Record<string, unknown> = { status: 'running', sdk, layouts: reports };

async function fixture(directory: string) {
  const project = createProject('演出区域游戏验收');
  project.id = 'stage_viewport_qa';
  project.playerDefaults = { fullscreen: false, windowSize: '1280x720' };
  project.ui.dialogueHeight = .13;
  await fs.mkdir(path.join(directory, 'assets'), { recursive: true });
  const image = async (id: string, category: 'scene' | 'portrait' | 'ui', pixelWidth: number, pixelHeight: number, color: (column: number) => Rgb) => {
    const pixel = new PNG({ width: pixelWidth, height: pixelHeight });
    for (let row = 0; row < pixelHeight; row++) for (let column = 0; column < pixelWidth; column++) {
      const offset = (row * pixelWidth + column) * 4;
      pixel.data.set(color(column), offset); pixel.data[offset + 3] = 255;
    }
    const relative = `assets/${id}.png`;
    await fs.writeFile(path.join(directory, relative), PNG.sync.write(pixel));
    project.assets.push({ id, name: id, kind: 'image', category, path: relative, width: pixelWidth, height: pixelHeight });
  };
  await image('stripes', 'scene', width, height, column => stripes[Math.floor(column / 320)]);
  await image('portrait_first', 'portrait', 128, 96, () => portraits.first);
  await image('portrait_second', 'portrait', 128, 96, () => portraits.second);
  await image('marker_texture', 'ui', 80, 45, () => mark);
  await writeTestTone(path.join(directory, 'assets/voice.wav'), .45);
  project.assets.push({ id: 'voice', name: '测试语音', kind: 'audio', category: 'voice', path: 'assets/voice.wav' });
  project.ui.components.push({ id: 'ui_mark', name: '界面坐标标记', page: 'say', kind: 'image', text: '', assetId: 'marker_texture', x: .875, y: .0625, width: .0625, height: .0625 });
  project.variables.push({ id: 'shows', name: '立绘演出次数', type: 'number', initial: 0, persistent: false });
  const graph = createBlueprintGraph('function', '记录立绘演出次数');
  const read = blueprintNodeDefaults('getVariable'), add = blueprintNodeDefaults('math'), write = blueprintNodeDefaults('setVariable');
  read.properties.variableId = write.properties.variableId = 'shows';
  add.properties.b = 1; write.properties.value = 0;
  graph.nodes.push(read, add, write); project.blueprints.push(graph);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', write.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, read.id, 'value', add.id, 'a'), undefined);
  assert.equal(connectBlueprintPins(graph, add.id, 'result', write.id, 'value'), undefined);
  project.characters.push({ id: 'hero', name: '行人', color: '#ffffff', blueprintId: graph.id, expressions: [
    { id: 'face_first', name: '微笑', assetId: 'portrait_first' }, { id: 'face_second', name: '抬头', assetId: 'portrait_second' },
  ] });
  const show = (expression: string): StageAction => ({ kind: 'show', characterId: 'hero', expressionId: 'face_' + expression, instanceId: 'guest', lifetime: 'persistent', x: .5, y: .5, scale: 1, layer: 10, transition: 'none' });
  const base = (id: string) => ({ id, name: id, sceneId: project.scenes[0].id, x: 0, y: 0 });
  const say = (id: 'left' | 'right' | 'joined') => ({ id: 'line_' + id, text: phrases[id], actions: [] });
  project.entryId = 'start';
  project.nodes = [
    { ...base('start'), kind: 'start', next: 'opening' },
    { ...base('opening'), kind: 'passage', next: 'fork', lines: [
      { id: 'first', text: phrases.first, speakerId: 'hero', voiceId: 'voice', actions: [{ kind: 'background', assetId: 'stripes', transition: 'none' }, show('first')] },
      { id: 'second', text: phrases.second, speakerId: 'hero', actions: [show('second')] },
    ] },
    { ...base('fork'), kind: 'choice', prompt: '', choices: [{ id: 'to_left', text: '向渡口走', target: 'left' }, { id: 'to_right', text: '往路口走', target: 'right' }] },
    { ...base('left'), kind: 'passage', next: 'joined', lines: [say('left')] },
    { ...base('right'), kind: 'passage', next: 'joined', lines: [say('right')] },
    { ...base('joined'), kind: 'passage', next: 'end', lines: [say('joined')] },
    { ...base('end'), kind: 'end' },
  ];
  addStageInteractionCase(project);
  return project;
}

function testSource(layout: Layout, evidence: string) {
  const state = (expression: 'first' | 'second') => `    assert eval vn_current_line == "${expression}" and vn_current_speaker == "hero"
    assert eval vn_var_shows == ${expression === 'first' ? 1 : 2} and len(vn_actor_instances) == 1
    assert eval renpy.showing("vn_background_stripes") and renpy.showing("vn_instance_guest") and vn_actor_instances["vn_instance_guest"]["expressionId"] == "face_${expression}"
    assert eval renpy.get_widget("say", "vn_component_ui_mark") is not None`;
  const branch = (side: 'left' | 'right', index: number) => {
    const restore = layout === 'contain' && side === 'right';
    return `testcase viewport_${side}:
    pause until screen "main_menu"
    $ qa_voice.count = 0
    click id "vn_main_start" pos (0.5, 0.5)
    pause until ${pythonLiteral(phrases.first)}
${state('first')}
    pause .2
    assert eval qa_voice.count == 1
${side === 'left' ? '    screenshot "first.png"\n' : ''}${restore ? '    run FileSave("stage_restore", confirm=False, slot=True)\n    assert eval renpy.can_load("stage_restore")\n' : ''}    advance until ${pythonLiteral(phrases.second)}
${state('second')}
    assert eval qa_voice.count == 1
${side === 'left' ? '    screenshot "second.png"\n' : ''}${restore ? `    run FileLoad("stage_restore", confirm=False, slot=True)
    pause until ${pythonLiteral(phrases.first)}
${state('first')}
    screenshot "loaded.png"
    advance until ${pythonLiteral(phrases.second)}
${state('second')}
    run Rollback() until ${pythonLiteral(phrases.first)}
${state('first')}
    screenshot "rolled-back.png"
    advance until ${pythonLiteral(phrases.second)}
${state('second')}
` : ''}    advance until screen "choice"
    assert eval vn_current_node == "fork" and vn_var_shows == 2
    screenshot "choices-${side}.png"
    run Function(qa_choose, ${index}, "${side}", _update_screens=False)
    pause until ${pythonLiteral(phrases[side])}
    assert eval vn_current_node == "${side}" and vn_current_line == "line_${side}" and vn_var_shows == 2
    advance until ${pythonLiteral(phrases.joined)}
    assert eval vn_current_node == "joined" and vn_current_line == "line_joined" and vn_var_shows == 2
    advance until screen "main_menu"
`;
  };
  return `${flowRuntimeTraceSource(evidence)}
init -999 python:
    import renpy as _stage_qa_engine
    _stage_qa_engine.safe_mode_checked = True

init python:
    def qa_voice(event, info, **kwargs):
        if event == "play" and info.filename == "assets/voice.wav":
            qa_voice.count += 1
    qa_voice.count = 0
    config.voice_callbacks.append(qa_voice)

    def qa_choose(index, branch):
        button = renpy.get_widget("choice", "vn_native_choice_%d" % index)
        if button is None or renpy.test.testfocus.focus_from_displayable(button) is None:
            raise AssertionError("选项不存在或没有实际可点击的区域：%s" % branch)
        center = renpy.test.testfocus.find_position(button, (0.5, 0.5))
        qa_trace(branch, center=center, shows=vn_var_shows, actors=len(vn_actor_instances), voiceStarts=qa_voice.count)
        renpy.test.testmouse.click_mouse(1, *center)

testsuite global:
    before testcase:
        $ _test.timeout = 25
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
    teardown:
        exit

${branch('left', 0)}
${branch('right', 1)}${layout === 'cover' ? stageViewportInteractionCase(evidence) : ''}`;
}

const expected = {
  fullscreen: { boundaries: [0, 320, 640, 960, 1280], top: 0, bottom: 720, portrait: [576, 264, 704, 360] },
  contain: { boundaries: [160, 280, 400, 520, 640], top: 180, bottom: 450, portrait: [376, 279, 424, 315] },
  cover: { boundaries: [160, 200, 400, 600, 640], top: 90, bottom: 540, portrait: [360, 255, 440, 315] },
};

async function checkPixels(layout: Layout, screenshots: string, filename: string, expression: keyof typeof portraits) {
  const file = await findScreenshot(screenshots, filename);
  assert.ok(file, `缺少截图：${layout}/${filename}`);
  const image = PNG.sync.read(await fs.readFile(file));
  const target = expected[layout];
  const scaleX = image.width / width, scaleY = image.height / height;
  assert.ok(scaleX > .2 && Math.abs(scaleX - scaleY) < .02, `截图尺寸不符合画幅：${image.width} × ${image.height}`);
  const near = (color: Rgb, offset: number) => Math.abs(image.data[offset] - color[0]) <= 10 && Math.abs(image.data[offset + 1] - color[1]) <= 10 && Math.abs(image.data[offset + 2] - color[2]) <= 10;
  const scope = `${layout}/${filename}`;
  const check = (column: number, row: number, color?: Rgb) => {
    const offset = (Math.floor(row * scaleY) * image.width + Math.floor(column * scaleX)) * 4;
    const match = color ? near(color, offset) : ![...stripes, ...Object.values(portraits)].some(candidate => near(candidate, offset));
    assert.ok(match, `${scope} (${column},${row}) 实际 ${image.data.subarray(offset, offset + 3).join(',')}；期望 ${color?.join(',') ?? '舞台之外'}`);
  };
  for (let index = 0; index < 4; index++) {
    check(target.boundaries[index] + 5, 210, stripes[index]);
    check(target.boundaries[index + 1] - 5, 210, stripes[index]);
  }
  check(target.boundaries[0] + 16, target.top + 5, stripes[0]);
  check(target.boundaries[0] + 16, Math.min(target.bottom - 5, 550), stripes[0]);
  if (layout !== 'fullscreen') {
    for (const row of [100, 210, 435, 520]) {
      check(155, row); check(645, row); check(45, row); check(790, row);
    }
    check(180, target.top - 5); check(180, target.bottom + 5);
    if (layout === 'contain') { check(400, 100); check(400, 530); }
  }
  const bounds = (color: Rgb, box: number[]) => {
    let left = image.width, right = -1, top = image.height, bottom = -1;
    for (let row = 0; row < image.height; row++) for (let column = 0; column < image.width; column++) {
      if (!near(color, (row * image.width + column) * 4)) continue;
      left = Math.min(left, column); right = Math.max(right, column); top = Math.min(top, row); bottom = Math.max(bottom, row);
    }
    assert.ok(right >= left && bottom >= top, `${scope} 找不到颜色 ${color.join(',')}`);
    const actual = [left / scaleX, top / scaleY, (right + 1) / scaleX, (bottom + 1) / scaleY];
    const tolerance = Math.max(2, 2 / Math.min(scaleX, scaleY));
    assert.ok(actual.every((value, index) => Math.abs(value - box[index]) <= tolerance), `${scope} 颜色 ${color} 范围 ${actual}，期望 ${box}`);
    return actual;
  };
  return { file: filename, width: image.width, height: image.height, portrait: bounds(portraits[expression], target.portrait), uiMark: bounds(mark, [1120, 45, 1200, 90]) };
}

const choiceCenters: Record<string, number[]> = {};
async function runLayout(layout: Layout, source: Awaited<ReturnType<typeof fixture>>, projectDir: string) {
  const project = structuredClone(source);
  if (layout !== 'fullscreen') setStageViewport(project, { x: .125, y: .125, width: .375, height: .625, fit: layout });
  assert.equal(project.schemaVersion, layout === 'fullscreen' ? 1 : 5);
  const evidence = path.join(output, layout), game = path.join(scratch, layout, 'game');
  const info: Record<string, unknown> = { status: 'running', schemaVersion: project.schemaVersion };
  reports[layout] = info;
  await fs.mkdir(evidence, { recursive: true });
  const tests = testSource(layout, evidence);
  await fs.writeFile(path.join(evidence, 'testcases.rpy'), tests);
  const screenshots = path.join(evidence, 'screenshots');
  try {
    const build = await buildProject({ project, projectDir, sdkRoot: sdk, outputDir: game, development: true });
    const buildLog = `${build.log}\n${JSON.stringify(build.diagnostics, null, 2)}`;
    await fs.writeFile(path.join(evidence, 'build.log'), buildLog);
    assert.ok(build.ok, buildLog);
    await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
    const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: path.join(scratch, layout, 'saves'), timeoutMs: 160_000, env: { RENPY_RENDERER: 'gl2' } });
    await fs.writeFile(path.join(evidence, 'runtime.log'), result.log);
    recordFlowNativeResult(info, tests, result, layout === 'cover' ? 3 : 2);
  } finally {
    await preserveRenpyScreenshots(game, screenshots);
    for (const relative of ['log.txt', 'traceback.txt', 'errors.txt', 'test-report.html']) {
      const file = path.join(game, relative);
      if (await fs.stat(file).then(stat => stat.isFile()).catch(() => false)) await fs.copyFile(file, path.join(evidence, relative));
    }
  }
  const samples = [await checkPixels(layout, screenshots, 'first.png', 'first'), await checkPixels(layout, screenshots, 'second.png', 'second')];
  if (layout === 'contain') for (const file of ['loaded.png', 'rolled-back.png']) samples.push(await checkPixels(layout, screenshots, file, 'first'));
  const choices: Record<string, unknown> = {};
  for (const side of ['left', 'right']) {
    assert.ok(await findScreenshot(screenshots, `choices-${side}.png`));
    const { values } = JSON.parse(await fs.readFile(path.join(evidence, 'traces', side + '.json'), 'utf8'));
    assert.equal(values.shows, 2); assert.equal(values.actors, 1);
    if (!(layout === 'contain' && side === 'right')) assert.equal(values.voiceStarts, 1);
    assert.ok(Array.isArray(values.center) && values.center.length === 2 && values.center.every(Number.isFinite));
    if (layout === 'fullscreen') choiceCenters[side] = values.center;
    else assert.deepEqual(values.center, choiceCenters[side], `演出区域不应改变选项 ${side} 的真实点击位置`);
    choices[side] = values;
  }
  assert.notDeepEqual(choiceCenters.left, choiceCenters.right);
  if (layout === 'cover') {
    const { values } = JSON.parse(await fs.readFile(path.join(evidence, 'traces/edge-transition.json'), 'utf8'));
    const proof = ['partial-hotspot.png', 'visible-bag-open.png'];
    for (const file of proof) assert.ok(await findScreenshot(screenshots, file));
    assert.ok((await fs.stat(path.join(evidence, 'transition-solid-hold.png'))).size > 0);
    info.hotspotAndTransition = { calls: values.calls, frames: values.frames.length, screenshots: [...proof, 'transition-solid-hold.png'] };
  }
  Object.assign(info, { status: 'passed', pixels: samples, choices });
  console.log(`${layout}: 2 条剧情分支${layout === 'cover' ? '及裁切热区与转场用例' : ''}通过，已核对 ${samples.length} 张舞台状态截图。`);
}

await fs.mkdir(output, { recursive: true });
try {
  await isolateRenpySaves(scratch);
  const projectDir = path.join(scratch, 'source');
  const source = await fixture(projectDir);
  for (const layout of layouts) {
    try { await runLayout(layout, source, projectDir); }
    catch (error) { if (reports[layout]) reports[layout]!.status = 'failed'; throw error; }
  }
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack ?? error.message : String(error);
  console.error(report.error); process.exitCode = 1;
} finally {
  if (previousSaves === undefined) delete process.env.RENPY_PATH_TO_SAVES;
  else process.env.RENPY_PATH_TO_SAVES = previousSaves;
  const cleanup = await cleanVerificationDirectories(output, ['scratch']);
  report.cleanup = cleanup;
  if (cleanup.errors.length) { report.status = 'failed'; process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(path.join(output, 'report.json'));
}
