import { constants, createReadStream, promises as fs } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { godotVersion } from './godot-player';
import { checkedPackSize, readAt, releaseVersion } from './godot-release-pack';
import { windowsIconSizes, type ReleaseIcon } from './godot-release-icon';

const sectionSize = 40;
const symbolSize = 18;
const align = (length: number, alignment: number) => Math.ceil(length / alignment) * alignment;
const sectionName = (header: Buffer, offset: number) => header.toString('ascii', offset, offset + 8).split('\0', 1)[0];

function requireTemplate(condition: boolean): asserts condition {
  if (!condition) throw new Error('Windows 发行模板损坏或格式不匹配，请使用 Godot ' + godotVersion + ' 的 x64 正式发行模板。');
}

async function writeAt(file: FileHandle, offset: number, data: Buffer) {
  let position = 0;
  while (position < data.length) {
    const { bytesWritten } = await file.write(data, position, data.length - position, offset + position);
    if (!bytesWritten) throw new Error('游戏程序写入不完整，请检查导出目录的磁盘空间。');
    position += bytesWritten;
  }
}

async function programHeader(file: FileHandle) {
  const { size } = await file.stat();
  requireTemplate(size >= 4096);
  const header = await readAt(file, 0, 4096);
  const pe = header.readUInt32LE(0x3c);
  requireTemplate(header.toString('ascii', 0, 2) === 'MZ' && pe >= 64 && pe + 264 <= header.length
    && header.readUInt32LE(pe) === 0x4550 && header.readUInt16LE(pe + 4) === 0x8664);
  const optional = pe + 24;
  const sections = optional + header.readUInt16LE(pe + 20);
  const end = sections + sectionSize * header.readUInt16LE(pe + 6);
  requireTemplate(header.readUInt16LE(optional) === 0x20b && sections === optional + 240 && end <= header.length);
  const sectionAlignment = header.readUInt32LE(optional + 32);
  const fileAlignment = header.readUInt32LE(optional + 36);
  requireTemplate(sectionAlignment === 4096 && fileAlignment === 512);
  let pack = 0;
  for (let at = sections; at < end; at += sectionSize) {
    const offset = header.readUInt32LE(at + 20), length = header.readUInt32LE(at + 16);
    requireTemplate(!length || (offset >= end && offset + length <= size));
    if (sectionName(header, at) === 'pck') pack = at;
  }
  requireTemplate(pack > sections && header.readUInt32LE(pack + 8) === 8 && header.readUInt32LE(pack + 16) <= fileAlignment);
  return { header: header.subarray(0, end), pe, optional, sections, pack, end, sectionAlignment, fileAlignment, size };
}

type Program = Awaited<ReturnType<typeof programHeader>>;

function resourceDirectory(data: Buffer, address: number) {
  function entries(offset: number, branch: boolean) {
    requireTemplate(offset + 16 <= data.length);
    const count = data.readUInt16LE(offset + 12) + data.readUInt16LE(offset + 14);
    requireTemplate(count > 0 && count <= 64 && offset + 16 + count * 8 <= data.length);
    return Array.from({ length: count }, (_, index) => {
      const entry = offset + 16 + index * 8;
      const value = data.readUInt32LE(entry + 4);
      requireTemplate((value >= 0x80000000) === branch);
      return { id: data.readUInt32LE(entry), offset: value & 0x7fffffff };
    });
  }
  const records = [];
  for (const type of entries(0, true)) {
    for (const name of entries(type.offset, true)) {
      for (const { offset } of entries(name.offset, false)) {
        requireTemplate(offset + 16 <= data.length);
        const start = data.readUInt32LE(offset) - address;
        const length = data.readUInt32LE(offset + 4);
        requireTemplate(start >= 0 && start + length <= data.length);
        records.push({ type: type.id, id: name.id, offset, start, bytes: data.subarray(start, start + length) });
      }
    }
  }
  const first = Math.min(...records.map(record => record.start));
  requireTemplate(records.every(record => record.offset + 16 <= first));
  const version = records.find(record => record.type === 16)?.bytes;
  requireTemplate(!!version && version.length >= 92 && version.readUInt16LE(2) === 52
    && version.toString('utf16le', 6, 38) === 'VS_VERSION_INFO\0' && version.readUInt32LE(40) === 0xfeef04bd);
  const engine = releaseVersion(version.readUInt16LE(50), version.readUInt16LE(48), version.readUInt16LE(54));
  return { directory: data.subarray(0, first), records, engine };
}

function iconDirectory(records: ReturnType<typeof resourceDirectory>['records']) {
  const icons = records.filter(record => record.type === 3);
  const groups = records.filter(record => record.type === 14);
  requireTemplate(groups.length === 1 && icons.length === windowsIconSizes.length
    && icons.every((record, index) => record.id === index + 1));
  return { icons, group: groups[0] };
}

