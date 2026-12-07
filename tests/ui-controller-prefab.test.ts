import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintGraph } from '../src/core/blueprint';
import { buildExtension } from '../src/core/extension-authoring';
import { packageContents, type ExtensionSource } from '../src/core/extension-package';
import { createProject, projectSchema, type Project, type UiComponent, type UiPrefab } from '../src/core/model';
import { pageAndBindingFormat, uiControllerReuseProjectFormat } from '../src/core/project-format';
import { projectReferences } from '../src/core/project-references';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { createUiControllerPrefab, createUiPrefab, instantiateUiPrefab, uiPrefabProblems } from '../src/core/ui-prefab';
import { planUiPrefabUpdate, restoreUiPrefabField, uiPrefabRestoreProblem, updateUiPrefabFromInstance, updateUiPrefabInstance } from '../src/core/ui-prefab-update';
import { uiPageOpeningPresets } from '../src/core/ui-page-opening';
import { control, expectCandidate, install, sha256 } from './helpers/extension-packages';

const main = 'ui:main';

function fixture() {
  const project = createProject('逻辑预制体 · 作者');
  const graph = createBlueprintGraph('function', '作者可复用的蓝图');
  const button = control('author_button', 'main', 'button', { text: '作者自己的按钮', action: 'return' });
  const text = control('author_text', 'main', 'text', { text: '作者专属装饰' });
  const owner = control('author_owner', 'main', 'panel', { name: '作者对象', objectRoot: true, style: { opacity: .3 },
    controller: { version: 1, routes: [
      { kind: 'action', action: 'blueprint', blueprintId: graph.id, targetId: button.id },
      { kind: 'display', property: 'text', parameterId: 'author_caption', targetId: text.id },
    ] } });
  project.ui.components = [owner, button, text];
  project.variables.push({ id: 'author_caption', name: '标题参数', type: 'string', initial: '作者初值', persistent: false });
  project.blueprints.push(graph);
  return { project, owner, button, text, graph };
}

function pack(project: Project, prefab: UiPrefab, version: string): ExtensionSource {
  const built = buildExtension(project, { pages: [], prefabs: [prefab.id], blueprints: [] }, {
    id: 'test.controller-prefab', name: '逻辑预制体', version, author: '测试作者', license: 'CC0',
  }, {});
  assert.deepEqual(built.problems, []);
  assert.ok(built.project && built.manifest);
  return { project: built.project, manifest: { ...built.manifest, project: sha256(JSON.stringify(built.project)) } };
}

function connect(component: UiComponent, index: number, targetId: string) {
  const controller = component.controller!;
  const [slot] = controller.openSlots!.splice(index, 1);
  if (!controller.openSlots!.length) delete controller.openSlots;
  controller.routes.push({ ...slot, targetId });
}

test('controller-only capture keeps source slots but never stores original aims, layout or appearance', () => {
  const { project, owner, button, text, graph } = fixture();
  const controls = structuredClone(project.ui.components);
  assert.throws(() => createUiPrefab(project, main, [owner.id], '普通预制体'), /同一页|外部控件/);
  const prefab = createUiControllerPrefab(project, main, owner.id, '可共享的控制器');
  const root = prefab.components[0];
  assert.equal(prefab.controllerOnly, true);
  assert.equal(prefab.components.length, 1);
  assert.notEqual(root.id, owner.id);
  assert.equal(root.style, undefined);
  assert.deepEqual(root.controller?.routes, []);
  assert.deepEqual(root.controller?.openSlots, [
    { kind: 'action', action: 'blueprint', blueprintId: graph.id },
    { kind: 'display', property: 'text', parameterId: 'author_caption' },
  ]);
  for (const id of [owner.id, button.id, text.id]) assert.ok(!JSON.stringify(prefab).includes(id));
  assert.deepEqual(project.ui.components, controls);
  assert.ok(projectReferences(project).some(ref => ref.kind === 'graph' && ref.id === graph.id && ref.path.includes('openSlots')));
  assert.ok(projectReferences(project).some(ref => ref.kind === 'variable' && ref.id === 'author_caption' && ref.path.includes('openSlots')));
  projectSchema.parse(project);
});

