import assert from 'node:assert/strict';
import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { _electron as electron, expect, type ElectronApplication, type Page } from '@playwright/test';
import type { Project } from '../src/core/model';
import { godotVersion } from '../src/desktop/godot-session';
import { loadProject } from '../src/desktop/project-store';
import { runReleaseWindow } from './lib/godot-release-window';
import { openStoryMode } from './lib/story-workspace';
import { saveWorkbenchProject } from './lib/ui-design-controls';
import { openDisclosure } from './lib/ui-disclosures';

const studio = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const template = 'resources/resources/godot-bin/windows_release_x86_64.exe';

export async function digest(file: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export async function verificationEnvironment(home: string) {
  const system = process.env.SystemRoot;
  assert.ok(system, '请在 Windows 上验收');
  const temp = path.join(home, 'temp'), roaming = path.join(home, 'roaming'), local = path.join(home, 'local');
  for (const folder of [temp, roaming, local]) await fs.mkdir(folder, { recursive: true });
  const isolated = { APPDATA: roaming, LOCALAPPDATA: local, USERPROFILE: home, HOME: home, HOMEDRIVE: home.slice(0, 2), HOMEPATH: home.slice(2),
    TEMP: temp, TMP: temp, TMPDIR: temp, SystemRoot: system, PATH: path.join(system, 'System32') + ';' + system };
  const replaced = new Set(Object.keys(isolated).map(key => key.toLowerCase()));
  const inherited = Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined
    && !replaced.has(entry[0].toLowerCase()) && !/^(VNS_|GODOT_|ELECTRON_|NODE_|PSModulePath$)/i.test(entry[0]));
  return { ...Object.fromEntries(inherited), ...isolated };
}

export async function packagedBinaries(directory: string) {
  const files = ['Visual Novel Studio.exe', 'resources/app.asar', 'resources/resources/godot-bin/Godot_v' + godotVersion + '-stable_win64.exe',
    template, 'resources/resources/godot/tools/canvas.gd', 'resources/resources/godot/tools/canvas_story.gd', 'resources/resources/godot/tools/pack.gd',
    'resources/resources/godot/player.gd'];
  const hashes: Record<string, string> = {};
  for (const file of files) {
    const location = path.join(directory, file);
    const stat = await fs.lstat(location);
    assert.ok(stat.isFile() && stat.size > 0, '缺少发行文件 ' + file);
    hashes[file] = await digest(location);
  }
  return hashes;
}

export async function savedProject(file: string) {
  const session = await loadProject(file, undefined, null);
  assert.equal(session.recovered, false, '工程读取回退到了备份');
  return session.project;
}

export async function openSavedProject(page: Page, file: string) {
  await page.locator('.recent-project-open').filter({ hasText: file }).click({ timeout: 60_000 });
  await expect(page.locator('.project-title')).toHaveAttribute('title', file, { timeout: 60_000 });
}

export async function closeVerificationApp(application?: ElectronApplication) {
  if (!application) return;
  await application.evaluate(({ BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows()) window.destroy();
  }).catch(() => undefined);
  await application.close();
}

