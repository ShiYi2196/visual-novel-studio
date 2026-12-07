import assert from 'node:assert/strict';
import test from 'node:test';
import { createConfirmationPage, createCustomUiPage, removeCustomUiPage } from '../src/core/game-flow';
import { createProject, projectSchema, type UiComponent } from '../src/core/model';
import { pageCallableProjectFormat, managedUiListFormat, pageAndBindingFormat, uiInteractionProjectFormat } from '../src/core/project-format';
import { createBlueprintGraph } from '../src/core/blueprint';
import { mutateProject } from '../src/core/project-mutation';
import { uiButtonClickPlan } from '../src/core/ui-click-plan-structure';
import { uiClickLiteral, updateUiButtonClickPlan } from '../src/core/ui-click-steps-authoring';
import { uiClickPlanComponentProblems } from '../src/core/ui-click-steps-validation';
import { dataDialogInterface } from '../src/core/ui-confirmation';
import { createDataDialogPage } from '../src/core/ui-data-dialog-template';
import { uiDesignPageSnapshot } from '../src/core/ui-design-page-preview';
import { dataDialogTransferProblem } from '../src/core/ui-interaction-transfer';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { uiPageOpeningPresets } from '../src/core/ui-page-opening';

test('数据弹窗模板一次新增独立页面和可编辑返回事件图，不改变旧模板', () => {
  const before = createProject('数据弹窗模板');
  createCustomUiPage(before, '原有普通页面');
  const existing = createConfirmationPage(before, '原有确认框');
  delete before.ui.pageInterfaces![existing.page.id].confirmationAdapter;
  for (const page of before.ui.customPages) for (const component of page.components) delete component.imageMode;
  before.schemaVersion = pageAndBindingFormat(before);
  assert.ok(before.schemaVersion < managedUiListFormat);
  assert.doesNotThrow(() => projectSchema.parse(before));
  const snapshot = structuredClone(before);
  let created!: ReturnType<typeof createDataDialogPage>;
  const project = mutateProject(before, draft => { created = createDataDialogPage(draft, ' 领取赠品 '); });
  const { pageId, windowRootId } = created;
  assert.deepEqual(before, snapshot);
  assert.equal(project.schemaVersion, pageCallableProjectFormat);
  assert.deepEqual(project.blueprints.slice(0, -1), before.blueprints);
  const graph = project.blueprints.at(-1)!;
  assert.equal(graph.uiPageId, pageId);
  assert.equal(graph.nodes.filter(node => node.type === 'eventClick').length, 3);
  assert.equal(graph.nodes.filter(node => node.type === 'finishDataDialog').length, 3);
  assert.equal(graph.links.length, 3);
  assert.deepEqual(project.ui.customPages.slice(0, -1), before.ui.customPages);
  const page = project.ui.customPages.at(-1)!;
  assert.ok(page.components.some(component => component.kind === 'image' && component.imageMode === 'color'));
  assert.equal(page.id, pageId);
  assert.equal(page.name, '领取赠品');
  assert.deepEqual(page.opening, uiPageOpeningPresets.dialog.value);
  assert.deepEqual(dataDialogInterface(project, pageId).inputs.map(port => [port.id, port.dataType, port.defaultValue]), [['prompt', 'string', '请选择要领取的数量。']]);
  assert.deepEqual(dataDialogInterface(project, pageId).outputs.map(port => [port.id, port.dataType, port.defaultValue]), [['quantity', 'number', 0]]);
  assert.equal(dataDialogTransferProblem(project, pageId), undefined);
  const roots = page.components.filter(component => component.objectRoot);
  assert.deepEqual(roots.map(root => root.name), ['全屏遮罩', '弹窗窗口', '提示文字', '领取 1 份', '领取 2 份', '取消']);
  assert.equal(roots[1].id, windowRootId);
  assert.ok(roots.slice(2).every(root => root.parentId === windowRootId));
  const caption = page.components.find(component => component.kind === 'text' && component.objectId === roots[2].id)!;
  assert.equal(uiDesignPageSnapshot(project, caption).component.text, '请选择要领取的数量。');
  const buttons = page.components.filter(component => component.kind === 'button');
  assert.equal(project.ui.clickPlans?.length ?? 0, before.ui.clickPlans?.length ?? 0);
  assert.ok(buttons.every(button => !button.action && !uiButtonClickPlan(project.ui, button)));
  for (const button of buttons) assert.deepEqual(uiClickPlanComponentProblems(project, pageId, button), []);
  const reopened = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.deepEqual(dataDialogInterface(reopened, pageId), dataDialogInterface(project, pageId));
  assert.deepEqual(reopened.ui.clickPlans, project.ui.clickPlans);
});

