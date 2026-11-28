import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type UiComponent, type UiPageInterface, type UiPageParameter } from '../src/core/model';
import { describeUiPageCapabilities, uiPageCapabilities } from '../src/core/ui-page-capabilities';
import { changeUiPageParameter, recoverUiPageInterface, removeUiPageParameter, uiPageInterfaceUsages } from '../src/core/ui-page-interface';

function component(id: string, page: UiComponent['page'], kind: UiComponent['kind'], fields: Partial<UiComponent> = {}): UiComponent {
  return { id, page, kind, text: '', x: 0, y: 0, width: .5, height: .1, ...fields };
}

function port(id: string, direction: UiPageParameter['direction'], dataType: UiPageParameter['dataType'] = 'string'): UiPageParameter {
  return { id, name: direction === 'input' ? '打开值' : '返回值', direction, dataType, required: false };
}

test('editing a page contract distinguishes exact page, direction and ID in routes and inactive scheme slots', () => {
  const project = createProject(), pageId = 'ui:preferences', input = port('shared', 'input'), output = port('shared', 'output');
  const otherPage = 'other_page', target = component('caption', 'preferences', 'text');
  const owner = component('controller', 'preferences', 'panel', { name: '输入显示', objectRoot: true, controller: { version: 1, routes: [{ kind: 'pageInput', pageId, parameterId: input.id, property: 'text', targetId: target.id }] } });
  const schemeOwner = component('return_controller', 'preferences', 'panel', { name: '录入返回', objectRoot: true, controller: { version: 1, routes: [], openSlots: [{ kind: 'pageOutput', pageId, parameterId: output.id }] } });
  project.ui.components = [owner, target, component('variable_controller', 'preferences', 'panel', { objectRoot: true, controller: { version: 1, routes: [{ kind: 'display', targetId: target.id, parameterId: 'variable_only', property: 'text' }] } })];
  project.ui.instances = [{ id: 'other_look', name: '备用外观', components: [schemeOwner] }];
  project.ui.customPages = [{ id: otherPage, name: '同名接口', modal: false, components: [] }];
  project.variables.push({ id: 'variable_only', name: '作品变量', type: 'string', initial: '', persistent: false });
  project.ui.pageInterfaces = {
    [pageId]: { version: 1, inputs: [input, { ...port('variable_only', 'input'), name: '不相干的同编号输入' }], outputs: [output] },
    [otherPage]: { version: 1, inputs: [structuredClone(input)], outputs: [structuredClone(output)] },
  };
  const controllerUses = (direction: 'inputs' | 'outputs') => uiPageInterfaceUsages(project, pageId, direction, 'shared').filter(use => use.kind === 'controller');
  assert.deepEqual(controllerUses('inputs').map(use => use.open), [false]);
  assert.deepEqual(controllerUses('outputs').map(use => use.open), [true]);
  const before = structuredClone(project);
  assert.throws(() => removeUiPageParameter(project, pageId, 'inputs', input.id), /输入显示.*解除该联动/);
  assert.throws(() => changeUiPageParameter(project, pageId, 'inputs', { ...input, dataType: 'number' }), /输入显示.*解除该联动/);
  assert.throws(() => changeUiPageParameter(project, pageId, 'inputs', { ...input, required: true }), /输入显示.*解除该联动/);
  assert.throws(() => removeUiPageParameter(project, pageId, 'outputs', output.id), /备用外观.*录入返回.*移除该待接槽位/);
  assert.throws(() => recoverUiPageInterface(project, pageId), /输入显示.*解除该联动/);
  assert.deepEqual(project, before);
  changeUiPageParameter(project, pageId, 'inputs', { ...input, name: '新显示名', required: true, defaultValue: '实参仍可省略' });
  changeUiPageParameter(project, pageId, 'outputs', { ...output, name: '新结果名', defaultValue: '未填写' });
  removeUiPageParameter(project, otherPage, 'inputs', input.id);
  removeUiPageParameter(project, pageId, 'inputs', 'variable_only');
  assert.deepEqual(project.ui.pageInterfaces[pageId].inputs.map(value => value.name), ['新显示名']);
  assert.equal(project.ui.pageInterfaces[pageId].outputs[0].defaultValue, '未填写');
  assert.equal(project.ui.pageInterfaces[otherPage].inputs.length, 0);
  assert.deepEqual(owner.controller, before.ui.components[0].controller);
  assert.deepEqual(schemeOwner.controller, before.ui.instances![0].components[0].controller);
});

