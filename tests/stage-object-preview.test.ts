import assert from 'node:assert/strict';
import test from 'node:test';
import { componentEngineFixture, componentEngineIds, componentEngineStage } from '../scripts/lib/component-engine-fixture';
import { actorKey } from '../src/core/actor-instance';
import { behaviorScriptPins, compileBehaviorScript } from '../src/core/behavior-script';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import type { BlueprintGraph, VariableValue } from '../src/core/model';
import type { UiScriptBehavior } from '../src/core/behavior-script-schema';
import { stageObjectId } from '../src/core/stage-object-schema';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { uiStageStorySample } from '../src/core/ui-stage-preview';
import { createVisualObject } from '../src/core/visual-object';

type Preview = ReturnType<typeof previewUiLogic>;
type PreviewOptions = NonNullable<Parameters<typeof previewUiLogic>[5]>;
const shownText = (result: Preview, id: string) => result.layers.flatMap(layer => layer.components).find(row => row.component.id === id)?.component.text;
const stageInstances = (result: Preview) => Object.values(result.componentRuntime.instances).filter(instance => instance.identity.hostId.startsWith('stage:'));
const stateFor = (result: Preview, hostId: string, mountId: string) => {
  const instance = stageInstances(result).find(instance => instance.identity.hostId === hostId && instance.identity.mountId === mountId);
  assert.ok(instance, `舞台实例 ${hostId}/${mountId} 应已挂载`);
  return instance;
};
const closeTo = (actual: number | undefined, expected: number) => assert.ok(typeof actual === 'number' && Math.abs(actual - expected) < 1e-8, `${actual} ≈ ${expected}`);
const script = (id: string, source: string): BlueprintGraph => ({ ...createBlueprintGraph('function', id), id, nodes: [], script: { version: 2, language: 'vns-ts', source }, ...behaviorScriptPins(compileBehaviorScript(source, { version: 2 })) });

function fixture() {
  const base = componentEngineFixture();
  const page = base.project.ui.customPages.find(page => page.id === componentEngineIds.stagePage)!;
  const getStoryStage: NonNullable<PreviewOptions['getStoryStage']> = project => uiStageStorySample(project, { nodeId: componentEngineIds.mainPassage, lineId: componentEngineIds.secondLine });
  const options: PreviewOptions = { minigameId: base.minigame.id, getStoryStage, timed: true, trace: true };
  const preview = (events: UiPreviewEvent[] = [], values: Record<string, VariableValue> = {}, overrides: PreviewOptions = {}) => previewUiLogic(base.project, page.components, page.id, values, events, { ...options, ...overrides });
  return { ...base, page, options, preview, getStoryStage };
}

