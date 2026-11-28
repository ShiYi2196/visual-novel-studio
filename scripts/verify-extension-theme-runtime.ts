import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { isExtensionMediaPath } from '../src/core/extension-package';
import { planExtension, type ExtensionPlan } from '../src/core/extensions';
import { createProject, type Project } from '../src/core/model';
import { exportExtension } from '../src/desktop/extension-export';
import { ExtensionLibrary, readExtensionFolder, verifyProjectExtensionMedia } from '../src/desktop/extension-library';
import { assetSourcePath, loadProject, parseProject, saveProject } from '../src/desktop/project-store';
import { pythonLiteral } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { findScreenshot, preserveRenpyScreenshots } from './lib/text-typography';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (process.env.VNS_INSTALLED_EXE) throw new Error('主题扩展验收仅使用隔离的开发版游戏。');
const root = fileURLToPath(new URL('..', import.meta.url)), templateRoot = path.join(root, 'resources/templates/aihong');
const sdk = process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime');
const parent = path.join(root, 'artifacts/extension-theme-runtime');
await fs.mkdir(parent, { recursive: true });
const output = await fs.mkdtemp(path.join(parent, 'run-')), scratch = path.join(output, 'scratch');
const saveDir = path.join(scratch, 'saves'), workRoot = path.join(scratch, 'recipient'), workFile = path.join(workRoot, 'project.vns.json');
const previousSaves = process.env.RENPY_PATH_TO_SAVES, slot = 'theme_before_adoption';
const first = '渡口还有最后一盏灯。', second = '船票已经放回自己的行囊。';
const sha = (content: Buffer) => createHash('sha256').update(content).digest('hex');
const runs: Record<string, unknown>[] = [], report: Record<string, unknown> = { status: 'running', runs };
const candidate = (plan: ExtensionPlan) => { assert.ok(plan.canApply && plan.candidate, plan.problems.join('；')); return plan.candidate; };
const stages = ['original', 'adopted', 'only_indicator', 'restored'] as const;
type Stage = typeof stages[number];

function recipient(): Project {
  const project = createProject('收取主题的渡口故事');
  project.id = 'qa_extension_theme_recipient';
  project.ui.menuShortcutPage = 'pause'; project.ui.disabledPages = ['gallery'];
  project.ui.pages = { say: { showQuickMenu: false } };
  project.variables.push({ id: 'theme_mark', name: '行囊中的船票', type: 'number', initial: 0, persistent: false },
    { id: 'theme_profile', name: '读过渡口故事', type: 'number', initial: 0, persistent: true });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [{ id: 'ferry_first', text: first, actions: [] }, { id: 'ferry_last', text: second, actions: [] }];
  return project;
}

function withoutOfferedFields(project: Project) {
  const { menuMusicId, menuMusicFade, continueIndicatorId, continueIndicatorWidth, ...ui } = project.ui;
  return ui;
}

function runtimeCase(stage: Stage, music: string | null, fade: number, indicator: string | null) {
  const literal = pythonLiteral;
  return `${flowRuntimeTraceSource(output)}
init python:
    def qa_visible_ctc():
        text = renpy.get_widget("say", "what")
        if text is None:
            return None
        def filenames(displayable):
            found = []
            filename = getattr(displayable, "filename", None)
            if isinstance(filename, str):
                found.append(filename)
            for child in displayable.visit():
                if child is not None:
                    found.extend(filenames(child))
            return found
        return sorted(set(name for holder in text.visit() if isinstance(holder, renpy.character.CTCPauseHolder) for name in filenames(holder)))

testsuite global:
    before testcase:
        $ _test.timeout = 30
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
    teardown:
        exit

testcase theme_${stage}:
    pause until screen "main_menu"
    pause .3
    $ qa_trace("${stage}-title", playing=renpy.music.get_playing(channel="music"), configured=vn_main_menu_music, fade=vn_main_menu_music_fadein, profile=persistent.vn_var_theme_profile)
    assert eval renpy.music.get_playing(channel="music") == ${literal(music)} and vn_main_menu_music_fadein == ${literal(fade)}
    assert eval persistent.vn_var_theme_profile == ${stage === 'original' ? 0 : 73}
    click id "vn_main_start" pos (0.5, 0.5)
    pause until ${literal(first)}
    pause .8
    $ qa_trace("${stage}-line", drawn=qa_visible_ctc(), line=vn_current_line)
    assert eval qa_visible_ctc() == ${literal(indicator ? [indicator] : [])}
    assert eval vn_current_line == "ferry_first" and vn_var_theme_mark == 0
    screenshot "dialogue.png"
    keysym "K_ESCAPE"
    pause until screen "pause_menu"
    assert eval renpy.get_screen("pause_menu") is not None and renpy.get_screen("preferences") is None
    keysym "K_ESCAPE"
    pause until ${literal(first)}
${stage === 'original' ? `    $ persistent.vn_var_theme_profile = 73
    $ renpy.save_persistent()
    $ vn_var_theme_mark = 81
    advance until ${literal(second)}
    run FileSave(${literal(slot)}, confirm=False, slot=True)` : `    assert eval renpy.can_load(${literal(slot)})
    run FileLoad(${literal(slot)}, confirm=False, slot=True)
    pause until ${literal(second)}`}
    assert eval renpy.can_load(${literal(slot)}) and vn_current_line == "ferry_last" and vn_var_theme_mark == 81 and persistent.vn_var_theme_profile == 73
    $ qa_trace("${stage}-save", slot=${literal(slot)}, filename=${literal(slot)} + renpy.savegame_suffix, savedir=config.savedir, line=vn_current_line, mark=vn_var_theme_mark, profile=persistent.vn_var_theme_profile)
`;
}

