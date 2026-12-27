import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import type { ExportCheck, RunResult } from '../src/core/bridge';
import { exportSettings } from '../src/core/export-settings';
import { createProject } from '../src/core/model';
import { desktopInvokeRoles } from '../src/desktop/desktop-ipc-policy';
import { createGameExportService, type GameExportHost, type GameExportOperations } from '../src/desktop/game-export-service';

const projectDir = path.resolve('工程');
const outputDir = path.resolve('发布');
const unexpected = (): never => assert.fail('不应执行此操作');

function fixture(testRoot?: string) {
  const source = createProject('导出测试');
  const project = { ...source, exportSettings: exportSettings(source) };
  const check: ExportCheck = { platform: 'windows', ready: true, diagnostics: [], checks: [] };
  const result: RunResult = { ok: true, diagnostics: [], log: '完成', outputPath: path.join(outputDir, project.exportSettings.fileName) };
  const assertions: boolean[] = [], opened: string[] = [], messages: string[] = [];
  const choices: { title: string; defaultPath?: string }[] = [];
  const host: GameExportHost = {
    resources: path.resolve('资源'), testRoot,
    projectDirectory: current => current.id === project.id ? projectDir : undefined,
    captureWorkingProject: () => ({ directory: projectDir, assertAvailable: async writing => { assertions.push(writing); } }),
    emit: message => { messages.push(message); },
  };
  const operations: GameExportOperations = {
    checkGodot: async () => check,
    exportGodot: unexpected,
    chooseDirectory: async (title, defaultPath) => { choices.push({ title, defaultPath }); return outputDir; },
    openPath: async directory => { opened.push(directory); return ''; },
    isDirectory: unexpected,
  };
  const service = createGameExportService(host, operations);
  return { project, host, operations, service, check, result, assertions, opened, messages, choices };
}

test('游戏导出和本机 Android 工具通道仅授权主编辑器', () => {
  for (const channel of ['studio:export', 'studio:export-check', 'studio:export-directory', 'studio:open-export-directory', 'studio:android-tools', 'studio:android-signing'] as const) {
    assert.deepEqual(desktopInvokeRoles[channel], ['editor'], channel);
  }
});

test('保存后的待选状态在访问工程、发布检查及选址前拦截', async () => {
  const { project, host, service, operations, choices, opened } = fixture();
  host.projectDirectory = unexpected;
  host.captureWorkingProject = unexpected;
  operations.checkGodot = unexpected;
  const input = { ...project, exportSettings: { ...project.exportSettings, platform: null, directory: outputDir, web: { titleStart: false } } };
  const check = await service.checkExport(input);
  assert.equal(check.platform, null);
  assert.equal(check.ready, false);
  assert.deepEqual(check.checks, []);
  assert.match(check.diagnostics[0].message, /选择发布平台/);
  assert.deepEqual(await service.exportGame(input), { ok: false, diagnostics: check.diagnostics, log: '' });
  assert.deepEqual(choices, []);
  assert.deepEqual(opened, []);
});

test('固定签名只能从桌面一次性授权获取，不能借工程数据或旧请求降级导出', async () => {
  const { project, service, operations, check, result, choices } = fixture();
  const { createSigningGrants } = await import('../src/desktop/android-signing-session');
  const grants = createSigningGrants();
  operations.signing = grants;
  const key = { fingerprint: 'b'.repeat(64), bytes: Buffer.from([23]), passphrase: 'isolated-example', javaHome: 'java', buildTools: 'sdk' };
  project.exportSettings.platform = check.platform = 'android';
  project.exportSettings.android = { ...project.exportSettings.android, signing: 'fixed', certificateSha256: key.fingerprint };
  const grant = grants.issue(project, projectDir, 'file.p12', key);
  operations.checkGodot = async (current, options) => {
    assert.equal(options.androidCertificate, key.fingerprint);
    assert.equal('androidSigning' in options, false);
    assert.ok(!JSON.stringify([current, options]).includes(key.passphrase));
    return check;
  };
  operations.exportGodot = async options => { assert.equal(options.androidSigning, key); return result; };
  const forged = { ...project, androidSigning: key, signingId: grant.id };
  assert.equal((await service.exportGame(forged))?.ok, false);
  assert.equal((await service.exportGame(project, { id: grant.id }))?.ok, false);
  assert.deepEqual(choices, []);
  assert.equal((await service.checkExport(project, grant.id)).ready, true);
  assert.equal((await service.exportGame(project, grant.id))?.ok, true);
  assert.equal((await service.exportGame(project, grant.id))?.ok, false);
  assert.equal(choices.length, 1);
});

