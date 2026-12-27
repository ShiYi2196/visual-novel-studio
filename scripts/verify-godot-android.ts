import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { androidFixedSigningNotice, androidSigningNotice, exportSettingsSchema } from '../src/core/export-settings';
import type { Project } from '../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { prepareAndroidSigning, type AndroidSigningKey } from '../src/desktop/android-signing';
import { godotVersion } from '../src/desktop/godot-player';
import { checkGodotRelease, exportGodotRelease } from '../src/desktop/godot-release';
import { resolveAndroidTools, type AndroidTools } from '../src/desktop/godot-release-android';
import { androidApkFiles, readAndroidApkFile } from '../src/desktop/godot-release-android-apk';
import { androidEnvironment, runAndroidTool } from '../src/desktop/godot-release-android-tools';
import { prepareReleaseIcon } from '../src/desktop/godot-release-icon';
import { releaseManifest } from '../src/desktop/godot-release-pack';
import { createGodotSession } from '../src/desktop/godot-session';
import { disposeImageMetadataWorkers } from '../src/desktop/image-metadata-worker-pool';
import { loadProject, saveProject } from '../src/desktop/project-store';
import { compileGodotStory } from '../src/runtime/godot-story';
import { createReleaseProject, releaseIconAppearance, scenes } from './lib/godot-release-fixture';
import { addReleasePanels, panelMarkerId } from './lib/godot-release-panels-fixture';

assert.equal(process.platform, 'win32', 'Android 发布验收需要 Windows 版 Godot 和 Android SDK 工具。');
const repo = await fs.realpath('.');
const resources = path.join(repo, 'resources');
const scratch = await fs.mkdtemp(path.join(repo, '.vns-android-'));
const projectDir = path.join(scratch, '隔离 作品');
const projectFile = path.join(projectDir, 'project.vns.json');
const outputDir = path.join(scratch, '成品');
const signingDir = path.join(scratch, '独立签名');
const signingFile = path.join(signingDir, 'Tide-Release.p12');
const passphrase = randomBytes(20).toString('hex');
const wrongPassphrase = randomBytes(20).toString('hex');
const privateData = [passphrase, wrongPassphrase, path.basename(signingFile)]
  .flatMap(value => [Buffer.from(value), Buffer.from(value, 'utf16le')]);
const profile = path.join(scratch, 'profile');
const temp = path.join(profile, 'temp');
const isolated = { APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile, TEMP: temp, TMP: temp, TMPDIR: temp,
  ANDROID_USER_HOME: path.join(profile, 'android'), GRADLE_USER_HOME: path.join(profile, 'gradle') };
const previous = Object.keys(isolated).map(key => [key, process.env[key]] as const);

function assertNoCredentials(content: string | Buffer, location: string) {
  const bytes = typeof content === 'string' ? Buffer.from(content) : content;
  assert.ok(!privateData.some(value => bytes.includes(value)), location + '包含签名文件或密码');
}

async function inspectProject() {
  for (const entry of await fs.readdir(projectDir, { recursive: true, withFileTypes: true })) {
    assertNoCredentials(entry.name, '工程路径');
    if (!entry.isFile()) continue;
    assert.ok(!/\.(?:p12|pfx|keystore|jks)$/i.test(entry.name), '工程中发现密钥库');
    assertNoCredentials(await fs.readFile(path.join(entry.parentPath, entry.name)), '工程文件');
  }
}

async function digest(file: string) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
}

