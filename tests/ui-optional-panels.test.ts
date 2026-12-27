import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuthoringProject, createProject, projectSchema, uiComponentLimit, type Project, type UiComponent } from '../src/core/model';
import { uiActionGroups } from '../src/core/ui-action-authoring';
import { uiActionAvailable, uiMenuShortcutOptions, uiMenuShortcutScreen, uiScreenAvailable } from '../src/core/ui-availability';
import { uiSystemPresenter } from '../src/core/ui-builtin-description';
import { updateUiButtonActionSlot } from '../src/core/ui-click-steps-authoring';
import { collectionLayoutValues } from '../src/core/ui-collection-layout';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { uiHierarchyProblems } from '../src/core/ui-hierarchy';
import { managedUiListProblems } from '../src/core/ui-managed-list';
import { createOptionalUiPanel, optionalUiPanels } from '../src/core/ui-optional-panels';
import { joinUiPageDocuments, splitUiPageDocuments } from '../src/core/ui-page-asset-document';
import { uiAuthoringPages } from '../src/core/ui-page-authoring-visibility';
import { builtinUiPages, uiPageHiddenByDefault, uiPauseWidgetButtons } from '../src/core/ui-page-catalog';
import { uiFlowTargets } from '../src/core/ui-page-flow';
import { builtinUiPageRemovalProblem, removeBuiltinUiPage, removeBuiltinUiPages, unusedBuiltinUiPages } from '../src/core/ui-page-removal';
import { buildSystemUiPrefab, systemUiPrefabs } from '../src/core/ui-system-prefabs';
import { validateProject } from '../src/core/validate';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';

const directory = (project: Project) => uiAuthoringPages(project).filter(page => optionalUiPanels.some(role => page.kind === role)).map(page => page.id);
const root = (id: string, page: UiComponent['page']): UiComponent => ({ id, page, kind: 'panel', objectRoot: true, text: '', x: 0, y: 0, width: 1, height: 1 });

for (const role of optionalUiPanels) test('单独创建、撤销、重做、删除和重建：' + builtinUiPages[role].name, () => {
  const blank = createAuthoringProject(), pageId = 'ui:' + role;
  const history = new ProjectEditHistory(blank, { allow: () => true, reset() {} }, () => {});
  const create = () => history.commitUi('新建系统页', draft => { createOptionalUiPanel(draft, role); }, { separate: true });
  assert.deepEqual(directory(blank), []);
  assert.ok(uiPageHiddenByDefault(role));
  assert.ok(!builtinUiPages[role].authoringRetired);
  assert.equal(uiActionAvailable(blank.ui, role), false);
  assert.equal(uiScreenAvailable(blank.ui, builtinUiPages[role].menu!), false);
  assert.equal(uiFlowTargets(blank, 'ui:main').some(target => target.kind === 'page' && target.pageId === pageId), false);
  assert.ok(!systemUiPrefabs.some(source => source.id === role));
  create();
  const created = history.project, parts = created.ui.components.filter(item => item.page === role);
  assert.deepEqual(directory(created), [pageId]);
  assert.deepEqual(unusedBuiltinUiPages(created).map(page => page.id), [pageId]);
  assert.ok(uiActionAvailable(created.ui, role));
  assert.ok(uiScreenAvailable(created.ui, builtinUiPages[role].menu!));
  assert.ok(uiFlowTargets(created, 'ui:main').some(target => target.kind === 'page' && target.pageId === pageId));
  assert.equal(created.ui.menuShortcutPage, blank.ui.menuShortcutPage);
  assert.deepEqual(created.ui.disabledPages, blank.ui.disabledPages?.filter(page => page !== role));
  assert.deepEqual(created.ui.pages, { ...blank.ui.pages, [role]: { layout: 'custom' } });
  assert.deepEqual(created.ui.components.filter(item => item.page !== role), blank.ui.components);
  assert.deepEqual(created.ui.prefabs, blank.ui.prefabs);
  assert.deepEqual(created.ui.prefabInstances, blank.ui.prefabInstances);
  assert.deepEqual(created.gameRuntime, blank.gameRuntime);
  assert.equal(created.schemaVersion, blank.schemaVersion);
  assert.ok(parts.some(item => item.objectId && item.kind === 'button' && item.action === 'return'));
  assert.deepEqual(uiHierarchyProblems(parts), []);
  const titleButton = created.ui.components.find(item => item.page === 'main' && item.kind === 'button')!;
  const button = role === 'pause' ? { ...titleButton, page: 'say' as const } : titleButton;
  if (role === 'pause') assert.ok(!uiActionGroups(created, titleButton).some(group => group.actions.includes('pause')));
  assert.deepEqual(uiActionGroups(created, button).flatMap(group => group.actions).filter(action => optionalUiPanels.some(panel => panel === action)), [role]);
  const split = splitUiPageDocuments(created, true);
  assert.deepEqual(split.pages.filter(page => optionalUiPanels.some(panel => page.pageId === 'ui:' + panel)).map(page => page.pageId), [pageId]);
  assert.deepEqual(joinUiPageDocuments(split), created);
  projectSchema.parse(created);
  assert.throws(create, /已存在/);
  history.undo();
  assert.equal(history.project, blank);
  assert.equal(history.canUndo, false);
  history.redo();
  assert.equal(history.project, created);
  history.commitUi('删除页面', draft => removeBuiltinUiPage(draft, pageId), { separate: true });
  assert.deepEqual(directory(history.project), []);
  assert.ok(history.project.ui.disabledPages?.includes(role));
  assert.equal(uiActionGroups(history.project, button).some(group => group.actions.includes(role)), false);
  create();
  const rebuilt = history.project.ui.components.filter(item => item.page === role);
  assert.equal(rebuilt.length, parts.length);
  assert.ok(!rebuilt.some(item => parts.some(prior => prior.id === item.id)));
  assert.deepEqual(directory(history.project), [pageId]);
});

