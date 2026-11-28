import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, inside, regular, templates } from './lib/bundled-components-fixture';
import { bundledUiEditions } from './lib/bundled-ui-editions';
import { extensionFixtureDirectory } from './lib/retired-extension-fixtures';
import { templateFixtureDirectory } from './lib/retired-template-fixtures';
import { packageContents, type PackageResource } from '../src/core/extension-package';
import { visiblePage } from '../src/core/extension-pages';
import { adoptedPage, extensionResourceModified, planExtension, type ExtensionPlan, type ExtensionSource } from '../src/core/extensions';
import { createProject, uiPrefabInternalIds, type Project, type UiComponent, type UiPrefab } from '../src/core/model';
import { sameProjectValue } from '../src/core/project-history';
import { collectReferences, graphShape, projectIdentities, referenceContext } from '../src/core/project-references';
import { projectGraphs } from '../src/core/project-resources';
import { uiBehaviorDefinitionProblem } from '../src/core/ui-behavior-definition';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { uiPageComponents } from '../src/core/ui-logic';
import { extensionManifestFile, readExtensionFolder } from '../src/desktop/extension-library';
import { parseProject, PROJECT_FILENAME } from '../src/desktop/project-store';
import { compileProject } from '../src/runtime/compiler';

const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
const evidence = inside(root, 'artifacts', 'bundled-components-2026-11-27');
const current = inside(root, 'resources'), previous = inside(evidence, 'before');
const history = inside(evidence, 'upgrade');
assert.equal(path.relative(evidence, await fs.realpath(evidence)), '');
await fs.mkdir(history).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; });
assert.ok(!(await fs.lstat(history)).isSymbolicLink());
assert.equal(path.relative(history, await fs.realpath(history)), '');
const run = await fs.mkdtemp(inside(history, 'run-'));

type Page = Extract<PackageResource, { kind: 'page' }>;
type PlanResult = Pick<ExtensionPlan, 'canApply' | 'changed' | 'impacts' | 'problems'>;
const summarize = ({ canApply, changed, impacts, problems }: ExtensionPlan): PlanResult => ({ canApply, changed, impacts, problems });
const fingerprints = new Map<string, string>();
const report = { status: 'running', inputs: [] as { file: string; sha256: string }[], templates: [] as unknown[], extensions: [] as unknown[], errors: [] as string[] };

async function tracked(file: string) {
  const sum = await digest(await regular(file));
  fingerprints.set(file, sum);
  report.inputs.push({ file: path.relative(root, file), sha256: sum });
  return sum;
}

async function sourceAt(base: string, id: string) {
  const folder = base === current ? extensionFixtureDirectory(root, id) : inside(base, 'extensions', id);
  const manifestDigest = await tracked(inside(folder, extensionManifestFile));
  const hash = await tracked(inside(folder, PROJECT_FILENAME));
  const source = await readExtensionFolder(folder), content = packageContents(source);
  assert.equal(source.manifest.id, id);
  assert.equal(source.manifest.project, hash);
  assert.deepEqual(content.problems, [], id);
  const pages = content.resources.filter((item): item is Page => item.kind === 'page');
  return { source, hash, manifestDigest, pages };
}

function required(plan: ExtensionPlan) {
  assert.ok(plan.canApply && plan.candidate, plan.problems.join('；'));
  return plan.candidate;
}

function installed(project: Project, id: string) {
  const record = project.extensions?.installed.find(item => item.id === id);
  assert.ok(record, id);
  return record;
}

const applyPackage = (project: Project, source: ExtensionSource, options: { bindings?: Record<string, string>; useIncoming?: string[] } = {}) =>
  planExtension(project, { kind: 'install', packageId: source.manifest.id, ...options }, source);
const setPage = (project: Project, id: string, page: Page, kind: 'adopt' | 'restore') =>
  planExtension(project, { kind, packageId: id, resourceId: page.id });

