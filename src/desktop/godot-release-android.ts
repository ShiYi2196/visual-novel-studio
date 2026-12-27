import { randomBytes } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { androidSigningRequired, exportSettings } from '../core/export-settings';
import type { Project } from '../core/model';
import type { AndroidSigningKey } from './android-signing';
import { androidApkFiles, androidArchitectures } from './godot-release-android-apk';
import { androidApplication, androidPresetName, prepareAndroidProject, type AndroidApplication } from './godot-release-android-project';
import { androidEnvironment, runAndroidTool, type AndroidTools } from './godot-release-android-tools';
import type { ReleaseIcon } from './godot-release-icon';

export { resolveAndroidTools, type AndroidTools } from './godot-release-android-tools';

type AndroidReleaseOptions = {
  signingKey?: AndroidSigningKey;
  tools: AndroidTools;
  project: Project;
  manifest: string;
  outputDir: string;
  icon?: ReleaseIcon;
  onData?: (message: string) => void;
};

const manifestOrientation = { landscape: 0, portrait: 1, auto: 13 };

export function checkAndroidMetadata(app: AndroidApplication, badging: string, tree: string) {
  const info = badging.match(/^package:\s+name='([^']+)'\s+versionCode='(\d+)'\s+versionName='([^']*)'/m);
  if (!info || info[1] !== app.packageName || Number(info[2]) !== app.versionCode || info[3] !== app.versionName) {
    throw new Error('Android 安装包的包名、版本号或游戏版本与发布设置不符。');
  }
  const launcher = tree.split(/^[ \t]*E: activity-alias\b/m).slice(1).some(alias => alias.includes('GodotAppLauncher')
    && alias.includes('android.intent.action.MAIN') && alias.includes('android.intent.category.LAUNCHER'));
  if ((!launcher && !/^launchable-activity:/m.test(badging)) || /^application-debuggable/m.test(badging)) {
    throw new Error('Android 安装包缺少可启动的游戏入口或使用了调试模板，请检查 android_release.apk。');
  }
  const internet = /^uses-permission(?:-[^:]+)?:.*['"]android\.permission\.INTERNET['"]/m.test(badging);
  if (internet !== app.internet) throw new Error('Android 安装包的联网权限与发布设置不符。');
  const orientation = tree.match(/android:screenOrientation(?:\([^)]+\))?=(?:\(type 0x[\da-f]+\))?(0x[\da-f]+|\d+)/i);
  if (!orientation || Number(orientation[1]) !== manifestOrientation[app.orientation]) {
    throw new Error('Android 安装包的屏幕方向与发布设置不符。');
  }
}

async function checkAndroidPayload(apk: string, rawFiles: Map<string, number>) {
  const files = await androidApkFiles(apk);
  const required = ['AndroidManifest.xml', 'classes.dex', 'assets/assets.sparsepck', 'assets/project.binary',
    ...androidArchitectures.map(abi => 'lib/' + abi + '/libgodot_android.so')];
  const hasResource = (name: string) => files.get('assets/' + name)?.size || files.get('assets/' + name + '.remap')?.size;
  if (required.some(name => !files.get(name)?.size) || !hasResource('main.tscn') || !hasResource('player.gd')) {
    throw new Error('Android 安装包缺少 Godot 程序、资源索引或播放器入口。');
  }
  for (const [name, size] of rawFiles) {
    if (files.get(name)?.size !== size) throw new Error('Android 安装包缺少原始资源或资源不完整：' + name);
  }
  for (const name of files.keys()) {
    if (/\.(?:jks|keystore|p12|pfx)$|(?:^|\/)(?:pack\.json|export_presets\.cfg|export_credentials\.cfg)$/i.test(name)) {
      throw new Error('Android 安装包意外包含发布配置或签名文件，已中止输出。');
    }
  }
}

