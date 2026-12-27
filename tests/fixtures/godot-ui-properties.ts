import assert from 'node:assert/strict';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { setBlueprintUiPropertyRows } from '../../src/core/blueprint-ui-property-batch';
import { createProject, projectSchema, type BlueprintNode, type UiComponent } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { createUiEventGraph, createUiParameterBinding } from '../../src/core/ui-logic';
import { insertUiObject, uiObjectMembers } from '../../src/core/ui-objects';
import { validateProject } from '../../src/core/validate';
import { calculate } from './godot-ui-events';

export function uiPropertiesProject() {
  const project = createProject('东堤观测站');
  const pageId = 'ui:say';
  project.ui.background = '#102337';
  project.ui.pages = { main: { layout: 'custom' }, say: { layout: 'custom' } };
  project.variables.push(
    { id: 'tide', name: '潮位', type: 'string', initial: '潮位平稳', persistent: false },
    { id: 'samples', name: '采样次数', type: 'number', initial: 1, persistent: false },
  );
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = ['值守员抬头望向东堤。', '下一班值守员接过记录簿。'].map((text, index) => ({
    id: `tide_${index}`, text, actions: [], textPresentation: { speed: 'instant' },
  }));

  function control(kind: 'text' | 'button', patch: Partial<UiComponent>) {
    const root = insertUiObject(project, pageId, kind, patch);
    const [member] = uiObjectMembers(project.ui.components, root.id);
    assert.equal(member.kind, kind);
    return member.id;
  }

  const button = { x: .34, width: .32, height: .1, style: {
    fontSize: 28, background: '#23655e', textColor: '#ffffff', disabledBackground: '#354354', disabledTextColor: '#b2c0d0',
  } };
  insertUiObject(project, 'ui:main', 'button', { ...button, y: .45, text: '开始值守', action: 'start' });
  const row = { x: .1, width: .8, height: .12 };
  const tide = control('text', {
    ...row, y: .17, text: '等待测量', style: { align: 'center', fontSize: 34, textColor: '#80e0d1' },
  });
  const sign = control('text', {
    ...row, y: .3, text: '东堤开放', style: { align: 'center', fontSize: 32, textColor: '#e1edff', opacity: 1 },
  });
  const flag = control('text', {
    ...row, y: .44, text: '警示旗已升起', visible: false, style: { align: 'center', fontSize: 26, textColor: '#ffcb86' },
  });
  const history = control('button', { ...button, y: .55, text: '值守记录  J', action: 'history', shortcut: 'K_j' });
  insertUiObject(project, pageId, 'text', {
    ...row, y: .75, height: .18, text: '', binding: 'dialogue', style: { align: 'center', fontSize: 32 },
  });

  createUiParameterBinding(project, tide, 'text', 'tide', pageId);
  const graph = createUiEventGraph(project, pageId, '东堤值守');
  function key(shortcut: string) {
    const entry = blueprintNodeDefaults('eventKey', graph.nodes.length);
    entry.properties = { pageId, uiInstanceId: graph.uiInstanceId!, key: shortcut };
    graph.nodes.push(entry);
    return entry;
  }

  function append(source: BlueprintNode, type: 'setUiProperty' | 'resetUiProperty' | 'setVariable' | 'delay', properties: BlueprintNode['properties']) {
    const node = blueprintNodeDefaults(type, graph.nodes.length);
    Object.assign(node.properties, properties);
    graph.nodes.push(node);
    const output = source.type === 'eventKey' ? 'exec' : 'exec_out';
    assert.equal(connectBlueprintPins(graph, source.id, output, node.id, 'exec_in'), undefined);
    return node;
  }

  append(key('K_t'), 'setVariable', { variableId: 'tide', value: '潮位上涨' });
  const batch = append(key('K_b'), 'setUiProperty', {
    componentId: sign, value: '东堤封闭', value_color: '#ffb85c', value_size: 46, value_opacity: .625,
  });
  setBlueprintUiPropertyRows(batch, [
    { id: 'value', property: 'text', writeMode: 'override' },
    { id: 'value_color', property: 'textColor', writeMode: 'override' },
    { id: 'value_size', property: 'fontSize', writeMode: 'override' },
    { id: 'value_opacity', property: 'opacity', writeMode: 'override' },
  ]);
  const show = append(batch, 'setUiProperty', { componentId: flag, property: 'visible', value: true, writeMode: 'override' });
  append(show, 'setUiProperty', { componentId: history, property: 'enabled', value: false, writeMode: 'override' });
  append(key('K_r'), 'resetUiProperty', { componentId: sign, property: 'text' });

  const review = append(key('K_w'), 'setUiProperty', { componentId: sign, property: 'text', value: '东堤复核完毕', writeMode: 'override' });
  const wait = append(review, 'delay', { seconds: .5 });
  append(wait, 'setVariable', { variableId: 'tide', value: '潮位回落' });

  const reset = append(key('K_x'), 'resetUiProperty', { componentId: sign, property: 'text' });
  const invalid = append(reset, 'setVariable', { variableId: 'tide', value: '无效读数' });
  calculate(graph, invalid, 'samples', 'divide', 0);

  synchronizeBlueprintSignatures(project);
  requireProjectFormat(project, pageAndBindingFormat(project));
  const parsed = projectSchema.parse(project);
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  return parsed;
}
