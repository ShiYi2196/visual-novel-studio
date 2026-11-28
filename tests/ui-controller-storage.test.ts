import assert from 'node:assert/strict';
import test from 'node:test';
import { finalizeProjectEdits } from '../src/core/ai-project-edit';
import { createBlueprintGraph } from '../src/core/blueprint';
import { blueprintUsages } from '../src/core/blueprint-usages';
import { removeContentSelection } from '../src/core/content-browser';
import { buildExtension, draftExtension } from '../src/core/extension-authoring';
import { createProject, projectSchema, uiComponentSchema, type UiComponent } from '../src/core/model';
import { parameterUsages, removeParameter } from '../src/core/parameter-usages';
import { projectDraftSchema, projectRecoveryOptionsSchema } from '../src/core/project-draft-schema';
import { checkProjectFormatError, latestProjectFormat, pageAndBindingFormat, requireProjectFormat, uiControllerProjectFormat, uiControllerVersionMessage, UnsupportedProjectFormatError } from '../src/core/project-format';
import { componentShape, collectReferences, projectReferences, rewriteReferences } from '../src/core/project-references';
import { captureUiSelection, pasteUiSelection } from '../src/core/ui-component-clipboard';
import { uiControllerRouteLimit, uiControllerRouteSchema, uiControllerSchema } from '../src/core/ui-controller-schema';
import { mergeUiDraft } from '../src/core/ui-draft';
import { duplicateUiSubtree } from '../src/core/ui-hierarchy';
import { hideInheritedUiObject, removeUiObject, removeUiObjects } from '../src/core/ui-hierarchy-edit';
import { uiObjectRemovalProblem } from '../src/core/ui-objects';
import { createUiPrefab, instantiateUiPrefab } from '../src/core/ui-prefab';
import { uiPageComponents } from '../src/core/ui-logic';
import { parseProject } from '../src/desktop/project-store';
import { adopt, expectCandidate, install } from './helpers/extension-packages';

const main = 'ui:main';
const custom = 'destination';
const rect = { x: .1, y: .1, width: .4, height: .3 };
const attached = { x: 0, y: 0, width: 1, height: 1 };

function fixture(linkChild = true) {
  const project = createProject('页面控制器存储');
  const root: UiComponent = { ...rect, id: 'controller_object', name: '面板控制器', page: 'main', kind: 'panel', text: '', objectRoot: true };
  const text: UiComponent = { ...attached, id: 'text_target', page: 'main', kind: 'text', text: '作者原文', objectId: root.id };
  const input: UiComponent = { ...attached, id: 'input_target', page: 'main', kind: 'preference', text: '', objectId: root.id };
  const outside: UiComponent = { ...rect, id: 'separate_target', name: '其他对象上的文字', page: 'main', kind: 'text', text: '' };
  root.controller = { version: 1, routes: [{ kind: 'display', targetId: linkChild ? text.id : outside.id, property: 'text', parameterId: 'score' },
    { kind: 'input', targetId: input.id, parameterId: 'score' }] };
  project.ui.components = [root, text, input, outside];
  project.ui.pages = { main: { layout: 'custom' } };
  project.ui.customPages = [{ id: custom, name: '目标页', modal: true, components: [] }];
  project.variables = [{ id: 'score', name: '分数', type: 'number', initial: 2, persistent: false }, { id: 'other_score', name: '新分数', type: 'number', initial: 3, persistent: false }];
  requireProjectFormat(project, pageAndBindingFormat(project));
  return { project, root, text, input, outside };
}

