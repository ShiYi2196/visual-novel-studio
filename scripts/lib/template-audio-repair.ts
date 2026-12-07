import assert from 'node:assert/strict';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { assetFiles, blueprintGraphSchema, projectSchema, type Project, type UiComponent } from '../../src/core/model';
import { uiBehaviorDefinitionProblem, uiBehaviorIsRouteOnly } from '../../src/core/ui-behavior-definition';
import { uiScriptBehaviorSchema } from '../../src/core/behavior-script-schema';
import { joinResourceAssetDocuments } from '../../src/core/resource-asset-document';
import { installDefaultBackgroundSource } from '../../src/core/audio-source-defaults';
import { projectReferences } from '../../src/core/project-references';
import { validateProject } from '../../src/core/validate';
import { parseProject } from '../../src/desktop/project-store';
import { indexedResourceAssetFiles, isResourceAssetIndex } from '../../src/desktop/resource-asset-store';
import { readIndexedProjectAsset } from '../../src/desktop/project-asset-files';
import { configureSampleBackgroundMusic } from './sample-audio-source';
import { readPlain, sha256 } from './game-template-files';

type RetiredMusic = { version: number; assetId: string; loop: boolean; volume: number; fadeIn: number; fadeOut: number; onClose: string };
type RetiredComponent = Omit<UiComponent, 'pageAudio'> & { pageAudio?: RetiredMusic };
export interface TemplateMusicReplacement { id: string; owner?: string; music: RetiredMusic }

export function updateTemplateRouteDefinitions(values: unknown[]) {
  const records: Record<string, unknown>[] = [];
  const visit = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    if (!Array.isArray(value)) records.push(value as Record<string, unknown>);
    for (const child of Object.values(value)) visit(child);
  };
  values.forEach(visit);
  const definitions = records.filter(record => (record.componentDefinition as { version?: number } | undefined)?.version === 1);
  const ids = new Set<string>();
  for (const record of definitions) {
    const definition = record.componentDefinition as Record<string, unknown>;
    assert.ok(Object.keys(definition).every(key => ['version', 'targets', 'routes'].includes(key)), '旧组件包含未核对的执行状态，不能自动转换。');
    const graph = blueprintGraphSchema.parse({ ...record, componentDefinition: { ...definition, version: 2 } });
    assert.ok(uiBehaviorIsRouteOnly(graph), '只转换声明式页面接线，不转换旧脚本或执行图。');
    assert.equal(graph.exposedOutputs.length, 0);
    assert.ok(graph.exposedInputs.every(pin => pin.dataType === 'component'));
    assert.equal(uiBehaviorDefinitionProblem(graph), undefined);
    assert.ok(!ids.has(graph.id), '组件定义标识重复。'); ids.add(graph.id);
  }
  const mounts = records.flatMap(record => Array.isArray(record.scriptBehaviors) ? record.scriptBehaviors as Record<string, unknown>[] : [])
    .filter(mount => ids.has(String(mount.graphId)));
  for (const mount of mounts) {
    assert.equal(mount.definition, true); assert.equal(mount.event, 'show'); assert.ok(!mount.builtin);
    assert.ok(mount.version === undefined || mount.version === 1);
    assert.ok(Object.values(mount.inputs as Record<string, { source: string }>).every(input => input.source === 'component'));
    uiScriptBehaviorSchema.parse({ ...mount, version: 2 });
  }
  for (const record of definitions) (record.componentDefinition as Record<string, unknown>).version = 2;
  for (const mount of mounts) mount.version = 2;
  return { definitions: [...ids], mounts: mounts.map(mount => String(mount.id)) };
}

export function takeTemplateMusic(value: unknown): TemplateMusicReplacement[] {
  const replacements: TemplateMusicReplacement[] = [];
  const visit = (current: unknown) => {
    if (!current || typeof current !== 'object') return;
    if ('pageAudio' in current) {
      const component = current as RetiredComponent, music = component.pageAudio!;
      assert.equal(component.page, 'main', '此修复仅处理已核对的标题音乐。');
      assert.equal(component.kind, 'panel'); assert.ok(component.objectId);
      assert.equal(music.version, 1); assert.equal(music.onClose, 'keep'); assert.equal(music.loop, true);
      assert.equal(music.volume, 1); assert.equal(music.fadeOut, 0); assert.ok(music.assetId);
      assert.ok(Number.isFinite(music.fadeIn) && music.fadeIn >= 0);
      assert.ok(!component.events && !component.scriptBehaviors?.length && !component.audioSource && !component.controller);
      replacements.push({ id: component.id, owner: component.objectId, music: { ...music } });
      delete component.pageAudio;
    }
    for (const child of Object.values(current)) visit(child);
  };
  visit(value);
  return replacements;
}

