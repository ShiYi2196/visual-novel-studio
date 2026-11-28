import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { type ElectronApplication } from '@playwright/test';
import { declaredUiComponents, type Project } from '../src/core/model';
import { projectGraphs } from '../src/core/project-resources';
import { uiPageHostScreens } from '../src/core/ui-pages';
import { validateProject } from '../src/core/validate';
import { containedPath, loadProject, parseProject, saveProject } from '../src/desktop/project-store';
import { buildProject, preserveCompiledGame, runRenpy } from '../src/runtime/service';
import { variableReference } from '../src/runtime/expressions';
import { pythonLiteral } from '../src/runtime/literals';
import { launchDesktopFixture } from './lib/desktop-fixture';
import {
  applyEditorCompatibilitySkin, assertCompatibilityFilesUnchanged, assertCompatibilityIdentity,
  assertCompatibilityReleaseDocument, authorCompatibilityReleaseFixture, compatibilityCurrentConsumer, compatibilityCurrentProducer,
  compatibilityDigest, compatibilityIds, compatibilityNativePrelude, compatibilityObjectVariant,
  compatibilityReleases, compatibilitySkinPackages, compatibilityStoryInventory, copyCompatibilityProject,
  createEditorCompatibilityFixture, createEditorCompatibilityRun, extractCompatibilityRelease,
  reviseEditorCompatibilityFixture, type CompatibilityRelease,
} from './lib/editor-compatibility-fixture';
import { recordFlowNativeResult } from './lib/flow-runtime-verification';
import { martialGrowthIds, martialGrowthText } from './lib/martial-growth-sample';
import { isolateRenpySaves } from './lib/renpy-saves';
import { assertReleasedProjectIdentity } from './lib/released-project-fixture';
import { releasedConsumerTests, releasedNativeCases, releasedProbeSource, releasedProducerTests } from './lib/released-native-cases';
import { preserveRenpyScreenshots } from './lib/text-typography';

type Suite = 'historical' | 'current' | 'martial' | 'adaptations';
type Evidence = Record<string, unknown>;
interface HistoricalSnapshot {
  pid: number; savedir: string; engine: string; variables: Record<string, unknown>;
  overrides: Record<string, unknown>; openPages: Record<string, string>; screens: string[];
  contexts: number; pageSchema?: number; migrations: unknown[];
  node: string | null; line: string | null; returnStack: string[];
}

const allowedSuites: Suite[] = ['historical', 'current', 'martial', 'adaptations'];
const argumentsList = process.argv.slice(2);
const suites = new Set<Suite>();
const historicalScenarios = new Set<string>();
for (let index = 0; index < argumentsList.length; index++) {
  const argument = argumentsList[index];
  if (argument === '--historical-scenario') {
    const value = argumentsList[++index];
    if (!value || !/^0\.8\.[01]\/(untouched-example|untouched-aihong|authored-derived)$/.test(value)) throw new Error('未知历史场景：' + String(value));
    historicalScenarios.add(value);
    suites.add('historical');
    continue;
  }
  if (argument !== '--suite') throw new Error('未知参数：' + argument + '。使用 --suite historical/current/martial/adaptations/all。');
  const value = argumentsList[++index];
  if (value === 'all') allowedSuites.forEach(suite => suites.add(suite));
  else if (allowedSuites.includes(value as Suite)) suites.add(value as Suite);
  else throw new Error('未知验收组：' + String(value));
}
if (!suites.size) (['current', 'martial', 'adaptations'] as Suite[]).forEach(suite => suites.add(suite));

const { root, output, scratch, cleanScratch } = await createEditorCompatibilityRun();
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime'));
const previousEnvironment = Object.fromEntries(['TEMP', 'TMP', 'RENPY_PATH_TO_SAVES'].map(name => [name, process.env[name]]));
const report: Evidence = {
  status: 'running', output, sdk, platform: process.platform, requestedSuites: [...suites],
  historical: [], current: [], martial: [], adaptations: [], desktop: [], native: [], processes: [],
  boundaries: [
    '旧档由 SHA 固定旧编辑器的窗口预览编译及该发行随附引擎实际制作；消费者是当前源码发行模式编译，不当作旧版发行模式导出验收。',
    '0.8.0／0.8.1 旧工程原字节检查与新编写后由旧发行编译的派生方案用例分开记录。',
    '当前换皮保留节点、台词、变量、调用及返回编号；不推定删除编号、改变变量类型或任意剧情重写后的存档兼容。',
    '只验证 Windows 本机，不推定 Linux、macOS、Android 或全部 Ren’Py 版本。',
    '本机哀鸿／饿殍副本是当前适配输入；没有读取或改动真实作品我的视觉小说1，没有读取旧 artifacts。',
  ],
};
const nativeRows = report.native as Evidence[], desktopRows = report.desktop as Evidence[], processRows = report.processes as Evidence[];
const games: { directory: string; evidence: string }[] = [];
let failure: unknown;

const writeReport = () => fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

async function treeDigests(directory: string, accept: (name: string) => boolean, prefix = ''): Promise<Record<string, string>> {
  const hashes: Record<string, string> = {};
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const name = path.join(prefix, entry.name), file = path.join(directory, entry.name);
    if (entry.isDirectory()) Object.assign(hashes, await treeDigests(file, accept, name));
    else if (entry.isFile() && accept(name)) hashes[name] = await compatibilityDigest(file);
  }
  return hashes;
}

