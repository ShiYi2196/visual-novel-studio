import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExtension } from '../src/core/extension-authoring';
import { createAuthoringProject, createProject, projectSchema, type Project, type UiComponent } from '../src/core/model';
import { audioSourceProjectFormat, gameRuntimeProjectFormat, pageAndBindingFormat } from '../src/core/project-format';
import { editableConfirmationInterface } from '../src/core/ui-dialog-contract';
import { gameRuntimeSlots } from '../src/core/game-runtime';
import { parameterPreferenceSource } from '../src/core/preferences';
import { mutateProject } from '../src/core/project-mutation';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { baseConfirmationInterface } from '../src/core/ui-confirmation-schema';
import { uiHierarchyProblems } from '../src/core/ui-hierarchy';
import { removeUiObjects } from '../src/core/ui-hierarchy-edit';
import { builtinUiPages, uiQuickButtons } from '../src/core/ui-page-catalog';
import { uiPropertyControlDesignSnapshot } from '../src/core/ui-property-control-snapshot';
import { detachUiPrefabInstance, instantiateUiPrefab, uiPrefabProblems } from '../src/core/ui-prefab';
import { planUiPrefabUpdate, updateUiPrefabFromInstance } from '../src/core/ui-prefab-update';
import { placeSystemUiPrefab, systemInstancesToUnpack, systemPrefabPlacementProblem } from '../src/core/ui-system-prefab-placement';
import { buildSystemUiPrefab, systemPrefabSourceId } from '../src/core/ui-system-prefabs';
import { createScreens } from '../src/runtime/screens';
import { expectCandidate, install, sha256 } from './helpers/extension-packages';

const objects = (project: Project, page: UiComponent['page']) => project.ui.components.filter(component => component.page === page);
const empty = (id: string, page: UiComponent['page'] = 'say'): UiComponent => ({ id, page, objectRoot: true, kind: 'panel', text: '', x: .1, y: .7, width: .8, height: .12 });

test('空白作品的所有内置页直接使用无外部依赖的对象化布局；最小导入种子保持原样', () => {
  const old = createProject();
  assert.deepEqual(old.ui.components, []); assert.equal(old.ui.pages, undefined); assert.equal(old.ui.prefabInstances, undefined);
  const project = projectSchema.parse(createAuthoringProject('无美术开场'));
  assert.deepEqual(project.assets, []); assert.deepEqual(project.ui.disabledPages, ['pause', 'chapterSelect', 'voiceSettings', 'staff', 'keyboard', 'chapterTitle']);
  const offered = (Object.keys(builtinUiPages) as (keyof typeof builtinUiPages)[]).filter(page => !builtinUiPages[page].authoringRetired);
  assert.deepEqual(Object.keys(project.ui.pages!).sort(), [...offered].sort());
  for (const page of offered) {
    assert.deepEqual(project.ui.pages?.[page], page === 'say' ? { layout: 'custom', showQuickMenu: false } : { layout: 'custom' });
    const parts = objects(project, page);
    assert.ok(parts.some(component => component.objectRoot)); assert.ok(parts.some(component => component.objectId));
    assert.ok(parts.every(component => (component.objectRoot && component.kind === 'panel' || component.objectId) && !component.assetId && !component.template && (!component.nativeSlot || component.page === 'messageBox')));
    assert.deepEqual(uiHierarchyProblems(parts), [], page);
    assert.deepEqual(resolveUiControllerPage(project, parts, 'ui:' + page).problems, [], page);
  }
  assert.deepEqual(project.ui.pageInterfaces?.['ui:messageBox'], editableConfirmationInterface());
  assert.equal(project.schemaVersion, audioSourceProjectFormat); assert.equal(pageAndBindingFormat(project), audioSourceProjectFormat);
  assert.equal(new Set(project.ui.components.map(component => component.id)).size, project.ui.components.length);
  assert.equal(project.ui.prefabs!.length, offered.length + 2);
  assert.equal(project.ui.prefabInstances!.length, project.ui.prefabs!.length);
  for (const instance of project.ui.prefabInstances!) {
    const source = project.ui.prefabs!.find(prefab => prefab.id === instance.prefabId)!;
    assert.deepEqual(source, instance.baseline);
    assert.deepEqual(uiPrefabProblems(project, source), [], source.name);
    assert.ok(project.ui.components.some(component => component.id === instance.rootId && `ui:${component.page}` === instance.pageId));
    const live = new Set(project.ui.components.flatMap(component => [component.id, ...(component.scriptBehaviors ?? []).map(behavior => behavior.id)]));
    assert.ok(Object.values(instance.ids).every(id => live.has(id)));
  }
});