test('extension upgrade and explicit instance upgrade preserve recipient targets and import newly offered unconnected slots', () => {
  const { project, owner, button, text, graph } = fixture();
  const prefab = createUiControllerPrefab(project, main, owner.id, '可共享的控制器');
  const source = pack(project, prefab, '1.0.0'), contents = packageContents(source);
  assert.deepEqual(contents.problems, []);
  assert.deepEqual(contents.bindings.map(binding => [binding.id, binding.access]), [['author_caption', 'read']]);
  const target = createProject('接收工程');
  target.variables.push({ id: 'receiver_caption', name: '接收者的文字', type: 'string', initial: '读者初值', persistent: false });
  target.ui.components = [control('receiver_button', 'main', 'button'), control('receiver_text', 'main', 'text')];
  const live = expectCandidate(install(target, source, { bindings: { author_caption: 'receiver_caption' } }));
  const definition = live.ui.prefabs![0], graphId = live.extensions!.installed[0].idMap[graph.id];
  const rootId = instantiateUiPrefab(live, definition.id, main, { receiver_caption: 'receiver_caption' });
  const root = live.ui.components.find(component => component.id === rootId)!, instanceId = live.ui.prefabInstances![0].id;
  assert.deepEqual(root.controller?.openSlots, [
    { kind: 'action', action: 'blueprint', blueprintId: graphId },
    { kind: 'display', property: 'text', parameterId: 'receiver_caption' },
  ]);
  connect(root, 0, 'receiver_button');
  connect(root, 0, 'receiver_text');
  const routes = structuredClone(root.controller!.routes);
  const lookup = resolveUiControllerPage(live, live.ui.components, main);
  assert.deepEqual(lookup.problems, []);
  assert.equal(lookup.components.find(component => component.id === 'receiver_button')?.blueprintId, graphId);
  assert.equal(lookup.components.find(component => component.id === 'receiver_text')?.propertyControls?.text.parameterId, 'receiver_caption');

  prefab.components[0].controller!.openSlots!.push({ kind: 'action', action: 'quit' }); prefab.revision++;
  const next = expectCandidate(install(live, pack(project, prefab, '2.0.0')));
  assert.deepEqual(next.ui.components.find(component => component.id === rootId)?.controller, root.controller);
  const plan = planUiPrefabUpdate(next, instanceId);
  assert.deepEqual(plan.problems, []);
  updateUiPrefabInstance(next, instanceId);
  const updated = next.ui.components.find(component => component.id === rootId)!;
  assert.deepEqual(updated.controller?.routes, routes);
  assert.deepEqual(updated.controller?.openSlots, [{ kind: 'action', action: 'quit' }]);
  for (const id of [owner.id, button.id, text.id]) assert.ok(!JSON.stringify(next).includes(id));
  assert.deepEqual(next.ui.components.filter(component => component.id !== rootId), target.ui.components);
  assert.deepEqual(projectSchema.parse(next).ui.components.find(component => component.id === rootId)?.controller, updated.controller);
});

test('writing logic back preserves source identity and never writes the recipient’s wire or appearance', () => {
  const { project, owner } = fixture();
  const prefab = createUiControllerPrefab(project, main, owner.id, '逻辑写回');
  const rootId = instantiateUiPrefab(project, prefab.id, main, { author_caption: 'author_caption' });
  const instance = project.ui.prefabInstances![0], root = project.ui.components.find(item => item.id === rootId)!;
  root.style = { opacity: .2 };
  project.ui.components.push(control('local_button', 'main', 'button'));
  connect(root, 0, 'local_button');
  updateUiPrefabFromInstance(project, instance.id);
  assert.equal(prefab.revision, 1);
  root.controller!.openSlots!.push({ kind: 'action', action: 'quit' });
  updateUiPrefabFromInstance(project, instance.id);
  assert.equal(prefab.revision, 2);
  assert.deepEqual(prefab.components[0].controller?.routes, []);
  assert.equal(prefab.components[0].style, undefined);
  assert.ok(!JSON.stringify(prefab).includes('local_button'));
  updateUiPrefabInstance(project, instance.id);
  const updated = project.ui.components.find(item => item.id === rootId)!;
  assert.equal(updated.controller?.routes[0].targetId, 'local_button');
  assert.deepEqual(updated.controller?.openSlots!.map(slot => slot.kind), ['display', 'action']);
  assert.deepEqual(updated.style, { opacity: .2 });
});

