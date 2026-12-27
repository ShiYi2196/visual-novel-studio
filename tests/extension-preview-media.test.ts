import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { storageHash, storageTreeHashes } from '../scripts/lib/extension-storage-fixture';
import { extensionMediaPath } from '../src/core/extension-package';
import type { ExtensionManifest } from '../src/core/extensions';
import { assetBufferResponse, checkedAssetResponse } from '../src/desktop/asset-response';
import { ExtensionLibrary } from '../src/desktop/extension-library';
import { createStorageFixture } from './helpers/extension-storage';

async function setup(testContext: TestContext) {
  const parent = path.resolve(process.env.VNS_TEST_TEMP_ROOT ?? 'artifacts/package-workflow-2026-11-27', 'extension-preview-media-unit');
  await fs.mkdir(parent, { recursive: true });
  const directory = await fs.mkdtemp(path.join(parent, 'run-'));
  testContext.after(async () => {
    assert.equal(await fs.realpath(directory), path.join(await fs.realpath(parent), path.basename(directory)));
    await fs.rm(directory, { recursive: true, force: true });
  });
  const fixture = await createStorageFixture(directory);
  const { manifest } = fixture.source, file = manifest.files[0];
  return { ...fixture, directory, manifest, file, bytes: await fs.readFile(path.join(fixture.folder, file.path)) };
}

async function previewFiles(folder: string, manifest: ExtensionManifest, files: Record<string, Buffer>) {
  const entries = [];
  for (const [relative, bytes] of Object.entries(files)) {
    const target = path.join(folder, relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, bytes);
    entries.push({ path: relative, sha256: storageHash(bytes) });
  }
  const next = { ...manifest, files: [...manifest.files, ...entries] };
  await fs.writeFile(path.join(folder, 'extension.vns.json'), JSON.stringify(next));
  return next;
}

function previewRequest(method = 'GET', range?: string, signal?: AbortSignal) {
  return new Request('https://local/media', { method, signal, headers: range ? { Range: range } : {} });
}

test('预览按确切包版本读取清单素材，源路径与哈希路径结果一致，不导入或改写包', async testContext => {
  const { folder, directory, manifest, file, bytes } = await setup(testContext);
  const bundledLibrary = new ExtensionLibrary(path.join(directory, 'unused-cache'), path.dirname(folder));
  const original = await storageTreeHashes(folder);
  const stored = extensionMediaPath(file.sha256, file.path);
  assert.deepEqual(await bundledLibrary.readMedia(manifest.id, manifest.version, file.path), bytes);
  assert.deepEqual(await bundledLibrary.readMedia(manifest.id, manifest.version, stored), bytes);
  assert.deepEqual(await storageTreeHashes(folder), original);
  await assert.rejects(fs.stat(bundledLibrary.root), { code: 'ENOENT' });
  for (const [id, version, relative] of [
    [manifest.id, '9.0.0', file.path],
    ['qa.unknown-package', manifest.version, file.path],
    [manifest.id, manifest.version, 'project.vns.json'],
    [manifest.id, manifest.version, 'extension.vns.json'],
    [manifest.id, manifest.version, `../${file.path}`],
    [manifest.id, manifest.version, stored.replace(file.sha256, '0'.repeat(64))],
  ]) assert.equal(await bundledLibrary.readMedia(id, version, relative), undefined, `${id}@${version}/${relative}`);
});

test('读取缓存的预览素材时校验实际内容，不能仅凭清单和旧读取结果通过', async testContext => {
  const { folder, directory, manifest, file, bytes } = await setup(testContext);
  const library = new ExtensionLibrary(path.join(directory, 'cache'), path.join(directory, 'empty-bundled'));
  await library.add(path.join(folder, 'extension.vns.json'));
  const stored = extensionMediaPath(file.sha256, file.path);
  const cached = path.join(await library.getDirectory(manifest.id, manifest.version), stored);
  assert.deepEqual(await library.readMedia(manifest.id, manifest.version, file.path), bytes);
  await fs.writeFile(cached, Buffer.concat([bytes, Buffer.from('另一个版本的内容')]));
  await assert.rejects(library.readMedia(manifest.id, manifest.version, stored), /预览素材已改变或损坏/);
  await fs.unlink(cached);
  await assert.rejects(library.readMedia(manifest.id, manifest.version, file.path), { code: 'ENOENT' });
  assert.deepEqual(await fs.readFile(path.join(folder, file.path)), bytes);
});

