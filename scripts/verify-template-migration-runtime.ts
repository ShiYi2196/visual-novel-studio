import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { isExtensionMediaPath } from '../src/core/extension-package';
import { planExtension, type ExtensionPlan } from '../src/core/extensions';
import { assetFiles, type Project } from '../src/core/model';
import { uiPageControllerProjection } from '../src/core/ui-logic';
import { ExtensionLibrary, extensionManifestFile, verifyProjectExtensionMedia } from '../src/desktop/extension-library';
import { saveProject } from '../src/desktop/project-store';
import { TemplateLibrary } from '../src/desktop/template-library';
import { pythonLiteral } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { renderedScreenTextHelper } from './lib/renpy-screen-test';
import { stageRetiredLocalTemplate } from './lib/retired-template-fixtures';
import { findScreenshot, preserveRenpyScreenshots } from './lib/text-typography';
import { assertMigrationSourcesUnchanged, assertNeutralProject, createMigrationRun, emptyMigrationContent, migrationDigest, migrationFiles,
  migrationStory, migrationText, migrationWorkData, neutralMigrationContent, neutralPackageId, neutralTemplateId, neutralTemplateSlug } from './lib/template-migration-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const { root, output, scratch } = await createMigrationRun('runtime');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime'));
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const checks: string[] = [], runs: Record<string, unknown>[] = [];
const report: Record<string, unknown> = { status: 'running', sdk, output, checks, runs };
const slot = 'migration_story_second', finalSlot = 'migration_story_final';
const record = (message: string) => { checks.push(message); console.log('通过：' + message); };
const candidate = (plan: ExtensionPlan) => { assert.ok(plan.canApply && plan.candidate, plan.problems.join('；')); return plan.candidate; };
type Kind = 'blank' | 'neutral-template' | 'neutral-package';
type Phase = 'story' | 'reopened';
type Beat = { text: string; lineId: string; nodeId: string; mark: number };
type Passage = Extract<Project['nodes'][number], { kind: 'passage' }>;
interface Story { first: Beat; second: Beat; left: Beat; right: Beat; final: Beat; choiceId: string; leftChoice: string; rightChoice: string }

function storyDetails(project: Project, kind: Kind): Story {
  if (kind !== 'neutral-template') {
    const beat = (key: 'first' | 'second' | 'left' | 'right' | 'final', mark: number): Beat => ({ text: migrationText[key], lineId: 'qa_line_' + key, nodeId: 'qa_' + key, mark });
    return { first: beat('first', 1), second: beat('second', 2), left: beat('left', 11), right: beat('right', 22), final: beat('final', 22),
      choiceId: 'qa_choice', leftChoice: migrationText.leftChoice, rightChoice: migrationText.rightChoice };
  }
  const start = project.nodes.find(node => node.id === project.entryId); assert.ok(start?.kind === 'start');
  const opening = project.nodes.find(node => node.id === start.next); assert.ok(opening?.kind === 'passage' && opening.lines.length >= 2);
  const choice = project.nodes.find(node => node.id === opening.next); assert.ok(choice?.kind === 'choice' && choice.choices.length === 2);
  const left = project.nodes.find(node => node.id === choice.choices[0].target), right = project.nodes.find(node => node.id === choice.choices[1].target);
  assert.ok(left?.kind === 'passage' && right?.kind === 'passage' && left.next === right.next);
  const ending = project.nodes.find(node => node.id === left.next); assert.ok(ending?.kind === 'passage' && ending.lines.length);
  const beat = (node: Passage, index = 0): Beat => ({ text: node.lines[index].text, lineId: node.lines[index].id, nodeId: node.id, mark: 0 });
  return { first: beat(opening), second: beat(opening, 1), left: beat(left), right: beat(right), final: beat(ending), choiceId: choice.id,
    leftChoice: choice.choices[0].text, rightChoice: choice.choices[1].text };
}

