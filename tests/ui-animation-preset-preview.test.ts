import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintTaskFixture } from '../scripts/lib/blueprint-task-fixture';
import { createUiConfirmPreviewFixture } from '../scripts/lib/ui-confirm-preview-fixture';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { blueprintTaskProblems } from '../src/core/blueprint-tasks';
import { createProject, type UiComponent } from '../src/core/model';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { ensureUiPageEvent } from '../src/core/ui-logic';
import { uiGeometryContains, uiTransformPoint } from '../src/core/ui-layout';
import { uiPageOpeningPresets } from '../src/core/ui-page-opening';
import { setStageViewportObject, stageViewportProblems } from '../src/core/stage-viewport';

const click = (componentId: string): UiPreviewEvent => ({ kind: 'click', componentId });
const advance = (seconds: number): UiPreviewEvent => ({ kind: 'advance', seconds });
const answer = (requestId: number, value: boolean): UiPreviewEvent => ({ kind: 'confirm', requestId, value });
const part = (id: string, page: UiComponent['page'], extra: Partial<UiComponent> = {}): UiComponent => ({ id, page, kind: 'button', text: id, x: .4, y: .3, width: .15, height: .12, ...extra });
const near = (actual: number | undefined, expected: number) => assert.ok(actual !== undefined && Math.abs(actual - expected) < 1e-7, `${actual} ≠ ${expected}`);
const row = (view: ReturnType<typeof previewUiLogic>, id: string, layer = -1) => view.layers.at(layer)!.components.find(item => item.component.id === id)!;

function fixture() {
  const setup = createUiConfirmPreviewFixture(), { project, addGraph, add, chain } = setup;
  const root = part('preset_frame', 'main', { kind: 'panel', objectRoot: true, style: { opacity: .8 } });
  project.ui.components.push(root);
  const button = (id: string, presetId: string, options = {}) => {
    const graph = addGraph(id), play = add(graph, 'playUiAnimationPreset', { componentId: root.id, presetId, ...options });
    chain(graph, graph.nodes[0], play);
    project.ui.components.push(part(id, 'main', { action: 'blueprint', blueprintId: graph.id }));
    return { graph, play };
  };
  const sample = (events: UiPreviewEvent[], timed = true) => previewUiLogic(project, project.ui.components, 'ui:main', {}, events, { timed, trace: true });
  return { ...setup, root, button, sample };
}

test('preset tracks use live binding bases without writing them; both axes, easing, tail hold and child hits follow the same sample', () => {
  const { project, root, button, sample } = fixture();
  project.variables.push({ id: 'alpha', name: '底值', type: 'number', initial: .8, persistent: false });
  root.propertyControls = { opacity: { mode: 'follow', parameterId: 'alpha' } };
  root.layout = { version: 1, scaleX: -2, scaleY: .6, rotation: 15 };
  project.ui.components.push(part('child_hit', 'main', { parentId: root.id, x: .2, y: .1, width: .3, height: .5 }));
  project.ui.animationPresets = [{ id: 'pose', name: '多轨', duration: 2, tracks: [
    { property: 'x', keys: [{ time: 1, value: .1, easing: 'linear' }, { time: 2, value: -.1, easing: 'linear' }] },
    { property: 'y', keys: [{ time: 1, value: -.05, easing: 'linear' }] },
    { property: 'layoutRotation', keys: [{ time: 1, value: 30, easing: 'easein' }] },
    { property: 'scaleX', keys: [{ time: 0, value: .25, easing: 'linear' }, { time: 2, value: .75, easing: 'linear' }] },
    { property: 'scaleY', keys: [{ time: 0, value: .5, easing: 'linear' }, { time: 2, value: 1, easing: 'linear' }] },
    { property: 'opacity', keys: [{ time: 0, value: .25, easing: 'linear' }, { time: 1, value: .5, easing: 'linear' }] },
  ] }];
  button('multi', 'pose', { duration: 4, speed: 2, wait: false });
  const before = structuredClone(project), started = [click('multi'), advance(.5)], mid = sample(started), target = row(mid, root.id), geometry = row(mid, 'child_hit').geometry!;
  assert.equal(mid.incomplete, false); near(target.component.x, .45); near(target.component.y, .275);
  near(target.component.layout?.rotation, 15 + 30 * (1 - Math.cos(Math.PI / 4))); near(target.component.layout?.scaleX, -.75); near(target.component.layout?.scaleY, .375);
  near(target.component.style?.opacity, .3); assert.equal(mid.variables.alpha, .8);
  assert.ok(uiGeometryContains(geometry, uiTransformPoint(geometry.matrix, { x: geometry.width / 2, y: geometry.height / 2 })));
  assert.notDeepEqual(geometry.matrix, row(sample([]), 'child_hit').geometry?.matrix);
  const held = sample([...started, advance(2), { kind: 'parameter', id: 'alpha', value: .4 }]);
  near(row(held, root.id).component.style?.opacity, .2); near(row(held, root.id).component.x, .3); near(row(held, root.id).component.y, .25);
  assert.equal(held.variables.alpha, .4); assert.deepEqual(project, before);
});