test('未配置停用名单的旧工程仍可省略空页；系统呈现只列受支持的用途', () => {
  const project = createProject(), original = structuredClone(project);
  const split = splitUiPageDocuments(project, true);
  const choices = uiSystemPresenter.fields.role.options!;
  assert.deepEqual(directory(project), []);
  for (const role of optionalUiPanels) {
    assert.ok(split.order.omittedBuiltins?.includes('ui:' + role));
    assert.equal(choices.find(option => option.value === role)?.label, builtinUiPages[role].name);
  }
  for (const role of ['keyboard', 'chapterTitle'] as const) {
    assert.ok(builtinUiPages[role].authoringRetired);
    assert.ok(!choices.some(option => option.value === role));
  }
  assert.deepEqual(joinUiPageDocuments(split), original);
  assert.deepEqual(project, original);
});

test('暂停菜单使用独立按钮和系统返回标题确认，不覆盖菜单快捷键，选用后删除才回退', () => {
  const project = createAuthoringProject();
  project.ui.menuShortcutPage = 'load';
  project.ui.confirmation = { routes: { mainMenu: { message: '要离开这段剧情吗？' } } };
  const before = structuredClone(project.ui);
  assert.ok(!uiMenuShortcutOptions(project.ui).some(([action]) => action === 'pause'));
  const pageId = createOptionalUiPanel(project, 'pause');
  const parts = project.ui.components.filter(item => item.page === 'pause');
  const buttons = parts.filter(item => item.kind === 'button');
  assert.deepEqual(buttons.map(item => item.action), ['return', 'save', 'load', 'preferences', 'mainMenu']);
  assert.equal(new Set(buttons.map(item => item.objectId)).size, 5);
  for (const [action, label] of uiPauseWidgetButtons) {
    const button = buttons.find(item => item.action === action);
    assert.ok(button?.objectId && !button.confirmBeforeClick);
    assert.ok(parts.some(item => item.objectId === button.objectId && item.kind === 'text' && item.text === label));
    assert.ok(parts.some(item => item.objectId === button.objectId && item.kind === 'image'));
  }
  assert.deepEqual(project.ui.confirmation, before.confirmation);
  assert.deepEqual(resolveUiControllerPage(project, parts, pageId).problems, []);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error' && issue.ui?.page === 'pause'), []);
  assert.equal(uiMenuShortcutScreen(project.ui), 'load');
  assert.deepEqual(uiMenuShortcutOptions(project.ui).find(([action]) => action === 'pause'), ['pause', '暂停菜单']);
  const selected = structuredClone(project);
  selected.ui.menuShortcutPage = 'pause';
  const restored = projectSchema.parse(joinUiPageDocuments(splitUiPageDocuments(selected, true)));
  assert.equal(uiMenuShortcutScreen(restored.ui), 'pause_menu');
  removeBuiltinUiPage(restored, pageId);
  assert.equal(restored.ui.menuShortcutPage, 'save');
  assert.ok(!uiMenuShortcutOptions(restored.ui).some(([action]) => action === 'pause'));
  removeBuiltinUiPage(project, pageId);
  assert.equal(project.ui.menuShortcutPage, 'load');
});