async function certificate(apk: string, tools: AndroidTools, subject: 'Test' | 'Release') {
  const env = androidEnvironment(profile, tools);
  const result = await runAndroidTool(path.join(tools.javaHome, 'bin/java.exe'), ['-Duser.home=' + profile, '-Djava.io.tmpdir=' + temp,
    '-XX:-UsePerfData', '-jar', path.join(tools.buildTools, 'lib/apksigner.jar'), 'verify', '--verbose', '--print-certs', path.basename(apk)],
    path.dirname(apk), env, '从成品目录复核 APK 签名失败。');
  assert.match(result.stdout, /^Verified using v2 scheme .*: true\s*$/m);
  assert.match(result.stdout, /^Number of signers: 1\s*$/m);
  const fingerprint = result.stdout.match(/Signer #1 certificate SHA-256 digest: ([a-f\d]{64})/i)?.[1];
  assert.ok(fingerprint, '无法读取 APK 签名证书指纹');
  assert.ok(result.stdout.includes('CN=VNS Android ' + subject), '成品签名证书的名称不符');
  return fingerprint.toLowerCase();
}

async function inspectManifest(apk: string, tools: AndroidTools, packageName: string, versionCode: number, version: string) {
  const result = await runAndroidTool(path.join(tools.buildTools, 'aapt.exe'), ['dump', 'badging', path.basename(apk)],
    path.dirname(apk), androidEnvironment(profile, tools), '从成品目录读取 APK 应用清单失败。');
  const info = result.stdout.match(/^package:\s+name='([^']+)'\s+versionCode='(\d+)'\s+versionName='([^']*)'/m);
  assert.ok(info, '成品缺少包名或版本信息');
  assert.equal(info[1], packageName, 'APK 包名不符');
  assert.equal(Number(info[2]), versionCode, 'APK 版本号不符');
  assert.equal(info[3], version, 'APK 中的作品版本不符');
}

async function inspectGame(apk: string, project: Project, tools: AndroidTools) {
  const { name } = project;
  const files = await androidApkFiles(apk);
  const read = (entry: string) => readAndroidApkFile(apk, files, entry);
  const names = [...files.keys()].join('\n');
  assertNoCredentials(names, 'APK 文件名');
  assert.doesNotMatch(names, /\.(?:p12|pfx|keystore|jks)$|export_credentials|export_presets|project\.vns\.json|pack\.json$/im);
  if (project.exportSettings?.android.signing === 'fixed') {
    const template = await androidApkFiles(tools.template);
    for (const [entry, data] of files) {
      const original = template.get(entry);
      if (original?.crc === data.crc && original.size === data.size) continue;
      assertNoCredentials(await read(entry), 'APK 文件内容');
    }
  }
  const story = (await read('assets/story.json')).toString('utf8');
  const book = JSON.parse(story);
  assert.equal(book.name, name);
  assert.equal(book.release, true);
  for (const [role, page] of Object.entries({ chapterSelect: book.chapterSelectPage, pause: book.pausePage,
    preferences: book.preferencesPage, save: book.recordPages?.save })) {
    assert.equal(page?.pageId, 'ui:' + role, '缺少自定义页面 ' + role);
    const marker = project.ui.pageVariables?.[page.pageId]?.find(variable => variable.id === panelMarkerId);
    assert.ok(marker, role + ' 样例缺少本页变量');
    assert.equal(page.pageDefaults?.[panelMarkerId], marker.initial, role + ' 本页变量初值不符');
    assert.ok(page.onShow?.length && page.keys?.K?.length && page.pageProperties, role + ' 缺少显示事件、快捷键或属性控制');
  }
  const volume = Object.values<{ identity: string; caption: string; slider?: { showLabel: boolean; showPercentage: boolean } }>(
    book.preferencesPage.controls).find(control => control.identity === 'musicVolume');
  assert.equal(volume?.caption, '音乐音量');
  assert.ok(volume?.slider?.showLabel && volume.slider.showPercentage, '设置页缺少滑条标签或百分比');
  const layer = book.pausePage.layers.find((item: { kind: string }) => item.kind === 'spine');
  const rig = book.pageSpines?.[layer?.spineIndex];
  assert.equal(rig?.assetId, 'rig_a', '暂停页骨骼未关联发布数据');
  const animation = rig.animationData;
  assert.equal(animation.animation, 'swing');
  assert.match(animation.file, /^res:\/\/media\/title-\d+\.vnsmesh$/);
  assert.ok(animation.frames.length > 1 && animation.textures.length);
  for (const file of [animation.file, ...animation.textures]) {
    assert.ok(file.startsWith('res://media/') && (await read(file.replace('res://', 'assets/'))).length > 0, '骨骼素材未打入 APK：' + file);
  }
  assert.equal(book.quickSave.file, 'user://progress.vnsq');
  assert.match(book.quickSave.signature, /^[\da-f]{64}$/);
  for (const key of ['sessionId', 'debug', 'breakpoints', 'windowSettings']) assert.ok(!Object.hasOwn(book, key), '残留桌面字段 ' + key);
  assert.ok(!story.includes(scratch.replaceAll('\\', '/')) && !story.includes(JSON.stringify(scratch).slice(1, -1)));
  for (const [id, scene] of Object.entries(scenes)) {
    assert.ok(story.includes(scene.text), '缺少对应剧情 ' + id);
    const asset = book.assets[id];
    assert.match(asset.path, /^res:\/\/media\/media-\d+\.png$/);
    const raw = await read(asset.path.replace('res://', 'assets/'));
    const original = project.assets.find(item => item.id === id);
    assert.ok(original, '未找到测试作品图片 ' + id);
    assert.deepEqual(raw, await fs.readFile(path.join(projectDir, original.path)), '图片与作品原图不一致');
  }
  assert.ok((await read('resources.arsc')).includes(Buffer.from(name, 'utf16le')), 'APK 应用名称未保留中文');
  for (const arch of ['arm64-v8a', 'armeabi-v7a', 'x86_64']) assert.ok(files.get('lib/' + arch + '/libgodot_android.so')?.size);
  const index = await read('assets/assets.sparsepck');
  assert.equal(index.toString('ascii', 0, 4), 'GDPC');
  assert.deepEqual([4, 8, 12, 16].map(offset => index.readUInt32LE(offset)), [4, 4, 8, 0], 'Android 资源索引必须使用 Godot 4.8 和 PCK v4');
  const config = await read('assets/project.binary');
  const saveDir = 'VisualNovelStudio/Games/' + createHash('sha256').update(project.id).digest('hex').slice(0, 32);
  assert.ok(config.includes('application/config/use_custom_user_dir') && config.includes(saveDir), 'APK 的用户存档目录不符');
  async function iconDigest(file: string) {
    const image = await read('res/mipmap-xxxhdpi-v4/' + file);
    assert.equal(image.toString('ascii', 8, 12), 'WEBP');
    return createHash('sha256').update(image).digest('hex');
  }
  return { icon: await iconDigest('icon.webp'), foreground: await iconDigest('icon_foreground.webp'),
    file: book.quickSave.file as string, signature: book.quickSave.signature as string };
}

async function checkRelease(project: Project, key?: AndroidSigningKey) {
  const check = await checkGodotRelease(project, { resources, projectDir, androidCertificate: key?.fingerprint });
  assertNoCredentials(JSON.stringify(check), '发布检查');
  assert.equal(check.platform, 'android');
  assert.equal(check.engine, 'godot');
  return check;
}

async function publish(project: Project, androidSigning?: AndroidSigningKey) {
  let progress = '';
  const result = await exportGodotRelease({ resources, projectDir, outputDir, project, androidSigning,
    onData: message => { progress += message; } });
  assertNoCredentials(progress, '导出进度');
  assertNoCredentials(JSON.stringify(result), '导出日志和诊断');
  assertNoCredentials(JSON.stringify(project), '导出后的作品数据');
  return result;
}

async function exportApk(project: Project, tools: AndroidTools, key?: AndroidSigningKey) {
  const settings = project.exportSettings;
  assert.ok(settings);
  const check = await checkRelease(project, key);
  assert.ok(check.ready, JSON.stringify(check.diagnostics));
  assert.equal(check.checks.find(item => item.id === 'godot')?.detail, godotVersion + ' · Android APK');
  assert.equal(check.checks.find(item => item.id === 'androidSigning')?.status, key ? 'ready' : 'info');
  const result = await publish(project, key);
  assert.ok(result.ok && result.outputPath, result.log || JSON.stringify(result.diagnostics));
  assert.equal(result.outputPath, path.join(outputDir, settings.fileName));
  assert.ok(result.log.includes(key ? androidFixedSigningNotice : androidSigningNotice), '缺少对应的签名提示');
  if (key) assert.ok(!result.log.includes(androidSigningNotice), '固定签名发布误报临时签名');
  const packageName = settings.android.packageName || 'org.vns.game' + createHash('sha256').update(project.id).digest('hex').slice(0, 24);
  assert.ok(result.log.includes(packageName));
  const fileName = settings.fileName + '.apk';
  assert.deepEqual(await fs.readdir(result.outputPath), [fileName]);
  const apk = path.join(result.outputPath, fileName);
  const fingerprint = await certificate(apk, tools, key ? 'Release' : 'Test');
  if (key) assert.equal(fingerprint, key.fingerprint, '实际 APK 证书与固定签名不一致');
  await inspectManifest(apk, tools, packageName, settings.android.versionCode, project.version);
  const game = await inspectGame(apk, project, tools);
  const sha256 = await digest(apk);
  if (!key) {
    const duplicate = await publish(project);
    assert.equal(duplicate.ok, false);
    assert.match(duplicate.log, /同名/);
    assert.equal(await digest(apk), sha256, '重试覆盖了已有 APK');
  }
  assert.deepEqual((await fs.readdir(temp)).filter(name => name.startsWith('vns-godot-')), [], '临时导出工程未回收');
  const summary = { fileName, packageName, versionCode: settings.android.versionCode, version: project.version,
    bytes: (await fs.stat(apk)).size, sha256 };
  console.log(JSON.stringify(summary));
  return { fingerprint, game, summary };
}

async function assertStoryChange(project: Project, signature: string) {
  const changed = structuredClone(project);
  const passage = changed.nodes.find(node => node.kind === 'passage');
  const line = passage?.lines.find(item => item.id === scenes.dusk.id);
  assert.ok(line);
  line.text += '海风又起。';
  assert.ok(changed.exportSettings);
  const prepared = await prepareReleaseIcon(changed, projectDir, changed.exportSettings, 'export');
  assert.ok(prepared?.icon, '剧情变更对照缺少升级包的图标');
  const story = compileGodotStory(changed, { flowStart: 'launch', blueprintDebug: false }, 'release');
  assert.deepEqual(story.diagnostics, []);
  const session = await createGodotSession(undefined, changed.id);
  try {
    const errors = await session.prepare(resources, changed, projectDir, story, new AbortController().signal);
    assert.deepEqual(errors, []);
    await releaseManifest(session, changed, prepared.icon);
    const content = await fs.readFile(session.book, 'utf8');
    assert.ok(content.includes(line.text), '变更的剧情没有写入发布清单');
    const { quickSave } = JSON.parse(content);
    assert.equal(quickSave.file, 'user://progress.vnsq');
    assert.match(quickSave.signature, /^[\da-f]{64}$/);
    assert.notEqual(quickSave.signature, signature, '剧情变更后仍接受旧存档指纹');
  } finally { await session.dispose(); }
}

function signingError(pattern: RegExp) {
  return (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    assertNoCredentials(message, '签名错误提示');
    return pattern.test(message);
  };
}

async function rejectRelease(project: Project, key?: AndroidSigningKey) {
  const check = await checkRelease(project, key);
  assert.equal(check.ready, false, '缺少匹配的固定签名仍通过发布检查');
  assert.ok(check.diagnostics.some(issue => issue.severity === 'error' && /签名|证书|指纹/.test(issue.message)));
  const result = await publish(project, key);
  assert.ok(!result.ok && !result.outputPath, '缺少匹配的固定签名仍生成了 APK');
  assert.match(result.log, /签名|证书|指纹/);
}

async function verifyFixedSigning(source: Project, tools: AndroidTools, custom: Awaited<ReturnType<typeof exportApk>>) {
  await fs.mkdir(signingDir);
  const options = { file: signingFile, passphrase, projectDir, tools };
  const key = await prepareAndroidSigning({ ...options, action: 'create' });
  assert.ok(/^[a-f\d]{64}$/.test(key.fingerprint), '固定签名证书指纹格式错误');
  const bytes = await fs.readFile(signingFile);
  assert.ok(bytes.length > 0, '固定签名文件为空');
  privateData.push(bytes, Buffer.from(bytes.toString('base64')), Buffer.from(bytes.toString('hex')), Buffer.from(JSON.stringify(bytes)));
  const originalKey = await digest(signingFile);
  const settings = exportSettingsSchema.parse({ platform: 'android', directory: outputDir, fileName: 'TideRelease', iconAssetId: 'dusk',
    android: { ...releaseIconAppearance, packageName: 'org.vns.tide_release', orientation: 'auto', internet: true,
      versionCode: 41, signing: 'fixed', certificateSha256: key.fingerprint } });
  const saved = await saveProject(projectFile, { ...source, version: '1.2.0', exportSettings: settings });
  const original = await digest(projectFile);
  await inspectProject();
  const first = await exportApk(saved.project, tools, key);
  assert.deepEqual(first.game, custom.game, '改用固定签名后图标、快存路径或指纹改变');

  const beforeFailures = (await fs.readdir(outputDir, { recursive: true })).sort();
  await assert.rejects(prepareAndroidSigning({ ...options, action: 'create' }), signingError(/已存在|已有|同名|覆盖|重名/));
  assert.equal(await digest(signingFile), originalKey, '重复创建覆盖了原签名文件');
  await assert.rejects(prepareAndroidSigning({ ...options, action: 'open', passphrase: wrongPassphrase }), signingError(/密码|口令|解锁|密钥库/));
  await assert.rejects(prepareAndroidSigning({ ...options, action: 'open', expectedFingerprint: custom.fingerprint }),
    signingError(/证书|指纹|签名.*(?:不符|不同|不一致|不匹配)/));

  const loaded = await loadProject(projectFile, source.id);
  assert.equal(loaded.recovered, false);
  const persisted = loaded.project.exportSettings;
  assert.ok(persisted);
  assert.equal(persisted.android.signing, 'fixed');
  assert.equal(persisted.android.certificateSha256, key.fingerprint);
  assert.equal(persisted.android.packageName, 'org.vns.tide_release');
  assert.equal(persisted.android.versionCode, 41);
  assert.equal(loaded.project.version, '1.2.0');
  const upgrade = { ...loaded.project, version: '1.2.1', exportSettings: exportSettingsSchema.parse({ ...persisted,
    fileName: 'TideUpgrade', android: { ...persisted.android, versionCode: 42 } }) };
  assert.equal(upgrade.exportSettings.android.versionCode, 42);
  assert.equal(upgrade.exportSettings.android.packageName, persisted.android.packageName);
  await rejectRelease(upgrade);
  const mismatched = exportSettingsSchema.parse({ ...upgrade.exportSettings,
    android: { ...upgrade.exportSettings.android, certificateSha256: custom.fingerprint } });
  await rejectRelease({ ...upgrade, exportSettings: mismatched }, key);
  assert.deepEqual((await fs.readdir(outputDir, { recursive: true })).sort(), beforeFailures, '签名被拒后残留发布文件');

  const reopened = await prepareAndroidSigning({ ...options, action: 'open', expectedFingerprint: persisted.android.certificateSha256 });
  assert.equal(reopened.fingerprint, key.fingerprint, '重读签名文件后证书改变');
  const updated = await exportApk(upgrade, tools, reopened);
  assert.equal(updated.fingerprint, first.fingerprint, '升级包未使用首发证书');
  assert.deepEqual(updated.game, first.game, '升级后图标、快存路径或指纹改变');
  await assertStoryChange(upgrade, updated.game.signature);
  await inspectProject();
  assert.equal(await digest(projectFile), original, '固定签名发布改写了测试作品');
  assert.equal(await digest(signingFile), originalKey, '重读或发布改写了签名文件');
  assert.deepEqual(await fs.readdir(signingDir), [path.basename(signingFile)]);
  return [first.summary, updated.summary];
}

async function verify() {
  await fs.mkdir(temp, { recursive: true });
  Object.assign(process.env, isolated);
  assert.equal(await fs.realpath(os.tmpdir()), temp);
  const tools = await resolveAndroidTools(resources);
  const templateDigest = await digest(tools.template);
  const fixture = await createReleaseProject(projectDir, outputDir, true);
  await addReleasePanels(fixture, projectDir);
  requireProjectFormat(fixture, pageAndBindingFormat(fixture));
  const { project: source } = await saveProject(projectFile, fixture);
  const original = await digest(projectFile);
  const temporary = [];
  const cases = [
    { fileName: 'TideAndroid', android: { packageName: '', orientation: 'landscape', internet: false, versionCode: 1 } },
    { fileName: 'TideCustom', iconAssetId: 'dusk', android: { ...releaseIconAppearance, packageName: 'org.vns.tide_test',
      orientation: 'auto', internet: true, versionCode: 2100000000 } },
  ];
  for (const sample of cases) {
    const settings = exportSettingsSchema.parse({ ...sample, directory: outputDir, platform: 'android' });
    assert.equal(settings.android.packageName, sample.android.packageName);
    assert.equal(settings.android.versionCode, sample.android.versionCode);
    temporary.push(await exportApk({ ...source, exportSettings: settings }, tools));
  }
  const [automatic, custom] = temporary;
  assert.notEqual(automatic.game.icon, custom.game.icon, '自定义图标没有写入启动器');
  assert.notEqual(automatic.game.foreground, custom.game.foreground, '自定义图标没有写入自适应图标前景');
  assert.notEqual(automatic.fingerprint, custom.fingerprint, '两次导出复用了临时密钥');
  const names = cases.map(item => item.fileName);
  assert.deepEqual((await fs.readdir(outputDir)).sort(), names.sort());
  assert.equal(await digest(projectFile), original, '临时签名发布改写了测试作品');
  const fixed = await verifyFixedSigning(source, tools, custom);
  assert.deepEqual((await fs.readdir(outputDir)).sort(), [...names, 'TideRelease', 'TideUpgrade'].sort());
  assert.equal(await digest(tools.template), templateDigest, 'Android 模板被改写');
  const parent = path.join(repo, 'artifacts');
  await fs.mkdir(parent, { recursive: true });
  assert.equal(await fs.realpath(parent), parent);
  const artifact = await fs.mkdtemp(path.join(parent, 'godot-android-'));
  const report = { ok: true, engine: 'Godot ' + godotVersion, deviceTested: false, templateSha256: templateDigest,
    checks: ['signature', 'manifest', 'icon', 'sparsepck', 'assets', 'chapterSelect', 'pause', 'preferences', 'save', 'spine', 'saveCompatibility'],
    temporary: temporary.map(item => item.summary), fixed };
  await fs.writeFile(path.join(artifact, 'result.json'), JSON.stringify(report, null, 2));
  console.log('两个临时签名 APK 和固定签名首发、升级 APK 已通过签名、清单、页面、素材与存档兼容性检查。证据目录 ' + artifact);
}

try {
  await verify();
} catch (error) {
  assertNoCredentials(error instanceof Error ? error.message : String(error), '验收异常');
  throw error;
} finally {
  for (const [key, value] of previous) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try { await disposeImageMetadataWorkers(); }
  finally {
    assert.equal(path.dirname(scratch), repo);
    assert.equal(await fs.realpath(scratch), scratch);
    await fs.rm(scratch, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
  }
}
