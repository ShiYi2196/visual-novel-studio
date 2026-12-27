import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { actorAnimationDuration, sampleActorAnimation } from '../../src/core/actor-animation';
import { resolveActorClip, resolveActorMotion, sampleActorMotion, type ActorMotionPose } from '../../src/core/actor-motion';
import { blueprintFromPerformance } from '../../src/core/blueprint-authoring';
import { defaultShowCharacter, resolveShowAction } from '../../src/core/character-presets';
import { interactionActorBounds, interactionObjectRect } from '../../src/core/interaction-objects';
import { addLineTrack, createLinePerformance, putLineCue } from '../../src/core/line-performance';
import { finishPreviewLine, initialPreviewStage, linePlaybackPlan, sampleLinePlaybackFrame, type PreviewActor } from '../../src/core/line-preview';
import { bindStageHotspot } from '../../src/core/interaction-stage-edit';
import type { Project, StageAction, StoryLine, StoryNode } from '../../src/core/model';
import { bindObjectEvent } from '../../src/core/object-event';
import { expandPreviewActions, previewActionContext } from '../../src/core/preview-actions';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { stageObjectId } from '../../src/core/stage-object-schema';
import { validateProject } from '../../src/core/validate';
import { pngMetadata } from '../../src/desktop/png-metadata';
import { calculate } from '../../tests/fixtures/godot-ui-events';
import { createClickAssignmentGraph } from './aihong-interaction';
import { saveAuthorUiFixture } from './author-ui-desktop-fixture';
import { sampleActorTransition, sampleCameraPose, sampleShake } from './godot-motion-reference';
import { prepareDialogueFixture } from './module-dialogue-workflow';

const actor = { characterId: 'heroine', instanceId: '2' };
const target = { kind: 'actor', ...actor } as const;
const actorId = stageObjectId(target);
const stillId = stageObjectId({ kind: 'actor', characterId: actor.characterId });
const neutral = { x: 0, y: 0, zoom: 1, rotation: 0 };
const initialCamera = { kind: 'camera', ...neutral, duration: 0, easing: 'linear', wait: false } as const;

function showPose(project: Project, show: Extract<StageAction, { kind: 'show' }>): ActorMotionPose {
  const pose = resolveShowAction(project, show);
  return { x: pose.x, y: pose.y, scale: pose.scale, rotation: pose.rotation ?? 0, opacity: 1 };
}

function continuityLines(blueprintId: string): StoryLine[] {
  const mark = (value: number): StageAction => ({ kind: 'blueprint', blueprintId, inputs: { click_value: value } });
  const left = defaultShowCharacter({ ...actor, expressionId: 'everyday', presetId: 'left', duration: .5 });
  const right = defaultShowCharacter({ characterId: actor.characterId, expressionId: 'wonder', presetId: 'right', duration: .5,
    actorTransitions: { expression: { mode: 'dissolve', duration: .25 } } });
  const changedLeft = { ...left, expressionId: 'wonder' };
  const changedRight = { ...right, expressionId: 'everyday' };
  return [
    { id: 'pair', text: '雨幕里，两人一起走了出来。', actions: [initialCamera, left, right] },
    { id: 'same', text: '她们留在原地。', actions: [mark(1), right, mark(2), left] },
    { id: 'expressions', text: '两人交换了一个眼神。', actions: [changedLeft, changedRight] },
    { id: 'replay', text: '左边的人又走近了一次。', actions: [changedRight,
      { ...changedLeft, actorMotion: { id: 'arrival', blend: 'skip', duration: .5 } }] },
    { id: 'exchange', text: '右边的人离开了，巷口又多了一道身影。', actions: [mark(3), changedLeft,
      { ...right, instanceId: '3', actorMotion: false, duration: .25 }] },
    { id: 'empty', text: '街上空了下来。', actions: [] },
    { id: 'walking', text: '她边走边说。', actions: [{ ...left, wait: false }] },
    { id: 'continuing', text: '话还没讲完，她已经走到近前。', actions: [left] },
  ];
}

