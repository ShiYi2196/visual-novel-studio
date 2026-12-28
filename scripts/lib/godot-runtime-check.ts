import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { isGodotPlayerFile, type GodotPlayer } from '../../src/desktop/godot-player';
import { webPlayer } from '../../src/desktop/godot-release-pack';

const packer = 'tools/pack.gd';
const canvasTools = new Set(['tools/canvas.gd', 'tools/canvas_story.gd']);
const probe = 'check-all.gd';
type CheckDirectory = Pick<GodotPlayer, 'root' | 'player'>;

function* scriptReferences(source: string) {
  const tokens = /#[^\r\n]*|"""[\s\S]*?"""|'''[\s\S]*?'''|r?"(?:\\.|[^"\\\r\n])*"|r?'(?:\\.|[^'\\\r\n])*'|\w+|\S/g;
  let previous = '', before = '';
  for (const match of source.matchAll(tokens)) {
    const token = match[0];
    if (token.startsWith('#')) continue;
    if (previous === 'extends' || previous === '(' && ['preload', 'load', 'load_threaded_request'].includes(before)) {
      const file = /^r?(["'])([^"'\\\r\n]+\.gd)\1$/i.exec(token)?.[2];
      if (file && (previous === 'extends' || /^\s*(?:#[^\n]*\n\s*)*[,)]/.test(source.slice(match.index + token.length)))) {
        yield { file, line: source.slice(0, match.index).split('\n').length };
      }
    }
    before = previous;
    previous = token;
  }
}

async function playerScene(player: string, scripts: ReadonlySet<string>) {
  const config = await fs.readFile(path.join(player, 'project.godot'), 'utf8');
  const scene = (await fs.readdir(player)).find(name => name.endsWith('.tscn') && isGodotPlayerFile(name));
  const entry = /^\s*run\/main_scene\s*=\s*"([^"]*)"/m.exec(config)?.[1];
  if (!scene && !entry) return;
  if (!scene || entry !== 'res://' + scene) throw new Error('project.godot 主场景未纳入播放器或路径不匹配：' + (entry || '未设置'));
  const source = await fs.readFile(path.join(player, scene), 'utf8');
  const resources = new Set<string>();
  for (const [header] of source.matchAll(/^\s*\[ext_resource\s+[^\]]+\]/gm)) {
    if (!/\btype\s*=\s*"Script"/.test(header)) continue;
    const file = /\bpath\s*=\s*"res:\/\/([^"]+)"/.exec(header)?.[1];
    const id = /\bid\s*=\s*"([^"]+)"/.exec(header)?.[1];
    if (!id || !file || !scripts.has(file)) throw new Error(scene + ' 的脚本引用未纳入播放器：' + header.trim());
    resources.add(id);
  }
  const startup = /^\s*script\s*=\s*ExtResource\(\s*"([^"]+)"\s*\)/m.exec(source)?.[1];
  if (!startup || !resources.has(startup)) throw new Error(scene + ' 缺少可解析的启动脚本引用。');
  return scene;
}

export async function writeGodotCheckProbe(player: string, scripts: readonly string[]) {
  const included = new Set(scripts.filter(isGodotPlayerFile));
  if (!included.has('player.gd')) throw new Error('播放器目录缺少 player.gd。');
  const scene = await playerScene(player, included);
  const missing: string[] = [];
  for (const script of scripts) {
    if (script !== packer && !canvasTools.has(script) && !included.has(script)) throw new Error('未纳入播放器的脚本：' + script);
    const source = await fs.readFile(path.join(player, script), 'utf8');
    for (const { file, line } of scriptReferences(source)) {
      const target = file.startsWith('res://') ? path.posix.normalize(file.slice(6))
        : path.posix.isAbsolute(file) ? file : path.posix.join(path.posix.dirname(script), file);
      const canvasDependency = canvasTools.has(script) && canvasTools.has(target) && scripts.includes(target);
      if (!included.has(target) && !canvasDependency) missing.push(`${script}:${line} → ${file}`);
    }
  }
  if (missing.length) throw new Error('脚本依赖未纳入播放器，请检查路径、文件名和大小写：\n' + missing.join('\n'));
  const files = scene ? [scene, ...scripts] : scripts;
  const imports = files.map((file, index) => `const Module${index} = preload("res://${file}")`);
  await fs.writeFile(path.join(player, probe), ['extends SceneTree', ...imports, ''].join('\n'), { flag: 'wx' });
}

export async function prepareGodotRuntimeCheck(session: GodotPlayer, resources: string) {
  const scripts = [...await session.preparePlayer(resources), packer];
  const source = path.join(resources, 'godot');
  for (const tool of canvasTools) {
    if (await fs.stat(path.join(source, tool)).then(file => file.isFile(), () => false)) scripts.push(tool);
  }
  const included = new Set(scripts);
  const files = await fs.readdir(source, { recursive: true, withFileTypes: true });
  const missing = files.filter(file => file.isFile() && /\.gd$/i.test(file.name))
    .map(file => path.relative(source, path.join(file.parentPath, file.name)).replaceAll('\\', '/'))
    .filter(file => !included.has(file));
  if (missing.length) throw new Error('以下脚本未纳入播放器或打包工具，请检查目录和文件名：' + missing.join('、'));
  await fs.mkdir(path.join(session.player, 'tools'));
  await fs.copyFile(path.join(source, packer), path.join(session.player, packer));
  for (const tool of canvasTools) {
    if (included.has(tool)) await fs.copyFile(path.join(source, tool), path.join(session.player, tool));
  }
  const packerSource = await fs.readFile(path.join(session.player, packer), 'utf8');
  if ([...scriptReferences(packerSource)].some(reference => reference.file === 'res://web_player.gd')) {
    await fs.writeFile(path.join(session.player, 'web_player.gd'), webPlayer, { flag: 'wx' });
    scripts.push('web_player.gd');
  }
  await writeGodotCheckProbe(session.player, scripts);
  return scripts;
}

export async function runGodotCheck(executable: string, { root, player }: CheckDirectory, command = ['--check-only', '--script', 'res://' + probe]) {
  const env = { ...process.env };
  for (const key of ['APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'TEMP', 'TMP', 'TMPDIR', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME']) env[key] = root;
  if (process.platform === 'win32') Object.assign(env, { HOMEDRIVE: root.slice(0, 2), HOMEPATH: root.slice(2) });
  const args = ['--headless', '--path', player, '--log-file', path.join(root, 'check.log'), ...command];
  const { stdout, stderr } = await promisify(execFile)(executable, args, { cwd: root, env, timeout: 45000, windowsHide: true, maxBuffer: 2_000_000 });
  const log = stdout + '\n' + stderr;
  if (/SCRIPT ERROR|ERROR:|Parse Error|Compile Error|crashed with signal|CrashHandlerException/i.test(log)) {
    throw Object.assign(new Error(log.trim()), { stdout, stderr });
  }
  return stdout;
}