test('模板在真实点击预演中显示调用方输入并返回两个稳定选项的数量；取消返回默认输出', () => {
  const project = createProject('领取赠品预演');
  const { pageId } = createDataDialogPage(project, '领取赠品');
  const page = project.ui.customPages.find(page => page.id === pageId)!;
  const opener: UiComponent = { id: 'open_gift_dialog', page: 'main', kind: 'button', x: .2, y: .3, width: .4, height: .14, text: '打开领取窗口' };
  project.ui.instances = [];
  delete project.ui.activeInstanceId;
  project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' } };
  project.ui.components = [opener];
  project.variables.push({ id: 'received_action', name: '收到的选项', type: 'string', initial: '', persistent: false },
    { id: 'received_quantity', name: '收到的数量', type: 'number', initial: -1, persistent: false });
  const cases = [['one', 'completed', 1], ['two', 'completed', 2], ['cancel', 'cancelled', 0]] as const;
  updateUiButtonClickPlan(project, 'ui:main', opener.id, plan => {
    plan.steps.push({ id: 'open_dialog', kind: 'dialog', pageId, inputs: { prompt: uiClickLiteral('string', '请选择活动赠品。') }, branches: cases.map(([value]) => ({ value, steps: [
      { id: 'save_action_' + value, kind: 'setVariable', variableId: 'received_action', value: { version: 1, type: 'string', base: { kind: 'stepOutput', stepId: 'open_dialog', outputId: 'actionId' } } },
      { id: 'save_quantity_' + value, kind: 'setVariable', variableId: 'received_quantity', value: { version: 1, type: 'number', base: { kind: 'stepOutput', stepId: 'open_dialog', outputId: 'quantity' } } },
    ] })) });
  });
  const open = { kind: 'click', componentId: opener.id } as const;
  const start = previewUiLogic(project, project.ui.components, 'ui:main', {}, [open], { host: 'title', timed: true });
  assert.equal(start.incomplete, false);
  const layer = start.layers.at(-1)!;
  assert.equal(layer.pageId, pageId);
  assert.deepEqual(layer.inputs, { prompt: '请选择活动赠品。' });
  assert.ok(layer.components.some(row => row.component.kind === 'text' && row.component.text === '请选择活动赠品。'));
  for (const [actionId, reason, quantity] of cases) {
    const graph = project.blueprints.find(graph => graph.uiPageId === pageId)!;
    const resultNode = graph.nodes.find(node => node.type === 'finishDataDialog' && node.properties.actionId === actionId)!;
    const eventId = graph.links.find(link => link.toNodeId === resultNode.id)!.fromNodeId;
    const button = page.components.find(component => component.id === graph.nodes.find(node => node.id === eventId)!.properties.componentId);
    assert.ok(button, actionId);
    const click = { kind: 'click', componentId: button.id, pageInstance: layer.instance } as const;
    const result = previewUiLogic(project, project.ui.components, 'ui:main', {}, [open, click, click], { host: 'title', timed: true });
    assert.equal(result.incomplete, false);
    assert.deepEqual(result.pageResults.map(row => [row.actionId, row.reason, row.outputs]), [[actionId, reason, { quantity }]]);
    assert.equal(result.variables.received_action, actionId);
    assert.equal(result.variables.received_quantity, quantity);
    assert.equal(result.layers.some(layer => layer.pageId === pageId), false);
  }
});

test('名称无效或页面数量已满时不留下对象、接口或点击步骤', () => {
  const project = createProject('数据弹窗限制');
  const before = structuredClone(project);
  assert.throws(() => createDataDialogPage(project, '  '), /名称/);
  assert.deepEqual(project, before);
  project.ui.customPages = Array.from({ length: 64 }, (_, index) => ({ id: 'page_' + index, name: '页面 ' + index, modal: true, components: [] }));
  const full = structuredClone(project);
  assert.throws(() => createDataDialogPage(project, '无法新建'), /上限/);
  assert.deepEqual(project, full);
});

test('事件图库已满时，创建失败不会留下部分模板或升版', () => {
  const project = createProject('事件图库限制');
  project.blueprints = Array.from({ length: 256 }, (_, index) => createBlueprintGraph('ui', '既有蓝图 ' + index));
  project.schemaVersion = uiInteractionProjectFormat;
  const before = structuredClone(project);
  assert.throws(() => createDataDialogPage(project, '将到上限的弹窗'));
  assert.deepEqual(project, before);
});

test('删除模板页仅移除随页面失去引用的私有步骤，不删除仍挂载或可复用的计划', () => {
  const project = createProject('数据弹窗清理');
  const { pageId } = createDataDialogPage(project, '计划待清理');
  const { pageId: secondPageId } = createDataDialogPage(project, '保留计划');
  for (const currentPageId of [pageId, secondPageId]) {
    const buttons = project.ui.customPages.find(page => page.id === currentPageId)!.components.filter(component => component.kind === 'button');
    for (const button of buttons) updateUiButtonClickPlan(project, currentPageId, button.id, plan => { plan.steps.push({ id: 'stop', kind: 'stop' }); });
  }
  const [removed, shared, reusable, ...secondPagePlans] = project.ui.clickPlans!;
  reusable.reusable = true;
  const otherPage = project.ui.customPages.find(page => page.id === secondPageId)!;
  const otherButton = otherPage.components.find(component => uiButtonClickPlan(project.ui, component)?.planId === secondPagePlans[1].id)!;
  uiButtonClickPlan(project.ui, otherButton)!.mount.builtin!.fields.plan = shared.id;
  project.ui.clickPlans = project.ui.clickPlans!.filter(plan => plan.id !== secondPagePlans[1].id);
  const next = mutateProject(project, draft => { removeCustomUiPage(draft, pageId); });
  assert.deepEqual(next.ui.customPages.map(page => page.id), [secondPageId]);
  assert.equal(next.ui.pageInterfaces?.[pageId], undefined);
  assert.deepEqual(next.ui.clickPlans?.map(plan => plan.id), [shared.id, reusable.id, secondPagePlans[0].id, secondPagePlans[2].id]);
  assert.equal(project.ui.clickPlans?.[0].id, removed.id);
});
