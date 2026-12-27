import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { PNG } from 'pngjs';
import { createProject, projectSchema } from '../src/core/model';
import { exportDiagnostics, exportSettings, joinExportLocation, splitExportLocation, windowsReleaseFormat } from '../src/core/export-settings';
import { loadProject, saveProject } from '../src/desktop/project-store';

async function workspace(context: TestContext) {
  const prefix = path.resolve(os.tmpdir(), 'vns-export-');
  const root = await fs.mkdtemp(prefix);
  context.after(async () => {
    assert.ok(path.resolve(root).startsWith(prefix));
    await fs.rm(root, { recursive: true, force: true });
  });
  return root;
}

function fixture() {
  const project = createProject('导出设置验证');
  return { ...project, exportSettings: exportSettings(project) };
}

test('缺省导出设置使用作品名和 Windows Godot，读取时不改写工程', () => {
  const project = createProject();
  assert.equal(projectSchema.parse(project).exportSettings, undefined);
  const settings = exportSettings(project);
  assert.equal(settings.platform, 'windows');
  assert.equal(settings.windows.engine, 'godot');
  assert.equal(windowsReleaseFormat(settings), 'pck');
  assert.equal(settings.fileName, project.name);
  assert.equal('web' in settings, false);
  assert.equal(project.exportSettings, undefined);
  assert.equal(exportSettings({ ...project, name: 'CON' }).fileName, '_CON');
  assert.equal(exportSettings({ ...project, name: '原 名称/新' }).fileName, '原_名称_新');
});

for (const engine of [undefined, 'renpy', 'godot']) {
  test(`Windows 原引擎为 ${engine ?? '缺省'} 时读取为 Godot，保留原格式、图标和其他平台参数`, async context => {
    const root = await workspace(context);
    const location = path.join(root, 'project.vns.json');
    const original = {
      platform: 'windows', fileName: '原游戏', directory: path.join(root, '发布'),
      windows: { engine, format: 'exe', iconScale: 1.5, iconX: -0.2 },
      android: { format: 'aab', orientation: 'portrait', packageName: 'com.example.story', versionCode: 48, internet: true },
      web: { titleStart: false },
    };
    const contents = JSON.stringify({ ...createProject(), exportSettings: original });
    await fs.writeFile(location, contents);
    const { project, diskRevision, recovered } = await loadProject(location);
    assert.equal(recovered, false);
    assert.equal(await fs.readFile(location, 'utf8'), contents);
    const settings = project.exportSettings!;
    assert.equal(settings.platform, 'windows');
    assert.equal(settings.windows.engine, 'godot');
    assert.equal(settings.windows.format, 'exe');
    assert.equal(settings.windows.iconScale, 1.5);
    assert.equal(settings.windows.iconX, -0.2);
    assert.deepEqual({ ...settings.android, ...original.android }, settings.android);
    assert.deepEqual(settings.web, original.web);
    assert.equal(settings.directory, original.directory);
    assert.equal(settings.fileName, original.fileName);
    assert.deepEqual(exportDiagnostics(project), []);
    const expected = structuredClone(settings);
    await saveProject(location, project, undefined, undefined, diskRevision);
    assert.deepEqual(JSON.parse(await fs.readFile(location, 'utf8')).exportSettings, expected);
    assert.deepEqual((await loadProject(location)).project.exportSettings, expected);
  });
}