function wrappedExpressions(project: Project, answer: Extract<StageAction, { kind: 'show' }>, markId: string): StoryLine[] {
  const speakerId = actor.characterId;
  const change = blueprintFromPerformance(project, [{ ...answer, characterId: '', expressionId: 'everyday', wait: true }], '说话人收起笑容');
  calculate(change, change.nodes[1], 'motion_instant', 'add', 1);
  project.blueprints.push(change);
  const call = { kind: 'blueprint', blueprintId: change.id } as const;
  const nested = blueprintFromPerformance(project, [call], '回应门外的动静');
  project.blueprints.push(nested);
  const sheet = createLinePerformance('face_actor_sheet');
  sheet.waitForEnd = true;
  putLineCue(sheet, addLineTrack(sheet, 'actor', actor).id, 0, { ...answer, actorMotion: false });
  const cue = createLinePerformance('face_call_sheet');
  cue.waitForEnd = true;
  putLineCue(cue, addLineTrack(cue, 'command').id, 0, call);
  const chime = { kind: 'sound', assetId: 'chime' } as const;
  const timed = createLinePerformance('face_sound_sheet');
  timed.waitForEnd = true;
  putLineCue(timed, addLineTrack(timed, 'sound').id, 0, chime);
  putLineCue(timed, addLineTrack(timed, 'actor', actor).id, 0, { ...answer, actorMotion: false });
  putLineCue(timed, addLineTrack(timed, 'dialogue').id, .5, { kind: 'lineText' });
  const response = blueprintFromPerformance(project, [chime, { ...answer, expressionId: 'everyday' }], '听到轻响后转身');
  project.blueprints.push(response);
  return [
    { id: 'face_graph', speakerId, text: '大概是风吧。', actions: [{ kind: 'blueprint', blueprintId: nested.id }] },
    { id: 'face_repeat', speakerId, text: '先别出声。', actions: [call] },
    { id: 'face_sheet', speakerId, text: '你看，门动了。', actions: [
      { kind: 'blueprint', blueprintId: markId, inputs: { click_value: 10 } }, sheet,
    ] },
    { id: 'face_cue', speakerId, text: '我去开门。', actions: [cue] },
    { id: 'face_sound', speakerId, text: '有人敲门。', actions: [chime, answer] },
    { id: 'face_sound_graph', speakerId, text: '声音又响了一次。', actions: [{ kind: 'blueprint', blueprintId: response.id }] },
    { id: 'face_sound_sheet', speakerId, text: '是门外的风铃。', actions: [timed] },
    { id: 'face_narration', text: '她转身走了。', actions: [call] },
  ];
}

