import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { PNG } from 'pngjs';
import { exportSettings } from '../src/core/export-settings';
import { addGameFlowStep } from '../src/core/game-flow-graph';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { createAuthoringProject, projectSchema } from '../src/core/model';
import { checkGodotRelease, exportGodotRelease } from '../src/desktop/godot-release';
import { prepareReleaseIcon } from '../src/desktop/godot-release-icon';
import { checkReleaseMedia } from '../src/desktop/godot-release-media';
import { checkedPackSize } from '../src/desktop/godot-release-pack';
import { checkWindowsTemplate, embeddedPackLayout, writeWindowsRelease } from '../src/desktop/godot-release-windows';
import { configureNetworkAssetAccess, NetworkAssetAccess } from '../src/desktop/network-asset-access';
import { resourcePathLedger } from '../src/desktop/resource-paths';
import { compileGodotStory } from '../src/runtime/godot-story';

function fixture() {
  const project = createAuthoringProject('发行小样');
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [{ id: 'release_line', text: '发行正文', actions: [] }];
  project.exportSettings = exportSettings(project);
  return { project, passage };
}

test('发行检查明确报告缺少模板、作品位置和不支持的剧情，并保留原句位置', async () => {
  const { project, passage } = fixture();
  const sheet = createLinePerformance();
  const graph = blueprintFromPerformance(project, [{ kind: 'pause', seconds: .25 }], '灯光变化');
  graph.nodes = [];
  graph.links = [];
  project.blueprints.push(graph);
  putLineCue(sheet, addLineTrack(sheet, 'command').id, 0, { kind: 'blueprint', blueprintId: graph.id });
  passage.lines[0].actions.push(sheet);
  const original = structuredClone(project);
  const check = await checkGodotRelease(project, { resources: path.resolve('tests/no-release-sdk') });
  assert.equal(check.ready, false);
  assert.equal(check.engine, 'godot');
  assert.deepEqual(check.checks.filter(item => item.status === 'missing').map(item => item.id), ['godot', 'project', 'godotStory']);
  const issue = check.diagnostics.find(item => item.lineId === 'release_line' && item.code === 'release.godot.story');
  assert.match(issue?.message ?? '', /秒处.*蓝图.*入口/);
  assert.match(issue?.help ?? '', /剧情内容/);
  assert.doesNotMatch(JSON.stringify(check), /Ren.?Py/i);
  assert.deepEqual(project, original);
});

test('本句轨等待章节标题、非阻塞标题和界面显隐通过 Godot 发布的游戏内容检查', async () => {
  const { project, passage } = fixture();
  const sheet = createLinePerformance();
  putLineCue(sheet, addLineTrack(sheet, 'command').id, .5, { kind: 'chapter', title: '序章', subtitle: '', duration: 1, wait: true });
  passage.lines[0].actions = [sheet, { kind: 'hideInterface' }, { kind: 'chapter', title: '靠岸', subtitle: '', duration: 1, wait: false },
    { kind: 'pause', seconds: .5 }, { kind: 'showInterface' }];
  const check = await checkGodotRelease(project, { resources: path.resolve('tests/no-release-sdk') });
  assert.equal(check.checks.find(item => item.id === 'godotStory')?.status, 'ready', JSON.stringify(check.diagnostics));
});

test('旧脚本只保留时给出警告，剧情引用时仅报告一次对应的发布错误', async () => {
  const { project, passage } = fixture();
  const options = { resources: path.resolve('tests/no-release-sdk') };
  project.assets.push({ id: 'legacy_asset', name: '旧脚本', kind: 'script', path: 'scripts/legacy.rpy' });
  const unused = await checkGodotRelease(project, options);
  const code = 'release.godot.retiredScript';
  assert.deepEqual(unused.diagnostics.filter(issue => issue.code === code).map(issue => issue.severity), ['warning']);
  passage.lines[0].actions.push({ kind: 'unlock', assetId: 'legacy_asset' });
  const used = await checkGodotRelease(project, options);
  const issues = used.diagnostics.filter(issue => issue.code === code);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].severity, 'error');
  assert.equal(issues[0].assetId, 'legacy_asset');
  assert.equal(issues[0].lineId, 'release_line');
  assert.equal(used.checks.find(item => item.id === 'godotStory')?.status, 'missing');
});

