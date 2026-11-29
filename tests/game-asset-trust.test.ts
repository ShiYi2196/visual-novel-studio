import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { gameAssetPolicy } from '../src/core/game-asset-policy';
import { createProject, type Asset } from '../src/core/model';
import { configureProjectCodeConfirmation, configureRuntimeExtensionLibrary, RuntimeExtensionLibrary, type ProjectCodeRequest } from '../src/desktop/runtime-extension-library';
import { androidAssets } from '../src/runtime/android-assets';
import { copyGameAssets, planGameAssets, retainGameAssetTrust, verifyCompiledGameAssets, verifyGameAssetTrust } from '../src/runtime/game-asset-copy';
import { buildProject } from '../src/runtime/service';
import { preserveCompiledGame, stageReleaseBaseline } from '../src/runtime/release-baseline';
import { trustedReleaseBaselineDirectory } from '../src/desktop/runtime-extension-library';

const sha256 = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const first = '# inert content A\n', second = '# inert content B\n';
const local = (name: string, relative: string, kind: Asset['kind'] = 'image'): Asset => ({ id: name, name, path: relative, kind });

async function fixture(context: TestContext) {
  const parent = path.resolve(process.env.VNS_TEST_TEMP_ROOT ?? 'artifacts/code-review-fixes-2026-11-29');
  await fs.mkdir(parent, { recursive: true });
  assert.equal(path.relative(parent, await fs.realpath(parent)), '');
  const root = await fs.mkdtemp(path.join(parent, 'asset-trust-')), owner = await fs.lstat(root);
  context.after(async () => {
    assert.equal(path.relative(parent, path.dirname(root)), '');
    assert.equal(path.relative(root, await fs.realpath(root)), '');
    const current = await fs.lstat(root);
    assert.ok(current.isDirectory() && !current.isSymbolicLink() && current.ino === owner.ino && current.dev === owner.dev);
    await fs.rm(root, { recursive: true, force: false });
  });
  const directory = path.join(root, 'project'), output = path.join(root, 'build'), game = path.join(output, 'game'), trust = path.join(root, 'profile', 'trust.json');
  await fs.mkdir(directory);
  context.after(configureRuntimeExtensionLibrary(new RuntimeExtensionLibrary(() => path.join(root, 'extensions'), trust)));
  const write = async (relative: string, data: string | Buffer) => {
    const target = path.join(directory, relative); await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, data); return target;
  };
  return { root, directory, output, game, trust, write, project: createProject('素材指纹隔离测试') };
}

test('旧版脚本和非脚本分类共用指纹，拒绝后试玩构建既不复制也不调用 SDK', async context => {
  const { directory, root, output, game, trust, write, project } = await fixture(context);
  project.assets = [local('old_script', 'scripts/local.rpy', 'script'), local('other_kind', 'assets/extra.RPY')];
  for (const asset of project.assets) await write(asset.path, first);
  let prompt: ProjectCodeRequest | undefined;
  context.after(configureProjectCodeConfirmation(async entry => { prompt = entry; return false; }));
  const result = await buildProject({ project, projectDir: directory, outputDir: output, sdkRoot: path.join(root, 'no-sdk'), development: true });
  assert.equal(result.ok, false); assert.match(result.diagnostics.map(entry => entry.message).join('\n'), /未信任.*原生代码指纹/);
  assert.deepEqual(prompt?.files.map(entry => entry.destination), ['assets/extra.RPY', 'scripts/local.rpy']);
  for (const asset of project.assets) await assert.rejects(fs.access(path.join(game, asset.path)), { code: 'ENOENT' });
  await assert.rejects(fs.access(trust), { code: 'ENOENT' });
});

test('桌面试玩和导出不复用已经存在的游戏目录', async context => {
  const { root, directory, output, game, project } = await fixture(context);
  const old = path.join(game, 'custom-resource', 'old.rpy');
  await fs.mkdir(path.dirname(old), { recursive: true }); await fs.writeFile(old, first);
  const result = await buildProject({ project, projectDir: directory, outputDir: output, sdkRoot: path.join(root, 'no-sdk'), freshGame: true });
  assert.equal(result.ok, false); assert.match(result.diagnostics[0].message, /临时游戏目录已存在/);
  assert.equal(await fs.readFile(old, 'utf8'), first);
});

