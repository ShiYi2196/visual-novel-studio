import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { shippedExtensionOrigins } from '../core/extension-provenance';
import type { Project } from '../core/model';
import distribution from './godot-distribution.json' with { type: 'json' };
import { godotVersion, isGodotPlayerFile } from './godot-player';
import type { ReleaseIcon } from './godot-release-icon';
import type { GodotSession } from './godot-session';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const execute = promisify(execFile);
export const maxWebPackBytes = 512 * 1024 * 1024;
export const webPackTooLarge = 'Web 资源包超过 512 MiB。浏览器需一次加载完整资源包，请压缩图片、音频或视频后再导出。';

export const webPlayer = `extends "res://player.gd"

const WebStyle = preload("res://stage_style.gd")


func _ready() -> void:
	var font := FontFile.new()
	var file := str(ProjectSettings.get_setting("application/config/web_font", ""))
	if not file.begins_with("res://media/media-") or font.load_dynamic_font(file) != OK:
		_error("无法加载网页主题字体，请重新导出游戏。")
		return
	ThemeDB.fallback_font = font
	super._ready()
	var style := stage.theme as WebStyle
	if style != null and style.system != font:
		style.system.fallbacks = [font]
`;

type MediaEntry = { path: string; kind: string; imagePixels?: number };
type TitleLayer = { assetId?: string; animationData?: { file: string; textures: string[] } };
type PreparedBook = { ui: { fontAssetId?: string }; windowSettings?: unknown; assets: Record<string, MediaEntry>; title?: { items: TitleLayer[] }; pageSpines?: TitleLayer[]; quickSave: { signature: string }; sessionId?: string; debug?: boolean; breakpoints?: unknown[] };

export function sampleCredits(project: Project): string {
  const lines = ['# 素材来源与许可', ''];
  const origins = shippedExtensionOrigins(project).sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'));
  for (const origin of origins) {
    lines.push(`## ${origin.name} ${origin.version}`, '', `来源包：${origin.id}`, `作者：${origin.author}`, `许可：${origin.license}`, '');
  }
  return lines.join('\n');
}

export async function releaseManifest(session: GodotSession, project: Project, icon?: ReleaseIcon, web?: { saves: string }) {
  const files = new Map<string, string>();
  const book: PreparedBook = JSON.parse(await fs.readFile(session.book, 'utf8'));
  const include = (file: string) => {
    const name = path.basename(file);
    if (path.resolve(file) !== path.join(session.root, name) || !/^(?:media-\d+|title-\d+(?:-\d+)?)\.[a-z0-9]+$/i.test(name)) throw new Error('发布资源超出了临时工程目录。');
    const resource = `res://media/${name}`;
    files.set(resource, file);
    return resource;
  };
  const shippedAssets = new Set(Object.keys(book.assets));
  if (icon) {
    const file = path.join(session.player, 'game-icon.png');
    await fs.writeFile(file, icon.windowImage, { flag: 'wx' });
    files.set('res://game-icon.png', file);
    shippedAssets.add(icon.assetId);
  }
  for (const entry of Object.values(book.assets)) {
    entry.path = include(entry.path);
    if (web) delete entry.imagePixels;
  }
  for (const layer of [...book.title?.items ?? [], ...book.pageSpines ?? []]) if (layer.animationData) {
    if (layer.assetId) shippedAssets.add(layer.assetId);
    const data = layer.animationData;
    data.file = include(data.file);
    data.textures = data.textures.map(include);
  }
  delete book.sessionId;
  delete book.debug;
  delete book.breakpoints;
  if (web || project.exportSettings?.platform === 'android') delete book.windowSettings;
  const quickSave = { file: 'user://progress.vnsq', signature: digest(JSON.stringify([project.id, book.quickSave.signature])) };
  const content = JSON.stringify({ ...book, release: true, quickSave });
  await fs.writeFile(session.book, content);
  files.set('res://story.json', session.book);
  const scriptCache = path.join(session.root, 'global_script_class_cache.cfg');
  await fs.writeFile(scriptCache, 'list=[]', { flag: 'wx' });
  files.set('res://.godot/global_script_class_cache.cfg', scriptCache);
  if (project.extensions) {
    const credits = path.join(session.root, 'SAMPLE-CREDITS.md');
    const assets = project.assets.filter(asset => shippedAssets.has(asset.id));
    await fs.writeFile(credits, sampleCredits({ ...project, assets }), { flag: 'wx' });
    files.set('res://SAMPLE-CREDITS.md', credits);
  }
  const config = path.join(session.player, 'project.godot');
  const settings = await fs.readFile(config, 'utf8');
  if (!/^config\/name=/m.test(settings)) throw new Error('Godot 播放器的工程设置不完整，请恢复播放器资源。');
  const directory = web ? web.saves : 'VisualNovelStudio/Games/' + digest(project.id).slice(0, 32);
  const application = ['config/name="Visual Novel Studio"', 'config/use_custom_user_dir=true',
    'config/custom_user_dir_name=' + JSON.stringify(directory)];
  if (icon && !web) application.push('config/icon="res://game-icon.png"');
  let webFont: string | undefined;
  if (web) {
    const font = book.ui.fontAssetId && book.assets[book.ui.fontAssetId];
    if (!font || font.kind !== 'font' || !files.has(font.path)) throw new Error('Web 主题字体未包含在资源清单中，请重新选择字体。');
    webFont = font.path;
    application.push('config/web_font="' + webFont + '"');
    const main = path.join(session.player, 'main.tscn');
    const scene = await fs.readFile(main, 'utf8');
    if (!scene.includes('path="res://player.gd"')) throw new Error('Godot 播放器主场景缺少启动脚本。');
    await fs.writeFile(main, scene.replace('path="res://player.gd"', 'path="res://web_player.gd"'));
    await fs.writeFile(path.join(session.player, 'web_player.gd'), webPlayer, { flag: 'wx' });
  }
  await fs.writeFile(config, settings.replace(/^config\/name=.*$/m, application.join('\n')));
  if (web) await fs.appendFile(config, ['', '[audio]', 'general/default_playback_type.web=0', ''].join('\n'));
  for (const file of await fs.readdir(session.player, { withFileTypes: true })) {
    if (file.isFile() && isGodotPlayerFile(file.name)) files.set('res://' + file.name, path.join(session.player, file.name));
  }
  const manifest = path.join(session.root, 'pack.json');
  if (web) {
    let total = 0;
    for (const file of files.values()) {
      total += (await fs.stat(file)).size;
      if (total > maxWebPackBytes) throw new Error(webPackTooLarge);
    }
  }
  await fs.writeFile(manifest, JSON.stringify(Object.fromEntries(files)), { flag: 'wx' });
  return { manifest, count: files.size, webFont };
}

