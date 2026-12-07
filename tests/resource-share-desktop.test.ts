import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createProject } from '../src/core/model';
import { exportResourceShare, importResourceShare, readResourceShare } from '../src/desktop/resource-share';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Wap0AAAAASUVORK5CYII=', 'base64');

test('资源包导出及导入只操作分享包与素材，校验损坏数据和取消发布', async () => {
  const base = path.resolve(process.env.VNS_TEST_TEMP_ROOT ?? 'artifacts/resource-sharing-2026-12-03', 'resource-share-unit');
  await fs.mkdir(base, { recursive: true });
  const directory = await fs.mkdtemp(path.join(base, 'run-'));
  try {
    const source = createProject('分享来源'), target = createProject('接收作品');
    const sourceRoot = path.join(directory, 'source'), targetRoot = path.join(directory, 'target');
    const external = path.join(directory, 'outside.png');
    await fs.mkdir(sourceRoot);
    await fs.mkdir(targetRoot);
    await fs.writeFile(external, png);
    source.assets.push({ id: 'portrait', path: 'assets/original.png', name: '立绘', kind: 'image', sourcePath: '原位置/立绘.png', externalPath: external });
    const originalSource = structuredClone(source), originalTarget = structuredClone(target);
    const file = path.join(directory, 'share.vnsresource');
    const exported = await exportResourceShare(file, source, sourceRoot, ['asset:portrait']);
    const preview = await readResourceShare(file);
    assert.equal(preview.digest, exported.digest);
    assert.equal(Object.hasOwn(preview.data.body.assets![0], 'externalPath'), false);
    assert.equal(Object.hasOwn(preview.data.body.assets![0], 'sourcePath'), false);
    assert.equal(preview.data.body.assets?.[0].path, 'assets/share/portrait/0.png');
    const bytes = await fs.readFile(file);
    assert.equal(bytes.includes(Buffer.from(external)), false);
    assert.deepEqual(await fs.readdir(sourceRoot), []);

    await assert.rejects(importResourceShare(file, target, targetRoot, { expectedDigest: '0'.repeat(64) }), /预览后已改变/);
    const damaged = path.join(directory, 'damaged.vnsresource'), altered = Buffer.from(bytes);
    altered['VNSRESOURCE\x01'.length + 27] ^= 1;
    await fs.writeFile(damaged, altered);
    await assert.rejects(readResourceShare(damaged), /摘要不匹配/);
    await assert.rejects(importResourceShare(damaged, target, targetRoot, { expectedDigest: preview.digest }), /摘要不匹配/);
    assert.deepEqual(await fs.readdir(path.join(targetRoot, 'assets')), []);
    await assert.rejects(importResourceShare(file, target, targetRoot, { expectedDigest: preview.digest }, () => { throw new Error('取消发布'); }), /取消发布/);
    assert.deepEqual(await fs.readdir(path.join(targetRoot, 'assets')), []);

    const result = await importResourceShare(file, target, targetRoot, { expectedDigest: preview.digest });
    const copied = result.project.assets[0];
    assert.notEqual(copied.id, 'portrait');
    assert.deepEqual(await fs.readFile(path.join(targetRoot, copied.path)), png);
    assert.deepEqual(await fs.readdir(targetRoot), ['assets']);
    assert.deepEqual(source, originalSource);
    assert.deepEqual(target, originalTarget);
  } finally {
    assert.equal(path.dirname(directory), base);
    assert.match(path.basename(directory), /^run-[a-zA-Z0-9]+$/);
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('深层作品目录导入素材不受 Windows 临时目录长度限制，取消仅移除本次暂存', async () => {
  const base = path.resolve(process.env.VNS_TEST_TEMP_ROOT ?? 'artifacts/resource-sharing-2026-12-03', 'resource-share-long-unit');
  await fs.mkdir(base, { recursive: true });
  const directory = await fs.mkdtemp(path.join(base, 'run-'));
  try {
    const source = createProject('深层分享来源'), target = createProject('深层收件作品');
    const sourceRoot = path.join(directory, 'source');
    const targetRoot = path.join(directory, ...Array.from({ length: 5 }, (_, index) => `level-${index}-` + 'x'.repeat(32)));
    assert.ok(targetRoot.length > 260);
    await fs.mkdir(sourceRoot);
    await fs.mkdir(path.join(targetRoot, 'assets'), { recursive: true });
    const unrelated = path.join(targetRoot, 'assets', 'existing.txt');
    await fs.writeFile(unrelated, '原有文件');
    await fs.writeFile(path.join(sourceRoot, 'image.png'), png);
    source.assets.push({ id: 'picture', name: '深层图片', kind: 'image', path: 'image.png' });
    const file = path.join(directory, 'deep.vnsresource');
    const archive = await exportResourceShare(file, source, sourceRoot, ['asset:picture']);
    await assert.rejects(importResourceShare(file, target, targetRoot, { expectedDigest: archive.digest }, () => { throw new Error('取消深层导入'); }), /取消深层导入/);
    assert.deepEqual(await fs.readdir(path.join(targetRoot, 'assets')), ['existing.txt']);
    const result = await importResourceShare(file, target, targetRoot, { expectedDigest: archive.digest });
    assert.deepEqual(await fs.readFile(path.join(targetRoot, result.project.assets[0].path)), png);
    assert.equal(await fs.readFile(unrelated, 'utf8'), '原有文件');
    assert.ok(!(await fs.readdir(path.join(targetRoot, 'assets'))).some(name => name.startsWith('.vns-share-import-')));
    assert.deepEqual(target.assets, []);
  } finally {
    assert.equal(path.dirname(directory), base);
    assert.match(path.basename(directory), /^run-[a-zA-Z0-9]+$/);
    await fs.rm(directory, { recursive: true, force: true });
  }
});
