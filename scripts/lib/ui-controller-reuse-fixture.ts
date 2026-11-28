import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assetFiles, createProject, projectSchema, type Project, type UiComponent, type UiPrefab } from '../../src/core/model';
import { requireProjectFormat, uiControllerReuseProjectFormat } from '../../src/core/project-format';
import { uiControllerSlotSource, type UiControllerRoute, type UiControllerSlotSource } from '../../src/core/ui-controller-schema';
import { readExtensionAssetFile } from '../../src/desktop/extension-export';
import { parseProject } from '../../src/desktop/project-store';
import { uiObjectsDigest } from './ui-objects-fixture';

export const reuseSkins = {
  aihong: { name: '哀鸿', file: 'resources/templates/aihong/project.vns.json',
    background: 'ai_dialogue_background', speaker: 'ai_dialogue_speaker', dialogue: 'ai_dialogue_text', history: 'ai_dialogue_history', nextX: .76 },
  hungry_lamb: { name: '饿殍', file: '../示例作品/饿殍·城外歇脚（原版界面对照）/project.vns.json',
    background: 'hl_say_backdrop', speaker: 'hl_say_speaker', dialogue: 'hl_say_body', history: 'hl_say_history', nextX: .07 },
} as const;
export type ReuseSkin = keyof typeof reuseSkins;
export const skinKeys: ReuseSkin[] = ['aihong', 'hungry_lamb'];
export const reusePackage = { id: 'qa.dialogue-presenter', name: '对白接线示例', version: '1.0.0', author: '本地验收', license: 'CC0-1.0' };
export const reusePrefabName = '对白逻辑（不含外观）';
export const reuseActor = { name: '渡船人', id: 'reuse_actor' };
export const reuseLines = [
  { id: 'reuse_line_spoken', speakerId: reuseActor.id, text: '船靠岸了。', actions: [] },
  { id: 'reuse_line_narrated', text: '水面映出了灯影。', actions: [] },
  { id: 'reuse_line_return', speakerId: reuseActor.id, text: '把缆绳递给我。', actions: [] },
];
export const authorIds = { owner: 'reuse_author_controller', speaker: 'reuse_author_speaker', dialogue: 'reuse_author_dialogue', next: 'reuse_author_next' };
export const reuseSlots: UiControllerSlotSource[] = [{ kind: 'text', binding: 'speaker' }, { kind: 'text', binding: 'dialogue' }, { kind: 'action', action: 'advanceDialogue' }];
export function skinIds(key: ReuseSkin) {
  return { ...reuseSkins[key], next: `reuse_${key}_next`, start: `reuse_${key}_start`, guard: `reuse_${key}_guard` };
}

export function reuseObject(project: Project, id: string) {
  const object = project.ui.components.find(component => component.id === id);
  assert.ok(object, id); return object;
}

export function targetRoutes(ids: Pick<typeof authorIds, 'speaker' | 'dialogue' | 'next'>): UiControllerRoute[] {
  return [{ kind: 'text', binding: 'speaker', targetId: ids.speaker }, { kind: 'text', binding: 'dialogue', targetId: ids.dialogue }, { kind: 'action', action: 'advanceDialogue', targetId: ids.next }];
}

export function assertPurePresenter(prefab: UiPrefab | undefined): asserts prefab is UiPrefab {
  assert.ok(prefab?.controllerOnly); assert.equal(prefab.name, reusePrefabName);
  assert.equal(prefab.components.length, 1); assert.deepEqual([prefab.bindings, prefab.exposed, prefab.graphs, prefab.animations], [[], [], [], []]);
  const [owner] = prefab.components;
  assert.equal(owner.id, prefab.rootId); assert.equal(owner.objectRoot, true); assert.equal(owner.kind, 'panel');
  assert.deepEqual(owner.controller, { version: 1, routes: [], openSlots: reuseSlots });
  assert.equal(owner.text, ''); assert.equal(owner.assetId, undefined); assert.equal(owner.style, undefined);
  for (const id of Object.values(authorIds)) assert.ok(!JSON.stringify(prefab).includes(id), '不能携带作者工程的目标：' + id);
}