test('format 14 keeps controller data and route order; older pages are not migrated', () => {
  const original = createProject('旧页面');
  const panel: UiComponent = { ...rect, id: 'legacy_panel', page: 'main', kind: 'panel', text: '旧面板' };
  original.ui.components = [panel];
  const legacy = parseProject(JSON.parse(JSON.stringify(original))).project;
  assert.equal(legacy.schemaVersion, 1);
  assert.deepEqual(legacy.ui.components[0], panel);
  const { project, root, input } = fixture();
  assert.equal(project.schemaVersion, uiControllerProjectFormat);
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(project))).project.ui.components[0].controller, root.controller);
  assert.deepEqual(finalizeProjectEdits(project).ui.components[0].controller, root.controller);
  assert.ok(uiComponentSchema.safeParse(input).success);
  assert.equal(uiComponentSchema.safeParse({ ...input, objectId: undefined }).success, false);
  const wrongHeader = { ...project, schemaVersion: 13 };
  assert.throws(() => parseProject(wrongHeader), error => error instanceof UnsupportedProjectFormatError && error.message === uiControllerVersionMessage);
  assert.throws(() => parseProject({ ...project, schemaVersion: latestProjectFormat + 1 }), UnsupportedProjectFormatError);
  const recovery = projectRecoveryOptionsSchema.safeParse({ uiDraft: wrongHeader });
  assert.ok(!recovery.success && recovery.error.issues.some(issue => issue.path.join('.') === 'uiDraft.schemaVersion'));
  if (!recovery.success) assert.throws(() => checkProjectFormatError(recovery.error), UnsupportedProjectFormatError);
  assert.deepEqual(projectRecoveryOptionsSchema.parse({ uiDraft: project }).uiDraft!.ui.components[0].controller, root.controller);
  root.controller = { version: 1, routes: [] };
  assert.equal(pageAndBindingFormat(project), 14);
  assert.deepEqual(projectSchema.parse(project).ui.components[0].controller?.routes, []);
  delete root.controller;
  assert.equal(pageAndBindingFormat(project), 14);
  assert.throws(() => parseProject(wrongHeader), UnsupportedProjectFormatError);
  input.parameterId = 'score';
  assert.equal(pageAndBindingFormat(project), 13);
});

test('format guards reject future controller shapes, illegal owners and oversized route lists without losing data', () => {
  const { project, root } = fixture();
  for (const controller of [
    { ...root.controller, version: 2 }, { ...root.controller, unknown: 'future' },
    { version: 1, routes: [{ kind: 'future', targetId: 'text_target' }] },
    { version: 1, routes: [{ kind: 'display', property: 'text', targetId: ' text_target ', parameterId: 'score' }] },
  ]) {
    const invalid = { ...project, ui: { ...project.ui, components: [{ ...root, controller }, ...project.ui.components.slice(1)] } };
    assert.throws(() => parseProject(invalid), /页面控制器配置无效或暂不支持/);
    assert.equal(projectDraftSchema.safeParse(invalid).success, false);
  }
  const illegal = { ...project, ui: { ...project.ui, components: [{ ...root, objectRoot: undefined }, ...project.ui.components.slice(1)] } };
  for (const schema of [projectSchema, projectDraftSchema]) {
    const parsed = schema.safeParse(illegal);
    assert.ok(!parsed.success && parsed.error.issues.some(issue => issue.path.at(-1) === 'controller'));
  }
  assert.equal(uiControllerSchema.safeParse({ version: 1, routes: Array(uiControllerRouteLimit + 1).fill(root.controller!.routes[0]) }).success, false);
});

test('concurrent drafts never merge unordered or competing route identities by index', () => {
  const { project } = fixture(), draft = structuredClone(project), current = structuredClone(project);
  draft.ui.components[0].controller!.routes.reverse();
  current.ui.components[0].controller!.routes[0].targetId = 'separate_target';
  const result = mergeUiDraft(current, { base: project, value: draft });
  assert.equal(result.conflicts.length, 1);
  assert.deepEqual(result.conflicts[0].path.slice(-2), ['controller', 'routes']);
  assert.deepEqual(result.project.ui.components[0].controller, current.ui.components[0].controller);
  assert.deepEqual(mergeUiDraft(current, { base: project, value: draft }, { [result.conflicts[0].key]: 'draft' }).project.ui.components[0].controller, draft.ui.components[0].controller);
  delete draft.ui.components[0].controller;
  const removal = mergeUiDraft(current, { base: project, value: draft });
  assert.equal(removal.conflicts.length, 1);
  assert.equal(removal.conflicts[0].path.at(-1), 'controller');
});