test('replacement releases only the displaced waiter; fade-in restores the live unmodified value after a held fade-out', () => {
  const { root, button, sample, add, chain, increment } = fixture();
  const fade = button('out', 'builtin_fade_out', { duration: 1 }), enter = button('in', 'builtin_fade_in', { duration: 1 });
  increment(fade.graph, fade.play, 'base_clicks'); increment(enter.graph, enter.play, 'opens');
  const invalid = button('invalid', 'builtin_fade_in', { speed: 0 });
  chain(invalid.graph, invalid.play, add(invalid.graph, 'setVariable', { variableId: 'after', value: 99 }));
  const failed = sample([click('out'), advance(.25), click('invalid'), advance(.75)]);
  assert.equal(failed.incomplete, true); assert.equal(failed.variables.after, 0); assert.equal(failed.variables.base_clicks, 1); near(row(failed, root.id).component.style?.opacity, 0);
  const replaced = [click('out'), advance(.25), click('in')];
  const pending = sample(replaced); assert.equal(pending.variables.base_clicks, 1); assert.equal(pending.variables.opens, 0);
  const end = sample([...replaced, advance(1.5)]); near(row(end, root.id).component.style?.opacity, .8); assert.equal(end.variables.base_clicks, 1); assert.equal(end.variables.opens, 1);
  const roundTrip = [click('out'), advance(1), click('in'), advance(1)];
  near(row(sample(roundTrip), root.id).component.style?.opacity, .8);
  assert.equal(sample([click('out')], false).variables.base_clicks, 1);
});

test('two instances of one confirmation independently hold their preset, wait for exit, reject duplicate answers and replay a saved input checkpoint', () => {
  const { project, sample, add, chain, nestedGraph } = fixture(), id = 'ui:messageBox';
  const target = part('message_frame', 'messageBox', { kind: 'panel', objectRoot: true, style: { opacity: .8 } });
  project.ui.components.push(target, part('ask_again', 'messageBox', { action: 'blueprint', blueprintId: nestedGraph.id }));
  project.ui.animationPresets = [{ id: 'enter', name: '线性入场', duration: 1, tracks: [{ property: 'opacity', keys: [{ time: 0, value: 0, easing: 'linear' }, { time: 1, value: 1, easing: 'linear' }] }] }];
  const enter = ensureUiPageEvent(project, id, '确认', 'show'), close = ensureUiPageEvent(project, id, '确认', 'closeRequested');
  chain(enter.graph, enter.node, add(enter.graph, 'playUiAnimationPreset', { componentId: target.id, presetId: 'enter', wait: false }));
  chain(close.graph, close.node, add(close.graph, 'playUiAnimationPreset', { componentId: target.id, presetId: 'builtin_fade_out', duration: .5, wait: true }));
  const events = [click('ask'), advance(.25), click('ask_again'), advance(.25)], both = sample(events);
  assert.deepEqual(both.layers.map(layer => layer.pageId), ['ui:main', id, id]); near(row(both, target.id, 1).component.style?.opacity, .4); near(row(both, target.id, 2).component.style?.opacity, .2);
  const inner = both.layers[2].instance, outer = both.layers[1].instance;
  const checkpoint = [...events, answer(inner, true), advance(.25)], pending = sample(checkpoint);
  assert.equal(pending.layers[2].closeRequested, true); assert.equal(pending.layers[2].interactive, false); assert.equal(pending.variables.nested, '尚未返回');
  near(row(pending, target.id, 1).component.style?.opacity, .6); near(row(pending, target.id, 2).component.style?.opacity, .8 * Math.cos(Math.PI / 4));
  const loaded: UiPreviewEvent[] = JSON.parse(JSON.stringify(checkpoint)); assert.deepEqual(sample(loaded).layers, pending.layers);
  const after = [...loaded, answer(inner, false), advance(.25)], accepted = sample(after);
  assert.deepEqual(accepted.pageResults.map(result => [result.instance, result.reason]), [[inner, 'completed']]);
  near(row(accepted, target.id).component.style?.opacity, .8); assert.equal(accepted.variables.nested, '内层确认完成');
  const finished = sample([...after, answer(outer, false), advance(.5)]);
  assert.equal(finished.pageId, 'ui:main'); assert.equal(finished.variables.after, 1); assert.equal(finished.variables.result, '已取消'); assert.equal(finished.incomplete, false);
  assert.deepEqual(sample(checkpoint).pageResults, []);
});

