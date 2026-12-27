import assert from 'node:assert/strict';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph } from '../../src/core/blueprint';
import { insertCreatorInteraction } from '../../src/core/creator-interaction';
import { insertInteractionBlueprint } from '../../src/core/interaction-blueprint';
import { applyInteractionReply, readInteractionReply } from '../../src/core/interaction-reply';
import { bindStageHotspot } from '../../src/core/interaction-stage-edit';
import type { BlueprintGraph, BlueprintNode, BlueprintPin, Project, StoryLine } from '../../src/core/model';
import { bindObjectEvent } from '../../src/core/object-event';
import type { ObjectEventAction } from '../../src/core/object-event-actions';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { createVisualObject } from '../../src/core/visual-object';

type EventCounter = { line: StoryLine; action: ObjectEventAction; variableId: string; name: string };

function readInput(graph: BlueprintGraph, pin: BlueprintPin) {
  const reader = blueprintNodeDefaults('getInput', graph.nodes.length);
  reader.properties.inputId = pin.id;
  reader.pins[0].dataType = pin.dataType;
  graph.nodes.push(reader);
  return reader;
}

export function createClickAssignmentGraph(project: Project, name: string, variableId: string) {
  const graph = createBlueprintGraph('function', name);
  const score = blueprintPin('click_value', '本次分数', 'input', 'number', 11);
  graph.exposedInputs.push(score);
  const reader = readInput(graph, score);
  const mark = blueprintNodeDefaults('setVariable', graph.nodes.length);
  mark.properties.variableId = variableId;
  mark.pins.find(pin => pin.id === 'value')!.dataType = score.dataType;
  graph.nodes.push(mark);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', mark.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, reader.id, 'value', mark.id, 'value'), undefined);
  project.blueprints.push(graph);
  return { graph, mark };
}

export function bindObjectEventCounters(project: Project, nodeId: string, actor: EventCounter, visual: EventCounter) {
  const graph = createBlueprintGraph('function', '累计对象事件');
  const amount = blueprintPin('event_amount', '本次增量', 'input', 'number', 11);
  const isActor = blueprintPin('is_actor', '是否为角色', 'input', 'boolean', true);
  graph.exposedInputs.push(amount, isActor);

  function increment(variableId: string, name: string, input?: BlueprintNode) {
    project.variables.push({ id: variableId, name, type: 'number', initial: 0, persistent: false });
    const index = graph.nodes.length;
    const read = blueprintNodeDefaults('getVariable', index), add = blueprintNodeDefaults('math', index + 1), write = blueprintNodeDefaults('setVariable', index + 2);
    read.properties.variableId = variableId;
    read.pins[0].dataType = 'number';
    write.properties = { variableId, value: 0 };
    write.pins.find(pin => pin.id === 'value')!.dataType = 'number';
    graph.nodes.push(read, add, write);
    assert.equal(connectBlueprintPins(graph, read.id, 'value', add.id, 'a'), undefined);
    if (input) assert.equal(connectBlueprintPins(graph, input.id, 'value', add.id, 'b'), undefined);
    else add.properties.b = 1;
    assert.equal(connectBlueprintPins(graph, add.id, 'result', write.id, 'value'), undefined);
    return write;
  }

  const total = increment('object_event_total', '对象事件累计值', readInput(graph, amount));
  const source = readInput(graph, isActor);
  const branch = blueprintNodeDefaults('branch', graph.nodes.length);
  graph.nodes.push(branch);
  const actorCount = increment(actor.variableId, actor.name);
  const visualCount = increment(visual.variableId, visual.name);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', total.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, total.id, 'exec_out', branch.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, source.id, 'value', branch.id, 'condition'), undefined);
  assert.equal(connectBlueprintPins(graph, branch.id, 'true', actorCount.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, branch.id, 'false', visualCount.id, 'exec_in'), undefined);
  project.blueprints.push(graph);

  function bind({ line, action }: EventCounter, value: number, actorSource: boolean) {
    const inputs = { [amount.id]: value, [isActor.id]: actorSource };
    const graphId = bindObjectEvent(project, { nodeId, lineId: line.id, index: line.actions.indexOf(action), expected: action, graphId: graph.id, inputs });
    assert.equal(graphId, graph.id);
    assert.equal(action.afterBlueprintId, graphId);
    assert.deepEqual(action.afterBlueprintInputs, inputs);
  }
  bind(actor, 2, true);
  bind(visual, 5, false);
  requireProjectFormat(project, pageAndBindingFormat(project));
}

