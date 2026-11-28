import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { editorPluginManifestFile, editorPluginManifestSchema, type EditorPluginManifest } from '../src/core/editor-plugin-schema';
import { createEditorPluginSource, editorPluginCacheKey, editorPluginFingerprint, EditorPluginLibrary, readEditorPluginFolder } from '../src/desktop/editor-plugin-library';
import { ExtensionLibrary } from '../src/desktop/extension-library';
import { ExtensionLibraryLocation } from '../src/desktop/extension-library-location';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const sourceCode = 'module.exports.run = () => ({ summary: "插件完成", changes: [] });\n';
function manifest(code = sourceCode, version = '1.0.0'): EditorPluginManifest {
  return editorPluginManifestSchema.parse({ formatVersion: 1, apiVersion: 1, id: 'test.editor-tools', name: '插件测试', version, author: '测试作者', description: '', entry: 'main.cjs', permissions: ['project.read'], commands: [{ id: 'run', name: '执行', description: '', fields: [] }], files: [{ path: 'main.cjs', sha256: digest(code) }] });
}
async function fixture(context: TestContext) {
  const parent = path.resolve(process.env.VNS_TEST_TEMP_ROOT ?? 'artifacts/editor-plugins-scale-2026-11-26/unit-temp', 'editor-plugin-library');
  await fs.mkdir(parent, { recursive: true });
  assert.equal((await fs.realpath(parent)).toLowerCase(), parent.toLowerCase());
  const directory = await fs.mkdtemp(path.join(parent, 'run-')), identity = await fs.lstat(directory);
  context.after(async () => {
    assert.equal(path.dirname(directory).toLowerCase(), parent.toLowerCase());
    assert.equal((await fs.realpath(directory)).toLowerCase(), directory.toLowerCase());
    const current = await fs.lstat(directory);
    assert.ok(current.isDirectory() && !current.isSymbolicLink());
    assert.equal(current.ino, identity.ino); assert.equal(current.dev, identity.dev);
    await fs.rm(directory, { recursive: true, force: false });
  });
  const source = path.join(directory, 'source'), cache = path.join(directory, 'cache'), settings = path.join(directory, 'profile/plugins.json');
  await fs.mkdir(source);
  const library = new EditorPluginLibrary(() => cache, settings);
  return { parent, directory, source, cache, settings, library };
}
async function writeSource(directory: string, code = sourceCode, metadata = manifest(code)) {
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, 'main.cjs'), code);
  await fs.writeFile(path.join(directory, editorPluginManifestFile), JSON.stringify(metadata));
  return metadata;
}

test('editor imports copy verified bytes without running code and preserve immutable versions', async context => {
  const { directory, source, library } = await fixture(context), marker = path.join(directory, 'executed.txt');
  const code = `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran');\n` + sourceCode;
  const metadata = await writeSource(source, code), imported = await library.importSource(source);
  assert.equal(imported.enabled, false);
  assert.equal(imported.fingerprint, editorPluginFingerprint(metadata));
  assert.equal(await fs.stat(marker).catch(() => undefined), undefined);
  assert.equal((await library.snapshot(metadata, imported.fingerprint)).files[0].bytes.toString(), code);
  await assert.rejects(library.loadVerified(metadata, imported.fingerprint), /尚未启用/);
  await fs.appendFile(path.join(source, 'main.cjs'), '\n');
  await assert.rejects(library.importSource(source), /文件已改变/);
  await assert.rejects(library.publishSource(source), /同一编辑器插件版本已有不同内容/);
  assert.equal((await library.importSource(imported.directory)).fingerprint, imported.fingerprint);
  assert.equal(await fs.stat(marker).catch(() => undefined), undefined);
});

test('editor enabling belongs to exact verified content and can be revoked after corruption', async context => {
  const { source, cache, settings, library } = await fixture(context);
  const metadata = await writeSource(source), imported = await library.importSource(source);
  assert.equal((await library.setEnabled(metadata, imported.fingerprint, true)).enabled, true);
  const restarted = new EditorPluginLibrary(() => cache, settings);
  assert.equal((await restarted.loadVerified(metadata, imported.fingerprint)).fingerprint, imported.fingerprint);
  await fs.appendFile(path.join(imported.directory, 'main.cjs'), '\n');
  const listed = await restarted.list();
  assert.equal(listed.length, 1); assert.equal(listed[0].enabled, false); assert.match(listed[0].problem!, /文件已改变/);
  await assert.rejects(restarted.loadVerified(metadata, imported.fingerprint), /文件已改变/);
  await assert.rejects(restarted.setEnabled(metadata, imported.fingerprint, true), /文件已改变/);
  assert.equal((await restarted.setEnabled(metadata, imported.fingerprint, false)).enabled, false);
  await fs.writeFile(path.join(imported.directory, 'main.cjs'), sourceCode);
  await assert.rejects(restarted.loadVerified(metadata, imported.fingerprint), /尚未启用/);
});