test('内存预览响应支持完整读取、HEAD、多种单段 Range，并返回准确字节和媒体头', async () => {
  const bytes = Buffer.from('OggS0123456789abcdef');
  for (const [method, range, start, end] of [
    ['GET', undefined, 0, bytes.length - 1],
    ['GET', 'bytes=4-9', 4, 9],
    ['GET', 'bytes=9-', 9, bytes.length - 1],
    ['GET', 'bytes=-4', bytes.length - 4, bytes.length - 1],
    ['GET', 'bytes=10-99', 10, bytes.length - 1],
    ['HEAD', undefined, 0, bytes.length - 1],
    ['HEAD', 'bytes=4-9', 4, 9],
  ] as const) {
    const response = assetBufferResponse(bytes, 'assets/示例.opus', new Request('https://local/media', { method, headers: range ? { Range: range } : {} }));
    assert.equal(response.status, range ? 206 : 200);
    assert.equal(response.headers.get('content-type'), 'audio/ogg');
    assert.equal(response.headers.get('accept-ranges'), 'bytes');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('content-length'), String(end - start + 1));
    assert.equal(response.headers.get('content-range'), range ? `bytes ${start}-${end}/${bytes.length}` : null);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), method === 'HEAD' ? Buffer.alloc(0) : bytes.subarray(start, end + 1));
  }
  for (const range of ['bytes=99-', 'bytes=3-2', 'bytes=-0', 'bytes=-', 'bytes=0-1,3-4', 'items=0-1']) {
    const response = assetBufferResponse(bytes, 'audio.opus', new Request('https://local/media', { headers: { Range: range } }));
    assert.equal(response.status, 416, range);
    assert.equal(response.headers.get('content-range'), `bytes */${bytes.length}`);
    assert.equal(response.headers.get('content-length'), '0');
    assert.equal((await response.arrayBuffer()).byteLength, 0);
  }
});

