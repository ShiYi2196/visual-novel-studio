import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { assetFiles } from '../src/core/model';
import { releaseManifest } from '../src/desktop/godot-release-pack';
import { createGodotSession, godotExecutable } from '../src/desktop/godot-session';
import { compileGodotStory } from '../src/runtime/godot-story';
import { spineSystemControls } from '../tests/fixtures/godot-ui-spine-system';

type PageSpine = NonNullable<ReturnType<typeof compileGodotStory>['book']['pageSpines']>[number];

const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
const resources = path.join(root, 'resources');
const executable = await godotExecutable(resources, true);
const artifacts = path.join(root, 'artifacts');
await fs.mkdir(artifacts, { recursive: true });
assert.equal(await fs.realpath(artifacts), artifacts);
const output = await fs.mkdtemp(path.join(artifacts, 'godot-ui-spine-'));
const scratch = path.join(output, 'scratch');
const profile = path.join(scratch, 'profile');
const directory = path.join(scratch, 'game');
const previous = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
console.log(output);
await fs.mkdir(profile, { recursive: true });
try {
  Object.assign(process.env, { TEMP: scratch, TMP: scratch, TMPDIR: scratch });
  const { project, asset, template, plan } = await spineSystemControls();
  for (const file of assetFiles(asset)) {
    const destination = path.resolve(directory, file);
    assert.ok(destination.startsWith(directory + path.sep));
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.copyFile(new URL(file, template), destination, constants.COPYFILE_EXCL);
  }
  const story = compileGodotStory(project, { flowStart: 'title' }, randomUUID());
  assert.deepEqual([...story.diagnostics, ...story.warnings], []);
  const controls = Object.values(story.book.pageCalls ?? {}).flatMap(call => call.variants)
    .find(variant => variant.page.pageId === plan.pageId)?.page;
  assert.ok(controls);
  const players = controls.layers.filter(layer => layer.kind === 'spine');
  assert.deepEqual(players.map(layer => layer.spineIndex), [0, 0]);
  const { title, hud, pageSpines } = story.book;
  const ending = title?.ending;
  assert.ok(title && hud && ending && pageSpines);
  assert.equal(pageSpines.length, 2);
  assert.equal(ending.items.find(item => item.id === plan.ending.buttons.home)?.button?.action, 'return');
  for (const [page, layers, system] of [
    [title, title.items, plan.title], [hud, hud.layers, plan.hud], [ending, ending.items, plan.ending],
  ] as const) {
    assert.equal(page.pageId, system.pageId);
    const targets = layers.filter(layer => layer.kind === 'spine');
    assert.deepEqual(targets.map(layer => layer.id), [system.componentId]);
    const target = targets[0];
    assert.equal(target.assetId, plan.assetId);
    assert.ok(target.spineIndex !== undefined);
    if (page === ending) assert.notEqual(target.spineIndex, players[0].spineIndex, '结束页应使用独立尺寸的采样');
    else assert.equal(target.spineIndex, players[0].spineIndex);
    const sample: PageSpine = pageSpines[target.spineIndex];
    assert.equal(sample.assetId, target.assetId);
    assert.equal(sample.spine?.animation, plan.animation);
    assert.deepEqual(sample.frame, { width: target.frame.width, height: target.frame.height });
    assert.equal(target.spineVariants?.find(variant => variant.name === plan.animation)?.index, target.spineIndex);
    assert.ok(page.spineControls);
    const commands: Array<typeof page.spineControls[string]> = Object.values(page.spineControls);
    assert.deepEqual(commands.map(command => command.operation).sort(), ['pauseSpine', 'playSpine', 'setSpineSpeed']);
    assert.ok(commands.every(command => command.componentId === system.componentId));
    assert.ok(commands.find(command => command.operation === 'playSpine')?.animations?.includes(plan.animation));
    players.push(target);
  }
  const handlers = new Set<number>();
  for (const layer of players) {
    const { completed, failed } = layer.spineEvents ?? {};
    assert.ok(completed && failed, layer.id + ' 缺少骨骼动画事件');
    assert.equal(completed.length, 1);
    assert.equal(failed.length, 1);
    assert.notDeepEqual(completed, failed);
    handlers.add(completed[0]);
    handlers.add(failed[0]);
  }
  assert.equal(handlers.size, players.length * 2, '每个骨骼实例应绑定各自的完成与失败事件');
  const session = await createGodotSession(profile);
  try {
    assert.equal(path.dirname(await fs.realpath(session.root)), scratch);
    assert.deepEqual(await session.prepare(resources, project, directory, story, new AbortController().signal), []);
    assert.deepEqual(story.warnings, []);
    const script = 'ui_spine_acceptance.gd';
    await fs.writeFile(path.join(session.root, 'spine-controls.json'), JSON.stringify(plan), { flag: 'wx' });
    await fs.copyFile(path.join(root, 'tests/godot', script), path.join(session.player, script), constants.COPYFILE_EXCL);
    const args = ['--path', session.player, '--fixed-fps', '30', '--log-file', path.join(session.root, 'godot.log'),
      '--script', 'res://' + script, '--', session.book];
    const env = { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile,
      XDG_CONFIG_HOME: profile, XDG_DATA_HOME: profile, XDG_CACHE_HOME: profile };
    const { stdout, stderr } = await promisify(execFile)(executable, args, { cwd: session.root, env, timeout: 60000, maxBuffer: 4000000 });
    assert.doesNotMatch(stdout + stderr, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)|VNS_GODOT:.*"kind":"error"/i);
    assert.match(stdout, /VNS_UI_SPINE_ACCEPTED/);
    for (const name of ['spine-title.png', 'spine-page.png', 'spine-resized.png', 'spine-hud.png', 'spine-controls.png',
      'spine-ending.png', 'spine-return-title.png']) {
      await fs.copyFile(path.join(session.root, name), path.join(output, name), constants.COPYFILE_EXCL);
    }
    await fs.unlink(path.join(session.player, script));
    const { manifest } = await releaseManifest(session, project);
    const files = JSON.parse(await fs.readFile(manifest, 'utf8'));
    const packed = JSON.parse(await fs.readFile(files['res://story.json'], 'utf8'));
    assert.deepEqual(packed.title.spineControls, title.spineControls);
    assert.deepEqual(packed.hud.spineControls, hud.spineControls);
    assert.deepEqual(packed.title.ending.spineControls, ending.spineControls);
    for (const [layers, shipped] of [
      [title.items, packed.title.items], [hud.layers, packed.hud.layers], [ending.items, packed.title.ending.items],
    ] as const) {
      const target = layers.find(layer => layer.kind === 'spine')!;
      const published = shipped.find((layer: { id: string }) => layer.id === target.id);
      assert.ok(published);
      assert.equal(published.assetId, target.assetId);
      assert.equal(published.spineIndex, target.spineIndex);
      assert.deepEqual(published.spineVariants, target.spineVariants);
      assert.deepEqual(published.spineEvents, target.spineEvents);
    }
    assert.equal(packed.pageSpines.length, pageSpines.length);
    for (const sample of pageSpines) {
      const published = packed.pageSpines[sample.index];
      assert.equal(published.assetId, sample.assetId);
      const data = published.animationData;
      assert.equal(data.animation, sample.spine?.animation);
      assert.equal(data.resize.width, sample.frame.width);
      assert.equal(data.resize.height, sample.frame.height);
      assert.ok(data.textures.length && data.frames.length > 1);
      for (const file of [data.file, ...data.textures]) {
        assert.ok(file.startsWith('res://media/') && (await fs.stat(files[file])).size > 0);
      }
    }
    console.log('页面双实例、暂停续播、缩放、标题与常驻画布和结束页控制、完成和失败快照、关页返回、回标题隔离和发布清单通过。');
  } finally {
    await session.dispose();
  }
} finally {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  assert.equal(await fs.realpath(scratch), scratch);
  await fs.rm(scratch, { recursive: true, maxRetries: 6, retryDelay: 100 });
}
