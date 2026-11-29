import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintGraph } from '../src/core/blueprint';
import { createProject, type Project, type UiClickPlan, type UiComponent, type UiValueStack } from '../src/core/model';
import { uiPageOpeningPresets } from '../src/core/ui-page-opening';
import { validateProject } from '../src/core/validate';

const plan = (id: string, steps: UiClickPlan['steps']): UiClickPlan => ({ id, version: 1, name: id, reusable: true, steps });
const stack = (type: UiValueStack['type'], base: UiValueStack['base']): UiValueStack => ({ version: 1, type, base });
const control = (id: string, kind: UiComponent['kind'], patch: Partial<UiComponent> = {}): UiComponent => ({ id, name: id, kind, page: 'main', x: 0, y: 0, width: .3, height: .1, text: '', ...patch });
const button = (id: string, planId: string, page: UiComponent['page'] = 'main') => control(id, 'button', { page, scriptBehaviors: [{ id: 'mount_' + id, graphId: '', event: 'click', inputs: {}, builtin: { type: 'clickSteps', version: 1, fields: { plan: planId } } }] });
const issues = (project: Project, code: string) => validateProject(project).filter(issue => issue.code === code);

test('宿主未知时保留局部引用；实际按钮按各自页面和方案定位，不依赖编辑器当时选中的方案', () => {
  const project = createProject(), play = plan('local_motion', [{ id: 'animate', kind: 'animation', targetId: 'card', presetId: 'builtin_fade_in' }]);
  project.ui.clickPlans = [play];
  assert.deepEqual(issues(project, 'ui.click-plan'), []);
  const trigger = button('show_card', play.id), card = control('card', 'panel', { objectRoot: true });
  project.ui.components = [card, trigger];
  project.ui.instances = [{ id: 'hidden', name: '隐藏卡片', components: [], hiddenComponentIds: [card.id] }, { id: 'visible', name: '显示卡片', components: [] }];
  project.ui.customPages = [{ id: 'archive', name: '档案弹窗', modal: true, components: [button('archive_button', play.id, 'custom')] }];
  for (const active of ['visible', 'hidden', undefined]) {
    project.ui.activeInstanceId = active;
    const snapshot = structuredClone(project), errors = issues(project, 'ui.click-plan');
    assert.deepEqual(errors.map(error => error.ui), [{ page: 'main', componentId: trigger.id, instanceId: 'hidden' }, { page: 'custom', customPageId: 'archive', componentId: 'archive_button' }]);
    assert.ok(errors.every(error => error.message.includes('local_motion') && error.message.includes('第 1 步')));
    assert.equal(issues(project, 'ui.button.unbound').length, 0);
    assert.deepEqual(project, snapshot);
  }
});

test('嵌套预设的错误定位到实际按钮与分支步骤，未挂载计划仍检查缺失模块和端口', () => {
  const project = createProject(), nested = plan('child_plan', [{ id: 'gate', kind: 'condition', condition: stack('boolean', { kind: 'literal', value: true }), branches: [
    { value: true, steps: [{ id: 'call', kind: 'module', graphId: 'missing_module' }] },
  ] }]);
  const caller = plan('caller_plan', [{ id: 'child', kind: 'plan', planId: nested.id }]);
  const orphan = plan('orphan_plan', [{ id: 'dialog', kind: 'dialog', pageId: 'ui:messageBox', inputs: { removed: stack('string', { kind: 'literal', value: 'ok' }) } }]);
  project.ui.clickPlans = [nested, caller, orphan];
  project.ui.components = [button('launch', caller.id), button('dangling', 'missing_plan')];
  const errors = issues(project, 'ui.click-plan');
  const moduleIssues = errors.filter(error => error.message.includes('child_plan'));
  assert.equal(moduleIssues.length, 1); assert.equal(moduleIssues[0].ui?.componentId, 'launch');
  assert.match(moduleIssues[0].message, /第 1 步.*分支 1.*第 1 步/);
  assert.ok(errors.some(error => !error.ui && error.message.includes('orphan_plan') && error.message.includes('removed')));
  assert.ok(errors.some(error => error.ui?.componentId === 'dangling' && error.message.includes('missing_plan')));
});

test('手动挂载须有默认输入，静态计划检查不把可调用的必填输入误认为缺参', () => {
  const project = createProject(), required = plan('with_input', []);
  required.inputs = [{ id: 'price', name: '价格', type: 'number' }];
  project.ui.clickPlans = [required];
  assert.deepEqual(issues(project, 'ui.click-plan'), []);
  project.ui.components = [button('buy', required.id)];
  const [error] = issues(project, 'ui.click-plan');
  assert.equal(error.ui?.componentId, 'buy'); assert.match(error.message, /默认/);
  required.inputs[0].defaultValue = 0;
  assert.deepEqual(validateProject(project).filter(issue => issue.ui?.componentId === 'buy' && issue.severity === 'error'), []);
});