async function play(project: Project, stage: Stage, music: string | null, fade: number, indicator: string | null) {
  const game = path.join(scratch, stage), run = { stage } as Record<string, unknown>; runs.push(run);
  const built = await buildProject({ project, projectDir: workRoot, sdkRoot: sdk, outputDir: game, development: true });
  await fs.writeFile(path.join(output, stage + '-build.log'), built.log + '\n' + JSON.stringify(built.diagnostics));
  assert.ok(built.ok, `生成 ${stage} 失败：${built.log.slice(-3000)} ${JSON.stringify(built.diagnostics)}`);
  const tests = runtimeCase(stage, music, fade, indicator);
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
  const native = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saveDir, timeoutMs: 120_000 });
  await fs.writeFile(path.join(output, stage + '-runtime.log'), native.log);
  recordFlowNativeResult(run, tests, native, 1);
  const images = path.join(scratch, stage + '-captures'); await preserveRenpyScreenshots(game, images);
  const capture = await findScreenshot(images, 'dialogue.png'); assert.ok(capture, '游戏未保存对白画面');
  const evidence = path.join(output, 'local-only-screenshots'); await fs.mkdir(evidence, { recursive: true });
  await fs.copyFile(capture, path.join(evidence, stage + '.png'));
  console.log('通过真实游戏：' + stage);
  return PNG.sync.read(await fs.readFile(capture));
}

function changedAfterText(reference: PNG, observed: PNG, virtualWidth: number, iconWidth: number) {
  assert.equal(reference.width, observed.width); assert.equal(reference.height, observed.height);
  const minRow = Math.floor(reference.height * .64), maxRow = Math.floor(reference.height * .93);
  let lastColumn = -1;
  for (let row = minRow; row < maxRow; row++) for (let column = 0; column < reference.width; column++) {
    const pixel = (row * reference.width + column) * 4;
    if (Math.min(...reference.data.subarray(pixel, pixel + 3)) > 150) lastColumn = Math.max(lastColumn, column);
  }
  assert.ok(lastColumn > reference.width * .06 && lastColumn < reference.width * .8, '不能定位原故事对白文字的右边缘');
  const end = Math.min(reference.width, lastColumn + Math.ceil((iconWidth + 12) * reference.width / virtualWidth));
  let changed = 0;
  for (let row = minRow; row < maxRow; row++) for (let column = lastColumn + 1; column < end; column++) {
    const pixel = (row * reference.width + column) * 4;
    if ([0, 1, 2].some(offset => Math.abs(reference.data[pixel + offset] - observed.data[pixel + offset]) > 18)) changed++;
  }
  return changed;
}