function actualPage(project: Project, id: string, expected: Page, version: string) {
  const record = installed(project, id), resource = record.resources.find(item => item.id === expected.id);
  assert.ok(resource?.kind === 'page' && resource.baselineVersion === version, expected.id);
  const adoption = project.extensions?.adoptions.find(item => item.packageId === id && item.resourceId === expected.id);
  assert.ok(adoption, expected.id);
  const content = adoptedPage(project, resource, adoption, false), local = new Map(content.components.map(part => [part.id, part]));
  const mapped = (key: string) => { const value = record.idMap[key]; assert.ok(value, key); return value; };
  const control = (key: string) => mapped(`${expected.id}/control/${key}`);
  assert.deepEqual(new Set(local.keys()), new Set(expected.content.components.map(part => control(part.id))), expected.id);
  assert.ok(sameProjectValue(content.components, resource.baseline.components), `${expected.id}: 生效页面与升级基准不一致`);
  let routes = 0, fields = 0;
  const samePage = (from: string, target: string | undefined) => { assert.equal(target, control(from)); assert.ok(target && local.has(target), `${expected.id}/${target}`); };
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  for (const part of expected.content.components) {
    const live = local.get(control(part.id)); assert.ok(live);
    assert.ok(live.objectRoot || live.objectId, `${expected.id}/${live.id}: 新页面仍有独立旧控件`);
    if (part.objectId) samePage(part.objectId, live.objectId);
    if (part.parentId) samePage(part.parentId, live.parentId);
    assert.equal(live.controller?.routes.length ?? 0, part.controller?.routes.length ?? 0, part.id);
    assert.equal(live.scriptBehaviors?.length ?? 0, part.scriptBehaviors?.length ?? 0, part.id);
    for (const [index, route] of (part.controller?.routes ?? []).entries()) {
      samePage(route.targetId, live.controller?.routes[index]?.targetId);
      routes++;
    }
    for (const behavior of part.scriptBehaviors ?? []) {
      const attached = live.scriptBehaviors?.find(item => item.id === mapped(`${expected.id}/behavior/${behavior.id}`));
      assert.ok(attached && graphs.has(attached.graphId), behavior.id);
      if (behavior.definition) assert.ok(graphs.get(attached.graphId)?.componentDefinition, behavior.id);
      if (behavior.sourceId) samePage(behavior.sourceId, attached.sourceId);
      for (const [field, input] of Object.entries(behavior.inputs)) if (input.source === 'component') {
        const bound = attached.inputs[field];
        assert.ok(bound?.source === 'component'); samePage(input.componentId, bound.componentId); fields++;
      }
    }
  }
  const projection = resolveUiControllerPage(project, content.components, `ui:${expected.slot}`);
  assert.deepEqual(projection.problems, [], expected.id);
  assert.equal(content.prefabInstances?.length ?? 0, expected.content.prefabInstances?.length ?? 0);
  const prefabInstances = [];
  for (const seed of expected.content.prefabInstances ?? []) {
    const instance = content.prefabInstances?.find(item => item.id === mapped(`${expected.id}/instance/${seed.id}`));
    assert.ok(instance, seed.id);
    const source = project.ui.prefabs?.find(item => item.id === mapped(seed.prefabId));
    assert.ok(source && instance.prefabId === source.id, seed.id);
    const templateResource = record.resources.find(item => item.kind === 'prefab' && item.projectId === source.id);
    assert.ok(templateResource?.kind === 'prefab' && sameProjectValue(source, templateResource.baseline), source.id);
    assert.deepEqual(new Set(Object.keys(instance.ids)), new Set(uiPrefabInternalIds(instance.baseline)), seed.id);
    samePage(seed.rootId, instance.rootId);
    assert.equal(instance.ids[instance.baseline.rootId], instance.rootId);
    for (const part of seed.baseline.components) {
      const key = mapped(`${seed.prefabId}/part/${part.id}`);
      assert.ok(instance.baseline.components.some(component => component.id === key), key);
      samePage(seed.ids[part.id], instance.ids[key]);
    }
    for (const field of seed.baseline.exposed) {
      const placed: UiPrefab['exposed'][number] | undefined = instance.baseline.exposed.find(item => item.id === field.id);
      assert.equal(placed?.componentId, mapped(`${seed.prefabId}/part/${field.componentId}`));
    }
    const knownVariables = new Set(project.variables.map(variable => variable.id));
    for (const [localId, hostId] of Object.entries(seed.bindings)) {
      const binding = (key: string) => record.bindings[key] ?? record.gameData?.parameters[key] ?? key;
      assert.equal(instance.bindings[binding(localId)], binding(hostId));
      assert.ok(knownVariables.has(binding(hostId)), hostId);
    }
    prefabInstances.push({ id: instance.id, prefabId: source.id, root: instance.rootId, memberCount: instance.baseline.components.length, exposed: instance.baseline.exposed.map(field => field.id), bindings: instance.bindings });
  }
  return { page: expected.id, slot: expected.slot, components: local.size, routes, fields, activeBehaviorRoutes: projection.behaviorRoutes?.length ?? 0, prefabInstances };
}