test('发布诊断保留原始素材名称，不替换名称中的试玩字样', async () => {
  const { project, passage } = fixture();
  const name = '剧情试玩 · 傍晚';
  project.assets.push({ id: 'sunset', kind: 'image', name, path: 'assets/sunset.bmp' });
  passage.lines[0].actions.push({ kind: 'background', assetId: 'sunset', transition: 'none' });
  const check = await checkGodotRelease(project, { resources: path.resolve('tests/no-release-sdk') });
  const issue = check.diagnostics.find(item => item.assetId === 'sunset' && item.code === 'release.godot.story');
  assert.ok(issue);
  assert.ok(issue.message.includes(`「${name}」`));
  assert.equal(issue.lineId, 'release_line');
});

test('待选平台直接调用发布检查或导出时也必须选择平台，且不产生输出', async context => {
  const { project } = fixture();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-release-pending-'));
  context.after(() => fs.rm(root, { recursive: true, force: true }));
  const options = { resources: root, projectDir: root, outputDir: path.join(root, '发布') };
  const pending = projectSchema.parse({ ...project, exportSettings: { ...project.exportSettings, platform: null } });
  const check = await checkGodotRelease(pending, options);
  assert.equal(check.ready, false);
  assert.equal(check.platform, null);
  assert.deepEqual(check.checks, []);
  assert.match(check.diagnostics[0].message, /选择发布平台/);
  for (const outputDir of [options.outputDir, 'relative']) {
    const result = await exportGodotRelease({ ...options, project: pending, outputDir });
    assert.equal(result.ok, false);
    assert.deepEqual(result.diagnostics, check.diagnostics);
    assert.equal(result.outputPath, undefined);
  }
  assert.deepEqual(await fs.readdir(root), []);
});

test('发布拒绝相对输出路径和非法游戏名称', async () => {
  const { project } = fixture();
  const input = { project, resources: path.resolve('tests/no-release-sdk'), projectDir: os.tmpdir(), outputDir: 'relative' };
  assert.match((await exportGodotRelease(input)).diagnostics[0].message, /绝对路径/);
  project.exportSettings!.fileName = '../not-a-game';
  assert.ok((await checkGodotRelease(project, input)).diagnostics.some(issue => issue.message.includes('导出名称')));
});

test('缺少 Godot 时返回发布错误，保留已有成品和源工程', async context => {
  const { project } = fixture();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-release-missing-'));
  context.after(() => fs.rm(root, { recursive: true, force: true }));
  const previous = path.join(root, '已发布.pck');
  await fs.writeFile(previous, '原资源包');
  const before = structuredClone(project);
  const result = await exportGodotRelease({ project, resources: root, projectDir: root, outputDir: root });
  assert.equal(result.ok, false);
  assert.equal(result.outputPath, undefined);
  assert.match(result.log, /未找到 Godot/);
  assert.doesNotMatch(result.log, /Ren.?Py/i);
  assert.deepEqual(project, before);
  assert.deepEqual(await fs.readdir(root), ['已发布.pck']);
  assert.equal(await fs.readFile(previous, 'utf8'), '原资源包');
});

async function mediaFixture(context: TestContext) {
  const { project, passage } = fixture();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-release-media-'));
  context.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const projectDir = path.join(root, 'work');
  await fs.mkdir(path.join(projectDir, 'assets'), { recursive: true });
  const asset = { id: 'harbour', name: '黄昏的港口', kind: 'image' as const, path: 'assets/harbour.png' };
  project.assets.push(asset);
  passage.lines[0].actions.push({ kind: 'background', assetId: asset.id, transition: 'none' });
  const check = () => checkGodotRelease(project, { resources: path.resolve('tests/no-release-sdk'), projectDir });
  const bytes = PNG.sync.write(new PNG({ width: 1, height: 1 }));
  return { project, passage, asset, root, projectDir, file: path.join(projectDir, asset.path), bytes, check };
}

