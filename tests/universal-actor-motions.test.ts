import assert from 'node:assert/strict';
import test from 'node:test';
import { actorKey } from '../src/core/actor-instance';
import { recordActorMotionPose, sampleActorMotion, sampleBlendedActorMotion, combinedActorMotionDuration, type PlayActorMotion } from '../src/core/actor-motion';
import { actionUsesUniversalMotion, characterUsesUniversalMotion, commandUsesUniversalMotion, nodeUsesUniversalMotion } from '../src/core/actor-motion-format';
import { blueprintFromPerformance, performanceNode } from '../src/core/blueprint-authoring';
import { initialPreviewStage, linePlaybackPlan, sampleLinePlayback } from '../src/core/line-preview';
import { createProject, type ActorMotionDefinition, type StageAction } from '../src/core/model';
import { appendTimelineActorMotion, performanceTimeline } from '../src/core/performance-timeline';
import { expandPreviewActions, previewActionContext } from '../src/core/preview-actions';
import { actionText, textCommandAction } from '../src/core/text-script';
import { validateProject } from '../src/core/validate';

const base = { x: .25, y: 1, scale: .9, rotation: 10, opacity: 1 };
const preset: ActorMotionDefinition = { id: 'move', name: '靠近', phase: 'any', duration: 1, amount: 1, curves: { x: [{ at: 0, value: 0, easing: 'linear', mode: 'add' }, { at: 1, value: .1, easing: 'linear', mode: 'add' }] } };
const fixture = () => { const project = createProject(); project.characters = [{ id: 'actor', name: '甲', color: '#ffffff', expressions: [{ id: 'normal', name: '平静', assetId: 'portrait' }], actorMotions: [preset] }]; return project; };
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-7, `${actual} ≠ ${expected}`);
const show: Extract<StageAction, { kind: 'show' }> = { kind: 'show', characterId: 'actor', expressionId: 'normal', instanceId: '2', x: .25, y: 1, scale: .9, layer: 10, transition: 'none', lifetime: 'persistent' };
const clip: PlayActorMotion = { kind: 'playActorMotion', characterId: 'actor', instanceId: '2', motion: { source: 'preset', id: 'move' }, wait: true };

test('mixed frames interpolate in common pose coordinates, with absolute, relative, skipped and step endpoints', () => {
  const motion = { ...preset, amount: 2, curves: { x: [{ at: 0, mode: 'add' as const, value: .1, easing: 'linear' as const }, { at: 1, mode: 'fixed' as const, value: .1, easing: 'linear' as const }] } };
  near(sampleActorMotion(base, motion, .5).x, .275); near(sampleActorMotion({ ...base, x: .75 }, motion, .5).x, .525);
  near(sampleActorMotion(base, motion, 1).x, .1); near(sampleActorMotion(base, motion, 1).rotation, 10);
  const stepped = { ...motion, curves: { x: [motion.curves.x[0], { ...motion.curves.x[1], easing: 'step' as const }] } };
  near(sampleActorMotion(base, stepped, .9999).x, .45); near(sampleActorMotion(base, stepped, 1).x, .1);
});

test('show and hide combine skip, after, and parallel clocks; fixed X leaves fade intact', () => {
  const rule = { mode: 'dissolve', duration: 2 };
  for (const [blend, duration, x, opacity] of [['skip', 1, .1, 1], ['after', 3, .25, .25], ['parallel', 2, .1, .25]] as const) {
    const motion = { ...preset, curves: { x: [{ at: 0, mode: 'fixed' as const, value: .1, easing: 'linear' as const }] }, blend };
    near(combinedActorMotionDuration(motion, rule.duration), duration);
    const pose = sampleBlendedActorMotion(base, motion, .5, rule); near(pose.x, x); near(pose.opacity, opacity);
    if (blend === 'after') near(sampleBlendedActorMotion(base, motion, 2.5, rule, true).opacity, 0);
    const project = fixture(), state = initialPreviewStage(), call = { id: 'move', blend };
    const actions = expandPreviewActions(project, [{ ...show, transition: 'dissolve', duration: 2, actorMotion: call }], previewActionContext(project));
    const plan = linePlaybackPlan(state, actions); near(plan.dialogueAt, 1000 * duration);
    const entered = sampleLinePlayback(state, plan, plan.until).state;
    const leaving = linePlaybackPlan(entered, expandPreviewActions(project, [{ kind: 'hide', characterId: 'actor', instanceId: '2', actorMotion: call, transition: 'dissolve', duration: 2 }], previewActionContext(project)));
    near(leaving.dialogueAt, duration * 1000); assert.equal(sampleLinePlayback(entered, leaving, duration * 1000).state.actorGhosts?.length, 0);
  }
});

test('same-playhead recording is sparse, immutable and does not duplicate a key', () => {
  const first = recordActorMotionPose({}, .4, base, { x: .4 }, 'add', 2);
  const second = recordActorMotionPose(first, .4, base, { x: .6 }, 'fixed');
  assert.equal(second.x?.length, 2); near(first.x![1].value, .075); near(second.x![1].value, .6);
  assert.deepEqual(Object.keys(second), ['x']); assert.deepEqual(second.x![0], first.x![0]);
});

test('preset, a gap, local manual keys and repeated preset hold the same numbered instance without cumulative scrubbing', () => {
  const project = fixture(), state = initialPreviewStage(), empty = previewActionContext(project);
  const inline: PlayActorMotion = { ...clip, motion: { source: 'inline', duration: 1, curves: { x: [{ at: 0, mode: 'add', value: 0, easing: 'linear' }, { at: 1, mode: 'add', value: .15, easing: 'linear' }] } } };
  const actions = expandPreviewActions(project, [show, clip, { kind: 'pause', seconds: .5 }, inline, clip], empty), plan = linePlaybackPlan(state, actions);
  const sample = (ms: number) => sampleLinePlayback(state, plan, ms).state.actors.get(actorKey(show))!.x;
  for (const [ms, expected] of [[0, .25], [500, .30], [1250, .35], [2500, .50], [3500, .60], [4000, .60], [500, .30]]) near(sample(ms), expected);
  const absent = linePlaybackPlan(state, expandPreviewActions(project, [clip], previewActionContext(project))); assert.equal(absent.dialogueAt, 0); assert.equal(sampleLinePlayback(state, absent, 500).state.actors.size, 0);
  for (const authored of [clip, inline, { ...show, transition: 'dissolve' as const, actorMotion: { id: 'move', blend: 'parallel' as const } }]) { const text = actionText(project, authored); assert.deepEqual(JSON.parse(JSON.stringify(textCommandAction(project, text, true))), JSON.parse(JSON.stringify(authored))); assert.ok(commandUsesUniversalMotion(text)); }
  assert.ok(characterUsesUniversalMotion(project.characters[0])); assert.ok(actionUsesUniversalMotion(clip)); assert.ok(nodeUsesUniversalMotion(performanceNode(project, clip)));
});

test('independent timeline appends a clip on the same track, keeps instance, and diagnoses a removed preset', () => {
  const project = fixture(), graph = blueprintFromPerformance(project, [show, clip]); project.timelinePresets = [graph];
  const original = performanceTimeline(project, graph).clips.at(-1)!;
  const next = appendTimelineActorMotion(project, graph, original.nodeId), appended = performanceTimeline(project, graph).clips.find(item => item.nodeId === next)!;
  near(appended.at, original.at + original.duration); assert.equal(appended.trackId, original.trackId);
  project.characters[0].actorMotions = [];
  assert.ok(validateProject(project).some(issue => issue.nodeId === original.nodeId && issue.message.includes('动画不存在')));
});
