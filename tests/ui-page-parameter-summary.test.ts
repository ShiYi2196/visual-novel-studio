import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type UiPageParameter } from '../src/core/model';
import { uiPageParameterSummary } from '../src/renderer/ui-page-parameter-summary';

const parameter = (patch: Partial<UiPageParameter> = {}): UiPageParameter => ({ id: 'amount', name: '数量', direction: 'input', dataType: 'number', required: false, ...patch });

test('页面接口摘要区分显式零、否、空文字、必填及未指定默认值', () => {
  const project = createProject();
  assert.equal(uiPageParameterSummary(project, parameter({ defaultValue: 0 })), '默认：0');
  assert.equal(uiPageParameterSummary(project, parameter({ dataType: 'boolean', defaultValue: false })), '默认：否');
  assert.equal(uiPageParameterSummary(project, parameter({ dataType: 'string', defaultValue: '' })), '默认：空文字');
  assert.equal(uiPageParameterSummary(project, parameter()), '未指定默认值');
  assert.equal(uiPageParameterSummary(project, parameter({ required: true })), '必填 · 无默认值');
  assert.equal(uiPageParameterSummary(project, parameter({ required: true, defaultValue: 0 })), '必填 · 默认：0');
  assert.equal(uiPageParameterSummary(project, parameter({ direction: 'output' })), '默认：0');
});

test('页面接口引用摘要显示名称并区分空选择和失效身份', () => {
  const project = createProject();
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  for (const [dataType, value, name] of [
    ['scene', project.scenes[0].id, project.scenes[0].name],
    ['story', passage.id, passage.name],
    ['ui', 'ui:main', '标题'],
  ] as const) assert.equal(uiPageParameterSummary(project, parameter({ dataType, defaultValue: value })), `默认：${name}`);
  assert.equal(uiPageParameterSummary(project, parameter({ dataType: 'asset', defaultValue: '' })), '默认：未选择');
  assert.equal(uiPageParameterSummary(project, parameter({ dataType: 'asset', defaultValue: 'missing_asset' })), '默认：引用已不存在');
});

test('变换摘要保留零覆盖并且不修改接口或工程', () => {
  const project = createProject(), before = structuredClone(project);
  const port = parameter({ dataType: 'uiTransform', defaultValue: { x: 0, rotation: 0 } }), saved = structuredClone(port);
  assert.equal(uiPageParameterSummary(project, port), '默认：2 项变换覆盖');
  assert.equal(uiPageParameterSummary(project, parameter({ dataType: 'uiTransform', defaultValue: {} })), '默认：沿用设计');
  assert.deepEqual(port, saved); assert.deepEqual(project, before);
});
