import { validateProject } from '../src/core/validate';
import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createProject, type BlueprintNode, type UiComponent } from '../src/core/model';
import { createUiEventGraph, ensureUiPageEvent } from '../src/core/ui-logic';
import { createUiActionModule } from '../src/core/ui-action-module';
import { creatorWorkflowProjectFormat } from '../src/core/project-format';

const pageId = 'object_reference_page';
const root = (id: string): UiComponent => ({ id, page: 'custom', kind: 'panel', objectRoot: true, name: id, text: '', x: .2, y: .2, width: .25, height: .25 });
const text = (id: string, objectId: string): UiComponent => ({ id, objectId, page: 'custom', kind: 'text', name: '说明', text: id, x: 0, y: 0, width: 1, height: 1 });

function fixture() {
  const project = createProject('动态界面目标'); project.schemaVersion = creatorWorkflowProjectFormat;
  project.ui.customPages.push({ id: pageId, name: '动态目标', modal: true, components: [root('obj_live'), root('obj_decoy'), text('cap_live', 'obj_live'), text('cap_other', 'obj_decoy')] });
  createUiActionModule(project, 'script');
  const graph = createUiEventGraph(project, pageId, '对象读写');
  const { node: close } = ensureUiPageEvent(project, pageId, '对象读写', 'closeRequested');
  const add = (type: BlueprintNode['type'], properties: BlueprintNode['properties']) => {
    const node = blueprintNodeDefaults(type, graph.nodes.length);
    Object.assign(node.properties, properties); graph.nodes.push(node); return node;
  };
  const owner = add('getUiObject', { pageId, objectId: 'obj_live' });
  const member = add('getUiObjectComponent', { pageId, memberId: 'cap_live', memberKind: 'text' });
  const read = add('getUiProperty', { componentId: 'cap_other', property: 'text' });
  const write = add('setUiProperty', { componentId: 'cap_other', property: 'text', value: '旧值' });
  const reset = add('resetUiComponent', { componentId: 'cap_other' });
  const preset = add('playUiAnimationPreset', { componentId: 'obj_decoy', presetId: 'builtin_fade_in', duration: .15, wait: true });
  synchronizeBlueprintSignatures(project);
  const link = (from: BlueprintNode, output: string, to: BlueprintNode, input: string) => assert.equal(connectBlueprintPins(graph, from.id, output, to.id, input), undefined);
  link(owner, 'object', member, 'object'); link(member, 'component', read, 'componentId'); link(member, 'component', write, 'componentId');
  link(read, 'value', write, 'value'); link(member, 'component', reset, 'componentId'); link(owner, 'object', preset, 'componentId');
  link(close, 'exec', write, 'exec_in'); link(write, 'exec_out', reset, 'exec_in'); link(reset, 'exec_out', preset, 'exec_in');
  return { project, graph, owner, member, write, reset, preset };
}

test('前台与关闭后台均传递真实连线目标给属性读写、重置和等待的动画预设', () => {
  const { project, graph, write, reset, preset } = fixture();
  assert.deepEqual(validateProject(project).filter(diagnostic => diagnostic.severity === 'error'), []);
});
