import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { PNG } from 'pngjs';
import { assetFiles, projectSchema } from '../src/core/model';
import { GodotSpineCache, prepareTitleSpine } from '../src/desktop/godot-title-spine';
import { prepareGodotTitle } from '../src/runtime/godot-title';

async function fixture(context: TestContext) {
  const template = new URL('../resources/templates/aihong/', import.meta.url);
  const project = projectSchema.parse(JSON.parse(await fs.readFile(new URL('project.vns.json', template), 'utf8')));
  const title = prepareGodotTitle(project, () => undefined, () => undefined, []);
  const item = title.items.find(layer => layer.kind === 'spine');
  assert.ok(item);
  const asset = project.assets.find(candidate => candidate.id === item.assetId);
  assert.ok(asset?.spine);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-godot-spine-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  for (const relative of assetFiles(asset)) {
    const file = path.join(directory, relative);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.copyFile(new URL(relative, template), file);
  }
  const cache = new GodotSpineCache();
  cache.select(project.id, directory);
  const prepare = (serial: number, root = directory, signal = context.signal) =>
    prepareTitleSpine(project, directory, item, root, serial, signal, cache);
  return { project, directory, item, cache, prepare, spine: asset.spine, skeleton: path.join(directory, asset.path),
    atlas: path.join(directory, asset.spine.atlasPath), texture: path.join(directory, asset.spine.pages[0].path) };
}

test('哀鸿标题复用完整动画采样，重建本次路径、帧记录并写入同名新纹理', async context => {
  const { cache, directory, prepare, texture } = await fixture(context);
  const first = await prepare(0);
  assert.equal(cache.hits, 0);
  assert.ok(first.frames.length > 1 && first.frames[0].length > 0);
  const expected = structuredClone(first);
  const mesh = await fs.readFile(first.file);
  await fs.unlink(first.file);
  await fs.unlink(first.textures[0]);
  first.frames[0][0].offset = -1;
  first.resize.width = -1;
  const image = new PNG({ width: 1, height: 1 });
  image.data.fill(255);
  const replacement = PNG.sync.write(image);
  await fs.unlink(texture);
  await fs.writeFile(texture, replacement);
  const root = await fs.mkdtemp(path.join(directory, 'next-'));
  const prefix = path.join(root, 'title-7').replaceAll('\\', '/');
  const next = await prepare(7, root);
  assert.equal(cache.hits, 1);
  assert.deepEqual(next, { ...expected, file: prefix + '.vnsmesh', textures: [prefix + '-0.png'] });
  assert.ok(mesh.equals(await fs.readFile(next.file)));
  assert.deepEqual(await fs.readFile(next.textures[0]), replacement);
  next.frames[0][0].page = -1;
  const third = await prepare(8);
  assert.deepEqual(third.frames, expected.frames);
  assert.equal(cache.hits, 2);
});

test('切换采样配置、画布尺寸和素材边界会重算，超出条目上限淘汰最久未用的结果', async context => {
  const { cache, prepare, item, spine } = await fixture(context);
  item.spine = { fit: 'contain', autoplay: false };
  const first = await prepare(0);
  assert.equal(first.frames.length, 1);
  item.spine.rotation = 30;
  const rotated = await prepare(1);
  assert.ok(!(await fs.readFile(first.file)).equals(await fs.readFile(rotated.file)));
  item.frame.width += 20;
  await prepare(2);
  spine.bounds.x += 10;
  await prepare(3);
  assert.equal(cache.hits, 0);
  spine.bounds.x -= 10;
  item.frame.width -= 20;
  delete item.spine.rotation;
  await prepare(4);
  item.spine.rotation = 60;
  await prepare(5);
  item.spine.rotation = 30;
  await prepare(6);
  assert.equal(cache.hits, 1);
  item.spine.speed = 33;
  await assert.rejects(prepare(7), /骨骼播放速度无效/);
});