test('page interface references cannot escape a standalone logic prefab or be guessed by label', () => {
  const { project, owner } = fixture();
  owner.controller!.openSlots = [{ kind: 'pageInput', pageId: main, parameterId: 'author_page_title', property: 'text' }];
  const before = structuredClone(project);
  assert.throws(() => createUiControllerPrefab(project, main, owner.id, '不能分享'), /预制体不能隐式读取原页面/);
  assert.deepEqual(project, before);
  delete owner.controller!.openSlots;
  const valid = createUiControllerPrefab(project, main, owner.id, '正常资源');
  valid.components[0].controller!.routes.push({ kind: 'text', binding: 'title', targetId: 'author_text' });
  assert.ok(uiPrefabProblems(project, valid).length > 0);
  assert.equal(projectSchema.safeParse(project).success, false);
});

test('placing a controller on another page keeps its declared slot and source intact', () => {
  const project = createProject('页面限定的控制器');
  project.ui.components = [control('dialogue_controller', 'say', 'panel', { objectRoot: true,
    controller: { version: 1, routes: [], openSlots: [{ kind: 'action', action: 'advanceDialogue' }] } })];
  const prefab = createUiControllerPrefab(project, 'ui:say', 'dialogue_controller', '对白逻辑');
  const before = structuredClone(prefab);
  const generic = instantiateUiPrefab(project, prefab.id, main, {});
  assert.deepEqual(project.ui.components.find(component => component.id === generic)?.controller?.openSlots, [{ kind: 'action', action: 'advanceDialogue' }]);
  assert.deepEqual(prefab, before);
  const placed = instantiateUiPrefab(project, prefab.id, 'ui:say', {});
  assert.deepEqual(project.ui.components.find(component => component.id === placed)?.controller?.openSlots, [{ kind: 'action', action: 'advanceDialogue' }]);
});

test('an empty logic prefab still requires the reuse format after clearing its last slot', () => {
  const project = createProject('允许清空控制器逻辑');
  project.ui.components = [control('empty_controller', 'main', 'panel', { objectRoot: true,
    controller: { version: 1, routes: [], openSlots: [{ kind: 'action', action: 'quit' }] } })];
  const prefab = createUiControllerPrefab(project, main, 'empty_controller', '可清空的逻辑');
  const rootId = instantiateUiPrefab(project, prefab.id, main, {});
  const root = project.ui.components.find(component => component.id === rootId)!;
  delete root.controller!.openSlots;
  updateUiPrefabFromInstance(project, project.ui.prefabInstances![0].id);
  assert.equal(prefab.components[0].controller?.openSlots, undefined);
  project.ui.components = [root];
  project.ui.prefabInstances![0].baseline = structuredClone(prefab);
  assert.equal(pageAndBindingFormat(project), uiControllerReuseProjectFormat);
  delete project.ui.prefabs;
  assert.equal(pageAndBindingFormat(project), uiControllerReuseProjectFormat);
});

test('纯逻辑预制体保存和写回控制器自身的开关，不把实例接线写进来源', () => {
  const { project, owner } = fixture();
  owner.controller!.enabled = false;
  const prefab = createUiControllerPrefab(project, main, owner.id, '可停用逻辑');
  assert.equal(prefab.components[0].controller!.enabled, false);
  const rootId = instantiateUiPrefab(project, prefab.id, main, { author_caption: 'author_caption' });
  const instanceId = project.ui.prefabInstances![0].id, root = project.ui.components.find(component => component.id === rootId)!;
  assert.equal(root.controller!.enabled, false);
  project.ui.components.push(control('local_confirm_button', 'main', 'button'));
  connect(root, 0, 'local_confirm_button');
  root.controller!.enabled = true;
  updateUiPrefabFromInstance(project, instanceId);
  assert.equal(prefab.revision, 2); assert.equal(prefab.components[0].controller!.enabled, true);
  assert.deepEqual(prefab.components[0].controller!.routes, []);
  assert.ok(!JSON.stringify(prefab).includes('local_confirm_button'));
  updateUiPrefabInstance(project, instanceId);
  const current = project.ui.components.find(component => component.id === rootId)!;
  delete current.controller!.enabled;
  updateUiPrefabFromInstance(project, instanceId);
  const written = project.ui.prefabs!.find(candidate => candidate.id === prefab.id)!;
  assert.equal(Object.hasOwn(written.components[0].controller!, 'enabled'), false);
  assert.equal(current.controller!.routes[0].targetId, 'local_confirm_button');
});

