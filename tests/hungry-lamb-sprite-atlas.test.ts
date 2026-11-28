import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PNG } from 'pngjs';
import { createProject, type Asset } from '../src/core/model';
import { hungryLambAssetLoader } from '../scripts/lib/hungry-lamb-source';

const commonGuid = '0123456789abcdef0123456789abcdef', chineseGuid = '1123456789abcdef0123456789abcdef';
const unknownGuid = 'fedcba9876543210fedcba9876543210';
const common = 'Assets/Texture2D/UI_Common.png', chinese = 'Assets/Texture2D/UI_CN.png';
const spritePath = (name: string) => `Assets/Sprite/${name}.asset`;
const declaration = (guid: string, left = 1, packing = 0) => [
  '  m_Rect:', '    serializedVersion: 2', `    x: ${left}`, '    y: 0', '    width: 1', '    height: 1', '  m_RD:',
  `    texture: {fileID: 2800000, guid: ${guid}, type: 3}`, `    settingsRaw: ${packing}`, '  m_AtlasRD:',
  `    texture: {fileID: 2800000, guid: ${commonGuid}, type: 3}`, '    settingsRaw: 0',
].join('\r\n');

function sheet(red: number) {
  const bitmap = new PNG({ width: 2, height: 2 });
  for (let row = 0; row < bitmap.height; row++) for (let column = 0; column < bitmap.width; column++) {
    bitmap.data.set([red, row + 40, column + 80, 137], (row * bitmap.width + column) * 4);
  }
  return PNG.sync.write(bitmap);
}

async function fixture(context: { after(callback: () => Promise<void>): void }) {
  const parent = await realpath(os.tmpdir()), root = await mkdtemp(path.join(parent, 'vns-lamb-sprite-atlas-'));
  context.after(async () => {
    assert.equal(path.dirname(await realpath(root)), parent); assert.ok(path.basename(root).startsWith('vns-lamb-sprite-atlas-'));
    await rm(root, { recursive: true });
  });
  const source = path.join(root, 'source'), projectDir = path.join(root, 'project'), work = path.join(root, 'work');
  await Promise.all([work, path.join(source, 'Assets/Texture2D'), path.join(source, 'Assets/Sprite')].map(directory => mkdir(directory, { recursive: true })));
  const put = (relative: string, data: string | Buffer) => writeFile(path.join(source, relative), data);
  const metadata = (relative: string, guid: string) => put(relative + '.meta', `fileFormatVersion: 2\r\nguid: ${guid}\r\nTextureImporter:\r\n`);
  const pixel = async (asset: Asset) => [...PNG.sync.read(await readFile(path.join(projectDir, asset.path))).data];
  const project = createProject(), loader = () => hungryLambAssetLoader(project, source, projectDir, work);
  return { put, metadata, pixel, loader, project, work };
}

test('双图集按精灵 m_RD 的真实 GUID 裁取：只解码命中图片，后续不同精灵共享缓存，登记实际出处', async context => {
  const { put, metadata, pixel, loader } = await fixture(context);
  const first = spritePath('对白'), second = spritePath('确认'), third = spritePath('取消');
  await Promise.all([metadata(common, commonGuid), metadata(chinese, chineseGuid), put(common, sheet(30)), put(chinese, '未使用图集不得提前解码'),
    put(first, declaration(commonGuid)), put(second, declaration(chineseGuid)), put(third, declaration(chineseGuid, 0))]);
  const { load, sources } = loader();
  const dialogue = await load('sprite', first, 'ui');
  assert.deepEqual(await pixel(dialogue), [30, 41, 81, 137]);
  assert.deepEqual([...sources].sort(), [common, common + '.meta', first].map(relative => 'ExportedProject/' + relative).sort());
  await put(chinese, sheet(180));
  const confirm = await load('sprite', second, 'ui');
  assert.deepEqual(await pixel(confirm), [180, 41, 81, 137]);
  await put(chinese, '缓存生效后不应重读图集');
  const cancel = await load('sprite', third, 'ui');
  assert.deepEqual(await pixel(cancel), [180, 41, 80, 137]);
  assert.deepEqual([...sources].sort(), [common, common + '.meta', chinese, chinese + '.meta', first, second, third].map(relative => 'ExportedProject/' + relative).sort());
});

test('不存在、未获允许或重复的 GUID 不回退到通用图集；旋转、越界和仅 m_AtlasRD 有效的精灵不落盘', async context => {
  const { put, metadata, loader, project, work } = await fixture(context);
  const unlisted = 'Assets/Texture2D/other.png', missing = spritePath('未能匹配'), invalid = spritePath('旋转'), outside = spritePath('出界'), fallback = spritePath('仅备用数据');
  await Promise.all([metadata(common, commonGuid), put(common, sheet(15)), metadata(unlisted, unknownGuid), put(unlisted, sheet(60)), put(missing, declaration(unknownGuid)),
    put(invalid, declaration(commonGuid, 0, 1)), put(outside, declaration(commonGuid, 2)), put(fallback, declaration(unknownGuid).replace(`guid: ${unknownGuid}`, 'guid: bad'))]);
  const { load, sources } = loader();
  await assert.rejects(load('sprite', missing, 'ui'), /未匹配到允许/);
  await assert.rejects(load('sprite', invalid, 'ui'), /方向/);
  await assert.rejects(load('sprite', outside, 'ui'), /边界/);
  await assert.rejects(load('sprite', fallback, 'ui'), /图集/);
  await metadata(chinese, commonGuid);
  await assert.rejects(loader().load('sprite', missing, 'ui'), /GUID 重复/);
  assert.equal(sources.size, 0); assert.deepEqual(project.assets, []); assert.deepEqual(await readdir(work), []);
});