for (const platform of ['android', 'web']) {
  test(`旧 ${platform} 作品保留平台和参数，改选 Windows 后沿用原设置`, async context => {
    const root = await workspace(context), project = fixture();
    const location = path.join(root, 'project.vns.json');
    project.assets.push({ id: 'icon', kind: 'image', name: '图标', path: 'assets/icon.png', category: 'ui' });
    await fs.mkdir(path.join(root, 'assets'));
    await fs.writeFile(path.join(root, 'assets/icon.png'), PNG.sync.write(new PNG({ width: 16, height: 16 })));
    const settings = {
      ...project.exportSettings, platform, fileName: '原名称', directory: path.join(root, '发布'), iconAssetId: 'icon',
      windows: { ...project.exportSettings.windows, engine: 'renpy', format: 'exe', iconScale: 1.5 },
      android: { ...project.exportSettings.android, packageName: 'com.example.story', format: 'aab', versionCode: 42 },
      web: { titleStart: false },
    };
    const original = JSON.stringify({ ...project, exportSettings: settings });
    await fs.writeFile(location, original);
    await fs.writeFile(location + '.previous', JSON.stringify({ ...project, name: '旧备份' }));
    const opened = await loadProject(location);
    assert.equal(opened.recovered, false);
    assert.equal(opened.project.name, project.name);
    assert.equal(await fs.readFile(location, 'utf8'), original);
    const restored = { ...settings, windows: { ...settings.windows, engine: 'godot' } };
    assert.deepEqual(opened.project.exportSettings, restored);
    if (platform === 'android') assert.match(exportDiagnostics(opened.project)[0].message, /AAB/);
    else assert.deepEqual(exportDiagnostics(opened.project), []);

    await saveProject(location, opened.project, undefined, undefined, opened.diskRevision);
    assert.deepEqual(JSON.parse(await fs.readFile(location, 'utf8')).exportSettings, restored);
    const reopened = await loadProject(location);
    assert.equal(reopened.recovered, false);
    assert.deepEqual(reopened.project.exportSettings, restored);
    assert.equal(exportSettings(reopened.project).platform, platform);
    const edited = projectSchema.parse({ ...reopened.project, exportSettings: { ...reopened.project.exportSettings, platform: 'windows' } });
    await saveProject(location, edited, undefined, undefined, reopened.diskRevision);
    const selected = (await loadProject(location)).project;
    assert.deepEqual(selected.exportSettings, { ...restored, platform: 'windows' });
    assert.deepEqual(exportDiagnostics(selected), []);
  });

  test(`恢复稿中的旧 ${platform} 选择独立迁移，撤销恢复时保留磁盘上的 Windows 设置`, async context => {
    const root = await workspace(context), project = fixture();
    const location = path.join(root, 'project.vns.json');
    const settings = { ...project.exportSettings, web: { titleStart: true } };
    const original = JSON.stringify({ ...project, exportSettings: settings });
    await fs.writeFile(location, original);
    const draft = { ...project, name: '未保存的修改', exportSettings: { ...settings, platform } };
    const recovery = JSON.stringify({ savedAt: Date.now() + 60_000, project: draft, projectDirty: true });
    await fs.writeFile(location + '.autosave', recovery);
    const opened = await loadProject(location);
    assert.equal(opened.recovered, true);
    assert.equal(opened.project.name, draft.name);
    assert.deepEqual(opened.project.exportSettings, { ...settings, platform });
    assert.deepEqual(opened.recoveryUndo?.project.exportSettings, settings);
    assert.equal(await fs.readFile(location, 'utf8'), original);
    assert.equal(await fs.readFile(location + '.autosave', 'utf8'), recovery);
  });
}

test('待选值必须由用户确认，未知平台和引擎仍由工程格式拒绝', () => {
  const project = createProject();
  const parsed = projectSchema.parse({ ...project, exportSettings: { platform: null } });
  assert.equal(parsed.exportSettings?.platform, null);
  assert.equal(parsed.exportSettings?.windows.engine, 'godot');
  assert.match(exportDiagnostics(parsed)[0].message, /选择发布平台/);
  for (const settings of [{ platform: 'unknown' }, { windows: { engine: 'unknown' } }, { windows: { engine: null } }]) {
    assert.equal(projectSchema.safeParse({ ...project, exportSettings: settings }).success, false);
  }
});

test('仅为 Android 检查 APK、包名和版本号，不影响网页和 Windows 导出', () => {
  const project = fixture(), settings = project.exportSettings;
  settings.platform = 'android';
  for (const packageName of ['', 'org.example.game', ' demo.Test_1 ']) {
    settings.android.packageName = packageName;
    assert.deepEqual(exportDiagnostics(project), []);
  }
  for (const packageName of ['demo', 'com/example', 'com-example', 'com.1game', 'org..test']) {
    settings.android.packageName = packageName;
    assert.match(exportDiagnostics(project)[0].message, /包名/);
  }
  settings.android.format = 'aab';
  for (const versionCode of [0, 1.5, 2100000001]) {
    settings.android.versionCode = versionCode;
    assert.equal(exportDiagnostics(project).length, 3);
  }
  for (const platform of ['windows', 'web'] as const) {
    settings.platform = platform;
    assert.deepEqual(exportDiagnostics(project), []);
  }
});