test('Android 检查和实际导出只读本机设置，同一次导出全程使用同一份配置', async () => {
  const { project, service, operations, check, result } = fixture();
  const selected = { javaHome: path.resolve('本机工具'), androidSdk: path.resolve('本机 SDK') };
  let reads = 0;
  operations.readAndroidTools = async () => { reads++; return selected; };
  operations.checkGodot = async (current, options) => {
    assert.equal(options.androidTools, check.platform === 'android' ? selected : undefined);
    assert.equal(JSON.stringify(current).includes('本机工具'), false);
    return check;
  };
  await service.checkExport(project);
  assert.equal(reads, 0);
  project.exportSettings.platform = check.platform = 'android';
  await service.checkExport(project);
  assert.equal(reads, 1);
  operations.exportGodot = async options => {
    assert.equal(options.androidTools, selected);
    assert.equal(JSON.stringify(options.project).includes('本机 SDK'), false);
    return result;
  };
  assert.equal(await service.exportGame(project), result);
  assert.equal(reads, 2);
});

test('网页和移动端遵循当前选择，平台错配时不选址、不启动发布', async () => {
  for (const platform of ['web', 'android'] as const) {
    const { project, service, operations, choices, opened, check, result } = fixture();
    project.exportSettings.platform = platform;
    await assert.rejects(service.checkExport(project), /当前选择不一致/);
    assert.equal((await service.exportGame(project))?.ok, false);
    assert.equal(choices.length, 0);
    check.platform = platform;
    operations.exportGodot = async options => {
      assert.equal(options.project.exportSettings?.platform, platform);
      assert.equal(options.projectDir, projectDir);
      return result;
    };
    assert.equal((await service.checkExport(project)).engine, 'godot');
    assert.equal(await service.exportGame(project), result);
    assert.equal(choices[0].title, platform === 'web' ? '选择 Web 游戏导出目录' : '选择 Android 游戏导出目录');
    assert.deepEqual(opened, [result.outputPath]);
  }
});

test('缺少设置和旧版 Windows 引擎的请求只进入 Godot，失败时保留原诊断', async () => {
  const { project, service, operations, choices, opened } = fixture();
  const failure: RunResult = { ok: false, diagnostics: [{ severity: 'error', message: '资源打包失败' }], log: '发布中止' };
  const inspected: string[] = [], published: string[] = [];
  operations.checkGodot = async current => {
    inspected.push(exportSettings(current).windows.engine);
    return { platform: 'windows', engine: 'godot', ready: true, diagnostics: [], checks: [] };
  };
  operations.exportGodot = async options => {
    published.push(exportSettings(options.project).windows.engine);
    return failure;
  };
  for (const settings of [undefined, { platform: 'windows', windows: { engine: 'renpy', format: 'zip' } }]) {
    const input = { ...project, exportSettings: settings };
    assert.equal((await service.checkExport(input)).engine, 'godot');
    assert.equal(await service.exportGame(input), failure);
  }
  assert.deepEqual(inspected, Array(4).fill('godot'));
  assert.deepEqual(published, ['godot', 'godot']);
  assert.equal(choices.length, 2);
  assert.deepEqual(opened, []);
});

test('未知平台或引擎被拒绝，修正输入后可继续发布', async () => {
  const { project, operations, service, choices, result } = fixture();
  for (const settings of [{ platform: 'unknown' }, { windows: { engine: 'unknown' } }]) {
    const input = { ...project, exportSettings: settings };
    await assert.rejects(service.checkExport(input), /exportSettings/);
    assert.match((await service.exportGame(input))!.log, /exportSettings/);
  }
  assert.deepEqual(choices, []);
  operations.exportGodot = async () => result;
  assert.equal(await service.exportGame(project), result);
});

test('重新选择 Windows 后可重试导出，显式目录优先于测试目录，打开实际产物', async () => {
  const { project, service, operations, result, assertions, opened, choices } = fixture(path.resolve('测试'));
  project.exportSettings.directory = `  ${outputDir}  `;
  project.exportSettings.web = { titleStart: false };
  project.exportSettings.platform = null;
  assert.equal((await service.exportGame(project))?.ok, false);
  project.exportSettings.platform = 'windows';
  operations.exportGodot = async options => {
    assert.equal(options.project.exportSettings?.platform, 'windows');
    assert.equal(options.outputDir, outputDir);
    return result;
  };
  assert.equal(await service.exportGame(project), result);
  assert.deepEqual(assertions, [false, false]);
  assert.deepEqual(choices, []);
  assert.deepEqual(opened, [result.outputPath]);
});