export function replaceTemplateMusic(input: Project, replacements: TemplateMusicReplacement[]) {
  const project = structuredClone(input);
  assert.equal(replacements.length, 1, '只更新一份明确的标题音乐配置，不猜测多个音乐来源的优先级。');
  const original = structuredClone(project), removed = new Set(replacements.map(item => item.id));
  assert.equal(project.ui.components.filter(component => removed.has(component.id)).length, replacements.length);
  assert.deepEqual(projectReferences(project).filter(reference => reference.role === 'use' && removed.has(reference.id)
    && !(reference.path[0] === 'extensions' && reference.path[1] === 'credits' && reference.path[3] === 'resourceIds')), [], '旧音乐组件仍被其他资源引用。');
  project.ui.components = project.ui.components.filter(component => !removed.has(component.id));
  for (const { owner } of replacements) {
    if (!owner || project.ui.components.some(component => component.objectId === owner || component.parentId === owner)) continue;
    if (projectReferences(project).some(reference => reference.role === 'use' && reference.id === owner)) continue;
    const root = project.ui.components.find(component => component.id === owner);
    if (!root?.objectRoot || root.events || root.scriptBehaviors?.length || root.controller) continue;
    project.ui.components = project.ui.components.filter(component => component.id !== owner);
    removed.add(owner);
  }
  project.gameRuntime ??= { version: 1, id: 'game_runtime', name: '游戏运行时常驻对象', objects: [] };
  const ids = new Set(projectReferences(project).map(reference => reference.id));
  let sequence = 0;
  assert.ok(!project.ui.customPages.flatMap(page => page.components).some(component => component.audioSource?.background), '已有背景音源，需要单独核对。');
  const source = installDefaultBackgroundSource(project, prefix => {
    let id: string;
    do { id = `template_audio_${prefix}_${++sequence}`; } while (ids.has(id));
    ids.add(id); return id;
  });
  source.id = replacements[0].id;
  const { music } = replacements[0];
  configureSampleBackgroundMusic(project, 'ui:main', music.assetId, music.fadeIn);
  for (const key of Object.keys(project.contentBrowser?.assignments ?? {})) if ([...removed].some(id => key.endsWith(':' + id))) delete project.contentBrowser!.assignments[key];
  const result = parseProject(project).project;
  assert.deepEqual(result.nodes, original.nodes); assert.deepEqual(result.scriptText, original.scriptText);
  assert.deepEqual(result.assets, original.assets); assert.deepEqual(result.characters, original.characters);
  assert.deepEqual(validateProject(result).filter(issue => issue.severity === 'error'), []);
  return { project: result, removed: [...removed], music };
}

export async function readTemplateForAudioRepair(directory: string) {
  const bytes = await readPlain(directory, 'project.vns.json', 32 * 1024 * 1024);
  const raw = JSON.parse(bytes.toString('utf8'));
  const replacements = takeTemplateMusic(raw);
  let project: Project;
  let updatedRoutes: ReturnType<typeof updateTemplateRouteDefinitions>;
  const documents: { file: string; sha256: string }[] = [];
  if (isResourceAssetIndex(raw)) {
    const entries = indexedResourceAssetFiles(raw, bytes.length), values: unknown[] = [];
    for (const item of entries) {
      const source = await readIndexedProjectAsset(directory, item), document = JSON.parse(source.bytes.toString('utf8'));
      replacements.push(...takeTemplateMusic(document));
      values.push(document); documents.push({ file: item.entry.file, sha256: sha256(source.bytes) });
    }
    const { pageBlueprintStorageVersion: _storage, pageBlueprints, resourceAssets, ...main } = raw;
    const pages = pageBlueprints as { contentVersion: number; order: Parameters<typeof joinResourceAssetDocuments>[0]['pageOrder'] };
    updatedRoutes = updateTemplateRouteDefinitions([main, ...values]);
    project = joinResourceAssetDocuments({ project: { ...main, schemaVersion: pages.contentVersion }, documents: values, order: (resourceAssets as { order: unknown }).order, pageOrder: pages.order });
  } else { updatedRoutes = updateTemplateRouteDefinitions([raw]); project = projectSchema.parse(raw); }
  const repaired = replaceTemplateMusic(project, replacements);
  return { ...repaired, original: project, updatedRoutes, sourceSha256: sha256(bytes), documents };
}

export async function templateMediaHashes(project: Project, directory: string) {
  const hashes: Record<string, string[]> = {};
  for (const asset of project.assets) {
    assert.ok(!asset.externalPath && !Object.keys(asset.externalFiles ?? {}).length && asset.kind !== 'script');
    hashes[asset.id] = await Promise.all(assetFiles(asset).map(async relative => sha256(await readPlain(directory, relative))));
  }
  return hashes;
}

export async function copyTemplateDirectory(source: string, target: string) {
  const sourceRoot = path.resolve(source), targetRoot = path.resolve(target);
  assert.ok(!targetRoot.startsWith(sourceRoot + path.sep) && targetRoot !== sourceRoot);
  await fs.mkdir(targetRoot);
  const copy = async (relative: string) => {
    const directory = path.join(sourceRoot, relative);
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      assert.ok(!entry.isSymbolicLink(), '模板目录包含链接，停止复制。');
      const child = path.join(relative, entry.name), destination = path.join(targetRoot, child);
      if (entry.isDirectory()) { await fs.mkdir(destination); await copy(child); }
      else { assert.ok(entry.isFile()); const data = await readPlain(sourceRoot, child); await fs.writeFile(destination, data, { flag: 'wx' }); }
    }
  };
  await copy('');
}