async function template(id: string) {
  const load = async (base: string) => {
    const directory = base === current ? templateFixtureDirectory(root, id) : inside(base, 'templates', id);
    const file = inside(directory, PROJECT_FILENAME), sha256 = await tracked(file);
    return { sha256, project: parseProject(JSON.parse(await fs.readFile(file, 'utf8'))).project };
  };
  const old = await load(previous), next = await load(current);
  assert.notEqual(next.sha256, old.sha256, id);
  assert.equal(next.project.id, old.project.id);
  assert.deepEqual(next.project.nodes.map(node => node.id), old.project.nodes.map(node => node.id));
  assert.deepEqual(next.project.assets.map(asset => [asset.id, asset.path]), old.project.assets.map(asset => [asset.id, asset.path]));
  return { id, old: old.sha256, next: next.sha256, storyNodes: next.project.nodes.length, assets: next.project.assets.length,
    components: [old.project.ui.components.length, next.project.ui.components.length] };
}

function reportableError(plan: ExtensionPlan) {
  assert.equal(plan.canApply, false);
  assert.equal(plan.changed, false);
  assert.equal(plan.candidate, undefined);
  assert.match(plan.problems.join('；'), /请|无法|不支持|不能|仍|缺少|冲突/);
  return summarize(plan);
}

const authorText = '真实旧版·作者改稿·不应静默覆盖';
let preservedEdits = 0, explicitOverrides = 0;
const packageResult = (id: string) => ({ id, versions: [] as string[], hashes: [] as string[], steps: {} as Record<string, unknown>, oldPages: [] as { id: string; components: number; prefabInstances: number }[], newPages: [] as ReturnType<typeof actualPage>[], errors: [] as string[] });

