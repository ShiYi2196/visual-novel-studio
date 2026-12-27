import assert from 'node:assert/strict';
import test from 'node:test';
import { behaviorScriptPins, compileBehaviorScript } from '../src/core/behavior-script';
import { createProject, type UiClickPlan, type UiPageParameter, type UiValueStack } from '../src/core/model';
import { createUiActionModule } from '../src/core/ui-action-module';
import { type SystemConfirmationRoute } from '../src/core/ui-confirmation';
import { prepareSystemConfirmation } from '../src/core/ui-confirmation-validation';

const numeric = (value: number): UiValueStack => ({ version: 1, type: 'number', base: { kind: 'literal', value } });
const answer: UiValueStack = { version: 1, type: 'number', base: { kind: 'stepOutput', stepId: 'ask', outputId: 'price' } };
const shop: UiClickPlan = { version: 1, id: 'shop', name: '商店', reusable: true, steps: [
  { id: 'before', kind: 'setVariable', variableId: 'started', value: numeric(1) },
  { id: 'ask', kind: 'dialog', pageId: 'ticket', inputs: { quantity: numeric(3) }, branches: [
    { value: 'buy', steps: [{ id: 'pay', kind: 'setVariable', variableId: 'paid', value: answer }] },
    { value: 'later', steps: [{ id: 'postpone', kind: 'setVariable', variableId: 'postponed', value: numeric(1) }] },
    { value: 'dismiss', steps: [{ id: 'cancel', kind: 'stop' }] },
  ] },
], outputs: [{ id: 'final', name: '价格', type: 'number', value: answer }] };

function fixture() {
  const project = createProject('交互宿主');
  project.ui.clickPlans = [shop];
  project.ui.customPages = [{ id: 'ticket', name: '选择票种', modal: true, opening: { presentation: 'overlay', input: 'block', wait: true }, components: [] }];
  project.ui.pageInterfaces = { ticket: { version: 1, inputs: [{ id: 'quantity', name: '张数', dataType: 'number', direction: 'input', required: true }], outputs: [{ id: 'price', name: '价格', dataType: 'number', direction: 'output', required: false, defaultValue: 4 }], dialogActions: [
    { id: 'buy', label: '买票', role: 'accept' }, { id: 'later', label: '稍后再看' }, { id: 'dismiss', label: '取消', role: 'cancel' },
  ] } };
  return project;
}

test('原生系统提示只自动填写文字端口，数值默认、显式零值和必填诊断与编辑器相同', () => {
  const project = fixture();
  const port = (dataType: UiPageParameter['dataType'], defaultValue?: UiPageParameter['defaultValue']): UiPageParameter => ({ id: 'message', name: '本页信息', dataType, direction: 'input', required: true, defaultValue });
  for (const [id, parameter] of [['fee', port('number', 7)], ['required_fee', port('number')], ['caption', port('string')]] as const) {
    project.ui.customPages.push({ ...project.ui.customPages[0], id });
    project.ui.pageInterfaces![id] = { version: 1, inputs: [parameter], outputs: [], dialogActions: project.ui.pageInterfaces!.ticket.dialogActions };
  }
  const routes: SystemConfirmationRoute[] = [
    { pageId: 'fee' }, { pageId: 'fee', message: '  作者提示  ', inputs: { message: numeric(0) } }, { pageId: 'required_fee' },
    { pageId: 'caption' }, { pageId: 'caption', message: '  作者提示  ' }, { pageId: 'caption', inputs: { message: { version: 1, type: 'string', base: { kind: 'literal', value: '' } } } },
  ];
  const prepared = routes.map(route => {
    project.ui.confirmation = { routes: { quit: route } };
    return prepareSystemConfirmation(project, 'quit', '是否退出？');
  });
  assert.deepEqual(prepared.map(result => result.kind === 'prompt' ? result.inputs.message : result.kind), [7, 0, 'blocked', '是否退出？', '  作者提示  ', '']);
});

test('脚本动作模块在原页和返回契约有效时才原子提交，合法 false 保留写入但中止后续', () => {
  const project = fixture(), graphId = createUiActionModule(project, 'script');
  const graph = project.blueprints.find(candidate => candidate.id === graphId)!;
  if (!graph.script || graph.componentDefinition?.version !== 2) assert.fail('需要第二版脚本组件');
  project.variables.push({ id: 'native_points', name: '积分', type: 'number', initial: 10, persistent: false });
  graph.script.source = 'function on_click(score: string): boolean { setState("count", getStateNumber("count") + 1); setVariable("score", getVariableNumber("score") + 1); emitMessage("counted", 1); return false; }';
  Object.assign(graph, behaviorScriptPins(compileBehaviorScript(graph.script.source, { version: 2 })));
  delete graph.exposedOutputs[0].defaultValue;
  delete graph.exposedInputs[0].defaultValue;
  graph.exposedInputs[0].required = true;
  graph.componentDefinition.fields = { score: { type: 'variable', variableType: 'number', access: 'readWrite' } };
  graph.componentDefinition.state = [{ id: 'count', name: '次数', type: 'number', initial: 0 }];
  graph.componentDefinition.messages = [{ name: 'counted', payloadType: 'number' }];
  graph.componentDefinition.capabilities = { variables: [{ fieldId: 'score', access: 'readWrite' }], emits: ['counted'] };
  project.ui.clickPlans = [{ version: 1, id: 'check', name: '检查', steps: [{ id: 'module', kind: 'module', graphId, inputs: { score: { version: 1, type: 'variable', base: { kind: 'literal', value: 'native_points' } } } }] }];
});