test('the reference index types controller targets, read/write parameters, and character IDs; typed rewrites keep route order', () => {
  const { project, root, text, input } = fixture();
  root.controller!.routes.push({ kind: 'preference', targetId: input.id, preference: 'characterVolume', characterId: 'speaker' });
  assert.deepEqual(collectReferences(root, componentShape).filter(item => item.path[0] === 'controller').map(item => [item.kind, item.id, !!item.writes]), [
    ['component', text.id, false], ['variable', 'score', false], ['component', input.id, false], ['variable', 'score', true], ['component', input.id, false], ['character', 'speaker', false],
  ]);
  const copied = rewriteReferences(root, componentShape, found => 'copy_' + found.id);
  assert.deepEqual(copied.controller?.routes, [
    { kind: 'display', targetId: 'copy_text_target', property: 'text', parameterId: 'copy_score' },
    { kind: 'input', targetId: 'copy_input_target', parameterId: 'copy_score' },
    { kind: 'preference', targetId: 'copy_input_target', preference: 'characterVolume', characterId: 'copy_speaker' },
  ]);
  assert.equal(parameterUsages(project, 'score').filter(item => item.label.includes('页面控制器')).length, 2);
  removeParameter(project, 'score', 'other_score');
  assert.equal(projectReferences(project).filter(item => item.role === 'use' && item.kind === 'variable' && item.id === 'other_score').length, 2);
  project.characters.push({ id: 'speaker', name: '发言人', color: '#ffffff', expressions: [] });
  assert.throws(() => removeContentSelection(project, ['character:speaker']), /界面引用/);
});

test('button routes own their arguments, reject unrelated values, and keep fixed settings distinct from references', () => {
  const route = { kind: 'action', targetId: 'button_target' };
  const call = { ...route, action: 'blueprint', blueprintId: 'click_graph' };
  const setting = { ...route, action: 'setPlayerPreference', preference: 'characterVolume', preferenceValue: 0, characterId: 'speaker' };
  for (const valid of [call, setting, { ...route, action: 'setPlayerPreference', preference: 'fullscreen', preferenceValue: false }]) {
    assert.deepEqual(uiControllerRouteSchema.parse(valid), valid);
  }
  for (const invalid of [
    { ...call, blueprintId: undefined }, { ...call, action: 'start' }, { ...call, preferenceValue: .5 },
    { ...setting, preference: undefined }, { ...setting, preferenceValue: undefined }, { ...setting, preferenceValue: 1.01 },
    { ...setting, preference: 'musicVolume' }, { ...setting, preference: 'fullscreen', preferenceValue: 'false', characterId: undefined },
    { ...setting, action: 'start' },
  ]) assert.equal(uiControllerRouteSchema.safeParse(invalid).success, false);
  const { root } = fixture();
  root.controller!.routes = [uiControllerRouteSchema.parse(call), uiControllerRouteSchema.parse(setting)];
  const copied = rewriteReferences(root, componentShape, found => 'copy_' + found.id);
  assert.deepEqual(copied.controller!.routes, [
    { ...call, targetId: 'copy_button_target', blueprintId: 'copy_click_graph' },
    { ...setting, targetId: 'copy_button_target', characterId: 'copy_speaker' },
  ]);
});

