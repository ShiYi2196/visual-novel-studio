import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect as baseExpect, type ElectronApplication, type Page } from '@playwright/test';
import { createAihongExtensions, type AihongExtensionExportResult } from './lib/aihong-extension-export';
import { aihongCompatibilityAssetIds, planAihongExtensions } from './lib/aihong-extension-packages';
import { selfContainedPage, isExtensionMediaPath, packageContents, type ExtensionSource } from '../src/core/extension-package';
import { visiblePage } from '../src/core/extension-pages';
import { extensionThemeNames, readThemeSetting } from '../src/core/extension-theme';
import { planExtension } from '../src/core/extensions';
import type { InstalledExtension } from '../src/core/extension-state';
import { assetFiles, createProject, type BlueprintGraph, type Project, type UiComponent, type VariableValue } from '../src/core/model';
import { uiPageControllerProjection } from '../src/core/ui-logic';
import { isTimelineResource, projectGraphs } from '../src/core/project-resources';
import { projectReferences } from '../src/core/project-references';
import { builtinUiPages } from '../src/core/ui-page-catalog';
import { validateProject } from '../src/core/validate';
import { ExtensionLibrary, readExtensionFolder, verifyProjectExtensionMedia } from '../src/desktop/extension-library';
import { assetSourcePath, parseProject, PROJECT_FILENAME, saveProject } from '../src/desktop/project-store';
import { pythonLiteral } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { isolateRenpySaves } from './lib/renpy-saves';
import { renderedScreenTextHelper } from './lib/renpy-screen-test';
import { preserveRenpyScreenshots } from './lib/text-typography';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (installedExecutable) throw new Error('哀鸿迁出验收仅使用隔离的开发版构建。');
const expect = baseExpect.configure({ timeout: 60_000 });
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const sourceRoot = path.resolve(process.env.VNS_AIHONG_EXTENSION_SOURCE ?? path.join(root, 'resources/templates/aihong'));
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime'));
const parent = path.join(root, 'artifacts/template-migration-2026-11-25/aihong');
await fs.mkdir(parent, { recursive: true });
const output = await fs.mkdtemp(path.join(parent, 'run-')), scratch = path.join(output, 'scratch');
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const previousContent = process.env.VNS_CONTENT_ROOT;
const checks: string[] = [], runs: Record<string, unknown>[] = [], desktopShots: string[] = [], desktopErrors: string[] = [];
const report: Record<string, unknown> = { status: 'running', sourceRoot, sdk, output, runs };
const first = '桥头的灯还亮着，这是我自己写的开场。';
const second = '旅人把灯提到窗边。河面上没有原作的角色，只有这段用来检验换界面、存档和分支的原创文字。\n夜风吹过，灯火没有熄灭。';
const branchA = '我点亮桥头的灯，准备等候后来的人。';
const branchB = '我带着灯过桥，去看看另一边的路。';
const joined = '两条路都回到桥边，故事接回同一段。';
const afterChapter = '演出结束，原创对白继续，分支选择仍在。';
let app: ElectronApplication | undefined, page: Page | undefined, phase = '读取只读源工程';

const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const record = (message: string) => { checks.push(message); console.log(`通过 ${checks.length}：${message}`); };
const errors = (project: Project) => validateProject(project).filter(issue => issue.severity === 'error').map(issue => issue.message);
const story = (project: Project) => ({ nodes: project.nodes, chapters: project.chapters, scenes: project.scenes, characters: project.characters, variables: project.variables, entryId: project.entryId });

function apply(project: Project, command: Parameters<typeof planExtension>[1], source?: ExtensionSource): Project {
  const plan = planExtension(project, command, source);
  assert.ok(plan.canApply && plan.changed && plan.candidate, plan.problems.join('；'));
  return plan.candidate;
}

function originals(installed: InstalledExtension): Map<string, string> {
  return new Map(Object.entries(installed.idMap).map(([key, value]) => [value, key.slice(key.lastIndexOf('/') + 1)]));
}

function originalValue(value: unknown, installed: InstalledExtension): unknown {
  const names = originals(installed);
  return JSON.parse(JSON.stringify(value), (_key, item) => typeof item === 'string' ? names.get(item) ?? item : item);
}