function counters() {
  const base = fixture();
  const counter = script('stage_counter', [
    'function shown(seed: number, count: number, seconds: number, increment: number): void { setState("remaining", seed); }',
    'function clicked(): void { setState("clicks", getStateNumber("clicks") + 1); }',
    'function tick(seed: number, count: number, seconds: number): void { let previous = getStateNumber("remaining"); let next = max(0, seed - count); setState("remaining", next); setState("seconds", seconds); if (previous > 0 && next === 0) { emitMessage("stage.counter.done", 1); } }',
    'function received(increment: number): void { setState("received", getStateNumber("received") + increment); }',
  ].join('\n'));
  counter.componentDefinition = {
    version: 2,
    fields: { seed: { type: 'number', defaultValue: 2 }, count: { type: 'number', defaultValue: 0 }, seconds: { type: 'number', defaultValue: 0 }, increment: { type: 'number', defaultValue: 0 } },
    events: [{ id: 'shown', event: 'show', scriptFunction: 'shown' }, { id: 'clicked', event: 'click', scriptFunction: 'clicked' }, { id: 'tick', event: 'timer', intervalSeconds: 1, scriptFunction: 'tick' }, { id: 'received', event: 'message', message: 'stage.counter.done', scriptFunction: 'received' }],
    state: ['remaining', 'clicks', 'seconds', 'received'].map(id => ({ id, name: id, type: 'number', initial: 0 })),
    messages: [{ name: 'stage.counter.done', payloadType: 'number' }], capabilities: { emits: ['stage.counter.done'], receives: ['stage.counter.done'] },
  };
  const mount = (id: string, seed: number): UiScriptBehavior => ({ id, graphId: counter.id, definition: true, version: 2, event: 'show', inputs: { seed: { source: 'constant', value: seed }, count: { source: 'count' }, seconds: { source: 'elapsed' }, increment: { source: 'message' } } });
  const firstMount = mount('stage_counter_first', 2), secondMount = mount('stage_counter_second', 4);
  base.minigame.stageObjects[0].components.push(firstMount);
  const visual = { ...createVisualObject('solid'), instanceId: 'stage_counter_visual', duration: 0, persistent: true };
  const passage = base.project.nodes.find(node => node.id === componentEngineIds.mainPassage);
  assert.ok(passage?.kind === 'passage');
  passage.lines[1].actions.push(visual);
  const visualTarget = { kind: 'visual' as const, instanceId: visual.instanceId };
  base.project.minigames.find(game => game.id === base.minigame.id)!.stageObjects!.push({ target: visualTarget, hotspot: { x: -.1, y: -.1, width: .2, height: .2 }, components: [secondMount] });
  const observer = script('stage_counter_observer', 'function receive(increment: number): void { setState("received", getStateNumber("received") + increment); }');
  observer.componentDefinition = { version: 2, fields: { increment: { type: 'number', defaultValue: 0 } }, state: [{ id: 'received', name: '完成数', type: 'number', initial: 0 }], events: [{ id: 'receive', event: 'message', message: 'stage.counter.done' }], messages: [{ name: 'stage.counter.done', payloadType: 'number' }], capabilities: { receives: ['stage.counter.done'] } };
  base.page.components.push({ id: 'stage_counter_observer_host', kind: 'panel', page: 'custom', objectRoot: true, text: '', x: 0, y: 0, width: 0, height: 0, scriptBehaviors: [{ id: 'observer_mount', graphId: observer.id, definition: true, version: 2, event: 'message', inputs: { increment: { source: 'message' } } }] });
  base.project.blueprints.push(counter, observer);
  synchronizeBlueprintSignatures(base.project);
  return { ...base, counter, firstMount, secondMount, visualId: stageObjectId(visualTarget) };
}

test('stage preview uses the selected story line for reads, animated transforms and hotspot projection without editing the project', () => {
  const setup = fixture(), before = structuredClone(setup.project), original = componentEngineStage.original, moved = componentEngineStage.moved;
  const initial = setup.preview([{ kind: 'click', componentId: setup.stageRead.id }]);
  assert.equal(initial.incomplete, false);
  assert.equal(initial.stageObjectPreview?.id, setup.minigame.id);
  assert.equal(shownText(initial, setup.stagePosition.id), `舞台横向位置: ${original.x}`);
  assert.deepEqual(initial.stageObjectPreview?.hotspots.map(hotspot => hotspot.id), [setup.stageObjectId]);
  const middle = setup.preview([{ kind: 'click', componentId: setup.stageMove.id }, { kind: 'advance', seconds: moved.duration / 2 }, { kind: 'click', componentId: setup.stageRead.id }]);
  const actor = middle.stage.sample.state.actors.get(actorKey(setup.stageActor));
  assert.equal(middle.incomplete, false);
  closeTo(actor?.x, (original.x + moved.x) / 2);
  closeTo(actor?.opacity, moved.opacity);
  assert.equal(shownText(middle, setup.stagePosition.id), `舞台横向位置: ${(original.x + moved.x) / 2}`);
  assert.ok(middle.stageObjectPreview!.hotspots[0].x > initial.stageObjectPreview!.hotspots[0].x);
  const finished = setup.preview([{ kind: 'click', componentId: setup.stageMove.id }, { kind: 'advance', seconds: moved.duration + .1 }]);
  closeTo(finished.stage.sample.state.actors.get(actorKey(setup.stageActor))?.x, moved.x);
  assert.deepEqual(setup.project, before);
});

test('a stage hotspot publishes to page logic and unlocks the minigame completion action', () => {
  const setup = fixture();
  const initial = setup.preview();
  assert.equal(initial.components.find(row => row.component.id === setup.stageSuccess.id)?.state, 'disabled');
  const clicked = setup.preview([{ kind: 'stageClick', objectId: setup.stageObjectId }, { kind: 'advance', seconds: .3 }]);
  assert.equal(clicked.incomplete, false);
  assert.equal(shownText(clicked, setup.stageStatus.id), '收到热区消息');
  assert.equal(clicked.stageObjectPreview?.values.stage_hotspot_clicked, true);
  assert.equal(clicked.components.find(row => row.component.id === setup.stageSuccess.id)?.state, 'idle');
  assert.deepEqual(clicked.componentRuntime.messages, []);
});

