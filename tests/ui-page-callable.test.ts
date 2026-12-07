import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema } from '../src/core/model';
import { createDataDialogPage } from '../src/core/ui-data-dialog-template';
import { changeUiPageCallable, uiCallablePageOptions } from '../src/core/ui-page-callable';
import { pageAndBindingFormat, pageCallableProjectFormat, usesPageCallableMetadata, withAuthorWorkflowFormat } from '../src/core/project-format';
import { createUiActionModule, uiActionModuleOptions, updateUiActionModule } from '../src/core/ui-action-module';
import { mergeResourceShare, planResourceShare } from '../src/core/resource-share';
import { uiPageContentKey } from '../src/core/ui-pages';
import { uiPageInterfaceSchema } from '../src/core/model';
import { convertUiClickStepsToBlueprint } from '../src/core/ui-click-steps-blueprint';
import { uiClickLiteral, updateUiButtonClickPlan } from '../src/core/ui-click-steps-authoring';

test('浏览调用目录不写工程；功能分类和来源分开，名称跟随页面资源', () => {
  const project = createProject(), before = structuredClone(project);
  uiCallablePageOptions(project);
  assert.deepEqual(project, before);
  assert.equal(usesPageCallableMetadata(project), false);
  const { pageId } = createDataDialogPage(project, '询问是否领取');
  changeUiPageCallable(project, pageId, { category: ' 商店 ', description: ' 领取奖励并返回数量。 ' });
  const option = uiCallablePageOptions(project).find(page => page.id === pageId)!;
  assert.equal(option.category, '商店'); assert.equal(option.group, 'local');
  assert.equal(option.description, '领取奖励并返回数量。');
  assert.equal(uiCallablePageOptions(project, pageId).some(page => page.id === pageId), false);
  project.ui.customPages.find(page => page.id === pageId)!.name = '领取赠品';
  assert.equal(uiCallablePageOptions(project).find(page => page.id === pageId)!.name, '领取赠品');
  assert.equal(project.ui.pageInterfaces![pageId].inputs[0].id, 'prompt');
});

test('分类仅实际使用时升版，清空保留原版本且不删除接口；无效修改原子拒绝', () => {
  const project = createProject();
  assert.equal(withAuthorWorkflowFormat(project), project);
  const moduleId = createUiActionModule(project, 'blueprint');
  assert.ok(project.schemaVersion < pageCallableProjectFormat);
  updateUiActionModule(project, moduleId, { category: '游戏流程' });
  assert.equal(project.schemaVersion, pageCallableProjectFormat);
  assert.equal(uiActionModuleOptions(project)[0].category, '游戏流程');
  const { pageId } = createDataDialogPage(project, '结果');
  const definition = structuredClone(project.ui.pageInterfaces![pageId]);
  changeUiPageCallable(project, pageId, { category: '', description: '' });
  assert.equal(project.ui.pageInterfaces![pageId].callable, undefined);
  assert.deepEqual(project.ui.pageInterfaces![pageId].inputs, definition.inputs);
  const before = structuredClone(project);
  assert.throws(() => changeUiPageCallable(project, pageId, { category: '长'.repeat(81) }));
  assert.throws(() => changeUiPageCallable(project, 'ui:main', { category: '错误页面' }));
  assert.deepEqual(project, before);
  assert.equal(uiPageInterfaceSchema.safeParse({ version: 1, callable: { category: '测试', enabled: true } }).success, false);
  assert.equal(pageAndBindingFormat(project), pageCallableProjectFormat);
  const older = { ...project, schemaVersion: 46 as const };
  assert.equal(projectSchema.safeParse(older).success, false);
  assert.equal(withAuthorWorkflowFormat(older).schemaVersion, pageCallableProjectFormat);
});

test('界面和模块分享保留分类、输入和真实返回连线，导入重映射身份', () => {
  const source = createProject(), { pageId } = createDataDialogPage(source, '赠品');
  changeUiPageCallable(source, pageId, { category: '商店', description: '返回数量' });
  const moduleId = createUiActionModule(source, 'blueprint');
  updateUiActionModule(source, moduleId, { category: '商店' });
  const share = planResourceShare(source, [uiPageContentKey(pageId), 'blueprint:' + moduleId], true);
  assert.deepEqual(share.problems, []); assert.ok(share.data);
  const imported = mergeResourceShare(createProject(), share.data).project;
  const page = imported.ui.customPages.find(page => page.name === '赠品')!;
  assert.notEqual(page.id, pageId);
  assert.deepEqual(imported.ui.pageInterfaces![page.id].callable, source.ui.pageInterfaces![pageId].callable);
  const graph = imported.blueprints.find(graph => graph.uiPageId === page.id)!;
  assert.equal(graph.nodes.filter(node => node.type === 'eventClick').length, 3);
  for (const node of graph.nodes.filter(node => node.type === 'finishDataDialog')) assert.equal(node.properties.pageId, page.id);
  assert.equal(uiActionModuleOptions(imported)[0].category, '商店');
  assert.equal(projectSchema.parse(JSON.parse(JSON.stringify(imported))).schemaVersion, pageCallableProjectFormat);
});

test('旧返回步骤显式转图保留主动作顺序，不改变已有点击事件或其他按钮', () => {
  const project = createProject(), { pageId } = createDataDialogPage(project, '旧返回');
  const button = project.ui.customPages.find(page => page.id === pageId)!.components.find(component => component.kind === 'button')!;
  const existingGraph = structuredClone(project.blueprints.find(graph => graph.uiPageId === pageId)!);
  updateUiButtonClickPlan(project, pageId, button.id, plan => { plan.steps.push({ id: 'old_return', kind: 'finishDialog', actionId: 'one', outputs: { quantity: uiClickLiteral('number', 9) } }); });
  const converted = convertUiClickStepsToBlueprint(project, pageId, button.id);
  assert.deepEqual(project.blueprints.find(graph => graph.id === existingGraph.id), existingGraph);
  const updated = project.ui.customPages.find(page => page.id === pageId)!.components.find(component => component.id === button.id)!;
  assert.equal(updated.action, 'blueprint'); assert.equal(updated.blueprintId, converted.graphId);
  const graph = project.blueprints.find(graph => graph.id === converted.graphId)!;
  assert.equal(graph.uiPageId, undefined);
  assert.ok(graph.nodes.some(node => node.type === 'finishDataDialog'));
  assert.equal(graph.nodes.some(node => node.type === 'eventClick'), false);
});