async function relocationSection(file: FileHandle, program: Program) {
  const { header, pe, end, size, sectionAlignment, fileAlignment } = program;
  const last = end - sectionSize;
  const symbols = header.readUInt32LE(pe + 12), count = header.readUInt32LE(pe + 16);
  if (sectionName(header, last) === '.reloc') {
    requireTemplate(!symbols && !count && header.readUInt32LE(last + 20) + header.readUInt32LE(last + 16) === size);
    return last;
  }
  const reloc = last - sectionSize;
  const strings = symbols + count * symbolSize;
  requireTemplate(sectionName(header, reloc) === '.reloc' && sectionName(header, last) === '/4'
    && header.readUInt32LE(last + 36) === 0x42000040 && header.readUInt32LE(last + 16) === fileAlignment
    && header.readUInt32LE(last + 20) === header.readUInt32LE(reloc + 20) + header.readUInt32LE(reloc + 16)
    && header.readUInt32LE(last + 12) === header.readUInt32LE(reloc + 12) + align(header.readUInt32LE(reloc + 16), sectionAlignment)
    && symbols === header.readUInt32LE(last + 20) + fileAlignment && count > 0 && strings + 19 <= size);
  const table = await readAt(file, strings, 19);
  const length = table.readUInt32LE();
  requireTemplate(length >= 19 && align(strings + length, fileAlignment) === size && table.toString('ascii', 4) === '.gnu_debuglink\0');
  return reloc;
}

async function readResources(file: FileHandle, program: Program) {
  const { header, optional, size } = program;
  const reloc = await relocationSection(file, program), resource = reloc - sectionSize;
  const directory = optional + 112;
  requireTemplate(resource > program.pack && sectionName(header, resource) === '.rsrc' && sectionName(header, reloc) === '.reloc');
  const address = header.readUInt32LE(resource + 12), start = header.readUInt32LE(resource + 20);
  const length = header.readUInt32LE(resource + 16);
  const relocStart = header.readUInt32LE(reloc + 20), relocAddress = header.readUInt32LE(reloc + 12);
  requireTemplate(length <= 4 * 1024 * 1024 && start + length === relocStart && size - relocStart <= 16 * 1024 * 1024
    && header.readUInt32LE(directory + 16) === address
    && header.readUInt32LE(directory + 40) === relocAddress && relocAddress === address + align(length, program.sectionAlignment));
  const table = resourceDirectory(await readAt(file, start, length), address);
  return { ...table, directoryOffset: directory, resource, reloc, address, start, length, relocStart, relocAddress };
}

export async function checkWindowsTemplate(template: string, customIcon: boolean) {
  const file = await fs.open(template, 'r');
  try {
    const program = await programHeader(file);
    const resources = await readResources(file, program);
    if (customIcon) iconDirectory(resources.records);
    return resources.engine;
  } finally { await file.close(); }
}

async function replaceIcons(file: FileHandle, program: Program, icon: ReleaseIcon) {
  const { header, optional, sectionAlignment, fileAlignment } = program;
  const resources = await readResources(file, program);
  const { directory, directoryOffset, records, address, start, length, resource, reloc, relocStart, relocAddress } = resources;
  const { icons, group } = iconDirectory(records);
  const relocations = await readAt(file, relocStart, program.size - relocStart);
  group.bytes = Buffer.alloc(6 + icons.length * 14);
  group.bytes.writeUInt16LE(1, 2);
  group.bytes.writeUInt16LE(icons.length, 4);
  for (const [index, entry] of icons.entries()) {
    entry.bytes = icon.images[index];
    const offset = 6 + index * 14;
    group.bytes[offset] = group.bytes[offset + 1] = windowsIconSizes[index] % 256;
    group.bytes.writeUInt16LE(1, offset + 4);
    group.bytes.writeUInt16LE(32, offset + 6);
    group.bytes.writeUInt32LE(entry.bytes.length, offset + 8);
    group.bytes.writeUInt16LE(entry.id, offset + 12);
  }
  let position = directory.length;
  const blocks = [directory];
  for (const entry of records) {
    directory.writeUInt32LE(address + position, entry.offset);
    directory.writeUInt32LE(entry.bytes.length, entry.offset + 4);
    blocks.push(entry.bytes, Buffer.alloc(align(entry.bytes.length, 8) - entry.bytes.length));
    position += align(entry.bytes.length, 8);
  }
  const rawSize = align(position, fileAlignment);
  const newRelocAddress = address + align(position, sectionAlignment);
  header.writeUInt32LE(header.readUInt32LE(optional + 8) + rawSize - length, optional + 8);
  header.writeUInt32LE(header.readUInt32LE(optional + 56) + newRelocAddress - relocAddress, optional + 56);
  header.writeUInt32LE(position, directoryOffset + 20);
  header.writeUInt32LE(newRelocAddress, directoryOffset + 40);
  header.writeUInt32LE(position, resource + 8);
  header.writeUInt32LE(rawSize, resource + 16);
  for (let section = reloc; section < program.end; section += sectionSize) {
    header.writeUInt32LE(header.readUInt32LE(section + 12) + newRelocAddress - relocAddress, section + 12);
    header.writeUInt32LE(header.readUInt32LE(section + 20) + rawSize - length, section + 20);
  }
  const symbols = header.readUInt32LE(program.pe + 12);
  if (symbols) header.writeUInt32LE(symbols + rawSize - length, program.pe + 12);
  await writeAt(file, start, Buffer.concat(blocks, rawSize));
  await writeAt(file, start + rawSize, relocations);
  program.size = start + rawSize + relocations.length;
  await file.truncate(program.size);
}

