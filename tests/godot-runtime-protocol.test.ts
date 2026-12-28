import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { promisify } from 'node:util';
import { prepareGodotRuntimeCheck, runGodotCheck, writeGodotCheckProbe } from '../scripts/lib/godot-runtime-check';
import { createBlueprintGraph } from '../src/core/blueprint';
import { numericSemanticVersion } from '../src/core/blueprints/contracts';
import { lowerBlueprintGraph } from '../src/core/blueprints/lowering';
import { numericNodeDefinition, numericNodeDefinitions } from '../src/core/blueprints/numeric-registry';
import { stageNodeDefinitions } from '../src/core/blueprints/stage-registry';
import { exportSettings } from '../src/core/export-settings';
import { createProject } from '../src/core/model';
import { createGodotPlayer, godotExecutable } from '../src/desktop/godot-player';
import { releaseManifest } from '../src/desktop/godot-release-pack';
import { webSaveDirectory } from '../src/desktop/godot-release-web';
import { createGodotSession } from '../src/desktop/godot-session';
import { compileGodotStory } from '../src/runtime/godot-story';

const resources = path.resolve('resources');

test('实例化主场景的 Godot 验收脚本先预载场景，再引用运行时类型', async () => {
  const directory = path.resolve('tests/godot');
  for (const name of await fs.readdir(directory)) {
    if (!name.endsWith('.gd')) continue;
    const source = await fs.readFile(path.join(directory, name), 'utf8');
    const imports = [...source.matchAll(/\b(preload|load)\s*\(\s*["']([^"']+)["']/g)];
    const scenes = imports.filter(match => match[2] === 'res://main.tscn');
    if (!scenes.length) continue;
    assert.equal(scenes.length, 1, name);
    assert.equal(scenes[0][1], 'preload', name);
    assert.equal(scenes[0], imports[0], name);
  }
});

async function fixture(context: TestContext) {
  const sandbox = await createGodotPlayer();
  context.after(() => sandbox.dispose());
  const directory = path.join(sandbox.root, 'resources');
  const source = path.join(directory, 'godot');
  await fs.mkdir(path.join(source, 'tools'), { recursive: true });
  const write = (name: string, text: string) => fs.writeFile(path.join(source, name), text);
  await write('project.godot', 'config_version=5\n[application]\nrun/main_scene="res://main.tscn"\n');
  await write('main.tscn', '[gd_scene format=3]\n[ext_resource type="Script" path="res://player.gd" id="entry"]\n[node name="Player" type="Node"]\nscript = ExtResource("entry")\n');
  await write('player.gd', 'extends Node\n');
  await write('tools/pack.gd', 'extends SceneTree\n');
  const check = async () => {
    const session = await createGodotPlayer();
    try {
      const scripts = await prepareGodotRuntimeCheck(session, directory);
      const probe = await fs.readFile(path.join(session.player, 'check-all.gd'), 'utf8');
      return { scripts, probe };
    } finally { await session.dispose(); }
  };
  return { root: sandbox.root, source, write, check };
}

test('新增、改名根脚本后按实际播放器刷新预加载，保留独立脚本并定位未同步的引用', async context => {
  const { source, write, check } = await fixture(context);
  const baseline = await check();
  assert.match(baseline.probe, /^extends SceneTree\s+const Module0 = preload\("res:\/\/main\.tscn"\)/);
  await write('page_2d.gd', 'extends Node\n');
  await write('detached.gd', 'extends "res://page_2d.gd"\n');
  await write('player.gd', 'extends Node\r\nconst Page = preload(\r\n  "./page_2d.gd"\r\n)\r\n');
  const added = await check();
  assert.deepEqual(new Set(added.scripts), new Set([...baseline.scripts, 'page_2d.gd', 'detached.gd']));
  for (const file of [...added.scripts, 'main.tscn']) assert.equal(added.probe.split(`preload("res://${file}")`).length, 2);
  await fs.rename(path.join(source, 'page_2d.gd'), path.join(source, 'panel_2d.gd'));
  await assert.rejects(check(), (error: unknown) => {
    assert.match(String(error), /player\.gd:3 → \.\/page_2d\.gd/);
    assert.match(String(error), /detached\.gd:1 → res:\/\/page_2d\.gd/);
    return true;
  });
  await write('player.gd', "extends Node\nconst Page = preload('panel_2d.gd')\n");
  await write('detached.gd', 'extends "res://panel_2d.gd"\n');
  const renamed = await check();
  assert.deepEqual(new Set(renamed.scripts), new Set([...baseline.scripts, 'panel_2d.gd', 'detached.gd']));
  assert.ok(!renamed.probe.includes('page_2d.gd') && renamed.probe.includes('res://panel_2d.gd'));
  await fs.rename(path.join(source, 'panel_2d.gd'), path.join(source, 'panel-2d.gd'));
  await assert.rejects(check(), /未纳入.*panel-2d\.gd/);
});

test('画布入口可以引用同目录的剧情采样脚本，成品播放器不能依赖画布工具', async context => {
  const { write, check } = await fixture(context);
  await write('tools/canvas.gd', 'extends SceneTree\nconst CanvasStory = preload("canvas_story.gd")\n');
  await assert.rejects(check(), /canvas[.]gd:2 → canvas_story[.]gd/);
  await write('tools/canvas_story.gd', 'extends "res://player.gd"\n');
  assert.ok((await check()).scripts.includes('tools/canvas_story.gd'));
  await write('player.gd', 'extends Node\nconst CanvasStory = preload("res://tools/canvas_story.gd")\n');
  await assert.rejects(check(), /player\.gd:2 → res:\/\/tools\/canvas_story\.gd/);
});

test('运行时字面量加载严格区分大小写和打包工具，跳过注释、普通字符串和动态路径', async context => {
  const { write, check } = await fixture(context);
  await write('part.gd', 'extends Node\n');
  const source = [
    'extends Node', '# preload("res://comment.gd")', `const Text = 'extends "res://example.gd"'`,
    'const Doc = """示例', 'load("res://sample.gd")', '"""', 'func open(name: String):',
    '    return load("res://%s.gd" % name)', 'func read():', '    return ResourceLoader.load("res://part.gd", "Script")',
  ].join('\n');
  await write('player.gd', source);
  await check();
  await write('player.gd', source.replace('res://part.gd', 'res://Part.gd'));
  await assert.rejects(check(), /player\.gd:10 → res:\/\/Part\.gd/);
  await write('player.gd', 'extends Node\nvar runtime = load("res://tools/pack.gd")\n');
  await assert.rejects(check(), /player\.gd:2 → res:\/\/tools\/pack\.gd/);
  await write('player.gd', 'extends Node\nvar runtime = load("/part.gd" # 绝对路径并非播放器相对路径\n)\n');
  await assert.rejects(check(), /player\.gd:2 → \/part\.gd/);
});

test('静态模式不依赖 Godot 可执行程序，拒绝场景或脚本断链，成功和失败都清除播放器副本', async context => {
  const { root, write } = await fixture(context);
  const env = { ...process.env, VNS_GODOT_EXE: path.join(root, 'missing.exe'), TMP: root, TEMP: root, TMPDIR: root };
  const args = ['--import', import.meta.resolve('tsx'), path.resolve('scripts/check-godot-runtime.ts'), '--static'];
  const run = () => promisify(execFile)(process.execPath, args, { cwd: root, env, timeout: 30000, windowsHide: true });
  assert.match((await run()).stdout, /静态依赖检查通过，覆盖 2 个脚本/);
  await write('main.tscn', '[ext_resource type="Script" path="res://retired.gd" id="entry"]\nscript = ExtResource("entry")\n');
  await assert.rejects(run(), { code: 1, stderr: /main\.tscn.*retired\.gd/ });
  await write('project.godot', '[application]\nrun/main_scene="res://renamed.tscn"\n');
  await assert.rejects(run(), { code: 1, stderr: /project\.godot.*renamed\.tscn/ });
  assert.deepEqual((await fs.readdir(root)).filter(name => name.startsWith('vns-godot-')), []);
});

async function localGodot() {
  return godotExecutable(resources, true).catch(error => {
    if (process.env.VNS_GODOT_EXE) throw error;
    return undefined;
  });
}

test('退出检查拒绝无效次数和混用静态模式，不启动播放器', async context => {
  const { root } = await fixture(context);
  const args = ['--import', import.meta.resolve('tsx'), path.resolve('scripts/check-godot-runtime.ts')];
  for (const options of [[], ['0'], ['1.5'], ['101'], ['2', '--static']]) {
    await assert.rejects(promisify(execFile)(process.execPath, [...args, '--exit-probe', ...options], { cwd: root, windowsHide: true }),
      { code: 1, stderr: /用法：.*--exit-probe/ });
  }
});

test('退出检查逐次核对终结标记、原生异常和退出码，遇错即停且回收副本', async context => {
  const executable = await localGodot();
  if (!executable) return context.skip('本机未配置 Godot 运行时');
  const { root } = await fixture(context);
  const env = { ...process.env, VNS_GODOT_EXE: executable, TMP: root, TEMP: root, TMPDIR: root };
  const args = ['--import', import.meta.resolve('tsx'), path.resolve('scripts/check-godot-runtime.ts'), '--exit-probe', '2'];
  const probe = 'tests/godot/player_exit_probe.gd';
  const target = path.join(root, probe);
  await fs.mkdir(path.dirname(target), { recursive: true });
  const source = await fs.readFile(probe, 'utf8');
  const run = async (script: string) => {
    await fs.writeFile(target, script);
    try {
      return await promisify(execFile)(process.execPath, args, { cwd: root, env, timeout: 30000, windowsHide: true });
    } finally {
      assert.deepEqual((await fs.readdir(root)).filter(name => name.startsWith('vns-godot-')), []);
    }
  };
  assert.match((await run(source)).stdout, /退出检查通过，共 2 次/);
  await assert.rejects(run(source.replace('quit()', 'quit(7)')), { code: 1, stderr: /第 1\/2 次.*已收到 _finalize.*\s+退出码：7/ });
  await assert.rejects(run(source.replace('VNS_PLAYER_EXIT_FINALIZED', 'UNRELATED')), { code: 1, stderr: /第 1\/2 次.*未收到 _finalize/ });
  await assert.rejects(run(source.replace('quit()', 'printerr("Program crashed with signal 11")\n\tquit()')),
    { code: 1, stderr: /第 1\/2 次.*已收到 _finalize.*\s+Program crashed with signal 11/ });
});

test('Web 发布清单包含所有播放器脚本及生成入口，按成品中的实际路径解析依赖', async context => {
  const project = createProject('网页入口协议');
  project.exportSettings = { ...exportSettings(project), platform: 'web' };
  project.ui.fontAssetId = 'fixture_font';
  project.assets.push({ id: project.ui.fontAssetId, name: '清单测试字体', kind: 'font', path: 'assets/test.otf' });
  const session = await createGodotSession(undefined, project.id);
  context.after(() => session.dispose());
  const directory = path.join(session.root, 'fixture');
  await fs.mkdir(path.join(directory, 'assets'), { recursive: true });
  await fs.writeFile(path.join(directory, 'assets/test.otf'), 'OTTO');
  const story = compileGodotStory(project, { flowStart: 'launch', blueprintDebug: false }, 'release');
  assert.deepEqual(story.diagnostics, []);
  assert.deepEqual(await session.prepare(resources, project, directory, story, context.signal), []);
  const original = new Set(await fs.readdir(session.player));
  const pack = await releaseManifest(session, project, undefined, { saves: webSaveDirectory(project.id) });
  const manifest: Record<string, string> = JSON.parse(await fs.readFile(pack.manifest, 'utf8'));
  const scripts = Object.keys(manifest).filter(key => key.startsWith('res://') && key.endsWith('.gd')).map(key => key.slice(6));
  assert.deepEqual(scripts.sort(), (await fs.readdir(session.player)).filter(name => name.endsWith('.gd')).sort());
  assert.ok(scripts.some(name => !original.has(name)), '应覆盖只在 Web 发布时生成的入口');
  for (const name of scripts) assert.equal(manifest['res://' + name], path.join(session.player, name));
  await writeGodotCheckProbe(session.player, scripts);
  const executable = await localGodot();
  await context.test('使用 Godot 无头预加载发布场景与生成脚本', { skip: !executable && '本机未配置 Godot 运行时' }, async () => {
    await runGodotCheck(executable!, session);
  });
});

test('Godot VM 的实际能力声明与蓝图编译器及数值、舞台注册表一致', async context => {
  const executable = await localGodot();
  if (!executable) return context.skip('本机未配置 Godot 运行时');
  const session = await createGodotPlayer();
  context.after(() => session.dispose());
  await session.preparePlayer(resources);
  const stdout = await runGodotCheck(executable, session, ['--script', path.resolve('tests/godot/blueprint_vm_test.gd'), '--', '--support']);
  const line = stdout.split(/\r?\n/).find(text => text.startsWith('{'));
  assert.ok(line, '未收到 Godot 蓝图能力声明');
  const support = JSON.parse(line);
  const project = createProject('蓝图能力声明');
  const graph = createBlueprintGraph('function', '能力检查');
  project.blueprints.push(graph);
  const lowered = lowerBlueprintGraph(project, graph, { profile: 'godot-flow' });
  assert.deepEqual(lowered.diagnostics, []);
  assert.equal(support.irVersion, lowered.irVersion);
  assert.deepEqual(support.numericSemanticVersion, numericSemanticVersion);
  assert.deepEqual(support.pureOps.sort(), numericNodeDefinitions.map(definition => definition.id).sort());
  const mode = numericNodeDefinition('round')?.selectFields.find(field => field.id === 'mode');
  assert.ok(mode);
  assert.deepEqual(support.roundModes.sort(), Object.keys(mode.options).sort());
  assert.ok(Array.isArray(support.effects));
  for (const action of stageNodeDefinitions) assert.ok(support.effects.includes(action.storedType), '缺少舞台动作：' + action.storedType);
});
