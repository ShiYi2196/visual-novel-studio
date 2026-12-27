import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { exportSettingsSchema, type ExportSettings } from '../src/core/export-settings';
import { createProject } from '../src/core/model';
import { checkAndroidMetadata, writeAndroidRelease, type AndroidTools } from '../src/desktop/godot-release-android';
import { checkAndroidTemplate } from '../src/desktop/godot-release-android-apk';
import { androidApplication, androidExportPreset, stageAndroidResources } from '../src/desktop/godot-release-android-project';
import { androidEnvironment, findAndroidSdk } from '../src/desktop/godot-release-android-tools';
import { createAndroidToolSettings } from '../src/desktop/android-tool-settings';

function fixture(android: Partial<ExportSettings['android']> = {}) {
  const project = createProject('潮汐来信');
  project.exportSettings = exportSettingsSchema.parse({ platform: 'android', fileName: '潮汐_Android', android });
  return project;
}

function toolsAt(root: string): AndroidTools {
  return { executable: path.join(root, 'Godot.exe'), template: path.join(root, 'android_release.apk'), javaHome: path.join(root, 'jdk'),
    androidSdk: path.join(root, 'sdk'), buildTools: path.join(root, 'sdk/build-tools/36.1.0') };
}

async function scratch(context: TestContext) {
  const parent = await fs.realpath('.');
  const root = await fs.mkdtemp(path.join(parent, '.vns-android-test-'));
  context.after(async () => {
    assert.equal(path.dirname(await fs.realpath(root)), parent);
    assert.equal(await fs.realpath(root), root);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 4 });
  });
  return root;
}

test('本机工具选择必须来自目录框，核对版本与工具，取消和误选保留旧值，重开和重置只影响本机', async context => {
  const root = await scratch(context);
  const { javaHome, androidSdk, buildTools } = toolsAt(root);
  const profile = path.join(root, 'profile');
  for (const file of ['jdk/bin/java.exe', 'jdk/bin/keytool.exe', 'sdk/platform-tools/adb.exe',
    'sdk/platforms/android-36/android.jar', 'sdk/cmdline-tools/latest/bin/sdkmanager.bat',
    ...['aapt.exe', 'zipalign.exe', 'apksigner.bat', 'lib/apksigner.jar'].map(name => path.relative(root, path.join(buildTools, name)))]) {
    const target = path.join(root, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, '测试占位，不能执行');
  }
  let selection: string | null = javaHome;
  const tools = createAndroidToolSettings(profile, async () => selection);
  assert.deepEqual(await tools('read'), {});
  await assert.rejects(tools({ javaHome }), /未知/);
  await fs.writeFile(path.join(javaHome, 'release'), 'JAVA_VERSION="11.0.2"');
  await assert.rejects(tools('chooseJava'), /JDK 17/);
  await fs.writeFile(path.join(javaHome, 'release'), 'JAVA_VERSION="17.0.12"');
  assert.deepEqual(await tools('chooseJava'), { javaHome });
  selection = androidSdk;
  const saved = { javaHome, androidSdk };
  assert.deepEqual(await tools('chooseSdk'), saved);
  selection = null;
  assert.deepEqual(await tools('chooseJava'), saved);
  selection = 'relative';
  await assert.rejects(tools('chooseJava'), /本机绝对路径/);
  selection = '//network/folder';
  await assert.rejects(tools('chooseSdk'), /本机绝对路径/);
  selection = root;
  await assert.rejects(tools('chooseJava'), /JDK 17/);
  await assert.rejects(tools('chooseSdk'), /Android SDK/);
  const reopened = createAndroidToolSettings(profile, async () => null);
  assert.deepEqual(await reopened('read'), saved);
  assert.deepEqual(await createAndroidToolSettings(path.join(root, 'other'), async () => null)('read'), {});
  assert.deepEqual(await reopened('reset'), {});
  assert.deepEqual(await tools('read'), {});
  await fs.writeFile(path.join(profile, 'android-tools.json'), '{');
  await assert.rejects(tools('read'), /恢复自动查找/);
  assert.deepEqual(await tools('reset'), {});
});