function boundVariables(project: Project) {
  const own = { number: 'qa_ext_number', boolean: 'qa_ext_boolean', string: 'qa_ext_string', image: 'qa_ext_image', audio: 'qa_ext_audio', video: 'qa_ext_video' } as const;
  project.variables.push(
    { id: own.number, name: '接收方数值', type: 'number', initial: 37, persistent: false },
    { id: own.boolean, name: '接收方开关', type: 'boolean', initial: true, persistent: true },
    { id: own.string, name: '接收方文字', type: 'string', initial: '自己的参数', persistent: false },
    ...(['image', 'audio', 'video'] as const).map(kind => ({ id: own[kind], name: '接收方' + kind, type: 'asset' as const, assetKind: kind, initial: '', persistent: false })),
  );
  return own;
}

function recipient(source: Project, name: string) {
  const project = createProject(name), sceneId = 'qa_migration_scene', chapterId = 'qa_migration_chapter';
  project.id = 'qa_migration_reader'; project.width = source.width; project.height = source.height;
  project.playerDefaults = { fullscreen: false, windowSize: '1280x720', textSpeed: 0, masterVolume: .3 };
  project.chapters = [{ id: chapterId, name: '原创验收章' }];
  project.scenes = [{ id: sceneId, chapterId, name: '桥边原创片段' }];
  project.characters = [{ id: 'qa_migration_traveller', name: '旅人', color: '#f0d59f', expressions: [] }];
  project.variables = [{ id: 'qa_migration_route', name: '我选择的路', type: 'number', initial: 0, persistent: false },
    { id: 'qa_migration_profile', name: '自己的跨周目记录', type: 'number', initial: 17, persistent: true }];
  project.entryId = 'qa_start';
  project.nodes = [
    { id: 'qa_start', name: '开始', kind: 'start', sceneId, x: 40, y: 100, next: 'qa_opening' },
    { id: 'qa_opening', name: '原创开场', kind: 'passage', sceneId, x: 300, y: 100, textHeading: true, next: 'qa_choice', lines: [
      { id: 'qa_first', text: first, speakerId: 'qa_migration_traveller', actions: [] },
      { id: 'qa_second', text: second, speakerId: 'qa_migration_traveller', actions: [] },
    ] },
    { id: 'qa_choice', name: '原创选择', kind: 'choice', sceneId, x: 580, y: 100, prompt: '要把灯留在桥头，还是带去桥的另一边？', choices: [
      { id: 'qa_choice_a', text: '点亮桥头的灯', target: 'qa_set_a' }, { id: 'qa_choice_b', text: '带着灯走过桥', target: 'qa_set_b' },
    ] },
    { id: 'qa_set_a', name: '记录选择甲', kind: 'set', sceneId, x: 820, y: 20, variableId: 'qa_migration_route', operation: 'set', value: 1, next: 'qa_branch_a', textHeading: false },
    { id: 'qa_set_b', name: '记录选择乙', kind: 'set', sceneId, x: 820, y: 200, variableId: 'qa_migration_route', operation: 'set', value: 2, next: 'qa_branch_b', textHeading: false },
    { id: 'qa_branch_a', name: '原创分支甲', kind: 'passage', sceneId, x: 1060, y: 20, textHeading: true, next: 'qa_joined', lines: [{ id: 'qa_line_a', text: branchA, speakerId: 'qa_migration_traveller', actions: [] }] },
    { id: 'qa_branch_b', name: '原创分支乙', kind: 'passage', sceneId, x: 1060, y: 200, textHeading: true, next: 'qa_joined', lines: [{ id: 'qa_line_b', text: branchB, speakerId: 'qa_migration_traveller', actions: [] }] },
    { id: 'qa_joined', name: '原创汇合', kind: 'passage', sceneId, x: 1320, y: 100, textHeading: true, next: 'qa_chapter', lines: [{ id: 'qa_joined_line', text: joined, actions: [] }] },
    { id: 'qa_chapter', name: '章节演出验收', kind: 'passage', sceneId, x: 1580, y: 100, textHeading: false, next: 'qa_after_chapter', lines: [{ id: 'qa_performance_line', text: '', silent: true, playback: { clickSkip: false }, actions: [] }] },
    { id: 'qa_after_chapter', name: '原创演出后', kind: 'passage', sceneId, x: 1840, y: 100, textHeading: true, next: 'qa_end', lines: [{ id: 'qa_after_line', text: afterChapter, actions: [] }] },
    { id: 'qa_end', name: '返回标题', kind: 'end', sceneId, x: 2100, y: 100 },
  ];
  const own = boundVariables(project);
  return { project, own };
}