test('asset default edits must fit receivers in derived schemes, not only the declaring controller', () => {
  const project = createProject(), pageId = 'ui:main', input = port('art', 'input', 'asset');
  const target = component('cover', 'main', 'image');
  project.assets.push({ id: 'picture', name: '图', kind: 'image', path: 'images/picture.png' }, { id: 'clip', name: '视频', kind: 'video', path: 'movies/clip.webm' });
  project.ui.components = [target, component('main_controller', 'main', 'panel', { name: '封面控制器', objectRoot: true, controller: { version: 1, routes: [{ kind: 'pageInput', pageId, parameterId: input.id, property: 'asset', targetId: target.id }] } })];
  project.ui.instances = [{ id: 'video_look', name: '视频外观', components: [{ ...target, kind: 'video' }] }];
  project.ui.pageInterfaces = { [pageId]: { version: 1, inputs: [input], outputs: [] } };
  assert.throws(() => changeUiPageParameter(project, pageId, 'inputs', { ...input, defaultValue: 'picture' }), /封面控制器/);
  assert.throws(() => changeUiPageParameter(project, pageId, 'inputs', { ...input, defaultValue: 'clip' }), /封面控制器/);
  project.ui.instances[0].components = [];
  assert.equal(changeUiPageParameter(project, pageId, 'inputs', { ...input, defaultValue: 'picture' }).defaultValue, 'picture');
});

test('page summaries distinguish wired directions, open slots and another page with the same field ID', () => {
  const project = createProject(), pageId = 'first_page', otherPage = 'second_page';
  const input = port('shared', 'input'), output = port('shared', 'output');
  const unused = { ...port('unwired', 'output'), name: '还没绑定' };
  const definition: UiPageInterface = { version: 1, inputs: [input], outputs: [output, unused] };
  const box = component('entry_box', 'custom', 'panel', { objectRoot: true });
  const caption = component('caption', 'custom', 'text', { name: '文字目标' });
  const entry = component('entry', 'custom', 'preferenceChoice', { name: '输入组件', objectId: box.id, width: 1, height: 1 });
  const owner = component('controller', 'custom', 'panel', { name: '页面接线', objectRoot: true, controller: { version: 1, routes: [
    { kind: 'pageInput', pageId, parameterId: input.id, property: 'text', targetId: caption.id },
    { kind: 'pageOutput', pageId, parameterId: output.id, targetId: entry.id },
  ], openSlots: [
    { kind: 'pageOutput', pageId, parameterId: unused.id }, { kind: 'pageInput', pageId: otherPage, parameterId: input.id, property: 'text' },
  ] } });
  const components = [box, caption, entry, owner];
  project.ui.customPages = [{ id: pageId, name: '第一页', modal: false, components }, { id: otherPage, name: '第二页', modal: false, components: [] }];
  project.ui.pageInterfaces = { [pageId]: definition, [otherPage]: { version: 1, inputs: [{ ...input, name: '异页同编号' }], outputs: [] } };
  const before = structuredClone(project), live = uiPageCapabilities(project, pageId);
  assert.match(live.data[0].sources[0], /打开值（页面 first_page） → 文字目标/);
  assert.match(live.actions[0].sources[0], /输入组件 → 返回值（页面 first_page）/);
  assert.match(live.actions[0].detail, /正常完成时才返回/);
  assert.ok(live.notes.some(note => /未接目标.*还没绑定（页面 first_page）/.test(note)));
  assert.ok(live.notes.some(note => /未接目标.*shared（页面 second_page，不是当前页 first_page）/.test(note)));
  assert.equal(live.actions.length, 1);
  assert.deepEqual(uiPageCapabilities(project, otherPage).data, []);
  const snapshot = describeUiPageCapabilities(project, pageId, { components, pageInterface: { ...definition, inputs: [{ ...input, name: '快照显示名' }] } });
  assert.match(snapshot.data[0].name, /快照显示名（页面 first_page）/);
  assert.deepEqual(describeUiPageCapabilities(project, pageId, { components }).data, []);
  assert.deepEqual(project, before);
});