async function upgrade(id: keyof typeof bundledUiEditions, result: ReturnType<typeof packageResult>) {
  const old = await sourceAt(previous, id), next = await sourceAt(current, id), { version } = next.source.manifest;
  result.versions = [old.source.manifest.version, version]; result.hashes = [old.hash, next.hash];
  assert.deepEqual(result.versions, [bundledUiEditions[id].previous, bundledUiEditions[id].version]);
  assert.notEqual(old.hash, next.hash);
  assert.deepEqual(next.source.manifest.bindings, old.source.manifest.bindings);
  assert.deepEqual(old.pages.map(page => [page.id, page.slot]), next.pages.map(page => [page.id, page.slot]));
  const host = createProject(`独立接收工程 ${id}`);
  const bindings = Object.fromEntries(old.source.manifest.bindings.map((binding, index) => {
    const from = old.source.project.variables.find(variable => variable.id === binding.id); assert.ok(from);
    const target = `host_parameter_${index}`;
    host.variables.push({ id: target, name: `本地参数 ${index}`, type: from.type, ...(from.assetKind ? { assetKind: from.assetKind } : {}), initial: from.initial, persistent: false });
    return [binding.id, target];
  }));
  const untouched = structuredClone(host);
  const installing = applyPackage(host, old.source, { bindings }); result.steps.installOld = summarize(installing);
  let adopted = required(installing);
  result.steps.adoptOld = [];
  for (const page of old.pages) {
    const change = setPage(adopted, id, page, 'adopt'); (result.steps.adoptOld as PlanResult[]).push(summarize(change));
    adopted = required(change);
    const effective = visiblePage(adopted, 'base', page.slot);
    assert.equal(effective.components.length, page.content.components.length, page.id);
    assert.equal(effective.prefabInstances?.length ?? 0, page.content.prefabInstances?.length ?? 0, page.id);
    result.oldPages.push({ id: page.id, components: effective.components.length, prefabInstances: effective.prefabInstances?.length ?? 0 });
  }
  assert.deepEqual(host, untouched);
  const original = structuredClone(adopted), oldMap = installed(adopted, id).idMap;
  const direct = applyPackage(adopted, next.source); result.steps.direct = summarize(direct);
  assert.deepEqual(adopted, original);
  let upgraded: Project;
  if (direct.canApply) upgraded = required(direct);
  else {
    reportableError(direct);
    let restored = adopted;
    result.steps.restoreBeforeUpgrade = [];
    for (const page of old.pages) {
      const restoring = setPage(restored, id, page, 'restore'); (result.steps.restoreBeforeUpgrade as PlanResult[]).push(summarize(restoring));
      restored = required(restoring);
      assert.deepEqual(visiblePage(restored, 'base', page.slot).components, visiblePage(host, 'base', page.slot).components);
    }
    const updating = applyPackage(restored, next.source); result.steps.upgradeAfterRestore = summarize(updating);
    if (!updating.canApply) {
      reportableError(updating);
      const fresh = applyPackage(host, next.source, { bindings }); result.steps.explicitFreshInstall = summarize(fresh);
      upgraded = required(fresh);
    } else upgraded = required(updating);
    for (const page of next.pages) upgraded = required(setPage(upgraded, id, page, 'adopt'));
  }
  const record = installed(upgraded, id);
  assert.equal(record.version, version);
  assert.deepEqual(record.bindings, bindings);
  if (!result.steps.explicitFreshInstall) for (const [key, value] of Object.entries(oldMap)) assert.equal(record.idMap[key], value, key);
  for (const page of next.pages) result.newPages.push(actualPage(upgraded, id, page, version));
  const references = referenceContext(projectIdentities(upgraded), upgraded.variables);
  const definitions = projectGraphs(upgraded).filter(graph => graph.componentDefinition);
  assert.ok(definitions.length, `${id}: 新版缺少可复用组件定义`);
  for (const graph of definitions) {
    assert.equal(uiBehaviorDefinitionProblem(graph), undefined, graph.id);
    assert.deepEqual(collectReferences(graph, graphShape, references).filter(reference => reference.kind === 'component'), [], graph.id);
  }
  const compiled = compileProject(upgraded);
  assert.deepEqual(compiled.diagnostics.filter(item => item.severity === 'error'), []);
  assert.ok(compiled.files['game/story.rpy'] && compiled.files['game/screens.rpy']);
  assert.deepEqual(upgraded.nodes, host.nodes);

  const edited = structuredClone(adopted), page = old.pages.find(item => item.slot === 'say'); assert.ok(page);
  const target: UiComponent | undefined = edited.ui.components.find(part => part.page === page.slot && part.kind === 'text'); assert.ok(target);
  target.name = authorText;
  assert.ok(extensionResourceModified(edited, id, page.id));
  const authorSnapshot = structuredClone(edited);
  const pending = applyPackage(edited, next.source);
  assert.deepEqual(edited, authorSnapshot, '取消预览必须保留输入工程');
  result.steps.cancelUncommittedPreview = { ...summarize(pending), projectUnchanged: true };
  if (pending.canApply) {
    const kept = required(pending);
    assert.ok(pending.impacts.some(message => message.includes('保留本地修改')));
    assert.equal(uiPageComponents(kept, `ui:${page.slot}`).find(part => part.id === target.id)?.name, authorText);
    assert.equal(installed(kept, id).resources.find(item => item.id === page.id)?.baselineVersion, old.source.manifest.version);
    const restoring = setPage(kept, id, page, 'restore');
    const restored = required(restoring);
    assert.deepEqual(visiblePage(restored, 'base', page.slot).components, visiblePage(host, 'base', page.slot).components);
    const reapplying = setPage(restored, id, page, 'adopt');
    assert.equal(uiPageComponents(required(reapplying), `ui:${page.slot}`).find(part => part.id === target.id)?.name, authorText);
    result.steps.restoreAndReapplyLocalEdit = { restore: summarize(restoring), readopt: summarize(reapplying), authorTextPreserved: true };
    preservedEdits++;
  } else reportableError(pending);
  const override = applyPackage(pending.candidate ?? edited, next.source, { useIncoming: [page.id] }); result.steps.explicitOverride = summarize(override);
  if (override.canApply) {
    const replaced = required(override), newPage = next.pages.find(item => item.id === page.id); assert.ok(newPage);
    assert.equal(installed(replaced, id).version, version);
    assert.ok(!uiPageComponents(replaced, `ui:${page.slot}`).some(part => part.name === authorText));
    actualPage(replaced, id, newPage, version);
    explicitOverrides++;
  } else reportableError(override);
  assert.deepEqual(edited, authorSnapshot);
  assert.deepEqual(adopted, original);
}