test('图标单独按素材身份检查，拒绝空文件、假 PNG、损坏与超大图片，修复后重查', async context => {
  const { project, projectDir, passage, asset, file, bytes, check } = await mediaFixture(context);
  passage.lines[0].actions = [];
  project.exportSettings!.iconAssetId = asset.id;
  const original = structuredClone(project);
  const problem = async () => {
    const result = await check();
    const issue = result.diagnostics.find(item => item.code === 'release.godot.icon');
    assert.ok(issue);
    assert.equal(issue.assetId, asset.id);
    assert.equal(issue.severity, 'error');
    assert.ok(!issue.message.includes(projectDir));
    assert.equal(result.checks.find(item => item.id === 'godotIcon')?.status, 'missing');
    return issue.message;
  };
  assert.match(await problem(), /找不到素材文件/);
  await fs.writeFile(file, '');
  assert.match(await problem(), /文件为空/);
  await fs.writeFile(file, '伪装的图片');
  assert.match(await problem(), /png 格式不符/);
  await fs.writeFile(file, bytes.subarray(0, 33));
  assert.match(await problem(), /无法解码 PNG/);
  const huge = Buffer.from(bytes);
  huge.writeUInt32BE(100000, 16);
  await fs.writeFile(file, huge);
  assert.match(await problem(), /4096 像素/);
  const ledger = path.join(projectDir, resourcePathLedger);
  await fs.mkdir(path.dirname(ledger), { recursive: true });
  await fs.writeFile(path.join(projectDir, 'assets/relocated.png'), bytes);
  await fs.writeFile(ledger, JSON.stringify({ version: 1, paths: {}, assets: { [asset.id]: { [asset.path]: 'assets/relocated.png' } } }));
  const fixed = await check();
  assert.equal(fixed.checks.find(item => item.id === 'godotIcon')?.status, 'ready');
  assert.ok(!fixed.diagnostics.some(item => item.code === 'release.godot.icon'));
  assert.deepEqual(project, original);
  assert.deepEqual(await fs.readFile(file), huge);
});

test('图标使用同一份受控素材读取，按当前设置渲染六种尺寸，正式读取时重新核对源文件', async context => {
  const { project, projectDir, asset, root, file, bytes } = await mediaFixture(context);
  const local = path.join(root, '独立的图标.png');
  project.assets.find(item => item.id === asset.id)!.externalPath = local;
  const settings = project.exportSettings!;
  settings.iconAssetId = asset.id;
  Object.assign(settings.windows, { iconScale: .5, iconX: .25, iconY: -.25 });
  const source = new PNG({ width: 1, height: 1 });
  source.data.set([255, 0, 0, 128]);
  await fs.writeFile(file, bytes);
  await fs.writeFile(local, PNG.sync.write(source));
  const prepare = () => prepareReleaseIcon(project, projectDir, settings, 'export');
  const transparent = (await prepare())?.icon;
  assert.ok(transparent);
  assert.deepEqual(transparent.images.map(image => PNG.sync.read(image).width), [16, 32, 48, 64, 128, 256]);
  for (const image of transparent.images) {
    const decoded = PNG.sync.read(image);
    assert.deepEqual([...decoded.data.subarray(0, 4)], [0, 0, 0, 0]);
    assert.deepEqual([...decoded.data.subarray(decoded.width * 2, decoded.width * 2 + 4)], [255, 0, 0, 128]);
  }
  settings.windows.iconBackgroundMode = 'solid';
  settings.windows.iconBackground = '#0000ff';
  const solid = (await prepare())?.icon;
  assert.ok(solid);
  assert.deepEqual(solid.windowImage, solid.images.at(-1));
  const windowIcon = PNG.sync.read(solid.windowImage);
  assert.deepEqual([...windowIcon.data.subarray(0, 4)], [0, 0, 255, 255]);
  assert.deepEqual([...windowIcon.data.subarray(512, 516)], [128, 0, 127, 255]);
  settings.platform = 'android';
  Object.assign(settings.android, { iconScale: .5, iconBackgroundMode: 'solid', iconBackground: '#00ff00' });
  const android = (await prepare())?.icon;
  assert.ok(android);
  assert.deepEqual([...PNG.sync.read(android.windowImage).data.subarray(0, 4)], [0, 255, 0, 255]);
  settings.platform = 'web';
  assert.deepEqual((await prepare())?.icon?.windowImage, solid.windowImage);
  settings.platform = 'windows';
  await fs.unlink(local);
  assert.match((await prepare())?.diagnostic?.message ?? '', /找不到素材文件/);
});

