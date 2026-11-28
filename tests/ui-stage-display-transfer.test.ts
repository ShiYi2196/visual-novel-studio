import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExtension, draftExtension } from '../src/core/extension-authoring';
import { packageContents } from '../src/core/extension-package';
import { createProject, projectSchema, type Project, type UiComponent } from '../src/core/model';
import { pageAndBindingFormat, uiStageDisplayProjectFormat } from '../src/core/project-format';
import { projectReferences } from '../src/core/project-references';
import { captureUiSelection, pasteUiSelection } from '../src/core/ui-component-clipboard';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { hideInheritedUiObject, removeUiObjects, restoreInheritedUiObject } from '../src/core/ui-hierarchy-edit';
import { uiPageComponents } from '../src/core/ui-logic';
import { removeUiObjectComponent } from '../src/core/ui-objects';
import { createUiControllerPrefab, createUiPrefab, instantiateUiPrefab, uiPrefabProblems } from '../src/core/ui-prefab';
import { planUiPrefabUpdate, updateUiPrefabFromInstance, updateUiPrefabInstance } from '../src/core/ui-prefab-update';
import { isUiStageDisplayActive } from '../src/core/ui-stage-display';
import { adopt, control, expectCandidate, install, sha256 } from './helpers/extension-packages';

const main = 'ui:main', target = 'target_page', second = 'second_page';
const metadata = { id: 'test.stage-display', name: '演出显示扩展', version: '1.0.0', author: '测试作者', license: 'CC0' };

function fixture() {
  const project = createProject('演出显示复用');
  const root = control('stage_card', 'main', 'panel', { name: '演出卡', objectRoot: true });
  const mount = control('stage_mount', 'main', 'panel', { name: '显示对象', objectRoot: true, parentId: root.id });
  const display = control('stage_picture', 'main', 'panel', { name: '演出显示', objectId: mount.id, x: 0, y: 0, width: 1, height: 1, stageDisplay: { version: 1, fit: 'cover' } });
  root.controller = { version: 1, routes: [{ kind: 'stageDisplay', targetId: display.id }] };
  project.ui.pages = { main: { layout: 'custom' } };
  project.ui.components = [root, mount, display];
  project.ui.customPages = [target, second].map(id => ({ id, name: id, modal: true, components: [] }));
  project.schemaVersion = uiStageDisplayProjectFormat;
  return { project, root, mount, display };
}

function wiredDisplay(project: Project, pageId: string, rootId: string) {
  const peers = uiPageComponents(project, pageId), owner = peers.find(item => item.id === rootId)!;
  const route = owner.controller!.routes.find(item => item.kind === 'stageDisplay')!;
  assert.ok(route);
  const display = peers.find(item => item.id === route.targetId)!;
  assert.ok(display.stageDisplay);
  const projection = resolveUiControllerPage(project, peers, pageId);
  assert.deepEqual(projection.problems, []);
  assert.equal(isUiStageDisplayActive(projection.components.find(item => item.id === display.id)), true);
  return display;
}

test('clipboard copies a complete stage object, rewires the exact attachment and rejects a second wire atomically', () => {
  const { project, root, display } = fixture();
  const captured = captureUiSelection(project, main, [root.id]);
  const before = structuredClone(project);
  assert.throws(() => pasteUiSelection(project, captured, main), /只支持一个演出显示联动/);
  assert.deepEqual(project, before);
  const [copiedRoot] = pasteUiSelection(project, captured, target);
  const copy = wiredDisplay(project, target, copiedRoot);
  assert.notEqual(copy.id, display.id);
  assert.deepEqual(copy.stageDisplay, display.stageDisplay);
  assert.equal(uiPageComponents(project, target).find(item => item.id === copy.objectId)?.parentId, copiedRoot);
  assert.equal(wiredDisplay(project, main, root.id).id, display.id);
  const displayOnly = captureUiSelection(project, main, [display.id]);
  const [newMount] = pasteUiSelection(project, displayOnly, target);
  const unlinked = uiPageComponents(project, target).find(item => item.objectId === newMount)!;
  assert.deepEqual(unlinked.stageDisplay, display.stageDisplay);
  const projection = resolveUiControllerPage(project, uiPageComponents(project, target), target);
  assert.equal(isUiStageDisplayActive(projection.components.find(item => item.id === unlinked.id)), false);
  projectSchema.parse(project);
});

