import assert from 'node:assert/strict';
import test from 'node:test';
import { actorKey } from '../src/core/actor-instance';
import { resolveActorMotion } from '../src/core/actor-motion';
import { actionHasActorMotion, characterHasActorMotion, nodeHasActorMotion } from '../src/core/actor-motion-format';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { finishPreviewLine, initialPreviewStage, linePlaybackPlan, sampleLinePlayback } from '../src/core/line-preview';
import { createProject, projectSchema, type ActorMotionDefinition, type StageAction } from '../src/core/model';
import { arrangePerformanceTimeline, performanceTimeline } from '../src/core/performance-timeline';
import { expandPreviewActions, previewActionContext } from '../src/core/preview-actions';
import { actionText, applyTextScript, projectToText, textCommandAction } from '../src/core/text-script';
import { compileProject } from '../src/runtime/compiler';

const enter: ActorMotionDefinition = { id: 'drop', name: '从天而降', phase: 'enter', duration: 1, amount: 1, curves: { y: [{ at: 0, value: -.8, easing: 'linear' }, { at: 1, value: 0, easing: 'linear' }] } };
const exit: ActorMotionDefinition = { id: 'rise', name: '向上离场', phase: 'exit', duration: .6, amount: 1, curves: { y: [{ at: 0, value: 0, easing: 'linear' }, { at: 1, value: -.4, easing: 'linear' }] } };
type Show = Extract<StageAction, { kind: 'show' }>;
const show = (patch: Partial<Show> = {}): Show => ({ kind: 'show', characterId: 'actor', expressionId: 'normal', x: .5, y: .7, scale: .8, layer: 10, lifetime: 'line', transition: 'dissolve', ...patch });
const fixture = () => {
  const project = createProject();
  project.assets = [{ id: 'portrait', name: '立绘', kind: 'image', path: 'portrait.png' }];
  project.characters = [{ id: 'actor', name: '角色甲', color: '#ffffff', expressions: [{ id: 'normal', name: '平静', assetId: 'portrait' }, { id: 'happy', name: '开心', assetId: 'portrait' }], actorMotions: [enter, exit], defaultActorMotions: { exit: { id: exit.id } }, actorTransitions: { expression: { mode: 'dissolve', duration: .25 } }, displayPresets: [{ id: 'destination', name: '落点', x: .72, y: .64, scale: .8, useDefaultFraming: false }] }];
  return project;
};
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} ≠ ${expected}`);

test('named entrance samples request parameters around the chosen station and retains continuity', () => {
  const project = fixture(), context = previewActionContext(project), empty = initialPreviewStage();
  const action = show({ presetId: 'destination', actorMotion: { id: 'drop', duration: .8, amount: .5 } });
  const actions = expandPreviewActions(project, [action], context);
  const plan = linePlaybackPlan(empty, actions);
  assert.equal(plan.dialogueAt, 800);
  assert.equal(plan.until, 800);
  const middle = sampleLinePlayback(empty, plan, 400).state.actors.get('actor')!;
  near(middle.x, .72); near(middle.y, .44); near(middle.scale, .8); near(middle.opacity, 1);
  const final = sampleLinePlayback(empty, plan, 800).state;
  near(final.actors.get('actor')!.y, .64);
  finishPreviewLine(final);
  const repeat = linePlaybackPlan(final, expandPreviewActions(project, [action], context));
  assert.equal(repeat.dialogueAt, 0);
  near(sampleLinePlayback(final, repeat, 0).state.actors.get('actor')!.y, .64);
  const expression = linePlaybackPlan(final, expandPreviewActions(project, [{ ...action, expressionId: 'happy' }], context));
  assert.equal(expression.dialogueAt, 250);
  const departure = linePlaybackPlan(final, []);
  assert.equal(departure.dialogueAt, 600);
  near(sampleLinePlayback(final, departure, 300).state.actorGhosts![0].y, .44);
  assert.equal(sampleLinePlayback(final, departure, 600).state.actorGhosts?.length, 0);
});

test('same pose keeps the remaining clock of a nonblocking named entrance', () => {
  const project = fixture(), empty = initialPreviewStage(), context = previewActionContext(project);
  const action = show({ actorMotion: { id: 'drop' }, wait: false });
  const entering = linePlaybackPlan(empty, expandPreviewActions(project, [action], context));
  const interim = sampleLinePlayback(empty, entering, 250).state;
  const resumed = linePlaybackPlan(interim, expandPreviewActions(project, [action], context));
  near(resumed.until, 750);
  near(sampleLinePlayback(interim, resumed, 250).state.actors.get('actor')!.y, .3);
});

test('a timeline reusing a settled named entrance does not hold dialogue for its fallback transition', () => {
  const project = fixture(), context = previewActionContext(project), empty = initialPreviewStage();
  const action = show({ presetId: 'destination', instanceId: '2', lifetime: 'persistent', actorMotion: { id: 'drop' }, duration: 1.4, wait: false });
  const graph = blueprintFromPerformance(project, [action]); project.blueprints.push(graph);
  const model = performanceTimeline(project, graph);
  arrangePerformanceTimeline(project, graph, model.clips, model.tracks);
  const first = linePlaybackPlan(empty, expandPreviewActions(project, [action], context));
  const settled = sampleLinePlayback(empty, first, first.until).state;
  const repeat = linePlaybackPlan(settled, expandPreviewActions(project, [{ kind: 'blueprint', blueprintId: graph.id }], context));
  assert.equal(repeat.steps.find(step => step.action.kind === 'show')?.actorUnchanged, true);
  assert.equal(repeat.dialogueAt, 0);
  assert.equal(repeat.until, 0);
});

test('default and explicit actor animations preserve slot identity, background persistence and a finishing local offset', () => {
  const project = fixture(), context = previewActionContext(project), empty = initialPreviewStage();
  project.characters[0].defaultActorMotions!.enter = { id: 'drop' };
  const a = show({ actorMotion: false, lifetime: 'persistent', transition: 'none' });
  const b = show({ actorMotion: { id: 'drop', duration: .4 }, lifetime: 'persistent', instanceId: '2', wait: false, afterOffsets: { x: [{ at: 0, value: 0, easing: 'linear' }, { at: .2, value: .1, easing: 'linear' }] } });
  const plan = linePlaybackPlan(empty, expandPreviewActions(project, [a, b], context));
  assert.equal(plan.dialogueAt, 0); near(plan.until, 600);
  const final = sampleLinePlayback(empty, plan, 600).state;
  near(final.actors.get(actorKey(b))!.x, .6);
  const hide: StageAction = { kind: 'hide', characterId: 'actor', instanceId: '2', actorMotion: { id: 'rise', duration: .8, amount: .5 }, transition: 'none', wait: false };
  const leaving = linePlaybackPlan(final, expandPreviewActions(project, [hide], context));
  assert.equal(leaving.dialogueAt, 0); assert.equal(leaving.until, 800);
  const middle = sampleLinePlayback(final, leaving, 400).state;
  assert.ok(middle.actors.has(actorKey(a)) && !middle.actors.has(actorKey(b)));
  near(middle.actorGhosts![0].x, .6); near(middle.actorGhosts![0].y, .6);
  assert.equal(sampleLinePlayback(final, leaving, 800).state.actorGhosts?.length, 0);
});

test('text, blueprint and compiler keep definitions live and invocation values distinct', () => {
  const project = fixture();
  const authored = show({ actorMotion: { id: 'drop', duration: 0, amount: .4 }, actorExitMotion: false });
  const hide: StageAction = { kind: 'hide', characterId: 'actor', instanceId: '2', transition: 'move', actorMotion: { id: 'rise', amount: .2 } };
  for (const action of [authored, hide]) assert.deepEqual(textCommandAction(project, actionText(project, action), true), action);
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [{ id: 'motion_line', text: '落地。', actions: [authored] }];
  const graph = blueprintFromPerformance(project, [authored, hide], '角色动画调用'); project.blueprints.push(graph);
  assert.equal(characterHasActorMotion(project.characters[0]), true);
  assert.equal(characterHasActorMotion({ actorMotions: [], defaultActorMotions: {} }), false);
  assert.equal(characterHasActorMotion({ defaultActorMotions: { exit: false } }), true);
  assert.equal(actionHasActorMotion(authored), true);
  assert.equal(actionHasActorMotion(show()), false);
  assert.equal(graph.nodes.filter(nodeHasActorMotion).length, 2);
  assert.equal(nodeHasActorMotion({ type: 'savedAction', properties: { action: JSON.stringify(hide) } }), true);
  assert.equal(nodeHasActorMotion({ type: 'sceneAction', properties: { command: actionText(project, authored) } }), true);
  assert.equal(nodeHasActorMotion({ type: 'sceneAction', properties: { command: '/hide 角色甲,移动,,,2,向上离场' } }), true);
  assert.equal(nodeHasActorMotion({ type: 'comment', properties: { command: actionText(project, authored), actorMotion: 'false' } }), false);
  const context = previewActionContext(project);
  const [fromGraph, fromHide] = expandPreviewActions(project, [{ kind: 'blueprint', blueprintId: graph.id }], context);
  assert.equal(fromGraph.kind, 'show'); assert.equal(fromHide.kind, 'hide');
  if (fromGraph.kind === 'show' && fromHide.kind === 'hide') { assert.deepEqual(fromGraph.actorMotion, authored.actorMotion); assert.deepEqual(fromHide.actorMotion, hide.actorMotion); }
  const saved = projectSchema.parse({ ...project, schemaVersion: 19 });
  assert.deepEqual(applyTextScript(saved, projectToText(saved)).issues, []);
  const compiled = compileProject(saved);
  assert.equal(compiled.diagnostics.some(issue => issue.severity === 'error'), false, JSON.stringify(compiled.diagnostics));
  assert.throws(() => resolveActorMotion(project, 'actor', 'exit', { id: 'drop' }), /类型不符/);
  assert.equal(resolveActorMotion(project, 'actor', 'exit', false), undefined);
  assert.equal(resolveActorMotion(project, 'actor', 'exit')?.duration, .6);
});