test('来源增加槽位时保留本地停用和已连接目标，恢复启用字段不重置接线', () => {
  const project = createProject('保留控制器覆盖');
  const owner = control('author_controller', 'main', 'panel', { objectRoot: true, controller: { version: 1, routes: [], openSlots: [{ kind: 'action', action: 'quit' }] } });
  const target = control('local_button', 'main', 'button'); project.ui.components = [owner, target];
  const prefab = createUiControllerPrefab(project, main, owner.id, '更新槽位');
  const localId = instantiateUiPrefab(project, prefab.id, main, {}), inheritedId = instantiateUiPrefab(project, prefab.id, main, {});
  const [local, inherited] = project.ui.prefabInstances!, controller = project.ui.components.find(component => component.id === localId)!;
  connect(controller, 0, target.id); controller.controller!.enabled = false;
  prefab.components[0].controller!.openSlots!.push({ kind: 'action', action: 'return' }); prefab.revision++;
  updateUiPrefabInstance(project, local.id);
  const current = project.ui.components.find(component => component.id === localId)!;
  assert.equal(current.controller!.enabled, false);
  assert.deepEqual(current.controller!.routes, [{ kind: 'action', action: 'quit', targetId: target.id }]);
  assert.deepEqual(current.controller!.openSlots, [{ kind: 'action', action: 'return' }]);
  const beforeRestore = structuredClone(project);
  for (const path of ['controller', 'controller.routes', 'controller.openSlots']) {
    assert.match(uiPrefabRestoreProblem(local, path) ?? '', /控制器中调整接线/);
    assert.throws(() => restoreUiPrefabField(project, local.id, localId, path), /控制器中调整接线/);
  }
  assert.deepEqual(project, beforeRestore);
  assert.equal(uiPrefabRestoreProblem(local, 'controller.enabled'), undefined);
  restoreUiPrefabField(project, local.id, localId, 'controller.enabled');
  assert.equal(Object.hasOwn(current.controller!, 'enabled'), false); assert.equal(current.controller!.routes[0].targetId, target.id);
  assert.deepEqual(current.controller!.openSlots, [{ kind: 'action', action: 'return' }]);
  const source = project.ui.prefabs![0]; source.components[0].controller!.enabled = false; source.revision++;
  updateUiPrefabInstance(project, inherited.id);
  assert.equal(project.ui.components.find(component => component.id === inheritedId)?.controller?.enabled, false);
});

test('确认槽位可在任意页面复用；没有确认请求时由运行上下文禁用，而不是改变页面打开方式', () => {
  const project = createProject('确认页逻辑复用'), slots = [{ kind: 'action', action: 'confirmYes' }, { kind: 'action', action: 'confirmNo' }] as const;
  const owner = control('confirm_logic', 'messageBox', 'panel', { objectRoot: true, controller: { version: 1, routes: [], openSlots: [...slots] } });
  project.ui.components = [owner];
  project.ui.customPages = [
    { id: 'risk_dialog', name: '危险确认', modal: true, opening: uiPageOpeningPresets.dialog.value, components: [] },
    { id: 'independent', name: '独立页面', modal: true, opening: uiPageOpeningPresets.page.value, components: [] },
    { id: 'hud', name: '常驻覆盖层', modal: false, opening: uiPageOpeningPresets.hud.value, components: [] },
  ];
  const prefab = createUiControllerPrefab(project, 'ui:messageBox', owner.id, '确认与取消');
  for (const pageId of ['independent', 'hud', main]) {
    const opening = structuredClone(project.ui.customPages.find(page => page.id === pageId)?.opening);
    instantiateUiPrefab(project, prefab.id, pageId, {});
    assert.deepEqual(project.ui.customPages.find(page => page.id === pageId)?.opening, opening);
  }
  const placed = instantiateUiPrefab(project, prefab.id, 'risk_dialog', {});
  const instanceId = project.ui.prefabInstances!.find(instance => instance.rootId === placed)!.id;
  assert.deepEqual(planUiPrefabUpdate(project, instanceId).problems, []);
  const captured = createUiControllerPrefab(project, 'risk_dialog', placed, '弹窗内保存');
  const builtin = instantiateUiPrefab(project, captured.id, 'ui:messageBox', {});
  assert.deepEqual(project.ui.components.find(component => component.id === builtin)?.controller?.openSlots, slots);
  project.ui.customPages[0].opening = uiPageOpeningPresets.hud.value;
  assert.deepEqual(planUiPrefabUpdate(project, instanceId).problems, []);
  assert.doesNotThrow(() => createUiControllerPrefab(project, 'risk_dialog', placed, '普通页面来源'));
  assert.doesNotThrow(() => updateUiPrefabFromInstance(project, instanceId));
  assert.deepEqual(project.ui.customPages[0].opening, uiPageOpeningPresets.hud.value);
});