test('a button controller callback remaps through prefab selection and package installation without changing the bare button', () => {
  const { project, root, input } = fixture();
  project.ui.components = project.ui.components.filter(component => component !== input);
  const button: UiComponent = { ...attached, id: 'button_target', page: 'main', kind: 'button', text: '执行', objectId: root.id };
  project.ui.components.push(button);
  const graph = createBlueprintGraph('function', '执行按钮蓝图');
  project.blueprints.push(graph);
  root.controller = { version: 1, routes: [{ kind: 'action', action: 'blueprint', targetId: button.id, blueprintId: graph.id }] };
  assert.ok(blueprintUsages(project, graph.id).some(usage => usage.location.kind === 'ui' && usage.location.target.componentId === root.id));
  assert.throws(() => removeContentSelection(project, [`blueprint:${graph.id}`]), /界面引用/);

  const prefab = createUiPrefab(project, main, [root.id], '执行按钮');
  const originalRoute = prefab.components.find(item => item.id === prefab.rootId)!.controller!.routes[0];
  assert.ok(originalRoute.kind === 'action' && originalRoute.blueprintId === prefab.graphs[0].id && originalRoute.blueprintId !== graph.id);
  const instanceRoot = instantiateUiPrefab(project, prefab.id, custom, {});
  const copyRoot = pasteUiSelection(project, captureUiSelection(project, custom, [instanceRoot]), custom)[0];
  const copy = project.ui.prefabInstances!.find(item => item.rootId === copyRoot)!;
  const copiedRoute = uiPageComponents(project, custom).find(item => item.id === copyRoot)!.controller!.routes[0];
  assert.deepEqual(copiedRoute, { ...originalRoute, targetId: copy.ids[originalRoute.targetId], blueprintId: copy.ids[prefab.graphs[0].id] });

  const metadata = { id: 'test.controller-button', name: '按钮包', version: '1.0.0', author: '测试', license: '使用许可' };
  const built = buildExtension(project, { pages: ['main'], blueprints: [], prefabs: [prefab.id] }, metadata, {});
  assert.deepEqual(built.problems, []);
  const source = { project: built.project!, manifest: { ...built.manifest!, project: 'b'.repeat(64) } };
  const installed = expectCandidate(install(createProject(), source));
  const adopted = adopt(installed, metadata.id, 'page_main');
  const peers = uiPageComponents(adopted, main);
  const installedRoute = peers.find(item => item.controller)!.controller!.routes[0];
  assert.ok(installedRoute.kind === 'action' && installedRoute.blueprintId && installedRoute.blueprintId !== graph.id);
  assert.ok(adopted.blueprints.some(item => item.id === installedRoute.blueprintId));
  const installedButton = peers.find(item => item.id === installedRoute.targetId)!;
  assert.equal(installedButton.kind, 'button');
  assert.equal(installedButton.action, undefined);
  assert.equal(installedButton.blueprintId, undefined);

  project.characters.push({ id: 'actor', name: '测试角色', color: '#ffffff', expressions: [] });
  project.ui.components.find(component => component.id === root.id)!.controller!.routes = [{ kind: 'action', action: 'setPlayerPreference', targetId: button.id, preference: 'characterVolume', preferenceValue: .5, characterId: 'actor' }];
  const blocked = draftExtension(project, { pages: ['main'], blueprints: [] }, metadata);
  assert.ok(blocked.problems.some(problem => /页面控制器.*扩展暂时不能携带角色/.test(problem)), JSON.stringify(blocked.problems));
});

test('copy remaps every selected target; a partial copy cannot silently control the original or paste across pages', () => {
  const { project, root, text, outside } = fixture(false);
  const before = structuredClone(project);
  const partial = captureUiSelection(project, main, [root.id]);
  assert.throws(() => pasteUiSelection(project, partial, main), /页面控制器.*一并选择/);
  assert.throws(() => pasteUiSelection(project, partial, custom), /页面控制器.*一并选择/);
  assert.deepEqual(project, before);
  assert.throws(() => duplicateUiSubtree(project.ui.components, root.id, () => 'unused'), /页面控制器.*一并选择/);
  const full = captureUiSelection(project, main, [root.id, outside.id]);
  const [copiedRoot, copiedOutside] = pasteUiSelection(project, full, custom);
  const peers = uiPageComponents(project, custom), copy = peers.find(item => item.id === copiedRoot)!;
  const copiedInput = peers.find(item => item.objectId === copiedRoot && item.kind === 'preference')!;
  assert.equal(copy.controller?.routes[0].targetId, copiedOutside);
  assert.equal(copy.controller?.routes[1].targetId, copiedInput.id);
  assert.equal(root.controller!.routes[0].targetId, outside.id);
  assert.equal(text.text, '作者原文');
  projectSchema.parse(project);
});

test('cross-page cuts, deletions, and scheme hides cannot strand a controller, but joint removal succeeds', () => {
  const { project, root, outside } = fixture(false);
  const cut = captureUiSelection(project, main, [outside.id], { cut: true });
  assert.match(uiObjectRemovalProblem(project, outside.id) ?? '', /页面控制器/);
  const before = structuredClone(project);
  assert.throws(() => removeUiObject(project, outside.id), /页面控制器/);
  assert.throws(() => pasteUiSelection(project, cut, custom), /页面控制器.*还在使用/);
  assert.deepEqual(project, before);
  project.ui.instances = [{ id: 'other_scheme', name: '派生方案', components: [] }];
  project.ui.activeInstanceId = 'other_scheme';
  assert.throws(() => hideInheritedUiObject(project, outside.id), /派生方案.*页面控制器/);
  assert.equal(project.ui.instances[0].hiddenComponentIds, undefined);
  project.ui.activeInstanceId = undefined;
  removeUiObjects(project, [root.id, outside.id]);
  assert.deepEqual(uiPageComponents(project, main), []);
});