test('空白设置的文字速度和自动间隔按实时数值及单位显示；不透明度与各路音量保持百分比', () => {
  const project = createAuthoringProject();
  let serial = 0;
  project.ui.components.push(...buildSystemUiPrefab(project, 'voiceSettings', 'ui:voiceSettings', () => 'legacy_voice_' + ++serial));
  const controls = (['preferences', 'voiceSettings'] as const).flatMap(page => resolveUiControllerPage(project, objects(project, page), `ui:${page}`).components);
  const readings = controls.filter(item => item.kind === 'text' && item.propertyControls?.text?.parameterId);
  const captions = () => readings.map(item => uiPropertyControlDesignSnapshot(project, item).component.text);
  assert.deepEqual(captions(), ['35 字/秒', '15 秒']);
  for (const [key, value] of [['textSpeed', 0], ['autoForwardTime', 1.5]] as const) {
    const binding = gameRuntimeSlots(project).find(slot => slot.key === key)?.binding;
    assert.ok(binding?.source === 'parameter');
    project.variables.find(variable => variable.id === binding.parameterId)!.initial = value;
  }
  assert.deepEqual(captions(), ['立即显示', '1.5 秒']);
  for (const key of ['textSpeed', 'autoForwardTime', 'dialogueOpacity', 'masterVolume', 'musicVolume', 'soundVolume', 'ambientVolume', 'voiceVolume', 'characterVolume'] as const) {
    const sliders = controls.filter(item => item.kind === 'preference' && (item.preference ?? (item.parameterId && parameterPreferenceSource(project, item.parameterId)?.preference)) === key);
    assert.ok(sliders.length, key); assert.ok(sliders.every(item => item.slider?.showPercentage === (key !== 'textSpeed' && key !== 'autoForwardTime')), key);
  }
});

test('快捷菜单是拥有独立来源和七个可拆改按钮的预制体；拆开删除事务不修改来源，可撤销', () => {
  const original = createAuthoringProject(), peers = objects(original, 'say');
  const instance = original.ui.prefabInstances!.find(item => item.prefabId === systemPrefabSourceId('quickMenu'))!;
  assert.deepEqual(uiPrefabProblems(original, instance.baseline), []);
  assert.deepEqual(planUiPrefabUpdate(original, instance.id, {}).problems, []);
  const inputs = peers.filter(component => component.kind === 'button');
  assert.deepEqual(inputs.map(button => button.action), uiQuickButtons.map(([action]) => action));
  for (const input of inputs) {
    const owner = peers.find(component => component.id === input.objectId)!;
    assert.equal(owner.parentId, instance.rootId);
    assert.deepEqual(peers.filter(component => component.objectId === owner.id).map(component => component.kind), ['image', 'text', 'button']);
    assert.ok(peers.find(component => component.objectId === owner.id && component.kind === 'image')?.style?.hoverBackground);
  }
  const ids = [inputs[0].objectId!];
  const updated = mutateProject(original, draft => {
    for (const owned of systemInstancesToUnpack(draft, 'ui:say', peers, ids)) detachUiPrefabInstance(draft, owned.id);
    removeUiObjects(draft, ids);
  });
  assert.equal(updated.ui.components.some(component => component.id === ids[0] || component.objectId === ids[0]), false);
  assert.deepEqual(original.ui.prefabs, updated.ui.prefabs); assert.ok(original.ui.components.some(component => component.id === ids[0]));
  assert.equal(objects(updated, 'say').filter(component => component.kind === 'button').length, 6);
  assert.equal(updated.ui.pages?.say?.showQuickMenu, false);
});