test('章节选择默认分页、显示进度、不锁未读且跳转前确认，不修改剧情或预制件', () => {
  const project = createAuthoringProject(), before = structuredClone(project);
  const pageId = createOptionalUiPanel(project, 'chapterSelect');
  const parts = project.ui.components.filter(item => item.page === 'chapterSelect');
  const list = parts.find(item => item.kind === 'chapterList');
  assert.ok(list?.objectId && parts.some(item => item.objectRoot && item.id === list.objectId));
  assert.deepEqual(list.list, { columns: 1, rows: 6, lockUnread: false, showProgress: true, confirmJump: true });
  const layout = collectionLayoutValues(project, list);
  assert.equal(layout.pagination, 'optional');
  assert.equal(layout.rows, 6);
  assert.deepEqual(resolveUiControllerPage(project, parts, pageId).problems, []);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error' && issue.ui?.page === 'chapterSelect'), []);
  let serial = 0;
  const prefab = buildSystemUiPrefab(project, 'chapterSelect', pageId, () => 'part_' + ++serial);
  assert.equal(prefab.find(item => item.kind === 'chapterList')!.list, undefined);
  removeBuiltinUiPage(project, pageId);
  assert.deepEqual(project.chapters, before.chapters);
  assert.deepEqual(project.scenes, before.scenes);
  assert.deepEqual(project.nodes, before.nodes);
});

test('暂停和章节选择仍被其他页面的点击步骤或控制器引用时拒绝删除', () => {
  for (const role of ['pause', 'chapterSelect'] as const) {
    const project = createAuthoringProject(), pageId = createOptionalUiPanel(project, role);
    const button = project.ui.components.find(item => item.page === 'main' && item.action === 'gallery')!;
    updateUiButtonActionSlot(project, 'ui:main', button.id, plan => {
      plan.steps = [{ id: 'sequence', kind: 'sequence', steps: [{ id: 'open', kind: 'builtin', action: role }] }];
    });
    const before = structuredClone(project);
    assert.throws(() => removeBuiltinUiPage(project, pageId), /引用/);
    assert.deepEqual(project, before);
    updateUiButtonActionSlot(project, 'ui:main', button.id, plan => { plan.steps = []; });
    assert.equal(builtinUiPageRemovalProblem(project, pageId), undefined);
    const control = root('control', 'main');
    control.controller = { version: 1, routes: [{ kind: 'action', action: role, targetId: button.id }] };
    project.ui.instances = [{ id: 'other', name: '另一方案', components: [control] }];
    assert.match(builtinUiPageRemovalProblem(project, pageId)!, /引用/);
  }
});

test('暂停与章节选择互相引用可整批清理，锁定时不删除任一页', () => {
  const project = createAuthoringProject();
  const ids = [createOptionalUiPanel(project, 'pause'), createOptionalUiPanel(project, 'chapterSelect')];
  const pause = project.ui.components.find(item => item.page === 'pause' && item.action === 'return')!;
  const chapter = project.ui.components.find(item => item.page === 'chapterSelect' && item.action === 'return')!;
  pause.action = 'chapterSelect';
  chapter.action = 'pause';
  for (const pageId of ids) assert.match(builtinUiPageRemovalProblem(project, pageId)!, /引用/);
  chapter.editor = { locked: true };
  const before = structuredClone(project);
  assert.throws(() => removeBuiltinUiPages(project, ids));
  assert.deepEqual(project, before);
  delete chapter.editor;
  removeBuiltinUiPages(project, ids);
  assert.deepEqual(directory(project), []);
});