test('Android 工具预检拒绝只有其他版本的 SDK，指出缺少的组件并固定使用 Godot 所需版本', async context => {
  const root = await scratch(context);
  const { androidSdk, buildTools } = toolsAt(root);
  const install = async (name: string) => {
    const target = path.join(androidSdk, name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, '工具占位');
  };
  await install('platform-tools/adb.exe');
  for (const version of ['36.0.0', '37.0.0']) {
    for (const file of ['aapt.exe', 'zipalign.exe', 'apksigner.bat', 'lib/apksigner.jar']) {
      await install('build-tools/' + version + '/' + file);
    }
  }
  const check = () => findAndroidSdk([], androidSdk);
  await assert.rejects(check(), /Build Tools 36\.1\.0、SDK Platform 36、Command-line Tools/);
  await install('platforms/android-36/android.jar');
  await install('cmdline-tools/latest/bin/sdkmanager.bat');
  await assert.rejects(check(), /缺少 Android SDK 工具：Build Tools 36\.1\.0。/);
  await fs.rename(path.join(androidSdk, 'build-tools/36.0.0'), buildTools);
  assert.deepEqual(await check(), { androidSdk, buildTools });
});

test('Android 留空包名以作品 ID 为准，改名和版本升级沿用原包名，拒绝错误设置', () => {
  const project = fixture({ packageName: '   ' });
  const app = androidApplication(project);
  assert.match(app.packageName, /^org\.vns\.game[\da-f]{24}$/);
  assert.equal(app.fileName, '潮汐_Android.apk');
  assert.equal(androidApplication({ ...project, name: '改名', version: '2.0.0' }).packageName, app.packageName);
  assert.notEqual(androidApplication({ ...project, id: 'other' }).packageName, app.packageName);
  assert.equal(androidApplication(fixture({ packageName: ' org.vns.story_2 ' })).packageName, 'org.vns.story_2');
  for (const packageName of ['a', 'a..b', 'a/b', 'a-b', 'org.8game', 'org._game', 'org.中文']) {
    assert.throws(() => androidApplication(fixture({ packageName })), /包名/);
  }
  for (const versionCode of [0, 1.5, 2100000001]) assert.throws(() => androidApplication(fixture({ versionCode })), /版本号/);
  assert.throws(() => androidApplication(fixture({ format: 'aab' })), /AAB/);
  assert.throws(() => androidApplication(createProject('桌面作品')), /Android/);
});

test('Android 预设保留中文名称和特殊字符，隔离临时签名、工作目录和 SDK 配置', () => {
  const project = fixture({ packageName: 'cn.example.story', internet: true, versionCode: 2100000000 });
  project.name = '潮汐"来信"\npermissions/internet=false';
  const app = androidApplication(project);
  const preset = androidExportPreset(app, 'D:\\模板 库\\android_release.apk');
  assert.ok(preset.includes('custom_template/release="D:/模板 库/android_release.apk"'));
  assert.ok(preset.includes('package/name=' + JSON.stringify(app.name)));
  assert.match(preset, /^version\/code=2100000000$/m);
  assert.match(preset, /^runnable=false$/m);
  assert.match(preset, /^package\/signed=false$/m);
  assert.match(preset, /^gradle_build\/use_gradle_build=false$/m);
  assert.deepEqual(preset.match(/^permissions\/internet=.*$/gm), ['permissions/internet=true']);
  assert.doesNotMatch(preset, /keystore|test\.p12|^export_path=/im);
  const root = path.resolve('模拟临时目录');
  const tools = toolsAt(path.resolve('本机工具'));
  const env = androidEnvironment(root, tools);
  for (const key of ['USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA', 'TMP', 'TEMP', 'TMPDIR']) assert.equal(env[key], root);
  assert.equal(env.ANDROID_HOME, tools.androidSdk);
  assert.equal(env.JAVA_HOME, tools.javaHome);
  assert.equal(env.ANDROID_USER_HOME, path.join(root, 'android-user'));
  assert.doesNotMatch(Object.keys(env).join(' '), /KEYSTORE|SIGNING|PASS|JAVA_TOOL_OPTIONS|JDK_JAVA_OPTIONS|ADB_VENDOR_KEYS/);
});

test('检查 Godot 的启动别名、安装包名称、版本、联网权限和三种方向', () => {
  const alias = ['    E: activity-alias (line=51)', '      A: android:name(0x01010003)="com.godot.game.GodotAppLauncher"',
    '      E: intent-filter', '        A: android:name="android.intent.action.MAIN"',
    '        A: android:name="android.intent.category.LAUNCHER"'].join('\n');
  for (const [orientation, flag] of [['landscape', '0'], ['portrait', '1'], ['auto', 'd']] as const) {
    const internet = orientation === 'auto';
    const app = androidApplication(fixture({ packageName: 'org.example.story', orientation, internet, versionCode: 5 }));
    const header = "package: name='org.example.story' versionCode='5' versionName='1.0.0'\n";
    const permission = "uses-permission: name='android.permission.INTERNET'\n";
    const badging = header + (internet ? permission : '');
    const tree = '      A: android:screenOrientation(0x0101001e)=(type 0x10)0x' + flag + '\n' + alias;
    checkAndroidMetadata(app, badging, tree);
    assert.throws(() => checkAndroidMetadata(app, header + (internet ? '' : permission), tree), /联网权限/);
    assert.throws(() => checkAndroidMetadata(app, badging.replace('story', 'demo'), tree), /包名/);
    assert.throws(() => checkAndroidMetadata(app, badging.replace("'5'", "'6'"), tree), /版本号/);
    assert.throws(() => checkAndroidMetadata(app, badging, tree.replace('screenOrientation', 'test')), /屏幕方向/);
    assert.throws(() => checkAndroidMetadata(app, badging, tree.replace('MAIN', 'VIEW')), /入口/);
    assert.throws(() => checkAndroidMetadata(app, badging + 'application-debuggable\n', tree), /调试模板/);
  }
});