test('将快捷菜单放入选中对象会填充该对象，保留独立内部身份和关联；锁定和尺寸失败不写入', () => {
  const project = createProject(); const parent = empty('quick_host'); project.ui.components.push(parent);
  const invalid = structuredClone(project);
  assert.equal(systemPrefabPlacementProblem(project, 'quickMenu', 'ui:save'), undefined); assert.deepEqual(project, invalid);
  parent.editor = { locked: true }; assert.match(systemPrefabPlacementProblem(project, 'quickMenu', 'ui:say', parent.id)!, /解锁/);
  delete parent.editor; parent.width = .02; assert.match(systemPrefabPlacementProblem(project, 'quickMenu', 'ui:say', parent.id)!, /像素/);
  parent.width = .8;
  const root = placeSystemUiPrefab(project, 'quickMenu', 'ui:say', { parentId: parent.id });
  const item = objects(project, 'say').find(component => component.id === root)!;
  assert.deepEqual([item.parentId, item.x, item.y, item.width, item.height], [parent.id, 0, 0, 1, 1]);
  assert.equal(project.ui.pages?.say?.showQuickMenu, false); assert.equal(project.ui.pages?.say?.layout, undefined);
  assert.ok(project.ui.prefabInstances?.some(instance => instance.rootId === root));
  const second = placeSystemUiPrefab(project, 'quickMenu', 'ui:say', { linked: false });
  assert.notEqual(second, root); assert.equal(project.ui.prefabInstances?.length, 1);
  assert.equal(new Set(project.ui.components.map(component => component.id)).size, project.ui.components.length);
  assert.deepEqual(uiHierarchyProblems(objects(project, 'say')), []);
});

test('完整布局不覆盖原控件或派生方案；自定义确认框按目标页面而非原页面接线', () => {
  const project = createProject();
  project.ui.instances = [{ id: 'derived', name: '另一套布局', components: [empty('slot_host', 'save'), { ...empty('mine', 'save'), objectRoot: undefined, kind: 'saveSlots' }] }];
  const before = structuredClone(project);
  assert.throws(() => placeSystemUiPrefab(project, 'save', 'ui:save'), /派生方案/); assert.deepEqual(project, before);
  delete project.ui.instances;
  const root = placeSystemUiPrefab(project, 'save', 'ui:save'); assert.ok(project.ui.components.some(component => component.id === root));
  assert.equal(project.ui.pages?.save?.layout, 'custom'); assert.match(systemPrefabPlacementProblem(project, 'save', 'ui:save')!, /已有内容/);
  project.ui.customPages.push({ id: 'purchase', name: '购买', components: [], modal: true });
  assert.equal(systemPrefabPlacementProblem(project, 'messageBox', 'purchase'), undefined);
  project.ui.customPages[0].opening = { presentation: 'overlay', wait: true, input: 'block' };
  const window = placeSystemUiPrefab(project, 'messageBox', 'purchase'), parts = project.ui.customPages[0].components;
  const source = parts.find(component => component.propertyControls?.text?.stack)?.propertyControls?.text?.stack?.base;
  assert.deepEqual(source, { kind: 'pageInput', pageId: 'purchase', parameterId: 'message' }); assert.equal(project.ui.pageInterfaces?.purchase.inputs[0].id, 'message');
  assert.equal(parts.find(component => component.id === window)?.controller, undefined);
  assert.deepEqual(resolveUiControllerPage(project, parts, 'purchase').problems, []);
});

test('快捷菜单写回来源后，从官方目录再次放置也使用作者的修订', () => {
  const project = createProject(), root = placeSystemUiPrefab(project, 'quickMenu', 'ui:say');
  const instance = project.ui.prefabInstances!.find(item => item.rootId === root)!;
  const history = project.ui.components.find(item => item.text === '历史')!;
  history.text = '旅途回顾';
  updateUiPrefabFromInstance(project, instance.id);
  const source = project.ui.prefabs!.find(item => item.id === instance.prefabId)!;
  assert.equal(source.revision, 2); assert.ok(source.components.some(item => item.text === '旅途回顾'));
  const next = placeSystemUiPrefab(project, 'quickMenu', 'ui:say');
  const placed = project.ui.prefabInstances!.find(item => item.rootId === next)!;
  assert.equal(placed.baseline.revision, 2);
  assert.ok(project.ui.components.some(item => Object.values(placed.ids).includes(item.id) && item.text === '旅途回顾'));
});