test('preventing a close drops its exit layer but not a later independent replacement on the same target', () => {
  for (const replace of [false, true]) {
    const { project, sample, add, chain } = fixture(), id = 'ui:messageBox', target = part('stays', 'messageBox', { kind: 'panel', objectRoot: true, style: { opacity: .8 } });
    project.ui.components.push(target);
    const closing = ensureUiPageEvent(project, id, '确认', 'closeRequested'), play = add(closing.graph, 'playUiAnimationPreset', { componentId: target.id, presetId: 'builtin_fade_out', duration: 0 });
    chain(closing.graph, closing.node, play, add(closing.graph, 'delay', { seconds: .4 }), add(closing.graph, 'preventPageClose', { pageId: id }));
    if (replace) {
      project.ui.animationPresets = [{ id: 'mark', name: '标记', duration: 0, tracks: [{ property: 'opacity', keys: [{ time: 0, value: .5, easing: 'linear' }] }] }];
      const timer = add(closing.graph, 'eventTimer', { pageId: id, interval: .25, repeat: false, uiInstanceId: 'base' });
      chain(closing.graph, timer, add(closing.graph, 'playUiAnimationPreset', { presetId: 'mark', componentId: target.id }));
    }
    const opened = [click('ask')], instance = sample(opened).layers.at(-1)!.instance, closingEvents = [...opened, answer(instance, true)];
    near(row(sample(closingEvents), target.id).component.style?.opacity, 0);
    const returned = sample([...closingEvents, advance(.5)]);
    assert.equal(returned.pageId, id); assert.equal(returned.layers.at(-1)?.interactive, true); assert.equal(returned.variables.after, 0); assert.equal(returned.pageResults.length, 0); assert.equal(returned.incomplete, false);
    near(row(returned, target.id).component.style?.opacity, replace ? .4 : .8);
  }
});

test('component preset requires declared target write access; disabling its owner cancels both modifier and pending continuation', () => {
  for (const access of ['read', 'write'] as const) {
    const project = createProject('组件显示权限'), graph = createBlueprintGraph('function', '显示组件');
    const play = blueprintNodeDefaults('playUiAnimationPreset'), input = blueprintNodeDefaults('getInput'), done = blueprintNodeDefaults('setComponentState');
    Object.assign(play.properties, { presetId: 'builtin_fade_out', duration: 1, wait: true }); input.properties.inputId = 'target'; Object.assign(done.properties, { stateId: 'finished', value: true });
    graph.nodes.push(input, play, done); graph.exposedInputs = [blueprintPin('target', '目标', 'input', 'component')];
    graph.componentDefinition = { version: 2, fields: { target: { type: 'component', targetKind: 'text' } }, state: [{ id: 'finished', name: '已完成', type: 'boolean', initial: false }], events: [{ id: 'enter', event: 'show', entryNodeId: graph.nodes[0].id }], capabilities: { objects: [{ fieldId: 'target', access }] } };
    const owner = part('owner', 'custom', { kind: 'panel', objectRoot: true, propertyControls: { active: { mode: 'follow', parameterId: 'on' } }, scriptBehaviors: [{ id: 'mount', version: 2, definition: true, event: 'show', graphId: graph.id, inputs: { target: { source: 'component', componentId: 'target' } } }] });
    const peers = [owner, part('target', 'custom', { kind: 'text' })], pageId = 'demo'; project.ui.customPages = [{ id: pageId, name: '组件页', modal: true, components: peers }];
    project.variables.push({ id: 'on', name: '启用', type: 'boolean', initial: true, persistent: false }); project.blueprints = [graph]; synchronizeBlueprintSignatures(project);
    assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', play.id, 'exec_in'), undefined); assert.equal(connectBlueprintPins(graph, input.id, 'value', play.id, 'componentId'), undefined); assert.equal(connectBlueprintPins(graph, play.id, 'exec_out', done.id, 'exec_in'), undefined);
    const sample = (events: UiPreviewEvent[]) => previewUiLogic(project, peers, pageId, {}, events, { timed: true, trace: true });
    const mid = sample([advance(.5)]); assert.equal(mid.incomplete, access !== 'write'); near(row(mid, 'target').component.style?.opacity, access === 'write' ? Math.cos(Math.PI / 4) : 1);
    if (access === 'write') {
      const stopped = sample([advance(.5), { kind: 'parameter', id: 'on', value: false }, { kind: 'parameter', id: 'on', value: true }, advance(1)]);
      near(row(stopped, 'target').component.style?.opacity, 1); assert.equal(Object.values(stopped.componentRuntime.instances)[0].state.finished, false);
    }
  }
});