test('one mount shares show and click state while actor and visual instances remain independent', () => {
  const setup = counters(), started = setup.preview();
  assert.equal(started.incomplete, false);
  assert.equal(stateFor(started, setup.stageObjectId, setup.firstMount.id).state.remaining, 2);
  assert.equal(stateFor(started, setup.visualId, setup.secondMount.id).state.remaining, 4);
  assert.equal(started.stageObjectPreview?.hotspots.length, 2);
  const clicked = setup.preview([{ kind: 'stageClick', objectId: setup.visualId }, { kind: 'stageClick', objectId: setup.visualId }, { kind: 'stageClick', objectId: setup.stageObjectId }]);
  assert.equal(clicked.incomplete, false);
  assert.equal(stateFor(clicked, setup.stageObjectId, setup.firstMount.id).state.clicks, 1);
  assert.equal(stateFor(clicked, setup.visualId, setup.secondMount.id).state.clicks, 2);
  assert.equal(stateFor(clicked, setup.visualId, setup.secondMount.id).state.remaining, 4);
  assert.equal(stateFor(started, setup.visualId, setup.secondMount.id).state.clicks, 0);
});

test('stage timers deliver count and elapsed and messages reach both stage instances and same-page UI components', () => {
  const setup = counters(), middle = setup.preview([{ kind: 'advance', seconds: 2.1 }]);
  assert.equal(middle.incomplete, false);
  const first = stateFor(middle, setup.stageObjectId, setup.firstMount.id), second = stateFor(middle, setup.visualId, setup.secondMount.id);
  assert.equal(first.state.remaining, 0);
  assert.equal(second.state.remaining, 2);
  assert.equal(first.timers.tick.count, 2);
  assert.equal(second.timers.tick.count, 2);
  closeTo(first.state.seconds as number, 2);
  assert.equal(first.state.received, 1);
  assert.equal(second.state.received, 1);
  assert.equal(Object.values(middle.componentRuntime.instances).find(instance => instance.identity.hostId === 'stage_counter_observer_host')?.state.received, 1);
  const complete = setup.preview([{ kind: 'advance', seconds: 4.1 }]);
  assert.equal(complete.incomplete, false);
  assert.equal(stateFor(complete, setup.visualId, setup.secondMount.id).state.remaining, 0);
  assert.equal(stateFor(complete, setup.stageObjectId, setup.firstMount.id).state.received, 2);
  assert.equal(complete.componentRuntime.messageSerial, 2);
  assert.deepEqual(complete.componentRuntime.messages, []);
});

test('a blocking overlay suppresses stage hotspots and clicks until it closes', () => {
  const setup = counters(), overlayId = 'stage_blocking_overlay', open = createBlueprintGraph('function', '打开舞台遮挡页');
  const show = blueprintNodeDefaults('showUiPage'); show.properties.pageId = overlayId;
  open.nodes.push(show);
  assert.equal(connectBlueprintPins(open, open.nodes[0].id, 'exec', show.id, 'exec_in'), undefined);
  setup.project.blueprints.push(open);
  setup.project.ui.customPages.push({ id: overlayId, name: '模态遮挡页', modal: true, opening: { presentation: 'overlay', wait: true, input: 'block', closeOnEscape: true }, components: [] });
  setup.page.components.push({ id: 'stage_open_overlay', kind: 'button', page: 'custom', text: '打开', x: .1, y: .1, width: .1, height: .1, action: 'blueprint', blueprintId: open.id });
  const blockedEvents: UiPreviewEvent[] = [{ kind: 'click', componentId: 'stage_open_overlay' }, { kind: 'stageClick', objectId: setup.visualId }];
  const blocked = setup.preview(blockedEvents);
  assert.equal(blocked.incomplete, false);
  assert.equal(blocked.pageId, overlayId);
  assert.deepEqual(blocked.stageObjectPreview?.hotspots, []);
  assert.equal(stateFor(blocked, setup.visualId, setup.secondMount.id).state.clicks, 0);
  const resumed = setup.preview([...blockedEvents, { kind: 'key', key: 'K_ESCAPE' }, { kind: 'stageClick', objectId: setup.visualId }]);
  assert.equal(resumed.incomplete, false);
  assert.equal(resumed.pageId, setup.page.id);
  assert.equal(stateFor(resumed, setup.visualId, setup.secondMount.id).state.clicks, 1);
  assert.equal(resumed.stageObjectPreview?.hotspots.length, 2);
});

