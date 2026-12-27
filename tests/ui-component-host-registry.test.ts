import assert from 'node:assert/strict';
import test from 'node:test';
import { fixtureList, managedListFixture } from '../scripts/lib/managed-lists-fixture';
import { scrollbarFixture, scrollbarIds } from '../scripts/lib/scrollbar-authoring-fixture';
import { createProject, projectSchema, type UiComponent } from '../src/core/model';
import { requireProjectFormat } from '../src/core/project-format';
import { createUiBuiltinMount, uiBuiltinCornerBadge, uiBuiltinFieldProblem } from '../src/core/ui-builtin-components';
import { uiBuiltinScrollbar, uiSystemPresenter } from '../src/core/ui-builtin-description';
import { uiComponentContract } from '../src/core/ui-component-registry';
import { insertUiObject } from '../src/core/ui-objects';
import type { BuiltinUiPage } from '../src/core/ui-page-catalog';
import { createUiPrefab, instantiateUiPrefab } from '../src/core/ui-prefab';
import { planUiPrefabUpdate, updateUiPrefabInstance } from '../src/core/ui-prefab-update';
import { pageSystemRoles } from '../src/core/ui-system-presenters';

function presenter(id: string, role: BuiltinUiPage) {
  const mount = createUiBuiltinMount(uiSystemPresenter, id);
  mount.builtin.fields.role = role;
  return mount;
}

function customPage() {
  const project = createProject('组件宿主'), pageId = 'reader';
  project.ui.customPages.push({ id: pageId, name: '阅读', modal: true, components: [] });
  const host = insertUiObject(project, pageId, undefined, { name: '阅读面板' });
  requireProjectFormat(project, uiSystemPresenter.minimumProjectFormat);
  return { project, pageId, host, components: project.ui.customPages[0].components };
}

test('同一宿主可声明不同系统用途，停用挂载仍占用对应的用途或普通组件类型', () => {
  const { project, host } = customPage();
  host.scriptBehaviors = [presenter('settings', 'preferences'), presenter('log', 'history')];
  assert.deepEqual(uiComponentContract(project, host).mountedBuiltins.map(item => item.problem), [undefined, undefined]);
  host.scriptBehaviors.push({ ...presenter('second_log', 'history'), enabled: false });
  const [settings, history, duplicate] = uiComponentContract(project, host).mountedBuiltins;
  assert.equal(settings.problem, undefined);
  assert.match(history.problem ?? '', /相同的系统呈现用途/);
  assert.equal(duplicate.problem, history.problem);

  const image: UiComponent = { id: 'image', page: 'custom', kind: 'image', objectId: host.id, text: '', x: 0, y: 0, width: 1, height: 1 };
  image.scriptBehaviors = [createUiBuiltinMount(uiBuiltinCornerBadge, 'first'), { ...createUiBuiltinMount(uiBuiltinCornerBadge, 'second'), enabled: false }];
  for (const item of uiComponentContract(project, image, [host, image]).mountedBuiltins) assert.match(item.problem ?? '', /只能添加一个“图标角标”/);
});

function presenterPrefab(localRole: BuiltinUiPage) {
  const { project, pageId, host, components } = customPage();
  const prefab = createUiPrefab(project, pageId, [host.id], '阅读面板');
  const rootId = instantiateUiPrefab(project, prefab.id, pageId, {});
  const instance = project.ui.prefabInstances!.find(item => item.rootId === rootId)!;
  prefab.components.find(item => item.id === prefab.rootId)!.scriptBehaviors = [presenter('source_log', 'history')];
  prefab.revision++;
  components.find(item => item.id === rootId)!.scriptBehaviors = [presenter('local_role', localRole)];
  assert.doesNotThrow(() => projectSchema.parse(project));
  return { project, pageId, instance };
}

test('来源与实例分别新增不同系统用途时保留双方挂载身份和顺序', () => {
  const { project, pageId, instance } = presenterPrefab('preferences');
  updateUiPrefabInstance(project, instance.id);
  const updated = project.ui.prefabInstances!.find(item => item.id === instance.id)!;
  const host = project.ui.customPages[0].components.find(item => item.id === instance.rootId)!;
  assert.notEqual(updated.ids.source_log, 'source_log');
  assert.deepEqual(host.scriptBehaviors?.map(item => item.id), [updated.ids.source_log, 'local_role']);
  assert.deepEqual(pageSystemRoles(project, pageId), ['history', 'preferences']);
  assert.deepEqual(uiComponentContract(project, host).mountedBuiltins.map(item => item.problem), [undefined, undefined]);
});

