import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { isExtensionMediaPath } from '../src/core/extension-package';
import { planExtension, type ExtensionPlan } from '../src/core/extensions';
import { createProject, effectiveUiTheme, type Project, type UiComponent } from '../src/core/model';
import { exportExtension } from '../src/desktop/extension-export';
import { ExtensionLibrary, readExtensionFolder, verifyProjectExtensionMedia } from '../src/desktop/extension-library';
import { loadProject, saveProject } from '../src/desktop/project-store';
import { pythonLiteral } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { findScreenshot, preserveRenpyScreenshots } from './lib/text-typography';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (process.env.VNS_INSTALLED_EXE) throw new Error('外观扩展验收仅使用隔离的开发版游戏。');
const root = fileURLToPath(new URL('..', import.meta.url));
const sdk = process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime');
const parent = path.join(root, 'artifacts/extension-appearance-runtime');
await fs.mkdir(parent, { recursive: true });
const output = await fs.mkdtemp(path.join(parent, 'run-')), scratch = path.join(output, 'scratch');
const workRoot = path.join(scratch, 'recipient'), workFile = path.join(workRoot, 'project.vns.json');
const saveDir = path.join(scratch, 'saves'), previousSaves = process.env.RENPY_PATH_TO_SAVES;
const width = 1280, height = 720, slot = 'appearance_before_adoption';
const first = '渡口还有最后一盏灯。', second = '船票已经放回自己的行囊。';
type Rgb = readonly [number, number, number];
const sceneColor: Rgb = [90, 150, 210], skinColor: Rgb = [49, 189, 155], localColor: Rgb = [56, 68, 79];
const stages = ['original', 'height_only', 'adopted', 'opacity_only', 'restored', 'derived'] as const;
type Stage = typeof stages[number];
const runs: Record<string, unknown>[] = [], report: Record<string, unknown> = { status: 'running', runs };
const sha = (content: Buffer) => createHash('sha256').update(content).digest('hex');
const candidate = (plan: ExtensionPlan) => { assert.ok(plan.canApply && plan.candidate, plan.problems.join('；')); return plan.candidate; };

async function image(project: Project, directory: string, id: string, category: 'scene' | 'ui', pixelWidth: number, pixelHeight: number, color: Rgb) {
  const pixels = new PNG({ width: pixelWidth, height: pixelHeight });
  for (let offset = 0; offset < pixels.data.length; offset += 4) { pixels.data.set(color, offset); pixels.data[offset + 3] = 255; }
  const relative = `assets/${id}.png`;
  await fs.mkdir(path.join(directory, 'assets'), { recursive: true });
  await fs.writeFile(path.join(directory, relative), PNG.sync.write(pixels));
  project.assets.push({ id, name: id, kind: 'image', category, path: relative, width: pixelWidth, height: pixelHeight });
}