async function copyEvidenceFiles(directory: string, hashes: Record<string, string>, destination: string) {
  for (const [relative, sha256] of Object.entries(hashes)) {
    const source = containedPath(directory, relative), target = containedPath(destination, relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(source, target);
    assert.equal(await compatibilityDigest(target), sha256);
  }
  await fs.mkdir(destination, { recursive: true });
  await fs.writeFile(path.join(destination, 'sha256.json'), JSON.stringify(hashes, null, 2));
}

async function preserveNative(directory: string, evidence: string) {
  await fs.mkdir(evidence, { recursive: true });
  await preserveRenpyScreenshots(directory, path.join(evidence, 'screenshots'));
  for (const relative of ['log.txt', 'errors.txt', 'traceback.txt', 'test-report.html', 'game/errors.txt', 'game/traceback.txt', 'game/test-report.html']) {
    const bytes = await fs.readFile(path.join(directory, relative)).catch(error => { if (!missing(error)) throw error; });
    if (bytes === undefined) continue;
    const target = containedPath(path.join(evidence, 'native-diagnostics'), relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, bytes);
  }
}

async function nativeCase(name: string, engine: string, directory: string, saves: string, evidence: string, source: string, expectedCases: number, env: Record<string, string> = {}) {
  await fs.mkdir(evidence, { recursive: true });
  await fs.mkdir(saves, { recursive: true });
  await fs.writeFile(path.join(evidence, 'testcases.rpy'), source);
  await fs.writeFile(path.join(directory, 'game/testcases.rpy'), source);
  const row: Evidence = { name, engine, savedir: saves, expectedCases, status: 'running', evidence: path.relative(output, evidence) };
  nativeRows.push(row);
  const game = { directory, evidence };
  if (!games.some(item => item.directory === directory)) games.push(game);
  await writeReport();
  try {
    const result = await runRenpy(engine, directory, ['test', '--report-detailed', '--report-skipped'], {
      savedir: saves, timeoutMs: 900000, env: { ...env, RENPY_RENDERER: 'gl2', PYTHONDONTWRITEBYTECODE: '1' },
      onData: text => process.stdout.write(text),
    });
    await fs.writeFile(path.join(evidence, 'runtime.log'), result.log);
    recordFlowNativeResult(row, source, result, expectedCases);
    row.status = 'passed';
  } catch (error) {
    row.status = 'failed'; row.error = String(error); throw error;
  } finally {
    await preserveNative(directory, evidence);
    await writeReport();
  }
}

async function build(name: string, project: Project, source: string, directory: string, evidence: string) {
  await fs.mkdir(evidence, { recursive: true });
  const errors = validateProject(project).filter(problem => problem.severity === 'error');
  await fs.writeFile(path.join(evidence, 'project-diagnostics.json'), JSON.stringify(errors, null, 2));
  assert.deepEqual(errors, [], name + '：工程检查错误');
  const built = await buildProject({ project, projectDir: source, sdkRoot: sdk, outputDir: directory, development: false });
  await fs.writeFile(path.join(evidence, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, name + '\n' + built.log + JSON.stringify(built.diagnostics));
  await fs.copyFile(path.join(directory, 'build-manifest.json'), path.join(evidence, 'build-manifest.json'));
}

async function closeDesktop(app: ElectronApplication, role: string) {
  const process = app.process();
  await app.close();
  processRows.push({ role, pid: process.pid, closed: true, exitCode: process.exitCode, signalCode: process.signalCode });
}

async function compatibilityDesktopWindow(app: ElectronApplication) {
  const page = await app.firstWindow();
  await page.evaluate('globalThis.__name = value => value');
  return page;
}

async function desktopRoundTrip(name: string, file: string, project: Project, work: string, evidence: string) {
  let app: ElectronApplication | undefined;
  await fs.mkdir(evidence, { recursive: true });
  const row: Evidence = { name, status: 'running', evidence: path.relative(output, evidence) };
  desktopRows.push(row);
  try {
    app = await launchDesktopFixture({ root, profile: path.join(work, 'profile'), projectFile: file, sdkRoot: sdk });
    let page = await compatibilityDesktopWindow(app);
    await page.getByRole('button', { name: '界面', exact: true }).waitFor({ state: 'visible' });
    const initial = await page.evaluate(() => window.studio!.getInitial());
    assertCompatibilityIdentity(project, initial.project);
    const saved = await page.evaluate(project => window.studio!.save(project), initial.project);
    assert.ok(saved?.project); assertCompatibilityIdentity(project, saved.project);
    await page.getByRole('button', { name: '界面', exact: true }).click();
    await page.screenshot({ path: path.join(evidence, 'editor-open.png') });
    await closeDesktop(app, name + '-save'); app = undefined;
    app = await launchDesktopFixture({ root, profile: path.join(work, 'profile'), projectFile: file, sdkRoot: sdk });
    page = await compatibilityDesktopWindow(app);
    await page.getByRole('button', { name: '界面', exact: true }).waitFor({ state: 'visible' });
    const reopened = await page.evaluate(() => window.studio!.getInitial());
    assertCompatibilityIdentity(saved.project, reopened.project);
    assert.deepEqual(reopened.project.ui, saved.project.ui);
    assert.deepEqual(projectGraphs(reopened.project), projectGraphs(saved.project));
    await page.screenshot({ path: path.join(evidence, 'editor-reopened.png') });
    row.status = 'passed'; row.projectId = reopened.project.id; row.schemaVersion = reopened.project.schemaVersion;
    row.inventory = compatibilityStoryInventory(reopened.project);
    await fs.copyFile(file, path.join(evidence, 'saved.project.json'));
    return reopened.project;
  } catch (error) { row.status = 'failed'; row.error = String(error); throw error; }
  finally { if (app) await closeDesktop(app, name + '-reopen'); await writeReport(); }
}

async function migratedDocument(name: string, sourceFile: string, work: string, evidence: string) {
  const source = path.join(work, 'document'), file = path.join(source, 'project.vns.json');
  const copied = await copyCompatibilityProject(sourceFile, source);
  const session = await loadProject(file);
  assertReleasedProjectIdentity(copied.raw, session.project);
  assert.deepEqual(await fs.readFile(file), copied.bytes, '打开不能重写旧原文档。');
  if (copied.parsed.migrated) assert.deepEqual(await fs.readFile(file + '.before-migration'), copied.bytes);
  const saved = await saveProject(file, session.project), reopened = await loadProject(file);
  assertReleasedProjectIdentity(copied.raw, reopened.project);
  assert.equal(parseProject(reopened.project).migrated, false);
  assert.deepEqual(saved.project.ui, reopened.project.ui);
  assert.deepEqual(projectGraphs(saved.project), projectGraphs(reopened.project));
  await fs.mkdir(evidence, { recursive: true });
  await fs.writeFile(path.join(evidence, 'original.project.json'), copied.bytes);
  await fs.copyFile(file, path.join(evidence, 'migrated.project.json'));
  await assertCompatibilityFilesUnchanged(copied.originalHashes);
  return { name, migrated: copied.parsed.migrated, originalSha256: copied.originalHashes[path.resolve(sourceFile)], before: compatibilityStoryInventory(session.project), after: compatibilityStoryInventory(reopened.project), originalHashes: copied.originalHashes };
}

function compareHistoricalState(before: HistoricalSnapshot, after: HistoricalSnapshot, project: Project) {
  assert.deepEqual(after.variables, before.variables, '旧档恢复不得重新执行状态修改或页面回调。');
  assert.deepEqual(after.openPages, before.openPages);
  assert.equal(after.contexts, 1);
  const live = new Set(Object.keys(before.openPages));
  for (const [page, screens] of Object.entries(uiPageHostScreens)) if (screens.some(screen => before.screens.includes(screen))) live.add('ui:' + page);
  const owners = new Map(declaredUiComponents(project).map(component => [component.id, component.page === 'custom' ? project.ui.customPages.find(page => page.components.some(row => row.id === component.id))?.id : 'ui:' + component.page]));
  for (const [id, value] of Object.entries(before.overrides)) {
    if (live.has(owners.get(id) ?? '')) assert.deepEqual(after.overrides[id], value, '活动页属性应恢复：' + id);
    else assert.equal(Object.hasOwn(after.overrides, id), false, '已关闭页面不得带入新的生命周期：' + id);
  }
}

function historicalStoryAnchor(snapshot: HistoricalSnapshot) {
  assert.ok(snapshot.node && snapshot.line, '原发行工程用例必须停在真实对白锚点。');
  assert.ok(Array.isArray(snapshot.returnStack), '原生快照必须记录返回栈。');
  return { node: snapshot.node, line: snapshot.line, returnStack: snapshot.returnStack };
}

function nativeSaveSlots(slots: readonly string[]) {
  return (relative: string) => slots.some(slot => relative === slot + '.save' || relative === slot + '-LT1.save');
}

async function historicalSuite() {
  const rows = report.historical as Evidence[];
  const scenarioFailures: Error[] = [];
  for (const release of compatibilityReleases) {
    if (historicalScenarios.size && ![...historicalScenarios].some(id => id.startsWith(release.version + '/'))) continue;
    const archiveEvidence = path.join(output, 'historical', release.version, 'archive');
    const extracted = await extractCompatibilityRelease(root, scratch, archiveEvidence, release, path.join(sdk, 'lib/py3-windows-x86_64/python.exe'));
    rows.push({ release: release.version, kind: 'archive-provenance', archive: release.archive, archiveSha256: release.archiveSha256, executableSha256: release.executableSha256, asarSha256: release.asarSha256, provenance: release.provenance });
    for (const entry of release.projects) {
      const source = containedPath(extracted.destination, entry.archiveEntry);
      assertCompatibilityReleaseDocument(entry, await fs.readFile(source));
      const work = path.join(scratch, 'document-' + release.version + '-' + entry.id);
      const evidence = path.join(output, 'historical', release.version, 'document-' + entry.id);
      rows.push({ release: release.version, kind: 'untouched-archive-document', ...await migratedDocument(entry.id, source, work, evidence) });
    }
    const scenarios = [
      ...release.projects.map(entry => ({ id: 'untouched-' + entry.id, entry, authored: false })),
      { id: 'authored-derived', entry: release.projects.find(entry => entry.id === 'example')!, authored: true },
    ];
    for (const scenario of scenarios) {
      if (historicalScenarios.size && !historicalScenarios.has(release.version + '/' + scenario.id)) continue;
      try { await historicalNativeScenario(release, extracted, scenario); }
      catch (error) {
        const evidence = path.join(output, 'historical', release.version, scenario.id);
        const detail = error instanceof Error ? error.stack ?? error.message : String(error);
        rows.push({ release: release.version, scenario: scenario.id, kind: 'native-scenario-failure', status: 'failed', error: detail, evidence: path.relative(output, evidence) });
        scenarioFailures.push(new Error(release.version + '/' + scenario.id + ': ' + detail));
        await writeReport();
      }
    }
    assert.equal(await compatibilityDigest(containedPath(root, release.archive)), release.archiveSha256);
  }
  if (scenarioFailures.length) throw new AggregateError(scenarioFailures, scenarioFailures.map(error => error.message).join('\n'));
}

async function historicalNativeScenario(
  release: CompatibilityRelease, extracted: Awaited<ReturnType<typeof extractCompatibilityRelease>>,
  scenario: { id: string; entry: CompatibilityRelease['projects'][number]; authored: boolean },
) {
  const work = path.join(scratch, 'h' + release.version.at(-1) + (scenario.authored ? 'd' : scenario.entry.id === 'example' ? 'e' : 'a'));
  const evidence = path.join(output, 'historical', release.version, scenario.id);
  const source = path.join(work, 'source'), profile = path.join(work, 'p');
  const oldGame = path.join(work, 'producer-game'), nextGame = path.join(work, 'consumer-game'), saves = path.join(work, 'saves');
  await fs.mkdir(work); await fs.mkdir(evidence, { recursive: true });
  const extractedFile = containedPath(extracted.destination, scenario.entry.archiveEntry);
  const raw = assertCompatibilityReleaseDocument(scenario.entry, await fs.readFile(extractedFile));
  await fs.cp(path.dirname(extractedFile), source, { recursive: true, force: false, errorOnExist: true });
  const authored = scenario.authored ? authorCompatibilityReleaseFixture(raw, release.version) : undefined;
  const input = authored?.project ?? raw, file = path.join(source, 'project.vns.json');
  if (authored) await fs.writeFile(file, JSON.stringify(input, null, 2));
  await fs.copyFile(file, path.join(evidence, 'producer-input.project.json'));
  let app: ElectronApplication | undefined;
  let oldProject: Project | undefined;
  let producerPreviewStatus: 'first-frame-confirmed' | 'compiled-first-frame-unconfirmed' | undefined;
  try {
    app = await launchDesktopFixture({ root, profile, projectFile: file, release: extracted.launch });
    const page = await compatibilityDesktopWindow(app), initial = await page.evaluate(() => window.studio!.getInitial());
    assert.equal(initial.project.id, input.id);
    const saved = await page.evaluate(project => window.studio!.save(project), input);
    assert.ok(saved?.project); oldProject = saved.project;
    assertReleasedProjectIdentity(input, oldProject);
    await fs.copyFile(file, path.join(evidence, 'producer-normalized.project.json'));
    const generated = await page.evaluate(project => window.studio!.preview(project, { mode: 'window' }), oldProject);
    await fs.writeFile(path.join(evidence, 'producer-build.log'), generated.log + '\n' + JSON.stringify(generated.diagnostics));
    const firstFrameTimedOut = !generated.ok && generated.diagnostics.some(item => item.severity === 'error')
      && generated.diagnostics.filter(item => item.severity === 'error').every(item => item.message.startsWith('等待游戏画面超过 30 秒'));
    assert.ok((generated.ok || firstFrameTimedOut) && generated.buildPath, '真实旧编辑器必须生成旧游戏。');
    const generatedPath = await fs.realpath(path.resolve(generated.buildPath));
    const relative = path.relative(await fs.realpath(profile), generatedPath);
    assert.ok(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), '旧编译器只能写隔离 profile。');
    await page.evaluate(() => window.studio!.controlPreview?.('stop'));
    for (const compiled of ['story.rpyc', 'screens.rpyc', 'options.rpyc']) {
      const info = await fs.stat(containedPath(generatedPath, 'game/' + compiled));
      assert.ok(info.isFile() && info.size > 0, '真实旧编辑器必须留下编译产物：' + compiled);
    }
    producerPreviewStatus = firstFrameTimedOut ? 'compiled-first-frame-unconfirmed' : 'first-frame-confirmed';
    await fs.writeFile(path.join(evidence, 'producer-preview.json'), JSON.stringify({ status: producerPreviewStatus, diagnostics: generated.diagnostics }, null, 2));
    await preserveNative(generatedPath, path.join(evidence, 'producer-preview'));
    await fs.cp(generatedPath, oldGame, { recursive: true, force: false, errorOnExist: true });
    await page.screenshot({ path: path.join(evidence, 'producer-editor.png') });
  } finally {
    if (app) {
      try { await (await app.firstWindow()).evaluate(() => window.studio!.controlPreview?.('stop')); }
      finally { await closeDesktop(app, 'release-' + release.version + '-' + scenario.id); }
    }
  }
  await fs.copyFile(path.join(work, 'tested-app.json'), path.join(evidence, 'producer-binaries.json'));
  const compiledHashes = await treeDigests(path.join(oldGame, 'game'), name => /\.rpyc?$/.test(name));
  await fs.writeFile(path.join(evidence, 'producer-generated-sha256.json'), JSON.stringify(compiledHashes, null, 2));
  await preserveCompiledGame(oldGame, path.join(evidence, 'producer-compiled'));
  const selected = new Set(['say', 'save', 'load', 'release_waiting', 'release_overlay', 'rollback']);
  const cases = releasedNativeCases(oldProject!, authored).filter(row => !authored || selected.has(row.key)).map(row => row.key === 'rollback' ? {
    ...row, setup: row.setup.flatMap(step => step === '    advance until "历史兼容锚点二。"' ? ['    click pos (24, 24)', '    pause until "历史兼容锚点二。"'] : [step]),
  } : row);
  assert.equal(cases.length, authored ? 6 : 1);
  const prefix = 'v' + release.version.replaceAll('.', '') + '_';
  const probe = releasedProbeSource(oldProject!).replace('result = dict(engine=', 'result = dict(pid=os.getpid(), savedir=config.savedir, node=getattr(renpy.store, "vn_current_node", None), line=getattr(renpy.store, "vn_current_line", None), returnStack=list(renpy.get_return_stack()), engine=');
  await fs.writeFile(path.join(oldGame, 'game/release-probe.rpy'), probe);
  await fs.writeFile(path.join(evidence, 'release-probe.rpy'), probe);
  let producerTests = releasedProducerTests(cases, release.version === '0.8.0' ? authored : undefined).replaceAll('v080_', prefix);
  if (!authored) producerTests = producerTests.replace('    run FileSave(', '    run Function(release_snapshot, "untouched_before_save")\n    run FileSave(');
  const producerEvidence = path.join(evidence, 'producer-native');
  const producerEnv = { VNS_RELEASE_SNAPSHOT_DIR: path.join(producerEvidence, 'snapshots') };
  await nativeCase('release-' + release.version + '-' + scenario.id + '-producer', extracted.sdk, oldGame, saves, producerEvidence, producerTests, cases.length + (authored && release.version === '0.8.0' ? 2 : 0), producerEnv);
  const accept = nativeSaveSlots(cases.map(row => prefix + row.key));
  const oldSaves = await treeDigests(saves, accept);
  const saveInventory = await treeDigests(saves, name => name.endsWith('.save'));
  await fs.writeFile(path.join(evidence, 'producer-save-inventory.json'), JSON.stringify(saveInventory, null, 2));
  assert.equal(Object.keys(oldSaves).length, cases.length, '每一条旧档用例必须有真实旧引擎生成的 .save：' + Object.keys(saveInventory).join(', '));
  await copyEvidenceFiles(saves, oldSaves, path.join(evidence, 'producer-saves'));
  await fs.cp(oldGame, nextGame, { recursive: true, force: false, errorOnExist: true, filter: source => path.relative(oldGame, source) !== path.join('game', 'saves') });
  const migrated = await loadProject(file);
  assertReleasedProjectIdentity(oldProject!, migrated.project);
  const next = (await saveProject(file, migrated.project)).project;
  assertReleasedProjectIdentity(oldProject!, (await loadProject(file)).project);
  await fs.copyFile(file, path.join(evidence, 'consumer.project.json'));
  await build('release-' + release.version + '-' + scenario.id + '-consumer', next, source, nextGame, path.join(evidence, 'consumer-build'));
  const consumerEvidence = path.join(evidence, 'consumer-native');
  let consumerTests = releasedConsumerTests(cases).replaceAll('v081_', 'v_current_').replaceAll('v080_', prefix);
  if (release.version !== '0.8.0') consumerTests = consumerTests.replaceAll(' and vn_ui_page_migration_source == 0', '');
  await nativeCase('release-' + release.version + '-' + scenario.id + '-consumer', sdk, nextGame, saves, consumerEvidence, consumerTests, cases.length, { VNS_RELEASE_SNAPSHOT_DIR: path.join(consumerEvidence, 'snapshots') });
  assert.deepEqual(await treeDigests(saves, accept), oldSaves, '原旧档不得被消费者或再存档覆盖。');
  let storyAnchor: ReturnType<typeof historicalStoryAnchor> | undefined;
  for (const row of cases) {
    const read = (directory: string, key: string) => fs.readFile(path.join(directory, 'snapshots', key + '.json'), 'utf8').then(text => JSON.parse(text) as HistoricalSnapshot);
    const before = await read(producerEvidence, row.key), after = await read(consumerEvidence, row.key), resaved = await read(consumerEvidence, row.key + '_resaved');
    assert.equal(path.relative(saves, before.savedir), ''); assert.equal(path.relative(saves, after.savedir), '');
    assert.ok(Number.isSafeInteger(before.pid) && before.pid > 0 && Number.isSafeInteger(after.pid) && after.pid > 0);
    if (row.valueId && row.saveScope === 'base') {
      const expected = 'touched:' + (row.key === 'rollback' ? 'say' : row.key);
      for (const [phase, snapshot] of [['旧版读回', before], ['跨版本读回', after], ['再存再读', resaved]] as const) {
        assert.equal((snapshot.overrides[row.valueId] as { text?: unknown } | undefined)?.text, expected, `${row.key} ${phase}必须保留实际修改过的页面文字属性：${row.valueId}`);
      }
    }
    compareHistoricalState(before, after, next);
    assert.equal(after.pageSchema, 1);
    assert.deepEqual(resaved.variables, after.variables); assert.deepEqual(resaved.openPages, after.openPages);
    assert.deepEqual(resaved.overrides, after.overrides); assert.deepEqual(resaved.migrations, after.migrations);
    if (!authored) {
      storyAnchor = historicalStoryAnchor(await read(producerEvidence, 'untouched_before_save'));
      assert.deepEqual(historicalStoryAnchor(before), storyAnchor, '旧引擎必须先读回实际保存的对白。');
      assert.deepEqual(historicalStoryAnchor(after), storyAnchor, '当前引擎必须读回同一条旧对白和返回栈。');
      assert.deepEqual(historicalStoryAnchor(resaved), storyAnchor, '再存再读必须保留对白和返回栈。');
    }
    if (row.saveScope === 'base-only') assert.equal(after.screens.includes(row.host), false, '临时菜单不得恢复为活动回调。');
    if (row.key === 'rollback') compareHistoricalState(await read(producerEvidence, 'rollback_anchor'), await read(consumerEvidence, 'rollback_anchor'), next);
  }
  (report.historical as Evidence[]).push({ release: release.version, scenario: scenario.id, kind: authored ? 'authored-input-compiled-by-real-release' : 'untouched-release-native-save', producerBuildMode: 'released-editor-window-preview', producerPreviewStatus, consumerBuildMode: 'current-release-mode', projectSha256: scenario.entry.sha256, storyAnchor, cases: cases.map(({ key, host, saveScope }) => ({ key, host, saveScope })), producerSaves: oldSaves, historicalLimitations: release.version === '0.8.0' && authored ? ['标题不可存档', '存读档菜单仅保存基础剧情上下文', '未覆盖 0.8.0 不存在的键盘控件或活动结束页'] : [] });
  assertCompatibilityReleaseDocument(scenario.entry, await fs.readFile(extractedFile));
  await writeReport();
}

async function currentSuite() {
  const work = path.join(scratch, 'current'), source = path.join(work, 'source'), saves = path.join(work, 'saves');
  const game = path.join(work, 'producer-game'), baseline = path.join(work, 'compiled-baseline');
  await fs.mkdir(source, { recursive: true });
  const original = createEditorCompatibilityFixture(), file = path.join(source, 'project.vns.json');
  await saveProject(file, original);
  const producerEvidence = path.join(output, 'current', 'producer');
  const producer = await desktopRoundTrip('current-default-producer', file, original, work, path.join(producerEvidence, 'desktop'));
  await build('current-default-producer', producer, source, game, path.join(producerEvidence, 'build'));
  await preserveCompiledGame(game, baseline);
  const baselineHashes = await treeDigests(baseline, name => name.endsWith('.rpyc'));
  await copyEvidenceFiles(baseline, baselineHashes, path.join(producerEvidence, 'compiled-baseline'));
  await nativeCase('current-default-producer', sdk, game, saves, path.join(producerEvidence, 'native'), compatibilityCurrentProducer(producer, path.join(producerEvidence, 'native'), saves), 1);
  const acceptSave = nativeSaveSlots([compatibilityIds.choiceSlot, compatibilityIds.checkpointSlot]);
  const originalSaves = await treeDigests(saves, acceptSave);
  assert.equal(Object.keys(originalSaves).length, 2);
  await copyEvidenceFiles(saves, originalSaves, path.join(producerEvidence, 'current-producer-saves'));
  const revised = reviseEditorCompatibilityFixture(producer);
  const variants: { id: string; project: Project; packageSource?: Evidence }[] = [{ id: 'default', project: revised }];
  for (const skin of compatibilitySkinPackages) {
    const adopted = await applyEditorCompatibilitySkin(revised, root, skin.packageId);
    variants.push({ id: skin.id, project: adopted.project, packageSource: adopted.source });
  }
  const full = variants.find(variant => variant.id === 'wayfarer-full')!;
  variants.push({ id: 'objects', project: compatibilityObjectVariant(full.project), packageSource: full.packageSource });
  for (const variant of variants) {
    const variantWork = path.join(work, variant.id), variantSource = path.join(variantWork, 'source');
    const variantGame = path.join(variantWork, 'game'), evidence = path.join(output, 'current', variant.id);
    await fs.mkdir(variantSource, { recursive: true });
    const projectFile = path.join(variantSource, 'project.vns.json');
    await saveProject(projectFile, variant.project);
    const reopened = await desktopRoundTrip('current-' + variant.id, projectFile, variant.project, variantWork, path.join(evidence, 'desktop'));
    assertCompatibilityIdentity(producer, reopened);
    await fs.cp(baseline, path.join(variantGame, 'old-game'), { recursive: true, force: false, errorOnExist: true });
    await build('current-' + variant.id, reopened, variantSource, variantGame, path.join(evidence, 'build'));
    const nativeEvidence = path.join(evidence, 'native');
    await nativeCase('current-' + variant.id, sdk, variantGame, saves, nativeEvidence, compatibilityCurrentConsumer(reopened, nativeEvidence, saves, variant.id), 2);
    const process = JSON.parse(await fs.readFile(path.join(nativeEvidence, 'traces/process.json'), 'utf8')).values;
    assert.equal(path.relative(saves, process.savedir), ''); assert.match(process.engine, /8\.5\.3/);
    const profile = JSON.parse(await fs.readFile(path.join(nativeEvidence, 'traces/player-profile.json'), 'utf8')).values;
    assert.equal(path.relative(saves, profile.savedir), '');
    assert.ok(Math.abs(profile.music - .37) < .001 && Math.abs(profile.sound - .63) < .001);
    assert.deepEqual(await treeDigests(saves, acceptSave), originalSaves);
    assert.deepEqual(await treeDigests(baseline, name => name.endsWith('.rpyc')), baselineHashes);
    (report.current as Evidence[]).push({ id: variant.id, sourceKind: 'current-version-cross-ui', schemaVersion: reopened.schemaVersion, package: variant.packageSource ?? null, originalSaves, originalCompiled: baselineHashes, retainedPlayerProfile: profile, inventory: compatibilityStoryInventory(reopened), objectRoots: declaredUiComponents(reopened).filter(row => row.objectRoot).length });
    await writeReport();
  }
}

const martialTuple = '(vn_var_martial_day, vn_var_martial_courage, vn_var_martial_skill, vn_var_martial_roll, vn_var_martial_score, vn_var_martial_passed, vn_var_martial_settled, vn_var_martial_settlements, vn_var_martial_state_version, vn_var_martial_result_text)';

function martialProducer(output: string, saves: string) {
  const quote = pythonLiteral;
  return `${compatibilityNativePrelude(output, saves)}
testcase martial_current_producer_saves_settlement:
    pause until screen "main_menu"
    run Start()
    pause until ${quote(martialGrowthText.introduction)}
    advance until screen "choice"
    click "守夜巡山（胆识＋2）"
    pause until ${quote(martialGrowthText.training)}
    assert eval (vn_var_martial_day, vn_var_martial_courage, vn_var_martial_skill) == (2, 5, 2)
    advance until ${quote(martialGrowthText.result)}
    assert eval vn_var_martial_settled is True and vn_var_martial_settlements == 1
    assert eval 1 <= vn_var_martial_roll <= 6 and vn_var_martial_score == 7 + vn_var_martial_roll
    run FileSave("qa_compat_martial_result", confirm=False, slot=True)
    assert eval renpy.can_load("qa_compat_martial_result")
    $ qa_trace("martial-producer", state=list(${martialTuple}), savedir=config.savedir, engine=renpy.version_string)
    screenshot "settlement-saved.png"
    advance until ${quote(martialGrowthText.revisit)}
    assert eval vn_var_martial_settlements == 1
    run Rollback() until ${quote(martialGrowthText.introduction)}
    assert eval (vn_var_martial_day, vn_var_martial_courage, vn_var_martial_skill, vn_var_martial_settlements) == (1, 3, 2, 0)
    screenshot "settlement-rolled-back.png"
`;
}

function martialConsumer(output: string, saves: string, expected: unknown[], variant: string) {
  const quote = pythonLiteral;
  return `${compatibilityNativePrelude(output, saves)}
testcase martial_${variant.replaceAll('-', '_')}_loads_without_repeating_settlement:
    pause until screen "main_menu"
    run FileLoad("qa_compat_martial_result", confirm=False, slot=True)
    pause until ${quote(martialGrowthText.result)}
    assert eval list(${martialTuple}) == ${quote(expected)}
    assert eval vn_var_martial_settlements == 1
    assert eval qa_compat_widget_text("say", "vn_component_martial_trial_total") == str(int(vn_var_martial_score))
    screenshot "settlement-loaded.png"
    run FileSave(${quote('qa_compat_martial_resaved_' + variant)}, confirm=False, slot=True)
    run FileLoad(${quote('qa_compat_martial_resaved_' + variant)}, confirm=False, slot=True)
    pause until ${quote(martialGrowthText.result)}
    assert eval list(${martialTuple}) == ${quote(expected)}
    advance until ${quote(martialGrowthText.revisit)}
    assert eval list(${martialTuple}) == ${quote(expected)} and vn_var_martial_settlements == 1
    screenshot "settlement-revisited.png"
    run Rollback() until ${quote(martialGrowthText.introduction)}
    assert eval (vn_var_martial_day, vn_var_martial_courage, vn_var_martial_skill, vn_var_martial_settlements) == (1, 3, 2, 0)
    advance until screen "choice"
    click "溪边练步（身法＋2）"
    pause until ${quote(martialGrowthText.training)}
    assert eval (vn_var_martial_day, vn_var_martial_courage, vn_var_martial_skill) == (2, 3, 4)
    advance until ${quote(martialGrowthText.result)}
    assert eval vn_var_martial_settlements == 1 and vn_var_martial_score == 7 + vn_var_martial_roll
    $ qa_trace("martial-consumer", state=list(${martialTuple}), savedir=config.savedir, engine=renpy.version_string)
    screenshot "alternate-settlement.png"
`;
}

async function martialSuite() {
  const work = path.join(scratch, 'martial'), source = path.join(work, 'producer-source'), saves = path.join(work, 'saves');
  const input = await copyCompatibilityProject(path.join(root, 'resources/templates/studio-martial-growth/project.vns.json'), source);
  const file = path.join(source, 'project.vns.json'), loaded = await loadProject(file);
  const producer = (await saveProject(file, loaded.project)).project;
  const game = path.join(work, 'producer-game'), baseline = path.join(work, 'compiled-baseline');
  const producerEvidence = path.join(output, 'martial', 'producer');
  await desktopRoundTrip('martial-current-producer', file, producer, work, path.join(producerEvidence, 'desktop'));
  await build('martial-current-producer', producer, source, game, path.join(producerEvidence, 'build'));
  await preserveCompiledGame(game, baseline);
  await nativeCase('martial-current-producer', sdk, game, saves, path.join(producerEvidence, 'native'), martialProducer(path.join(producerEvidence, 'native'), saves), 1);
  const expected = JSON.parse(await fs.readFile(path.join(producerEvidence, 'native/traces/martial-producer.json'), 'utf8')).values.state as unknown[];
  const accept = nativeSaveSlots(['qa_compat_martial_result']);
  const originalSaves = await treeDigests(saves, accept); assert.equal(Object.keys(originalSaves).length, 1);
  await copyEvidenceFiles(saves, originalSaves, path.join(producerEvidence, 'current-producer-saves'));
  const night = structuredClone(producer); night.ui.activeInstanceId = martialGrowthIds.night; night.version = '1.0.1';
  assert.ok(night.ui.instances?.some(scheme => scheme.id === martialGrowthIds.night));
  const variants = [{ id: 'night', project: night }, { id: 'objects', project: compatibilityObjectVariant(night) }];
  for (const variant of variants) {
    const variantWork = path.join(work, variant.id), variantSource = path.join(variantWork, 'source'), variantGame = path.join(variantWork, 'game');
    const evidence = path.join(output, 'martial', variant.id), projectFile = path.join(variantSource, 'project.vns.json');
    await fs.mkdir(variantSource, { recursive: true }); await saveProject(projectFile, variant.project);
    const reopened = await desktopRoundTrip('martial-' + variant.id, projectFile, variant.project, variantWork, path.join(evidence, 'desktop'));
    assertCompatibilityIdentity(producer, reopened);
    await fs.cp(baseline, path.join(variantGame, 'old-game'), { recursive: true, force: false, errorOnExist: true });
    await build('martial-' + variant.id, reopened, variantSource, variantGame, path.join(evidence, 'build'));
    await nativeCase('martial-' + variant.id, sdk, variantGame, saves, path.join(evidence, 'native'), martialConsumer(path.join(evidence, 'native'), saves, expected, variant.id), 1);
    assert.deepEqual(await treeDigests(saves, accept), originalSaves);
    (report.martial as Evidence[]).push({ id: variant.id, sourceKind: 'current-martial-sample-upgrade-and-cross-ui', originalSavedState: expected, originalSaves, activeScheme: reopened.ui.activeInstanceId, schemaVersion: reopened.schemaVersion });
  }
  await assertCompatibilityFilesUnchanged(input.originalHashes);
  await writeReport();
}

interface AdaptationAnchor { node: string; first: string; next: string }

function adaptationSource(project: Project, output: string, saves: string, id: string, anchor: AdaptationAnchor) {
  const quote = pythonLiteral;
  const variableValues = (persistent: boolean) => '{' + project.variables.filter(variable => !variable.source && variable.persistent === persistent)
    .map(variable => `${quote(variable.id)}: ${variableReference(project, variable.id)}`).join(', ') + '}';
  const atLine = (line: string) => `vn_current_node == ${quote(anchor.node)} and vn_current_line == ${quote(line)} and renpy.get_screen("say") is not None`;
  return `${compatibilityNativePrelude(output, saves)}
init python:
    import types as qa_compat_local_types
    qa_compat_local_state = qa_compat_local_types.SimpleNamespace(before=None)
    def qa_compat_local_values():
        return dict(node=vn_current_node, line=vn_current_line, savedVariables=${variableValues(false)}, playerPersistentVariables=${variableValues(true)}, returnStack=list(renpy.get_return_stack()))
testcase adaptation_${id}_saves_and_loads_actual_local_state:
    pause until screen "main_menu"
    screenshot "title.png"
    run Start()
    pause until eval (${atLine(anchor.first)})
    $ qa_compat_local_state.before = qa_compat_local_values()
    $ qa_trace("local-before-save", state=qa_compat_local_state.before)
    run FileSave(${quote('qa_compat_local_' + id)}, confirm=False, slot=True)
    assert eval renpy.can_load(${quote('qa_compat_local_' + id)})
    screenshot "dialogue-saved.png"
    advance
    pause until eval (${atLine(anchor.next)})
    assert eval vn_current_line != qa_compat_local_state.before["line"]
    $ qa_trace("local-after-advance", state=qa_compat_local_values())
    run FileLoad(${quote('qa_compat_local_' + id)}, confirm=False, slot=True)
    pause until eval (${atLine(anchor.first)})
    assert eval qa_compat_local_values() == qa_compat_local_state.before
    $ qa_trace("local-state", state=qa_compat_local_values(), savedir=config.savedir, engine=renpy.version_string)
    screenshot "dialogue-loaded.png"
`;
}

async function adaptationsSuite() {
  const sources = [
    { id: 'aihong', file: path.join(root, 'resources/templates/aihong/project.vns.json'), anchor: { node: 'opening', first: 'opening_line_1', next: 'opening_line_2' } },
    { id: 'hungry_lamb', file: path.resolve(root, '../示例作品/饿殍·城外歇脚（原版界面对照）/project.vns.json'), anchor: { node: 'opening', first: 'line_road', next: 'line_arrival' } },
  ];
  for (const input of sources) {
    const info = await fs.stat(input.file).catch(error => { if (!missing(error)) throw error; });
    if (!info) {
      (report.adaptations as Evidence[]).push({ id: input.id, source: input.file, status: 'unavailable', reason: '本机适配工程不存在；没有重新生成或假造输入。' });
      continue;
    }
    const work = path.join(scratch, 'adaptation-' + input.id), evidence = path.join(output, 'adaptations', input.id);
    const source = path.join(work, 'source'), game = path.join(work, 'game'), saves = path.join(work, 'saves');
    const copied = await copyCompatibilityProject(input.file, source), file = path.join(source, 'project.vns.json');
    const loaded = await loadProject(file); assertReleasedProjectIdentity(copied.raw, loaded.project);
    const saved = (await saveProject(file, loaded.project)).project;
    const reopened = await desktopRoundTrip('adaptation-' + input.id, file, saved, work, path.join(evidence, 'desktop'));
    assertReleasedProjectIdentity(copied.raw, reopened);
    await build('adaptation-' + input.id, reopened, source, game, path.join(evidence, 'build'));
    await nativeCase('adaptation-' + input.id, sdk, game, saves, path.join(evidence, 'native'), adaptationSource(reopened, path.join(evidence, 'native'), saves, input.id, input.anchor), 1);
    const files = await treeDigests(saves, nativeSaveSlots(['qa_compat_local_' + input.id]));
    assert.equal(Object.keys(files).length, 1);
    await copyEvidenceFiles(saves, files, path.join(evidence, 'current-adaptation-saves'));
    await assertCompatibilityFilesUnchanged(copied.originalHashes);
    (report.adaptations as Evidence[]).push({ id: input.id, source: input.file, status: 'passed', kind: 'existing-local-adaptation-current-version', storyAnchor: input.anchor, originalHashes: copied.originalHashes, originalInventory: compatibilityStoryInventory(saved), savedInventory: compatibilityStoryInventory(reopened), nativeSave: files });
    await writeReport();
  }
}

try {
  const temporary = path.join(scratch, 'temp'); await fs.mkdir(temporary);
  process.env.TEMP = temporary; process.env.TMP = temporary;
  await isolateRenpySaves(scratch);
  await fs.access(path.join(sdk, 'renpy.py'));
  await fs.access(path.join(sdk, 'lib/py3-windows-x86_64/python.exe'));
  await fs.writeFile(path.join(output, 'requested-matrix.json'), JSON.stringify({ suites: [...suites], historicalReleases: suites.has('historical') ? compatibilityReleases.filter(release => !historicalScenarios.size || [...historicalScenarios].some(id => id.startsWith(release.version + '/'))) : [], historicalScenarios: [...historicalScenarios], currentSkins: suites.has('current') ? ['default', ...compatibilitySkinPackages.map(skin => skin.id), 'objects'] : [], historicalSavesAreGeneratedByPinnedReleasedBinary: true, currentGeneratedSavesAreNotHistorical: true }, null, 2));
  if (suites.has('historical')) await historicalSuite();
  if (suites.has('current')) await currentSuite();
  if (suites.has('martial')) await martialSuite();
  if (suites.has('adaptations')) await adaptationsSuite();
} catch (error) { failure = error; }
finally {
  for (const game of games) {
    try { await preserveNative(game.directory, game.evidence); }
    catch (error) { failure ??= error; report.preservationError = String(error); }
  }
  for (const [name, value] of Object.entries(previousEnvironment)) {
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
  try {
    report.cleanup = await cleanScratch();
    await fs.writeFile(path.join(output, 'cleanup.json'), JSON.stringify(report.cleanup, null, 2));
  } catch (error) { failure ??= error; report.cleanupError = String(error); }
  report.status = failure ? 'failed' : 'passed';
  report.actualNativeCases = nativeRows.reduce((total, row) => total + (typeof row.cases === 'number' ? row.cases : 0), 0);
  report.actualPassedNativeCases = nativeRows.reduce((total, row) => total + (typeof row.passedCases === 'number' ? row.passedCases : 0), 0);
  report.actualNativeAssertions = nativeRows.reduce((total, row) => total + (typeof row.runtimeAssertions === 'number' ? row.runtimeAssertions : 0), 0);
  report.actualPassedNativeAssertions = nativeRows.reduce((total, row) => total + (typeof row.passedAssertions === 'number' ? row.passedAssertions : 0), 0);
  if (failure) report.error = failure instanceof Error ? failure.stack : String(failure);
  await writeReport();
  console.log(path.join(output, 'report.json'));
}
if (failure) throw failure;