function checkInterface(candidate: Project, source: Project, installed: InstalledExtension) {
  for (const offered of installed.manifest.provides) {
    if (offered.kind === 'page') assert.deepEqual(originalValue(visiblePage(candidate, 'base', offered.slot), installed), selfContainedPage(source, source.ui.activeInstanceId, offered.slot), offered.name);
    else if (offered.kind === 'theme') assert.deepEqual(originalValue(readThemeSetting(candidate.ui, offered.slot), installed), readThemeSetting(source.ui, offered.slot), offered.name);
    else if (offered.kind === 'flowStyle') {
      const resource = installed.resources.find(item => item.kind === 'flowStyle' && item.id === offered.id);
      assert.ok(resource?.kind === 'flowStyle');
      assert.deepEqual(originalValue(candidate.ui.flowStyles!.find(style => style.id === resource.projectId), installed), source.ui.flowStyles!.find(style => style.id === offered.id), offered.name);
    }
  }
}

function chapterGraph(project: Project, installed: InstalledExtension): BlueprintGraph {
  const graph = projectGraphs(project).find(graph => installed.resources.some(resource => resource.kind === 'blueprint' && resource.projectId === graph.id)
    && !isTimelineResource(graph) && graph.kind === 'effect' && graph.exposedInputs?.some(pin => pin.name === '章节题图'));
  assert.ok(graph, '源工程中没有可单独调用的章节题图演出蓝图。');
  return graph;
}

function useChapter(project: Project, installed: InstalledExtension) {
  const graph = chapterGraph(project, installed), chapter = project.nodes.find(node => node.id === 'qa_chapter');
  assert.ok(chapter?.kind === 'passage');
  chapter.lines[0].actions = [{ kind: 'blueprint', blueprintId: graph.id }];
  return graph;
}

function findControl(project: Project, slot: UiComponent['page'], matches: (component: UiComponent) => boolean): UiComponent {
  const control = uiPageControllerProjection(project, 'ui:' + slot).components.find(matches);
  assert.ok(control, `迁出页面 ${slot} 没有验收所需的控件。`);
  return control;
}

