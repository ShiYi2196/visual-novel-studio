import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs, type Stats } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintNodeValuePins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { exportSettings } from '../src/core/export-settings';
import { createProject, type BlueprintGraph, type BlueprintNode, type Project } from '../src/core/model';
import { installRuntimeExtension } from '../src/core/runtime-extensions';
import { runtimeExtensionCodeDirectory, runtimeExtensionManifestFile, runtimeExtensionManifestSchema } from '../src/core/runtime-extension-schema';
import { configureRuntimeExtensionLibrary, readRuntimeExtensionFolder, runtimeExtensionFingerprint, RuntimeExtensionLibrary, type RuntimeExtensionSnapshot } from '../src/desktop/runtime-extension-library';
import { loadProject, saveProject } from '../src/desktop/project-store';
import { compileProject } from '../src/runtime/compiler';
import { buildProject, runRenpy } from '../src/runtime/service';
import { flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { preserveRenpyScreenshots } from './lib/text-typography';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const parent = path.join(root, 'artifacts/local-generalization-2026-11-26/native-runtime');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk');
const previousSaves = process.env.RENPY_PATH_TO_SAVES, owner = randomUUID();
const checkOnly = process.argv.includes('--check-only');
const checks: string[] = [], records: Record<string, unknown>[] = [];
const report: Record<string, unknown> = { status: 'running', checks, native: records, checkOnly };
const digest = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const quote = JSON.stringify;
let output = '', scratch = '', scratchIdentity: Stats | undefined, release: (() => void) | undefined;
const games: string[] = [];

function inside(parentDirectory: string, candidate: string) {
  const relative = path.relative(parentDirectory, candidate);
  return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}
async function ordinaryDirectory(directory: string) {
  const absolute = path.resolve(directory), stat = await fs.lstat(absolute);
  assert.ok(stat.isDirectory() && !stat.isSymbolicLink());
  assert.equal((await fs.realpath(absolute)).toLowerCase(), absolute.toLowerCase()); return stat;
}
async function createRun() {
  await ordinaryDirectory(root); await fs.mkdir(parent, { recursive: true }); await ordinaryDirectory(parent);
  output = await fs.mkdtemp(path.join(parent, 'run-')); await ordinaryDirectory(output);
  scratch = path.join(output, 'scratch'); await fs.mkdir(scratch); scratchIdentity = await ordinaryDirectory(scratch);
  await fs.writeFile(path.join(scratch, '.native-owner.json'), JSON.stringify({ owner, output, scratch }));
  report.output = output; report.saveRoot = await isolateRenpySaves(scratch);
}
async function sourcePackage(version = '1.0.0', multiplier = 2) {
  const directory = path.join(scratch, 'source-' + version), marker = path.join(scratch, 'native-executed-' + version + '.txt');
  const files = {
    'main.rpy': `init python:\n    import verification_native_math\n    with open(${quote(marker.replaceAll('\\', '/'))}, "a", encoding="utf-8") as _vnsx_test_marker:\n        _vnsx_test_marker.write("initialized\\n")\n\nlabel vnsx_verification_local_calculate(value=3):\n    $ _vnsx_test_value = verification_native_math.calculate(value, vn_native_package_path("verification.local", "data/factor.json"))\n    return {"result": _vnsx_test_value, "message": "本地高级代码返回成功", "ok": True}\n`,
    'python-packages/verification_native_math.py': `import json\n\ndef calculate(value, source):\n    with open(source, encoding="utf-8") as stream:\n        factor = json.load(stream)["factor"]\n    return value * factor\n`,
    'data/factor.json': JSON.stringify({ factor: multiplier }),
  };
  const manifest = runtimeExtensionManifestSchema.parse({ format: 'vns-runtime-extension', formatVersion: 1, platform: 'windows-renpy-8.5', id: 'verification.local', name: '本地高级代码验收', version, author: '本轮隔离验收', license: '仅本机验收使用', description: 'Python 模块读取包内数据，再把数字、文字和布尔返回蓝图。',
    entries: [{ id: 'calculate', name: '读取数据并计算', label: 'vnsx_verification_local_calculate', inputs: [{ id: 'value', name: '输入值', type: 'number', defaultValue: 3 }], outputs: [{ id: 'result', name: '计算值', type: 'number', defaultValue: 0 }, { id: 'message', name: '说明', type: 'string', defaultValue: '' }, { id: 'ok', name: '完成', type: 'boolean', defaultValue: false }] }],
    files: Object.entries(files).map(([relative, bytes]) => ({ path: relative, sha256: digest(bytes) })) });
  for (const [relative, bytes] of Object.entries(files)) { const target = path.join(directory, relative); await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, bytes); }
  const file = path.join(directory, runtimeExtensionManifestFile); await fs.writeFile(file, JSON.stringify(manifest, null, 2));
  return { manifest, file, directory, marker };
}
function wire(graph: BlueprintGraph, from: BlueprintNode, outputId: string, to: BlueprintNode, inputId: string) {
  assert.equal(connectBlueprintPins(graph, from.id, outputId, to.id, inputId), undefined);
}
function fixture(manifest: ReturnType<typeof runtimeExtensionManifestSchema.parse>): Project {
  const project = createProject('本地高级代码真实调用'); project.id = 'qa_native_local'; installRuntimeExtension(project, manifest);
  project.ui.pages = { say: { layout: 'custom', showQuickMenu: false } };
  project.ui.components = [{ id: 'native_dialogue', kind: 'text', page: 'say', binding: 'dialogue', text: '', x: .08, y: .7, width: .84, height: .2 }];
  project.variables = [
    { id: 'native_number', name: '计算值', type: 'number', initial: 0, persistent: false },
    { id: 'native_message', name: '结果文字', type: 'string', initial: '', persistent: false },
    { id: 'native_ok', name: '完成', type: 'boolean', initial: false, persistent: false },
  ];
  const native = project.blueprints[0], caller = createBlueprintGraph('function', '高级代码调用者'); caller.id = 'qa_native_caller';
  caller.exposedInputs = [{ id: 'value', name: '值', direction: 'input', dataType: 'number', required: false, defaultValue: 3 }];
  const input = blueprintNodeDefaults('getInput'); input.properties.inputId = 'value';
  const call = blueprintNodeDefaults('callFunction'); call.properties.graphId = native.id;
  const writes = ['number', 'message', 'ok'].map(name => { const node = blueprintNodeDefaults('setVariable'); node.properties = { scope: 'project', variableId: 'native_' + name }; return node; });
  caller.nodes.push(input, call, ...writes); project.blueprints.push(caller); synchronizeBlueprintSignatures(project);
  for (const node of [input, ...writes]) synchronizeBlueprintNodeValuePins(project, caller, node);
  wire(caller, caller.nodes[0], 'exec', call, 'exec_in'); wire(caller, input, 'value', call, 'arg_value');
  wire(caller, call, 'exec_out', writes[0], 'exec_in'); wire(caller, writes[0], 'exec_out', writes[1], 'exec_in'); wire(caller, writes[1], 'exec_out', writes[2], 'exec_in');
  for (const [index, key] of ['result', 'message', 'ok'].entries()) wire(caller, call, 'out_' + key, writes[index], 'value');
  const passage = project.nodes.find(node => node.kind === 'passage'); assert.ok(passage?.kind === 'passage');
  passage.lines = [
    { id: 'native_before', text: '即将调用本地高级代码。', actions: [] },
    { id: 'native_first', text: '第一次调用已经完成。', actions: [{ kind: 'blueprint', blueprintId: caller.id, inputs: { value: 21 } }] },
    { id: 'native_second', text: '第二次调用已经完成。', actions: [{ kind: 'blueprint', blueprintId: caller.id, inputs: { value: 8 } }] },
    { id: 'native_after', text: '验收结束前保留这一句。', actions: [] },
  ];
  return project;
}
function cases(name: string, body: string[]) {
  return `${flowRuntimeTraceSource(output)}
init -999 python:
    import renpy as qa_native_engine
    qa_native_engine.safe_mode_checked = True
init python:
    def qa_native_rejects(direction, value):
        try:
            vn_native_values("verification.local/calculate", direction, value)
        except Exception:
            return True
        return False
testsuite global:
    before testcase:
        $ _test.timeout = 40
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
    teardown:
        exit
testcase ${name.replaceAll('-', '_')}:
    $ qa_trace(${quote(name + '-process')}, pid=qa_trace_os.getpid(), savedir=config.savedir)
${body.map(line => '    ' + line).join('\n')}
`;
}
async function native(name: string, game: string, savedir: string, body: string[]) {
  const tests = cases(name, body), record: Record<string, unknown> = { name, game, savedir, status: 'running' }; records.push(record);
  await fs.mkdir(savedir, { recursive: true });
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
  await fs.rm(path.join(game, 'game/testcases.rpyc'), { force: true });
  await fs.writeFile(path.join(output, name + '.testcases.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir, timeoutMs: 240_000, env: { RENPY_PATH_TO_SAVES: path.join(scratch, 'renpy-saves') }, onData: text => process.stdout.write(text) });
  await fs.writeFile(path.join(output, name + '.log'), result.log);
  record.status = 'failed'; recordFlowNativeResult(record, tests, result, 1); record.status = 'passed';
  await preserveRenpyScreenshots(game, path.join(output, 'screenshots', name));
  const observed = JSON.parse(await fs.readFile(path.join(output, 'traces', name + '-process.json'), 'utf8')).values as { pid: number; savedir: string };
  assert.ok(Number.isInteger(observed.pid) && observed.pid > 0); assert.equal(path.resolve(observed.savedir).toLowerCase(), savedir.toLowerCase());
  return observed;
}
async function verifyBuildManifest(name: string, game: string, snapshots: RuntimeExtensionSnapshot[]) {
  const bytes = await fs.readFile(path.join(game, 'build-manifest.json'));
  const manifest = JSON.parse(bytes.toString('utf8')) as { runtimeExtensions?: unknown };
  assert.deepEqual(manifest.runtimeExtensions, snapshots.map(snapshot => ({ id: snapshot.manifest.id, version: snapshot.manifest.version, fingerprint: snapshot.fingerprint })), '构建清单应仅记录实际已验证代码快照的编号、版本和指纹。');
  for (const snapshot of snapshots) for (const file of snapshot.files) {
    const copied = await fs.readFile(path.join(game, 'game', runtimeExtensionCodeDirectory, snapshot.fingerprint, file.path));
    assert.equal(digest(copied), digest(file.bytes), '构建代码文件应属于清单记录的精确快照：' + file.path);
  }
  await fs.writeFile(path.join(output, name + '-build-manifest.json'), bytes);
  checks.push(name + '：构建清单的代码包编号、版本和指纹与已验证快照及实际复制文件一致，不包含本机信任。');
}
async function run() {
  const source = await sourcePackage(), library = new RuntimeExtensionLibrary(() => path.join(scratch, 'cache'), path.join(scratch, 'profile/trust.json'));
  release = configureRuntimeExtensionLibrary(library);
  const info = await library.add(source.file), project = fixture(info.manifest), projectDirectory = path.join(scratch, 'project'), game = path.join(scratch, 'game'); games.push(game);
  await saveProject(path.join(projectDirectory, 'project.vns.json'), project);
  assert.equal(await fs.stat(source.marker).catch(() => undefined), undefined);
  const failed = await buildProject({ project, projectDir: projectDirectory, sdkRoot: sdk, outputDir: game, development: true });
  assert.equal(failed.ok, false); assert.match(JSON.stringify(failed.diagnostics), /尚未.*信任/); assert.equal(await fs.stat(source.marker).catch(() => undefined), undefined);
  checks.push('导入、加入作品和未信任构建均未执行代码。');
  await library.setTrust(info.manifest, true);
  const preflight = compileProject(project, { development: true }); assert.deepEqual(preflight.diagnostics.filter(item => item.severity === 'error'), []);
  if (checkOnly) { report.status = 'passed'; return; }
  const built = await buildProject({ project, projectDir: projectDirectory, sdkRoot: sdk, outputDir: game, development: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2)); assert.ok(built.ok, JSON.stringify(built.diagnostics));
  await verifyBuildManifest('development', game, await library.prepare(project, projectDirectory));
  const savedir = path.join(scratch, 'saves');
  const first = await native('native-values', game, savedir, [
    'pause until screen "main_menu"', 'click id "vn_main_start" pos (.5, .5)', 'pause until eval vn_current_line == "native_before"',
    'assert eval vn_var_native_number == 0 and vn_var_native_message == "" and vn_var_native_ok is False',
    'click', 'pause until eval vn_current_line == "native_first"',
    'assert eval vn_var_native_number == 42 and vn_var_native_message == "本地高级代码返回成功" and vn_var_native_ok is True',
    'assert eval qa_native_rejects("inputs", {"value": True})',
    'assert eval qa_native_rejects("outputs", {"result": 42, "message": "缺少布尔字段"})',
    'assert eval qa_native_rejects("outputs", {"result": float("nan"), "message": "", "ok": True})',
    'run FileSave("native_first_save", confirm=False, slot=True)', 'pause .2', 'assert eval renpy.can_load("native_first_save")',
    'screenshot "native-result-42.png"', 'click', 'pause until eval vn_current_line == "native_second"',
    'assert eval vn_var_native_number == 16', 'run Rollback()', 'pause until eval vn_current_line == "native_first"', 'assert eval vn_var_native_number == 42',
    'click', 'pause until eval vn_current_line == "native_second"', 'assert eval vn_var_native_number == 16',
    'run FileLoad("native_first_save", confirm=False, slot=True)', 'pause until eval vn_current_line == "native_first"',
    'assert eval vn_var_native_number == 42 and vn_var_native_message == "本地高级代码返回成功" and vn_var_native_ok is True',
    '$ qa_trace("native-values", number=vn_var_native_number, message=vn_var_native_message, ok=vn_var_native_ok)', 'screenshot "native-restored-42.png"',
  ]);
  const second = await native('native-restart', game, savedir, [
    'pause until screen "main_menu"', 'assert eval renpy.can_load("native_first_save")', 'run FileLoad("native_first_save", confirm=False, slot=True)',
    'pause until eval vn_current_line == "native_first"', 'assert eval vn_var_native_number == 42 and vn_var_native_message == "本地高级代码返回成功" and vn_var_native_ok is True',
    'click', 'pause until eval vn_current_line == "native_second"', 'assert eval vn_var_native_number == 16', 'screenshot "native-restart-16.png"',
  ]);
  assert.notEqual(first.pid, second.pid); report.processes = { first, second };
  assert.ok((await fs.readFile(source.marker, 'utf8')).includes('initialized'));
  checks.push('真实游戏执行随包 Python 模块与 JSON 资源，三种类型返回普通蓝图；回退、同进程读档和新进程读档保持一致。');
  const copiedDirectory = path.join(scratch, 'copied');
  await saveProject(path.join(copiedDirectory, 'project.vns.json'), project, projectDirectory);
  const copied = (await loadProject(path.join(copiedDirectory, 'project.vns.json'))).project;
  const other = new RuntimeExtensionLibrary(() => path.join(scratch, 'other-cache'), path.join(scratch, 'other-profile/trust.json'));
  release(); release = configureRuntimeExtensionLibrary(other);
  await assert.rejects(other.prepare(copied, copiedDirectory), /尚未.*信任/);
  await other.setTrust(info.manifest, true, copiedDirectory);
  const releaseGame = path.join(scratch, 'release-game'); games.push(releaseGame);
  const releaseBuild = await buildProject({ project: copied, projectDir: copiedDirectory, sdkRoot: sdk, outputDir: releaseGame, development: false });
  await fs.writeFile(path.join(output, 'release-build.log'), releaseBuild.log + '\n' + JSON.stringify(releaseBuild.diagnostics, null, 2)); assert.ok(releaseBuild.ok, JSON.stringify(releaseBuild.diagnostics));
  await verifyBuildManifest('release-copy', releaseGame, await other.prepare(copied, copiedDirectory));
  await native('native-release-copy', releaseGame, path.join(scratch, 'release-saves'), [
    'pause until screen "main_menu"', 'click id "vn_main_start" pos (.5, .5)', 'pause until eval vn_current_line == "native_before"',
    'click', 'pause until eval vn_current_line == "native_first"', 'assert eval vn_var_native_number == 42 and vn_var_native_ok is True',
    'screenshot "native-portable-release-42.png"',
  ]);
  checks.push('另存作品随附精确代码包，独立配置未继承信任；重新核对后发布模式构建在真实游戏运行。');
  await other.setTrust(info.manifest, false);
  const denied = await buildProject({ project: copied, projectDir: copiedDirectory, sdkRoot: sdk, outputDir: releaseGame, development: false });
  assert.equal(denied.ok, false); await assert.rejects(fs.stat(path.join(releaseGame, 'game', runtimeExtensionCodeDirectory)), { code: 'ENOENT' });
  for (const file of ['00-vn-native-extensions.rpy', '00-vn-native-extensions.rpyc']) await assert.rejects(fs.stat(path.join(releaseGame, 'game', file)), { code: 'ENOENT' });
  checks.push('撤销信任后同一构建目录被拒绝，旧原生源码与编译缓存清除。');
  release(); release = configureRuntimeExtensionLibrary(library);
  const updated = await sourcePackage('1.0.1', 3), newer = await library.add(updated.file);
  assert.equal(newer.trusted, false); assert.notEqual(newer.fingerprint, info.fingerprint);
  const previousId = project.blueprints.find(graph => graph.native)?.id; installRuntimeExtension(project, newer.manifest);
  assert.equal(project.blueprints.find(graph => graph.native)?.id, previousId);
  await assert.rejects(library.prepare(project, projectDirectory), /尚未.*信任/);
  await library.setTrust(newer.manifest, true);
  const upgraded = await buildProject({ project, projectDir: projectDirectory, sdkRoot: sdk, outputDir: game, development: true }); assert.ok(upgraded.ok, JSON.stringify(upgraded.diagnostics));
  await verifyBuildManifest('upgraded', game, await library.prepare(project, projectDirectory));
  await assert.rejects(fs.stat(path.join(game, 'game', runtimeExtensionCodeDirectory, info.fingerprint)), { code: 'ENOENT' });
  await native('native-upgraded', game, path.join(scratch, 'upgraded-saves'), [
    'pause until screen "main_menu"', 'click id "vn_main_start" pos (.5, .5)', 'pause until eval vn_current_line == "native_before"',
    'click', 'pause until eval vn_current_line == "native_first"', 'assert eval vn_var_native_number == 63 and vn_var_native_ok is True', 'screenshot "native-updated-63.png"',
  ]);
  const snapshot = await readRuntimeExtensionFolder(newer.directory); assert.equal(snapshot.fingerprint, runtimeExtensionFingerprint(newer.manifest));
  project.exportSettings = { ...exportSettings(project), platform: 'android' };
  const unsupported = await buildProject({ project, projectDir: projectDirectory, sdkRoot: sdk, outputDir: game, development: false });
  assert.equal(unsupported.ok, false); assert.match(JSON.stringify(unsupported.diagnostics), /Windows.*Android/);
  checks.push('新版本需重新信任，保留调用编号但执行新数据；Android 构建明确拒绝。');
  report.status = 'passed';
}
async function preserveEvidence() {
  for (const game of games) {
    const name = path.basename(game); await preserveRenpyScreenshots(game, path.join(output, 'screenshots', name));
    for (const relative of ['log.txt', 'traceback.txt', 'errors.txt', 'report.html', 'test-report.html', 'game/log.txt', 'game/traceback.txt', 'game/errors.txt']) {
      const file = path.join(game, relative), stat = await fs.lstat(file).catch(error => { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; });
      if (!stat) continue; assert.ok(stat.isFile() && !stat.isSymbolicLink());
      const destination = path.join(output, 'native-diagnostics', name, relative); await fs.mkdir(path.dirname(destination), { recursive: true }); await fs.copyFile(file, destination);
    }
  }
}
async function clean() {
  assert.ok(scratchIdentity && inside(parent, output) && inside(output, scratch));
  assert.equal(path.dirname(output), parent); assert.equal(path.dirname(scratch), output); assert.equal(path.basename(scratch), 'scratch');
  await ordinaryDirectory(parent); await ordinaryDirectory(output); const current = await ordinaryDirectory(scratch);
  assert.equal(current.dev, scratchIdentity.dev); assert.equal(current.ino, scratchIdentity.ino);
  const ownership = path.join(scratch, '.native-owner.json'), stat = await fs.lstat(ownership); assert.ok(stat.isFile() && !stat.isSymbolicLink());
  assert.deepEqual(JSON.parse(await fs.readFile(ownership, 'utf8')), { owner, output, scratch });
  const inspect = async (directory: string): Promise<void> => {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name), info = await fs.lstat(file); assert.ok(!info.isSymbolicLink());
      if (info.isDirectory()) { assert.ok(inside(scratch, await fs.realpath(file))); await inspect(file); } else assert.ok(info.isFile());
    }
  };
  await inspect(scratch); await fs.rm(scratch, { recursive: true, force: false, maxRetries: 0 }); report.cleanup = { removed: [scratch], errors: [] };
}
try { await createRun(); await run(); }
catch (error) { report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); process.exitCode = 1; console.error(error); }
finally {
  release?.();
  if (previousSaves === undefined) delete process.env.RENPY_PATH_TO_SAVES; else process.env.RENPY_PATH_TO_SAVES = previousSaves;
  if (output) {
    let preserved = true;
    try { await preserveEvidence(); } catch (error) { preserved = false; report.evidenceError = String(error); report.status = 'failed'; process.exitCode = 1; }
    if (scratchIdentity && preserved) { try { await clean(); } catch (error) { report.cleanup = { retained: scratch, errors: [String(error)] }; report.status = 'failed'; process.exitCode = 1; } }
    else report.cleanup = { retained: scratch, reason: '未能保留全部证据，本次不尝试清理。' };
    await fs.writeFile(path.join(output, 'cleanup.json'), JSON.stringify(report.cleanup, null, 2));
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(path.join(output, 'report.json'));
  }
}