function continuitySteps(project: Project) {
  const lines = project.nodes.flatMap(node => node.kind === 'passage' ? node.lines : []);
  const frames = Array.from({ length: 17 }, (_, index) => index / 32);
  const samples = [
    { id: 'pair', wait: 1, times: [0, .25, .5, 1] },
    { id: 'same', wait: 0, times: [0, .125] },
    { id: 'expressions', wait: .5, times: [0, .125, .25, .375, .5] },
    { id: 'replay', wait: .5, times: [0, .25, .5] },
    { id: 'exchange', wait: .5, times: [0, .125, .25, .5] },
    { id: 'empty', wait: .5, times: [0, .25, .5] },
    { id: 'walking', wait: 0, times: [0, .25] },
    { id: 'continuing', wait: 0, times: [0, .25, .75] },
    { id: 'branch_change', wait: .5, times: [0, .125, .25, .375, .5] },
    { id: 'branch_same', wait: 0, times: [0, .125] },
    { id: 'face_return', wait: .5, times: frames, reference: 'face_return' },
    { id: 'face_again', wait: .5, times: frames, reference: 'face_again' },
    { id: 'face_fast', wait: 0, times: [0, .125] },
    { id: 'face_reverse', wait: 0, times: [0, .25, .5] },
    { id: 'face_graph', wait: .5, times: frames, reference: 'face_return', capture: 'nested' },
    { id: 'face_repeat', wait: 0, times: [0, .125] },
    { id: 'face_sheet', wait: .5, times: frames, reference: 'face_again', capture: 'timeline' },
    { id: 'face_cue', wait: .5, times: frames, reference: 'face_return', capture: 'cue' },
    { id: 'face_sound', wait: .5, times: frames, reference: 'face_again', capture: 'sound' },
    { id: 'face_sound_graph', wait: .5, times: frames, reference: 'face_return', capture: 'chime' },
    { id: 'face_sound_sheet', wait: .5, times: frames, reference: 'face_again', capture: 'timedsound' },
    { id: 'face_narration', wait: .5, times: [0, .25, .5] },
  ];
  const pose = ({ x, y, scale, rotation, opacity }: PreviewActor) => ({ x, y, scale, rotation, opacity });
  const context = previewActionContext(project);
  let state = initialPreviewStage();
  return samples.flatMap(({ id, wait, times, reference, capture }) => {
    const line = lines.find(item => item.id === id)!;
    context.speakerId = line.speakerId;
    const plan = linePlaybackPlan(state, expandPreviewActions(project, line.actions, context), project);
    assert.equal(context.incomplete, false);
    assert.equal(plan.dialogueAt, wait * 1000, id + ' 编辑预演等待时长');
    const steps = times.map((elapsed, index) => {
      const frame = sampleLinePlaybackFrame(state, plan, elapsed * 1000).state;
      const actors = Object.fromEntries([...frame.actors].map(([key, value]) => ['stage:actor:' + key, pose(value)]));
      const departing = Object.fromEntries((frame.actorGhosts ?? []).filter(item => !item.blendGroup)
        .map(item => ['stage:actor:' + item.appearanceKey, pose(item)]));
      const outgoing = Object.fromEntries((frame.actorGhosts ?? []).filter(item => item.blendGroup)
        .map(item => ['stage:actor:' + item.blendGroup, item.opacity]));
      const shot = id === 'same' && !index ? 'retained' : id === 'expressions' && elapsed === .125 ? 'expressions'
        : id === 'continuing' && elapsed === .25 ? 'continuous'
        : id === 'branch_change' && elapsed === .25 ? 'branch' : id === 'branch_same' && !index ? 'answer'
        : id === 'face_return' && elapsed === .5 ? 'returned' : id === 'face_again' && elapsed === .5 ? 'reused'
        : id === 'face_fast' && elapsed === .125 ? 'interrupted' : id === 'face_reverse' && !index ? 'reversed'
        : elapsed === .25 ? capture : undefined;
      return { lineId: id, elapsed, actors, departing, outgoing, remaining: Math.max(0, wait - elapsed), writes: 3,
        ...(reference ? { reference } : {}),
        ...(index ? { tick: elapsed - times[index - 1] } : { key: 'advance' }), ...(shot ? { shot } : {}) };
    });
    state = sampleLinePlaybackFrame(state, plan, times.at(-1)! * 1000).state;
    finishPreviewLine(state);
    if (id === 'continuing' || id === 'face_reverse') {
      const [, middle, end] = steps;
      steps.push({ ...middle, key: 'load', tick: 0 }, { ...end });
      steps.splice(2, 0, { ...middle, key: 'save', tick: 0 });
    }
    return steps;
  });
}

