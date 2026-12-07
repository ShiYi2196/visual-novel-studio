import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extensionCoverFile } from '../../src/core/extension-cover';
import { extensionManifestSchema } from '../../src/core/extension-state';
import { assetFiles, effectiveUiComponents, projectSchema, type Project, type UiComponent } from '../../src/core/model';
import { projectGraphs } from '../../src/core/project-resources';
import { resolveUiControllerPage } from '../../src/core/ui-controller-routes';
import { isRetiredBundledExtensionFolder } from '../../src/desktop/extension-library';
import { isRetiredTemplateFixture, retiredLocalTemplateDirectory, retiredTemplateFixtures, templateFixtureDirectory } from './retired-template-fixtures';
import { readSavedProjectSource } from './saved-project-data';

export const templates = [...retiredTemplateFixtures, 'studio-martial-growth', 'aihong'] as const;
export type Template = typeof templates[number];
export const skins = retiredTemplateFixtures;
export const presenterName = '对白呈现';
export const presenterFields = ['speaker', 'dialogue', 'stage_display'] as const;
export const projectFile = 'project.vns.json';
export type Fingerprints = Record<string, string>;
export type DesktopSkin = { project: string; sha256: string; template: string; sourceSha256: string; publishedSha256?: string };

export async function digest(file: string) {
  const hash = createHash('sha256'); for await (const bytes of createReadStream(file)) hash.update(bytes); return hash.digest('hex');
}

export function inside(root: string, ...segments: string[]) {
  const dest = path.resolve(root, ...segments), relative = path.relative(root, dest);
  assert.ok(relative && !relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative), dest); return dest;
}

export async function regular(file: string) {
  const info = await fs.lstat(file); assert.ok(!info.isSymbolicLink() && info.isFile(), file);
  assert.equal(path.relative(file, await fs.realpath(file)), '', file); return file;
}

export async function readProject(file: string) { return projectSchema.parse(JSON.parse(await fs.readFile(await regular(file), 'utf8'))); }

export async function readSavedComponentProject(file: string) { return projectSchema.parse((await readSavedProjectSource(file)).value); }

export async function newRun(kind: 'editor' | 'runtime') {
  assert.ok(!process.env.VNS_INSTALLED_EXE, '仅使用本轮源码构建。');
  const root = await fs.realpath(fileURLToPath(new URL('../..', import.meta.url))); assert.equal(path.relative(root, await fs.realpath('.')), '', '请从 editor 目录执行。');
  let parent = root;
  for (const name of ['artifacts', 'bundled-components-2026-11-27', kind]) {
    parent = inside(parent, name); await fs.mkdir(parent).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; });
    const info = await fs.lstat(parent); assert.ok(info.isDirectory() && !info.isSymbolicLink()); assert.equal(path.relative(parent, await fs.realpath(parent)), '');
  }
  const output = await fs.mkdtemp(inside(parent, 'run-')), scratch = inside(output, 'scratch'); await fs.mkdir(scratch);
  return { root, output, scratch, evidence: path.dirname(parent) };
}

export async function isolate(scratch: string) {
  const env = { APPDATA: inside(scratch, 'appdata'), LOCALAPPDATA: inside(scratch, 'localappdata'), TEMP: inside(scratch, 'temp'), TMP: inside(scratch, 'temp'), RENPY_PATH_TO_SAVES: inside(scratch, 'renpy-saves'), VNS_CONTENT_ROOT: inside(scratch, 'content'), VNS_USER_DATA: inside(scratch, 'profile') };
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  for (const dir of new Set([...Object.values(env), inside(env.VNS_CONTENT_ROOT, 'templates'), inside(env.VNS_CONTENT_ROOT, 'extensions')])) await fs.mkdir(dir, { recursive: true });
  Object.assign(process.env, env);
  return { env, restore() { for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } } };
}

export function stagedComponentTemplate(content: string, profiles: string, id: Template) {
  return isRetiredTemplateFixture(id) ? retiredLocalTemplateDirectory(inside(profiles, id, 'templates'), id) : inside(content, 'templates', id);
}

export async function stageContent(root: string, dest: string, profiles: string) {
  const source = inside(root, 'resources'), hashes: Fingerprints = {};
  const extensions = (await fs.readdir(inside(source, 'extensions'), { withFileTypes: true }))
    .filter(entry => entry.isDirectory() && !isRetiredBundledExtensionFolder(entry.name)).map(entry => entry.name).sort();
  const folders = [...templates.map(id => ({ key: 'templates/' + id, from: templateFixtureDirectory(root, id), to: stagedComponentTemplate(dest, profiles, id), extension: false })),
    ...extensions.map(id => ({ key: 'extensions/' + id, from: inside(source, 'extensions', id), to: inside(dest, 'extensions', id), extension: true }))];
  for (const folder of folders) {
    const copy = async (relative: string) => {
      const key = folder.key + '/' + relative.replaceAll('\\', '/');
      if (hashes[key]) return;
      const file = await regular(inside(folder.from, relative)), target = inside(folder.to, relative);
      await fs.mkdir(path.dirname(target), { recursive: true }); await fs.copyFile(file, target, fs.constants.COPYFILE_EXCL);
      hashes[key] = await digest(file); assert.equal(await digest(target), hashes[key]);
    };
    await copy(projectFile);
    if (folder.extension) {
      const manifestFile = 'extension.vns.json';
      await copy(manifestFile);
      const manifest = extensionManifestSchema.parse(JSON.parse(await fs.readFile(inside(folder.from, manifestFile), 'utf8')));
      const cover = extensionCoverFile(manifest);
      if (cover) await copy(cover.path);
    }
    const project = await readProject(inside(folder.from, projectFile));
    const assets = [...project.assets, ...(project.extensions?.installed.flatMap(pkg => pkg.resources.flatMap(item => item.kind === 'asset' ? [item.baseline] : [])) ?? [])];
    for (const asset of assets) {
      assert.ok(!asset.externalPath && !Object.keys(asset.externalFiles ?? {}).length, '样品必须使用离线内置素材：' + asset.id);
      for (const relative of assetFiles(asset)) await copy(relative);
    }
  }
  return hashes;
}

