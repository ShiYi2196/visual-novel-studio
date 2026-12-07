import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema, type Project } from '../src/core/model';
import { contentWindowOperationSchema } from '../src/core/content-window';
import { customUiPageRemovalProblem, removeCustomUiPage } from '../src/core/game-flow';
import { projectReferences } from '../src/core/project-references';
import { pageAndBindingFormat, projectFormatVersion } from '../src/core/project-format';
import { joinUiPageDocuments, splitUiPageDocuments } from '../src/core/ui-page-asset-document';
import { builtinUiPages, type BuiltinUiPage } from '../src/core/ui-page-catalog';
import { uiFlowTargetName } from '../src/core/ui-page-flow';
import { uiPageCapabilities } from '../src/core/ui-page-capabilities';
import { collectUiPageUsages } from '../src/core/ui-page-usages';
import { presentedUiPageId, renameUiPage, systemPageDisplayName, uiPage } from '../src/core/ui-pages';
import { addUiSystemPresenter } from '../src/core/ui-system-presenter-authoring';
import { assignSystemPage, assignedSystemRoles, systemPageAssignmentProblem, systemPageRoles } from '../src/core/ui-system-page-settings';
import { systemPageTarget } from '../src/core/ui-system-presenters';

function pageWithRoles(project: Project, roles: BuiltinUiPage[]) {
  const id = 'archive';
  project.ui.customPages.push({ id, name: '驿站手记', modal: true, components: [{ id: 'archive_owner', objectRoot: true, kind: 'panel', name: '驿站', page: 'custom', x: 0, y: 0, width: 1, height: 1, text: '' }] });
  for (const role of roles) addUiSystemPresenter(project, id, 'archive_owner', role, false);
  return id;
}

test('18 张系统页改的是作品内显示名，不改 ID、组件、连线或存盘顺序；还原内置名称删除覆盖', () => {
  const project = createProject(), original = structuredClone(project), order = splitUiPageDocuments(project).order;
  assert.equal(systemPageRoles.length, 18);
  for (const role of systemPageRoles) {
    const address = 'ui:' + role, name = '工作室 · ' + builtinUiPages[role].name;
    renameUiPage(project, address, name);
    assert.equal(uiPage(project, address)?.name, name);
    assert.equal(systemPageTarget(project, role), address);
  }
  assert.deepEqual(project.nodes, original.nodes); assert.deepEqual(project.ui.components, original.ui.components);
  const split = splitUiPageDocuments(project);
  assert.deepEqual(split.order.pageIds, order.pageIds);
  assert.deepEqual(split.project.ui.systemPageNames, {});
  assert.equal(split.pages.find(page => page.pageId === 'ui:say')?.displayName, '工作室 · 对话');
  assert.deepEqual(projectSchema.parse(joinUiPageDocuments(JSON.parse(JSON.stringify(split)))), projectSchema.parse(project));
  assert.equal(project.schemaVersion, 28); assert.equal(pageAndBindingFormat(project), 28); assert.equal(projectFormatVersion.safeParse(27).success, false);
  for (const role of systemPageRoles) renameUiPage(project, 'ui:' + role, builtinUiPages[role].name);
  assert.equal(project.ui.systemPageNames, undefined);
  assert.deepEqual({ ...project, schemaVersion: original.schemaVersion }, original);
});

test('不使用新能力的工程不升版；自定义页仍能普通打开，空名称和不存在的页拒绝改名', () => {
  const project = createProject(), version = project.schemaVersion, pageId = pageWithRoles(project, []);
  renameUiPage(project, pageId, '  街市  '); renameUiPage(project, 'ui:say', '对话'); assignSystemPage(project, 'say');
  assert.equal(uiPage(project, pageId)?.name, '街市'); assert.equal(project.schemaVersion, version);
  assert.equal(systemPageDisplayName(project, 'say'), builtinUiPages.say.name);
  assert.equal(presentedUiPageId(project, pageId), pageId); assert.equal(project.ui.systemPageDefaults, undefined);
  assert.throws(() => renameUiPage(project, 'gone', '合法名字'), /不存在/);
  assert.throws(() => renameUiPage(project, 'ui:say', ' '), /名称/);
});

test('有能力不等于系统默认；按用途分配、解除、禁删、失效回退与引用登记互相一致', () => {
  const project = createProject(), pageId = pageWithRoles(project, ['save', 'history']);
  assert.equal(systemPageTarget(project, 'save'), 'ui:save');
  const capability = uiPageCapabilities(project, pageId);
  assert.ok(capability.hostData.some(item => item.id === 'slots')); assert.ok(capability.notes.some(note => note.includes('普通打开')));
  assert.match(systemPageAssignmentProblem(project, 'say', pageId) ?? '', /呈现组件/);
  assert.throws(() => assignSystemPage(project, 'say', pageId), /呈现组件/);
  assert.equal(project.ui.systemPageDefaults, undefined);
  assignSystemPage(project, 'save', pageId); assert.equal(systemPageTarget(project, 'history'), 'ui:history');
  assignSystemPage(project, 'history', pageId);
  assert.deepEqual(new Set(assignedSystemRoles(project, pageId)), new Set(['save', 'history']));
  assert.equal(presentedUiPageId(project, 'ui:save'), pageId);
  assert.equal(uiFlowTargetName(project, { kind: 'page', pageId: 'ui:save', saveMode: 'load' }), '读取存档 · 驿站手记');
  assert.equal(uiFlowTargetName(project, { kind: 'page', pageId: 'ui:save', saveMode: 'save' }), '保存游戏 · 驿站手记');
  const references = projectReferences(project).filter(item => item.kind === 'customPage' && item.id === pageId && item.path.includes('systemPageDefaults'));
  assert.equal(references.length, 2);
  assert.equal(collectUiPageUsages(project).get(pageId)?.filter(usage => usage.setting === 'systemPages').length, 2);
  const saved = structuredClone(project);
  assert.throws(() => removeCustomUiPage(project, pageId), /默认界面/); assert.deepEqual(project, saved);
  const owner = project.ui.customPages[0].components[0]; owner.scriptBehaviors!.find(mount => mount.builtin?.fields.role === 'save')!.enabled = false;
  assert.match(systemPageAssignmentProblem(project, 'save', pageId) ?? '', /没有启用/); assert.equal(systemPageTarget(project, 'save'), 'ui:save');
  assignSystemPage(project, 'save'); assert.equal(systemPageTarget(project, 'history'), pageId);
  assignSystemPage(project, 'history', 'ui:history'); assert.equal(project.ui.systemPageDefaults, undefined);
  assert.equal(customUiPageRemovalProblem(project, pageId), undefined); removeCustomUiPage(project, pageId);
});

test('独立资源窗口改名只接受名称和稳定页标识，不放开全局默认设置或任意补丁', () => {
  assert.deepEqual(contentWindowOperationSchema.parse({ kind: 'renameUiPage', pageId: 'ui:say', name: '  旁白  ' }), { kind: 'renameUiPage', pageId: 'ui:say', name: '旁白' });
  assert.equal(contentWindowOperationSchema.safeParse({ kind: 'renameUiPage', pageId: 'ui:say', name: '旁白', other: true }).success, false);
  assert.equal(contentWindowOperationSchema.safeParse({ kind: 'edit', label: '不允许', patches: [{ op: 'add', path: ['ui', 'systemPageDefaults'], value: { say: 'another' } }] }).success, false);
});
