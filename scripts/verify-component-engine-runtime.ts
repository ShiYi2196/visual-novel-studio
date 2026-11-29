import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extensionMediaDigest, extensionMediaPath } from '../src/core/extension-package';
import { planExtension } from '../src/core/extensions';
import { createProject, effectiveUiComponents, type Project } from '../src/core/model';
import { exportExtension } from '../src/desktop/extension-export';
import { ExtensionLibrary, extensionManifestFile, readExtensionFolder } from '../src/desktop/extension-library';
import { loadProject, saveProject } from '../src/desktop/project-store';
import { buildProject, runRenpy } from '../src/runtime/service';
import { componentEngineEvidenceRoot, componentEngineFixture, componentEngineIds, componentEngineMetadata, componentEngineSelection, componentVariables, writeComponentEngineAssets } from './lib/component-engine-fixture';
import { componentNativeCases, installedComponentNativeView } from './lib/component-engine-native-cases';
import { finishFlowNativeVerification, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const workspace = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
assert.equal((await fs.realpath(process.cwd())).toLowerCase(), workspace.toLowerCase());
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk');
const stageOnly = process.env.VNS_COMPONENT_ENGINE_MODE === 'stage';
let parent = workspace;
for (const segment of [...componentEngineEvidenceRoot.split('/'), 'runtime']) {
  const next = path.join(parent, segment);
  await fs.mkdir(next).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
  assert.equal((await fs.realpath(next)).toLowerCase(), next.toLowerCase());
  parent = next;
}
const deliverables = path.join(workspace, componentEngineEvidenceRoot, 'deliverables');
await fs.mkdir(deliverables, { recursive: true });
assert.equal((await fs.realpath(deliverables)).toLowerCase(), deliverables.toLowerCase());
const output = await fs.mkdtemp(path.join(parent, 'run-'));
const scratch = path.join(output, 'scratch');
const packages = path.join(deliverables, path.basename(output));
const isolated = {
  APPDATA: path.join(scratch, 'appdata'), LOCALAPPDATA: path.join(scratch, 'local'), TEMP: path.join(scratch, 'temp'),
  TMP: path.join(scratch, 'temp'), TMPDIR: path.join(scratch, 'temp'), RENPY_PATH_TO_SAVES: path.join(scratch, 'renpy-saves'),
};
const previous = Object.fromEntries(Object.keys(isolated).map(key => [key, process.env[key]]));
const results: Record<string, Record<string, unknown>> = {};
const report: Record<string, unknown> = { suite: 'component-engine-runtime', scope: stageOnly ? 'stage-diagnostic' : 'complete', sdk, status: 'running', results };
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const writeJson = (directory: string, name: string, value: unknown) => fs.writeFile(path.join(directory, name), JSON.stringify(value, null, 2) + '\n');
let phase = '创建隔离夹具';
let failure: unknown;

async function runCase(name: 'author' | 'installed' | 'legacy', project: Project, source: string, cases: ReturnType<typeof componentNativeCases>) {
  phase = 'Ren’Py 8.5.3：' + name;
  const destination = path.join(output, name), game = path.join(scratch, `game-${name}`), saves = path.join(scratch, `saves-${name}`);
  const info: Record<string, unknown> = results[name] = { status: 'running', projectId: project.id, schemaVersion: project.schemaVersion, game, saves };
  await Promise.all([destination, saves].map(directory => fs.mkdir(directory)));
  const authored = cases.render(destination, saves, isolated.APPDATA);
  const previousSaves = process.env.RENPY_PATH_TO_SAVES;
  let error: unknown;
  try {
    await fs.writeFile(path.join(destination, 'testcases.rpy'), authored);
    const built = await buildProject({ project, projectDir: source, sdkRoot: sdk, outputDir: game, development: false });
    await fs.writeFile(path.join(destination, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
    assert.ok(built.ok, built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
    if (name === 'installed') {
      assert.equal(project.assets.length, 12);
      for (const asset of project.assets) {
        assert.equal(digest(await fs.readFile(path.join(game, 'game', asset.path))), extensionMediaDigest(asset.path));
      }
    }
    await fs.copyFile(path.join(game, 'build-manifest.json'), path.join(destination, 'build-manifest.json'));
    await fs.writeFile(path.join(game, 'game', 'testcases.rpy'), authored);
    const timeoutMs = name === 'author' ? 240_000 : name === 'installed' ? 180_000 : 90_000;
    const played = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saves, timeoutMs, env: { RENPY_RENDERER: 'gl2' } });
    await fs.writeFile(path.join(destination, 'runtime.log'), played.log);
    recordFlowNativeResult(info, authored, played, cases.names.length);
  } catch (caught) { error = caught; }
  const evidenceError = await finishFlowNativeVerification(destination, game, info, previousSaves, { cleanup: false });
  error ??= evidenceError;
  if (!error) {
    try {
      const trace = JSON.parse(await fs.readFile(path.join(destination, 'traces', 'engine.json'), 'utf8')).values;
      assert.equal(path.relative(saves, trace.savedir), '');
      assert.equal(path.relative(isolated.APPDATA, trace.appdata), '');
      assert.match(trace.version, /(?:^|\s)8\.5\.3(?:[.\s]|$)/);
      assert.ok(Number.isSafeInteger(trace.pid));
      for (const file of cases.shots) assert.ok((info.screenshots as string[]).some(item => path.basename(item) === file), `没有产生原生截图：${file}`);
      Object.assign(info, { status: 'passed', nativeProcess: trace, scenarios: cases.names });
    } catch (caught) { error = caught; }
  }
  if (error) Object.assign(info, { status: 'failed', error: String(error) });
  await writeJson(destination, 'report.json', info);
  if (error) throw error;
}

async function attempt(name: 'author' | 'installed' | 'legacy', run: () => Promise<void>) {
  try { await run(); }
  catch (error) {
    failure ??= error;
    Object.assign(results[name] ??= {}, { status: 'failed', error: String(error) });
  }
}

try {
  await fs.mkdir(scratch);
  await Promise.all([...new Set(Object.values(isolated))].map(directory => fs.mkdir(directory)));
  Object.assign(process.env, isolated);
  const fixture = componentEngineFixture();
  const authorDir = path.join(scratch, 'author'), oldDir = path.join(scratch, 'legacy'), receiverDir = path.join(scratch, 'installed');
  const libraryDir = path.join(scratch, 'library'), bundledDir = path.join(scratch, 'empty-bundled');
  await Promise.all([authorDir, oldDir, receiverDir, packages, libraryDir, bundledDir].map(directory => fs.mkdir(directory)));
  await writeComponentEngineAssets(fixture.project, authorDir);
  const authorFile = path.join(authorDir, 'project.vns.json');
  const author = (await saveProject(authorFile, fixture.project)).project;
  const authorSha256 = digest(await fs.readFile(authorFile));

  if (!stageOnly) {
    const sampleDirectory = path.join(packages, 'component-examples');
    await fs.mkdir(sampleDirectory);
    await writeComponentEngineAssets(author, sampleDirectory);
    await fs.copyFile(authorFile, path.join(sampleDirectory, 'project.vns.json'));
    for (const asset of author.assets) assert.equal(digest(await fs.readFile(path.join(sampleDirectory, asset.path))), digest(await fs.readFile(path.join(authorDir, asset.path))));
    await fs.writeFile(path.join(sampleDirectory, 'README.md'), '# 组件第二版示例\n\n使用本轮源码构建打开 project.vns.json。此目录是保留的交付示例，不属于验收临时目录。\n\n- 对白页有两个独立倒计时和十二个物品格子；点击格子可观察消息结果。\n- 组件定义分别使用脚本与蓝图，可查看字段、多事件、私有状态和能力声明。\n- 剧情继续进入舞台试点，可读取、移动角色和镜头，点击角色热区，完成后返回剧情。\n- 原生对白组件逐句建立；跨句计时应挂在持续打开的叠加页面。\n- 相邻扩展目录可作为本地组件包导入另一部作品，安装时须明确连接所需变量。\n\n真机报告在同轮 runtime/' + path.basename(output) + '/report.json；该报告通过后才表示本次示例已验收。\n');
    report.deliverableExample = path.join(sampleDirectory, 'project.vns.json');
  }

  await attempt('author', () => runCase('author', author, authorDir, componentNativeCases(fixture, 'author')));
  if (!stageOnly) await attempt('installed', async () => {
    phase = '真实组件扩展目录导出、读取、安装和采用';
    const folder = await exportExtension(author, authorDir, packages, componentEngineSelection, componentEngineMetadata);
    report.deliverablePackage = folder;
    const exported = await readExtensionFolder(folder);
    assert.equal(exported.manifest.id, componentEngineMetadata.id);
    assert.equal(exported.manifest.files.length, 12);
    assert.equal(new Set(exported.manifest.files.map(file => file.sha256)).size, 12);
    const components = exported.manifest.provides.filter(resource => resource.kind === 'component');
    assert.deepEqual(components.map(resource => resource.name).sort(), [fixture.graphs.countdown.name, fixture.graphs.itemCell.name, fixture.graphs.eventMatrix.name].sort());
    const required = Object.values(componentVariables);
    assert.deepEqual(exported.manifest.bindings.map(binding => binding.id).sort(), [...required].sort());
    assert.ok(exported.manifest.bindings.every(binding => binding.access === 'readWrite'));
    await writeJson(output, 'exported-manifest.json', exported.manifest);
    const library = new ExtensionLibrary(libraryDir, bundledDir);
    await library.add(path.join(folder, extensionManifestFile));
    const librarySource = await library.source(exported.manifest.id, exported.manifest.version);
    assert.deepEqual(librarySource.manifest, exported.manifest);
    const receiver = createProject('组件扩展接收工程 · 保留自身剧情');
    receiver.id = 'qa_component_engine_receiver';
    receiver.width = author.width;
    receiver.height = author.height;
    receiver.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
    const receiverPassage = receiver.nodes.find(node => node.kind === 'passage');
    assert.ok(receiverPassage?.kind === 'passage');
    const ownOpening = receiverPassage.lines[0];
    ownOpening.text = '接收作品自己的剧情，扩展没有覆盖它。';
    ownOpening.textPresentation = { speed: 'instant' };
    receiverPassage.lines.push({ id: 'qa_recipient_followup', text: '接收工程继续自己的第二句。', actions: [], textPresentation: { speed: 'instant' } });
    const ownFollowup = receiverPassage.lines[1];
    const bindings = Object.fromEntries(required.map(id => {
      const source = author.variables.find(variable => variable.id === id);
      assert.ok(source);
      const target = { ...structuredClone(source), id: id.replace('qa_component_', 'qa_recipient_'), name: `接收方 · ${source.name}` };
      receiver.variables.push(target);
      return [id, target.id];
    }));
    const receiverFile = path.join(receiverDir, 'project.vns.json');
    const blank = (await saveProject(receiverFile, receiver)).project;
    const unbound = planExtension(blank, { kind: 'install', packageId: exported.manifest.id }, librarySource);
    assert.equal(unbound.canApply, false, '缺少显式授权绑定不能安装。');
    const installation = planExtension(blank, { kind: 'install', packageId: exported.manifest.id, bindings }, librarySource);
    assert.ok(installation.canApply && installation.changed && installation.candidate, installation.problems.join('；'));
    const importedPage = installation.candidate.extensions?.installed.find(item => item.id === exported.manifest.id)?.resources.find(item => item.kind === 'page' && item.slot === 'say');
    assert.ok(importedPage);
    const adoption = planExtension(installation.candidate, { kind: 'adopt', packageId: exported.manifest.id, resourceId: importedPage.id });
    assert.ok(adoption.canApply && adoption.changed && adoption.candidate, adoption.problems.join('；'));
    assert.deepEqual(adoption.candidate.nodes, blank.nodes);
    assert.notEqual(adoption.candidate.id, author.id);
    assert.ok(adoption.candidate.schemaVersion >= 23);
    assert.equal(effectiveUiComponents(adoption.candidate.ui).filter(part => part.page === 'say' && part.kind === 'image').length, 12);
    const importedPaths = new Set(exported.manifest.files.map(file => extensionMediaPath(file.sha256, file.path)));
    await library.prepare(exported.manifest, receiverDir, importedPaths);
    for (const media of importedPaths) assert.equal(digest(await fs.readFile(path.join(receiverDir, media))), extensionMediaDigest(media));
    await saveProject(receiverFile, adoption.candidate);
    const installed = (await loadProject(receiverFile)).project;
    const installedView = installedComponentNativeView(fixture, installed, ownOpening.id, ownOpening.text, ownFollowup.id, ownFollowup.text);
    await writeJson(output, 'installation.json', { sourceProject: author.id, sourceSha256: authorSha256, recipientProject: installed.id, recipientOwnStory: ownOpening.text, fileCount: importedPaths.size, components, bindings, installation: installation.impacts, adoption: adoption.impacts, installedView });
    await runCase('installed', installed, receiverDir, componentNativeCases(fixture, 'installed', installedView));
  });

  if (!stageOnly) await attempt('legacy', async () => {
    const oldFile = path.join(oldDir, 'project.vns.json');
    await fs.writeFile(oldFile, JSON.stringify(fixture.oldFormat, null, 2));
    const oldSha256 = digest(await fs.readFile(oldFile)), old = (await loadProject(oldFile)).project;
    assert.equal(old.schemaVersion, fixture.oldFormat.schemaVersion);
    assert.equal(old.blueprints.find(graph => graph.id === componentEngineIds.oldProjectGraph)?.componentDefinition?.version, 1);
    await runCase('legacy', old, oldDir, componentNativeCases(fixture, 'legacy'));
    assert.equal(digest(await fs.readFile(oldFile)), oldSha256);
    report.legacyUnchanged = true;
  });
  assert.equal(digest(await fs.readFile(authorFile)), authorSha256);
  report.authorUnchanged = true;
} catch (error) { failure ??= error; }
finally {
  for (const [key, value] of Object.entries(previous)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  try {
    if (Object.values(results).some(item => item.evidenceError)) throw Error('原生证据未完整提取，保留本轮隔离目录。');
    const cleanup = await cleanVerificationDirectories(output, ['scratch']);
    report.cleanup = cleanup;
    assert.deepEqual(cleanup.errors, []);
  } catch (error) { failure ??= error; report.cleanupError = String(error); }
  report.status = failure ? 'failed' : 'passed';
  if (failure) report.error = failure instanceof Error ? failure.stack : String(failure);
  report.phase = phase;
  await writeJson(output, 'report.json', report);
  console.log(path.join(output, 'report.json'));
}
if (failure) throw failure;
