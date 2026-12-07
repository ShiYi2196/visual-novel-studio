import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuthoringProject, createProject, projectSchema } from '../src/core/model';
import { buildUiConfirmationLayout } from '../src/core/ui-confirmation-layout';
import { attachRouteComponent } from '../scripts/lib/route-component-fixture';
import { localComponentRoutesProblem, moveRoutesToComponents } from '../src/core/ui-local-component-routes';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { confirmationMessageReceiver, nativeConfirmationSlots } from '../src/core/ui-native-confirmation';
import { baseConfirmationInterface } from '../src/core/ui-confirmation-schema';
import { isUiStageDisplayActive } from '../src/core/ui-stage-display';
import { instantiateUiPrefab, uiPrefabProblems } from '../src/core/ui-prefab';
import { systemUiPrefabSource } from '../src/core/ui-system-prefabs';
import { createConfirmationPage } from '../src/core/game-flow';
import { mutateProject } from '../src/core/project-mutation';
import { gameRuntimeSlots } from '../src/core/game-runtime';
import { uiPropertyControlSnapshot } from '../src/core/ui-property-control-snapshot';
import { planResourceShare, mergeResourceShare } from '../src/core/resource-share';
import { validateProject } from '../src/core/validate';

function legacy() {
  const project = createProject('旧确认框');
  const layout = buildUiConfirmationLayout({ pageId: 'ui:messageBox', colors: project.ui, makeId: role => 'test_' + role });
  project.ui.components = layout.components;
  project.ui.pages = { messageBox: { layout: 'custom' } };
  project.ui.pageInterfaces = { 'ui:messageBox': baseConfirmationInterface() };
  const owner = layout.components.find(component => component.id === layout.windowRootId)!;
  delete layout.components.find(component => component.id === layout.textId)!.propertyControls;
  for (const component of layout.components) if (component.kind === 'button') { delete component.action; delete component.nativeSlot; }
  owner.controller = { version: 1, routes: [layout.messageRoute, ...layout.actionRoutes] };
  project.schemaVersion = 32;
  return { project, layout, owner };
}

test('确认接线一次移到文字和按钮，保存及撤销保留原挂载、定义和布局', () => {
  const { project, layout, owner } = legacy();
  attachRouteComponent(project, owner, owner.controller!.routes);
  delete owner.controller;
  const instanceId = owner.scriptBehaviors![0].id;
  const before = structuredClone(project);
  const updated = mutateProject(project, draft => moveRoutesToComponents(draft, 'ui:messageBox', owner.id, instanceId));
  assert.deepEqual(project, before);
  assert.deepEqual(updated.blueprints, project.blueprints);
  assert.equal(updated.ui.components.find(component => component.id === owner.id)!.scriptBehaviors, undefined);
  const text = updated.ui.components.find(component => component.id === layout.textId)!;
  assert.deepEqual(text.propertyControls?.text?.stack?.base, { kind: 'pageInput', pageId: 'ui:messageBox', parameterId: 'message' });
  assert.equal(confirmationMessageReceiver(text, 'ui:messageBox'), true);
  assert.deepEqual(nativeConfirmationSlots(updated.ui.components), { message: false, yes: false, no: false });
  assert.deepEqual(projectSchema.parse(JSON.parse(JSON.stringify(updated))), updated);
  assert.deepEqual(resolveUiControllerPage(updated, updated.ui.components, 'ui:messageBox').problems, []);
});

test('停用、锁定、已有动作、跨对象、继承和预制体关联均原子拒绝', () => {
  const cases: ((fixture: ReturnType<typeof legacy>) => void)[] = [
    ({ owner }) => { owner.controller!.enabled = false; },
    ({ owner }) => { owner.editor = { locked: true }; },
    ({ project, layout }) => { project.ui.components.find(component => component.id === layout.buttonIds.confirmYes)!.action = 'return'; },
    ({ project, layout }) => { delete project.ui.components.find(component => component.id === layout.objectId)!.parentId; },
    ({ project }) => { project.ui.instances = [{ id: 'other', name: '另一方案', components: [] }]; },
    ({ project, owner }) => { const source = systemUiPrefabSource(project, 'confirmationWindow', 'ui:messageBox'); project.ui.prefabInstances = [{ id: 'test_instance', prefabId: source.id, pageId: 'ui:messageBox', rootId: owner.id, ids: { [source.rootId]: owner.id }, bindings: {}, baseline: source }]; },
  ];
  for (const change of cases) {
    const fixture = legacy(); change(fixture); const before = structuredClone(fixture.project);
    assert.ok(localComponentRoutesProblem(fixture.project, 'ui:messageBox', fixture.owner.id));
    assert.throws(() => moveRoutesToComponents(fixture.project, 'ui:messageBox', fixture.owner.id));
    assert.deepEqual(fixture.project, before);
  }
});