test('素材信任绑定来源、真实字节和最终路径；确认时源被改换仍只复制已批准快照', async context => {
  const { directory, game, trust, project, write } = await fixture(context);
  const relative = 'assets/示例.png', source = await write('sources/local.rpy', first);
  project.assets = [{ ...local('picture', relative), externalPath: source }];
  const asked: ProjectCodeRequest[] = [];
  context.after(configureProjectCodeConfirmation(async request => {
    asked.push(request);
    if (asked.length === 1) await fs.writeFile(source, second);
    return true;
  }));
  const trusted = await planGameAssets(project, directory, { windows: true });
  assert.equal(asked[0].files[0].sha256, sha256(first));
  assert.equal(asked[0].files[0].destination, relative);
  await copyGameAssets(trusted, game); assert.equal(await fs.readFile(path.join(game, relative), 'utf8'), first);
  await verifyGameAssetTrust(game, trusted.code);
  const changed = await planGameAssets(project, directory, { windows: true });
  assert.equal(asked.length, 2); assert.notEqual(changed.code?.fingerprint, trusted.code?.fingerprint);
  await planGameAssets(project, directory, { windows: true }); assert.equal(asked.length, 2);
  const redirected = await planGameAssets(project, directory, { windows: true, aliases: [{ source: relative, destination: 'assets/second.png' }] });
  assert.equal(asked.length, 3); assert.notEqual(redirected.code?.fingerprint, changed.code?.fingerprint);
  project.assets[0].externalPath = await write('sources/second.rpy', second);
  await planGameAssets(project, directory, { windows: true }); assert.equal(asked.length, 4);
  await fs.writeFile(path.join(game, relative), second);
  await assert.rejects(verifyGameAssetTrust(game, trusted.code), /构建后的原生代码已改变/);
  await fs.writeFile(trust, JSON.stringify({ formatVersion: 1, fingerprints: [] }));
  await assert.rejects(verifyGameAssetTrust(game, trusted.code), /尚未在本机信任/);
});

test('按配套文件、真实来源与 Android 最终路径核对；安卓或不支持格式不请求权限', async context => {
  const { project, directory, write } = await fixture(context);
  const root = 'assets/组', primary = `${root}/body.json`, atlas = `${root}/body.atlas`, page = `${root}/cover.png`;
  const source = await write('sources/companion.py', first);
  const grouped: Asset = { ...local('skeleton', primary, 'spine'), externalFiles: { [page]: source }, spine: { version: '4.2', atlasPath: atlas, pages: [{ name: 'page', path: page, width: 1, height: 1 }], skins: [], animations: [], bounds: { x: 0, y: 0, width: 1, height: 1 } } };
  project.assets = [grouped]; await write(primary, '{}'); await write(atlas, 'page');
  let prompts = 0;
  context.after(configureProjectCodeConfirmation(async () => { prompts++; return false; }));
  await assert.rejects(planGameAssets(project, directory, { windows: false, aliases: androidAssets(project).files }), /Android/);
  assert.equal(prompts, 0);
  await assert.rejects(planGameAssets(project, directory, { windows: true }), /未信任/); assert.equal(prompts, 1);
  grouped.externalFiles![page] = await write('sources/unsupported.bin', first);
  await assert.rejects(planGameAssets(project, directory, { windows: true }), /不支持此文件格式/); assert.equal(prompts, 1);
  grouped.externalFiles![page] = await write('sources/ordinary.png', 'data');
  const ordinary = await planGameAssets(project, directory, { windows: false, aliases: androidAssets(project).files });
  assert.equal(ordinary.files.length, 3); assert.equal(ordinary.code, undefined); assert.equal(prompts, 1);
});