test('大素材并发初验只读一次；后续 HEAD、分段请求无需重扫或读取整文件', async testContext => {
  const { folder, directory, manifest } = await setup(testContext);
  const relative = 'assets/音频.opus', bytes = Buffer.alloc(3 * 1024 * 1024 + 11, 0x2a);
  bytes.write('OggS');
  const tail = Buffer.from('last segment');
  tail.copy(bytes, bytes.length - tail.length);
  await previewFiles(folder, manifest, { [relative]: bytes });
  const library = new ExtensionLibrary(path.join(directory, 'unused-cache'), path.dirname(folder));
  const target = path.join(folder, relative), manifestPath = path.join(folder, 'extension.vns.json');
  const originalOpen = fs.open.bind(fs), originalOpendir = fs.opendir.bind(fs);
  let mediaBytesRead = 0, maxMediaRead = 0, manifestOpens = 0, catalogScans = 0;
  testContext.mock.method(fs, 'open', async (...args: Parameters<typeof fs.open>) => {
    if (String(args[0]) === manifestPath) manifestOpens++;
    const handle = await originalOpen(...args);
    if (String(args[0]) === target) {
      const originalRead = handle.read.bind(handle);
      testContext.mock.method(handle, 'read', async (buffer: Buffer, offset: number, length: number, position: number) => {
        const result = await originalRead(buffer, offset, length, position);
        mediaBytesRead += result.bytesRead;
        maxMediaRead = Math.max(maxMediaRead, length);
        return result;
      });
    }
    return handle;
  });
  testContext.mock.method(fs, 'opendir', async (...args: Parameters<typeof fs.opendir>) => {
    catalogScans++;
    return originalOpendir(...args);
  });
  const open = async (requested = relative) => {
    const asset = await library.mediaFile(manifest.id, manifest.version, requested);
    assert.ok(asset);
    return asset;
  };
  const [headAsset, rangeAsset] = await Promise.all([open(), open(extensionMediaPath(storageHash(bytes), relative))]);
  assert.equal(mediaBytesRead, bytes.length);
  assert.ok(maxMediaRead <= 1024 * 1024);
  const head = await checkedAssetResponse(headAsset, previewRequest('HEAD'));
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), String(bytes.length));
  assert.equal(head.body, null);
  assert.equal(headAsset.handle.fd, -1);
  const range = await checkedAssetResponse(rangeAsset, previewRequest('GET', `bytes=-${tail.length}`));
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-type'), 'audio/ogg');
  assert.equal(range.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(range.headers.get('content-range'), `bytes ${bytes.length - tail.length}-${bytes.length - 1}/${bytes.length}`);
  assert.deepEqual(Buffer.from(await range.arrayBuffer()), tail);
  assert.equal(rangeAsset.handle.fd, -1);
  const invalidRange = await open();
  const invalid = await checkedAssetResponse(invalidRange, previewRequest('GET', 'bytes=0-2,5-7'));
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers.get('content-range'), `bytes */${bytes.length}`);
  assert.equal(invalidRange.handle.fd, -1);
  const rangedHead = await open();
  const ranged = await checkedAssetResponse(rangedHead, previewRequest('HEAD', 'bytes=4-9'));
  assert.equal(ranged.status, 206);
  assert.equal(ranged.headers.get('content-length'), '6');
  assert.equal(ranged.body, null);
  assert.equal(rangedHead.handle.fd, -1);
  const cancelled = await open();
  const unused = await checkedAssetResponse(cancelled, previewRequest());
  await unused.body!.cancel();
  assert.equal(cancelled.handle.fd, -1);
  const signal = new AbortController(), abortedAsset = await open();
  const aborted = await checkedAssetResponse(abortedAsset, previewRequest('GET', undefined, signal.signal));
  signal.abort();
  await assert.rejects(aborted.arrayBuffer(), { name: 'AbortError' });
  await abortedAsset.handle.close();
  assert.equal(abortedAsset.handle.fd, -1);
  assert.equal(mediaBytesRead, bytes.length + tail.length);
  const fullAsset = await open();
  const full = await checkedAssetResponse(fullAsset, previewRequest());
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('content-range'), null);
  assert.deepEqual(Buffer.from(await full.arrayBuffer()), bytes);
  assert.equal(fullAsset.handle.fd, -1);
  assert.equal(mediaBytesRead, 2 * bytes.length + tail.length);
  assert.equal(manifestOpens, 1);
  assert.equal(catalogScans, 1);
});

test('缓存目录与清单变化即时生效，同版本冲突时不复用旧目录', async testContext => {
  const { folder, directory, manifest, file } = await setup(testContext);
  const bundled = path.dirname(folder), library = new ExtensionLibrary(path.join(directory, 'unused-cache'), bundled);
  const read = () => library.readMedia(manifest.id, manifest.version, file.path);
  const manifestPath = path.join(folder, 'extension.vns.json');
  assert.ok(await read());
  await fs.writeFile(manifestPath, JSON.stringify({ ...manifest, files: [] }));
  assert.equal(await read(), undefined);
  await fs.writeFile(manifestPath, '{');
  assert.equal(await read(), undefined);
  await fs.writeFile(manifestPath, JSON.stringify(manifest));
  assert.ok(await read());
  const duplicate = path.join(bundled, 'outside-publisher'), duplicateManifest = path.join(duplicate, 'extension.vns.json');
  await fs.mkdir(duplicate);
  assert.ok(await read());
  await fs.writeFile(duplicateManifest, JSON.stringify({ ...manifest, name: '冲突发行包' }));
  assert.equal(await read(), undefined);
  await fs.rename(duplicate, path.join(directory, 'previous-publisher'));
  assert.ok(await read());
});