export function embeddedPackLayout(programSize: number, packSize: number) {
  const start = align(programSize, 8);
  const end = align(start + packSize + 12, 8);
  if (end >= 2 ** 32) throw new Error('单文件 EXE 的总大小必须小于 4 GiB，请改用「EXE + PCK」导出。');
  const footer = Buffer.alloc(end - start - packSize);
  footer.writeBigUInt64LE(BigInt(end - start - 12), footer.length - 12);
  footer.write('GDPC', footer.length - 4, 'ascii');
  return { start, end, footer };
}

async function movePackSymbols(file: FileHandle, program: Program) {
  const { header, pe, sections, end, pack } = program;
  const start = header.readUInt32LE(pe + 12), count = header.readUInt32LE(pe + 16);
  if (!start && !count) return;
  const bytes = count * symbolSize;
  requireTemplate(start > end && bytes > 0 && bytes <= 16 * 1024 * 1024 && start + bytes <= program.size);
  const symbols = await readAt(file, start, bytes);
  const previous = (pack - sections) / sectionSize + 1, last = (end - sections) / sectionSize;
  for (let offset = 0; offset < bytes; offset += symbolSize) {
    const section = symbols.readInt16LE(offset + 12);
    requireTemplate(section >= -2 && section <= last && symbols[offset + 17] === 0);
    if (section >= previous) symbols.writeInt16LE(section === previous ? last : section - 1, offset + 12);
  }
  await writeAt(file, start, symbols);
}

async function embedPack(file: FileHandle, program: Program, packPath: string, packSize: number) {
  const { header, optional, pack, sectionAlignment } = program;
  const { start, end, footer } = embeddedPackLayout(program.size, packSize);
  await movePackSymbols(file, program);
  const previousSize = pack - sectionSize + 8;
  header.writeUInt32LE(header.readUInt32LE(previousSize) + sectionAlignment, previousSize);
  header.copyWithin(pack, pack + sectionSize, program.end);
  const last = program.end - sectionSize;
  const imageSize = header.readUInt32LE(optional + 56);
  header.fill(0, last);
  header.write('pck', last, 'ascii');
  header.writeUInt32LE(8, last + 8);
  header.writeUInt32LE(imageSize, last + 12);
  header.writeUInt32LE(end - start, last + 16);
  header.writeUInt32LE(start, last + 20);
  header.writeUInt32LE(0x40000000, last + 36);
  header.writeUInt32LE(imageSize + sectionAlignment, optional + 56);
  let position = start;
  for await (const chunk of createReadStream(packPath, { highWaterMark: 1024 * 1024 })) {
    await writeAt(file, position, chunk);
    position += chunk.length;
  }
  if (position !== start + packSize) throw new Error('嵌入时资源包大小发生变化，请重新导出。');
  await writeAt(file, position, footer);
  if ((await file.stat()).size !== end) throw new Error('单文件 EXE 写入不完整，请检查磁盘空间。');
}

export async function writeWindowsRelease(options: {
  template: string; version: string; executable: string; pack: string; count: number; embedded: boolean; icon?: ReleaseIcon;
}) {
  const { template, executable, pack, count, embedded, icon } = options;
  const packSize = await checkedPackSize(pack, count, options.version);
  await fs.copyFile(template, executable, constants.COPYFILE_EXCL);
  if (!icon && !embedded) return;
  const file = await fs.open(executable, 'r+');
  try {
    const program = await programHeader(file);
    if (icon) await replaceIcons(file, program, icon);
    else if (embedded) await relocationSection(file, program);
    if (embedded) await embedPack(file, program, pack, packSize);
    program.header.writeUInt32LE(0, program.optional + 64);
    await writeAt(file, 0, program.header);
  } finally { await file.close(); }
  if (embedded) await fs.unlink(pack);
}
