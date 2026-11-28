import assert from 'node:assert/strict';
import test from 'node:test';
import { createUiPageInterfaceFixture } from '../scripts/lib/ui-page-interface-fixture';
import { synchronizeBlueprintSignatures } from '../src/core/blueprint';
import type { UiComponent, VariableValue } from '../src/core/model';
import { requireProjectFormat, uiControllerReuseProjectFormat } from '../src/core/project-format';
import { uiControlValue } from '../src/core/ui-control-value';
import { uiControllerPageInputs, uiControllerPageOutput } from '../src/core/ui-controller-page-ports';
import { resolveUiControllerProject } from '../src/core/ui-controller-project';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import type { UiControllerRoute } from '../src/core/ui-controller-schema';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { compileProject } from '../src/runtime/compiler';

function fixture() {
  const base = createUiPageInterfaceFixture(), { project, child, childOpen } = base;
  requireProjectFormat(project, uiControllerReuseProjectFormat);
  project.assets.push({ id: 'controller_clip', name: '页面输入视频', kind: 'video', path: 'assets/controller.webm' });
  project.ui.pageInterfaces![child.id].inputs.push({ id: 'media', name: '视频输入', dataType: 'asset', required: false, direction: 'input' });
  synchronizeBlueprintSignatures(project);
  childOpen.open.properties.arg_media = 'controller_clip';
  const target = (id: string, kind: UiComponent['kind'], x: number, fields: Partial<UiComponent> = {}): UiComponent => ({ id, kind, text: '设计示例', page: 'custom', x, y: .69, width: .12, height: .055, ...fields });
  const entry = (id: string, kind: 'preference' | 'preferenceChoice', x: number) => {
    const owner = target(`${id}_object`, 'panel', x, { objectRoot: true });
    return [owner, target(id, kind, 0, { objectId: owner.id, y: 0, width: 1, height: 1 })];
  };
  child.components.push(target('port_text', 'text', .04), target('port_progress', 'progress', .18), target('port_image', 'image', .32), target('port_video', 'video', .46), target('port_visibility', 'text', .6),
    ...entry('port_number', 'preference', .04), ...entry('port_boolean', 'preferenceChoice', .18), ...entry('port_string', 'preferenceChoice', .32));
  const input = (parameterId: string, property: 'text' | 'value' | 'visible' | 'asset', targetId: string): UiControllerRoute => ({ kind: 'pageInput', pageId: child.id, parameterId, property, targetId });
  const output = (parameterId: string, targetId: string): Extract<UiControllerRoute, { kind: 'pageOutput' }> => ({ kind: 'pageOutput', pageId: child.id, parameterId, targetId });
  const owner = target('ports_controller', 'panel', .8, { objectRoot: true, controller: { version: 1, routes: [
    input('string', 'text', 'port_text'), input('number', 'value', 'port_progress'), input('asset', 'asset', 'port_image'), input('media', 'asset', 'port_video'), input('boolean', 'visible', 'port_visibility'),
    output('number_result', 'port_number'), output('boolean_result', 'port_boolean'), output('string_result', 'port_string'),
  ] } });
  child.components.push(owner);
  const sample = (events: UiPreviewEvent[]) => previewUiLogic(project, base.parent.components, base.parent.id, {}, events, { timed: true, trace: true });
  return { ...base, owner, input, output, sample };
}

const click = (componentId: string): UiPreviewEvent => ({ kind: 'click', componentId });
const edit = (componentId: string, value: VariableValue, pageInstance?: number): UiPreviewEvent => ({ kind: 'control', componentId, value, pageInstance });
const open = click('pi_open_child'), complete = click('pi_child_action_return');

test('controller displays actual page arguments including empty, false, zero and kind-checked media', () => {
  const f = fixture(), before = structuredClone(f.project), preview = f.sample([open]);
  const row = (id: string) => preview.components.find(row => row.component.id === id)?.component;
  assert.equal(preview.incomplete, false);
  assert.equal(preview.pageId, f.child.id);
  assert.equal(row('port_text')?.text, '');
  assert.equal(row('port_progress')?.value, 0);
  assert.equal(preview.imageRequests.port_image?.assetId, 'page_only_asset');
  assert.equal(preview.videoRequests.port_video?.assetId, 'controller_clip');
  assert.equal(preview.components.find(row => row.component.id === 'port_visibility')?.visible, false);
  assert.deepEqual(f.project, before);

  Object.assign(f.childOpen.open.properties, { arg_string: '本次输入', arg_number: 3, arg_boolean: true, arg_asset: 'controller_clip', arg_media: 'page_only_asset' });
  const changed = f.sample([open]);
  assert.equal(changed.components.find(row => row.component.id === 'port_text')?.component.text, '本次输入');
  assert.equal(changed.components.find(row => row.component.id === 'port_progress')?.component.value, 1);
  assert.equal(changed.components.find(row => row.component.id === 'port_visibility')?.visible, true);
  assert.equal(changed.imageRequests.port_image?.assetId, '');
  assert.equal(changed.videoRequests.port_video?.assetId, '');
});