async function recipient(): Promise<Project> {
  const project = createProject('外观扩展接收方');
  project.id = 'qa_appearance_recipient'; project.width = width; project.height = height;
  project.playerDefaults = { fullscreen: false, windowSize: '1280x720', dialogueOpacity: 1 };
  project.ui.background = '#000000'; project.ui.dialogueHeight = .25; project.ui.dialogueOpacity = .8;
  project.ui.menuShortcutPage = 'pause'; project.ui.disabledPages = ['gallery'];
  project.ui.pages = { say: { showQuickMenu: false }, flowchart: { layout: 'custom', background: '#16202a' } };
  project.ui.flowStyles = [{ id: 'shared_look', name: '同名外观', style: { fontSize: 24, align: 'center', textColor: '#ffffff', background: '#38444f', hoverBackground: '#38444f', selectedBackground: '#38444f', captionParts: [{ fontSize: 24 }, { fontSize: 24 }] } }];
  project.variables.push({ id: 'appearance_mark', name: '行囊中的船票', type: 'number', initial: 0, persistent: false },
    { id: 'appearance_profile', name: '读过渡口故事', type: 'number', initial: 0, persistent: true });
  const sceneId = project.scenes[0].id;
  project.entryId = 'start';
  project.nodes = [
    { id: 'start', name: '开始', kind: 'start', sceneId, x: 0, y: 0, next: 'intro' },
    { id: 'intro', name: '第一段', kind: 'passage', sceneId, x: 200, y: 0, next: 'after', lines: [
      { id: 'ferry_first', text: first, actions: [{ kind: 'background', assetId: 'qa_scene', transition: 'none' }] },
      { id: 'ferry_last', text: second, actions: [] },
    ] },
    { id: 'after', name: '第二段', kind: 'passage', sceneId, x: 400, y: 0, next: 'end', lines: [{ id: 'after_line', text: '回到自己的故事。', actions: [] }] },
    { id: 'end', name: '结束', kind: 'end', sceneId, x: 600, y: 0 },
  ];
  const map: UiComponent = { id: 'qa_map', name: '接收方剧情图', kind: 'flowchart', page: 'flowchart', text: '', x: .08, y: .15, width: .8, height: .6,
    style: { fontSize: 24, background: '#38444f', textColor: '#ffffff' },
    list: { layout: 'flow', itemWidth: 360, itemHeight: 96, lockUnread: false, showProgress: false, confirmJump: false, flowShowControls: false, flowShowVerticalScrollbar: false,
      flowViewport: { x: 0, y: 0, width: 1, height: 1 }, flowContent: { mode: 'custom', custom: {
        entries: [{ nodeId: 'intro', name: '壹｜渡口', styleId: 'shared_look', action: 'inspect' }, { nodeId: 'after', name: '贰｜原有外观', styleId: 'shared_look', action: 'inspect' }],
        positions: { intro: { x: 40, y: 40 }, after: { x: 40, y: 200 } },
      } } } };
  project.ui.components = [map, { id: 'qa_close', name: '返回故事', kind: 'button', page: 'flowchart', text: '返回', action: 'return', x: .85, y: .9, width: .12, height: .065 }];
  await image(project, workRoot, 'qa_scene', 'scene', width, height, sceneColor);
  return project;
}

function runtimeCase(stage: Stage, dialogueHeight: number, imported: boolean) {
  const literal = pythonLiteral;
  return `${flowRuntimeTraceSource(output)}
init python:
    def qa_say_height():
        return renpy.render(renpy.get_widget("say", "window"), config.screen_width, config.screen_height, 0, 0).get_size()[1]
    def qa_flow_text(node):
        return renpy.get_widget("flowchart", "vn_component_qa_map_" + node + "_label").get_all_text()
    def qa_flow_align(node):
        return renpy.get_widget("flowchart", "vn_component_qa_map_" + node + "_label").style.text_align

testsuite global:
    before testcase:
        $ _test.timeout = 30
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
    teardown:
        exit

testcase appearance_${stage}:
    pause until screen "main_menu"
    assert eval persistent.vn_var_appearance_profile == ${stage === 'original' ? 0 : 73}
    click id "vn_main_start" pos (0.5, 0.5)
    pause until ${literal(first)}
    pause .5
    assert eval vn_current_line == "ferry_first" and vn_var_appearance_mark == 0
    assert eval qa_say_height() == ${Math.round(height * dialogueHeight)} and vn_preference_get("dialogueOpacity") == 1
    $ qa_trace("${stage}-dialogue", height=qa_say_height(), line=vn_current_line, playerOpacity=vn_preference_get("dialogueOpacity"))
    screenshot "dialogue.png"
    run VnUiMenu("flowchart")
    pause until screen "flowchart"
    pause .3
    assert eval qa_flow_align("intro") == ${imported ? '1.0' : '0.5'} and qa_flow_align("after") == 0.5
    assert eval "{size=${imported ? 18 : 24}}" in qa_flow_text("intro") and "{size=${imported ? 30 : 24}}" in qa_flow_text("intro")
    assert eval "{size=24}" in qa_flow_text("after") and "{size=30}" not in qa_flow_text("after")
${imported ? '    assert eval "{k=1.5}" in qa_flow_text("intro")\n' : ''}    $ qa_trace("${stage}-flow", first=qa_flow_text("intro"), second=qa_flow_text("after"), firstAlign=qa_flow_align("intro"), secondAlign=qa_flow_align("after"))
    screenshot "flowchart.png"
    click id "vn_component_qa_close"
    pause until ${literal(first)}
    keysym "K_ESCAPE"
    pause until screen "pause_menu"
    assert eval renpy.get_screen("pause_menu") is not None and renpy.get_screen("preferences") is None
    keysym "K_ESCAPE"
    pause until ${literal(first)}
${stage === 'original' ? `    $ persistent.vn_var_appearance_profile = 73
    $ renpy.save_persistent()
    $ vn_var_appearance_mark = 81
    advance until ${literal(second)}
    run FileSave(${literal(slot)}, confirm=False, slot=True)` : `    assert eval renpy.can_load(${literal(slot)})
    run FileLoad(${literal(slot)}, confirm=False, slot=True)
    pause until ${literal(second)}`}
    assert eval vn_current_line == "ferry_last" and vn_var_appearance_mark == 81 and persistent.vn_var_appearance_profile == 73
    assert eval qa_say_height() == ${Math.round(height * dialogueHeight)}
    $ qa_trace("${stage}-save", slot=${literal(slot)}, filename=${literal(slot)} + renpy.savegame_suffix, savedir=config.savedir, line=vn_current_line, mark=vn_var_appearance_mark, profile=persistent.vn_var_appearance_profile)
`;
}