test('发布复核捕获的工程目录并打开实际产物，检查和导出均使用 Godot', async () => {
  const { project, host, operations, service, check, assertions, result, opened, messages, choices } = fixture();
  project.exportSettings.windows.format = 'exe';
  const inspections: { resources: string; projectDir?: string }[] = [];
  host.projectDirectory = () => undefined;
  operations.checkGodot = async (current, options) => {
    assert.equal(current.exportSettings?.windows.engine, 'godot');
    inspections.push(options);
    return check;
  };
  assert.deepEqual(await service.checkExport(project), { ...check, engine: 'godot' });
  assert.deepEqual(assertions, []);
  operations.exportGodot = async options => {
    assert.equal(options.project.id, project.id);
    assert.equal(options.project.exportSettings?.platform, 'windows');
    assert.equal(options.project.exportSettings?.windows.engine, 'godot');
    assert.equal(options.project.exportSettings?.windows.format, 'exe');
    assert.equal(options.projectDir, projectDir);
    assert.equal(options.resources, host.resources);
    assert.equal(options.outputDir, outputDir);
    options.onData?.('Godot 发布进度');
    return result;
  };
  assert.equal(await service.exportGame(project), result);
  assert.deepEqual(inspections, [{ resources: host.resources, projectDir: undefined }, { resources: host.resources, projectDir }]);
  assert.deepEqual(assertions, [false, false]);
  assert.deepEqual(choices, [{ title: '选择 Windows 游戏导出目录', defaultPath: undefined }]);
  assert.deepEqual(messages, ['Godot 发布进度']);
  assert.deepEqual(opened, [result.outputPath]);
});

test('Godot 的无效名称、发布诊断和错配检查结果均在选址前阻止导出', async () => {
  const { project, operations, service, check, choices, opened } = fixture();
  project.exportSettings.fileName = 'CON';
  operations.checkGodot = unexpected;
  assert.match((await service.exportGame(project))!.diagnostics[0].message, /导出名称/);
  project.exportSettings.fileName = '有效名称';
  const diagnostics = [{ severity: 'error' as const, message: '缺少 Godot 发布模板' }];
  operations.checkGodot = async () => ({ ...check, ready: false, diagnostics });
  assert.deepEqual(await service.exportGame(project), { ok: false, diagnostics, log: diagnostics[0].message });
  for (const mismatch of [{ ...check, engine: 'renpy' }, { ...check, platform: 'android' }] as const) {
    operations.checkGodot = async () => mismatch as unknown as ExportCheck;
    await assert.rejects(service.checkExport(project), /与当前选择不一致/);
    assert.match((await service.exportGame(project))!.log, /与当前选择不一致/);
  }
  assert.deepEqual(choices, []);
  assert.deepEqual(opened, []);
});

test('发布异常后可重试，只有成功后才打开目录', async () => {
  const { project, service, operations, result, opened } = fixture();
  project.exportSettings.directory = outputDir;
  operations.chooseDirectory = unexpected;
  operations.exportGodot = async () => { throw new Error('Godot 发布失败'); };
  assert.equal((await service.exportGame(project))?.log, 'Godot 发布失败');
  assert.deepEqual(opened, []);
  operations.exportGodot = async () => result;
  assert.equal(await service.exportGame(project), result);
  assert.deepEqual(opened, [result.outputPath]);
});

test('发布诊断、相对路径和选址取消均在发布前返回，取消后可以重试', async () => {
  const { project, service, operations, check, result, assertions, opened, choices } = fixture();
  check.ready = false;
  check.diagnostics = [{ severity: 'error', message: '缺少运行库' }, { severity: 'error', message: '缺少文件' }];
  assert.deepEqual(await service.exportGame(project), { ok: false, diagnostics: check.diagnostics, log: '缺少运行库\n缺少文件' });
  check.ready = true;
  check.diagnostics = [];
  project.exportSettings.directory = 'relative';
  const relative = await service.exportGame(project);
  assert.ok(relative && !relative.ok);
  assert.match(relative.log, /绝对路径/);
  assert.deepEqual(choices, []);
  project.exportSettings.directory = '';
  const choose = operations.chooseDirectory;
  operations.chooseDirectory = async () => null;
  assert.equal(await service.exportGame(project), null);
  assert.deepEqual(assertions, [false, false, false]);
  assert.deepEqual(opened, []);
  operations.chooseDirectory = choose;
  const cancelled = { ...result, cancelled: true };
  operations.exportGodot = async () => cancelled;
  assert.equal(await service.exportGame(project), cancelled);
  assert.deepEqual(opened, []);
});