export function withNoteEventStarters(original: Project, interactionId: string) {
  const project = structuredClone(original);
  const inspect = project.nodes.find(item => item.id === interactionId);
  assert.ok(inspect?.kind === 'interaction');
  const read = inspect.hotspots[1];
  assert.ok(read.objectTarget?.kind === 'visual');
  const message = project.nodes.find(item => item.id === read.target);
  assert.ok(message?.kind === 'passage');
  project.variables.push({ id: 'note_score', name: '阅读线索', type: 'number', initial: 3, persistent: false });
  assert.equal(inspect.cancel, message.next);
  const gone = inspect.hotspots.find(hotspot => hotspot.id === 'gone');
  assert.ok(gone && gone.target === message.id);
  gone.target = inspect.cancel;
  insertInteractionBlueprint(project, { nodeId: inspect.id, hotspotId: read.id, expectedTarget: read.target,
    starter: { kind: 'flag', name: '已查看字条', value: true }, once: { expectedCondition: read.condition } });
  const reply = readInteractionReply(project, inspect.id, read.id);
  assert.ok(typeof reply !== 'string' && reply.reply?.id === message.id);
  assert.equal(applyInteractionReply(project, reply, { text: '字条上只写了四个字。', route: 'return' }), message.id);
  gone.target = message.id;
  const line = message.lines[0];
  const hide = { kind: 'hideVisual', instanceId: read.objectTarget.instanceId } as const;
  const index = line.actions.push(hide) - 1;
  bindObjectEvent(project, { nodeId: message.id, lineId: line.id, index, expected: hide,
    starter: { kind: 'counter', variableId: 'note_score', name: '阅读线索', value: 2 } });
  return project;
}

export function aihongInteraction(template: Project) {
  const project = structuredClone(template);
  const opening = project.nodes.find(item => item.id === 'opening');
  assert.ok(opening?.kind === 'passage' && opening.next === 'ai_choice_wine');
  const friend = opening.lines.find(line => line.id === 'opening_line_7');
  const portrait = friend?.actions.find(item => item.kind === 'show');
  assert.ok(friend?.speakerId && portrait);
  portrait.lifetime = 'persistent';
  portrait.presetId = 'left';
  portrait.instanceId = '2';
  const noteLine = opening.lines.find(line => line.id === 'opening_line_8');
  assert.ok(noteLine);
  const note = createVisualObject('text');
  Object.assign(note, { name: '席间字条', text: '早些回家', width: .19, height: .1, color: '#ffe8a6', persistent: true });
  Object.assign(note.keyframes[0], { x: .73, y: .31, rotation: -5 });
  note.keyframes.push({ ...note.keyframes[0], y: .53, duration: .35 });
  noteLine.actions.push(note);
  bindObjectEventCounters(project, opening.id,
    { line: friend, action: portrait, variableId: 'ai_wang_shows', name: '王生出场次数' },
    { line: noteLine, action: note, variableId: 'ai_note_shows', name: '显示席间字条次数' });
  const id = insertCreatorInteraction(project, opening.id);
  const inspect = project.nodes.find(item => item.id === id);
  assert.ok(inspect?.kind === 'interaction');
  inspect.prompt = '酒席未散，你想先问问王生，还是看看桌上的字条？';
  const [talk, read] = inspect.hotspots;
  Object.assign(talk, { name: '问问王生', x: .46, y: .22, width: .08, height: .1 });
  Object.assign(read, { name: '查看字条', x: .46, y: .56, width: .08, height: .1 });
  const gone = { ...read, id: 'gone', name: '杨军爷' };
  inspect.hotspots.push(gone);
  bindStageHotspot(project, inspect, talk, { kind: 'actor', characterId: friend.speakerId, instanceId: '2' });
  bindStageHotspot(project, inspect, read, { kind: 'visual', instanceId: note.instanceId });
  bindStageHotspot(project, inspect, gone, { kind: 'actor', characterId: 'ai_story_yang' });
  const reply = project.nodes.find(item => item.id === talk.target), message = project.nodes.find(item => item.id === read.target);
  assert.ok(reply?.kind === 'passage' && reply.next === 'ai_choice_wine' && message?.kind === 'passage');
  reply.lines[0].id = 'ai_friend_reply';
  reply.lines[0].text = '王生压低声音，又劝了一回。';
  message.lines[0].id = 'ai_note_reply';
  message.lines[0].text = '字条上只写了四个字。';
  const { graph, mark } = createClickAssignmentGraph(project, '听取王生的劝告', 'ai_caution');
  insertInteractionBlueprint(project, { nodeId: id, hotspotId: talk.id, expectedTarget: talk.target, graphId: graph.id, inputs: { click_value: 8 } });
  return { project, options: { entryId: opening.id, interactionId: id, blueprintBreakpoints: [{ graphId: graph.id, nodeId: mark.id }] } };
}