test('网络图标预检不弹窗，正式导出拒绝授权后不会回退到默认图标', async context => {
  const { project, projectDir, passage, asset, check } = await mediaFixture(context);
  passage.lines[0].actions = [];
  project.exportSettings!.iconAssetId = asset.id;
  project.assets.find(item => item.id === asset.id)!.externalFiles = { [asset.path]: '//test-share/icons/harbour.png' };
  let prompts = 0;
  context.after(configureNetworkAssetAccess(new NetworkAssetAccess({ confirm: async () => { prompts++; return false; } })));
  const deferred = await check();
  assert.equal(deferred.checks.find(item => item.id === 'godotIcon')?.status, 'info');
  assert.equal(prompts, 0);
  const denied = await prepareReleaseIcon(project, projectDir, project.exportSettings!, 'export');
  assert.equal(prompts, 1);
  assert.equal(denied?.icon, undefined);
  assert.match(denied?.diagnostic?.message ?? '', /未授权/);
});

test('单文件 PCK 首尾对齐，尾部记录可反向定位资源包，达到 4 GiB 时明确提示换格式', () => {
  for (const size of [128, 129, 132, 133, 137, 1024 * 1024]) {
    const { start, end, footer } = embeddedPackLayout(4097, size);
    assert.equal(start, 4104);
    assert.equal(end % 8, 0);
    assert.equal(start + size + footer.length, end);
    assert.equal(footer.subarray(-4).toString('ascii'), 'GDPC');
    assert.equal(end - 12 - Number(footer.readBigUInt64LE(footer.length - 12)), start);
  }
  const limit = 2 ** 32 - 4096 - 12;
  assert.equal(embeddedPackLayout(4096, limit - 8).end, 2 ** 32 - 8);
  assert.throws(() => embeddedPackLayout(4096, limit - 7), /4 GiB.*EXE .* PCK/);
});

function releasePack(version: '4.6.1' | '4.8') {
  const data = Buffer.alloc(216);
  data.write('GDPC');
  data.writeUInt32LE(version === '4.8' ? 4 : 3, 4);
  data.writeUInt32LE(4, 8);
  data.writeUInt32LE(version === '4.8' ? 8 : 6, 12);
  data.writeUInt32LE(version === '4.8' ? 0 : 1, 16);
  data.writeUInt32LE(2, 20);
  data.writeBigUInt64LE(128n, 24);
  data.writeBigUInt64LE(160n, 32);
  data.writeUInt32LE(1, 160);
  data.writeUInt32LE(12, 164);
  data.write('story.json', 168);
  data.writeBigUInt64LE(32n, 188);
  return data;
}

test('PCK 只接受对应打包器与模板的普通目录，拒绝版本混用、异常标志、越界和截断', async context => {
  const { root } = await mediaFixture(context);
  const pack = path.join(root, 'game.pck');
  const check = () => checkedPackSize(pack, 1);
  await fs.writeFile(pack, releasePack('4.6.1'));
  await assert.rejects(check(), /与发行模板.*不匹配/);
  await assert.rejects(checkedPackSize(pack, 1, '4.6.1'), /与发行模板.*不匹配/);
  const data = releasePack('4.8');
  await fs.writeFile(pack, data);
  assert.equal(await check(), data.length);
  assert.equal(await checkedPackSize(pack, 1, '4.8'), data.length);
  await assert.rejects(checkedPackSize(pack, 1, '4.6.1'), /与发行模板.*不匹配/);
  await assert.rejects(checkedPackSize(pack, 2), /清单不完整/);
  for (const [offset, value] of [[4, 3], [4, 5], [12, 6], [16, 1], [20, 3], [20, 6], [24, 96], [32, 127], [36, 1],
    [160, 2], [164, 0], [164, 10], [164, 16], [180, 1], [188, 33], [212, 1]]) {
    const invalid = Buffer.from(data);
    invalid.writeUInt32LE(value, offset);
    await fs.writeFile(pack, invalid);
    await assert.rejects(check(), /不匹配|清单不完整/);
  }
  await fs.writeFile(pack, data.subarray(0, -1));
  await assert.rejects(check(), /清单不完整/);
});