test('新空白作品无需简单接线；设置直接关联普通参数且保留预制体绑定', () => {
  const project = createAuthoringProject('普通参数');
  assert.deepEqual(validateProject(project), []);
  assert.equal(project.schemaVersion, 48);
  assert.equal(project.ui.components.some(component => component.controller), false);
  assert.ok(project.ui.components.filter(component => component.scriptBehaviors?.some(behavior => behavior.definition)).every(component => component.scriptBehaviors!.every(behavior => behavior.graphId === 'studio_dialogue_display')));
  const title = project.ui.components.find(component => component.propertyControls?.text?.stack?.base.kind === 'content')!;
  assert.equal(uiPropertyControlSnapshot(project, title).component.text, '普通参数');
  const slots = new Set(gameRuntimeSlots(project).flatMap(slot => slot.binding.source === 'parameter' ? [slot.binding.parameterId] : []));
  const controls = project.ui.components.filter(component => component.page === 'preferences' && ['preference', 'preferenceChoice'].includes(component.kind));
  assert.equal(controls.length, 12);
  assert.ok(controls.every(component => component.parameterId && slots.has(component.parameterId) && !component.preference));
  for (const source of project.ui.prefabs!) assert.deepEqual(uiPrefabProblems(project, source), [], source.name);
  assert.deepEqual(nativeConfirmationSlots(project.ui.components), { message: false, yes: false, no: false });
});

test('确认预制体分享后按确认接口读取输入，普通页保留实例动态来源', () => {
  const sourceProject = createProject();
  const source = systemUiPrefabSource(sourceProject, 'confirmationWindow', 'ui:messageBox');
  sourceProject.ui.prefabs = [source];
  assert.deepEqual(uiPrefabProblems(sourceProject, source), []);
  const share = planResourceShare(sourceProject, ['prefab:' + source.id]);
  assert.deepEqual(share.problems, []); assert.ok(share.data);
  const copied = mergeResourceShare(createProject(), share.data);
  const project = copied.project, prefab = project.ui.prefabs![0];
  const dialog = createConfirmationPage(project, '新宿主'); dialog.page.components = [];
  const root = instantiateUiPrefab(project, prefab.id, dialog.page.id, {});
  assert.ok(root);
  const message = dialog.page.components.find(component => component.propertyControls?.text?.stack)!;
  assert.deepEqual(message.propertyControls?.text?.stack?.base, { kind: 'pageInput', pageId: dialog.page.id, parameterId: 'message' });
  assert.ok(instantiateUiPrefab(project, prefab.id, 'ui:main', {}));
  assert.ok(project.ui.components.some(component => component.page === 'main' && component.propertyControls?.text?.stack?.base.kind === 'content'));
  assert.equal(project.ui.pageInterfaces?.['ui:main'], undefined);
  assert.deepEqual(projectSchema.parse(project), project);
});

test('演出显示独立启停；旧无来源组件仍需原路由，直接与旧路线冲突均诊断', () => {
  const project = createAuthoringProject();
  const peers = project.ui.components.filter(component => component.page === 'say');
  const display = peers.find(component => component.stageDisplay)!;
  const read = () => resolveUiControllerPage(project, peers, 'ui:say');
  assert.equal(read().components.filter(isUiStageDisplayActive).length, 1);
  display.active = false;
  assert.equal(read().components.filter(isUiStageDisplayActive).length, 0);
  delete display.active; delete display.stageDisplay!.source;
  assert.equal(read().components.filter(isUiStageDisplayActive).length, 0);
  const owner = peers.find(component => component.id === display.objectId)!;
  owner.controller = { version: 1, routes: [{ kind: 'stageDisplay', targetId: display.id }] };
  assert.equal(read().components.filter(isUiStageDisplayActive).length, 1);
  display.stageDisplay!.source = 'story';
  assert.ok(read().problems.some(problem => problem.message.includes('不能同时')));
  assert.equal(read().components.filter(isUiStageDisplayActive).length, 0);
});

test('输入整理保留有效数值范围，清掉仅由旧设置槽占用的元信息', () => {
  const { project, layout, owner } = legacy();
  project.variables.push({ id: 'value', name: '数值', type: 'number', initial: 2, persistent: false });
  const target = project.ui.components.find(item => item.id === layout.textId)!;
  target.kind = 'preference'; target.controlRange = { min: 0, max: 10, step: 1 };
  target.nativeSlot = 'preferences:musicVolume';
  owner.controller = { version: 1, routes: [{ kind: 'input', targetId: target.id, parameterId: 'value' }] };
  moveRoutesToComponents(project, 'ui:messageBox', owner.id);
  const updated = project.ui.components.find(item => item.id === target.id)!;
  assert.equal(updated.parameterId, 'value'); assert.equal(updated.nativeSlot, undefined);
  assert.deepEqual(updated.controlRange, { min: 0, max: 10, step: 1 });
});