export async function verifyWindowsExport(page: Page, options: {
  project: Pick<Project, 'id' | 'name'>; directory: string; name: string; output: string; markers: string[]; packagedDirectory?: string;
}) {
  const { project, directory, name, output, markers, packagedDirectory } = options;
  const destination = path.join(directory, name);
  assert.ok(path.isAbsolute(directory) && path.dirname(destination) === directory);
  assert.ok(!destination.toLowerCase().startsWith(studio.toLowerCase() + path.sep), '游戏应发布在开发目录外');
  await assert.rejects(fs.lstat(destination), { code: 'ENOENT' });
  await page.locator('.export-button').click();
  const dialog = page.getByRole('dialog', { name: '作品设置', exact: true });
  await expect(dialog.getByRole('heading', { name: 'Windows 64 位 · Godot', exact: true })).toBeVisible();
  const location = dialog.getByLabel('导出文件位置', { exact: true });
  await location.fill(destination);
  await location.blur();
  await expect(location).toHaveValue(destination);
  await expect(dialog.locator('.export-output-preview code')).toHaveText([name, name + '.exe', name + '.pck']);
  const list = dialog.getByRole('list', { name: 'Godot 发布检查', exact: true });
  await expect(list).toBeVisible({ timeout: 30_000 });
  for (const label of ['Godot 发行模板', '作品目录', '游戏内容']) await expect(list).toContainText(label);
  await expect(list.locator('[data-status="missing"]'), await list.innerText()).toHaveCount(0);
  await expect(dialog.locator('.export-overview')).toContainText('Godot 发布检查通过');
  const publish = dialog.getByRole('button', { name: '导出', exact: true });
  await expect(publish).toBeEnabled();
  await page.screenshot({ path: path.join(output, name + '-export-ready.png') });
  await publish.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.status-message')).toHaveAttribute('title', '游戏已导出：' + destination, { timeout: 300_000 });
  await expect(page.locator('.export-button')).toBeEnabled();
  assert.equal(path.relative(destination, await fs.realpath(destination)), '');
  assert.deepEqual((await fs.readdir(destination)).sort(), [name + '.exe', name + '.pck']);
  const executable = path.join(destination, name + '.exe'), pack = path.join(destination, name + '.pck');
  for (const file of [executable, pack]) {
    const stat = await fs.lstat(file);
    assert.ok(stat.isFile() && stat.size > 128, '发布文件无效 ' + file);
  }
  const handle = await fs.open(executable, 'r');
  try {
    const header = Buffer.alloc(2);
    await handle.read(header, 0, header.length, 0);
    assert.equal(header.toString('ascii'), 'MZ');
  } finally { await handle.close(); }
  const executableSha256 = await digest(executable);
  if (packagedDirectory) assert.equal(executableSha256, await digest(path.join(packagedDirectory, template)), '游戏程序与随附的发行模板不一致');
  const data = await fs.readFile(pack);
  assert.equal(data.subarray(0, 4).toString('ascii'), 'GDPC');
  for (const expected of ['story.json', '"release":true', 'user://progress.vnsq', '"name":' + JSON.stringify(project.name), ...markers]) {
    assert.ok(data.includes(expected), 'Godot 资源包缺少 ' + expected);
  }
  return { executable, pack, executableSha256, packSha256: createHash('sha256').update(data).digest('hex'), projectId: project.id, title: project.name, name };
}

type WindowsGame = Awaited<ReturnType<typeof verifyWindowsExport>>;

export async function verifyGameWindow(game: WindowsGame, output: string, firstLineId?: string) {
  const parent = await fs.realpath(output);
  const scratch = await fs.mkdtemp(path.join(parent, game.name + '-player-'));
  const env = await verificationEnvironment(scratch);
  const events: unknown[] = [];
  const options = { executable: game.executable, title: game.title, env, scratch, screenshots: output, events };
  const projectKey = createHash('sha256').update(game.projectId).digest('hex').slice(0, 32);
  const save = path.join(env.APPDATA, 'VisualNovelStudio', 'Games', projectKey, 'progress.vnsq');
  let savedSignature: Buffer | undefined;
  const captureReady = (frame: { data: Uint8Array }) => {
    for (let offset = 4; offset < frame.data.length; offset += 64) {
      if ([0, 1, 2].some(channel => Math.abs(frame.data[offset + channel] - frame.data[channel]) > 32)) return { matches: true };
    }
    return { matches: false };
  };
  try {
    for (const phase of ['start', 'restore']) {
      const previous = phase === 'restore' ? (await fs.stat(save)).mtimeMs : 0;
      await runReleaseWindow(options, async ({ capture, press }) => {
        await capture(game.name + '-' + phase + '-title', captureReady);
        await press(phase === 'restore' ? 'F3' : 'Enter');
        await expect.poll(async () => {
          await press('F2');
          return fs.stat(save).then(stat => stat.mtimeMs, error => { if (error.code === 'ENOENT') return 0; throw error; });
        }, { timeout: 15_000, intervals: [300, 500] }).toBeGreaterThan(previous);
        const data = await fs.readFile(save);
        assert.equal(data.subarray(0, 5).toString(), 'VNSQ1');
        const payload = data.subarray(69);
        assert.deepEqual(createHash('sha256').update(data.subarray(5, 37)).update(payload).digest(), data.subarray(37, 69));
        const length = payload.readUInt32LE(0);
        assert.ok(length > 0 && length <= payload.length - 4);
        if (firstLineId) assert.ok(payload.subarray(4, 4 + length).includes(firstLineId), '快存没有定位到首句对白');
        const signature = data.subarray(5, 37);
        if (savedSignature) assert.deepEqual(signature, savedSignature);
        else savedSignature = signature;
        await capture(game.name + '-' + phase + '-game', captureReady);
      });
    }
    assert.equal(await digest(game.executable), game.executableSha256);
    assert.equal(await digest(game.pack), game.packSha256);
  } finally {
    await fs.writeFile(path.join(output, game.name + '-window.json'), JSON.stringify(events, null, 2));
    assert.equal(path.dirname(scratch), parent);
    assert.equal(await fs.realpath(scratch), scratch);
    await fs.rm(scratch, { recursive: true, maxRetries: 5, retryDelay: 200 });
  }
}