test('all minigame outcomes restore the story pose and discard mounted state, timers and later clicks', () => {
  for (const [action, outcome] of [['minigameSuccess', 'success'], ['minigameFailure', 'failure'], ['minigameCancel', 'cancelled']] as const) {
    const setup = counters(), reference = setup.getStoryStage(setup.project);
    setup.page.components.push({ id: 'finish_stage', kind: 'button', page: 'custom', text: '结束', x: .1, y: .1, width: .1, height: .1, action });
    const result = setup.preview([{ kind: 'click', componentId: setup.stageMove.id }, { kind: 'advance', seconds: .5 }, { kind: 'click', componentId: 'finish_stage' }, { kind: 'advance', seconds: 10 }, { kind: 'stageClick', objectId: setup.visualId }]);
    assert.equal(result.incomplete, false, action);
    assert.equal(result.stageObjectPreview?.finished, outcome, action);
    assert.deepEqual(result.stageObjectPreview?.hotspots, [], action);
    assert.deepEqual(stageInstances(result), [], action);
    assert.equal(result.componentRuntime.messageSerial, 0, action);
    assert.deepEqual(result.componentRuntime.messages, [], action);
    assert.deepEqual(result.stage.sample.state.actors.get(actorKey(setup.stageActor)), reference.actors.get(actorKey(setup.stageActor)), action);
  }
});

test('ordinary UI previews do not implicitly mount stage components or accept stage clicks', () => {
  const setup = fixture(), events: UiPreviewEvent[] = [{ kind: 'advance', seconds: 2 }];
  const ordinary = setup.preview(events, {}, { minigameId: undefined });
  const ignored = setup.preview([...events, { kind: 'stageClick', objectId: setup.stageObjectId }], {}, { minigameId: undefined });
  assert.equal(ordinary.incomplete, false);
  assert.equal(ignored.incomplete, false);
  assert.equal(ignored.stageObjectPreview, undefined);
  assert.deepEqual(stageInstances(ignored), []);
  assert.equal(ignored.host, ordinary.host);
  assert.equal(ignored.pageId, ordinary.pageId);
  assert.deepEqual(ignored.components, ordinary.components);
  assert.deepEqual(ignored.variables, ordinary.variables);
  assert.deepEqual(ignored.stage, ordinary.stage);
  assert.equal(shownText(ignored, setup.stageStatus.id), '没有收到热区消息');
});

test('stage fields receive page inputs and supplied parameter values on their original page', () => {
  const setup = counters();
  setup.project.variables.push({ id: 'stage_seconds', name: '舞台秒数', type: 'number', initial: 3, persistent: false });
  setup.project.ui.pageInterfaces = { ...setup.project.ui.pageInterfaces, [setup.page.id]: { version: 1, inputs: [{ id: 'seed', name: '初始值', direction: 'input', required: false, dataType: 'number', defaultValue: 6 }], outputs: [] } };
  setup.firstMount.inputs.seed = { source: 'pageInput', pageId: setup.page.id, parameterId: 'seed' };
  setup.secondMount.inputs.seed = { source: 'parameter', parameterId: 'stage_seconds' };
  const supplied = setup.preview([], { stage_seconds: 9 }, { pageInputs: { seed: 7 } });
  assert.equal(supplied.incomplete, false);
  assert.equal(stateFor(supplied, setup.stageObjectId, setup.firstMount.id).state.remaining, 7);
  assert.equal(stateFor(supplied, setup.visualId, setup.secondMount.id).state.remaining, 9);
  assert.equal(stateFor(supplied, setup.stageObjectId, setup.firstMount.id).identity.pageId, setup.page.id);
  const defaults = setup.preview();
  assert.equal(defaults.incomplete, false);
  assert.equal(stateFor(defaults, setup.stageObjectId, setup.firstMount.id).state.remaining, 6);
  assert.equal(stateFor(defaults, setup.visualId, setup.secondMount.id).state.remaining, 3);
});