test('同大小且恢复 mtime 的损坏不会命中校验缓存，流式传输前后的修改也会被拒绝', async testContext => {
  const { folder, directory, manifest, file, bytes } = await setup(testContext);
  const library = new ExtensionLibrary(path.join(directory, 'unused-cache'), path.dirname(folder));
  const target = path.join(folder, file.path), fixedTime = new Date('2020-01-01T00:00:00.000Z');
  const open = () => library.mediaFile(manifest.id, manifest.version, file.path);
  const damaged = Buffer.from(bytes);
  damaged[damaged.length - 1] ^= 0xff;
  const overwrite = async (content: Buffer) => {
    await delay(32);
    await fs.writeFile(target, content);
    await fs.utimes(target, fixedTime, fixedTime);
  };
  await overwrite(bytes);
  const original = await open();
  assert.ok(original);
  await original.handle.close();
  const stamp = await fs.stat(target, { bigint: true });
  await overwrite(damaged);
  const changed = await fs.stat(target, { bigint: true });
  assert.equal(changed.size, stamp.size);
  assert.equal(changed.mtimeNs, stamp.mtimeNs);
  await assert.rejects(open(), /预览素材已改变或损坏/);
  await overwrite(bytes);
  const stale = await open();
  assert.ok(stale);
  await overwrite(damaged);
  await assert.rejects(checkedAssetResponse(stale, previewRequest('HEAD')), /预览素材已改变或损坏/);
  assert.equal(stale.handle.fd, -1);
  await overwrite(bytes);
  const streaming = await open();
  assert.ok(streaming);
  const response = await checkedAssetResponse(streaming, previewRequest());
  await overwrite(damaged);
  await assert.rejects(response.arrayBuffer(), /预览素材已改变或损坏/);
  await streaming.handle.close();
  assert.equal(streaming.handle.fd, -1);
});

test('正确的哈希也不能绕过预览文件格式验证，跨块 UTF-8 和 JPEG 末尾仍受检查', async testContext => {
  const { folder, directory, manifest } = await setup(testContext);
  const media = {
    'assets/坏.jpg': Buffer.from([0xff, 0xd8, 0x11, 0xff, 0x00]),
    'assets/好.jpg': Buffer.from([0xff, 0xd8, 0x11, 0xff, 0xd9]),
    'assets/坏.json': Buffer.from('null'),
    'assets/好.json': Buffer.from(`{"body":"${'a'.repeat(1024 * 1024 - 10)}中文"}`),
    'assets/坏.atlas': Buffer.concat([Buffer.alloc(1024 * 1024, 0x20), Buffer.from([0xe4, 0xb8])]),
    'assets/好.atlas': Buffer.from(`${' '.repeat(1024 * 1024 - 1)}中文`),
  };
  await previewFiles(folder, manifest, media);
  const library = new ExtensionLibrary(path.join(directory, 'unused-cache'), path.dirname(folder));
  for (const [relative, bytes] of Object.entries(media)) {
    const read = () => library.readMedia(manifest.id, manifest.version, relative);
    if (relative.includes('坏')) await assert.rejects(read(), /预览素材已改变或损坏/);
    else assert.deepEqual(await read(), bytes);
  }
});

test('清单暂时读取失败不会缓存为空，恢复时无需碰目录或清单时间戳', async testContext => {
  const { folder, directory, manifest, file } = await setup(testContext);
  const library = new ExtensionLibrary(path.join(directory, 'unused-cache'), path.dirname(folder));
  const manifestPath = path.join(folder, 'extension.vns.json'), fsOpen = fs.open.bind(fs);
  let unavailable = true;
  testContext.mock.method(fs, 'open', async (...args: Parameters<typeof fs.open>) => {
    if (unavailable && String(args[0]) === manifestPath) throw Object.assign(new Error('暂时无法读取'), { code: 'EBUSY' });
    return fsOpen(...args);
  });
  const read = () => library.readMedia(manifest.id, manifest.version, file.path);
  assert.equal(await read(), undefined);
  unavailable = false;
  assert.ok(await read());
});

test('预览缓存命中后仍拒绝替换为链接的素材目录', async testContext => {
  const { folder, directory, manifest, file } = await setup(testContext);
  const library = new ExtensionLibrary(path.join(directory, 'unused-cache'), path.dirname(folder));
  const read = () => library.readMedia(manifest.id, manifest.version, file.path);
  assert.ok(await read());
  const mediaDirectory = path.dirname(path.join(folder, file.path)), outside = path.join(directory, 'media-outside');
  assert.notEqual(mediaDirectory, folder);
  await fs.rename(mediaDirectory, outside);
  try { await fs.symlink(outside, mediaDirectory, process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP', 'ENOSYS'].includes((error as NodeJS.ErrnoException).code ?? '')) { testContext.skip('当前环境无创建目录链接权限'); return; }
    throw error;
  }
  await assert.rejects(read(), /扩展路径不能经过链接/);
});