test('cut, hide, restore and deletion protect the exact live stage attachment', () => {
  const { project, root, mount, display } = fixture();
  assert.ok(projectReferences(project).some(ref => ref.role === 'use' && ref.kind === 'component' && ref.id === display.id && ref.path.includes('controller')));
  const before = structuredClone(project);
  const isolatedCut = captureUiSelection(project, main, [mount.id], { cut: true });
  assert.throws(() => pasteUiSelection(project, isolatedCut, target), /页面控制器.*还在使用/);
  assert.throws(() => removeUiObjectComponent(project, main, display.id), /页面控制器/);
  assert.throws(() => removeUiObjects(project, [mount.id]), /页面控制器/);
  assert.deepEqual(project, before);
  const detached: UiComponent = { ...display, stageDisplay: undefined };
  project.ui.components[2] = detached;
  project.ui.instances = [{ id: 'derived', name: '派生方案', components: [display] }];
  project.ui.activeInstanceId = 'derived';
  assert.throws(() => hideInheritedUiObject(project, mount.id), /派生方案.*页面控制器/);
  assert.throws(() => restoreInheritedUiObject(project, display.id), /派生方案.*页面控制器/);
  assert.deepEqual(project.ui.instances[0].components, [display]);
  project.ui.instances = undefined;
  project.ui.activeInstanceId = undefined;
  project.ui.components[2] = display;
  const fullCut = captureUiSelection(project, main, [root.id], { cut: true });
  assert.deepEqual(pasteUiSelection(project, fullCut, target), [root.id]);
  assert.equal(wiredDisplay(project, target, root.id).id, display.id);
  assert.deepEqual(uiPageComponents(project, main), []);
  removeUiObjects(project, [root.id]);
  assert.deepEqual(uiPageComponents(project, target), []);
});

test('placing in a base scheme cannot break an existing stage wire in a derived scheme', () => {
  const { project, root, mount, display } = fixture();
  const captured = captureUiSelection(project, main, [root.id]);
  const prefab = createUiPrefab(project, main, [root.id], '演出卡预制体');
  project.ui.components = [];
  project.ui.instances = [{ id: 'derived', name: '派生方案', components: [root, mount, display] }];
  const before = structuredClone(project);
  assert.throws(() => pasteUiSelection(project, captured, main), /派生方案.*只支持一个演出显示联动/);
  assert.throws(() => instantiateUiPrefab(project, prefab.id, main, {}), /派生方案.*只支持一个演出显示联动/);
  assert.deepEqual(project, before);
});

test('whole prefab materialization, managed copy and source changes preserve independent stage wires', () => {
  const { project, root } = fixture();
  const prefab = createUiPrefab(project, main, [root.id], '演出卡预制体');
  const templateRoot = prefab.components.find(item => item.id === prefab.rootId)!;
  const templateDisplay = prefab.components.find(item => item.stageDisplay)!;
  assert.deepEqual(templateRoot.controller?.routes, [{ kind: 'stageDisplay', targetId: templateDisplay.id }]);
  const firstRoot = instantiateUiPrefab(project, prefab.id, target, {});
  const firstRecord = project.ui.prefabInstances!.find(item => item.rootId === firstRoot)!;
  const firstDisplayId = firstRecord.ids[templateDisplay.id];
  assert.equal(wiredDisplay(project, target, firstRoot).id, firstDisplayId);
  const before = structuredClone(project);
  assert.throws(() => instantiateUiPrefab(project, prefab.id, target, {}), /只支持一个演出显示联动/);
  assert.deepEqual(project, before);
  const [copyRoot] = pasteUiSelection(project, captureUiSelection(project, target, [firstRoot]), second);
  const copyRecord = project.ui.prefabInstances!.find(item => item.rootId === copyRoot)!;
  assert.notEqual(copyRecord.ids[templateDisplay.id], firstDisplayId);
  assert.equal(wiredDisplay(project, second, copyRoot).id, copyRecord.ids[templateDisplay.id]);
  assert.deepEqual(copyRecord.baseline.components.find(item => item.id === prefab.rootId)?.controller?.routes, templateRoot.controller?.routes);

  const liveDefinition = project.ui.prefabs!.find(item => item.id === prefab.id)!;
  liveDefinition.components.find(item => item.id === templateDisplay.id)!.stageDisplay!.fit = 'contain';
  liveDefinition.revision++;
  for (const record of project.ui.prefabInstances!) {
    assert.equal(record.baseline.components.find(item => item.id === templateDisplay.id)?.stageDisplay?.fit, 'cover');
  }
  assert.deepEqual(planUiPrefabUpdate(project, firstRecord.id).problems, []);
  updateUiPrefabInstance(project, firstRecord.id);
  const updated = wiredDisplay(project, target, firstRoot);
  assert.equal(updated.id, firstDisplayId);
  assert.equal(updated.stageDisplay!.fit, 'contain');
  assert.equal(wiredDisplay(project, second, copyRoot).stageDisplay!.fit, 'cover');

  const definition = project.ui.prefabs![0];
  definition.components = definition.components.filter(item => item.id !== templateDisplay.id);
  definition.components.find(item => item.id === definition.rootId)!.controller!.routes = [];
  const otherController = control('external_controller', 'custom', 'panel', { objectRoot: true, controller: { version: 1, routes: [{ kind: 'stageDisplay', targetId: firstDisplayId }] } });
  const placedRoot = uiPageComponents(project, target).find(item => item.id === firstRoot)!;
  placedRoot.controller!.routes = [];
  uiPageComponents(project, target).push(otherController);
  const blocked = planUiPrefabUpdate(project, firstRecord.id);
  assert.equal(blocked.candidate, undefined);
  assert.match(blocked.problems.join(' '), /仍被引用|仍引用/);
});

