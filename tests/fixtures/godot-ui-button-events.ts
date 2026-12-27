import assert from 'node:assert/strict';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createProject, projectSchema, type BlueprintNode } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { createUiEventGraph, ensureUiButtonEvent, ensureUiClickEvent } from '../../src/core/ui-logic';
import { insertUiObject, uiObjectMembers } from '../../src/core/ui-objects';
import { validateProject } from '../../src/core/validate';

export function uiButtonEventsProject() {
  const project = createProject('夜航信号台');
  const pageId = 'ui:say';
  const variableId = 'button_trace';
  project.ui.background = '#102337';
  project.ui.pages = { main: { layout: 'custom' }, say: { layout: 'custom' } };
  project.variables.push({ id: variableId, name: '信号记录', type: 'string', initial: '待命', persistent: false });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = ['夜航船正等着灯塔的信号。', '船上的灯亮了起来。'].map((text, index) => ({
    id: `signal_${index}`, text, actions: [], textPresentation: { speed: 'instant' },
  }));

  const button = { x: .34, y: .43, width: .32, height: .12, style: {
    fontSize: 32, textColor: '#ffffff', background: '#23655e', hoverBackground: '#287d74',
    pressedBackground: '#995225', disabledBackground: '#354354', disabledTextColor: '#b2c0d0',
  } };
  insertUiObject(project, 'ui:main', 'button', { ...button, text: '开始值守', action: 'start' });
  insertUiObject(project, pageId, 'text', {
    x: .04, y: .23, width: .92, height: .14, text: '信号记录', style: { align: 'center', fontSize: 26, textColor: '#ffdc93' },
    propertyControls: { text: { mode: 'follow', parameterId: variableId } },
  });
  const target = insertUiObject(project, pageId, 'button', {
    ...button, text: '发送信号  J', shortcut: 'K_j', action: undefined, disabled: true,
  });
  const [member] = uiObjectMembers(project.ui.components, target.id);
  assert.equal(member.kind, 'button');
  assert.equal(member.action, undefined, '发送信号按钮应仅由页面事件驱动');
  insertUiObject(project, pageId, 'text', {
    x: .1, y: .74, width: .8, height: .18, text: '', binding: 'dialogue', style: { align: 'center', fontSize: 32 },
  });

  const graph = createUiEventGraph(project, pageId, '信号台按钮');
  function node(type: BlueprintNode['type'], properties: BlueprintNode['properties']) {
    const item = blueprintNodeDefaults(type, graph.nodes.length);
    Object.assign(item.properties, properties);
    graph.nodes.push(item);
    return item;
  }

  const key = node('eventKey', { pageId, uiInstanceId: graph.uiInstanceId!, key: 'K_e' });
  const enable = node('setUiProperty', { componentId: member.id, property: 'enabled', value: true, writeMode: 'override' });
  assert.equal(connectBlueprintPins(graph, key.id, 'exec', enable.id, 'exec_in'), undefined);
  const move = node('eventKey', { pageId, uiInstanceId: graph.uiInstanceId!, key: 'K_m' });
  const offset = node('setUiProperty', { componentId: target.id, property: 'x', value: .64, writeMode: 'override' });
  const turn = node('setUiProperty', { componentId: target.id, property: 'layoutRotation', value: 9, writeMode: 'override' });
  const clear = node('setVariable', { variableId, value: '移位' });
  assert.equal(connectBlueprintPins(graph, move.id, 'exec', offset.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, offset.id, 'exec_out', turn.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, turn.id, 'exec_out', clear.id, 'exec_in'), undefined);

  for (const [trigger, label] of [
    ['hover', '悬停'], ['unhover', '移出'], ['press', '按下'], ['release', '松开'], ['click', '点击'],
  ] as const) {
    const entry = trigger === 'click'
      ? ensureUiClickEvent(project, graph, member.id, pageId)
      : ensureUiButtonEvent(project, graph, member.id, pageId, trigger);
    const read = node('getVariable', { variableId });
    const append = node('formatText', { format: `{value}→${label}` });
    const write = node('setVariable', { variableId, value: '' });
    assert.equal(connectBlueprintPins(graph, entry.id, 'exec', write.id, 'exec_in'), undefined);
    assert.equal(connectBlueprintPins(graph, read.id, 'value', append.id, 'value'), undefined);
    assert.equal(connectBlueprintPins(graph, append.id, 'text', write.id, 'value'), undefined);
  }

  synchronizeBlueprintSignatures(project);
  requireProjectFormat(project, pageAndBindingFormat(project));
  const parsed = projectSchema.parse(project);
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  return parsed;
}