test('选目录期间工程切换时复核原工作区，不重新捕获或发布到新工程', async () => {
  const { project, host, operations, service, assertions, opened } = fixture();
  let switched = false, published = false;
  host.captureWorkingProject = () => {
    if (switched) throw new Error('错误地重新捕获工程');
    return { directory: projectDir, assertAvailable: async writing => {
      assertions.push(writing);
      if (switched) throw new Error('当前工程已切换');
    } };
  };
  operations.chooseDirectory = async () => { switched = true; return outputDir; };
  operations.exportGodot = async () => { published = true; return unexpected(); };
  assert.deepEqual(await service.exportGame(project), { ok: false, diagnostics: [{ severity: 'error', message: '当前工程已切换' }], log: '当前工程已切换' });
  assert.deepEqual(assertions, [false, false]);
  assert.equal(published, false);
  assert.deepEqual(opened, []);
});

test('互斥覆盖解析至自动打开结束，打开失败只追加警告，释放后允许再导出', async () => {
  const { project, service, operations, result } = fixture();
  const duringReveal: (RunResult | null)[] = [];
  operations.exportGodot = async () => result;
  operations.openPath = async () => {
    await Promise.resolve();
    duringReveal.push(await service.exportGame(null));
    return '文件管理器不可用';
  };
  const exporting = service.exportGame(project);
  const duplicate = service.exportGame(null);
  const busy = { ok: false, diagnostics: [{ severity: 'error', message: '已有游戏正在导出，请等待完成。' }], log: '' };
  assert.deepEqual(await duplicate, busy);
  const exported = await exporting;
  assert.deepEqual(duringReveal, [busy]);
  assert.ok(exported?.ok);
  assert.equal(exported.diagnostics[0].severity, 'warning');
  assert.match(exported.log, /文件管理器不可用/);
  const failed = { ...result, ok: false };
  operations.exportGodot = async () => failed;
  assert.equal(await service.exportGame(project), failed);
  assert.equal(duringReveal.length, 1);
});

test('空测试根目录仍弹出选择框，手动选址取消后可重试，只有非空字符串作为初始路径', async () => {
  const { service, operations, choices, opened } = fixture('');
  const choose = operations.chooseDirectory;
  operations.chooseDirectory = async (title, defaultPath) => { await choose(title, defaultPath); return null; };
  assert.equal(await service.chooseExportDirectory(projectDir), null);
  operations.chooseDirectory = choose;
  assert.equal(await service.chooseExportDirectory(''), outputDir);
  assert.equal(await service.chooseExportDirectory({ path: projectDir }), outputDir);
  assert.deepEqual(choices, [projectDir, undefined, undefined].map(defaultPath => ({ title: '选择游戏导出位置', defaultPath })));
  assert.deepEqual(opened, []);
});

test('测试目录同时用于手动选址和默认导出，手动打开须为绝对目录', async () => {
  const testRoot = path.resolve('测试');
  const { service, operations, project, assertions, result, choices, opened } = fixture(testRoot);
  const target = path.join(testRoot, 'exports');
  assert.equal(await service.chooseExportDirectory('其他目录'), target);
  operations.exportGodot = async options => { assert.equal(options.outputDir, target); return result; };
  assert.equal(await service.exportGame(project), result);
  assert.deepEqual(choices, []);
  await assert.rejects(service.openExportDirectory('relative'), /有效的导出文件夹/);
  operations.isDirectory = async directory => directory === target;
  await assert.rejects(service.openExportDirectory(outputDir), /有效的导出文件夹/);
  await service.openExportDirectory(target);
  assert.deepEqual(assertions, [false, false]);
  assert.deepEqual(opened, [result.outputPath, target]);
  operations.openPath = async () => '打开失败';
  await assert.rejects(service.openExportDirectory(target), /打开失败/);
});