function story(name: string, id: string) {
  const project = createProject(name);
  Object.assign(project, { id, width: 1920, height: 1080, entryId: 'reuse_start',
    resourceSettings: { importMode: 'copy', directory: 'assets', syncFolders: false },
    playerDefaults: { textSpeed: 0, fullscreen: false, windowSize: '1280x720' },
    chapters: [{ id: 'reuse_chapter', name: '渡口' }], scenes: [{ id: 'reuse_scene', chapterId: 'reuse_chapter', name: '靠岸' }],
    characters: [{ ...reuseActor, color: '#f4e8cd', expressions: [] }],
    nodes: [{ kind: 'start', id: 'reuse_start', sceneId: 'reuse_scene', name: '开始', x: 40, y: 120, next: 'reuse_passage' },
      { kind: 'passage', id: 'reuse_passage', sceneId: 'reuse_scene', name: '渡口', x: 300, y: 120, lines: structuredClone(reuseLines), next: 'reuse_end' },
      { kind: 'end', id: 'reuse_end', sceneId: 'reuse_scene', name: '返回标题', x: 580, y: 120 }],
  });
  project.ui.pages = { say: { layout: 'custom', showQuickMenu: false }, main: { layout: 'custom' } };
  return project;
}

function button(id: string, name: string, x: number, y: number): UiComponent {
  return { id, kind: 'button', page: 'say', name, text: name, x, y, width: .13, height: .059, layer: 4 };
}

export function createReuseAuthor() {
  const project = story('对白逻辑作者', 'reuse_author');
  delete project.ui.pages!.main;
  const label = (id: string, name: string, y: number): UiComponent => ({ id, name, text: '', page: 'say', kind: 'text', x: .16, y, width: .56, height: .1 });
  const owner: UiComponent = { id: authorIds.owner, kind: 'panel', page: 'say', name: '作者的对白控制器', text: '', x: .12, y: .12, width: .25, height: .1,
    objectRoot: true, controller: { version: 1, routes: targetRoutes(authorIds) } };
  project.ui.components = [owner, label(authorIds.speaker, '作者姓名框', .6), label(authorIds.dialogue, '作者台词框', .72), button(authorIds.next, '作者继续键', .78, .6)];
  requireProjectFormat(project, uiControllerReuseProjectFormat);
  return projectSchema.parse(project);
}

export async function createSkin(key: ReuseSkin, root: string, destination: string) {
  const spec = skinIds(key), source = path.resolve(root, spec.file), sourceRoot = path.dirname(source);
  assert.equal(path.relative(source, await fs.realpath(source)), '', '模板工程不得经过重解析点。');
  const bytes = await fs.readFile(source), original = parseProject(JSON.parse(bytes.toString('utf8'))).project;
  assert.deepEqual([original.width, original.height], [1920, 1080]);
  const project = story(spec.name + '布局 · 同一对白逻辑', 'reuse_skin_' + key);
  const pieces = [spec.background, spec.speaker, spec.dialogue, spec.history].map(id => structuredClone(reuseObject(original, id)));
  assert.deepEqual(pieces.map(component => [component.kind, component.page]), [['image', 'say'], ['text', 'say'], ['text', 'say'], ['button', 'say']]);
  assert.equal(pieces[1].binding, 'speaker'); assert.equal(pieces[2].binding, 'dialogue'); assert.equal(pieces[3].action, 'history');
  delete pieces[1].binding; delete pieces[2].binding;
  project.ui.components = [...pieces, button(spec.next, '继续对白', spec.nextX, .64),
    { ...button(spec.start, '进入渡口', .22, .48), page: 'main', action: 'start' },
    { id: spec.guard, name: pieces[2].name ?? '台词正文', text: '仅标题页的文字', kind: 'text', page: 'main', x: .12, y: .26, width: .4, height: .16 }];
  project.ui.pages!.say = structuredClone(original.ui.pages!.say);
  const skinStates = ['idle', 'hover', 'pressed', 'selected', 'disabled'] as const;
  const ids = new Set(pieces.flatMap(component => [component.assetId, component.style?.fontAssetId, component.clickSoundId, component.hoverSoundId,
    ...skinStates.map(state => component.skin?.[state])]).filter((id): id is string => !!id));
  const sources: { relative: string; sha256: string }[] = [{ relative: 'project.vns.json', sha256: createHash('sha256').update(bytes).digest('hex') }];
  for (const id of ids) {
    const asset = original.assets.find(item => item.id === id);
    assert.ok(asset && !asset.externalPath && !Object.keys(asset.externalFiles ?? {}).length, '验收不读取外链素材：' + id);
    project.assets.push(structuredClone(asset));
    for (const relative of assetFiles(asset)) {
      assert.ok(!path.isAbsolute(relative) && !relative.split(/[\\/]/).some(part => part === '..') && relative.startsWith('assets/'), relative);
      const data = await readExtensionAssetFile(sourceRoot, asset, relative), file = path.join(destination, relative);
      await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data, { flag: 'wx' });
      sources.push({ relative, sha256: createHash('sha256').update(data).digest('hex') });
    }
  }
  return { project: projectSchema.parse(project), sources };
}

