import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { godotPreviewPlan } from '../scripts/lib/godot-preview-suites';
import { godotExecutable, godotVersion, isGodotPlayerFile, requireGodotBinary } from '../src/desktop/godot-player';

test('按名称和旧参数选择同一个专项，保留必要前置，不认识的参数不能触发整套验收', () => {
  assert.deepEqual(godotPreviewPlan(['motion']), ['motion']);
  assert.deepEqual(godotPreviewPlan(['--motion']), ['motion']);
  assert.deepEqual(godotPreviewPlan(['--', '--headless']), ['headless']);
  for (const name of ['composition', 'dialogue', 'flow-transitions', 'audio']) {
    assert.deepEqual(godotPreviewPlan([name]), ['headless', name]);
  }
  for (const args of [['--list'], ['--help'], ['--', '-h']]) assert.equal(godotPreviewPlan(args), 'help');
  for (const args of [['--'], ['bad-name'], ['motion', 'bad-name'], ['motion', ''], ['headless', '--'], ['--help', '--motion'], ['constructor']]) {
    assert.equal(godotPreviewPlan(args), 'invalid');
  }
});

test('组合专项按整套顺序去重，播放器已经包含无头前置', () => {
  assert.deepEqual(godotPreviewPlan(['--', '--dialogue', 'motion', '--motion', 'audio', 'dialogue']), ['headless', 'motion', 'audio', 'dialogue']);
  assert.deepEqual(godotPreviewPlan(['dialogue', 'player', '--headless', 'audio', 'player']), ['player', 'audio', 'dialogue']);
  assert.deepEqual(godotPreviewPlan(['headless', 'motion', '--headless']), ['headless', 'motion']);
  assert.deepEqual(godotPreviewPlan(['--editor', 'motion', 'text-effects']), ['motion', 'text-effects', 'editor']);
  assert.deepEqual(godotPreviewPlan(['headless', '--headless']), ['headless']);
});

test('不指定名称时播放器基础用例最先执行，编辑器最后执行，整套不重复跑无头用例', () => {
  const all = godotPreviewPlan([], 'win32');
  assert.ok(Array.isArray(all));
  assert.equal(all[0], 'player');
  assert.deepEqual(all.slice(-2), ['editor', 'embedded']);
  assert.ok(!all.includes('headless'));
  assert.equal(new Set(all).size, all.length);
  assert.deepEqual(godotPreviewPlan([], 'linux'), all.slice(0, -1));
  for (const name of all) assert.deepEqual(godotPreviewPlan([name]), godotPreviewPlan(['--' + name]));
});

test('试玩和发布使用同一份播放器文件规则，打包脚本单独处理', () => {
  for (const name of ['main.tscn', 'project.godot', 'player.gd', 'stage_2d.gd']) assert.ok(isGodotPlayerFile(name), name);
  for (const name of ['tools/pack.gd', '../user.gd', 'extra.tscn', '.godot', 'story.gd.bak', 'story.json']) assert.ok(!isGodotPlayerFile(name), name);
});

test('旧程序改成新版文件名也不能用于试玩或冒充发行模板', async context => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-godot-version-'));
  context.after(() => fs.rm(root, { recursive: true, force: true }));
  const directory = path.join(root, 'godot-bin');
  const file = path.join(directory, `Godot_v${godotVersion}-stable_win64.exe`);
  await fs.mkdir(directory);
  await fs.writeFile(file, 'MZ Godot Engine v4.6.1.stable');
  await assert.rejects(godotExecutable(root, false), /标准版程序损坏或版本不匹配/);
  for (const name of ['windows_release_x86_64.exe', 'android_release.apk'] as const) {
    await assert.rejects(requireGodotBinary(file, name), /发行模板.*损坏或版本不匹配/);
  }
});

test('同一路径替换文件或切换平台时不能复用旧的校验结果', async context => {
  const name = 'web_dlink_nothreads_release.zip';
  const source = path.resolve('resources', 'godot-bin', name);
  if (!await fs.stat(source).catch(() => undefined)) return context.skip('本机未准备 Web 发行模板');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-godot-replace-'));
  context.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, name);
  await fs.copyFile(source, file);
  await requireGodotBinary(file, name);
  await requireGodotBinary(file, name);
  await assert.rejects(requireGodotBinary(file, 'android_release.apk'), /损坏或版本不匹配/);
  const replacement = await fs.readFile(file);
  replacement[0] ^= 1;
  await fs.rename(file, file + '.old');
  await fs.writeFile(file, replacement);
  await assert.rejects(requireGodotBinary(file, name), /损坏或版本不匹配/);
});

test('Godot 无头预检覆盖未引用的脚本，出错时指出源文件并清理临时播放器', async context => {
  const executable = await godotExecutable(path.resolve('resources'), true).catch(() => undefined);
  if (!executable) return context.skip('本机未配置 Godot 运行时');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-runtime-check-'));
  try {
    const source = path.join(root, 'resources', 'godot');
    await fs.mkdir(path.join(source, 'tools'), { recursive: true });
    await fs.writeFile(path.join(source, 'project.godot'), 'config_version=5\n[application]\nconfig/name="检查副本"\n');
    await fs.writeFile(path.join(source, 'player.gd'), 'extends Node\n');
    await fs.writeFile(path.join(source, 'tools', 'pack.gd'), 'extends SceneTree\n');
    const detached = path.join(source, 'detached_2d.gd');
    await fs.writeFile(detached, 'extends Node\nfunc broken(\n');
    const env = { ...process.env, VNS_GODOT_EXE: executable, TMP: root, TEMP: root, TMPDIR: root };
    const args = ['--import', import.meta.resolve('tsx'), path.resolve('scripts/check-godot-runtime.ts')];
    const run = () => promisify(execFile)(process.execPath, args, { cwd: root, env, timeout: 60000, windowsHide: true });
    await assert.rejects(run(), { code: 1, stderr: /detached_2d\.gd/ });
    assert.deepEqual((await fs.readdir(root)).filter(name => name.startsWith('vns-godot-')), []);
    await fs.writeFile(detached, 'extends Node\n');
    assert.match((await run()).stdout, /覆盖 3 个脚本/);
    await fs.writeFile(path.join(source, 'tools', 'unlisted.gd'), 'extends Node\n');
    await assert.rejects(run(), { code: 1, stderr: /未纳入.*tools\/unlisted\.gd/ });
    assert.deepEqual((await fs.readdir(root)).filter(name => name.startsWith('vns-godot-')), []);
    assert.ok(!(await fs.readdir(source)).includes('.godot'));
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