function nativeSource(project: Project, kind: Kind, phase: Phase, runOutput: string) {
  const story = storyDetails(project, kind), literal = pythonLiteral, components = ['ui:main', 'ui:say', 'ui:choice'].flatMap(page => uiPageControllerProjection(project, page).components);
  const customStart = components.find(component => component.page === 'main' && component.action === 'start');
  const start = '    click id ' + literal(customStart ? 'vn_component_' + customStart.id : 'vn_main_start') + ' pos (0.5, 0.5)';
  const dialogue = components.find(component => component.page === 'say' && component.binding === 'dialogue');
  const choice = components.find(component => component.page === 'choice' && component.kind === 'choiceList');
  if (kind !== 'blank') assert.ok(customStart && dialogue && choice, '中性界面必须真实包含标题、对白与选项控件。');
  const widget = (screen: string, id?: string) => id ? `    assert eval renpy.get_widget(${literal(screen)}, ${literal('vn_component_' + id)}) is not None\n` : '';
  const state = (beat: Beat) => `    assert eval vn_current_line == ${literal(beat.lineId)} and vn_current_node == ${literal(beat.nodeId)} and vn_var_qa_migration_mark == ${beat.mark}`;
  const menu = (action: 'save' | 'load' | 'preferences' | 'history', label: string) => {
    const control = components.find(component => component.page === 'say' && component.action === action);
    return control ? `    click id ${literal('vn_component_' + control.id)} pos (0.5, 0.5)` : `    click ${literal(label)}`;
  };
  const baseline = `${flowRuntimeTraceSource(runOutput)}
${renderedScreenTextHelper}
init -999 python:
    import renpy as _migration_qa_engine
    _migration_qa_engine.safe_mode_checked = True

testsuite global:
    before testcase:
        $ _test.timeout = 30
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.afm_enable = False
    teardown:
        exit
`;
  if (phase === 'reopened') return `${baseline}
testcase migration_${kind.replaceAll('-', '_')}_reopened:
    pause until screen "main_menu"
    assert eval persistent.vn_var_qa_migration_seen == 73
    assert eval abs(vn_preference_get("dialogueOpacity") - .55) < .001 and vn_preference_get("voiceSustain") is True
    assert eval renpy.can_load(${literal(finalSlot)}) and renpy.can_load(${literal(slot)})
${widget('main_menu', customStart?.id)}    screenshot "reopened-title.png"
    run VnUiMenu("load")
    pause until screen "load"
    assert eval renpy.get_widget("load", "vn_game_menu_return") is not None
    screenshot "reopened-load.png"
    run FileLoad(${literal(finalSlot)}, confirm=False, slot=True)
    pause until ${literal(story.final.text)}
${state(story.final)}
    assert eval persistent.vn_var_qa_migration_seen == 73 and abs(vn_preference_get("dialogueOpacity") - .55) < .001
${widget('say', dialogue?.id)}    screenshot "reopened-story.png"
    run Rollback() until ${literal(story.right.text)}
${state(story.right)}
    screenshot "reopened-rollback.png"
    advance until ${literal(story.final.text)}
    advance until screen "main_menu"
${start}
    pause until ${literal(story.first.text)}
${state(story.first)}
    assert eval persistent.vn_var_qa_migration_seen == 73
    $ qa_trace("reopened", line=vn_current_line, node=vn_current_node, mark=vn_var_qa_migration_mark, persistent=persistent.vn_var_qa_migration_seen, opacity=vn_preference_get("dialogueOpacity"), savedir=config.savedir)
    screenshot "new-playthrough.png"
`;
  return `${baseline}
testcase migration_${kind.replaceAll('-', '_')}_story:
    pause until screen "main_menu"
    assert eval persistent.vn_var_qa_migration_seen == 0
    assert eval abs(vn_preference_get("dialogueOpacity") - 1.0) < .001
${widget('main_menu', customStart?.id)}    screenshot "title.png"
${start}
    pause until ${literal(story.first.text)}
${state(story.first)}
${widget('say', dialogue?.id)}    screenshot "first.png"
    advance until ${literal(story.second.text)}
${state(story.second)}
    run Rollback() until ${literal(story.first.text)}
${state(story.first)}
    screenshot "rolled-back.png"
    advance until ${literal(story.second.text)}
${state(story.second)}
${menu('history', '历史')}
    pause until screen "history"
    assert eval any(${literal(story.first.text)} in text for text in vns_test_rendered_texts("history"))
    screenshot "history.png"
    click id "vn_game_menu_return" pos (0.5, 0.5)
    pause until ${literal(story.second.text)}
${menu('preferences', '设置')}
    pause until screen "preferences"
    assert eval renpy.get_widget("preferences", "vn_game_menu_return") is not None
    run VnSetPreference("dialogueOpacity", .55)
    run VnSetPreference("voiceSustain", True)
    assert eval abs(vn_preference_get("dialogueOpacity") - .55) < .001 and vn_preference_get("voiceSustain") is True
    $ renpy.save_persistent()
    screenshot "preferences.png"
    click id "vn_game_menu_return" pos (0.5, 0.5)
    pause until ${literal(story.second.text)}
${state(story.second)}
${menu('save', '存档')}
    pause until screen "save"
    assert eval renpy.get_widget("save", "vn_game_menu_return") is not None
    screenshot "save.png"
    run FileSave(${literal(slot)}, confirm=False, slot=True)
    assert eval renpy.can_load(${literal(slot)})
    click id "vn_game_menu_return" pos (0.5, 0.5)
    pause until ${literal(story.second.text)}
    advance until screen "choice"
    assert eval vn_current_node == ${literal(story.choiceId)}
${widget('choice', choice?.id)}    screenshot "choices.png"
    click ${literal(story.leftChoice)}
    pause until ${literal(story.left.text)}
${state(story.left)}
    screenshot "left-branch.png"
${menu('load', '读档')}
    pause until screen "load"
    assert eval renpy.get_widget("load", "vn_game_menu_return") is not None
    screenshot "load.png"
    run FileLoad(${literal(slot)}, confirm=False, slot=True)
    pause until ${literal(story.second.text)}
${state(story.second)}
    assert eval abs(vn_preference_get("dialogueOpacity") - .55) < .001 and vn_preference_get("voiceSustain") is True
    screenshot "loaded-second.png"
    advance until screen "choice"
    click ${literal(story.rightChoice)}
    pause until ${literal(story.right.text)}
${state(story.right)}
    screenshot "right-branch.png"
    advance until ${literal(story.final.text)}
${state(story.final)}
    $ persistent.vn_var_qa_migration_seen = 73
    $ renpy.save_persistent()
    run FileSave(${literal(finalSlot)}, confirm=False, slot=True)
    assert eval renpy.can_load(${literal(finalSlot)}) and persistent.vn_var_qa_migration_seen == 73
    $ qa_trace("saved", slot=${literal(finalSlot)}, filename=${literal(finalSlot)} + renpy.savegame_suffix, savedir=config.savedir, line=vn_current_line, node=vn_current_node, mark=vn_var_qa_migration_mark, persistent=persistent.vn_var_qa_migration_seen, opacity=vn_preference_get("dialogueOpacity"))
    screenshot "final-saved.png"
`;
}

