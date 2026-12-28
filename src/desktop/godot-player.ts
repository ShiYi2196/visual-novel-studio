import { createHash } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import distribution from './godot-distribution.json' with { type: 'json' };

export const godotVersion = distribution.version;
const executable = `Godot_v${godotVersion}-stable_win64.exe`;
const verified = new Map<string, string>();

export async function requireGodotBinary(file: string, kind: 'player' | keyof typeof distribution.templates) {
  const expected = kind === 'player' ? distribution.playerSha256 : distribution.templates[kind];
  const info = await fs.stat(file, { bigint: true });
  const identity = [file, info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':');
  if (verified.get(expected) === identity) return;
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file, { highWaterMark: 1024 * 1024 })) hash.update(chunk);
  if (hash.digest('hex') !== expected) {
    const name = kind === 'player' ? '标准版程序' : '发行模板 ' + kind;
    throw new Error(`Godot ${godotVersion} ${name}损坏或版本不匹配，请恢复同版本的官方文件。`);
  }
  verified.set(expected, identity);
}

export function isGodotPlayerFile(name: string) {
  return /^(project\.godot|main\.tscn|[a-z_][a-z0-9_]*\.gd)$/.test(name);
}

export async function godotExecutable(resources: string, development: boolean) {
  const configured = development && process.env.VNS_GODOT_EXE;
  const candidates = configured ? [configured] : [path.join(resources, 'godot-bin', executable),
    ...(development ? [path.resolve(resources, '../../godot-lab/sdk', executable)] : [])];
  for (const file of candidates) {
    if (!path.isAbsolute(file) || !await fs.stat(file).then(stat => stat.isFile(), () => false)) continue;
    await requireGodotBinary(file, 'player');
    return file;
  }
  throw new Error(`未找到 Godot ${godotVersion} 标准版运行时。` + (development ? '请用 VNS_GODOT_EXE 指定程序的绝对路径。' : '请修复编辑器安装，恢复内置运行时。'));
}

async function playerFiles(source: string) {
  return (await fs.readdir(source, { withFileTypes: true }))
    .filter(entry => entry.isFile() && isGodotPlayerFile(entry.name)).map(entry => entry.name);
}

async function forPlayerFiles(names: string[], visit: (name: string) => Promise<void>) {
  for (let offset = 0; offset < names.length; offset += 8) {
    const batch = await Promise.allSettled(names.slice(offset, offset + 8).map(visit));
    const failure = batch.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
  }
}

export async function createGodotPlayer(kind: 'preview' | 'canvas' = 'preview') {
  const parent = await fs.realpath(os.tmpdir());
  const prefix = kind === 'canvas' ? 'vns-canvas-' : 'vns-godot-';
  const root = await fs.mkdtemp(path.join(parent, prefix));
  const player = path.join(root, 'player');
  async function dispose() {
    const actual = await fs.realpath(root).catch(() => undefined);
    if (actual === root && path.dirname(actual) === parent && new RegExp('^' + prefix + '[0-9a-zA-Z]{6}$').test(path.basename(actual))) {
      await fs.rm(actual, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
    }
  }
  async function preparePlayer(resources: string) {
    await fs.mkdir(player);
    const source = path.join(resources, 'godot');
    const names = await playerFiles(source);
    await forPlayerFiles(names, name => fs.copyFile(path.join(source, name), path.join(player, name)));
    return names.filter(name => name.endsWith('.gd'));
  }
  async function matchesPlayer(resources: string) {
    try {
      if (await fs.realpath(player) !== player) return false;
      const source = path.join(resources, 'godot');
      const names = await playerFiles(source);
      const actual = await fs.readdir(player, { withFileTypes: true });
      if (actual.length !== names.length || actual.some(entry => !entry.isFile() || !names.includes(entry.name))) return false;
      await forPlayerFiles(names, async name => {
        const original = await fs.readFile(path.join(source, name));
        const copy = await fs.readFile(path.join(player, name));
        if (!original.equals(copy)) throw new Error('播放器文件已更新。');
      });
      return true;
    } catch { return false; }
  }
  async function createRun(id: string) {
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) || await fs.realpath(root) !== root) {
      throw new Error('无法创建独立的试玩会话目录。');
    }
    const folder = path.join(root, 'run-' + id);
    await fs.mkdir(folder);
    return { root: folder, player, async dispose() {
      if (await fs.realpath(folder).catch(() => undefined) === folder) {
        await fs.rm(folder, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
      }
    } };
  }
  return { root, player, preparePlayer, matchesPlayer, createRun, dispose };
}

export type GodotPlayer = Awaited<ReturnType<typeof createGodotPlayer>>;