async function buildAndroidApk(root: string, app: AndroidApplication, options: AndroidReleaseOptions) {
  const { tools, manifest, icon, onData, signingKey } = options;
  const settings = exportSettings(options.project).android;
  if ((settings.signing === 'fixed') !== !!signingKey) throw new Error(androidSigningRequired);
  if (signingKey && (signingKey.fingerprint !== settings.certificateSha256
    || signingKey.javaHome !== tools.javaHome || signingKey.buildTools !== tools.buildTools)) {
    throw new Error('签名证书或本机工具已改变，请重新验证签名文件。');
  }
  const { game, runner, rawFiles } = await prepareAndroidProject(root, tools, app, manifest, icon);
  const env = androidEnvironment(root, tools);
  const java = path.join(tools.javaHome, 'bin/java.exe');
  const properties = ['-Duser.home=' + root, '-Djava.io.tmpdir=' + root, '-XX:-UsePerfData'];
  const signer = [...properties, '-jar', path.join(tools.buildTools, 'lib/apksigner.jar')];
  const signing = { ...env, VNS_APK_STORE_PASS: signingKey?.passphrase ?? randomBytes(32).toString('hex') };
  const store = signingKey ? 'release.p12' : 'test.p12';
  if (!signingKey) {
    const keytool = path.join(tools.javaHome, 'bin/keytool.exe');
    onData?.('正在创建本次 Android 测试签名…');
    await runAndroidTool(keytool, [...properties.map(prop => '-J' + prop), '-genkeypair', '-noprompt', '-keystore', store,
      '-storetype', 'PKCS12', '-alias', 'vns-test', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '3650',
      '-dname', 'CN=VNS Android Test,O=Visual Novel Studio', '-storepass:env', 'VNS_APK_STORE_PASS',
      '-keypass:env', 'VNS_APK_STORE_PASS'], root, signing, '无法创建 Android 临时测试签名。');
  }

  onData?.('正在用 Godot 导出 Android APK（' + app.packageName + '）…');
  const result = await runAndroidTool(runner, ['--headless', '--path', game, '--export-release', androidPresetName,
    path.join(root, 'unsigned.apk')], root, env, 'Godot 导出 Android 安装包失败。', 600_000);
  const output = stripVTControlCharacters(result.stderr + '\n' + result.stdout);
  const error = output.match(/^(?:SCRIPT ERROR|ERROR):.*$/m);
  if (error) throw new Error('Godot 导出 Android 安装包失败。\n' + error[0].slice(0, 600));

  if (signingKey) {
    await fs.writeFile(path.join(root, store), signingKey.bytes, { flag: 'wx', mode: 0o600 });
  }
  onData?.('正在签署 APK 并核对签名、文件对齐和游戏资源…');
  await runAndroidTool(java, [...signer, 'sign', '--ks', store, '--ks-type', 'PKCS12',
    '--ks-pass', 'env:VNS_APK_STORE_PASS', '--key-pass', 'env:VNS_APK_STORE_PASS', '--v4-signing-enabled', 'false',
    '--out', 'signed.apk', 'unsigned.apk'], root, signing, 'Android APK 签名失败。').catch(() => {
    throw new Error('Android APK 签名失败。请检查签名文件、密码及本机工具，私钥和文件密码必须相同。');
  });
  const verified = await runAndroidTool(java, [...signer, 'verify', '--verbose', '--print-certs', 'signed.apk'],
    root, env, 'Android APK 签名校验失败。');
  if (!/^Verified using v2 scheme .*: true\s*$/m.test(verified.stdout)) throw new Error('Android 安装包缺少有效的 APK v2 签名。');
  if (signingKey) {
    const certificates = [...verified.stdout.matchAll(/^Signer #\d+ certificate SHA-256 digest: ([a-f0-9]{64})\s*$/gim)];
    if (certificates.length !== 1 || certificates[0][1].toLowerCase() !== signingKey.fingerprint) {
      throw new Error('APK 成品的签名证书与作品不一致，已中止输出。');
    }
    onData?.('APK 签名证书已核对：' + signingKey.fingerprint);
  }
  await runAndroidTool(path.join(tools.buildTools, 'zipalign.exe'), ['-c', '-P', '16', '4', 'signed.apk'],
    root, env, 'Android 安装包未通过 16 KB 对齐检查。');
  const aapt = path.join(tools.buildTools, 'aapt.exe');
  const badging = await runAndroidTool(aapt, ['dump', 'badging', 'signed.apk'], root, env, '无法读取 Android 安装包信息。');
  const tree = await runAndroidTool(aapt, ['dump', 'xmltree', 'signed.apk', 'AndroidManifest.xml'], root, env, '无法读取 Android 应用清单。');
  checkAndroidMetadata(app, badging.stdout, tree.stdout);
  const apk = path.join(root, 'signed.apk');
  await checkAndroidPayload(apk, rawFiles);
  return apk;
}

export async function writeAndroidRelease(options: AndroidReleaseOptions): Promise<void> {
  const { manifest, outputDir, project } = options;
  const app = androidApplication(project);
  if (!path.isAbsolute(manifest) || !path.isAbsolute(outputDir)) throw new Error('Android 发布清单和输出目录必须使用绝对路径。');
  const source = await fs.realpath(manifest);
  if (path.relative(manifest, source)) throw new Error('Android 发布清单不能使用链接。');
  const parent = path.dirname(source);
  const root = await fs.mkdtemp(path.join(parent, 'android-'));
  try {
    const apk = await buildAndroidApk(root, app, options);
    await fs.copyFile(apk, path.join(outputDir, app.fileName), constants.COPYFILE_EXCL);
  } finally {
    const actual = await fs.realpath(root);
    if (actual !== root || path.dirname(actual) !== parent || !/^android-[a-zA-Z0-9]{6}$/.test(path.basename(actual))) {
      throw new Error('Android 临时目录已改变，无法安全清理。');
    }
    await fs.rm(actual, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  }
}
