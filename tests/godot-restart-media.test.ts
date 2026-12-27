import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { PNG } from 'pngjs';
import { createProject } from '../src/core/model';
import { createGodotPlayer, type GodotPlayer } from '../src/desktop/godot-player';
import { localRestartAsset } from '../src/desktop/godot-restart-media';
import { createGodotSession, type GodotSession } from '../src/desktop/godot-session';
import { resourcePathLedger } from '../src/desktop/resource-paths';
import { compileGodotStory } from '../src/runtime/godot-story';

function image(red: number) {
  const picture = new PNG({ width: 1, height: 1 });
  picture.data.set([red, 50, 100, 255]);
  return PNG.sync.write(picture, { deflateLevel: 0 });
}

async function identity(file: string) {
  const info = await fs.stat(file, { bigint: true });
  assert.equal(info.nlink, 1n);
  return [info.dev, info.ino, info.birthtimeNs];
}

async function fixture(context: TestContext) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-restart-'));
  const sessions: GodotSession[] = [];
  context.after(async () => {
    await Promise.all(sessions.map(session => session.dispose()));
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  const project = createProject('重启素材');
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [{ id: 'opening', text: '夜雨。', actions: [] }];
  const line = passage.lines[0];
  const ids = ['room', 'river', 'boat', 'moon', 'cloud'];
  const source = (id: string) => path.join(directory, 'assets', id + '.png');
  await fs.mkdir(path.join(directory, 'assets'));
  for (const [index, id] of ids.entries()) {
    project.assets.push({ id, name: id, kind: 'image', path: 'assets/' + id + '.png' });
    line.actions.push({ kind: 'background', assetId: id, transition: 'none' });
    await fs.writeFile(source(id), image(index + 1));
  }
  const prepare = async (previous?: GodotSession, options: { release?: string; root?: string; signal?: AbortSignal; host?: GodotPlayer } = {}) => {
    const story = compileGodotStory(project, { entryId: passage.id }, randomUUID());
    assert.deepEqual(story.diagnostics, []);
    assert.equal(story.media.size, ids.length);
    const session = await createGodotSession(directory, options.release, options.host && { host: options.host, id: story.book.sessionId });
    sessions.push(session);
    const diagnostics = await session.prepare(path.resolve('resources'), project, options.root ?? directory, story,
      options.signal ?? context.signal, undefined, { previous: previous?.media });
    return { session, diagnostics };
  };
  const run = async (previous?: GodotSession, options?: Parameters<typeof prepare>[1]) => {
    const { session, diagnostics } = await prepare(previous, options);
    assert.deepEqual(diagnostics, []);
    const book = JSON.parse(await fs.readFile(session.book, 'utf8'));
    const file = (id: string): string => book.assets[id].path;
    return { session, book, file, save: book.quickSave, reused: session.media?.reused };
  };
  return { directory, project, passage, line, source, prepare, run, sessions, ids };
}

test('内嵌 F5 只共享播放器，新会话独占书和命令，旧会话回收不影响新素材', async context => {
  const { project, directory, line, ids, run } = await fixture(context);
  const host = await createGodotPlayer();
  context.after(() => host.dispose());
  await host.preparePlayer(path.resolve('resources'));
  const first = await run(undefined, { host });
  const media = first.session.media!;
  assert.ok(media.belongsTo(project.id, directory));
  assert.equal(media.belongsTo(randomUUID(), directory), false);
  assert.equal(media.belongsTo(project.id, path.join(directory, 'other')), false);
  const command = 'command-1.json';
  await fs.writeFile(path.join(first.session.root, command), '旧命令');
  line.text = '雨停了。';
  const next = await run(first.session, { host });
  assert.equal(next.reused, ids.length);
  assert.notEqual(next.book.sessionId, first.book.sessionId);
  assert.equal(next.session.player, first.session.player);
  assert.equal(next.session.root, path.join(host.root, 'run-' + next.book.sessionId));
  await assert.rejects(fs.access(path.join(next.session.root, command)), { code: 'ENOENT' });
  await first.session.dispose();
  await assert.rejects(fs.access(first.session.root), { code: 'ENOENT' });
  await fs.access(next.session.book);
  for (const id of ids) await fs.access(next.file(id));
  assert.ok(await host.matchesPlayer(path.resolve('resources')));
});

test('内嵌播放器拒绝串用会话、发布和同长度同时间戳的脚本改动', async context => {
  const { project, passage, directory } = await fixture(context);
  const resources = path.resolve('resources');
  const host = await createGodotPlayer();
  context.after(() => host.dispose());
  await host.preparePlayer(resources);
  const embedded = { host, id: randomUUID() };
  await assert.rejects(host.createRun('../player'), /独立的试玩会话/);
  await assert.rejects(createGodotSession(directory, 'release', embedded), /独立播放器/);
  const session = await createGodotSession(directory, undefined, embedded);
  await assert.rejects(host.createRun(embedded.id), { code: 'EEXIST' });
  const story = compileGodotStory(project, { entryId: passage.id }, randomUUID());
  await assert.rejects(session.prepare(resources, project, directory, story, context.signal), /会话已变更/);
  await assert.rejects(fs.access(session.book), { code: 'ENOENT' });
  assert.ok(await host.matchesPlayer(resources));
  const extra = path.join(host.player, 'extra.gd');
  await fs.writeFile(extra, '');
  assert.equal(await host.matchesPlayer(resources), false);
  await fs.unlink(extra);
  const file = path.join(host.player, 'player.gd');
  const before = await fs.stat(file);
  const bytes = await fs.readFile(file);
  bytes[0] ^= 1;
  await fs.writeFile(file, bytes);
  await fs.utimes(file, before.atime, before.mtime);
  assert.equal(await host.matchesPlayer(resources), false);
  await fs.unlink(file);
  assert.equal(await host.matchesPlayer(resources), false);
});

test('F5 只改台词时移交隔离副本，保存位置不变，内容签名与新剧本一致', async context => {
  const { line, passage, source, run, ids } = await fixture(context);
  const first = await run();
  assert.equal(first.reused, 0);
  const copies = await Promise.all(ids.map(id => identity(first.file(id))));
  for (const [index, id] of ids.entries()) assert.notDeepEqual(copies[index], await identity(source(id)));
  line.text = '雨停了。';
  const second = await run(first.session);
  assert.equal(second.reused, ids.length);
  assert.equal(second.book.nodes[passage.id].lines[0].text, line.text);
  assert.equal(second.save.file, first.save.file);
  assert.notEqual(second.save.signature, first.save.signature);
  for (const [index, id] of ids.entries()) {
    assert.deepEqual(await identity(second.file(id)), copies[index]);
    await assert.rejects(fs.stat(first.file(id)), { code: 'ENOENT' });
  }
  const third = await run(second.session);
  assert.equal(third.reused, ids.length);
  assert.deepEqual(third.save, second.save);
  line.actions.reverse();
  const reordered = await run(third.session);
  assert.equal(reordered.reused, ids.length);
  for (const [index, id] of ids.entries()) assert.deepEqual(await identity(reordered.file(id)), copies[index]);
});

test('同名同长替换并还原修改时间也只重写该图，结果与冷准备一致', async context => {
  const { source, run, ids } = await fixture(context);
  const file = source('river');
  const time = new Date('2025-02-01T12:00:00Z');
  await fs.utimes(file, time, time);
  const first = await run();
  const replacement = image(220);
  assert.equal(replacement.length, (await fs.stat(file)).size);
  await fs.writeFile(file, replacement);
  await fs.utimes(file, time, time);
  const second = await run(first.session);
  assert.equal(second.reused, ids.length - 1);
  assert.notEqual(second.save.signature, first.save.signature);
  assert.deepEqual(await fs.readFile(second.file('river')), replacement);
  assert.deepEqual((await run()).save, second.save);
  assert.notDeepEqual(await identity(file), await identity(second.file('river')));
});

test('隔离副本损坏、消失或另有链接时重新从原件取材', async context => {
  const { directory, source, run, ids } = await fixture(context);
  const first = await run();
  await fs.writeFile(first.file('river'), image(201));
  await fs.unlink(first.file('moon'));
  await fs.link(first.file('room'), path.join(directory, 'duplicate.png'));
  const second = await run(first.session);
  assert.equal(second.reused, ids.length - 3);
  assert.deepEqual(second.save, first.save);
  for (const id of ids) assert.deepEqual(await fs.readFile(second.file(id)), await fs.readFile(source(id)));
});

test('原件删除或格式错误不沿用旧图，并发失败按原指令顺序返回准确位置', async context => {
  const { line, passage, source, run, prepare } = await fixture(context);
  const first = await run();
  await fs.unlink(source('river'));
  await fs.writeFile(source('moon'), '这不是图片');
  for (const id of ['river', 'moon']) {
    const { session, diagnostics } = await prepare(first.session);
    assert.equal(diagnostics.length, 1);
    assert.equal(diagnostics[0].code, 'preview.godot.media');
    assert.equal(diagnostics[0].assetId, id);
    assert.equal(diagnostics[0].nodeId, passage.id);
    assert.equal(diagnostics[0].lineId, line.id);
    assert.equal(session.media, undefined);
    await assert.rejects(fs.stat(session.book), { code: 'ENOENT' });
    await fs.writeFile(source(id), image(25));
  }
});

test('超过读缓冲的图片复制、复用和尾部替换均核对完整内容及快存签名', async context => {
  const { run, source, ids, directory, project, passage } = await fixture(context);
  const large = Buffer.concat([image(52), Buffer.alloc(2 * 1024 * 1024 + 3, 45)]);
  await fs.writeFile(source('room'), large);
  const first = await run();
  assert.deepEqual(await fs.readFile(first.file('room')), large);
  const second = await run(first.session);
  assert.equal(second.reused, ids.length);
  large[large.length - 1] ^= 1;
  await fs.writeFile(source('room'), large);
  const third = await run(second.session);
  assert.equal(third.reused, ids.length - 1);
  assert.deepEqual(await fs.readFile(third.file('room')), large);
  assert.notEqual(third.save.signature, first.save.signature);
  const independent = await createGodotSession(directory);
  context.after(() => independent.dispose());
  const story = compileGodotStory(project, { entryId: passage.id }, randomUUID());
  assert.deepEqual(await independent.prepare(path.resolve('resources'), project, directory, story, context.signal), []);
  const book = JSON.parse(await fs.readFile(independent.book, 'utf8'));
  assert.deepEqual(book.quickSave, third.save);
});

test('每次试玩重新取路径记录，身份别名优先，通用别名只在旧文件缺失时使用', async context => {
  const { run, directory, source, ids } = await fixture(context);
  const first = await run();
  const ledger = path.join(directory, resourcePathLedger);
  await fs.mkdir(path.dirname(ledger), { recursive: true });
  const paths = { 'assets/river.png': 'assets/moon.png', 'assets/boat.png': 'assets/cloud.png' };
  const assets = { room: { 'assets/room.png': 'assets/moon.png' } };
  await fs.writeFile(ledger, JSON.stringify({ version: 1, paths, assets }));
  await fs.unlink(source('river'));
  const next = await run(first.session);
  assert.equal(next.reused, ids.length - 2);
  for (const id of ['room', 'river']) assert.deepEqual(await fs.readFile(next.file(id)), await fs.readFile(source('moon')));
  assert.deepEqual(await fs.readFile(next.file('boat')), await fs.readFile(source('boat')));
  await fs.writeFile(ledger, JSON.stringify({ version: 1, paths }));
  const last = await run(next.session);
  assert.equal(last.reused, ids.length - 1);
  assert.deepEqual(await fs.readFile(last.file('room')), await fs.readFile(source('room')));
});

test('失败不向等候的内嵌播放器发布会话，越界链接、错误路径记录和空素材均有来源', async context => {
  const { prepare, directory, source, passage, project, line } = await fixture(context);
  const host = await createGodotPlayer();
  context.after(() => host.dispose());
  await host.preparePlayer(path.resolve('resources'));
  async function expectProblem() {
    const { session, diagnostics } = await prepare(undefined, { host });
    assert.equal(diagnostics[0]?.assetId, 'room');
    assert.equal(diagnostics[0]?.nodeId, passage.id);
    assert.equal(diagnostics[0]?.lineId, line.id);
    assert.equal(session.media, undefined);
    await assert.rejects(fs.access(session.book), { code: 'ENOENT' });
    await assert.rejects(fs.access(session.book + '.pending'), { code: 'ENOENT' });
  }
  const ledger = path.join(directory, resourcePathLedger);
  await fs.mkdir(path.dirname(ledger), { recursive: true });
  await fs.writeFile(ledger, JSON.stringify({ version: 1, paths: { 'assets/room.png': '../other.png' } }));
  await expectProblem();
  await fs.unlink(ledger);
  await fs.writeFile(source('room'), '');
  await expectProblem();
  await fs.writeFile(path.join(host.root, 'room.png'), image(2));
  const link = path.join(directory, 'outside');
  await fs.symlink(host.root, link, process.platform === 'win32' ? 'junction' : 'dir');
  try {
    project.assets.find(asset => asset.id === 'room')!.path = 'outside/room.png';
    await expectProblem();
  } finally { await fs.unlink(link); }
});

test('移交目录时丢弃不再引用的文件，只转移渲染器缓存，不转移旧日志和存档', async context => {
  const { run, project, line, ids } = await fixture(context);
  const first = await run();
  const relative = path.join('Godot', 'app_userdata', '测试窗口');
  const cache = path.join(relative, 'shader_cache', 'test');
  await fs.mkdir(path.join(first.session.root, cache), { recursive: true });
  await fs.writeFile(path.join(first.session.root, cache, 'shader.bin'), '着色器');
  await fs.writeFile(path.join(first.session.root, relative, 'user.save'), '旧进度');
  await fs.writeFile(path.join(first.session.root, 'command-1.json'), '{}');
  const last = project.assets.find(asset => asset.id === 'cloud')!;
  assert.equal(localRestartAsset({ ...last, externalPath: 'C:/素材/云.png' }), false);
  assert.equal(localRestartAsset({ ...last, externalFiles: { [last.path]: 'C:/素材/云.png' } }), false);
  assert.equal(localRestartAsset({ ...last, path: 'vns-extension-media/' + 'a'.repeat(64) + '.png' }), false);
  last.path = 'assets/room.png';
  const second = await run(first.session);
  assert.equal(second.reused, ids.length - 1);
  assert.equal(second.session.media?.shaderCache, true);
  assert.equal((await fs.readdir(path.join(second.session.root, 'media'))).length, line.actions.length);
  assert.deepEqual(await fs.readFile(second.file('cloud')), await fs.readFile(second.file('room')));
  assert.equal(await fs.readFile(path.join(second.session.root, cache, 'shader.bin'), 'utf8'), '着色器');
  await assert.rejects(fs.stat(path.join(second.session.root, relative, 'user.save')), { code: 'ENOENT' });
  await assert.rejects(fs.stat(path.join(second.session.root, 'command-1.json')), { code: 'ENOENT' });
});

test('换作品、换目录、发布和取消准备均不能取走前一次试玩素材', async context => {
  const { directory, project, prepare, sessions, run } = await fixture(context);
  const first = await run();
  const original = await identity(first.file('room'));
  const previousId = project.id;
  project.id = randomUUID();
  assert.equal((await run(first.session)).reused, 0);
  project.id = previousId;
  const root = path.join(directory, 'other');
  await fs.cp(path.join(directory, 'assets'), path.join(root, 'assets'), { recursive: true });
  assert.equal((await run(first.session, { root })).reused, 0);
  const release = await run(first.session, { release: 'release' });
  assert.equal(release.session.media, undefined);
  assert.deepEqual(await identity(first.file('room')), original);
  await assert.rejects(prepare(first.session, { signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.equal(sessions.at(-1)?.media, undefined);
  assert.deepEqual(await identity(first.file('room')), original);
});