test('未挂载预设也检查文字模板的插值类型，修正后不再报告该输出', () => {
  const project = createProject(), caption = plan('describe_item', []);
  const text = (value: number | number[]) => stack('string', { kind: 'template', parts: ['数量：', { kind: 'literal', value }] });
  caption.outputs = [{ id: 'caption', name: '物品文案', type: 'string', value: text([1]) }];
  project.ui.clickPlans = [caption];
  const [error] = issues(project, 'ui.click-plan');
  assert.ok(error && !error.ui); assert.match(error.message, /describe_item.*物品文案.*模板/);
  caption.outputs[0].value = text(1);
  assert.deepEqual(issues(project, 'ui.click-plan'), []);
});

test('弹窗结果按实际宿主及接口检查，普通页面不能声明弹窗选项或提交其他页的结果', () => {
  const project = createProject(), finish = plan('submit', [{ id: 'done', kind: 'finishDialog', actionId: 'accept_price' }]);
  project.ui.clickPlans = [finish];
  project.ui.customPages = [{ id: 'purchase', name: '购买', modal: true, opening: uiPageOpeningPresets.dialog.value, components: [button('commit', finish.id, 'custom')] }];
  project.ui.components = [button('unrelated', finish.id)];
  const declaration = { version: 1, inputs: [], outputs: [], dialogActions: [{ id: 'accept_price', label: '购买', role: 'accept' as const }] };
  project.ui.pageInterfaces = { purchase: declaration, 'ui:main': declaration };
  const errors = issues(project, 'ui.click-plan');
  assert.equal(errors.length, 1); assert.equal(errors[0].ui?.componentId, 'unrelated');
  const [contract] = issues(project, 'ui.data-dialog.contract');
  assert.deepEqual(contract.ui, { page: 'main' });
});

test('来源模板的插值类型与列表行按有效方案检查，错误包含控件和可修复的属性', () => {
  const project = createProject();
  const panel = control('row', 'panel', { page: 'history', repeat: { source: 'history' } });
  const line = control('row_line', 'text', { page: 'history', parentId: panel.id, propertyControls: { text: { mode: 'follow', stack: stack('string', { kind: 'row', field: 'historyDialogue' }) } } });
  const template = control('caption', 'text', { propertyControls: { text: { mode: 'follow', stack: stack('string', { kind: 'template', parts: ['数量：', { kind: 'literal', value: [1] }] }) } } });
  project.ui.components = [panel, line, template];
  project.ui.instances = [{ id: 'plain', name: '无列表', components: [{ ...panel, repeat: undefined }], hiddenComponentIds: [template.id] }];
  project.ui.activeInstanceId = 'plain';
  const errors = issues(project, 'ui.property-control.source');
  assert.deepEqual(errors.map(error => error.ui), [{ page: 'main', componentId: template.id }, { page: 'history', componentId: line.id, instanceId: 'plain' }]);
  assert.match(errors[0].message, /文字模板/); assert.match(errors[1].message, /列表行/);
});

test('无挂载的无效动作模块与全局系统路由也能定位；禁用的错误路由只给警告', () => {
  const project = createProject(), graph = createBlueprintGraph('function', '未完成模块');
  graph.actionModule = { version: 1, passOutputId: 'allow' };
  project.blueprints.push(graph);
  const route = { when: stack('boolean', { kind: 'system', field: 'slotOccupied' }) };
  project.ui.confirmation = { routes: { quit: route, mainMenu: { ...route, enabled: false }, overwriteSave: route } };
  const [invalid] = issues(project, 'ui.action-module');
  assert.equal(invalid.nodeId, graph.nodes[0].id); assert.match(invalid.message, /未完成模块/);
  const routed = issues(project, 'ui.confirmation.system-route');
  assert.deepEqual(routed.map(error => error.severity).sort(), ['error', 'warning']);
  assert.ok(routed.every(error => error.ui?.page === 'messageBox' && error.message.includes('slotOccupied')));
});

test('旧原生确认和旧页面接口无须补动作模块或数据弹窗，诊断不写入作品', () => {
  const project = createProject();
  project.ui.pages = { messageBox: { layout: 'native', dialogMotion: { preset: 'fade', duration: .1 } } };
  project.ui.customPages = [{ id: 'legacy', name: '原有页面', modal: true, components: [] }];
  project.ui.pageInterfaces = { legacy: { version: 1, inputs: [], outputs: [{ id: 'reason', name: '原有原因', direction: 'output', dataType: 'string', required: false }] } };
  const snapshot = structuredClone(project);
  assert.deepEqual(validateProject(project).filter(error => ['ui.click-plan', 'ui.data-dialog.contract', 'ui.action-module', 'ui.confirmation.system-route'].includes(error.code ?? '')), []);
  assert.deepEqual(project, snapshot);
});