async function runInstaller(exe: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) {
  return new Promise<{ code: number; log: string }>((resolve, reject) => {
    const child = spawn(exe, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    const timer = setTimeout(() => child.kill(), 180_000);
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', (chunk: string) => { log += chunk; });
    }
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => { clearTimeout(timer); resolve({ code: code ?? 1, log }); });
  });
}

async function verifyInstalled() {
  const expectedVersion = JSON.parse(await fs.readFile(path.join(studio, 'package.json'), 'utf8')).version as string;
  const baseline = process.argv.includes('--baseline');
  const smoke = process.argv.includes('--smoke');
  const install = process.argv.includes('--install');
  const mode = baseline ? 'baseline' : smoke ? 'smoke' : 'upgrade';
  const root = path.resolve(process.env.VNS_INSTALL_VERIFY_ROOT ?? 'E:/VNS-Release-Verification');
  const executable = path.join(root, 'Studio', 'Visual Novel Studio.exe');
  const output = path.join(root, 'reports', `${mode}-${new Date().toISOString().replaceAll(':', '-')}`);
  const profile = path.join(root, 'profile');
  const projectFile = path.join(root, 'upgrade-project', 'project.vns.json');
  const exportDirectory = path.join(output, 'exports');
  const wordProject = path.join(root, 'word-project', 'project.vns.json');
  const checks: string[] = [];
  const errors: string[] = [];
  const games: WindowsGame[] = [];
  let application: ElectronApplication | undefined;
  let phase = '启动';
  await fs.mkdir(output, { recursive: true });
  await fs.access(executable);
  const env = { ...await verificationEnvironment(path.join(output, 'editor')), VNS_PROJECT_PATH: path.join(root, 'nonexistent-project.json'),
    VNS_GODOT_EXE: path.join(root, 'nonexistent-godot.exe'), VNS_DEV_URL: 'http://127.0.0.1:1' };
  try {
    if (install) {
      if (baseline) throw new Error('--install 与 --baseline 不能同时使用。');
      const installer = path.join(studio, 'release', `Visual Novel Studio Setup ${expectedVersion}.exe`);
      const record: Record<string, unknown> = { installer, installerSha256: await digest(installer), destination: path.join(root, 'Studio'), beforeAsarSha256: await digest(path.join(root, 'Studio/resources/app.asar')), projectSha256: await digest(projectFile) };
      const result = await runInstaller(installer, ['/S', '/currentuser', `/D=${path.join(root, 'Studio')}`], studio, env);
      await fs.writeFile(path.join(output, 'installer.log'), result.log);
      record.exitCode = result.code;
      record.afterAsarSha256 = await digest(path.join(root, 'Studio/resources/app.asar'));
      record.afterProjectSha256 = await digest(projectFile);
      await fs.writeFile(path.join(output, 'installation.json'), JSON.stringify(record, null, 2));
      if (result.code !== 0 || record.projectSha256 !== record.afterProjectSha256) throw new Error('安装升级失败或改变了已保存的工程。');
      if (record.afterAsarSha256 !== await digest(path.join(studio, 'release/win-unpacked/resources/app.asar'))) throw new Error('安装后界面程序与当前打包文件不同。');
      checks.push('安装程序原地升级成功，原工程字节未变，界面程序与本次构建一致。');
    }
    application = await electron.launch({ executablePath: executable, args: [`--user-data-dir=${profile}`], cwd: root, env, timeout: 120_000 });
    const documents = path.join(root, 'documents');
    await fs.mkdir(documents, { recursive: true });
    await application.evaluate(({ app }, documents) => app.setPath('documents', documents), documents);
    const page = await application.firstWindow({ timeout: 120_000 });
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    const installed = await application.evaluate(({ app }) => ({ packaged: app.isPackaged, version: app.getVersion(), appPath: app.getAppPath(), userData: app.getPath('userData') }));
    const installedDirectory = path.dirname(executable);
    const binaries = baseline ? { 'Visual Novel Studio.exe': await digest(executable), 'resources/app.asar': await digest(installed.appPath) }
      : await packagedBinaries(installedDirectory);
    if (!baseline) {
      assert.equal(installed.version, expectedVersion, '升级后版本不符');
      assert.deepEqual(binaries, await packagedBinaries(path.join(studio, 'release/win-unpacked')), '安装文件与本次发行构建不一致');
    }
    await fs.writeFile(path.join(output, 'environment.json'), JSON.stringify(installed, null, 2));
    assert.ok(installed.packaged && !installed.appPath.toLowerCase().startsWith(studio.toLowerCase() + path.sep));
    assert.equal(path.relative(profile, installed.userData), '', '未使用指定的独立配置目录');
    if (!baseline) {
      const resources = path.join(installedDirectory, 'resources');
      for (const file of ['docs/user-guide.md', 'docs/text-authoring.md', 'docs/interaction-authoring.md', 'docs/player-settings.md', 'docs/game-export.md',
        'resources/CONTENT-NOTICES.md', 'resources/godot/main.tscn', 'resources/godot/project.godot']) await fs.access(path.join(resources, file));
      for (const folder of ['godot', 'godot-bin']) {
        const names = await fs.readdir(path.join(resources, 'resources', folder), { recursive: true });
        assert.deepEqual(names.filter(name => ['.godot', 'editor_data', 'saves', 'logs', 'log.txt', 'story.json', 'progress.vnsq'].includes(path.basename(name))), []);
      }
      checks.push('安装版含中文说明、许可、Godot 程序、打包工具和发行模板，发行资源没有开发日志、缓存或存档。');
    }
    await application.evaluate('void (globalThis.__name ??= value => value)');
    await application.evaluate(({ dialog, shell }, file) => {
      shell.openPath = async () => '';
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, projectFile);
    if (!baseline) {
      await openSavedProject(page, smoke ? wordProject : projectFile);
      await page.getByRole('button', { name: '关于叙事工坊', exact: true }).click();
      const about = page.getByRole('dialog', { name: '关于叙事工坊', exact: true });
      await expect(about).toContainText('版本 ' + expectedVersion);
      await expect(about).toContainText('Godot');
      await about.getByRole('button', { name: '关闭', exact: true }).click();
    }
    const runtime = { appVersion: await page.evaluate(async () => (await window.studio!.environment()).appVersion) };
    if (!baseline) assert.equal(runtime.appVersion, installed.version);
    checks.push('安装版在开发目录外运行，使用独立配置目录。');
    if (baseline) {
      phase = '创建升级基准工程';
      const hub = page.getByRole('main', { name: '项目窗口', exact: true });
      await expect(hub.or(page.locator('.project-title strong'))).toBeVisible({ timeout: 120_000 });
      if (await hub.isVisible()) {
        await hub.getByRole('navigation', { name: '项目操作' }).getByRole('button', { name: '新建项目', exact: true }).click();
        await hub.getByLabel('新项目名称', { exact: true }).fill('安装升级验收');
        await hub.getByRole('button', { name: '创建草稿', exact: true }).click();
      } else {
        await page.getByRole('button', { name: '新建工程', exact: true }).click();
        await page.locator('.dialog').getByLabel('作品名称', { exact: true }).fill('安装升级验收');
        await page.getByRole('button', { name: '创建作品', exact: true }).click();
      }
      await expect(page.locator('.project-title strong')).toHaveText('安装升级验收');
      if (await page.getByRole('group', { name: '剧本编辑模式' }).count()) await openStoryMode(page, 'script');
      await page.getByLabel('第1行对白', { exact: true }).fill('旧版保存的中文对白，升级后继续编辑。');
      await page.getByRole('button', { name: '保存工程', exact: true }).click();
      await expect(page.locator('.dirty-dot')).toHaveCount(0, { timeout: 20_000 });
      await expect.poll(async () => fs.readFile(projectFile, 'utf8').catch(() => ''), { timeout: 20_000 }).not.toBe('');
      const content = JSON.parse(await fs.readFile(projectFile, 'utf8'));
      await fs.writeFile(path.join(root, 'baseline-project.json'), JSON.stringify(content, null, 2));
      checks.push('已通过旧版安装程序的界面创建并保存中文基准工程。');
    } else if (smoke) {
      const verified = JSON.parse(await fs.readFile(path.join(studio, 'artifacts', 'installed-verification', 'upgrade-report.json'), 'utf8'));
      if (!verified.passed || JSON.stringify(verified.binaries) !== JSON.stringify(binaries)) throw new Error('安装文件与上次升级验收不一致，需要重新执行完整验收。');
      await openStoryMode(page, 'text');
      await expect.poll(() => page.getByRole('textbox', { name: '中文文本剧本', exact: true }).inputValue()).toContain('从今往后，我又有家了');
      checks.push('更新后能打开 Word 工程，应用与 Godot 发行文件哈希和完整验收时一致。');
    } else {
      phase = '升级后重开工程';
      await expect(page.locator('.project-title strong')).toHaveText('安装升级验收');
      await openStoryMode(page, 'script');
      await expect(page.getByLabel('第1行对白', { exact: true })).toHaveValue('旧版保存的中文对白，升级后继续编辑。');
      const before = JSON.parse(await fs.readFile(path.join(root, 'baseline-project.json'), 'utf8'));
      const reopened = JSON.parse(await fs.readFile(projectFile, 'utf8'));
      if (JSON.stringify(before) !== JSON.stringify(reopened)) throw new Error('升级后编辑前保存的工程已发生变化。');
      checks.push('从最近项目重开旧中文工程，已保存的内容和标识保持不变。');
      await openStoryMode(page, 'text');
      const source = page.getByRole('textbox', { name: '中文文本剧本', exact: true });
      await source.fill((await source.inputValue()).replace('旧版保存的中文对白，升级后继续编辑。', '升级后的中文文本直接参与试玩与导出。'));
      const revisedSource = await source.inputValue();
      const revisedLine = revisedSource.slice(0, revisedSource.indexOf('升级后的中文文本直接参与试玩与导出。')).split('\n').length;
      await page.getByRole('button', { name: `转到第 ${revisedLine} 行`, exact: true }).click();
      await expect(page.locator('.story-preview-content')).toContainText('升级后的中文文本直接参与试玩与导出。');
      await page.screenshot({ path: path.join(output, 'installed-text.png') });
      phase = '安装版试玩';
      const temp = env.TEMP;
      const existing = new Set(await fs.readdir(temp));
      await page.getByRole('button', { name: '试玩', exact: true }).click();
      await expect(page.locator('.play-workspace')).toHaveAttribute('data-preview-state', /running|failed/, { timeout: 60_000 });
      await expect(page.locator('.play-workspace')).toHaveAttribute('data-preview-state', 'running');
      const previews = (await fs.readdir(temp, { withFileTypes: true })).filter(entry => entry.isDirectory() && !existing.has(entry.name) && entry.name.startsWith('vns-godot-'));
      assert.equal(previews.length, 1, '未找到本次 Godot 试玩工程');
      const previewStory = await fs.readFile(path.join(temp, previews[0].name, 'story.json'), 'utf8');
      assert.ok(previewStory.includes('升级后的中文文本直接参与试玩与导出。'), '试玩未读取修改后的文本草稿');
      checks.push('安装版 Godot 试玩读取了未应用的中文草稿。');
      await page.locator('.play-workspace').getByRole('button', { name: '停止试玩（Shift+F5）', exact: true }).click();
      await expect(page.locator('.play-workspace')).toHaveCount(0);
      await openStoryMode(page, 'text');
      phase = '发布升级工程';
      const game = await verifyWindowsExport(page, { project: before, directory: exportDirectory, name: '升级验收', output,
        packagedDirectory: installedDirectory, markers: ['升级后的中文文本直接参与试玩与导出。'] });
      await verifyGameWindow(game, output);
      games.push(game);
      await openStoryMode(page, 'text');
      await page.getByRole('button', { name: '应用到项目', exact: true }).click();
      await expect(page.locator('.status-message')).toContainText('文本已应用');
      await saveWorkbenchProject(page, 30_000);
      const after = await savedProject(projectFile);
      assert.ok(after.nodes.some(node => node.kind === 'passage' && node.lines.some(line => line.text === '升级后的中文文本直接参与试玩与导出。')));
      assert.equal(after.id, before.id, '升级后工程标识发生变化');
      await fs.writeFile(path.join(output, 'export.json'), JSON.stringify({ game, projectFile, projectId: before.id }, null, 2));
      checks.push('升级工程保留原标识，中文改稿进入 Godot 资源包，独立游戏快存后可重开读取。');
      phase = '安装版 Word 导入';
      const document = process.env.VNS_VERIFY_DOCX ?? 'C:/Users/LiuXiangdong/Downloads/琼.第一回：归（崇祯五年）.docx';
      await fs.access(document);
      await application.evaluate(({ dialog }, data) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: data.wordProject });
        dialog.showOpenDialog = async (...args: unknown[]) => {
          const title = (args.at(-1) as { title?: string }).title;
          return { canceled: false, filePaths: [title === '导入中文文本' ? data.document : data.wordProject] };
        };
      }, { wordProject, document });
      await page.getByRole('button', { name: '新建工程', exact: true }).click();
      await page.locator('.dialog').getByLabel('作品名称', { exact: true }).fill('安装版 Word 导入验收');
      await page.getByRole('button', { name: '创建作品', exact: true }).click();
      await expect(page.locator('.project-title strong')).toHaveText('安装版 Word 导入验收');
      await openStoryMode(page, 'text');
      await openDisclosure(page!, '文本文件'); await page.getByRole('button', { name: '导入文本', exact: true }).click();
      const importDialog = page.getByRole('dialog', { name: '导入文本', exact: true });
      await expect(importDialog).toContainText('227 句台词');
      await importDialog.getByRole('button', { name: '应用导入', exact: true }).click();
      await expect.poll(() => page.getByRole('textbox', { name: '中文文本剧本', exact: true }).inputValue()).toContain('从今往后，我又有家了');
      await saveWorkbenchProject(page, 30_000);
      const imported = await savedProject(wordProject);
      const importedPassages = imported.nodes.filter(node => node.kind === 'passage');
      const lineCount = importedPassages.reduce((sum, node) => sum + node.lines.length, 0);
      assert.deepEqual([imported.characters.length, importedPassages.length, lineCount], [13, 6, 227], 'Word 导入改变了文档结构');
      const visibleWordText = await page.getByRole('textbox', { name: '中文文本剧本', exact: true }).inputValue();
      await page.reload();
      await openSavedProject(page, wordProject);
      await expect(page.locator('.project-title strong')).toHaveText(imported.name);
      await openStoryMode(page, 'text');
      await expect(page.getByRole('textbox', { name: '中文文本剧本', exact: true })).toHaveValue(visibleWordText);
      await page.screenshot({ path: path.join(output, 'installed-word.png') });
      checks.push('安装版导入中文 Word 文档，保留 13 个角色、6 个段落和 227 句台词，保存重开后正文一致。');
      phase = 'Word 改稿与独立游戏';
      const wordMarker = '安装版用户文档改稿，导出后可继续阅读。';
      const wordRevision = visibleWordText.replace(/^(@结局[：:].*)$/m, `旁白：${wordMarker}\n$1`);
      if (!wordRevision.includes(wordMarker)) throw new Error('导入后的剧本缺少可插入改稿的结局行。');
      const wordSource = page.getByRole('textbox', { name: '中文文本剧本', exact: true });
      await wordSource.fill(wordRevision);
      const position = wordRevision.indexOf(wordMarker);
      await wordSource.evaluate((input: HTMLTextAreaElement, offset) => input.setSelectionRange(offset, offset), position);
      await wordSource.press('ArrowRight');
      await expect(page.locator('.story-preview-content')).toContainText(wordMarker);
      const wordGame = await verifyWindowsExport(page, { project: imported, directory: exportDirectory, name: '文档验收', output,
        packagedDirectory: installedDirectory, markers: [wordMarker, '从今往后，我又有家了'] });
      await verifyGameWindow(wordGame, output);
      games.push(wordGame);
      checks.push('Word 改稿进入独立的 Godot 成品，快存并重开读取后 EXE 与 PCK 哈希保持不变。');
    }
    await page.screenshot({ path: path.join(output, 'installed-editor.png') });
    if (errors.length) throw new Error(errors.join('\n'));
    const report = { passed: true, mode, installed, binaries, runtime, executable, projectFile, output, checks, games, errors };
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
    await fs.mkdir(path.join(studio, 'artifacts', 'installed-verification'), { recursive: true });
    await fs.writeFile(path.join(studio, 'artifacts', 'installed-verification', `${mode}-report.json`), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    const page = application?.windows()[0];
    await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined);
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ passed: false, phase, output, checks, games, errors, failure: String(error) }, null, 2));
    console.error(`${phase}: ${String(error).split('\n')[0]}`);
    console.log(output);
    process.exitCode = 1;
  } finally { await closeVerificationApp(application); }
}

if (process.argv[1] && !path.relative(fileURLToPath(import.meta.url), path.resolve(process.argv[1]))) await verifyInstalled();