test('editor manifests changed in the cache cannot inherit old enabled fingerprints', async context => {
  const { source, library } = await fixture(context), metadata = await writeSource(source), imported = await library.importSource(source);
  await library.setEnabled(metadata, imported.fingerprint, true);
  const changed = { ...metadata, author: '改动后的作者' };
  await fs.writeFile(path.join(imported.directory, editorPluginManifestFile), JSON.stringify(changed));
  const listed = await library.list();
  assert.equal(listed[0].enabled, false); assert.match(listed[0].problem!, /此前启用的版本不同/);
  await assert.rejects(library.loadVerified(metadata, imported.fingerprint), /内容已改变/);
  await assert.rejects(library.snapshot(changed, imported.fingerprint), /指纹不一致/);
  await assert.rejects(library.setEnabled(changed, editorPluginFingerprint(changed), true), /同一编辑器插件版本已有不同内容/);
  await library.setEnabled(changed, editorPluginFingerprint(changed), false);
  await assert.rejects(library.setEnabled(changed, editorPluginFingerprint(changed), true), /同一编辑器插件版本已有不同内容/);
});

test('editor source publishing creates ready local versions without overwriting the developer source', async context => {
  const { directory, library } = await fixture(context), source = await createEditorPluginSource(directory);
  const manifestText = await fs.readFile(path.join(source, editorPluginManifestFile), 'utf8');
  await fs.appendFile(path.join(source, 'main.cjs'), '\n');
  const published = await library.publishSource(source);
  assert.equal(published.enabled, false);
  assert.equal(await fs.readFile(path.join(source, editorPluginManifestFile), 'utf8'), manifestText);
  assert.notEqual(published.manifest.files[0].sha256, JSON.parse(manifestText).files[0].sha256);
  assert.deepEqual(published.manifest.commands.map(command => command.id), ['statistics', 'import_text', 'prefix_names']);
  assert.equal((await readEditorPluginFolder(published.directory)).fingerprint, published.fingerprint);
  await assert.rejects(createEditorPluginSource(directory), /不会覆盖/);
  const entries = await fs.readdir(directory);
  assert.equal(entries.some(entry => entry.startsWith('.editor-plugin-')), false);
});

test('editor versions and all verified files participate in shared-library migration without executing code', async context => {
  const { directory, source, cache, settings } = await fixture(context);
  const location = new ExtensionLibraryLocation(path.join(directory, 'location.json'), cache, path.join(directory, 'bundled'));
  context.after(() => location.dispose());
  await location.initialize();
  const library = new EditorPluginLibrary(() => location.library.root, settings), metadata = await writeSource(source);
  metadata.files.push({ path: 'data/empty.txt', sha256: digest('') });
  await fs.mkdir(path.join(source, 'data')); await fs.writeFile(path.join(source, 'data/empty.txt'), '');
  await fs.writeFile(path.join(source, editorPluginManifestFile), JSON.stringify(metadata));
  const added = await library.importSource(source);
  await library.setEnabled(metadata, added.fingerprint, true);
  const before = await location.library.cacheSnapshot();
  assert.equal(before.versions, 1); assert.equal(before.files.length, 3);
  assert.equal(await location.library.cachedVersionCount(), 1);
  assert.deepEqual(await location.library.getProblems(), []);
  const target = path.join(directory, 'new-library');
  const preview = await location.preview(target);
  assert.equal(preview.canApply, true, preview.problems.join('\n'));
  await location.apply(preview.token);
  const after = await location.library.cacheSnapshot();
  assert.equal(after.contentFingerprint, before.contentFingerprint);
  assert.equal((await library.loadVerified(metadata, added.fingerprint)).directory, path.join(target, 'editor', editorPluginCacheKey(metadata)));
  assert.equal((await new ExtensionLibrary(cache, path.join(directory, 'bundled')).cacheSnapshot()).contentFingerprint, before.contentFingerprint);
});

test('broken editor cache manifests are visible and block silent partial migration', async context => {
  const { directory, source, cache, library } = await fixture(context), metadata = await writeSource(source), added = await library.importSource(source);
  await library.setEnabled(metadata, added.fingerprint, true);
  await fs.writeFile(path.join(added.directory, editorPluginManifestFile), '{invalid');
  const listed = await library.list();
  assert.equal(listed.length, 1); assert.equal(listed[0].enabled, false); assert.match(listed[0].problem!, /清单无效/);
  const extensions = new ExtensionLibrary(cache, path.join(directory, 'bundled'));
  assert.match((await extensions.getProblems()).map(problem => problem.message).join('\n'), /编辑器插件缓存清单无效/);
  await assert.rejects(extensions.cacheSnapshot(), /不能迁移/);
});

test('symlinked editor source roots are rejected before bytes are imported', async context => {
  const { directory, source, library } = await fixture(context);
  await writeSource(source);
  const linked = path.join(directory, 'linked');
  try { await fs.symlink(source, linked, process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (error) { if (['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) return context.skip('当前账户不能创建测试链接'); throw error; }
  await assert.rejects(library.importSource(linked), /路径不能经过链接/);
});