test('PCK 目录跨读取块时仍检查最后一项的大小和标志', async context => {
  const { root } = await mediaFixture(context);
  const pack = path.join(root, 'game.pck');
  const source = releasePack('4.8');
  const count = 1300;
  const data = Buffer.concat([source.subarray(0, 164), ...Array<Buffer>(count).fill(source.subarray(164))]);
  data.writeUInt32LE(count, 160);
  await fs.writeFile(pack, data);
  assert.equal(await checkedPackSize(pack, count), data.length);
  data.writeUInt32LE(2, data.length - 4);
  await fs.writeFile(pack, data);
  await assert.rejects(checkedPackSize(pack, count), /清单不完整/);
  await fs.writeFile(pack, data.subarray(0, -1));
  await assert.rejects(checkedPackSize(pack, count), /清单不完整/);
});

function windowsTemplateWithSymbols() {
  const data = Buffer.alloc(4096);
  const pe = 128, optional = pe + 24, sections = optional + 240, symbols = 3584;
  data.write('MZ');
  data.writeUInt32LE(pe, 0x3c);
  data.write('PE', pe);
  data.writeUInt16LE(0x8664, pe + 4);
  data.writeUInt16LE(5, pe + 6);
  data.writeUInt32LE(symbols, pe + 12);
  data.writeUInt32LE(3, pe + 16);
  data.writeUInt16LE(240, pe + 20);
  data.writeUInt16LE(0x20b, optional);
  data.writeUInt32LE(4096, optional + 32);
  data.writeUInt32LE(512, optional + 36);
  data.writeUInt32LE(6 * 4096, optional + 56);
  data.writeUInt32LE(3 * 4096, optional + 112 + 16);
  data.writeUInt32LE(4 * 4096, optional + 112 + 40);
  for (const [index, name] of ['.text', 'pck', '.rsrc', '.reloc', '/4'].entries()) {
    const offset = sections + index * 40;
    data.write(name, offset);
    data.writeUInt32LE(name === 'pck' ? 8 : 512, offset + 8);
    data.writeUInt32LE((index + 1) * 4096, offset + 12);
    data.writeUInt32LE(512, offset + 16);
    data.writeUInt32LE(1024 + index * 512, offset + 20);
    if (name === '/4') data.writeUInt32LE(0x42000040, offset + 36);
  }
  const resource = data.subarray(2048, 2560);
  for (const [index, id] of [16, 1, 1033].entries()) {
    const offset = index * 24;
    resource.writeUInt16LE(1, offset + 14);
    resource.writeUInt32LE(id, offset + 16);
    resource.writeUInt32LE(index === 2 ? 72 : 0x80000000 + offset + 24, offset + 20);
  }
  resource.writeUInt32LE(3 * 4096 + 88, 72);
  resource.writeUInt32LE(92, 76);
  const version = resource.subarray(88);
  version.writeUInt16LE(92);
  version.writeUInt16LE(52, 2);
  version.write('VS_VERSION_INFO', 6, 'utf16le');
  version.writeUInt32LE(0xfeef04bd, 40);
  version.writeUInt32LE(0x00040008, 48);
  for (const [index, section] of [1, 2, 5].entries()) data.writeUInt16LE(section, symbols + index * 18 + 12);
  data.writeUInt32LE(19, symbols + 54);
  data.write('.gnu_debuglink', symbols + 58);
  return { data, sections, symbols };
}