test('确认窗口跨作品保留作者修改；普通页保留动态提示，确认页改接该页输入', () => {
  const project = createProject(), pageId = 'purchase';
  project.ui.customPages.push({ id: pageId, name: '购买', components: [], modal: true, opening: { presentation: 'overlay', wait: true, input: 'block' } });
  const root = placeSystemUiPrefab(project, 'messageBox', pageId);
  const instance = project.ui.prefabInstances!.find(item => item.rootId === root)!;
  const controls = project.ui.customPages[0].components;
  assert.equal(controls.filter(item => item.objectRoot && !item.parentId).length, 2);
  controls.find(item => item.text === '确定')!.text = '立即购买';
  updateUiPrefabFromInstance(project, instance.id);
  const window = project.ui.prefabs!.find(item => item.id === instance.prefabId)!;
  assert.ok(window.components.every(item => item.page === 'messageBox'));
  assert.ok(window.components.some(item => item.propertyControls?.text?.stack?.base.kind === 'content' && item.propertyControls.text.stack.base.binding === 'confirmation'));
  const built = buildExtension(project, { pages: [], blueprints: [], prefabs: [window.id] }, { id: 'sample.confirmation-window', name: '确认窗口', version: '1.0.0', author: '作者', license: '允许使用' }, {});
  assert.deepEqual(built.problems, []);
  const installed = expectCandidate(install(createProject(), { project: built.project!, manifest: { ...built.manifest!, project: sha256(JSON.stringify(built.project)) } }));
  const imported = installed.ui.prefabs!.find(item => item.name === window.name)!;
  assert.notEqual(imported.id, window.id); assert.notEqual(imported.rootId, window.rootId);
  const plain = instantiateUiPrefab(installed, imported.id, 'ui:main', {});
  assert.ok(installed.ui.components.some(component => component.id === plain));
  assert.ok(installed.ui.components.some(component => component.propertyControls?.text?.stack?.base.kind === 'content' && component.propertyControls.text.stack.base.binding === 'confirmation'));
  assert.equal(installed.ui.pageInterfaces?.['ui:main'], undefined);
  const destination = 'travel';
  installed.ui.customPages.push({ id: destination, name: '出发', components: [], modal: true, opening: { presentation: 'overlay', wait: true, input: 'block' } });
  (installed.ui.pageInterfaces ??= {})[destination] = baseConfirmationInterface();
  const placed = instantiateUiPrefab(installed, imported.id, destination, {}), rows = installed.ui.customPages[0].components;
  assert.ok(rows.some(item => item.id === placed));
  assert.deepEqual(rows.find(item => item.propertyControls?.text?.stack)?.propertyControls?.text?.stack?.base, { kind: 'pageInput', pageId: destination, parameterId: 'message' });
  assert.ok(rows.some(item => item.text === '立即购买')); assert.deepEqual(resolveUiControllerPage(installed, rows, destination).problems, []);
});

test('新作者界面生成真实标题动作、Ren’Py 对白标识、动态列表和无重复的快捷菜单', () => {
  const project = createAuthoringProject(), compiled = createScreens(project);
  const screen = (name: string) => compiled.split(`\nscreen ${name}(`)[1]?.split('\nscreen ')[0] ?? '';
  const start = objects(project, 'main').find(component => component.action === 'start')!;
  assert.ok(compiled.includes(`vn_component_${start.id}`)); assert.doesNotMatch(screen('main_menu'), /vn_main_start|vbox:/);
  assert.match(screen('quick_menu'), /and False:/); assert.match(compiled, /vn_dialogue_text .*id "what"/);
  assert.match(compiled, /use vn_choice_items\(items,/); assert.match(compiled, /use vn_skin_slots\(/);
  const binding = gameRuntimeSlots(project).find(slot => slot.key === 'dialogueOpacity')?.binding;
  assert.ok(binding?.source === 'parameter');
  assert.ok(compiled.includes(binding.parameterId));
  assert.ok(project.ui.components.some(component => component.propertyControls?.opacity?.stack?.base.kind === 'variable' && component.propertyControls.opacity.stack.base.variableId === binding.parameterId));
  assert.ok(project.ui.components.every(component => !component.style?.playerOpacity));
  const old = createScreens(createProject()); assert.match(old, /vn_main_start/); assert.doesNotMatch(old.split('screen quick_menu():')[1].split('screen vn_game_menu')[0], /and False:/);
});