test('同名等长替换骨骼和图集时分别按实际内容重算，结果与无缓存一致', async context => {
  const { project, directory, item, cache, prepare, skeleton, atlas, spine } = await fixture(context);
  item.spine = { autoplay: false };
  const source = JSON.parse(await fs.readFile(skeleton, 'utf8'));
  source.bones[0].x = 100;
  await fs.writeFile(skeleton, JSON.stringify(source));
  const first = await prepare(0);
  source.bones[0].x = 200;
  await fs.unlink(skeleton);
  await fs.writeFile(skeleton, JSON.stringify(source));
  const moved = await prepare(1);
  const packed = await fs.readFile(atlas, 'utf8');
  const width = spine.pages[0].width;
  await fs.writeFile(atlas, packed.replace('size:' + width, 'size:' + (width + 1)));
  const changed = await prepare(2);
  assert.equal(cache.hits, 0);
  const mesh = await fs.readFile(moved.file);
  assert.ok(!mesh.equals(await fs.readFile(first.file)));
  assert.ok(!mesh.equals(await fs.readFile(changed.file)));
  const direct = await prepareTitleSpine(project, directory, item, directory, 3, context.signal);
  assert.deepEqual(direct.frames, changed.frames);
  assert.ok((await fs.readFile(direct.file)).equals(await fs.readFile(changed.file)));
});

test('已有缓存仍拒绝损坏的骨骼、未登记的图集页、缺失或越界的纹理', async context => {
  const { cache, item, prepare, skeleton, atlas, texture, spine } = await fixture(context);
  item.spine = { autoplay: false };
  await prepare(0);
  const original = await fs.readFile(skeleton);
  await fs.writeFile(skeleton, '{');
  await assert.rejects(prepare(1), SyntaxError);
  await fs.writeFile(skeleton, original);
  const packed = await fs.readFile(atlas, 'utf8');
  await fs.writeFile(atlas, packed.replace(spine.pages[0].name, 'missing.png'));
  await assert.rejects(prepare(2), /骨骼图集图片不可用/);
  await fs.writeFile(atlas, packed);
  await fs.unlink(texture);
  await assert.rejects(prepare(3), { code: 'ENOENT' });
  spine.pages[0].path = '../outside.png';
  await assert.rejects(prepare(4), /资源路径不能离开项目目录/);
  assert.equal(cache.hits, 0);
});

test('首次准备中途取消或网格写入失败后，重试仍需完整采样', async context => {
  const { cache, item, directory, prepare } = await fixture(context);
  item.spine = { autoplay: false };
  const controller = new AbortController();
  const pending = prepare(0, directory, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  await fs.writeFile(path.join(directory, 'title-1.vnsmesh'), '已占用');
  await assert.rejects(prepare(1), { code: 'EEXIST' });
  await prepare(2);
  assert.equal(cache.hits, 0);
  await prepare(3);
  assert.equal(cache.hits, 1);
});

test('切项目再切回时在途采样不能回填，取消和写入失败不计命中', async context => {
  const { cache, item, project, directory, prepare } = await fixture(context);
  item.spine = { autoplay: false };
  const pending = prepare(0);
  cache.select('other', directory);
  cache.select(project.id, directory);
  await pending;
  await prepare(1);
  assert.equal(cache.hits, 0);
  await assert.rejects(prepare(2, directory, AbortSignal.abort()), { name: 'AbortError' });
  const occupied = path.join(directory, 'title-3.vnsmesh');
  await fs.writeFile(occupied, '原始文件');
  await assert.rejects(prepare(3), { code: 'EEXIST' });
  assert.equal(await fs.readFile(occupied, 'utf8'), '原始文件');
  assert.equal(cache.hits, 0);
  await prepare(4);
  assert.equal(cache.hits, 1);
  cache.select(project.id, path.join(directory, 'other'));
  await prepare(5);
  assert.equal(cache.hits, 0);
  cache.clear();
  await prepare(6);
  assert.equal(cache.hits, 0);
});