function nativeTests(project: Project, kind: 'interface' | 'performance' | 'combined', chapter?: BlueprintGraph): string {
  const quote = pythonLiteral, custom = kind !== 'performance', widget = (component: UiComponent) => 'vn_component_' + component.id;
  const start = custom ? widget(findControl(project, 'main', component => component.action === 'start')) : 'vn_main_start';
  const choice = custom ? widget(findControl(project, 'choice', component => component.kind === 'choiceList')) : undefined;
  const sourceWidget = (slot: UiComponent['page'], action: UiComponent['action']) => quote(widget(findControl(project, slot, component => component.action === action)));
  const lines = [
    renderedScreenTextHelper,
    'init python:',
    '    import json as qa_json',
    '    import os as qa_os',
    '    def qa_migration_capture(name):',
    `        directory = ${quote(path.join(output, 'traces', kind))}`,
    '        qa_os.makedirs(directory, exist_ok=True)',
    '        values = dict(node=vn_current_node, line=vn_current_line, route=vn_var_qa_migration_route, profile=persistent.vn_var_qa_migration_profile, performance=vn_performance_active, visuals=list(vn_visual_instances.keys()), history=[entry.what for entry in _history_list])',
    '        with open(qa_os.path.join(directory, name + ".json"), "w", encoding="utf-8") as handle:',
    '            qa_json.dump(values, handle, ensure_ascii=False, indent=2, default=str)',
    '', 'testsuite global:', '    before testcase:', '        $ _test.timeout = 40.0', '        $ _test.transition_timeout = .05',
    '        $ _test.screenshot_directory = "tests/screenshots"', '        $ preferences.text_cps = 0', '        $ preferences.afm_enable = False',
    '        if not screen "main_menu":', '            run MainMenu(confirm=False)', '    teardown:', '        exit', '',
    `testcase migrated_${kind}:`, '    pause until screen "main_menu"', '    pause .5',
    `    assert eval renpy.get_widget("main_menu", ${quote(start)}) is not None`,
    '    assert eval persistent.vn_var_qa_migration_profile == 17', '    screenshot "title.png"',
    `    click id ${quote(start)} pos (.5, .5)`, `    pause until ${quote(first)}`,
    '    assert eval vn_current_node == "qa_opening" and vn_current_line == "qa_first" and vn_var_qa_migration_route == 0',
    '    screenshot "dialogue.png"', '    assert eval any("旅人" in text for text in vns_test_rendered_texts("say"))', '    run Function(qa_migration_capture, "dialogue")',
    `    advance until ${quote(second)}`, '    assert eval vn_current_line == "qa_second"', '    screenshot "long-dialogue.png"',
    '    advance until screen "choice"', '    assert eval vn_current_node == "qa_choice" and vn_var_qa_migration_route == 0',
    '    assert "点亮桥头的灯"', '    assert "带着灯走过桥"', '    screenshot "choice.png"',
  ];
  if (custom) {
    const slots = widget(findControl(project, 'save', component => component.kind === 'saveSlots'));
    lines.push(`    assert eval renpy.get_widget("choice", ${quote(choice!)}) is not None`,
      `    click id ${sourceWidget('say', 'save')}`, '    pause until screen "save"',
      `    assert eval renpy.get_widget("save", ${quote(slots)}) is not None`, '    run FilePage("1")', '    click id "vn_file_slot_2_action"',
      '    pause until eval renpy.can_load("1-2")', '    screenshot "save.png"', `    click id ${sourceWidget('save', 'return')}`, '    pause until screen "choice"',
      `    click id ${quote(choice! + '_choice_0')} pos (.5, .5)`, `    pause until ${quote(branchA)}`,
      '    assert eval vn_current_node == "qa_branch_a" and vn_var_qa_migration_route == 1', '    screenshot "branch-a.png"',
      `    click id ${sourceWidget('say', 'load')}`, '    pause until screen "load"',
      `    assert eval renpy.get_widget("load", ${quote(slots)}) is not None`, '    screenshot "load.png"', '    click id "vn_file_slot_2_action"',
      '    if screen "confirm":', `        click id ${sourceWidget('messageBox', 'confirmYes')}`, '    pause until screen "choice"',
      '    assert eval vn_current_node == "qa_choice" and vn_var_qa_migration_route == 0', '    screenshot "choice-loaded.png"',
      `    keysym "K_RETURN" id ${quote(choice! + '_choice_1')}`, `    pause until ${quote(branchB)}`,
      '    assert eval vn_current_node == "qa_branch_b" and vn_var_qa_migration_route == 2', '    screenshot "branch-b.png"',
      `    advance until ${quote(joined)}`, `    run Rollback() until ${quote(branchB)}`,
      '    assert eval vn_current_node == "qa_branch_b" and vn_var_qa_migration_route == 2', '    screenshot "rollback.png"', `    advance until ${quote(joined)}`,
      `    click id ${sourceWidget('say', 'history')}`, '    pause until screen "history"',
      `    assert eval renpy.get_widget("history", ${quote(widget(findControl(project, 'history', component => component.kind === 'historyList')))}) is not None`,
      `    assert eval any(${quote(first)} in entry.what for entry in _history_list)`, '    screenshot "history.png"', '    run Function(qa_migration_capture, "history")',
      `    click id ${sourceWidget('history', 'return')}`, `    pause until ${quote(joined)}`,
      `    click id ${sourceWidget('say', 'flowchart')}`, '    pause until screen "flowchart"',
      `    assert eval renpy.get_widget("flowchart", ${quote(widget(findControl(project, 'flowchart', component => component.kind === 'flowchart')))}) is not None`,
      '    assert eval any("原创验收章" in text for text in vns_test_rendered_texts("flowchart"))', '    screenshot "flowchart.png"', `    click id ${sourceWidget('flowchart', 'return')}`, `    pause until ${quote(joined)}`,
      `    click id ${sourceWidget('say', 'preferences')}`, '    pause until screen "preferences"',
      `    click id ${quote(widget(findControl(project, 'preferences', component => component.action === 'setPlayerPreference' && component.preference === 'voiceSustain' && component.preferenceValue === false)))}`,
      '    assert eval not vn_preference_get("voiceSustain")',
      `    click id ${quote(widget(findControl(project, 'preferences', component => component.action === 'setPlayerPreference' && component.preference === 'voiceSustain' && component.preferenceValue === true)))}`,
      '    assert eval vn_preference_get("voiceSustain")', '    assert eval vn_var_qa_migration_route == 2 and persistent.vn_var_qa_migration_profile == 17',
      '    screenshot "preferences.png"', `    click id ${sourceWidget('preferences', 'return')}`, `    pause until ${quote(joined)}`, '    move id "what" pos (.5, .5)',
    );
  } else {
    lines.push('    click "点亮桥头的灯"', `    pause until ${quote(branchA)}`, '    assert eval vn_var_qa_migration_route == 1', `    advance until ${quote(joined)}`, '    screenshot "branch.png"');
  }
  if (chapter) {
    lines.push('    advance until eval vn_current_node == "qa_chapter" and vn_performance_active',
      '    pause until eval any(renpy.showing(tag) for tag in vn_visual_instances)', '    pause 2.6',
      '    assert eval vn_performance_active and any(renpy.showing(tag) for tag in vn_visual_instances)',
      '    screenshot "chapter.png"', '    run Function(qa_migration_capture, "chapter")', `    pause until ${quote(afterChapter)}`, '    assert eval not vn_performance_active');
  } else lines.push(`    advance until ${quote(afterChapter)}`);
  lines.push(`    assert eval vn_current_node == "qa_after_chapter" and vn_var_qa_migration_route == ${custom ? 2 : 1}`,
    '    assert eval persistent.vn_var_qa_migration_profile == 17', '    screenshot "after-chapter.png"', '    run Function(qa_migration_capture, "after-chapter")',
    '    advance until screen "main_menu"', '    assert eval persistent.vn_var_qa_migration_profile == 17', '    screenshot "returned-title.png"', '');
  return lines.join('\n');
}