export async function verifySources(root: string, hashes: Fingerprints) {
  for (const [relative, expected] of Object.entries(hashes)) {
    const [kind, id, ...parts] = relative.split('/');
    const file = await regular(kind === 'templates' ? inside(templateFixtureDirectory(root, id), ...parts) : inside(root, 'resources', relative));
    assert.equal(await digest(file), expected, relative);
  }
}

export function confirmObjects(project: Project) {
  const scopes: UiComponent[][] = [project.ui.components, ...project.ui.customPages.map(page => page.components), ...(project.ui.instances ?? []).map(instance => instance.components)];
  for (const scope of scopes) assert.deepEqual(scope.filter(part => !part.objectId && !part.objectRoot).map(part => part.id), [], '模板仍有未组合的旧控件');
  const parts = effectiveUiComponents(project.ui); assert.ok(parts.some(part => part.objectRoot) && parts.some(part => part.objectId));
  for (const member of parts.filter(part => part.objectId)) assert.ok(parts.some(owner => owner.objectRoot && owner.id === member.objectId && owner.page === member.page), member.id);
  return parts;
}

export function pageParts(project: Project, page: UiComponent['page']) {
  const raw = effectiveUiComponents(project.ui).filter(part => part.page === page);
  const resolved = resolveUiControllerPage(project, raw, 'ui:' + page); assert.deepEqual(resolved.problems, []); return resolved.components;
}

export function inputAction(project: Project, page: UiComponent['page'], action: UiComponent['action']) {
  const parts = pageParts(project, page), target = parts.find(part => part.objectId && part.kind === 'button' && part.action === action);
  assert.ok(target?.objectId, `${page} 必须使用已挂载的 ${action} 点击组件`); return target;
}

export function presenterInstance(project: Project) {
  const graphs = projectGraphs(project), parts = effectiveUiComponents(project.ui).filter(part => part.page === 'say');
  const instances = parts.flatMap(part => (part.scriptBehaviors ?? []).flatMap(instance => {
    const graph = graphs.find(entry => entry.id === instance.graphId && entry.name === presenterName); return graph ? [{ host: part.id, instance, graph }] : [];
  }));
  assert.equal(instances.length, 1, '每种外观必须实际挂载同一份对白呈现定义。');
  const found = instances[0], { graph, instance } = found;
  assert.ok(parts.find(part => part.id === found.host)?.objectRoot); assert.equal(instance.definition, true); assert.equal(instance.sourceId, undefined);
  assert.equal(graph.kind, 'function'); assert.equal(graph.script, undefined); assert.equal(graph.native, undefined);
  assert.deepEqual(graph.nodes, []); assert.deepEqual(graph.links, []); assert.deepEqual(graph.exposedOutputs, []);
  assert.deepEqual(graph.exposedInputs.map(pin => pin.id).sort(), [...presenterFields].sort());
  for (const pin of graph.exposedInputs) {
    assert.equal(pin.direction, 'input'); assert.equal(pin.dataType, 'component'); assert.equal(pin.required, false);
    assert.ok(pin.defaultValue === undefined || pin.defaultValue === '', `${pin.name} 不应把本地目标保存到组件定义中。`);
  }
  assert.deepEqual(graph.componentDefinition, { version: 2, targets: { speaker: 'text', dialogue: 'text', stage_display: 'stageDisplay' },
    routes: { speaker: { kind: 'text', binding: 'speaker' }, dialogue: { kind: 'text', binding: 'dialogue' }, stage_display: { kind: 'stageDisplay' } } });
  for (const [id, input] of Object.entries(instance.inputs)) {
    assert.ok(presenterFields.some(field => field === id)); assert.ok(input.source === 'component');
    const target = parts.find(part => part.id === input.componentId); assert.ok(target?.objectId && !target.objectRoot, `页面联动字段 ${id} 缺少同页组件。`);
    assert.ok(id === 'stage_display' ? target.kind === 'panel' && !!target.stageDisplay : target.kind === 'text' && !target.binding, `字段 ${id} 需要独立的同页显示组件。`);
  }
  return found;
}

export async function stageSnapshotAssets(source: string, desktop: Project, dest: string) {
  const original = await readProject(inside(source, projectFile));
  for (const asset of desktop.assets) {
    const originalAsset = original.assets.find(candidate => candidate.id === asset.id); assert.ok(originalAsset, asset.id);
    assert.ok(!asset.externalPath && !Object.keys(asset.externalFiles ?? {}).length && !originalAsset.externalPath && !Object.keys(originalAsset.externalFiles ?? {}).length);
    const before = assetFiles(originalAsset), after = assetFiles(asset); assert.equal(before.length, after.length);
    for (const [index, relative] of after.entries()) {
      const from = await regular(inside(source, before[index])), to = inside(dest, relative); await fs.mkdir(path.dirname(to), { recursive: true });
      try { await fs.copyFile(from, to, fs.constants.COPYFILE_EXCL); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      assert.equal(await digest(await regular(to)), await digest(from));
    }
  }
}