test('controls only write typed outputs of the current page; completion, cancellation and reopening isolate values', () => {
  const f = fixture(), before = structuredClone(f.project), initial = f.sample([open]);
  const instance = initial.layers.at(-1)!.instance;
  const interaction = [open, edit('port_number', .75, instance), edit('port_boolean', false, instance), edit('port_string', '', instance)];
  const active = f.sample(interaction), activePage = active.layers.at(-1)!;
  assert.equal(active.incomplete, false);
  assert.deepEqual([active.controlValues.port_number, active.controlValues.port_boolean, active.controlValues.port_string], [.75, false, '']);
  assert.deepEqual([activePage.outputs.number_result, activePage.outputs.boolean_result, activePage.outputs.string_result], [.75, false, '']);
  assert.deepEqual(active.variables, initial.variables);

  const duplicate = f.sample([...interaction, click('pi_child_duplicate')]);
  assert.equal(duplicate.layers.at(-1)?.instance, instance);
  assert.equal(duplicate.layers.at(-1)?.outputs.number_result, .75);
  const completed = f.sample([...interaction, complete]), cancelled = f.sample([...interaction, click('pi_child_cancel')]);
  assert.equal(completed.incomplete, false);
  assert.deepEqual([completed.variables.result_reason, completed.variables.result_number, completed.variables.result_flag, completed.variables.result_text], ['completed', .75, false, '']);
  assert.deepEqual([cancelled.variables.result_reason, cancelled.variables.result_number, cancelled.variables.result_flag, cancelled.variables.result_text], ['cancelled', -7, true, '输出默认']);

  const reopened = f.sample([...interaction, complete, open, edit('port_string', '上一实例的延迟回调', instance)]);
  assert.notEqual(reopened.layers.at(-1)?.instance, instance);
  assert.deepEqual([reopened.controlValues.port_number, reopened.controlValues.port_boolean, reopened.controlValues.port_string], [-7, true, '输出默认']);
  assert.deepEqual(f.project, before);
});

test('invalid controller page ports report exact missing, wrong-owner and incompatible declarations', () => {
  const f = fixture();
  f.owner.controller!.routes = [
    f.input('unknown', 'text', 'port_text'),
    f.input('boolean', 'value', 'port_progress'),
    f.input('asset', 'asset', 'port_video'),
    { ...f.output('boolean_result', 'port_boolean'), pageId: f.parent.id },
    f.output('asset_result', 'port_string'),
    f.output('boolean_result', 'port_number'),
  ];
  const result = resolveUiControllerPage(f.project, f.child.components, f.child.id);
  assert.deepEqual(result.problems.map(problem => problem.routeIndex), [0, 1, 2, 3, 4, 5]);
  for (const [problem, reason] of result.problems.map((problem, index) => [problem, [/不存在/, /属性不匹配/, /素材类型不匹配/, /其他页面/, /只支持/, /滑条仅支持/][index]] as const)) {
    assert.match(problem.message, reason);
  }
  assert.equal(uiControllerPageInputs(result.components.find(component => component.id === 'port_text')), undefined);
  assert.equal(uiControllerPageOutput(result.components.find(component => component.id === 'port_boolean')), undefined);
  delete f.project.ui.pageInterfaces![f.child.id];
  assert.match(resolveUiControllerPage(f.project, f.child.components, f.child.id).problems[0].message, /没有可用的接口声明/);
});

test('project playback projection is immutable and native compilation targets instance-owned ports', () => {
  const f = fixture(), before = structuredClone(f.project);
  const resolved = resolveUiControllerProject(f.project), projected = resolved.project.ui.customPages.find(page => page.id === f.child.id)!;
  assert.deepEqual(resolved.diagnostics, []);
  assert.equal(resolveUiControllerProject(resolved.project).project, resolved.project);
  const control = projected.components.find(component => component.id === 'port_string')!;
  assert.deepEqual(uiControllerPageOutput(control), { pageId: f.child.id, parameterId: 'string_result', type: 'string', initial: '输出默认', name: '文字结果' });
  const shortcuts = uiControlValue(resolved.project, control);
  assert.equal(shortcuts?.read?.type, 'getPageOutput');
  assert.equal(shortcuts?.write?.type, 'setPageOutput');
  assert.equal(control.parameterId, undefined);

  const game = compileProject(f.project, { development: true });
  assert.deepEqual(game.diagnostics.filter(item => item.severity === 'error'), []);
  assert.match(game.files['game/screens.rpy'], /use vn_parameter_control\(None, [^\n]+component_id="port_string"/);
  assert.match(game.files['game/00-vn-ui.rpy'], /"port_progress": \{"value": \{"pageId": "[^"]+", "parameterId": "number"/);
  assert.match(game.files['game/00-vn-ui.rpy'], /vn_ui_interface_set_output\(output\["pageId"\], output\["parameterId"\], value, output\["type"\]\)/);
  assert.match(game.files['game/00-vn-parameters.rpy'], /VnParameterInput\(parameter_id, component_id, page_key\)/);
  assert.deepEqual(f.project, before);
});