export async function packageResources(session: GodotSession, tools: { executable: string; pack: string },
  resources: Awaited<ReturnType<typeof releaseManifest>>, destination: string) {
  const { manifest, count, webFont } = resources;
  const runner = path.join(session.root, 'packer.exe');
  await fs.copyFile(tools.executable, runner, constants.COPYFILE_EXCL);
  const local = session.root;
  const env = { ...process.env, APPDATA: local, LOCALAPPDATA: local, USERPROFILE: local, HOME: local, TMP: local, TEMP: local, TMPDIR: local };
  const { stdout, stderr } = await execute(runner, ['--headless', '--path', session.player, '--script', tools.pack, '--', manifest, destination, ...(webFont ? [webFont] : [])],
    { cwd: local, env, windowsHide: true, timeout: 240_000, maxBuffer: 1024 * 1024 }).catch(error => {
      throw new Error('Godot 资源打包失败。' + (error.killed ? '打包超时，请检查素材大小。' : error.stderr?.slice(-500) || '请检查打包工具、目录权限和磁盘空间。'));
    });
  if (!stdout.includes(`VNS_RELEASE_PACKED ${count}`) || /SCRIPT ERROR|^ERROR:/m.test(stderr) || (await fs.stat(destination)).size < 128) {
    throw new Error(`Godot 资源打包失败。${stderr.slice(-500)}`);
  }
  return count;
}

export async function readAt(file: FileHandle, offset: number, length: number) {
  const data = Buffer.alloc(length);
  let position = 0;
  while (position < length) {
    const { bytesRead } = await file.read(data, position, length - position, offset + position);
    if (!bytesRead) throw new Error('发布文件不完整，请检查磁盘空间和 Godot 发行工具。');
    position += bytesRead;
  }
  return data;
}

export function releaseVersion(major: number, minor: number, patch: number) {
  return [major, minor, ...(patch ? [patch] : [])].join('.');
}

async function completePackDirectory(file: FileHandle, size: number, base: number, directory: number, count: number) {
  if (directory < base || directory + 4 + count * 44 > size) return false;
  let start = directory;
  let block = await readAt(file, start, Math.min(65536, size - start));
  if (block.readUInt32LE() !== count) return false;
  let cursor = directory + 4;
  for (let index = 0; index < count; index++) {
    if (cursor + 44 > size) return false;
    if (cursor + 4 > start + block.length) {
      start = cursor;
      block = await readAt(file, start, Math.min(65536, size - start));
    }
    const nameLength = block.readUInt32LE(cursor - start);
    cursor += 4 + nameLength;
    if (!nameLength || nameLength % 4 || cursor + 36 > size) return false;
    if (cursor + 36 > start + block.length) {
      start = cursor;
      block = await readAt(file, start, Math.min(65536, size - start));
    }
    const offset = cursor - start;
    const end = base + Number(block.readBigUInt64LE(offset)) + Number(block.readBigUInt64LE(offset + 8));
    if (end > directory || block.readUInt32LE(offset + 32) !== 0) return false;
    cursor += 36;
  }
  return true;
}

export async function checkedPackSize(packPath: string, count: number, templateVersion: string = godotVersion) {
  const file = await fs.open(packPath, 'r');
  try {
    const { size } = await file.stat();
    const header = await readAt(file, 0, 40);
    const format = header.readUInt32LE(4);
    const engine = releaseVersion(header.readUInt32LE(8), header.readUInt32LE(12), header.readUInt32LE(16));
    const base = Number(header.readBigUInt64LE(24)), directory = Number(header.readBigUInt64LE(32));
    if (header.readUInt32LE(0) !== 0x43504447 || header.readUInt32LE(20) !== 2 || base < 104
      || !await completePackDirectory(file, size, base, directory, count)) {
      throw new Error('Godot 资源包格式或文件清单不完整，请检查发行工具和磁盘空间。');
    }
    if (engine !== godotVersion || engine !== templateVersion || format !== distribution.packFormat) {
      throw new Error(`资源包来自 Godot ${engine}（PCK v${format}），与发行模板 ${templateVersion} 或当前版本不匹配。请统一使用 Godot ${godotVersion} 的打包程序和模板。`);
    }
    return size;
  } finally { await file.close(); }
}