export async function verifyReadonlySources(root: string, key: ReuseSkin, entries: { relative: string; sha256: string }[]) {
  const source = path.dirname(path.resolve(root, reuseSkins[key].file));
  for (const entry of entries) assert.equal(await uiObjectsDigest(path.join(source, entry.relative)), entry.sha256, '模板或其素材被改写：' + entry.relative);
}

export function verifyReuseConnections(project: Project, key: ReuseSkin, owner: string, connected: boolean) {
  const spec = skinIds(key), controller = reuseObject(project, owner).controller, routes = targetRoutes(spec);
  assert.ok(controller); assert.equal(project.schemaVersion, uiControllerReuseProjectFormat);
  assert.deepEqual([...controller.routes].sort((left, right) => left.targetId.localeCompare(right.targetId)),
    routes.slice(0, connected ? 3 : 2).sort((left, right) => left.targetId.localeCompare(right.targetId)));
  assert.deepEqual(controller.openSlots ?? [], connected ? [] : [uiControllerSlotSource(routes[2])]);
  const instance = project.ui.prefabInstances?.find(item => item.rootId === owner);
  assert.ok(instance); assert.equal(instance.pageId, 'ui:say'); assertPurePresenter(instance.baseline);
  assertPurePresenter(project.ui.prefabs?.find(item => item.id === instance.prefabId));
  const installation = project.extensions?.installed.find(item => item.manifest.id === reusePackage.id);
  assert.ok(installation?.resources.some(resource => resource.kind === 'prefab' && resource.projectId === instance.prefabId));
  assert.equal(reuseObject(project, spec.next).action, undefined); assert.equal(reuseObject(project, spec.start).action, 'start');
  assert.equal(reuseObject(project, spec.history).action, 'history'); assert.equal(reuseObject(project, spec.speaker).binding, undefined);
  assert.equal(reuseObject(project, spec.dialogue).binding, undefined); assert.equal(reuseObject(project, spec.guard).binding, undefined);
  return instance;
}

export async function reuseRun(suite: 'dual-skin-editor' | 'dual-skin-runtime') {
  assert.ok(!process.env.VNS_INSTALLED_EXE, '请使用本轮构建开发版。');
  const root = await fs.realpath(fileURLToPath(new URL('../..', import.meta.url)));
  assert.equal(path.relative(root, await fs.realpath('.')), '', '请在 editor 目录运行。');
  let directory = root;
  for (const name of ['artifacts', 'ui-controller-reuse-2026-11-26', suite]) {
    directory = path.join(directory, name); await fs.mkdir(directory).catch(error => { if (error.code !== 'EEXIST') throw error; });
    const info = await fs.lstat(directory); assert.ok(info.isDirectory() && !info.isSymbolicLink());
    assert.equal(path.relative(directory, await fs.realpath(directory)), '', '证据根目录不可重定向。');
  }
  const output = await fs.mkdtemp(path.join(directory, 'run-')), scratch = path.join(output, 'scratch');
  await fs.mkdir(scratch); return { root, output, scratch, evidenceRoot: path.dirname(directory) };
}

export async function isolateReuse(scratch: string) {
  const env = { VNS_CONTENT_ROOT: path.join(scratch, 'content'), VNS_USER_DATA: path.join(scratch, 'profile'),
    TEMP: path.join(scratch, 'temp'), TMP: path.join(scratch, 'temp'), RENPY_PATH_TO_SAVES: path.join(scratch, 'renpy-saves') };
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  for (const directory of new Set([...Object.values(env), path.join(env.VNS_CONTENT_ROOT, 'templates'), path.join(env.VNS_CONTENT_ROOT, 'extensions')])) await fs.mkdir(directory, { recursive: true });
  Object.assign(process.env, env);
  return () => { for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } };
}