test('controller-only prefab and its updates never store recipient stage IDs or fitting', () => {
  const { project, root, display } = fixture();
  const prefab = createUiControllerPrefab(project, main, root.id, '演出显示逻辑');
  assert.deepEqual(prefab.components[0].controller, { version: 1, routes: [], openSlots: [{ kind: 'stageDisplay' }] });
  assert.equal(prefab.components.some(item => item.stageDisplay), false);
  assert.equal(JSON.stringify(prefab).includes(display.id), false);
  const rootId = instantiateUiPrefab(project, prefab.id, target, {});
  const record = project.ui.prefabInstances![0];
  const peers = uiPageComponents(project, target), local = peers.find(item => item.id === rootId)!;
  const recipient = control('local_stage', 'custom', 'panel', { objectId: rootId, x: 0, y: 0, width: 1, height: 1, stageDisplay: { version: 1, fit: 'contain' } });
  peers.push(recipient);
  local.controller = { version: 1, routes: [{ kind: 'stageDisplay', targetId: recipient.id }], openSlots: [{ kind: 'action', action: 'quit' }] };
  updateUiPrefabFromInstance(project, record.id);
  assert.deepEqual(prefab.components[0].controller?.openSlots, [{ kind: 'stageDisplay' }, { kind: 'action', action: 'quit' }]);
  assert.deepEqual(prefab.components[0].controller?.routes, []);
  assert.equal(JSON.stringify(prefab).includes(recipient.id), false);
  updateUiPrefabInstance(project, record.id);
  assert.deepEqual(wiredDisplay(project, target, rootId).stageDisplay, recipient.stageDisplay);
  const copied = captureUiSelection(project, target, [rootId]);
  const [newId] = pasteUiSelection(project, copied, second);
  assert.notEqual(wiredDisplay(project, second, newId).id, recipient.id);
  projectSchema.parse(project);
});

test('extension packages remap stage routes and require format 16 without asset or variable dependencies', () => {
  const { project, root, display } = fixture();
  const prefab = createUiControllerPrefab(project, main, root.id, '演出槽位');
  const selection = { pages: ['main' as const], blueprints: [], prefabs: [prefab.id] };
  const built = buildExtension(project, selection, metadata, {});
  assert.deepEqual(built.problems, []);
  assert.ok(built.project && built.manifest);
  assert.equal(built.project.schemaVersion, uiStageDisplayProjectFormat);
  const source = { project: built.project, manifest: { ...built.manifest, project: sha256(JSON.stringify(built.project)) } };
  const contents = packageContents(source);
  assert.deepEqual(contents.problems, []);
  assert.deepEqual(contents.bindings, []);
  assert.deepEqual(contents.gameData, []);
  assert.deepEqual(contents.resources.map(item => item.kind).sort(), ['page', 'prefab']);
  const installed = expectCandidate(install(createProject('接收作品'), source));
  assert.equal(installed.schemaVersion, uiStageDisplayProjectFormat);
  assert.equal(pageAndBindingFormat(installed), uiStageDisplayProjectFormat);
  assert.equal(pageAndBindingFormat({ ...installed, ui: { ...installed.ui, prefabs: [] } }), uiStageDisplayProjectFormat);
  const adopted = adopt(installed, metadata.id, 'page_main');
  const owner = uiPageComponents(adopted, main).find(item => item.controller?.routes.length)!;
  assert.notEqual(owner.id, root.id);
  const received = wiredDisplay(adopted, main, owner.id);
  assert.notEqual(received.id, display.id);
  assert.deepEqual(received.stageDisplay, display.stageDisplay);

  display.stageDisplay!.fit = 'contain';
  const upgrade = buildExtension(project, selection, { ...metadata, version: '2.0.0' }, {});
  assert.deepEqual(upgrade.problems, []);
  assert.ok(upgrade.project && upgrade.manifest);
  const updated = expectCandidate(install(adopted, { project: upgrade.project, manifest: { ...upgrade.manifest, project: sha256(JSON.stringify(upgrade.project)) } }));
  const updatedDisplay = wiredDisplay(updated, main, owner.id);
  assert.equal(updatedDisplay.id, received.id);
  assert.equal(updatedDisplay.stageDisplay!.fit, 'contain');

  delete display.stageDisplay;
  assert.match(draftExtension(project, selection, metadata).problems.join(' '), /请选择挂在同页空对象上的演出显示组件/);
  const invalid = structuredClone(project.ui.prefabs![0]);
  invalid.components[0].controller!.openSlots!.push({ kind: 'stageDisplay' });
  assert.match(uiPrefabProblems(project, invalid).join(' '), /重复的系统专用槽位/);
});