test('带调试链接的发行模板读取真实版本，嵌入 PCK 后符号仍指向原来的节', async context => {
  const { root } = await mediaFixture(context);
  const template = path.join(root, 'windows_release_x86_64.exe');
  const executable = path.join(root, 'game.exe'), pack = path.join(root, 'game.pck');
  const { data, sections, symbols } = windowsTemplateWithSymbols();
  for (const offset of [symbols + 58, symbols + 55, sections + 4 * 40 + 20, 2048 + 88 + 40]) {
    const damaged = Buffer.from(data);
    damaged[offset] ^= 0x40;
    await fs.writeFile(template, damaged);
    await assert.rejects(checkWindowsTemplate(template, false), /发行模板损坏/);
  }
  await fs.writeFile(template, data);
  await fs.writeFile(pack, releasePack('4.8'));
  const version = await checkWindowsTemplate(template, false);
  assert.equal(version, '4.8');
  await assert.rejects(checkWindowsTemplate(template, true), /发行模板损坏/);
  await writeWindowsRelease({ template, version, pack, executable, count: 1, embedded: true });
  const program = await fs.readFile(executable);
  assert.equal(program.toString('ascii', sections + 4 * 40, sections + 4 * 40 + 3), 'pck');
  assert.deepEqual([0, 1, 2].map(index => program.readInt16LE(symbols + index * 18 + 12)), [1, 5, 4]);
  assert.deepEqual(program.subarray(symbols + 54, data.length), data.subarray(symbols + 54));
  const expected = releasePack('4.8');
  assert.deepEqual(program.subarray(data.length, data.length + expected.length), expected);
  assert.deepEqual(await fs.readFile(template), data);
});

test('发行模板与 PCK 目录都校验实际内容，截断文件不会生成游戏', async context => {
  const { root } = await mediaFixture(context);
  const template = path.join(root, 'windows_release_x86_64.exe');
  const pack = path.join(root, 'game.pck'), executable = path.join(root, 'game.exe');
  const invalid = Buffer.alloc(4096);
  invalid.write('MZ');
  await fs.writeFile(template, invalid);
  await assert.rejects(checkWindowsTemplate(template, true), /发行模板损坏/);
  const truncated = releasePack('4.8').subarray(0, 164);
  truncated.writeUInt32LE(2, 160);
  await fs.writeFile(pack, truncated);
  await assert.rejects(writeWindowsRelease({ template, version: '4.8', pack, executable, count: 2, embedded: true }), /资源包格式或文件清单不完整/);
  await assert.rejects(fs.stat(executable), { code: 'ENOENT' });
  assert.deepEqual(await fs.readFile(template), invalid);
  assert.deepEqual(await fs.readFile(pack), truncated);
});

test('发布检查逐个打开实际引用的文件，一处素材只报一次，格式修复后原地重查', async context => {
  const { project, passage, asset, projectDir, file, bytes, check } = await mediaFixture(context);
  project.assets.push({ id: 'unused', name: '未使用', kind: 'image', path: 'assets/unused.png' },
    { id: 'voice', name: '问候', kind: 'audio', path: 'assets/hello.wav' });
  passage.lines.push({ id: 'next_line', text: '再次出现', voiceId: 'voice', actions: structuredClone(passage.lines[0].actions) });
  const voice = path.join(projectDir, 'assets/hello.wav');
  await fs.writeFile(voice, '');
  const before = structuredClone(project);
  const missing = await check();
  const issues = missing.diagnostics.filter(item => item.code === 'release.godot.media');
  assert.deepEqual(issues.map(item => [item.assetId, item.nodeId, item.lineId]), [[asset.id, passage.id, 'release_line'], ['voice', passage.id, 'next_line']]);
  assert.match(issues[0].message, /黄昏的港口.*找不到素材文件/);
  assert.match(issues[1].message, /问候.*文件为空/);
  assert.equal(missing.checks.find(item => item.id === 'godotMedia')?.status, 'missing');
  assert.equal(missing.checks.find(item => item.id === 'godotStory')?.status, 'ready');
  assert.equal(missing.ready, false);
  assert.ok(!JSON.stringify(issues).includes(projectDir));
  await fs.writeFile(file, Buffer.from([255, 216, 255, 224, 0, 16]));
  await fs.writeFile(voice, bytes);
  const wrong = (await check()).diagnostics.filter(item => item.code === 'release.godot.media');
  assert.match(wrong[0].message, /png 格式不符/);
  assert.match(wrong[1].message, /wav 格式不符/);
  await fs.writeFile(file, bytes);
  await fs.writeFile(voice, Buffer.from('RIFF0000WAVEfmt '));
  const fixed = await check();
  assert.deepEqual(fixed.checks.find(item => item.id === 'godotMedia'), { id: 'godotMedia', label: '素材文件', status: 'ready', detail: '已检查 2 个本地素材' });
  assert.ok(!fixed.diagnostics.some(item => item.code === 'release.godot.media'));
  assert.deepEqual(await fs.readdir(projectDir), ['assets']);
  assert.deepEqual(project, before);
});