test('a background preset waits on its own handle and cancelling it restores the base without resuming the cancelled task', () => {
  const { project, page, animated } = createBlueprintTaskFixture(), original = animated.nodes.find(node => node.type === 'animateUiProperty')!;
  const target = original.properties.componentId as string, preset = blueprintNodeDefaults('playUiAnimationPreset');
  Object.assign(preset.properties, { componentId: target, presetId: 'builtin_fade_out', duration: 1.2 }); preset.id = original.id; animated.nodes.splice(animated.nodes.indexOf(original), 1, preset);
  assert.deepEqual(blueprintTaskProblems(project, animated.id), []);
  const sample = (events: UiPreviewEvent[]) => previewUiLogic(project, page.components, page.id, {}, events, { timed: true });
  const started = [click('task_animation'), advance(.6)], pending = sample(started), base = row(sample([]), target).component.style!.opacity!;
  assert.equal(pending.tasks[0].status, 'waiting'); assert.ok(row(pending, target).component.style!.opacity! < base);
  const cancelled = sample([...started, click('task_cancel'), advance(1.5)]);
  near(row(cancelled, target).component.style?.opacity, base); assert.equal(cancelled.variables.finished, 0); assert.equal(cancelled.tasks[0].status, 'cancelled'); assert.equal(cancelled.incomplete, false);
});

test('per-page cancellation distinguishes ordinary overlays from confirm hosts, honors explicit mask actions and never intercepts a HUD', () => {
  const { project, sample } = fixture(), page = project.ui.customPages[0];
  project.ui.confirmation = { cancelOnEscape: false, cancelOnBackdrop: true };
  page.opening = { ...uiPageOpeningPresets.dialog.value };
  const opening = [click('original_page')], opened = sample(opening), layer = opened.layers.at(-1)!;
  assert.equal(layer.opening.closeOnEscape, true); assert.equal(layer.backdropCancel, false);
  page.cancellation = { escape: false, backdrop: true };
  const back: UiPreviewEvent = { kind: 'confirmBackdrop', requestId: layer.instance };
  assert.equal(sample([...opening, { kind: 'key', key: 'K_ESCAPE' }]).pageId, page.id); assert.equal(sample([...opening, back]).pageResults.at(-1)?.reason, 'cancelled');
  page.components.push(part('mask', 'custom', { x: 0, y: 0, width: 1, height: 1, action: 'return' }));
  assert.equal(sample([...opening, back]).pageId, page.id); page.components.pop();
  page.opening.input = 'controls'; assert.equal(sample([...opening, back]).pageId, page.id); assert.equal(sample(opening).layers.at(-1)?.backdropCancel, false);
  project.ui.pages!.messageBox!.cancellation = { escape: true, backdrop: false };
  const question = sample([click('ask')]).layers.at(-1)!;
  assert.equal(question.opening.closeOnEscape, true); assert.equal(question.backdropCancel, false);
  assert.equal(sample([click('ask'), { kind: 'confirmBackdrop', requestId: question.instance }]).pageId, 'ui:messageBox');
  assert.equal(sample([click('ask'), { kind: 'key', key: 'K_ESCAPE' }]).pageResults.at(-1)?.reason, 'cancelled');
});

