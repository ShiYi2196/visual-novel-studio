import path from 'node:path';
import { checkImageCopySize } from '../core/asset-image-crop';
import { writeMediaCopy } from './media-copy-write';

export function imageCopyName(value: string) {
  const base = path.win32.basename(value).replace(/\.[^.]+$/, '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().slice(0, 90);
  return `${base || '图片'}-副本.png`;
}

export function imageCopyBytes(raw: unknown) {
  if (!(raw instanceof Uint8Array) || raw.length < 45 || raw.length > 128 * 1024 * 1024) throw new Error('PNG 副本为空或超过 128 MiB。');
  const bytes = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  if (!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR') {
    throw new Error('图片副本不是有效的 PNG。');
  }
  if (bytes.toString('ascii', bytes.length - 8, bytes.length - 4) !== 'IEND' || !bytes.readUInt32BE(16) || !bytes.readUInt32BE(20)) throw new Error('PNG 图片不完整。');
  checkImageCopySize({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) });
  return bytes;
}

export async function writeImageCopy(file: string, bytes: Buffer) {
  await writeMediaCopy(file, bytes, '.png', { invalid: '请指定新的 .png 图片文件名。', exists: '同名文件已存在，请为副本另选名称。' });
}