test('发布检查保留片头步骤，忽略未接线的视频，作品未保存时不解析素材相对路径', async context => {
  const { project, file, bytes, check } = await mediaFixture(context);
  await fs.writeFile(file, bytes);
  project.assets.push({ id: 'intro_movie', name: '海上日出', kind: 'video', path: 'assets/intro.mp4' },
    { id: 'draft_movie', name: '备选片头', kind: 'video', path: 'assets/unused.webm' });
  addGameFlowStep(project, 'beforeTitle', { id: 'intro', kind: 'video', assetId: 'intro_movie' });
  const result = await check();
  const issues = result.diagnostics.filter(issue => issue.code === 'release.godot.media');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].assetId, 'intro_movie');
  assert.deepEqual(issues[0].gameFlow, { phase: 'beforeTitle', stepId: 'intro' });
  const unsaved = await checkGodotRelease(project, { resources: path.resolve('tests/no-release-sdk') });
  assert.ok(!unsaved.checks.some(item => item.id === 'godotMedia'));
});

test('发布检查遵循资源身份路径和本机外部引用，网络共享延至正式读取且不弹授权框', async context => {
  const { projectDir, project, asset, root, file, bytes, check } = await mediaFixture(context);
  const ledger = path.join(projectDir, resourcePathLedger);
  await fs.mkdir(path.dirname(ledger), { recursive: true });
  await fs.writeFile(file, '同名旧文件');
  await fs.writeFile(path.join(projectDir, 'assets/new.png'), bytes);
  await fs.writeFile(ledger, JSON.stringify({ version: 1, paths: {}, assets: { [asset.id]: { [asset.path]: 'assets/new.png' } } }));
  const status = async () => (await check()).checks.find(item => item.id === 'godotMedia');
  assert.equal((await status())?.status, 'ready');
  const local = path.join(root, 'outside.png');
  project.assets[0].externalPath = local;
  assert.equal((await status())?.status, 'missing');
  await fs.writeFile(local, bytes);
  assert.equal((await status())?.status, 'ready');
  let prompts = 0;
  context.after(configureNetworkAssetAccess(new NetworkAssetAccess({ confirm: async () => { prompts++; return false; } })));
  project.assets[0].externalFiles = { [asset.path]: '//test-share/frames/harbour.png' };
  const deferred = await status();
  assert.equal(prompts, 0);
  assert.equal(deferred?.status, 'info');
  assert.match(deferred?.detail ?? '', /1 个网络素材.*导出时/);
});

