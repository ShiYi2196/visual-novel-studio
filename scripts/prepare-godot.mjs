import { createHash, randomUUID } from 'node:crypto';
import { constants, createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import distribution from '../src/desktop/godot-distribution.json' with { type: 'json' };

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const resources = path.join(root, 'resources');
const binaries = path.join(resources, 'godot-bin');
const defaultSdk = path.resolve(root, '../godot-lab/sdk');
export const godotVersion = distribution.version;
export const godotExecutable = `Godot_v${godotVersion}-stable_win64.exe`;
export const godotTemplate = 'windows_release_x86_64.exe';
export const godotWebTemplate = 'web_dlink_nothreads_release.zip';
export const godotAndroidTemplate = 'android_release.apk';
export const godotBinaries = [godotExecutable, godotTemplate, godotWebTemplate, godotAndroidTemplate];
export const godotLicenseDirectory = `licenses/godot-${godotVersion}`;

function configured(name) {
  const value = process.env[name]?.trim();
  if (value && !path.isAbsolute(value)) throw new Error(name + ' 必须是绝对路径。');
  return value || undefined;
}

async function digest(file) {
  const info = await fs.lstat(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!info) return;
  if (!info.isFile()) throw new Error('Godot 资源必须是普通文件，不能是目录或链接。' + file);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function prepareFile(destination, expected, candidates, hint, url) {
  const directory = path.dirname(destination);
  await fs.mkdir(directory, { recursive: true });
  if (path.relative(await fs.realpath(directory), directory)) throw new Error('Godot 资源输出目录不能经过链接。' + directory);
  const current = await digest(destination);
  let source;
  for (const file of new Set(candidates)) {
    const hash = path.relative(file, destination) ? await digest(file) : current;
    if (hash === expected) { source = file; break; }
    if (hash && path.relative(file, destination)) throw new Error('Godot ' + godotVersion + ' 文件 SHA-256 不匹配。' + file + '。' + hint);
  }
  if (!source && !url) throw new Error('找不到匹配的 Godot ' + godotVersion + ' 文件 ' + path.basename(destination) + '。' + hint);
  if (current === expected) return source;
  const temporary = destination + '.' + randomUUID() + '.tmp';
  try {
    if (source) await fs.copyFile(source, temporary, constants.COPYFILE_EXCL);
    else {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        await fs.writeFile(temporary, new Uint8Array(await response.arrayBuffer()), { flag: 'wx' });
      } catch (error) {
        throw new Error('无法获取 Godot 许可文件 ' + url + '。' + hint, { cause: error });
      }
    }
    if (await digest(temporary) !== expected) throw new Error('Godot 资源完整性校验失败。' + path.basename(destination) + '。' + hint);
    await fs.rename(temporary, destination);
    return source ?? destination;
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

export async function prepareGodotLicenses(sdk = configured('VNS_GODOT_SDK') ?? defaultSdk) {
  const directory = path.join(resources, godotLicenseDirectory);
  const override = configured('VNS_GODOT_LICENSE_DIR');
  for (const [name, hash] of Object.entries(distribution.licenses)) {
    const destination = path.join(directory, name);
    const candidates = override ? [path.join(override, name)] : [destination, path.join(sdk, name)];
    const url = `https://raw.githubusercontent.com/godotengine/godot/${godotVersion}-stable/${name}`;
    await prepareFile(destination, hash, candidates, '可将 VNS_GODOT_LICENSE_DIR 指向包含该版本 LICENSE.txt 的目录。', override ? undefined : url);
  }
  return directory;
}

export async function prepareGodot(sdk = configured('VNS_GODOT_SDK')) {
  const executable = configured('VNS_GODOT_EXE');
  const program = path.join(binaries, godotExecutable);
  const engineFiles = executable ? [executable] : sdk ? [path.join(sdk, godotExecutable)] : [program, path.join(defaultSdk, godotExecutable)];
  const source = await prepareFile(program, distribution.playerSha256, engineFiles, '请用 VNS_GODOT_EXE 指定 Windows x64 标准版程序。');
  const directories = [path.dirname(source), sdk ?? defaultSdk, binaries];
  for (const [name, setting] of [
    [godotTemplate, 'VNS_GODOT_TEMPLATE'],
    [godotWebTemplate, 'VNS_GODOT_WEB_TEMPLATE'],
    [godotAndroidTemplate, 'VNS_GODOT_ANDROID_TEMPLATE'],
  ]) {
    const override = configured(setting);
    const templates = override ? [override] : directories.flatMap(directory => [path.join(directory, name),
      path.join(directory, 'editor_data', 'export_templates', godotVersion + '.stable', name)]);
    await prepareFile(path.join(binaries, name), distribution.templates[name], templates, '请用 ' + setting + ' 指定正式发行模板 ' + name + '。');
  }
  const licenses = await prepareGodotLicenses(sdk ?? (executable ? path.dirname(executable) : defaultSdk));
  console.log(`已准备 Godot ${godotVersion} 标准版、Windows x64、Web 和 Android 发行模板及许可文件。`);
  return licenses;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await prepareGodot(process.argv[2] ? path.resolve(process.argv[2]) : undefined);
}
