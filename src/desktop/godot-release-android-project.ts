import { createHash } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { exportDiagnostics, exportSettings } from '../core/export-settings';
import type { Project } from '../core/model';
import { godotVersion, isGodotPlayerFile } from './godot-player';
import { androidArchitectures, checkAndroidTemplate, readAndroidApkFile } from './godot-release-android-apk';
import type { AndroidTools } from './godot-release-android-tools';
import type { ReleaseIcon } from './godot-release-icon';

export const androidPresetName = 'VNS Android';
const godotOrientation = { landscape: 0, portrait: 1, auto: 6 };
const configPath = (file: string) => JSON.stringify(file.replaceAll('\\', '/'));

export function androidApplication(project: Project) {
  const settings = exportSettings(project);
  if (settings.platform !== 'android') throw new Error('请先选择 Android 发布平台。');
  const problem = exportDiagnostics(project, settings).find(issue => issue.severity === 'error');
  if (problem) throw new Error(problem.message);
  const { packageName, versionCode, orientation, internet } = settings.android;
  const generated = 'org.vns.game' + createHash('sha256').update(project.id).digest('hex').slice(0, 24);
  const name = project.name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() || settings.fileName;
  return { name, packageName: packageName.trim() || generated, versionName: project.version, versionCode,
    orientation, internet, fileName: settings.fileName + '.apk', iconAssetId: settings.iconAssetId };
}

export type AndroidApplication = ReturnType<typeof androidApplication>;

export function androidExportPreset(app: AndroidApplication, template: string) {
  const icon = app.iconAssetId ? 'game-icon.png' : 'launcher.webp';
  const foreground = app.iconAssetId ? 'game-icon.png' : 'launcher-foreground.webp';
  return [
    '[preset.0]', 'name=' + JSON.stringify(androidPresetName), 'platform="Android"', 'runnable=false',
    'advanced_options=true', 'export_filter="all_resources"', 'include_filter="story.json,media/*,SAMPLE-CREDITS.md"',
    'exclude_filter="launcher*.webp"', '', '[preset.0.options]', 'custom_template/release=' + configPath(template),
    'gradle_build/use_gradle_build=false', 'gradle_build/export_format=0', 'architectures/x86=false',
    ...androidArchitectures.map(abi => 'architectures/' + abi + '=true'),
    'version/code=' + app.versionCode, 'version/name=' + JSON.stringify(app.versionName),
    'package/unique_name=' + JSON.stringify(app.packageName), 'package/name=' + JSON.stringify(app.name),
    'package/signed=false', 'permissions/internet=' + app.internet, 'apk_expansion/enable=false',
    'launcher_icons/main_192x192="res://' + icon + '"', 'launcher_icons/adaptive_foreground_432x432="res://' + foreground + '"', '',
  ].join('\n');
}

function androidProjectConfig(config: string, app: AndroidApplication) {
  if (!/^\[display\]\s*$/m.test(config) || !/^\[rendering\]\s*$/m.test(config)) {
    throw new Error('Godot 播放器缺少显示或渲染设置，请恢复播放器资源。');
  }
  return config.replace(/^(?:window\/handheld\/orientation|renderer\/rendering_method\.mobile|textures\/vram_compression\/import_etc2_astc)\s*=.*\r?\n?/gm, '')
    .replace(/^\[display\]/m, '[display]\nwindow/handheld/orientation=' + godotOrientation[app.orientation])
    .replace(/^\[rendering\]/m, '[rendering]\nrenderer/rendering_method.mobile="gl_compatibility"\ntextures/vram_compression/import_etc2_astc=true');
}

const rawMedia = /^media\/(?:media-\d+|title-\d+(?:-\d+)?)\.(?:png|jpe?g|webp|wav|ogg|mp3|ttf|otf|vnv|vnsmesh)$/i;
const scriptCache = '.godot/global_script_class_cache.cfg';

