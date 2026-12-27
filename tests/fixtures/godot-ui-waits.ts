import assert from 'node:assert/strict';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { projectSchema, type BlueprintNode } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { updateUiButtonActionSlot } from '../../src/core/ui-click-steps-authoring';
import { ensureUiClickEvent } from '../../src/core/ui-logic';
import { validateProject } from '../../src/core/validate';
import { calculate, uiActionSlotProject } from './godot-ui-events';
import { addClickOutputCases } from './godot-ui-click-outputs';
import { addButtonNewGames } from './godot-ui-new-game';

function timedCount(name: string, incrementId: string, delays: number[]) {
  const graph = createBlueprintGraph('function', name);
  let previous = graph.nodes[0];
  function append(type: 'callMacro' | 'delay', properties: BlueprintNode['properties']) {
    const node = blueprintNodeDefaults(type, graph.nodes.length);
    node.properties = properties;
    graph.nodes.push(node);
    const output = previous.type === 'event' ? 'exec' : 'exec_out';
    assert.equal(connectBlueprintPins(graph, previous.id, output, node.id, 'exec_in'), undefined);
    previous = node;
  }
  append('callMacro', { graphId: incrementId, wait: true });
  for (const seconds of delays) {
    append('delay', { seconds });
    append('callMacro', { graphId: incrementId, wait: true });
  }
  return graph;
}

export function uiWaitsProject() {
  const { project, helper, broken, primary, dialogue, main } = uiActionSlotProject();
  project.ui.pageVariables = {
    'ui:main': [{ id: 'counter', name: '标题计数', type: 'number', initial: 50 }],
    'ui:say': [{ id: 'counter', name: '本句计数', type: 'number', initial: 0 }],
  };
  calculate(main, ensureUiClickEvent(project, main, 'invalid', 'ui:main'), 'counter', 'add', 1, true);
  calculate(dialogue, dialogue.nodes.find(node => node.type === 'setVariable')!, 'counter', 'add', 1, true);
  calculate(dialogue, ensureUiClickEvent(project, dialogue, 'tally', 'ui:say'), 'counter', 'add', 1, true);
  project.ui.components.find(item => item.id === 'tally')!.propertyControls = { text: { mode: 'follow', stack: {
    version: 1, type: 'string', base: { kind: 'template', parts: ['本句记录 ', { kind: 'pageState', pageId: 'ui:say', variableId: 'counter' }] },
  } } };
  const departure = timedCount('启程前等待', helper.id, [.5]);
  const tally = timedCount('分两次等待记录', helper.id, [.25, .5]);
  project.blueprints.push(departure, tally);
  project.ui.components.find(item => item.id === 'invalid')!.events = { beforeClick: departure.id, onClick: broken.id };
  const nested = blueprintNodeDefaults('callFunction', primary.nodes.length);
  nested.properties = { graphId: tally.id, wait: true };
  primary.nodes.push(nested);
  assert.equal(connectBlueprintPins(primary, primary.nodes[1].id, 'exec_out', nested.id, 'exec_in'), undefined);
  const depart = project.ui.components.find(item => item.id === 'depart')!;
  depart.events = { ...depart.events, beforeClick: departure.id };
  updateUiButtonActionSlot(project, 'ui:say', 'tally', plan => {
    plan.steps = [{ id: 'wait_tally', kind: 'blueprint', graphId: tally.id }];
  });
  addClickOutputCases(project, project.blueprints.find(graph => graph.id === main.id)!, project.blueprints.find(graph => graph.id === broken.id)!);
  addButtonNewGames(project, departure.id, broken.id);
  synchronizeBlueprintSignatures(project);
  requireProjectFormat(project, pageAndBindingFormat(project));
  const parsed = projectSchema.parse(project);
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  return parsed;
}