function sample(image: PNG, column: number, row: number): number[] {
  const offset = (Math.min(image.height - 1, Math.floor(row * image.height)) * image.width + Math.min(image.width - 1, Math.floor(column * image.width))) * 4;
  return Array.from(image.data.subarray(offset, offset + 3));
}

function colorCount(image: PNG, color: Rgb) {
  let count = 0;
  for (let offset = 0; offset < image.data.length; offset += 4) if (color.every((value, channel) => Math.abs(image.data[offset + channel] - value) <= 3)) count++;
  return count;
}

async function play(project: Project, stage: Stage, dialogueHeight: number, opacity: number, imported: boolean) {
  const game = path.join(scratch, stage), captures = path.join(output, 'screenshots', stage);
  const run: Record<string, unknown> = { stage, expectedHeight: dialogueHeight, expectedOpacity: opacity, importedStyle: imported }; runs.push(run);
  const built = await buildProject({ project, projectDir: workRoot, sdkRoot: sdk, outputDir: game, development: true });
  await fs.writeFile(path.join(output, stage + '-build.log'), built.log + '\n' + JSON.stringify(built.diagnostics));
  assert.ok(built.ok, `生成 ${stage} 失败：${built.log.slice(-3000)} ${JSON.stringify(built.diagnostics)}`);
  const tests = runtimeCase(stage, dialogueHeight, imported);
  await fs.writeFile(path.join(output, stage + '-testcases.rpy'), tests);
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
  try {
    const native = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saveDir, timeoutMs: 120_000 });
    await fs.writeFile(path.join(output, stage + '-runtime.log'), native.log);
    recordFlowNativeResult(run, tests, native, 1);
  } finally { await preserveRenpyScreenshots(game, captures); }
  const dialogueFile = await findScreenshot(captures, 'dialogue.png'), flowFile = await findScreenshot(captures, 'flowchart.png');
  assert.ok(dialogueFile && flowFile, '游戏未保存对白与流程图画面');
  const dialogue = PNG.sync.read(await fs.readFile(dialogueFile)), flow = PNG.sync.read(await fs.readFile(flowFile));
  const outside = sample(dialogue, .9, .2), inside = sample(dialogue, .9, .9);
  const alpha = Math.round(opacity * 255) / 255, expectedColor = sceneColor.map(value => Math.round(value * (1 - alpha)));
  assert.ok(outside.every((value, channel) => Math.abs(value - sceneColor[channel]) <= 3), `场景背景未实际显示：${outside}`);
  assert.ok(inside.every((value, channel) => Math.abs(value - expectedColor[channel]) <= 4), `对白框透明度不符：${inside}，预期 ${expectedColor}`);
  let top = -1;
  for (let row = Math.floor(dialogue.height * .3); row < dialogue.height; row++) {
    if (sample(dialogue, .9, row / dialogue.height).some((value, channel) => Math.abs(value - sceneColor[channel]) > 10)) { top = row; break; }
  }
  assert.ok(Math.abs(top - dialogue.height * (1 - dialogueHeight)) <= 2, `对白框可见顶边不符：${top}`);
  const importedPixels = colorCount(flow, skinColor), localPixels = colorCount(flow, localColor);
  assert.ok(imported ? importedPixels > 5000 : importedPixels === 0, `流程图皮肤实拍不符：${importedPixels}`);
  assert.ok(localPixels > 5000, '另一节点的原有外观未保留');
  run.pixels = { dialogueTop: top, outside, inside, expectedColor, importedPixels, localPixels };
  console.log('通过真实游戏：' + stage);
}