test('角色音量为旁白和所有角色生成独立的托管行与滑条、试听接线', () => {
  const project = createAuthoringProject();
  project.characters.push({ id: 'lin', name: '阿林', color: '#FFFFFF', expressions: [] }, { id: 'narrator', name: '阿岚', color: '#EEEEEE', expressions: [] });
  const pageId = createOptionalUiPanel(project, 'voiceSettings');
  const parts = project.ui.components.filter(item => item.page === 'voiceSettings');
  const host = parts.find(item => item.scriptBehaviors?.some(mount => mount.builtin?.list?.kind === 'voice'))!;
  const list = host.scriptBehaviors![0].builtin!.list!;
  assert.equal(list.mode, 'scroll');
  assert.equal(list.legacyWidgetId, undefined);
  assert.deepEqual(list.items.map(item => item.narrator ? '旁白' : item.characterId), ['旁白', 'lin', 'narrator']);
  assert.deepEqual(managedUiListProblems(project, host, list, parts), []);
  const projection = resolveUiControllerPage(project, parts, pageId);
  assert.deepEqual(projection.problems, []);
  const controls = new Map(projection.components.map(item => [item.id, item]));
  for (const entry of list.items) {
    const slider = controls.get(entry.row!.parts[list.slots.slider!]);
    assert.equal(slider?.preference, 'characterVolume');
    assert.equal(slider?.preferenceCharacterId, entry.characterId);
    assert.equal(controls.get(entry.row!.parts[list.slots.activate!])?.kind, 'button');
  }
  assert.equal(controls.get(list.chrome.stop!)?.kind, 'button');
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error' && issue.ui?.page === 'voiceSettings'), []);
});

test('制作名单只在当前方案生成，名单文字跨页面文档保留，普通预制件不变', () => {
  const project = createAuthoringProject();
  project.ui.instances = [{ id: 'first', name: '原方案', components: [root('original', 'main')] }, { id: 'second', name: '派生', baseUiId: 'first', components: [root('local', 'main')] }];
  project.ui.activeInstanceId = 'second';
  const before = structuredClone(project.ui);
  const pageId = createOptionalUiPanel(project, 'staff');
  assert.deepEqual(project.ui.components, before.components);
  assert.deepEqual(project.ui.pages, before.pages);
  assert.deepEqual(project.ui.instances[0], before.instances![0]);
  const owner = project.ui.instances[1];
  assert.deepEqual(owner.components[0], before.instances![1].components[0]);
  assert.deepEqual(owner.pages?.staff, { layout: 'custom' });
  const parts = owner.components.filter(item => item.page === 'staff');
  const roll = parts.find(item => item.kind === 'staffRoll');
  assert.ok(roll?.objectId && parts.some(item => item.objectRoot && item.id === roll.objectId));
  roll.text = '  策划与制作  \n\n' + '编剧　山青\n美术　北舟\n'.repeat(80);
  const restored = projectSchema.parse(joinUiPageDocuments(splitUiPageDocuments(project, true)));
  assert.equal(restored.ui.instances![1].components.find(item => item.id === roll.id)?.text, roll.text);
  assert.deepEqual(resolveUiControllerPage(project, parts, pageId).problems, []);
  let serial = 0;
  assert.ok(buildSystemUiPrefab(project, 'staff', pageId, () => 'part_' + ++serial).some(item => item.kind === 'text' && item.text === '策划与制作'));
});

test('停用但已有内容、其他方案、默认路由与已有引用均不能被新建布局覆盖', () => {
  const existing: ((project: Project) => void)[] = [
    project => { project.ui.pages = { staff: { layout: 'native' } }; },
    project => { project.ui.components.push(root('authored', 'staff')); },
    project => { project.ui.instances = [{ id: 'other', name: '其他方案', components: [root('other_staff', 'staff')] }]; },
    project => { project.ui.systemPageNames = { staff: '片尾' }; },
    project => { project.ui.systemPageDefaults = { staff: 'afterword' }; },
    project => { project.ui.components.push({ ...root('launch', 'main'), objectRoot: undefined, kind: 'button', action: 'staff' }); },
  ];
  for (const configure of existing) {
    const project = createProject(); project.ui.disabledPages = ['voiceSettings', 'staff']; configure(project);
    const before = structuredClone(project);
    assert.deepEqual(directory(project), ['ui:staff']);
    assert.throws(() => createOptionalUiPanel(project, 'staff'), /已存在/);
    assert.deepEqual(project, before);
  }
});

test('方案失效或对象容量不足不会落入基础方案、启用页面或残留半份布局', () => {
  const project = createProject(); project.ui.disabledPages = ['voiceSettings', 'staff'];
  project.ui.activeInstanceId = 'missing';
  const original = structuredClone(project);
  assert.throws(() => createOptionalUiPanel(project, 'staff'), /方案已不存在/);
  assert.deepEqual(project, original);
  project.ui.instances = [{ id: 'missing', name: '已满', components: Array.from({ length: uiComponentLimit }, (_entry, index) => root('object_' + index, 'main')) }];
  const full = structuredClone(project);
  assert.throws(() => createOptionalUiPanel(project, 'voiceSettings'), /上限/);
  assert.deepEqual(project, full);
});