function buildMotionFlow(project: Project) {
  const character = project.characters.find(item => item.id === actor.characterId)!;
  character.actorMotions = [
    { id: 'arrival', name: '迎风走来', phase: 'enter', duration: 1, amount: 1, curves: {
      x: [{ at: 0, value: -.11, easing: 'linear' }, { at: 1, value: 0, easing: 'outquad' }],
      rotation: [{ at: 0, value: -7, easing: 'linear' }, { at: 1, value: 0, easing: 'ease' }],
    } },
    { id: 'cross', name: '走向街角', phase: 'any', duration: 1, amount: 1, curves: {
      x: [{ at: 0, value: 0, easing: 'linear' }, { at: 1, value: .65, easing: 'easeout' }],
      rotation: [{ at: 0, value: 0, easing: 'linear' }, { at: .5, value: 4, easing: 'ease' }, { at: 1, value: 0, easing: 'ease' }],
    } },
    { id: 'depart', name: '转身离去', phase: 'exit', duration: .5, amount: 1, curves: {
      x: [{ at: 0, value: 0, easing: 'linear' }, { at: 1, value: .12, easing: 'easein' }],
      opacity: [{ at: 0, value: 1, mode: 'fixed', easing: 'linear' }, { at: 1, value: 0, mode: 'fixed', easing: 'linear' }],
    } },
  ];
  character.defaultActorMotions = { enter: { id: 'arrival', blend: 'parallel' }, exit: { id: 'depart' } };
  const still = defaultShowCharacter({ characterId: actor.characterId, expressionId: 'wonder', presetId: 'right', lifetime: 'persistent',
    transition: 'none', actorMotion: false, actorExitMotion: false, wait: true });
  const enter = defaultShowCharacter({ ...actor, expressionId: 'everyday', presetId: 'left', lifetime: 'persistent', transition: 'dissolve', duration: .75, wait: true,
    moveOffsets: { y: [{ at: 0, value: .06, easing: 'linear' }, { at: 1, value: 0, easing: 'easeout' }] },
    afterOffsets: { rotation: [{ at: 0, value: 0, easing: 'linear' }, { at: .5, value: 3, easing: 'easein' }] } });
  const base = showPose(project, enter);
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const { sceneId, next } = passage;
  passage.lines = [
    { id: 'arrival_line', text: '雨停了，巷口多了一道熟悉的身影。', actions: [
      { kind: 'background', assetId: 'road', transition: 'none' }, initialCamera, still, enter,
    ] },
    { id: 'approach_line', text: '她向前走了两步，像是听见了什么。', actions: [
      { kind: 'animate', ...actor, repeat: false, wait: true, keyframes: [
        { ...base, x: .46, scale: base.scale * 1.06, rotation: 9, opacity: .65, duration: .5, easing: 'easein' },
        { ...base, x: .32, y: base.y - .02, opacity: .9, duration: .25, easing: 'easeout' },
      ], curves: { rotation: [{ at: 0, value: 3, easing: 'linear' }, { at: .5, value: -4, easing: 'step' }, { at: 1, value: 1, easing: 'ease' }] } },
    ] },
    { id: 'loop_line', text: '风又起了，屋檐下的灯笼摇晃起来。', actions: [
      { kind: 'camera', x: 0, y: -.02, zoom: 1.12, rotation: -2, duration: 1, easing: 'easeout', wait: false, curves: {
        x: [{ at: 0, value: 0, easing: 'linear' }, { at: .5, value: .025, easing: 'outquad' }, { at: 1.5, value: -.02, easing: 'ease' }],
      } },
      { kind: 'shake', direction: 'horizontal', duration: .75, amplitude: 24, wait: false },
      { kind: 'animate', ...actor, repeat: true, wait: true, keyframes: [
        { ...base, x: .49, rotation: 5, duration: .5, easing: 'ease' },
        { ...base, x: .27, rotation: -3, opacity: .7, duration: .5, easing: 'linear' },
      ] },
    ] },
    { id: 'turn_line', text: '她停住脚步，朝巷子那边望去。', actions: [
      { kind: 'playActorMotion', ...actor, wait: true, motion: { source: 'inline', duration: .5, amount: .6, curves: {
        x: [{ at: 0, value: 0, mode: 'add', easing: 'linear' }, { at: 1, value: .23, mode: 'fixed', easing: 'easein' }],
        y: [{ at: 0, value: 0, easing: 'linear' }, { at: 1, value: -.04, easing: 'linear' }],
        rotation: [{ at: 0, value: 0, mode: 'add', easing: 'linear' }, { at: 1, value: 0, mode: 'fixed', easing: 'linear' }],
        opacity: [{ at: 0, value: 0, mode: 'add', easing: 'linear' }, { at: 1, value: 1, mode: 'fixed', easing: 'linear' }],
      } } },
    ] },
    { id: 'cross_line', text: '', silent: true, actions: [
      { kind: 'hide', characterId: actor.characterId, transition: 'none', duration: 0, wait: true },
      { kind: 'shake', direction: 'vertical', duration: 2, amplitude: 32, wait: false },
      { kind: 'playActorMotion', ...actor, wait: false, motion: { source: 'preset', id: 'cross', amount: .8, duration: 2 } },
    ] },
  ];
  const inspect: Extract<StoryNode, { kind: 'interaction' }> = { kind: 'interaction', sceneId, id: 'motion_inspect', name: '追上阿宁', x: 600, y: 120,
    prompt: '趁她还没走远，叫住她吧。', showHints: true, timeoutSeconds: 0,
    hotspots: [{ id: 'call_her', name: '叫住阿宁', x: .47, y: .38, width: .06, height: .08, target: 'motion_reply' }] };
  passage.next = inspect.id;
  project.variables.push(
    { id: 'motion_step', name: '已完成的动作', type: 'number', initial: 0, persistent: false },
    { id: 'motion_instant', name: '同步蓝图回归', type: 'number', initial: 0, persistent: false },
    { id: 'motion_routes', name: '经过路口次数', type: 'number', initial: 0, persistent: false },
  );
  const immediateGraph = createClickAssignmentGraph(project, '只写参数的即时蓝图', 'motion_instant').graph;
  project.nodes.push(inspect, { kind: 'passage', sceneId, id: 'motion_reply', name: '回首', x: 900, y: 120, next: 'count_route', lines: [
    { id: 'reply_line', text: '原来是你，我还以为你已经走了。', speakerId: actor.characterId, actions: [] },
    { id: 'depart_line', text: '她的身影消失在街角。', actions: [{ kind: 'hide', ...actor, transition: 'none', actorMotion: { id: 'depart' }, wait: true }] },
    ...continuityLines(immediateGraph.id),
  ] });
  const answer = defaultShowCharacter({ ...actor, expressionId: 'wonder', presetId: 'left', duration: .5 });
  const condition = { kind: 'compare', variableId: 'motion_routes', operator: 'eq', value: 1 } as const;
  project.nodes.push(
    { kind: 'set', sceneId, id: 'count_route', name: '记下路过次数', x: 1200, y: 120,
      variableId: 'motion_routes', operation: 'add', value: 1, next: 'gate_first' },
    { kind: 'condition', sceneId, id: 'gate_first', name: '第一次经过', x: 1500, y: 120,
      condition, yes: 'surprise', no: 'answer' },
    { kind: 'passage', sceneId, id: 'surprise', name: '意外重逢', x: 1800, y: 120, next: 'gate_later', lines: [
      { id: 'branch_change', text: '你也在等这场雨停吗？', actions: [answer] },
    ] },
    { kind: 'condition', sceneId, id: 'gate_later', name: '再次经过', x: 2100, y: 120,
      condition: { ...condition, value: 2 }, yes: next, no: 'answer' },
    { kind: 'passage', sceneId, id: 'answer', name: '回答', x: 2400, y: 120, next, lines: [
      { id: 'branch_same', text: '那就一起走吧。', actions: [{ ...answer }] },
      { id: 'face_return', text: '她笑了笑，低头收起伞。', actions: [{ ...answer, expressionId: 'everyday' }] },
      { id: 'face_again', text: '等等，你听见了吗？', actions: [{ ...answer }] },
      { id: 'face_fast', text: '她的神色稍稍缓和。', actions: [{ ...answer, expressionId: 'everyday', wait: false }] },
      { id: 'face_reverse', text: '门外又是一声轻响。', actions: [{ ...answer, wait: false }] },
      ...wrappedExpressions(project, answer, immediateGraph.id),
    ] },
  );
  bindStageHotspot(project, inspect, inspect.hotspots[0], target);
  const { graph } = createClickAssignmentGraph(project, '记录动作完成', 'motion_step');
  const events = [passage.lines[0], passage.lines[1], passage.lines[3]].map((line, index) => {
    const actionIndex = line.actions.length - 1;
    bindObjectEvent(project, { nodeId: passage.id, lineId: line.id, index: actionIndex, expected: line.actions[actionIndex], graphId: graph.id, inputs: { click_value: index + 1 } });
    return { nodeId: passage.id, lineId: line.id, actionIndex };
  });
  requireProjectFormat(project, pageAndBindingFormat(project));
  return events;
}