test('重新核对已编译原生脚本产物，不把不同构建目录或内容当作已获信任', async context => {
  const { project, directory, game, write } = await fixture(context);
  project.assets = [local('native', 'assets/native.rpy')]; await write(project.assets[0].path, first);
  context.after(configureProjectCodeConfirmation(async () => true));
  const plan = await planGameAssets(project, directory, { windows: true }); await copyGameAssets(plan, game);
  const product = path.join(game, 'assets/native.rpyc'), result = { ok: true, diagnostics: [], log: '' };
  await fs.writeFile(product, 'isolated proof data'); await retainGameAssetTrust(result, game, plan.code);
  await verifyCompiledGameAssets(game, result);
  await assert.rejects(verifyCompiledGameAssets(path.join(game, 'different'), result), /游戏目录不一致/);
  await fs.writeFile(product, 'different proof data'); await assert.rejects(verifyCompiledGameAssets(game, result), /编译产物已改变/);
});

test('即使登记路径与外部别名都是媒体后缀，真实文件的原生后缀仍须确认', async context => {
  const { project, directory, write } = await fixture(context);
  const actual = await write('original/native.rpy', first), alias = await write('original/photo.png', 'alias placeholder');
  project.assets = [{ ...local('alias', 'assets/photo.png'), externalPath: alias }];
  const realpath = fs.realpath.bind(fs);
  context.mock.method(fs, 'realpath', (target: string) => target === alias ? Promise.resolve(actual) : realpath(target));
  let source: string | undefined;
  context.after(configureProjectCodeConfirmation(async details => { source = details.files[0].source; return false; }));
  await assert.rejects(planGameAssets(project, directory, { windows: true }), /未信任/); assert.equal(source, actual);
});

test('纯路径校验拒绝可执行二进制、预编译脚本、保留目录和 Windows 路径别名', () => {
  for (const dest of ['assets/file.rpyc', 'assets/file.exe', 'assets/file.ps1', 'python-packages/data.json', 'VNS-RUNTIME-CODE/module.py', 'assets/folder./file.rpy', 'assets/CON.rpy', 'assets/file.rpy:note.png', 'story.rpy']) assert.ok(gameAssetPolicy(dest, []).problem, dest);
  assert.deepEqual(gameAssetPolicy('assets/main.png', ['C:/project/source.PY']), { code: true });
  assert.deepEqual(gameAssetPolicy('assets/main.png', ['C:/project/source.png']), { code: false });
});

test('可移植旧基线不能绕过指纹，嵌套脚本不随基线载入，本机生成记录优先', async context => {
  const { root, project, directory, game, output } = await fixture(context);
  const portable = path.join(directory, 'release-baseline'), oldGame = path.join(root, 'old-game');
  await fs.mkdir(path.join(portable, 'scripts'), { recursive: true });
  await fs.writeFile(path.join(portable, 'story.rpyc'), 'fixture-one');
  await fs.writeFile(path.join(portable, 'scripts', 'extra.rpyc'), 'not eligible');
  const asks: ProjectCodeRequest[] = [];
  context.after(configureProjectCodeConfirmation(async details => { asks.push(details); return asks.length !== 1; }));
  await assert.rejects(stageReleaseBaseline(project, directory, portable, oldGame), /未信任/);
  await assert.rejects(fs.access(oldGame), { code: 'ENOENT' });
  await stageReleaseBaseline(project, directory, portable, oldGame);
  assert.equal(asks[1].target, 'old-game'); assert.deepEqual(asks[1].files.map(file => file.destination), ['story.rpyc']);
  assert.deepEqual(await fs.readdir(oldGame), ['story.rpyc']);
  await fs.writeFile(path.join(portable, 'story.rpyc'), 'fixture-two'); await stageReleaseBaseline(project, directory, portable, oldGame);
  assert.equal(asks.length, 3); assert.notEqual(asks[1].fingerprint, asks[2].fingerprint);
  await fs.mkdir(game, { recursive: true }); await fs.writeFile(path.join(game, 'story.rpyc'), 'local build fixture');
  await preserveCompiledGame(output, portable, trustedReleaseBaselineDirectory(project.id, directory));
  await fs.writeFile(path.join(portable, 'story.rpyc'), 'externally modified fixture');
  await stageReleaseBaseline(project, directory, portable, oldGame);
  assert.equal(asks.length, 3); assert.equal(await fs.readFile(path.join(oldGame, 'story.rpyc'), 'utf8'), 'local build fixture');
});