async function preserveDiagnostics(game: string, destination: string) {
  const relatives = ['traceback.txt', 'errors.txt', 'log.txt', 'game/traceback.txt', 'game/errors.txt', 'test-report.html'];
  for (const relative of relatives) {
    const contents = await fs.readFile(path.join(game, relative)).catch(error => { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; });
    if (contents) {
      const target = path.join(destination, relative); await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, contents);
    }
  }
}

async function play(project: Project, projectDir: string, kind: Kind) {
  const game = path.join(scratch, 'games', kind), saveDir = path.join(scratch, 'saves', kind), runOutput = path.join(output, kind);
  await fs.mkdir(runOutput, { recursive: true }); await fs.mkdir(saveDir, { recursive: true });
  await isolateRenpySaves(path.join(scratch, 'compile-saves', kind));
  assertNeutralProject(project); assert.equal(project.assets.length, 0, '默认空白或中性内容不应带入任何旧示例素材。');
  const built = await buildProject({ project, projectDir, sdkRoot: sdk, outputDir: game, development: true });
  await fs.writeFile(path.join(runOutput, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics));
  assert.ok(built.ok, `${kind} 编译失败：${built.log.slice(-4000)} ${JSON.stringify(built.diagnostics)}`);
  const credits = await fs.readFile(path.join(game, 'SAMPLE-CREDITS.md'), 'utf8');
  assert.doesNotMatch(credits, /aihong|哀鸿|\bSLY\b/i);
  if (kind === 'neutral-package') assert.match(credits, /中性基础界面 1\.0\.0/);
  await fs.writeFile(path.join(runOutput, 'SAMPLE-CREDITS.md'), credits);
  const manifest = JSON.parse(await fs.readFile(path.join(game, 'build-manifest.json'), 'utf8')) as { projectId: string; assets: unknown[] };
  assert.equal(manifest.projectId, project.id); assert.deepEqual(manifest.assets, []);
  const files = await migrationFiles(path.join(game, 'game'));
  assert.ok(files.every(file => !/aihong|哀鸿/i.test(file)));
  for (const relative of files.filter(file => file.endsWith('.rpy'))) {
    assert.doesNotMatch(await fs.readFile(path.join(game, 'game', relative), 'utf8'), /aihong|哀鸿|\bSLY\b/i, `${kind}/${relative}`);
  }
  await fs.writeFile(path.join(runOutput, 'content-evidence.json'), JSON.stringify({ projectId: project.id, assets: manifest.assets, gameFiles: files, credits }, null, 2));
  let savedFile = '', savedHash = '';
  for (const phase of ['story', 'reopened'] as const) {
    const stageOutput = path.join(runOutput, phase), captures = path.join(stageOutput, 'screenshots'); await fs.mkdir(stageOutput, { recursive: true });
    const tests = nativeSource(project, kind, phase, stageOutput);
    await fs.writeFile(path.join(stageOutput, 'testcases.rpy'), tests); await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
    const run: Record<string, unknown> = { kind, phase, projectId: project.id, game, savedir: saveDir, evidence: stageOutput }; runs.push(run);
    try {
      const native = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saveDir, timeoutMs: 180_000, env: { RENPY_RENDERER: 'gl2' } });
      await fs.writeFile(path.join(stageOutput, 'runtime.log'), native.log); recordFlowNativeResult(run, tests, native, 1);
    } finally {
      await preserveRenpyScreenshots(game, captures); await preserveDiagnostics(game, path.join(stageOutput, 'diagnostics'));
    }
    const expected = phase === 'story'
      ? ['title.png', 'first.png', 'rolled-back.png', 'history.png', 'preferences.png', 'save.png', 'choices.png', 'left-branch.png', 'load.png', 'loaded-second.png', 'right-branch.png', 'final-saved.png']
      : ['reopened-title.png', 'reopened-load.png', 'reopened-story.png', 'reopened-rollback.png', 'new-playthrough.png'];
    const screenshots = [];
    for (const name of expected) {
      const file = await findScreenshot(captures, name); assert.ok(file, `${kind}/${phase} 缺少截图：${name}`);
      const image = PNG.sync.read(await fs.readFile(file)); assert.ok(image.width >= 640 && image.height >= 360);
      screenshots.push({ name, width: image.width, height: image.height, sha256: await migrationDigest(file) });
    }
    run.screenshots = screenshots;
    const trace = JSON.parse(await fs.readFile(path.join(stageOutput, 'traces', phase === 'story' ? 'saved.json' : 'reopened.json'), 'utf8')).values;
    assert.equal(path.resolve(trace.savedir), path.resolve(saveDir)); assert.equal(trace.persistent, 73); run.trace = trace;
    if (phase === 'story') {
      assert.equal(path.basename(trace.filename), trace.filename); assert.ok(trace.filename.startsWith(finalSlot) && trace.filename.endsWith('.save'));
      savedFile = path.join(saveDir, trace.filename); savedHash = await migrationDigest(savedFile);
    } else assert.equal(await migrationDigest(savedFile), savedHash, '重新启动和读取存档不应改写原存档文件。');
    console.log(`通过真实游戏：${kind}/${phase}`);
  }
  record(`${kind} 在真实 Ren’Py 中完成两条分支、存读档、回退、历史与系统设置；进程重开后读档、回退、跨周目数据和设置保持，新开局恢复剧情初值。`);
}