test('a transform input and an absolute track remain live underneath a held preset; reading the property observes the base', () => {
  const { project, addGraph, add, chain, link } = fixture(), page = project.ui.customPages[0];
  const pose = { x: .18, scaleX: -.8, scaleY: .6, opacity: .7 }, target = part('pose_window', 'custom', { kind: 'panel', objectRoot: true, transformInput: { pageId: page.id, parameterId: 'pose' } });
  (project.ui.pageInterfaces ??= {})[page.id] = { version: 1, inputs: [{ id: 'pose', name: '位置与大小', direction: 'input', dataType: 'uiTransform', required: false, defaultValue: {} }], outputs: [] };
  project.ui.animationPresets = [{ id: 'overlay', name: '相对显示', duration: 1, tracks: [
    { property: 'x', keys: [{ time: 0, value: .1, easing: 'linear' }] },
    { property: 'scaleX', keys: [{ time: 0, value: .5, easing: 'linear' }] },
    { property: 'opacity', keys: [{ time: 0, value: .5, easing: 'linear' }] },
  ] }];
  const graph = addGraph('显示后继续'), play = add(graph, 'playUiAnimationPreset', { componentId: target.id, presetId: 'overlay', wait: false }),
    animate = add(graph, 'animateUiProperty', { componentId: target.id, property: 'opacity', value: .3, duration: 1, easing: 'linear', wait: false }),
    read = add(graph, 'getUiProperty', { componentId: target.id, property: 'opacity' }), observed = add(graph, 'setVariable', { variableId: 'base_clicks' });
  page.components.push(target, part('start_both', 'custom', { action: 'blueprint', blueprintId: graph.id }));
  synchronizeBlueprintSignatures(project); chain(graph, graph.nodes[0], play, animate, observed); link(graph, read, 'value', observed, 'value');
  const sample = (seconds: number) => previewUiLogic(project, page.components, page.id, {}, [click('start_both'), advance(seconds)], { timed: true, pageInputs: { pose } });
  const mid = sample(.5), frame = row(mid, target.id).component;
  assert.equal(mid.incomplete, false); near(mid.variables.base_clicks as number, .7); assert.deepEqual(mid.layers[0].inputs.pose, pose);
  near(frame.x, .28); near(frame.layout?.scaleX, -.4); near(frame.layout?.scaleY, .6); near(frame.style?.opacity, .25);
  near(row(sample(2), target.id).component.style?.opacity, .15);
});

test('temporarily hiding or deactivating a target parent releases its waiter within the same action chain and never revives the old modifier', () => {
  for (const property of ['visible', 'active'] as const) {
    const { project, root, button, addGraph, add, chain, increment, sample } = fixture();
    const parent = part('hide_parent', 'main', { kind: 'panel', objectRoot: true, x: 0, y: 0, width: 1, height: 1 }); root.parentId = parent.id;
    const fade = button('fade', 'builtin_fade_out', { duration: 2 }); increment(fade.graph, fade.play, 'base_clicks');
    const toggle = addGraph('隐藏再显示');
    chain(toggle, toggle.nodes[0], add(toggle, 'setUiProperty', { componentId: parent.id, property, value: false }), add(toggle, 'setUiProperty', { componentId: parent.id, property, value: true }));
    project.ui.components.push(parent, part('toggle', 'main', { action: 'blueprint', blueprintId: toggle.id }));
    const result = sample([click('fade'), advance(.5), click('toggle')]);
    assert.equal(result.incomplete, false); assert.equal(result.variables.base_clicks, 1); assert.equal(row(result, root.id).visible, true); near(row(result, root.id).component.style?.opacity, .8);
  }
});

test('ordinary modal overlay locks input before the first exit frame, completes only once and cannot affect a reopened instance', () => {
  const { project, sample, add, chain } = fixture(), page = project.ui.customPages[0]; page.opening = { ...uiPageOpeningPresets.dialog.value };
  const target = part('dialog_panel', 'custom', { objectRoot: true, kind: 'panel' }); page.components.push(target);
  const closing = ensureUiPageEvent(project, page.id, page.name, 'closeRequested');
  chain(closing.graph, closing.node, add(closing.graph, 'delay', { seconds: .1 }), add(closing.graph, 'playUiAnimationPreset', { componentId: target.id, presetId: 'builtin_fade_out', duration: .5 }));
  const opened = [click('original_page')], instance = sample(opened).layers.at(-1)!.instance;
  const requested = [...opened, click('close_button'), click('nested_button'), { kind: 'key' as const, key: 'K_ESCAPE' }], waiting = sample(requested);
  assert.equal(waiting.layers.at(-1)?.interactive, false); assert.equal(waiting.pageId, page.id); assert.equal(waiting.pageResults.length, 0);
  const settled = [...requested, advance(.6)], finished = sample(settled);
  assert.equal(finished.variables.result, '已确认'); assert.equal(finished.variables.after, 1); assert.equal(finished.pageResults.length, 1); assert.equal(finished.incomplete, false);
  const fresh = sample([...settled, click('original_page')]).layers.at(-1)!; assert.notEqual(fresh.instance, instance); assert.equal(fresh.interactive, true); near(fresh.components.find(item => item.component.id === target.id)!.component.style?.opacity, 1);
});