try {
  await fs.mkdir(scratch); await isolateRenpySaves(scratch);
  const authorRoot = path.join(scratch, 'author'), author = createProject('自制外观扩展');
  author.width = width; author.height = height; author.ui.dialogueHeight = .45; author.ui.dialogueOpacity = .3;
  author.ui.background = '#fe1122';
  author.nodes.find(node => node.kind === 'passage')!.lines[0].text = '不应随外观分享的来源剧情。';
  author.chapters[0].flowchart = { name: '来源作品的分配', styleId: 'shared_look' };
  author.variables.push({ id: 'author_private', name: '来源作品变量', type: 'number', initial: 19, persistent: false });
  await image(author, authorRoot, 'skin', 'ui', 360, 96, skinColor);
  await image(author, authorRoot, 'unrelated', 'scene', 16, 16, sceneColor);
  author.ui.flowStyles = [{ id: 'shared_look', name: '同名外观', skin: { idle: 'skin', hover: 'skin', pressed: 'skin', selected: 'skin', disabled: 'skin', fit: 'stretch', brightness: { idle: 1, hover: 1, pressed: 1, selected: 1, disabled: 1 } },
    style: { fontSize: 30, textColor: '#ffffff', align: 'right', letterSpacing: 1.5, background: '#9f277d', captionParts: [{ fontSize: 18 }, { fontSize: 30 }] } }];
  const packageRoot = path.join(scratch, 'packages'); await fs.mkdir(packageRoot);
  const folder = await exportExtension(author, authorRoot, packageRoot, { pages: [], blueprints: [], themes: ['dialogueHeight', 'dialogueOpacity'], flowStyles: ['shared_look'] },
    { id: 'verification.appearance', name: '对白度量与节点外观', version: '1.0.0', author: '本机验收', license: '验收自制内容' });
  const source = await readExtensionFolder(folder), packageId = source.manifest.id;
  const heightId = source.manifest.provides.find(item => item.kind === 'theme' && item.slot === 'dialogueHeight')?.id;
  const opacityId = source.manifest.provides.find(item => item.kind === 'theme' && item.slot === 'dialogueOpacity')?.id;
  const styleId = source.manifest.provides.find(item => item.kind === 'flowStyle')?.id;
  assert.ok(heightId && opacityId && styleId); assert.equal(source.manifest.provides.length, 3);
  assert.deepEqual(source.manifest.bindings, []); assert.equal(source.manifest.files.length, 1);
  assert.deepEqual(source.project.assets.map(asset => asset.id), ['skin']);
  assert.deepEqual(source.project.nodes.flatMap(node => node.kind === 'passage' ? node.lines.map(line => line.text) : []), ['']);
  assert.deepEqual(source.project.variables, []); assert.deepEqual(source.project.characters, []); assert.deepEqual(source.project.blueprints, []);
  assert.deepEqual(source.project.ui.components, []); assert.equal(source.project.ui.flowStyles?.length, 1);
  assert.equal(source.project.ui.background, createProject().ui.background);
  assert.ok(source.project.chapters.every(chapter => chapter.flowchart === undefined));
  report.offered = source.manifest.provides; report.media = source.manifest.files;
  report.scope = '完全自制素材；验证原生对白框的实际高度与透明度、节点外观的显式分配、派生方案覆盖及旧存档。不改变自制对白控件的几何尺寸。';

  const original = (await saveProject(workFile, await recipient())).project;
  await play(original, 'original', .25, .8, false);
  const saveTrace = JSON.parse(await fs.readFile(path.join(output, 'traces/original-save.json'), 'utf8')).values;
  assert.equal(path.resolve(saveTrace.savedir), path.resolve(saveDir)); assert.equal(path.basename(saveTrace.filename), saveTrace.filename);
  assert.ok(saveTrace.filename.startsWith(slot) && saveTrace.filename.endsWith('.save'));
  const saveDigest = async () => sha(await fs.readFile(path.join(saveDir, saveTrace.filename)));
  const originalDigest = await saveDigest();
  const library = new ExtensionLibrary(path.join(scratch, 'library'), path.join(scratch, 'no-bundled'));
  const local = await library.add(path.join(folder, 'extension.vns.json'));
  let work = candidate(planExtension(original, { kind: 'install', packageId }, await library.source(local.id, local.version)));
  const placed = work.extensions!.installed.find(entry => entry.id === packageId)!.idMap;
  assert.notEqual(placed[styleId], 'shared_look');
  assert.deepEqual(work.ui.flowStyles?.find(style => style.id === 'shared_look'), original.ui.flowStyles![0]);
  assert.equal(work.ui.flowStyles?.length, 2); assert.deepEqual(work.ui.components, original.ui.components);
  assert.equal(work.ui.dialogueHeight, .25); assert.equal(work.ui.dialogueOpacity, .8);
  const media = new Set(work.assets.filter(asset => isExtensionMediaPath(asset.path)).map(asset => asset.path));
  assert.equal(media.size, 1); await library.prepare(local, workRoot, media); await verifyProjectExtensionMedia(workRoot, media);
  const transition = async (kind: 'adopt' | 'restore', resourceId: string) => {
    const components = structuredClone(work.ui.components), styles = structuredClone(work.ui.flowStyles);
    await saveProject(workFile, candidate(planExtension(work, { kind, packageId, resourceId })));
    work = (await loadProject(workFile)).project;
    assert.deepEqual(work.nodes, original.nodes); assert.deepEqual(work.variables, original.variables);
    assert.deepEqual(work.ui.components, components); assert.deepEqual(work.ui.flowStyles, styles);
    assert.equal(work.ui.menuShortcutPage, original.ui.menuShortcutPage); assert.deepEqual(work.ui.disabledPages, original.ui.disabledPages);
    assert.equal(await saveDigest(), originalDigest, '原存档文件不应被扩展操作改写');
  };
  await transition('adopt', heightId); assert.equal(work.ui.dialogueOpacity, .8);
  await play(work, 'height_only', .45, .8, false);
  await transition('adopt', opacityId);
  const map = work.ui.components.find(component => component.id === 'qa_map')!;
  map.list!.flowContent!.custom!.entries[0].styleId = placed[styleId];
  await saveProject(workFile, work); work = (await loadProject(workFile)).project;
  await play(work, 'adopted', .45, .3, true);
  await transition('restore', heightId); assert.equal(work.ui.dialogueOpacity, .3);
  await play(work, 'opacity_only', .25, .3, true);
  await transition('restore', opacityId);
  const removal = planExtension(work, { kind: 'remove', packageId });
  assert.equal(removal.canApply, false, '仍被作品节点使用的外观不能被删除');
  assert.match(removal.problems.join('；'), /节点外观预设仍被/);
  report.referencedRemoval = removal.problems;
  await play(work, 'restored', .25, .8, true);
  work.ui.instances = [{ id: 'qa_derived', name: '自己的界面方案', components: [], parameters: { dialogueHeight: .35, dialogueOpacity: .5 } }];
  work.ui.activeInstanceId = 'qa_derived';
  await transition('adopt', heightId); await transition('adopt', opacityId);
  assert.equal(work.ui.dialogueHeight, .45); assert.equal(work.ui.dialogueOpacity, .3);
  assert.equal(effectiveUiTheme(work.ui).dialogueHeight, .35); assert.equal(effectiveUiTheme(work.ui).dialogueOpacity, .5);
  await play(work, 'derived', .35, .5, true);
  const detached = candidate(planExtension(work, { kind: 'detach', packageId }));
  assert.deepEqual(detached.ui.flowStyles, work.ui.flowStyles); assert.deepEqual(detached.ui.components, work.ui.components);
  assert.equal(detached.ui.dialogueHeight, .45); assert.equal(detached.ui.dialogueOpacity, .3);
  assert.equal(await saveDigest(), originalDigest);
  report.save = { slot, filename: saveTrace.filename, sha256: originalDigest, restoredProgress: 81, restoredProfile: 73 };
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack ?? error.message : String(error);
  console.error(report.error); process.exitCode = 1;
} finally {
  if (previousSaves === undefined) delete process.env.RENPY_PATH_TO_SAVES; else process.env.RENPY_PATH_TO_SAVES = previousSaves;
  try { const cleanup = await cleanVerificationDirectories(output, ['scratch']); report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []); }
  catch (error) { report.status = 'failed'; report.cleanupError = String(error); process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(path.join(output, 'report.json'));
}