try {
  const neutral = await neutralMigrationContent(scratch), empty = await emptyMigrationContent(scratch);
  report.content = { neutralRoot: neutral.content, emptyRoot: empty, fixtureFiles: neutral.files, sourceHashes: Object.fromEntries(neutral.hashes) };
  const projects = path.join(scratch, 'projects');
  const blankLibrary = new TemplateLibrary(path.join(scratch, 'blank-templates'), path.join(empty, 'templates'));
  assert.deepEqual(await blankLibrary.list(), []);
  const blankSession = await blankLibrary.createProject('无包空白作品的分支验收', 'blank', projects); assert.ok(blankSession.path);
  const blank = (await saveProject(blankSession.path, migrationStory(blankSession.project))).project;
  assert.deepEqual(blank.extensions?.installed ?? [], []); await play(blank, path.dirname(blankSession.path), 'blank');

  const templates = new TemplateLibrary(path.join(scratch, 'neutral-templates'), path.join(neutral.content, 'templates'));
  assert.deepEqual(await templates.list(), []);
  await stageRetiredLocalTemplate(root, templates.root, neutralTemplateSlug);
  const starterTemplate = await templates.list();
  assert.deepEqual(starterTemplate.map(item => item.id), [neutralTemplateId]);
  assert.ok(starterTemplate[0].available && starterTemplate[0].customized && !starterTemplate[0].builtin);
  const starterSession = await templates.createProject('中性入门原创故事验收', neutralTemplateId, projects); assert.ok(starterSession.path);
  const starter = starterSession.project;
  assert.deepEqual(starter.nodes, neutral.template.nodes); assert.deepEqual(starter.ui, neutral.template.ui);
  assert.deepEqual(starter.extensions?.installed ?? [], []);
  starter.playerDefaults = { ...starter.playerDefaults, fullscreen: false, windowSize: '1280x720', dialogueOpacity: 1 };
  starter.variables.push(
    { id: 'qa_migration_mark', name: '存读档验收值', type: 'number', initial: 0, persistent: false },
    { id: 'qa_migration_seen', name: '跨周目验收记录', type: 'number', initial: 0, persistent: true },
  );
  const savedStarter = (await saveProject(starterSession.path, starter)).project; await play(savedStarter, path.dirname(starterSession.path), 'neutral-template');

  const recipientSession = await blankLibrary.createProject('空白作品采用中性包', 'blank', projects); assert.ok(recipientSession.path);
  const recipient = (await saveProject(recipientSession.path, migrationStory(recipientSession.project))).project;
  const extensions = new ExtensionLibrary(path.join(scratch, 'extension-library'), path.join(neutral.content, 'extensions'));
  assert.deepEqual(await extensions.list(), []);
  assert.deepEqual(await extensions.add(path.join(neutral.packageDirectory, extensionManifestFile)), neutral.source.manifest);
  const manifest = (await extensions.list()).find(item => item.id === neutralPackageId); assert.ok(manifest);
  let adopted = candidate(planExtension(recipient, { kind: 'install', packageId: neutralPackageId }, await extensions.source(manifest.id, manifest.version)));
  const media = new Set(adopted.assets.flatMap(assetFiles).filter(isExtensionMediaPath));
  await extensions.prepare(manifest, path.dirname(recipientSession.path), media); await verifyProjectExtensionMedia(path.dirname(recipientSession.path), media);
  for (const resource of manifest.provides) if (resource.kind === 'page') adopted = candidate(planExtension(adopted, { kind: 'adopt', packageId: manifest.id, resourceId: resource.id }));
  assert.deepEqual(migrationWorkData(adopted), migrationWorkData(recipient));
  assert.deepEqual(adopted.extensions?.installed.map(item => item.id), [neutralPackageId]);
  const savedAdopted = (await saveProject(recipientSession.path, adopted)).project; await play(savedAdopted, path.dirname(recipientSession.path), 'neutral-package');

  await assertMigrationSourcesUnchanged(neutral.hashes);
  record('全部游戏均从没有哀鸿目录的隔离内容根创建；生成源码、素材清单和素材署名均无旧示例内容，中性来源文件哈希保持。');
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack ?? error.message : String(error); process.exitCode = 1;
} finally {
  if (previousSaves === undefined) delete process.env.RENPY_PATH_TO_SAVES; else process.env.RENPY_PATH_TO_SAVES = previousSaves;
  const cleanup = await cleanVerificationDirectories(output, ['scratch']); report.cleanup = cleanup;
  if (cleanup.errors.length) { report.status = 'failed'; process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ output, ...report }, null, 2));
}