export async function stageAndroidResources(manifest: string, game: string, app: AndroidApplication) {
  const root = path.dirname(manifest);
  const files: unknown = JSON.parse(await fs.readFile(manifest, 'utf8'));
  if (!files || typeof files !== 'object' || Array.isArray(files)) throw new Error('Android 发布资源清单无效。');
  for (const required of ['project.godot', 'story.json', 'main.tscn', 'player.gd']) {
    if (!Object.hasOwn(files, 'res://' + required)) throw new Error('Android 发布资源缺少 ' + required + '。');
  }
  if (Object.hasOwn(files, 'res://game-icon.png') !== !!app.iconAssetId) throw new Error('Android 游戏图标与发布设置不符。');
  const rawFiles = new Map<string, number>();
  await fs.mkdir(game);
  await fs.mkdir(path.join(game, 'media'));
  for (const [key, source] of Object.entries(files)) {
    const name = key.slice('res://'.length);
    const raw = rawMedia.test(name) || name === 'story.json' || name === 'SAMPLE-CREDITS.md';
    if (!key.startsWith('res://') || !(raw || isGodotPlayerFile(name) || name === 'game-icon.png' || name === scriptCache)
      || typeof source !== 'string' || !path.isAbsolute(source) || path.basename(source) !== path.posix.basename(name)) {
      throw new Error('Android 发布资源名称或路径无效。');
    }
    const expected = isGodotPlayerFile(name) || name === 'game-icon.png' ? path.join(root, 'player', name) : path.join(root, path.basename(name));
    if (path.relative(expected, source) || path.relative(expected, await fs.realpath(source))) {
      throw new Error('Android 发布资源超出了临时工程目录。');
    }
    if (name === scriptCache) continue;
    const target = path.join(game, name);
    if (name === 'project.godot') {
      const config = androidProjectConfig(await fs.readFile(source, 'utf8'), app);
      await fs.writeFile(target, config, { flag: 'wx' });
      continue;
    }
    await fs.copyFile(source, target, constants.COPYFILE_EXCL);
    if (raw) {
      await fs.writeFile(target + '.import', '[remap]\nimporter="keep"\n', { flag: 'wx' });
      rawFiles.set('assets/' + name, (await fs.stat(target)).size);
    }
  }
  return rawFiles;
}

export async function prepareAndroidProject(root: string, tools: AndroidTools, app: AndroidApplication, manifest: string, icon?: ReleaseIcon) {
  if ((app.iconAssetId || undefined) !== icon?.assetId) throw new Error('请重新准备 Android 游戏图标。');
  const game = path.join(root, 'game');
  const rawFiles = await stageAndroidResources(manifest, game, app);
  if (!icon) {
    const entries = await checkAndroidTemplate(tools.template);
    for (const [source, target] of [['icon.webp', 'launcher.webp'], ['icon_foreground.webp', 'launcher-foreground.webp']]) {
      const image = await readAndroidApkFile(tools.template, entries, 'res/mipmap-xxxhdpi-v4/' + source);
      await fs.writeFile(path.join(game, target), image, { flag: 'wx' });
    }
  }
  await fs.writeFile(path.join(game, 'export_presets.cfg'), androidExportPreset(app, tools.template), { flag: 'wx' });
  const editorData = path.join(root, 'editor_data');
  const runner = path.join(root, 'godot.exe');
  await fs.copyFile(tools.executable, runner, constants.COPYFILE_EXCL);
  await fs.writeFile(path.join(root, '_sc_'), '', { flag: 'wx' });
  await fs.mkdir(editorData);
  const settings = ['[gd_resource type="EditorSettings" format=3]', '', '[resource]', 'network/connection/network_mode = 0',
    'export/android/shutdown_adb_on_exit = false', 'export/android/android_sdk_path = ' + configPath(tools.androidSdk),
    'export/android/java_sdk_path = ' + configPath(tools.javaHome), 'export/android/debug_keystore = ' + configPath(path.join(root, 'test.p12')), ''];
  const version = godotVersion.split('.').slice(0, 2).join('.');
  await fs.writeFile(path.join(editorData, 'editor_settings-' + version + '.tres'), settings.join('\n'), { flag: 'wx' });
  return { game, runner, rawFiles };
}