test('Windows 版本、文件名和图标独立校验，未完成的设置仍可保存', () => {
  const project = fixture();
  const settings = project.exportSettings;
  settings.iconAssetId = 'missing_icon';
  settings.android.packageName = 'invalid';
  settings.android.versionCode = -1;
  for (const name of ['../escape', 'C:\\game', 'bad/name', '空格 名称', 'CON', 'lpt1', 'bad.exe']) {
    settings.fileName = name;
    assert.match(exportDiagnostics(project)[0].message, /导出名称/, name);
    assert.equal(projectSchema.safeParse(project).success, true);
  }
  project.version = '1.';
  const problems = exportDiagnostics(project);
  assert.ok(problems.some(item => item.message.includes('游戏版本')));
  assert.ok(problems.some(item => item.message.includes('导出名称')));
  project.version = '1.0.0';
  settings.fileName = '中文_My_Story-2';
  assert.match(exportDiagnostics(project)[0].message, /游戏图标素材已丢失/);
  assert.equal(settings.iconAssetId, 'missing_icon');
  project.assets.push({ id: 'missing_icon', name: '图标', kind: 'image', path: 'assets/icon.jpg' });
  assert.match(exportDiagnostics(project)[0].message, /PNG/);
  project.assets.at(-1)!.path = 'assets/icon.PNG';
  assert.deepEqual(exportDiagnostics(project), []);
  project.assets.at(-1)!.kind = 'audio';
  assert.match(exportDiagnostics(project)[0].message, /PNG/);
  delete settings.iconAssetId;
  assert.deepEqual(exportDiagnostics(project), []);
});

test('单文件只在明确选择 EXE 时启用，旧 ZIP 和缺省设置使用同名 EXE 与 PCK', () => {
  const project = fixture();
  for (const format of [undefined, 'zip', 'exe', 'pck'] as const) {
    project.exportSettings.windows.format = format;
    const restored = projectSchema.parse(JSON.parse(JSON.stringify(project)));
    const settings = exportSettings(restored);
    assert.equal(settings.windows.format, format);
    assert.equal(windowsReleaseFormat(settings), format === 'exe' ? 'exe' : 'pck');
  }
});

test('导出位置支持盘符根目录、含空格的文件夹、中文名称和仅名称输入', () => {
  for (const directory of ['C:\\', 'D:\\Games With Spaces', 'E:/我的作品', '/', '']) {
    const fileName = '游戏_2';
    assert.deepEqual(splitExportLocation(joinExportLocation(directory, fileName)), { directory, fileName });
  }
  assert.deepEqual(splitExportLocation('D:/发布/'), { directory: 'D:/发布', fileName: '' });
});

test('旧作品另存为保留既有签名文件，遇到不同签名时保护目标文件', async context => {
  const root = await workspace(context);
  const original = path.join(root, 'original'), copy = path.join(root, 'copy');
  const project = projectSchema.parse({ ...createProject(), exportSettings: { platform: 'android' } });
  const relative = path.join('.studio', project.id, 'android-signing');
  const signing = path.join(original, relative), copied = path.join(copy, relative);
  await saveProject(path.join(original, 'project.vns.json'), project);
  await assert.rejects(fs.stat(signing), { code: 'ENOENT' });
  await fs.mkdir(signing, { recursive: true });
  const files = ['android.keystore', 'bundle.keystore', 'signing-manifest.json'];
  for (const name of files) await fs.writeFile(path.join(signing, name), '原文件 ' + name);
  await saveProject(path.join(copy, 'project.vns.json'), project, original);
  for (const name of files) assert.equal(await fs.readFile(path.join(copied, name), 'utf8'), '原文件 ' + name);
  await fs.writeFile(path.join(copied, 'android.keystore'), '另一份签名');
  await assert.rejects(saveProject(path.join(copy, 'project.vns.json'), project, original), /不同的 Android 签名/);
  assert.equal(await fs.readFile(path.join(copied, 'android.keystore'), 'utf8'), '另一份签名');
});
