import { promises as fs } from 'node:fs';
import { crc32, inflateRawSync } from 'node:zlib';
import { readAt } from './godot-release-pack';

export const androidArchitectures = ['arm64-v8a', 'armeabi-v7a', 'x86_64'] as const;

type ApkFile = { size: number; compressedSize: number; crc: number; offset: number; method: number };

function requireApk(valid: boolean): asserts valid {
  if (!valid) throw new Error('Android 安装包损坏或使用了不支持的 ZIP 格式，请检查 Godot 发行模板和磁盘空间。');
}

export async function androidApkFiles(apk: string) {
  const file = await fs.open(apk, 'r');
  try {
    const { size } = await file.stat();
    const tail = await readAt(file, Math.max(0, size - 65557), Math.min(size, 65557));
    let end = tail.length - 22;
    while (end >= 0 && (tail.readUInt32LE(end) !== 0x06054b50 || end + 22 + tail.readUInt16LE(end + 20) !== tail.length)) end--;
    requireApk(end >= 0 && tail.readUInt32LE(end + 4) === 0);
    const count = tail.readUInt16LE(end + 10);
    const length = tail.readUInt32LE(end + 12), start = tail.readUInt32LE(end + 16);
    requireApk(count > 0 && count === tail.readUInt16LE(end + 8) && length <= 32 * 1024 * 1024
      && start + length === size - tail.length + end);
    const directory = await readAt(file, start, length);
    const entries = new Map<string, ApkFile>();
    let offset = 0;
    for (let index = 0; index < count; index++) {
      requireApk(offset + 46 <= length && directory.readUInt32LE(offset) === 0x02014b50);
      const nameLength = directory.readUInt16LE(offset + 28);
      const next = offset + 46 + nameLength + directory.readUInt16LE(offset + 30) + directory.readUInt16LE(offset + 32);
      requireApk(next <= length && directory.readUInt16LE(offset + 34) === 0 && !(directory.readUInt16LE(offset + 8) & 1));
      const name = directory.toString('utf8', offset + 46, offset + 46 + nameLength);
      const entry = { size: directory.readUInt32LE(offset + 24), compressedSize: directory.readUInt32LE(offset + 20),
        crc: directory.readUInt32LE(offset + 16), offset: directory.readUInt32LE(offset + 42), method: directory.readUInt16LE(offset + 10) };
      requireApk(nameLength > 0 && !entries.has(name) && entry.offset + 30 + nameLength + entry.compressedSize <= start);
      entries.set(name, entry);
      offset = next;
    }
    requireApk(offset === length);
    return entries;
  } finally { await file.close(); }
}

export async function readAndroidApkFile(apk: string, entries: Map<string, ApkFile>, name: string) {
  const entry = entries.get(name);
  const maxSize = 16 * 1024 * 1024;
  requireApk(!!entry && entry.size <= maxSize && entry.compressedSize <= maxSize && (entry.method === 0 || entry.method === 8));
  const file = await fs.open(apk, 'r');
  try {
    const header = await readAt(file, entry.offset, 30);
    requireApk(header.readUInt32LE() === 0x04034b50 && !(header.readUInt16LE(6) & 1) && header.readUInt16LE(8) === entry.method);
    const length = header.readUInt16LE(26);
    requireApk((await readAt(file, entry.offset + 30, length)).toString('utf8') === name);
    const data = await readAt(file, entry.offset + 30 + length + header.readUInt16LE(28), entry.compressedSize);
    const bytes = entry.method === 0 ? data : inflateRawSync(data, { maxOutputLength: maxSize });
    requireApk(bytes.length === entry.size && crc32(bytes) === entry.crc);
    return bytes;
  } finally { await file.close(); }
}

export async function checkAndroidTemplate(template: string) {
  const entries = await androidApkFiles(template);
  const required = ['AndroidManifest.xml', 'resources.arsc', 'classes.dex', 'res/mipmap-xxxhdpi-v4/icon.webp', 'res/mipmap-xxxhdpi-v4/icon_foreground.webp',
    ...androidArchitectures.map(abi => 'lib/' + abi + '/libgodot_android.so')];
  if (required.some(name => !entries.get(name)?.size) || entries.has('assets/project.binary')) {
    throw new Error('Android 发行模板缺少必要的程序、架构或图标，或已包含其他游戏。请恢复原版 android_release.apk。');
  }
  return entries;
}
