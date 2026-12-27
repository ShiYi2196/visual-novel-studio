import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { exportSettings } from '../src/core/export-settings';
import { createProject } from '../src/core/model';
import { checkGodotRelease, exportGodotRelease } from '../src/desktop/godot-release';
import { releaseManifest } from '../src/desktop/godot-release-pack';
import { webSaveDirectory, webShell } from '../src/desktop/godot-release-web';
import { resolveWebTemplate } from '../src/desktop/godot-release-web-template';
import { createGodotSession } from '../src/desktop/godot-session';

test('网页启动页转义作品名，不依赖线程、外部脚本或桌面文件名', () => {
  const project = createProject('海风');
  project.name = '</title><script>alert(1)</script> & 海风';
  project.exportSettings = { ...exportSettings(project), platform: 'web', fileName: '独立发布名称' };
  const html = webShell(project, { 'index.pck': 1024, 'index.wasm': 512 }, true);
  assert.ok(html.includes('&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt; &amp; 海风'));
  assert.ok(!html.includes(project.name) && !html.includes('独立发布名称'));
  for (const required of ['threads: false', 'index.icon.png', 'index.js', '--main-pack', 'index.pck', '/userfs/' + webSaveDirectory(project.id)]) {
    assert.ok(html.includes(required), required);
  }
  assert.ok(!webShell(project, {}, false).includes('index.icon.png'));
  assert.notEqual(webSaveDirectory('同名作品甲'), webSaveDirectory('同名作品乙'));
  assert.match(webSaveDirectory('../路径不参与目录拼接'), /^vns-[a-f0-9]{32}$/);
});

test('只接受 Web 单线程正式模板，缺失、损坏均不回退到 Windows 或调试版', async context => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-web-template-'));
  context.after(() => fs.rm(root, { recursive: true, force: true }));
  const executable = path.join(root, 'godot.exe');
  const resolve = () => resolveWebTemplate(root, executable, false);
  for (const name of ['web_release.zip', 'web_dlink_nothreads_debug.zip', 'windows_release_x86_64.exe']) {
    await fs.writeFile(path.join(root, name), Buffer.alloc(64));
  }
  await assert.rejects(resolve(), /未找到.*Web 单线程正式发行模板/);
  await fs.writeFile(path.join(root, 'web_dlink_nothreads_release.zip'), Buffer.alloc(64));
  await assert.rejects(resolve(), /Web 发行模板损坏/);
});

test('未提供 Web 运行时和主题字体会阻止发布，不能生成目录或自动改选其他平台', async context => {
  const project = createProject('网页验收');
  project.exportSettings = { ...exportSettings(project), platform: 'web' };
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-web-missing-'));
  context.after(() => fs.rm(root, { recursive: true, force: true }));
  const options = { resources: root, project, projectDir: root, outputDir: path.join(root, '游戏') };
  const check = await checkGodotRelease(project, options);
  assert.equal(check.platform, 'web');
  assert.equal(check.ready, false);
  assert.equal(check.checks.find(item => item.id === 'webFont')?.status, 'missing');
  assert.equal(check.checks.find(item => item.id === 'godot')?.status, 'missing');
  assert.equal((await exportGodotRelease(options)).ok, false);
  assert.deepEqual(await fs.readdir(root), []);
  assert.equal(project.exportSettings.platform, 'web');
});

test('公用发布清单按平台选择入口、存档与窗口设置，不在剧情中暴露准备目录', async context => {
  const project = createProject('独立成品');
  const saves = webSaveDirectory(project.id);
  for (const platform of ['windows', 'web', 'android'] as const) {
    project.exportSettings = { ...exportSettings(project), platform };
    const session = await createGodotSession(undefined, project.id);
    context.after(() => session.dispose());
    await fs.mkdir(session.player);
    for (const name of ['project.godot', 'main.tscn', 'player.gd']) {
      await fs.copyFile(path.join('resources/godot', name), path.join(session.player, name));
    }
    const file = path.join(session.root, 'media-0.ttf');
    await fs.writeFile(file, '此单元用例只生成清单，不调用打包工具。');
    await fs.writeFile(session.book, JSON.stringify({
      ui: { fontAssetId: 'theme' }, assets: { theme: { kind: 'font', path: file } }, sessionId: 'debug', breakpoints: [1],
      windowSettings: { fullscreen: true }, quickSave: { signature: 'fixture' },
    }));
    const web = platform === 'web';
    const contents = await releaseManifest(session, project, undefined, web ? { saves } : undefined);
    const files = JSON.parse(await fs.readFile(contents.manifest, 'utf8'));
    assert.equal(Object.keys(files).length, contents.count);
    assert.equal(files['res://web_player.gd'], web ? path.join(session.player, 'web_player.gd') : undefined);
    assert.equal(contents.webFont, web ? 'res://media/media-0.ttf' : undefined);
    const book = JSON.parse(await fs.readFile(files['res://story.json'], 'utf8'));
    assert.equal(book.release, true);
    assert.equal(book.sessionId, undefined);
    assert.equal(book.breakpoints, undefined);
    assert.equal(book.assets.theme.path, 'res://media/media-0.ttf');
    assert.equal(book.quickSave.file, 'user://progress.vnsq');
    assert.equal(!!book.windowSettings, platform === 'windows');
    const config = await fs.readFile(files['res://project.godot'], 'utf8');
    assert.match(config, /^config\/use_custom_user_dir=true$/m);
    assert.equal(config.includes('config/custom_user_dir_name="' + saves + '"'), web);
    assert.equal(config.includes('config/web_font="res://media/media-0.ttf"'), web);
    assert.ok(config.indexOf('run/main_scene="res://main.tscn"') < config.indexOf('[display]'));
    const main = await fs.readFile(files['res://main.tscn'], 'utf8');
    assert.ok(main.includes(web ? 'res://web_player.gd' : 'res://player.gd'));
  }
});
