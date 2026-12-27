import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { AndroidToolDirectories } from '../core/bridge';
import distribution from './godot-distribution.json' with { type: 'json' };
import { godotExecutable, godotVersion, requireGodotBinary } from './godot-player';
import { checkAndroidTemplate } from './godot-release-android-apk';

export type AndroidTools = { executable: string; template: string; javaHome: string; androidSdk: string; buildTools: string };

const execute = promisify(execFile);
const isFile = (file: string) => fs.stat(file).then(info => info.isFile() && info.size > 0, () => false);
const localPath = (file: string) => path.isAbsolute(file) && !/^[\\/]{2}|[\u0000-\u001f]/.test(file)
  && (process.platform !== 'win32' || /^[A-Za-z]:[\\/]/.test(file));

function configured(name: string) {
  const value = process.env[name]?.trim();
  if (!value) return;
  if (!localPath(value)) throw new Error(name + ' 必须指向本机绝对路径。');
  return path.resolve(value);
}

export async function findJavaHome(selected?: string) {
  if (selected !== undefined && !localPath(selected)) throw new Error('JDK 必须位于本机绝对路径。');
  const home = selected ?? configured('VNS_ANDROID_JAVA_HOME') ?? configured('JAVA_HOME');
  const candidates = home ? [home] : (process.env.PATH ?? '').split(path.delimiter)
    .map(folder => folder.trim().replace(/^"(.*)"$/, '$1')).filter(localPath)
    .filter(folder => path.basename(folder).toLowerCase() === 'bin').map(folder => path.dirname(folder));
  for (const directory of new Set(candidates)) {
    if (!await isFile(path.join(directory, 'bin/java.exe')) || !await isFile(path.join(directory, 'bin/keytool.exe'))) continue;
    const release = await fs.readFile(path.join(directory, 'release'), 'utf8').catch(() => '');
    const major = release.match(/^JAVA_VERSION="(\d+)/m)?.[1];
    if (major && Number(major) >= 17) return directory;
  }
  throw new Error('未找到 JDK 17 或更高版本。请在「本机工具」选择包含 bin/java.exe 和 bin/keytool.exe 的 JDK 根目录，或设置 VNS_ANDROID_JAVA_HOME。');
}

const buildToolsFolder = 'build-tools/' + distribution.androidSdk.buildTools;
const platformFolder = 'platforms/android-' + distribution.androidSdk.platform;
const sdkPackages = [
  { name: 'Platform Tools', files: ['platform-tools/adb.exe'] },
  { name: 'Build Tools ' + distribution.androidSdk.buildTools, files: ['aapt.exe', 'zipalign.exe', 'apksigner.bat', 'lib/apksigner.jar']
    .map(name => buildToolsFolder + '/' + name) },
  { name: 'SDK Platform ' + distribution.androidSdk.platform, files: [platformFolder + '/android.jar'] },
  { name: 'Command-line Tools (latest)', files: ['cmdline-tools/latest/bin/sdkmanager.bat'] },
];

export async function findAndroidSdk(directories: string[], selected?: string) {
  if (selected !== undefined && !localPath(selected)) throw new Error('Android SDK 必须位于本机绝对路径。');
  const override = selected ?? configured('VNS_ANDROID_SDK');
  const candidates = override ? [override] : [...directories.map(dir => path.join(dir, 'android')),
    configured('ANDROID_HOME'), configured('ANDROID_SDK_ROOT')];
  let missing = sdkPackages;
  for (const androidSdk of new Set(candidates)) {
    if (!androidSdk) continue;
    const available = await Promise.all(sdkPackages.map(async item =>
      (await Promise.all(item.files.map(name => isFile(path.join(androidSdk, name))))).every(Boolean)));
    const incomplete = sdkPackages.filter((_, index) => !available[index]);
    if (!incomplete.length) return { androidSdk, buildTools: path.join(androidSdk, buildToolsFolder) };
    if (incomplete.length < missing.length) missing = incomplete;
  }
  throw new Error('缺少 Android SDK 工具：' + missing.map(item => item.name).join('、')
    + '。请在 SDK Manager 中补齐，再到「本机工具」选择同一个 SDK 根目录。');
}

export async function resolveAndroidTools(resources: string, selected: AndroidToolDirectories = {}): Promise<AndroidTools> {
  const development = await isFile(path.resolve(resources, '../src/desktop/godot-release.ts'));
  const executable = await godotExecutable(resources, development);
  if (!localPath(executable) || !await isFile(executable)) throw new Error('请检查本机 Godot 标准版运行时。');
  const directories = [path.dirname(executable)];
  if (development) directories.push(configured('VNS_GODOT_SDK') ?? path.resolve(resources, '../../godot-lab/sdk'));
  const override = configured('VNS_GODOT_ANDROID_TEMPLATE');
  const candidates = override ? [override] : directories.flatMap(dir => [path.join(dir, 'android_release.apk'),
    path.join(dir, 'editor_data/export_templates', godotVersion + '.stable', 'android_release.apk')]);
  let template: string | undefined;
  for (const candidate of candidates) {
    if (await isFile(candidate)) { template = candidate; break; }
  }
  if (!template) throw new Error('找不到 Godot ' + godotVersion + ' 的 Android 正式发行模板，请用 VNS_GODOT_ANDROID_TEMPLATE 指定 android_release.apk 的绝对路径。');
  await checkAndroidTemplate(template);
  await requireGodotBinary(template, 'android_release.apk');
  const sdk = await findAndroidSdk(directories, selected.androidSdk);
  return { executable, template, ...sdk, javaHome: await findJavaHome(selected.javaHome) };
}

export function androidEnvironment(root: string, tools: AndroidTools): NodeJS.ProcessEnv {
  const system = process.env.SystemRoot;
  const folders = [path.join(tools.javaHome, 'bin'), tools.buildTools];
  if (system) folders.push(path.join(system, 'System32'), system);
  return {
    SystemRoot: system, WINDIR: system, ComSpec: process.env.ComSpec, PATH: folders.join(path.delimiter),
    APPDATA: root, LOCALAPPDATA: root, USERPROFILE: root, HOME: root, HOMEDRIVE: root.slice(0, 2), HOMEPATH: root.slice(2),
    TEMP: root, TMP: root, TMPDIR: root, XDG_DATA_HOME: root, XDG_CACHE_HOME: root, XDG_CONFIG_HOME: root,
    ANDROID_USER_HOME: path.join(root, 'android-user'), ANDROID_SDK_HOME: root, GRADLE_USER_HOME: path.join(root, 'gradle'),
    ANDROID_HOME: tools.androidSdk, ANDROID_SDK_ROOT: tools.androidSdk, JAVA_HOME: tools.javaHome,
  };
}

export async function runAndroidTool(program: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, failure: string, timeout = 120_000) {
  return execute(program, args, { cwd, env, windowsHide: true, shell: false, timeout, maxBuffer: 8 * 1024 * 1024 }).catch(error => {
    const detail = error.killed ? '工具运行超时。' : [error.stdout, error.stderr].filter(Boolean).join('\n').trim().slice(-1280);
    throw new Error(failure + (detail ? '\n' + detail : '请检查本机工具、文件权限和可用磁盘空间。'));
  });
}