test('Android 清单沿用临时播放器，按原始路径保留图片、音频、字体、视频、骨骼采样与许可文件', async context => {
  const root = await scratch(context);
  const player = path.join(root, 'player');
  await fs.mkdir(player);
  const files: Record<string, string> = {};
  const config = 'config_version=5\n[display]\nwindow/stretch/mode="canvas_items"\n[rendering]\nrenderer/rendering_method="gl_compatibility"\n';
  for (const name of ['project.godot', 'main.tscn', 'player.gd']) {
    const source = path.join(player, name);
    await fs.writeFile(source, name === 'project.godot' ? config : name);
    files['res://' + name] = source;
  }
  const raw = ['story.json', 'SAMPLE-CREDITS.md', 'media/media-0.png', 'media/media-1.wav', 'media/media-2.ttf',
    'media/media-3.vnv', 'media/title-1.vnsmesh', 'media/title-1-0.JPG'];
  for (const name of [...raw, '.godot/global_script_class_cache.cfg']) {
    const source = path.join(root, path.posix.basename(name));
    await fs.writeFile(source, name);
    files['res://' + name] = source;
  }
  const manifest = path.join(root, 'pack.json');
  await fs.writeFile(manifest, JSON.stringify(files));
  for (const [orientation, value] of [['landscape', 0], ['portrait', 1], ['auto', 6]] as const) {
    const game = path.join(root, orientation);
    const sizes = await stageAndroidResources(manifest, game, androidApplication(fixture({ orientation })));
    assert.equal(sizes.size, raw.length);
    for (const name of raw) {
      assert.equal(sizes.get('assets/' + name), Buffer.byteLength(name));
      assert.equal(await fs.readFile(path.join(game, name), 'utf8'), name);
      assert.match(await fs.readFile(path.join(game, name + '.import'), 'utf8'), /importer="keep"/);
    }
    const settings = await fs.readFile(path.join(game, 'project.godot'), 'utf8');
    assert.ok(settings.includes('window/handheld/orientation=' + value));
    assert.deepEqual(settings.split('\n').filter(line => line.startsWith('textures/vram_compression/import_etc2_astc=')),
      ['textures/vram_compression/import_etc2_astc=true']);
    await assert.rejects(fs.stat(path.join(game, '.godot')), { code: 'ENOENT' });
  }
  assert.equal(await fs.readFile(files['res://project.godot'], 'utf8'), config);
});

test('清单越界或模板损坏时拒绝导出，失败后回收工作目录并保留同名文件', async context => {
  const root = await scratch(context);
  const project = fixture();
  const outputDir = path.join(root, '成品');
  await fs.mkdir(outputDir);
  const apk = path.join(outputDir, androidApplication(project).fileName);
  await fs.writeFile(apk, '已有成品');
  const tools = toolsAt(root);
  await fs.writeFile(tools.template, '无效 APK');
  await assert.rejects(checkAndroidTemplate(tools.template), /安装包损坏/);
  const manifest = path.join(root, 'pack.json');
  const existing = (await fs.readdir(root)).sort();
  for (const [key, file] of [['res://../escape.png', 'escape.png'], ['res://media/media-0.gd', 'media-0.gd'],
    ['res://story.json', '../story.json'], ['res://player.gd', 'player.gd']]) {
    const invalid = { [key]: path.resolve(root, file) };
    for (const name of ['project.godot', 'story.json', 'main.tscn', 'player.gd']) invalid['res://' + name] ??= path.join(root, name);
    await fs.writeFile(manifest, JSON.stringify(invalid));
    await assert.rejects(writeAndroidRelease({ tools, project, manifest, outputDir }), /发布资源/);
    await fs.unlink(manifest);
    assert.deepEqual((await fs.readdir(root)).sort(), existing);
  }
  assert.equal(await fs.readFile(apk, 'utf8'), '已有成品');
});
