import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { assetResponse, assetBufferResponse, checkedAssetResponse, networkAssetResponse } from '../src/desktop/asset-response';

test('Ogg 视频和音频共用容器时，分段读取仍按实际素材返回媒体类型', async () => {
  const header = Buffer.alloc(64);
  header.write('OggS');
  header[26] = 1;
  header[27] = 36;
  const request = new Request('https://local/asset', { headers: { range: 'bytes=12-25' } });
  for (const [type, signature, file, expected] of [[1, 'vorbis', 'sound.ogg', 'audio/ogg'],
    [128, 'theora', 'film.ogg', 'video/ogg'], [0, 'fishead', '片头.OGV', 'video/ogg']] as const) {
    header[28] = type;
    header.write(signature, 29);
    const response = assetBufferResponse(header, file, request);
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('content-type'), expected);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), header.subarray(12, 26));
  }
});

test('SVG project assets have an image media type so the browser can decode them',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'vns-svg-response-'));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const file=path.join(directory,'card.SVG'),svg='<svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"><rect width="32" height="24" fill="green"/></svg>';
 await fs.writeFile(file,svg);const response=await assetResponse(file,new Request('https://local/asset'));
 assert.equal(response.headers.get('content-type'),'image/svg+xml');assert.equal(await response.text(),svg);
});

test('local media responses support full, bounded, open and suffix byte reads', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-media-range-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'audio.opus');
  const bytes = Buffer.from('OggS0123456789abcdefghijk');
  await fs.writeFile(file, bytes);
  for (const [range, start, end] of [[undefined, 0, bytes.length - 1], ['bytes=4-9', 4, 9], ['bytes=10-', 10, bytes.length - 1], ['bytes=-5', bytes.length - 5, bytes.length - 1]] as const) {
    const response = await assetResponse(file, new Request('https://local/asset', { headers: range ? { Range: range } : {} }));
    assert.equal(response.status, range ? 206 : 200);
    assert.equal(response.headers.get('content-type'), 'audio/ogg');
    assert.equal(response.headers.get('accept-ranges'), 'bytes');
    assert.equal(response.headers.get('content-length'), String(end - start + 1));
    if (range) assert.equal(response.headers.get('content-range'), `bytes ${start}-${end}/${bytes.length}`);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes.subarray(start, end + 1));
  }
  const head = await assetResponse(file, new Request('https://local/asset', { method: 'HEAD' }));
  assert.equal(head.headers.get('content-length'), String(bytes.length));
  assert.equal((await head.arrayBuffer()).byteLength, 0);
});

test('invalid and unsupported media ranges return 416 without streaming a body', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-media-invalid-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'audio.wav');
  await fs.writeFile(file, 'RIFF0000WAVEdata');
  for (const range of ['bytes=99-', 'bytes=5-2', 'bytes=-0', 'bytes=-', 'bytes=0-1,3-4', 'items=0-1']) {
    const response = await assetResponse(file, new Request('https://local/asset', { headers: { Range: range } }));
    assert.equal(response.status, 416, range);
    assert.equal(response.headers.get('content-type'), 'audio/wav');
    assert.equal(response.headers.get('content-range'), 'bytes */16');
    assert.equal((await response.arrayBuffer()).byteLength, 0);
  }
});

test('all media sources use the same inert document policy and range headers', async context => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-media-policy-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'drawing.svg');
  const bytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>document.title="unsafe"</script></svg>');
  await fs.writeFile(file, bytes);
  const sources = [
    (request: Request) => assetResponse(file, request),
    async (request: Request) => checkedAssetResponse({ file, size: bytes.length, header: bytes.subarray(0, 64), handle: await fs.open(file), verify: async () => undefined }, request),
    async (request: Request) => networkAssetResponse({ real: file, size: bytes.length, stamp: 'fixture', close: async () => undefined,
      read: async (offset, length) => bytes.subarray(offset, offset + length) }, request, request.signal, (read, signal) => read(signal)),
    async (request: Request) => assetBufferResponse(bytes, file, request),
  ];
  for (const [method, range] of [['GET', undefined], ['HEAD', undefined], ['GET', 'bytes=3-9'], ['HEAD', 'bytes=-5'], ['GET', 'bytes=999-']] as const) {
    let expected: { status: number; headers: [string, string][]; body: Buffer } | undefined;
    for (const source of sources) {
      const response = await source(new Request('https://local/asset', { method, headers: range ? { Range: range } : {} }));
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
      assert.match(response.headers.get('content-security-policy')!, /script-src 'none'/);
      assert.match(response.headers.get('content-security-policy')!, /; sandbox$/);
      assert.equal(response.headers.get('content-type'), 'image/svg+xml');
      const result = { status: response.status, headers: [...response.headers.entries()], body: Buffer.from(await response.arrayBuffer()) };
      if (expected) assert.deepEqual(result, expected);
      else expected = result;
    }
  }
});

test('local media playback observes both the request and its enclosing cancellation scope', async context => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-media-cancel-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'large.bin');
  await fs.writeFile(file, Buffer.alloc(1024 * 1024));
  for (const cancelRequest of [false, true]) {
    const request = new AbortController(), scope = new AbortController();
    const response = await assetResponse(file, new Request('https://local/asset', { signal: request.signal }), scope.signal);
    const reading = assert.rejects(response.arrayBuffer(), { name: 'AbortError' });
    (cancelRequest ? request : scope).abort();
    await reading;
  }
});

test('network media closes a pending chunk when the enclosing scope is cancelled', async () => {
  const scope = new AbortController();
  let readingStarted!: () => void, readingStopped!: () => void;
  const pending = new Promise<void>(resolve => { readingStarted = resolve; });
  const stopped = new Promise<void>(resolve => { readingStopped = resolve; });
  let closed = 0;
  const response = await networkAssetResponse({ real: 'fixture.ogg', size: 1024, stamp: 'fixture', close: async () => { closed++; },
    read: async (_offset, length, signal) => {
      if (length <= 64) return Buffer.alloc(length);
      readingStarted();
      return new Promise<Buffer>((_resolve, reject) => signal!.addEventListener('abort', () => { readingStopped(); reject(signal!.reason); }, { once: true }));
    },
  }, new Request('https://local/asset'), scope.signal, (read, signal) => read(signal));
  const reading = assert.rejects(response.arrayBuffer(), /fixture cancelled/);
  await pending;
  scope.abort(new Error('fixture cancelled'));
  await reading;
  await stopped;
  assert.equal(closed, 1);
});