function motionSteps(project: Project) {
  const [arrival, approach, loop, turn, cross] = project.nodes.find(node => node.kind === 'passage')!.lines;
  const [, , still, enter] = arrival.actions, [animate] = approach.actions, [camera, shake, repeat] = loop.actions;
  const [replacement] = turn.actions, [, vertical, walk] = cross.actions;
  assert.ok(still.kind === 'show' && enter.kind === 'show' && animate.kind === 'animate' && camera.kind === 'camera' && shake.kind === 'shake'
    && repeat.kind === 'animate' && replacement.kind === 'playActorMotion' && vertical.kind === 'shake' && walk.kind === 'playActorMotion');
  const base = showPose(project, enter), fixed = showPose(project, still);
  const cast = (pose: ActorMotionPose) => ({ [actorId]: pose, [stillId]: fixed });
  const motion = resolveActorMotion(project, actor.characterId, 'enter', enter.actorMotion)!;
  const rule = { mode: enter.transition, duration: enter.duration! };
  const arrivalAt = (elapsed: number) => sampleActorTransition(enter, { base, motion, rule }, elapsed);
  const approachAt = (elapsed: number) => sampleActorAnimation(animate, elapsed, arrivalAt(1.5));
  const repeatAt = (elapsed: number) => sampleActorAnimation(repeat, elapsed, approachAt(actorAnimationDuration(animate)));
  const turnMotion = resolveActorClip(project, replacement), walkMotion = resolveActorClip(project, walk);
  const turnAt = (elapsed: number) => sampleActorMotion(repeatAt(1.75), turnMotion, Math.min(1, elapsed / turnMotion.duration));
  const walkAt = (elapsed: number) => sampleActorMotion(turnAt(.5), walkMotion, elapsed / walkMotion.duration);
  const exit = resolveActorMotion(project, actor.characterId, 'exit')!;
  const cameraAt = (elapsed: number) => sampleCameraPose(neutral, camera, elapsed);
  const entering = (elapsed: number) => ({ lineId: arrival.id, elapsed, actors: cast(arrivalAt(elapsed)), remaining: Math.max(0, 1 - elapsed), writes: elapsed < 1 ? 0 : 1 });
  const approaching = (elapsed: number) => ({ lineId: approach.id, elapsed, actors: cast(approachAt(elapsed)), remaining: 1 - elapsed, writes: elapsed < 1 ? 1 : 2 });
  const looping = (elapsed: number) => ({ lineId: loop.id, elapsed, actors: cast(repeatAt(elapsed)), camera: cameraAt(elapsed), shake: sampleShake(shake, elapsed), writes: 2 });
  const held = cameraAt(1.75);
  const turning = (elapsed: number) => ({ lineId: turn.id, elapsed, actors: cast(turnAt(elapsed)), camera: held, remaining: Math.max(0, .5 - elapsed), writes: elapsed < .5 ? 2 : 3 });
  const bounds = interactionActorBounds(project, project.assets.find(asset => asset.id === 'normal'));
  const crossing = (elapsed: number) => {
    const pose = walkAt(elapsed), offset = sampleShake(vertical, elapsed);
    const area = interactionObjectRect(project, pose, bounds, { ...held, x: held.x + offset.x / project.width, y: held.y + offset.y / project.height });
    assert.ok(area);
    return { lineId: '', elapsed, actors: { [actorId]: pose }, camera: held, shake: offset, writes: 3, area };
  };
  const start = crossing(0), moving = crossing(81 / 64);
  assert.ok(start.area.x + start.area.width < moving.area.x, '互动前后的角色热区不能重叠');
  const center = (area: typeof start.area) => ({ x: area.x + area.width / 2, y: area.y + area.height / 2 });
  const reply = { ...moving, lineId: 'reply_line', area: undefined };
  const departed = { lineId: 'depart_line', camera: held, writes: 3, actors: {} };
  return [
    entering(0), { ...entering(.375), tick: .375, shot: 'enter' }, { ...entering(.75), tick: .375 }, { ...entering(1), tick: .25 },
    { ...entering(1.25), tick: .25 }, { ...entering(1.5), tick: .25 },
    { ...approaching(0), key: 'advance' }, { ...approaching(.25), tick: .25 }, { ...approaching(.5), tick: .25, shot: 'animate' },
    { ...approaching(.875), tick: .375 }, { ...approaching(1), tick: .125 },
    { ...looping(0), key: 'advance' }, { ...looping(17 / 64), tick: 17 / 64 },
    { ...looping(17 / 64), key: 'pause', paused: true, tick: 2, shot: 'paused' }, { ...looping(17 / 64), key: 'resume' },
    { ...looping(17 / 64), key: 'save' }, { ...looping(31 / 64), tick: 14 / 64 }, { ...looping(.75), tick: 17 / 64 },
    { ...looping(1.25), tick: .5, shot: 'loop' }, { ...looping(1.75), tick: .5 },
    { ...looping(17 / 64), key: 'load' }, { ...looping(31 / 64), tick: 14 / 64 }, { ...looping(1.75), tick: 81 / 64 },
    { ...turning(0), key: 'advance' }, { ...turning(.25), tick: .25, shot: 'override' }, { ...turning(.5), tick: .25 }, { ...turning(1.5), tick: 1 },
    { ...start, key: 'advance' }, { ...moving, tick: 81 / 64, shot: 'moving' },
    { ...moving, click: center(start.area) }, { ...reply, click: center(moving.area) },
    { ...start, key: 'back' }, { ...moving, tick: 81 / 64 }, { ...reply, click: center(moving.area) },
    { ...reply, elapsed: 2, tick: 47 / 64, actors: { [actorId]: walkAt(2) }, shake: sampleShake(vertical, 2) },
    { ...departed, elapsed: 0, key: 'advance', remaining: .5, departing: { [actorId]: walkAt(2) } },
    { ...departed, elapsed: .25, tick: .25, remaining: .25, departing: { [actorId]: sampleActorMotion(walkAt(2), exit, .5) }, shot: 'depart' },
    { ...departed, elapsed: .5, tick: .25 },
    ...continuitySteps(project),
  ];
}

export async function createGodotMotionFixture(scratch: string) {
  let events: ReturnType<typeof buildMotionFlow> = [];
  const fixture = await saveAuthorUiFixture(path.join(scratch, 'motion'), 'Godot 演出', async context => {
    const project = await prepareDialogueFixture(context);
    for (const asset of project.assets.filter(item => item.category === 'portrait')) {
      Object.assign(asset, pngMetadata(await fs.readFile(path.join(context.fixtureDirectory, asset.path))));
    }
    events = buildMotionFlow(project);
    return project;
  });
  assert.deepEqual(validateProject(fixture.project).filter(issue => issue.severity === 'error'), []);
  return { ...fixture, plan: { events, steps: motionSteps(fixture.project) } };
}