test('prefab capture and instance copy rehome every target and preserve parameter access and snapshot namespaces', () => {
  const { project, root } = fixture();
  const prefab = createUiPrefab(project, main, [root.id], '控制器预制体');
  const stored = prefab.components.find(component => component.id === prefab.rootId)!;
  const routes = stored.controller!.routes;
  assert.deepEqual(prefab.bindings.map(binding => [binding.id, binding.access]), [['score', 'readWrite']]);
  assert.ok(routes.every(route => !root.controller!.routes.some(original => original.targetId === route.targetId)));
  const rootId = instantiateUiPrefab(project, prefab.id, custom, { score: 'other_score' });
  const instance = project.ui.prefabInstances!.find(item => item.rootId === rootId)!;
  const [copiedId] = pasteUiSelection(project, captureUiSelection(project, custom, [rootId]), custom);
  const copy = project.ui.prefabInstances!.find(item => item.rootId === copiedId)!;
  for (const record of [instance, copy]) {
    const live = uiPageComponents(project, custom).find(item => item.id === record.rootId)!;
    assert.deepEqual(live.controller!.routes.map(route => [route.targetId, 'parameterId' in route && route.parameterId]), routes.map(route => [record.ids[route.targetId], 'other_score']));
    assert.deepEqual(record.baseline.components.find(item => item.id === prefab.rootId)?.controller?.routes, routes);
  }
  assert.notEqual(instance.ids[routes[0].targetId], copy.ids[routes[0].targetId]);
  projectSchema.parse(project);
});

test('extension adoption remaps controller targets and project bindings and cannot silently bind package-local characters', () => {
  const { project, root, input } = fixture();
  const metadata = { id: 'test.page-controller', name: '控制器包', version: '1.0.0', author: '测试作者', license: '使用许可' };
  const selection = { pages: ['main' as const], blueprints: [] };
  const built = buildExtension(project, selection, metadata, {});
  assert.deepEqual(built.problems, []);
  assert.equal(built.project!.schemaVersion, 14);
  assert.deepEqual(built.manifest!.bindings.map(item => [item.id, item.access]), [['score', 'readWrite']]);
  const target = createProject('接收作品');
  target.variables.push({ id: 'new_score', name: '新分数', type: 'number', initial: 5, persistent: false });
  const source = { project: built.project!, manifest: { ...built.manifest!, project: 'b'.repeat(64) } };
  const installed = expectCandidate(install(target, source, { bindings: { score: 'new_score' } }));
  assert.equal(installed.schemaVersion, 14);
  const managed = installed.extensions!.installed[0].resources.find(item => item.kind === 'page');
  assert.ok(managed?.kind === 'page');
  const controller = managed.baseline.components.find(item => item.controller)!;
  assert.notEqual(controller.id, root.id);
  assert.notEqual(controller.controller!.routes[1].targetId, input.id);
  assert.deepEqual(controller.controller!.routes.map(route => 'parameterId' in route && route.parameterId), ['new_score', 'new_score']);
  const adopted = adopt(installed, metadata.id, 'page_main');
  const peers = uiPageComponents(adopted, main), applied = peers.find(item => item.controller)!;
  assert.ok(applied.controller!.routes.every(route => peers.some(target => target.id === route.targetId)));
  assert.deepEqual(applied.controller?.routes, controller.controller?.routes);

  project.ui.pages = { preferences: { layout: 'custom' } };
  project.ui.components = project.ui.components.map(component => ({ ...component, page: 'preferences' }));
  project.characters.push({ id: 'actor', name: '测试角色', color: '#ffffff', expressions: [] });
  project.ui.components[0].controller = { version: 1, routes: [{ kind: 'preference', targetId: input.id, preference: 'characterVolume', characterId: 'actor' }] };
  const draft = draftExtension(project, { ...selection, pages: ['preferences'] }, metadata);
  assert.ok(draft.problems.some(problem => /页面控制器.*扩展暂时不能携带角色/.test(problem)));
});