async function play(project: Project, projectRoot: string, kind: 'interface' | 'performance' | 'combined', chapter?: BlueprintGraph) {
  phase = `Ren’Py 实际游戏：${kind}`;
  const game = path.join(scratch, 'games', kind), captureRoot = path.join(output, 'screenshots', kind);
  const run: Record<string, unknown> = { kind, status: 'running' }; runs.push(run);
  const built = await buildProject({ project, projectDir: projectRoot, sdkRoot: sdk, outputDir: game, development: true });
  await fs.writeFile(path.join(output, kind + '-build.log'), built.log + '\n' + JSON.stringify(built.diagnostics));
  assert.ok(built.ok, `${kind} 生成游戏失败：${built.log.slice(-4000)} ${JSON.stringify(built.diagnostics)}`);
  const cases = nativeTests(project, kind, chapter);
  await fs.writeFile(path.join(output, kind + '-testcases.rpy'), cases);
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), cases);
  try {
    const native = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: path.join(scratch, 'saves', kind), timeoutMs: 240_000, env: { RENPY_RENDERER: 'gl2' } });
    await fs.writeFile(path.join(output, kind + '-runtime.log'), native.log);
    assert.equal(native.code, 0, native.log.slice(-7000));
    assert.equal(Number(native.log.match(/Test cases\s*:\s*\d+\s*\|\s*(\d+) passed/)?.[1]), 1);
    run.status = 'passed'; run.cases = 1; run.assertions = Number(native.log.match(/Assertions\s*:\s*\d+\s*\|\s*(\d+) passed/)?.[1]);
  } finally { await preserveRenpyScreenshots(game, captureRoot); }
  const captures = (await fs.readdir(captureRoot)).filter(name => name.endsWith('.png')).sort();
  assert.ok(captures.includes('title.png') && captures.includes('dialogue.png') && captures.includes('choice.png') && captures.includes('after-chapter.png'));
  if (kind !== 'performance') for (const name of ['save.png', 'load.png', 'rollback.png', 'history.png', 'flowchart.png', 'preferences.png']) assert.ok(captures.includes(name), '缺少游戏截图：' + name);
  if (chapter) assert.ok(captures.includes('chapter.png'), '章节演出没有留下真实游戏画面。');
  run.screenshots = captures;
  record(`${kind} 真实游戏通过：原创对白、分支与汇合${kind !== 'performance' ? '、鼠标与键盘选项、存读档、回退、设置、历史和剧情图' : ''}${chapter ? '、章节演出与演出后续接' : ''}。`);
}

