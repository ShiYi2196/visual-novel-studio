import assert from 'node:assert/strict';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createProject, type Project, type UiClickPlan, type UiComponent, type UiValueStack } from '../../src/core/model';
import { uiInteractionProjectFormat } from '../../src/core/project-format';
import { uiButtonClickPlan } from '../../src/core/ui-click-steps';
import { ensureUiClickEvent, uiEventAuthoringGraph } from '../../src/core/ui-logic';

export const clickIds = {
  empty: 'qa26_empty', old: 'qa26_old', branch: 'qa26_branch', preset: 'qa26_preset', mixed: 'qa26_mixed', guarded: 'qa26_guarded', starter: 'qa26_starter', modules: 'qa26_modules',
  price: 'qa26_price', local: 'qa26_local', receipt: 'qa26_receipt', allowed: 'qa26_allowed', eventMark: 'qa26_event_mark', actionMark: 'qa26_action_mark',
  presetValue: 'qa26_preset_value', presetResource: 'qa26_saved_preset',
} as const;

const labels = { empty: '新按钮', old: '旧设置按钮', branch: '分支复制', preset: '旧组合调用', mixed: '有事件的确认', guarded: '只有主操作的确认', starter: '选择物资', modules: '自建动作' } as const;
const literal = (type: 'number' | 'boolean', value: number | boolean): UiValueStack => ({ version: 1, type, base: { kind: 'literal', value } });
const source = (type: 'number' | 'boolean', stepId: string): UiValueStack => ({ version: 1, type, base: { kind: 'stepOutput', stepId, outputId: 'value' } });

export function clickFixturePlan(project: Project, buttonId: string) {
  const button = project.ui.components.find(component => component.id === buttonId);
  assert.ok(button?.kind === 'button');
  return uiButtonClickPlan(project.ui, button)?.plan;
}

export function createClickFixture(name: string): Project {
  const project = createProject(name);
  project.schemaVersion = uiInteractionProjectFormat;
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  project.ui.pages = { main: { layout: 'custom' } };
  const ids = clickIds;
  const button = (key: keyof typeof labels) => {
    const target = project.ui.components.find(component => component.id === ids[key]);
    assert.ok(target); return target;
  };
  for (const [index, key] of (Object.keys(labels) as (keyof typeof labels)[]).entries()) {
    const id = ids[key], label = labels[key], x = .06 + index % 2 * .46, y = .08 + Math.floor(index / 2) * .2;
    const position = { x, y, width: .36, height: .12 };
    const style = { background: '#245a62', textColor: '#ffffff', radius: 6, fontSize: 24 };
    if (key === 'old') {
      project.ui.components.push({ id, name: label, text: label, kind: 'button', page: 'main', ...position, style, action: 'preferences' });
    } else {
      const root = id + '_root';
      const member = { page: 'main', objectId: root, x: 0, y: 0, width: 1, height: 1 } as const;
      project.ui.components.push({ id: root, name: label, text: '', kind: 'panel', page: 'main', objectRoot: true, ...position },
        { ...member, id: id + '_face', name: '图像', text: '', kind: 'image', childLayer: 'background', style: { background: style.background, radius: style.radius } },
        { ...member, id: id + '_caption', name: '文字', text: label, kind: 'text', style: { textColor: style.textColor, fontSize: style.fontSize, textBox: 'caption', align: 'center' } },
        { ...member, id, name: '点击交互', text: '', kind: 'button' });
    }
  }
  for (const [id, label] of [[ids.price, '来源价'], [ids.local, '分支副本读数'], [ids.receipt, '收据'], [ids.eventMark, '事件标记'], [ids.actionMark, '主操作标记'], [ids.presetValue, '旧组合读数']] as const)
    project.variables.push({ id, name: label, type: 'number', initial: 0, persistent: false });
  project.variables.push({ id: ids.allowed, name: '条件结果', type: 'boolean', initial: false, persistent: false });
  const attach = (key: keyof typeof labels, plan: UiClickPlan) => {
    (project.ui.clickPlans ??= []).push(plan);
    button(key).scriptBehaviors = [{ id: ids[key] + '_mount', graphId: '', event: 'click', inputs: {}, builtin: { version: 1, type: 'clickSteps', fields: { plan: plan.id } } }];
  };
  attach('branch', { id: 'qa26_branches', version: 1, name: '带局部引用的组合', steps: [
    { id: 'seed', kind: 'setVariable', variableId: ids.price, value: literal('number', 3) },
    { id: 'gate', kind: 'condition', condition: literal('boolean', true), branches: [{ value: true, steps: [
      { id: 'cost', kind: 'setVariable', variableId: ids.local, value: source('number', 'seed') },
      { id: 'receipt', kind: 'setVariable', variableId: ids.receipt, value: source('number', 'cost') },
      { id: 'allow', kind: 'setVariable', variableId: ids.allowed, value: source('boolean', 'gate') },
    ] }] },
  ] });
  const oldPreset: UiClickPlan = { id: ids.presetResource, version: 1, reusable: true, name: '旧版计数预设', steps: [{ id: 'old_write', kind: 'setVariable', variableId: ids.presetValue, value: literal('number', 73) }] };
  project.ui.clickPlans!.push(oldPreset);
  attach('preset', { id: 'qa26_uses_preset', version: 1, name: '旧版调用者', steps: [{ id: 'old_call', kind: 'plan', planId: oldPreset.id }] });
  for (const key of ['mixed', 'guarded'] as const) {
    button(key).confirmBeforeClick = { inputs: { message: key === 'mixed' ? '允许这次事件与主操作吗？' : '允许这次主操作吗？' } };
    const value: UiValueStack = key === 'mixed' ? { version: 1, type: 'number', base: { kind: 'variable', variableId: ids.eventMark },
      modifiers: [{ id: 'after_event', kind: 'number', operation: 'add', value: 1 }] } : literal('number', 7);
    attach(key, { id: ids[key] + '_plan', version: 1, name: labels[key], steps: [{ id: 'mark', kind: 'setVariable', variableId: ids.actionMark, value }] });
  }
  const graph = uiEventAuthoringGraph(project, 'ui:main', '标题');
  const event = ensureUiClickEvent(project, graph, ids.mixed, 'ui:main');
  const write = blueprintNodeDefaults('setVariable'); write.properties = { variableId: ids.eventMark, value: 41 }; graph.nodes.push(write);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, event.id, 'exec', write.id, 'exec_in'), undefined);
  return project;
}

export function fixtureButton(project: Project, id: string): UiComponent {
  const component = project.ui.components.find(component => component.id === id);
  assert.ok(component?.kind === 'button', id);
  return component;
}
