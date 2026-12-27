import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { crc32, inflateRaw } from 'node:zlib';
import distribution from './godot-distribution.json' with { type: 'json' };
import { godotVersion } from './godot-player';

const inflate = promisify(inflateRaw);
const templateNames = ['web_dlink_nothreads_release.zip', 'web_nothreads_release.zip'] as const;
const commonFiles = ['godot.js', 'godot.wasm', 'godot.audio.worklet.js', 'godot.audio.position.worklet.js'];
const maxBytes = 96 * 1024 * 1024;

function requireTemplate(condition: unknown): asserts condition {
  if (!condition) throw new Error('Web 发行模板损坏或不匹配，请使用 Godot ' + godotVersion + ' 的单线程正式模板 ' + templateNames[0] + '。');
}

async function unpack(bytes: Buffer, dynamic: boolean) {
  const end = bytes.length - 22;
  requireTemplate(end >= 0 && bytes.readUInt32LE(end) === 0x06054b50 && bytes.readUInt16LE(end + 20) === 0);
  const start = bytes.readUInt32LE(end + 16), entries = bytes.readUInt16LE(end + 10);
  requireTemplate(bytes.readUInt32LE(end + 4) === 0 && bytes.readUInt16LE(end + 8) === entries && entries <= 32
    && start + bytes.readUInt32LE(end + 12) === end);
  const required = new Set(commonFiles);
  if (dynamic) required.add('godot.side.wasm');
  const files = new Map<string, Buffer>();
  let offset = start, remaining = maxBytes;
  for (let index = 0; index < entries; index++) {
    requireTemplate(offset + 46 <= end && bytes.readUInt32LE(offset) === 0x02014b50);
    const flags = bytes.readUInt16LE(offset + 8), method = bytes.readUInt16LE(offset + 10);
    const checksum = bytes.readUInt32LE(offset + 16), size = bytes.readUInt32LE(offset + 20);
    const expanded = bytes.readUInt32LE(offset + 24), length = bytes.readUInt16LE(offset + 28);
    const local = bytes.readUInt32LE(offset + 42);
    const name = bytes.toString('utf8', offset + 46, offset + 46 + length);
    offset += 46 + length + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
    requireTemplate(offset <= end && name !== 'godot.worker.js' && (dynamic || name !== 'godot.side.wasm'));
    if (!required.has(name)) continue;
    requireTemplate(!files.has(name) && expanded > 0 && expanded <= remaining && !(flags & 1) && (method === 0 || method === 8)
      && local + 30 <= start && bytes.readUInt32LE(local) === 0x04034b50 && bytes.readUInt16LE(local + 6) === flags
      && bytes.readUInt16LE(local + 8) === method && bytes.readUInt16LE(local + 26) === length
      && bytes.toString('utf8', local + 30, local + 30 + length) === name);
    const position = local + 30 + length + bytes.readUInt16LE(local + 28);
    requireTemplate(position + size <= start);
    const payload = bytes.subarray(position, position + size);
    const file = method === 0 ? payload : await inflate(payload, { maxOutputLength: expanded }).catch(() => undefined);
    requireTemplate(file && file.length === expanded && crc32(file) === checksum);
    if (name.endsWith('.wasm')) requireTemplate(file.length > 8 && file.readUInt32LE(0) === 0x6d736100 && file.readUInt32LE(4) === 1);
    if (name === 'godot.js') requireTemplate(file.includes('getMissingFeatures') && file.includes('preloadFile') && (!dynamic || file.includes('.side.wasm')));
    files.set(name, file);
    remaining -= expanded;
  }
  requireTemplate(offset === end && files.size === required.size);
  return files;
}

export async function resolveWebTemplate(resources: string, executable: string, development: boolean) {
  const roots = new Set([path.dirname(executable), path.join(resources, 'godot-bin')]);
  if (development) roots.add(path.resolve(resources, '../../godot-lab/sdk'));
  for (const root of roots) {
    for (const directory of [root, path.join(root, 'editor_data', 'export_templates', godotVersion + '.stable')]) {
      for (const name of templateNames) {
        const template = path.join(directory, name);
        const info = await fs.lstat(template).catch(error => { if (error.code !== 'ENOENT') throw error; });
        if (!info) continue;
        requireTemplate(info.isFile() && info.size >= 22 && info.size <= maxBytes);
        const bytes = await fs.readFile(template);
        requireTemplate(createHash('sha256').update(bytes).digest('hex') === distribution.templates[name]);
        return unpack(bytes, name === templateNames[0]);
      }
    }
  }
  throw new Error('未找到 Godot ' + godotVersion + ' 的 Web 单线程正式发行模板。请将 ' + templateNames[0] + ' 放在 Godot 程序旁或该版本的导出模板目录中。');
}