async function desktop(source: Project, result: AihongExtensionExportResult) {
  phase = 'Electron 从扩展库导入并逐项采用';
  const directory = path.join(scratch, 'desktop-reader'), file = path.join(directory, PROJECT_FILENAME), profile = path.join(scratch, 'desktop-profile');
  const content = path.join(scratch, 'desktop-content');
  await fs.mkdir(path.join(content, 'templates'), { recursive: true });
  await fs.mkdir(path.join(content, 'extensions'), { recursive: true });
  process.env.VNS_CONTENT_ROOT = content;
  const fixture = recipient(source, '哀鸿迁出桌面验收：原创桥边故事');
  const before = structuredClone(story((await saveProject(file, fixture.project)).project));
  app = await launchDesktopFixture({ root, profile, projectFile: file, sdkRoot: sdk });
  page = await app.firstWindow(); page.setDefaultTimeout(20_000); page.on('pageerror', error => desktopErrors.push(error.message));
  await expect(page.locator('.project-title strong')).toHaveText(fixture.project.name, { timeout: 45_000 });
  assert.equal(path.resolve(await app.evaluate(({ app }) => app.getPath('userData'))), profile);
  assert.equal(path.resolve(await app.evaluate(() => process.env.VNS_CONTENT_ROOT!)), content);
  await page.getByRole('button', { name: '扩展', exact: true }).click();
  const manager = page.getByRole('dialog', { name: '扩展', exact: true }), review = manager.getByRole('region', { name: '影响预览', exact: true });
  const read = async () => parseProject(JSON.parse(await fs.readFile(file, 'utf8'))).project;
  for (const item of result.packages) {
    await app.evaluate(({ dialog }, selected) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selected] }); }, path.join(item.directory, 'extension.vns.json'));
    await manager.getByRole('button', { name: '选择本地扩展…', exact: true }).click();
    const card = manager.locator(`.extension-card[data-extension-id="${item.manifest.id}"]`);
    await expect(card).toBeVisible(); await card.click();
    for (const binding of item.manifest.bindings) await manager.getByLabel('作品参数：' + binding.name, { exact: true }).selectOption(fixture.own[binding.type]);
    await manager.getByRole('button', { name: '添加到项目', exact: true }).click(); await expect(review).toBeVisible();
    const confirm = review.getByRole('button', { name: '确认添加', exact: true }); await expect(confirm).toBeEnabled(); await confirm.click(); await expect(review).toBeHidden();
    await expect.poll(async () => (await read()).extensions?.installed.some(installed => installed.id === item.manifest.id)).toBe(true);
    assert.deepEqual(story(await read()), before);
    await manager.getByRole('button', { name: '本项目使用', exact: true }).click(); await card.click();
    if (item.kind === 'interface') for (const offered of item.manifest.provides) {
      if (offered.kind !== 'page' && offered.kind !== 'theme') continue;
      const row = manager.locator(`[data-extension-resource="${offered.id}"]`);
      const adopt = offered.kind === 'page' ? row.getByRole('button', { name: /^用作/ }) : row.getByRole('button', { name: '采用' + extensionThemeNames[offered.slot], exact: true });
      await adopt.click(); await expect(review).toBeVisible();
      const accept = review.getByRole('button', { name: '确认采用', exact: true }); await expect(accept).toBeEnabled(); await accept.click(); await expect(review).toBeHidden();
      assert.deepEqual(story(await read()), before);
    }
    const shot = `desktop-${item.kind}-details.png`;
    await page.screenshot({ path: path.join(output, shot) }); desktopShots.push(shot);
  }
  const work = await read(), installed = work.extensions!.installed.find(item => item.id === 'local.aihong-interface')!;
  checkInterface(work, source, installed); assert.deepEqual(story(work), before);
  await manager.getByRole('button', { name: '关闭扩展', exact: true }).click();
  await page.locator('[data-workspace-tab="ui"]').click();
  for (const offered of installed.manifest.provides) if (offered.kind === 'page') {
    const picker = page.getByLabel('设计页面', { exact: true });
    if (await picker.locator(`option[value="${offered.slot}"]`).count()) await picker.selectOption(offered.slot);
    else {
      await page.getByRole('button', { name: '更多内置页面', exact: true }).click();
      await page.getByRole('button', { name: '编辑' + builtinUiPages[offered.slot].name, exact: true }).click();
      await expect(picker).toHaveValue(offered.slot);
    }
    await expect(page.locator('[data-component-id]').first()).toBeVisible();
    await expect.poll(() => page!.locator('[data-component-id] img').evaluateAll(images => images.every(image => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0))).toBe(true);
    const shot = `desktop-page-${offered.slot}.png`;
    await page.screenshot({ path: path.join(output, shot) }); desktopShots.push(shot);
  }
  assert.deepEqual(desktopErrors, []); await app.close(); app = undefined; page = undefined;
  report.desktop = { content, bundledTemplates: [], bundledExtensions: [], screenshots: desktopShots, errors: desktopErrors, adoptedPages: installed.manifest.provides.filter(item => item.kind === 'page').length, themes: installed.manifest.provides.filter(item => item.kind === 'theme').length };
  record('Electron 通过真实扩展库入口导入两包、添加到项目、逐页和逐项采用主题；全部迁出页可打开，图片正常加载，节点外观与来源一致，原创剧情和变量不变。');
}