test('仅收藏页使用的图片与标题骨骼附件缺失提示降级，剧情必需图片仍阻止发布', async context => {
  const { projectDir, project, asset } = await mediaFixture(context);
  const template = projectSchema.parse(JSON.parse(await fs.readFile('resources/templates/aihong/project.vns.json', 'utf8')));
  const story = compileGodotStory(template, { flowStart: 'launch' }, 'release');
  const spine = template.assets.find(item => item.kind === 'spine' && story.book.title?.items.some(layer => layer.assetId === item.id));
  assert.ok(spine?.spine);
  for (const file of [spine.path, spine.spine.atlasPath]) {
    await fs.mkdir(path.dirname(path.join(projectDir, file)), { recursive: true });
    await fs.writeFile(path.join(projectDir, file), 'data');
  }
  story.media.clear();
  story.media.set(asset.id, { asset, extension: 'png', location: {}, galleryOnly: true });
  const optional = await checkReleaseMedia(template, projectDir, story);
  assert.equal(optional?.check.status, 'info');
  assert.ok(optional.diagnostics.every(issue => issue.severity === 'warning'));
  assert.ok(optional.diagnostics.some(issue => issue.assetId === asset.id && issue.code === 'release.godot.gallery'));
  assert.ok(optional.diagnostics.some(issue => issue.assetId === spine.id && issue.code === 'release.godot.title.spine' && issue.message.includes('找不到素材文件')));
  const required = await checkReleaseMedia(project, projectDir, compileGodotStory(project, { flowStart: 'launch' }, 'release'));
  assert.equal(required?.check.status, 'missing');
  assert.equal(required.diagnostics[0].severity, 'error');
});

test('正式导出不会覆盖同名文件，缺失素材不留下半份游戏', async context => {
  const { project, passage } = fixture();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-release-test-'));
  try {
    const input = { project, resources: path.resolve('resources'), projectDir: root, outputDir: root };
    const check = await checkGodotRelease(project, input);
    if (check.checks.some(item => item.id === 'godot' && item.status === 'missing')) return context.skip('本机未提供 Godot Windows 发行模板');
    assert.equal(check.ready, true, JSON.stringify(check.diagnostics));
    const original = path.join(root, project.exportSettings!.fileName);
    await fs.writeFile(original, '保留');
    const duplicate = await exportGodotRelease(input);
    assert.equal(duplicate.ok, false);
    assert.ok(duplicate.diagnostics.some(item => item.message.includes('同名')));
    project.exportSettings!.fileName = '新版本';
    project.exportSettings!.windows.format = 'exe';
    project.exportSettings!.iconAssetId = 'game_icon';
    project.assets.push({ id: 'game_icon', kind: 'image', name: '封面图标', path: 'assets/game-icon.png' });
    await fs.mkdir(path.join(root, 'assets'));
    const icon = path.join(root, 'assets/game-icon.png');
    const bytes = PNG.sync.write(new PNG({ width: 16, height: 16 }));
    await fs.writeFile(icon, bytes);
    assert.equal((await checkGodotRelease(project, input)).ready, true);
    await fs.writeFile(icon, bytes.subarray(0, 33));
    const changed = await exportGodotRelease(input);
    assert.equal(changed.ok, false);
    assert.ok(changed.diagnostics.some(item => item.code === 'release.godot.icon' && item.assetId === 'game_icon'));
    assert.equal(changed.outputPath, undefined);
    assert.deepEqual((await fs.readdir(root)).sort(), ['assets', path.basename(original)]);
    await fs.unlink(icon);
    await fs.rmdir(path.join(root, 'assets'));
    delete project.exportSettings!.iconAssetId;
    project.assets.pop();
    project.assets.push({ id: 'gone', kind: 'image', name: '失效的背景', path: 'assets/gone.png' });
    passage.lines[0].actions.push({ kind: 'background', assetId: 'gone', transition: 'none' });
    const beforeExport = await checkGodotRelease(project, input);
    assert.equal(beforeExport.ready, false);
    assert.ok(beforeExport.diagnostics.some(issue => issue.assetId === 'gone' && issue.lineId === 'release_line'));
    const missing = await exportGodotRelease(input);
    assert.equal(missing.ok, false);
    assert.ok(missing.diagnostics.some(item => item.assetId === 'gone'));
    assert.deepEqual(await fs.readdir(root), [path.basename(original)]);
    assert.equal(await fs.readFile(original, 'utf8'), '保留');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