try {
  await fs.mkdir(scratch); await isolateRenpySaves(scratch);
  const templateFile = path.join(templateRoot, 'project.vns.json'), input = await fs.readFile(templateFile);
  const template = parseProject(JSON.parse(input.toString('utf8'))).project;
  const music = template.assets.find(asset => asset.id === template.ui.menuMusicId && asset.kind === 'audio');
  const icon = template.assets.find(asset => asset.id === template.ui.continueIndicatorId && asset.kind === 'image');
  assert.ok(music && icon, '随编辑器提供的《哀鸿》模板缺少待验证的基础主题');
  const sourceHashes = async () => Promise.all([music, icon].map(async asset => sha(await fs.readFile(assetSourcePath(templateRoot, asset, asset.path)))));
  const hashes = await sourceHashes(), packageRoot = path.join(scratch, 'package'); await fs.mkdir(packageRoot);
  const folder = await exportExtension(template, templateRoot, packageRoot, { pages: [], blueprints: [], themes: ['menuMusic', 'continueIndicator'] },
    { id: 'verification.theme', name: '仅两项基础主题', version: '1.0.0', author: '本机验收', license: '仅供本机验证，不分发原作素材' });
  const source = await readExtensionFolder(folder), packageId = source.manifest.id;
  const musicId = source.manifest.provides.find(item => item.kind === 'theme' && item.slot === 'menuMusic')?.id;
  const iconId = source.manifest.provides.find(item => item.kind === 'theme' && item.slot === 'continueIndicator')?.id;
  assert.ok(musicId && iconId); assert.equal(source.manifest.provides.length, 2); assert.deepEqual(source.manifest.bindings, []);
  assert.deepEqual(source.manifest.files.map(file => file.sha256).sort(), [...hashes].sort());
  assert.deepEqual(source.project.assets.map(asset => asset.id).sort(), [music.id, icon.id].sort());
  assert.deepEqual(source.project.nodes.flatMap(node => node.kind === 'passage' ? node.lines.map(line => line.text) : []), ['']);
  assert.deepEqual(source.project.variables, []); assert.deepEqual(source.project.characters, []); assert.deepEqual(source.project.blueprints, []);
  assert.deepEqual(withoutOfferedFields(source.project), withoutOfferedFields(parseProject(createProject()).project));
  assert.equal(source.project.ui.menuMusicFade, template.ui.menuMusicFade); assert.equal(source.project.ui.continueIndicatorWidth, template.ui.continueIndicatorWidth);
  report.offered = source.manifest.provides; report.media = source.manifest.files;
  report.screenshotNotice = '整张接收方游戏实拍，仅限本机对照；采用图含原作小图标。扩展包、源图片、音乐与可玩游戏不作为证据保留。';

  const original = (await saveProject(workFile, recipient())).project;
  const plain = await play(original, 'original', null, .3, null);
  const saveTrace = JSON.parse(await fs.readFile(path.join(output, 'traces/original-save.json'), 'utf8')).values;
  assert.equal(path.resolve(saveTrace.savedir), path.resolve(saveDir));
  assert.equal(path.basename(saveTrace.filename), saveTrace.filename);
  assert.ok(saveTrace.filename.startsWith(slot) && saveTrace.filename.endsWith('.save'));
  const saveDigest = async () => sha(await fs.readFile(path.join(saveDir, saveTrace.filename)));
  const beforeSave = await saveDigest();
  const library = new ExtensionLibrary(path.join(scratch, 'library'), path.join(scratch, 'no-bundled'));
  const local = await library.add(path.join(folder, 'extension.vns.json'));
  let work = candidate(planExtension(original, { kind: 'install', packageId }, await library.source(local.id, local.version)));
  const media = new Set(work.assets.map(asset => asset.path)); assert.equal(media.size, 2); assert.ok([...media].every(isExtensionMediaPath));
  await library.prepare(local, workRoot, media); await verifyProjectExtensionMedia(workRoot, media);
  assert.deepEqual(work.ui, original.ui);
  const placed = work.extensions!.installed.find(entry => entry.id === packageId)!.idMap;
  const musicPath = work.assets.find(asset => asset.id === placed[music.id])!.path, imagePath = work.assets.find(asset => asset.id === placed[icon.id])!.path;
  const transition = async (kind: 'adopt' | 'restore', resourceId: string) => {
    await saveProject(workFile, candidate(planExtension(work, { kind, packageId, resourceId })));
    work = (await loadProject(workFile)).project;
    assert.deepEqual(withoutOfferedFields(work), withoutOfferedFields(original));
    assert.deepEqual(work.nodes, original.nodes); assert.deepEqual(work.variables, original.variables);
    assert.equal(await saveDigest(), beforeSave, '原存档文件不应被扩展操作改写');
  };
  await transition('adopt', musicId);
  assert.equal(work.ui.menuMusicId, placed[music.id]); assert.equal(work.ui.continueIndicatorId, undefined);
  await transition('adopt', iconId);
  assert.equal(work.ui.continueIndicatorId, placed[icon.id]);
  assert.equal(work.ui.menuMusicFade, template.ui.menuMusicFade); assert.equal(work.ui.continueIndicatorWidth, template.ui.continueIndicatorWidth);
  const adopted = await play(work, 'adopted', musicPath, template.ui.menuMusicFade ?? .3, imagePath);
  await transition('restore', musicId);
  assert.equal(work.ui.menuMusicId, undefined); assert.equal(work.ui.continueIndicatorId, placed[icon.id]);
  const onlyIcon = await play(work, 'only_indicator', null, .3, imagePath);
  await transition('restore', iconId);
  assert.deepEqual(work.ui, original.ui);
  const restored = await play(work, 'restored', null, .3, null);
  assert.equal(await saveDigest(), beforeSave);
  const width = template.ui.continueIndicatorWidth ?? icon.width ?? 32;
  const changes = { adopted: changedAfterText(plain, adopted, work.width, width), onlyIndicator: changedAfterText(plain, onlyIcon, work.width, width), restored: changedAfterText(plain, restored, work.width, width) };
  report.pixelsAfterLastGlyph = changes;
  assert.ok(changes.adopted > 12 && changes.onlyIndicator > 12 && changes.restored === 0, `对白最后一字右侧的实机像素与采用状态不一致：${JSON.stringify(changes)}`);
  assert.equal(sha(await fs.readFile(templateFile)), sha(input)); assert.deepEqual(await sourceHashes(), hashes);
  report.save = { slot, filename: saveTrace.filename, sha256: beforeSave, restoredProgress: 81, restoredProfile: 73 };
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