try {
  await fs.mkdir(scratch); await isolateRenpySaves(scratch);
  const sourceFile = path.join(sourceRoot, PROJECT_FILENAME), sourceBytes = await fs.readFile(sourceFile), source = parseProject(JSON.parse(sourceBytes.toString('utf8'))).project;
  const sourceHashes = new Map<string, string>([[sourceFile, hash(sourceBytes)]]);
  for (const asset of source.assets) for (const relative of assetFiles(asset)) {
    const file = assetSourcePath(sourceRoot, asset, relative);
    if (!sourceHashes.has(file)) sourceHashes.set(file, hash(await fs.readFile(file)));
  }
  const plans = planAihongExtensions(source);
  phase = '导出保留交付物';
  const produced = await createAihongExtensions({ source: sourceRoot, output: path.join(output, 'extensions'), version: '1.0.0', author: '本机制作', compatibility: true });
  report.packages = produced.packages.map(item => ({ directory: item.directory, manifest: item.manifest }));
  report.compatibilityDirectory = produced.compatibilityDirectory;
  const forbidden = [...source.chapters, ...source.scenes, ...source.nodes, ...source.characters].map(item => item.id);
  const originalLines = source.nodes.flatMap(node => node.kind === 'passage' ? node.lines.map(line => line.text).filter(Boolean) : []);
  const library = new ExtensionLibrary(path.join(scratch, 'api-library'), path.join(scratch, 'no-bundled'));
  for (const item of produced.packages) {
    const read = await readExtensionFolder(item.directory);
    assert.deepEqual(packageContents(read).problems, []); assert.deepEqual(read.manifest.dependencies, []);
    const text = JSON.stringify(read.project);
    for (const reference of projectReferences(read.project)) if (['chapter', 'scene', 'node', 'character'].includes(reference.kind)) {
      assert.equal(forbidden.includes(reference.id), false, `扩展含有来源剧情身份：${reference.kind}/${reference.id}`);
    }
    for (const line of originalLines) assert.equal(text.includes(JSON.stringify(line)), false, '扩展含有来源剧情：' + line);
    assert.equal(read.project.characters.length, 0); assert.equal(read.project.scriptText, undefined);
    assert.deepEqual(await library.add(path.join(item.directory, 'extension.vns.json')), item.manifest);
  }
  const compatibility = parseProject(JSON.parse(await fs.readFile(path.join(produced.compatibilityDirectory!, PROJECT_FILENAME), 'utf8'))).project;
  assert.deepEqual(compatibility.assets.map(asset => asset.id), aihongCompatibilityAssetIds);
  assert.deepEqual([compatibility.characters.length, compatibility.variables.length, projectGraphs(compatibility).length], [0, 0, 0]);
  assert.equal(compatibility.extensions, undefined);
  report.source = { projectSha256: hash(sourceBytes), verifiedFiles: sourceHashes.size, pages: plans[0].selection.pages, themes: plans[0].selection.themes, flowStyles: plans[0].selection.flowStyles,
    performances: plans[1].selection.blueprints, bindings: produced.packages.map(item => ({ name: item.manifest.name, bindings: item.manifest.bindings })), forbiddenStoryIdentities: forbidden.length };
  record('两包使用现有导出和扩展库读取、各自依赖自含；兼容资料只带历史字体与图片，没有原剧情、角色、扩展安装或自动关联记录。');
  await desktop(source, produced);
  for (const kind of ['interface', 'performance', 'combined'] as const) {
    phase = `独立安装和采用：${kind}`;
    const directory = path.join(scratch, 'recipients', kind), fixture = recipient(source, '哀鸿迁出游戏验收：' + kind);
    let project = (await saveProject(path.join(directory, PROJECT_FILENAME), fixture.project)).project;
    const before = structuredClone(story(project));
    for (const item of produced.packages.filter(item => kind === 'combined' || item.kind === kind)) {
      const beforeUi = structuredClone(project.ui);
      const packaged = await library.source(item.manifest.id, item.manifest.version);
      project = apply(project, { kind: 'install', packageId: item.manifest.id, bindings: Object.fromEntries(item.manifest.bindings.map(binding => [binding.id, fixture.own[binding.type]])) }, packaged);
      assert.deepEqual(story(project), before);
      if (item.kind === 'interface') {
        for (const offered of item.manifest.provides) if (offered.kind === 'page' || offered.kind === 'theme') project = apply(project, { kind: 'adopt', packageId: item.manifest.id, resourceId: offered.id });
        checkInterface(project, source, project.extensions!.installed.find(installed => installed.id === item.manifest.id)!);
      } else assert.deepEqual(project.ui, beforeUi);
      assert.deepEqual(story(project), before);
    }
    const media = new Set(project.assets.flatMap(assetFiles).filter(isExtensionMediaPath));
    for (const item of project.extensions!.installed) await library.prepare(item.manifest, directory, media);
    await verifyProjectExtensionMedia(directory, media);
    const performance = project.extensions!.installed.find(item => item.id === 'local.aihong-performance');
    const chapter = performance ? useChapter(project, performance) : undefined;
    assert.deepEqual(errors(project), []);
    project = (await saveProject(path.join(directory, PROJECT_FILENAME), project)).project;
    await play(project, directory, kind, chapter);
  }
  for (const [file, expected] of sourceHashes) assert.equal(hash(await fs.readFile(file)), expected, '源工程或素材被改动：' + file);
  report.sourceUnchanged = true;
  record('源工程 JSON 与全部素材哈希保持不变；两个包和兼容工程保留为本轮本机交付物。');
  report.status = 'passed'; phase = '完成';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack ?? error.message : String(error); process.exitCode = 1;
  if (page && !page.isClosed()) await page.screenshot({ path: path.join(output, 'desktop-failure.png') }).catch(() => undefined);
} finally {
  if (app) await app.close().catch(error => { report.closeError = String(error); report.status = 'failed'; process.exitCode = 1; });
  if (previousSaves === undefined) delete process.env.RENPY_PATH_TO_SAVES;
  else process.env.RENPY_PATH_TO_SAVES = previousSaves;
  if (previousContent === undefined) delete process.env.VNS_CONTENT_ROOT;
  else process.env.VNS_CONTENT_ROOT = previousContent;
  const cleanup = await cleanVerificationDirectories(output, ['scratch', ...(report.status === 'passed' ? [] : ['extensions'])]);
  report.cleanup = cleanup; report.checks = checks; report.phase = phase;
  if (cleanup.errors.length) { report.status = 'failed'; process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(path.join(output, 'report.json'));
}