test('a nonresumable preset close plan refuses before any variables, animations or nested confirmations are published', () => {
  const { project, sample, add, chain } = fixture(), page = project.ui.customPages[0]; page.opening = { ...uiPageOpeningPresets.dialog.value };
  const closing = ensureUiPageEvent(project, page.id, page.name, 'closeRequested');
  chain(closing.graph, closing.node, add(closing.graph, 'setVariable', { variableId: 'after', value: 17 }), add(closing.graph, 'playUiAnimationPreset', { componentId: 'close_button', presetId: 'builtin_fade_out' }), add(closing.graph, 'confirmMessage', { message: '再次确认' }));
  const rejected = sample([click('original_page'), click('close_button'), advance(1)]);
  assert.equal(rejected.incomplete, true); assert.equal(rejected.variables.after, 0); assert.equal(rejected.pageId, page.id); assert.equal(rejected.layers.at(-1)?.interactive, true); assert.deepEqual(rejected.pageResults, []);
  near(row(rejected, 'close_button').component.style?.opacity, 1);
});

test('a nonfinite combined transform or pixel layout rejects the entire preset before replacing the old waiter', () => {
  for (const property of ['scaleX', 'x'] as const) {
    const { project, root, button, increment, sample } = fixture(); root.layout = { version: 1, scaleX: 2 };
    const old = button('old_preset', 'builtin_fade_out', { duration: 1 }); increment(old.graph, old.play, 'base_clicks');
    project.ui.animationPresets = [{ id: 'unsafe_geometry', name: '超范围', duration: 1, tracks: [{ property, keys: [{ time: 0, value: 1, easing: 'linear' }, { time: .5, value: 1e308, easing: 'linear' }, { time: 1, value: 1, easing: 'linear' }] }] }];
    const bad = button('bad_preset', 'unsafe_geometry'); increment(bad.graph, bad.play, 'after');
    const events = [click('old_preset'), advance(.25), click('bad_preset')], failed = sample(events);
    assert.equal(failed.incomplete, true); assert.equal(failed.variables.base_clicks, 0); near(row(failed, root.id).component.style?.opacity, .8 * Math.cos(Math.PI / 8));
    assert.ok(row(failed, root.id).geometry?.renderMatrix.every(Number.isFinite)); const end = sample([...events, advance(1)]); assert.equal(end.variables.after, 0); assert.equal(end.variables.base_clicks, 1); near(row(end, root.id).component.style?.opacity, 0);
  }
});

test('only geometry tracks on a legacy stage viewport or its dependencies receive the existing dynamic layout diagnostic', () => {
  const { project, add, addGraph } = fixture(), parent = part('viewport_parent', 'say', { kind: 'panel', objectRoot: true }), target = part('viewport', 'say', { kind: 'panel', objectRoot: true, parentId: parent.id });
  project.ui.components.push(parent, target, part('another', 'say')); setStageViewportObject(project, target.id);
  const graph = addGraph('舞台布局'), play = add(graph, 'playUiAnimationPreset', { componentId: parent.id, presetId: 'builtin_slide_down' });
  assert.ok(stageViewportProblems(project).some(problem => problem.code === 'ui.stageViewport.dynamic' && problem.severity === 'error'));
  play.properties.presetId = 'builtin_fade_in'; assert.deepEqual(stageViewportProblems(project), []);
  play.properties.presetId = 'builtin_scale_in'; play.properties.componentId = 'another'; assert.deepEqual(stageViewportProblems(project), []);
  setStageViewportObject(project); project.ui.components.push(part('display', 'say', { kind: 'panel', objectId: target.id, stageDisplay: { version: 1, fit: 'contain' } }));
  play.properties.componentId = parent.id; assert.deepEqual(stageViewportProblems(project), []);
});