for (const id of templates) try { report.templates.push(await template(id)); }
catch (error) { report.errors.push(`${id}: ${error instanceof Error ? error.stack : error}`); }
for (const id of Object.keys(bundledUiEditions) as (keyof typeof bundledUiEditions)[]) {
  const result = packageResult(id); report.extensions.push(result);
  try { await upgrade(id, result); }
  catch (error) { result.errors.push(String(error instanceof Error ? error.stack : error)); report.errors.push(`${id}: ${String(error)}`); }
}
try {
  const old = await sourceAt(previous, 'studio.attribute-check'), next = await sourceAt(current, 'studio.attribute-check');
  assert.equal(next.manifestDigest, old.manifestDigest);
  assert.equal(next.hash, old.hash);
  assert.deepEqual([old.pages.length, next.pages.length], [0, 0]);
  report.extensions.push({ id: 'studio.attribute-check', versions: [old.source.manifest.version, next.source.manifest.version], hashes: [old.hash, next.hash], unchangedLogicOnly: true });
  assert.ok(preservedEdits > 0 && explicitOverrides > 0, `真实旧包本地改稿保留 ${preservedEdits}，显式覆盖 ${explicitOverrides}`);
  assert.equal(fingerprints.size, 28, '四套模板与五个扩展的升级前后原件各十四份');
} catch (error) { report.errors.push(String(error instanceof Error ? error.stack : error)); }
for (const [file, expected] of fingerprints) try { assert.equal(await digest(await regular(file)), expected, file); }
catch (error) { report.errors.push(String(error instanceof Error ? error.stack : error)); }
report.status = report.errors.length ? 'failed' : 'passed';
const output = inside(run, 'report.json');
await fs.writeFile(output, JSON.stringify({ ...report, preservedEdits, explicitOverrides }, null, 2) + '\n', { flag: 'wx' });
console.log(output);
if (report.errors.length) { console.error(report.errors.join('\n')); process.exitCode = 1; }