test('来源与实例分别新增相同系统用途时拒绝合并，保留实例和更新基准', () => {
  const { project, instance } = presenterPrefab('history');
  const before = structuredClone(project), plan = planUiPrefabUpdate(project, instance.id);
  assert.equal(plan.candidate, undefined);
  assert.match(plan.problems.join('；'), /两个“系统呈现”.*对话历史/);
  assert.throws(() => updateUiPrefabInstance(project, instance.id), /两个“系统呈现”/);
  assert.deepEqual(project, before);
});

test('系统呈现校验使用完整祖先链，显式草稿优先，单对象仍检查失效父级', () => {
  const { project, pageId, host, components } = customPage();
  const parent = insertUiObject(project, pageId), row = insertUiObject(project, pageId);
  row.repeat = { source: 'choices' };
  parent.parentId = row.id;
  host.parentId = parent.id;
  host.scriptBehaviors = [presenter('log', 'history')];
  assert.match(uiComponentContract(project, host).mountedBuiltins[0].problem ?? '', /重复/);
  assert.match(uiBuiltinFieldProblem(project, host, host.scriptBehaviors[0].builtin!) ?? '', /重复/);
  assert.match(uiComponentContract(project, host, [host]).mountedBuiltins[0].problem ?? '', /层级无效/);
  const moved = { ...host, parentId: undefined };
  assert.equal(uiComponentContract(project, moved, components).mountedBuiltins[0].problem, undefined);
  assert.equal(host.parentId, parent.id);
});

test('滚动条只接受本页支持方向的目标，重复行可作为目标但不能包含宿主或目标控件', () => {
  const { project, host, components } = customPage();
  const bar = createUiBuiltinMount(uiBuiltinScrollbar, 'scroll');
  host.scriptBehaviors = [bar];
  requireProjectFormat(project, uiBuiltinScrollbar.minimumProjectFormat);
  const target: UiComponent = { id: 'history_list', page: 'custom', kind: 'historyList', text: '', x: 0, y: 0, width: 1, height: 1 };
  const problem = (peers?: readonly UiComponent[]) => uiComponentContract(project, host, peers).mountedBuiltins[0].problem;
  assert.equal(problem(), undefined);
  bar.builtin.fields.target = target.id;
  project.ui.customPages.push({ id: 'other', name: '另一页', components: [target], modal: true });
  assert.match(problem() ?? '', /同页支持该方向/);
  assert.match(uiBuiltinFieldProblem(project, host, bar.builtin, [host]) ?? '', /同页支持该方向/);
  const row: UiComponent = { id: 'row', page: 'custom', kind: 'panel', text: '', x: 0, y: 0, width: 1, height: .1, repeat: { source: 'choices' } };
  const peers = [...components, target, row];
  assert.equal(problem(peers), undefined);
  assert.match(problem([...peers, { ...target }]) ?? '', /同页支持该方向/);
  bar.builtin.fields.orientation = 'horizontal';
  assert.match(problem(peers) ?? '', /同页支持该方向/);
  bar.builtin.fields.orientation = 'vertical';
  assert.match(problem([host, row, { ...target, parentId: row.id }]) ?? '', /同页支持该方向/);
  bar.builtin.fields.target = row.id;
  assert.equal(problem(peers), undefined);
  host.parentId = row.id;
  assert.match(problem(peers) ?? '', /滚动条不能挂在重复行/);
});

test('注册表校验当前方案的继承与隐藏目标，也能校验未选中方案的本地宿主', () => {
  const project = projectSchema.parse(scrollbarFixture('方案滚动目标', true));
  const host = project.ui.components.find(item => item.id === scrollbarIds.horizontal)!;
  const local = structuredClone(host);
  project.ui.instances = [
    { id: 'hidden', name: '隐藏目标', components: [], hiddenComponentIds: [scrollbarIds.flow] },
    { id: 'visible', name: '继承目标', components: [local] },
  ];
  project.ui.activeInstanceId = 'hidden';
  assert.match(uiComponentContract(project, host).mountedBuiltins[0].problem ?? '', /同页支持该方向/);
  assert.equal(uiComponentContract(project, local).mountedBuiltins[0].problem, undefined);
  assert.equal(project.ui.activeInstanceId, 'hidden');
});

test('名单宿主能解析完整行预制体，并能识别草稿中删除的行模板', () => {
  const project = managedListFixture(), list = fixtureList(project, 'voice_host');
  const host = project.ui.components.find(item => item.id === 'voice_host')!;
  assert.equal(uiComponentContract(project, host).mountedBuiltins[0].problem, undefined);
  const peers = project.ui.components.filter(item => item.id !== list.templateRootId);
  assert.match(uiComponentContract(project, host, peers).mountedBuiltins[0].problem ?? '', /行预制体对象缺失/);
});
