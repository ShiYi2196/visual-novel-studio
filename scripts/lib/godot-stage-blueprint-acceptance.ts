import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { PNG } from 'pngjs';
import { sampleActorAnimation, type ActorAnimation } from '../../src/core/actor-animation';
import { resolveActorClip, sampleActorMotion, type ActorMotionPose, type PlayActorMotion } from '../../src/core/actor-motion';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins } from '../../src/core/blueprint';
import { blueprintFromPerformance, exposePerformanceInputs, performanceInputs, performanceNode } from '../../src/core/blueprint-authoring';
import { defaultShowCharacter } from '../../src/core/character-presets';
import type { ActorTransitionRule, BlueprintGraph, BlueprintNode, Project, StageAction } from '../../src/core/model';
import { portraitPlacement } from '../../src/core/portrait';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { stageObjectId } from '../../src/core/stage-object-schema';
import { validateProject } from '../../src/core/validate';
import { createVisualObject } from '../../src/core/visual-object';
import { createGodotSession, godotExecutable } from '../../src/desktop/godot-session';
import { pngMetadata } from '../../src/desktop/png-metadata';
import { compileGodotStory } from '../../src/runtime/godot-story';
import { saveAuthorUiFixture } from './author-ui-desktop-fixture';
import { sampleShake } from './godot-motion-reference';
import { prepareDialogueFixture } from './module-dialogue-workflow';

const first = { characterId: 'heroine', instanceId: '2' }, second = { characterId: 'friend', instanceId: '2' };
const left = stageObjectId({ kind: 'actor', ...first }), right = stageObjectId({ kind: 'actor', ...second });
const variableId = 'stage_position';
const initialResults = {
  heroine_companions: -1, friend_companions: -2, still_raining: true, street_note: '等雨停',
  companion_count: 0, greeting_text: '', arrival_rain: false, arrival_greeting: '尚未登场',
};
const changedInputs = { companion_count: 1, greeting_text: '我来了' };
const waitingResults = { ...initialResults, ...changedInputs };
const firstResults = { ...waitingResults, heroine_companions: 0, still_raining: false, arrival_rain: true, arrival_greeting: '' };
const secondResults = { ...firstResults, friend_companions: 1, street_note: '', arrival_rain: false, arrival_greeting: '我来了' };
type Cast = Record<string, ActorMotionPose & { assetId: string }>;
type Step = {
  lineId: string; position: number; actors: Cast; zoom: number; departing?: Cast; shake?: { x: number; y: number }; caption?: number;
  results: typeof initialResults; key?: 'advance' | 'pause' | 'resume' | 'back' | 'save' | 'load';
  tick?: number; remaining?: number; paused?: boolean; breakpoint?: string; node?: string; nodes?: string[]; shot?: string;
  writeVariables?: Partial<typeof initialResults>;
};

function append(graph: BlueprintGraph, node: BlueprintNode) {
  const previous = graph.nodes.at(-1)!;
  node.x = previous.x + 350;
  node.y = previous.y;
  graph.nodes.push(node);
  assert.equal(connectBlueprintPins(graph, previous.id, 'exec_out', node.id, 'exec_in'), undefined);
}

function buildStage(project: Project) {
  project.characters.push({ id: second.characterId, name: '小满', color: '#705599', expressions: [{ id: 'ponder', name: '思考', assetId: 'thinking' }] });
  project.variables.push(
    { id: variableId, name: '下次登场位置', type: 'number', initial: .25, persistent: false },
    { id: 'heroine_companions', name: '阿宁登场时的同伴数', type: 'number', initial: initialResults.heroine_companions, persistent: false },
    { id: 'friend_companions', name: '小满登场时的同伴数', type: 'number', initial: initialResults.friend_companions, persistent: false },
    { id: 'still_raining', name: '街上还在下雨', type: 'boolean', initial: initialResults.still_raining, persistent: false },
    { id: 'street_note', name: '长街留言', type: 'string', initial: initialResults.street_note, persistent: false },
    { id: 'companion_count', name: '当前同伴数', type: 'number', initial: initialResults.companion_count, persistent: false },
    { id: 'greeting_text', name: '当前问候', type: 'string', initial: initialResults.greeting_text, persistent: false },
    { id: 'arrival_rain', name: '登场时在下雨', type: 'boolean', initial: initialResults.arrival_rain, persistent: false },
    { id: 'arrival_greeting', name: '登场时的问候', type: 'string', initial: initialResults.arrival_greeting, persistent: false },
  );
  const shake = { kind: 'shake', direction: 'horizontal', amplitude: 16, duration: .25, wait: true } as const;
  const entrance = blueprintFromPerformance(project, [
    defaultShowCharacter({ instanceId: '2', lifetime: 'persistent', presetId: undefined, duration: .5, wait: true }),
    { kind: 'camera', x: 0, y: 0, zoom: 1, rotation: 0, duration: .5, easing: 'linear', wait: true }, shake,
  ], '说话人走进长街');
  const [, show, camera, tremor] = entrance.nodes;
  show.properties.useDefaultFraming = true;
  entrance.exposedOutputs.push(
    blueprintPin('companions', '在场同伴数', 'output', 'number', 5),
    blueprintPin('rain', '还在下雨', 'output', 'boolean', false),
    blueprintPin('remark', '留言', 'output', 'string'),
    blueprintPin('greeting', '问候', 'output', 'string', ''),
  );
  const publish = blueprintNodeDefaults('setOutput');
  publish.properties = { outputId: 'companions', value: 3 };
  publish.pins.find(pin => pin.id === 'value')!.dataType = 'number';
  append(entrance, publish);
  const delay = performanceNode(project, { kind: 'pause', seconds: .25 });
  append(entrance, delay);
  function recordArrival(target: string, value: number | boolean | string) {
    const node = blueprintNodeDefaults('setVariable');
    node.properties = { variableId: target, value };
    node.pins.find(pin => pin.id === 'value')!.dataType = project.variables.find(variable => variable.id === target)!.type;
    append(entrance, node);
    return node;
  }
  const recordRain = recordArrival('arrival_rain', true);
  const recordGreeting = recordArrival('arrival_greeting', '默认问候');
  const write = recordArrival(variableId, .5);
  const read = blueprintNodeDefaults('getVariable');
  read.properties.variableId = variableId;
  read.pins[0].dataType = 'number';
  entrance.nodes.push(read);
  assert.equal(connectBlueprintPins(entrance, read.id, 'value', show.id, 'x'), undefined);
  const fields = performanceInputs(entrance);
  exposePerformanceInputs(entrance, [
    fields.find(input => input.nodeId === camera.id && input.pinId === 'zoom')!,
    fields.find(input => input.nodeId === write.id && input.pinId === 'value')!,
    fields.find(input => input.nodeId === publish.id && input.pinId === 'value')!,
    { ...fields.find(input => input.nodeId === recordRain.id && input.pinId === 'value')!, name: '登场天气' },
    { ...fields.find(input => input.nodeId === recordGreeting.id && input.pinId === 'value')!, name: '登场问候' },
  ]);
  const [zoomInput, nextPosition, companionCount, rainInput, greetingInput] = entrance.exposedInputs;
  const inputBindings = { [companionCount.id]: 'companion_count', [rainInput.id]: 'still_raining', [greetingInput.id]: 'greeting_text' };
  const firstInputs = { [zoomInput.id]: 1.125, [nextPosition.id]: .75 };
  const secondInputs = { [zoomInput.id]: 1.1875, [nextPosition.id]: .25 };
  const firstOutputs = { companions: 'heroine_companions', rain: 'still_raining', remark: 'street_note' };
  const secondOutputs = { companions: 'friend_companions', greeting: 'street_note' };
  const arrive = (inputs: Record<string, number>, outputs: Record<string, string>): StageAction => ({
    kind: 'blueprint', blueprintId: entrance.id, inputs: { ...inputs }, inputBindings: { ...inputBindings }, outputs,
  });

  const heroine = { ...portraitPlacement(project, first.characterId, 'everyday', .25), rotation: 0, opacity: 1, assetId: 'normal' };
  const friend = { ...portraitPlacement(project, second.characterId, 'ponder', .75), rotation: 0, opacity: 1, assetId: 'thinking' };
  const approach: ActorAnimation = { kind: 'animate', ...first, wait: true, repeat: false, keyframes: [
    { x: heroine.x + .09, y: heroine.y, scale: heroine.scale, rotation: 0, opacity: 1, duration: .5, easing: 'easein' },
  ] };
  const turn: PlayActorMotion = { kind: 'playActorMotion', ...second, wait: true, motion: { source: 'inline', duration: .5, curves: {
    x: [{ at: 0, value: 0, easing: 'linear' }, { at: 1, value: -.09, easing: 'linear' }],
    rotation: [{ at: 0, value: 0, easing: 'linear' }, { at: .5, value: 4, easing: 'ease' }, { at: 1, value: 0, easing: 'ease' }],
  } } };
  const caption = { ...createVisualObject('text'), instanceId: 'street_caption', text: '雨后 · 长街', fontSize: 42,
    persistent: true, duration: 0, height: .14, textEffects: { outlineWidth: 6, outlineColor: '#233044' } };
  caption.keyframes[0].y = .19;
  const meeting = blueprintFromPerformance(project, [approach, turn,
    { kind: 'camera', x: 0, y: 0, zoom: 1, rotation: 0, easing: 'linear', duration: .25, wait: true, curves: {
      zoom: [{ at: 0, value: 1.1875, easing: 'linear' }, { at: .25, value: 1.3125, easing: 'ease' }, { at: .5, value: 1, easing: 'linear' }],
    } }, caption,
  ], '街角相遇');
  const [, animate, motion, curve, visual] = meeting.nodes;
  const pause = blueprintNodeDefaults('savedAction');
  pause.properties.action = JSON.stringify({ kind: 'pause', seconds: .25 });
  append(meeting, pause);
  const hideVisual = performanceNode(project, { kind: 'hideVisual', instanceId: caption.instanceId, exitTransition: { mode: 'dissolve', duration: .25 }, wait: true });
  append(meeting, hideVisual);
  const unlock = performanceNode(project, { kind: 'unlock', assetId: heroine.assetId });
  append(meeting, unlock);
  assert.ok(meeting.nodes.slice(1).every(node => node.type === 'savedAction'));

  const departure = blueprintFromPerformance(project, [{ kind: 'hide', ...first, transition: 'dissolve', duration: .5, wait: true }], '沿街离开');
  const hide = departure.nodes[1];
  exposePerformanceInputs(departure, performanceInputs(departure).filter(input => input.pinId === 'characterId'));
  const leave = (characterId: string): StageAction => ({ kind: 'blueprint', blueprintId: departure.id, inputs: { [departure.exposedInputs[0].id]: characterId } });
  project.blueprints.push(entrance, meeting, departure);
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [
    { id: 'first_arrival', speakerId: first.characterId, text: '小满，这边！', actions: [
      { kind: 'background', assetId: 'road', transition: 'none' }, arrive(firstInputs, firstOutputs),
    ] },
    { id: 'second_arrival', speakerId: second.characterId, text: '原来你也在等雨停。', actions: [arrive(secondInputs, secondOutputs)] },
    { id: 'meeting', text: '两人不约而同地向街心走了几步。', actions: [{ kind: 'blueprint', blueprintId: meeting.id }] },
    { id: 'departure', text: '脚步声渐渐远去，长街又安静了。', actions: [leave(first.characterId), leave(second.characterId)] },
  ];
  requireProjectFormat(project, pageAndBindingFormat(project));

  const steps: Step[] = [];
  const solo = { [left]: heroine }, both = { ...solo, [right]: friend };
  function arrival(lineId: string, before: Cast, actors: Cast, position: number, startZoom: number, zoom: number) {
    const isFirst = lineId === 'first_arrival';
    const initial = { lineId, position, actors: before, zoom: startZoom, results: isFirst ? initialResults : firstResults };
    const shown = { ...initial, actors }, focused = { ...shown, zoom, results: isFirst ? waitingResults : firstResults };
    const arrived = { ...focused, position: 1 - position, results: isFirst ? firstResults : secondResults };
    const identifier = isFirst ? left : right;
    const entering = (opacity: number) => ({ ...shown, actors: { ...before, [identifier]: { ...actors[identifier], opacity } } });
    const halfway = { ...focused, zoom: (startZoom + zoom) / 2, remaining: .25 };
    steps.push(
      { ...initial, key: isFirst ? undefined : 'advance', breakpoint: show.id, tick: 1 },
      { ...entering(0), key: 'resume', node: show.id, remaining: .5 }, { ...entering(.5), tick: .25, remaining: .25 },
      { ...shown, tick: .25, breakpoint: camera.id }, { ...shown, key: 'resume', node: camera.id, remaining: .5 },
      { ...halfway, tick: .25, writeVariables: isFirst ? changedInputs : undefined },
      { ...halfway, key: 'pause', paused: true, tick: 2 }, { ...halfway, key: 'resume' },
      { ...focused, tick: .25, node: tremor.id, remaining: .25 },
      { ...focused, tick: 5 / 64, shake: sampleShake(shake, 5 / 64), remaining: 11 / 64 },
      { ...focused, tick: 11 / 64, node: publish.id, breakpoint: delay.id },
      { ...focused, tick: 1, breakpoint: delay.id },
      { ...focused, key: 'resume', node: delay.id, remaining: .25 },
      { ...focused, tick: .125, remaining: .125 },
      { ...arrived, tick: .125, nodes: [recordRain.id, recordGreeting.id, write.id], shot: isFirst ? 'speaker' : undefined },
    );
    return arrived;
  }
  const firstArrival = arrival('first_arrival', {}, solo, .25, 1, 1.125);
  const secondArrival = arrival('second_arrival', solo, both, .75, 1.125, 1.1875);
  const approachAt = (elapsed: number) => sampleActorAnimation(approach, elapsed, heroine);
  const turnAt = (progress: number) => sampleActorMotion(friend, resolveActorClip(project, turn), progress);
  const together = { [left]: approachAt(.5), [right]: turnAt(1) };
  const meetingStart = { ...secondArrival, lineId: 'meeting' };
  const settled = { ...meetingStart, zoom: 1, actors: together };
  const leaving = { ...settled, lineId: 'departure' };
  const alone = { ...leaving, actors: { [right]: together[right] } };
  const empty = { ...leaving, actors: {} };
  steps.push(
    { ...secondArrival, key: 'save' },
    { ...meetingStart, key: 'advance', node: animate.id, remaining: .5 },
    { ...meetingStart, tick: .25, actors: { ...both, [left]: approachAt(.25) }, remaining: .25 },
    { ...meetingStart, tick: .25, actors: { ...both, [left]: together[left] }, node: motion.id, remaining: .5 },
    { ...meetingStart, tick: .25, actors: { ...together, [right]: turnAt(.5) }, remaining: .25 },
    { ...meetingStart, tick: .25, actors: together, node: curve.id, remaining: .5 },
    { ...settled, tick: .25, zoom: 1.3125, remaining: .25 },
    { ...settled, tick: .25, node: visual.id, caption: 1, breakpoint: pause.id },
    { ...settled, key: 'resume', node: pause.id, caption: 1, remaining: .25 },
    { ...settled, tick: .125, caption: 1, remaining: .125, shot: 'caption' },
    { ...settled, tick: .125, node: hideVisual.id, caption: 1, remaining: .25 },
    { ...settled, tick: .125, caption: .5, remaining: .125 }, { ...settled, tick: .125, node: unlock.id, shot: 'cast' },
    { ...leaving, key: 'advance', breakpoint: hide.id },
    { ...alone, key: 'resume', node: hide.id, departing: { [left]: together[left] }, remaining: .5 },
    { ...alone, tick: .25, departing: { [left]: { ...together[left], opacity: .5 } }, remaining: .25 },
    { ...alone, tick: .25, breakpoint: hide.id },
    { ...empty, key: 'resume', node: hide.id, departing: { [right]: together[right] }, remaining: .5 },
    { ...empty, tick: .25, departing: { [right]: { ...together[right], opacity: .5 } }, remaining: .25 },
    { ...empty, tick: .25, shot: 'empty' }, { ...settled, key: 'back', tick: 1 },
    { ...secondArrival, key: 'back', tick: 1 }, { ...firstArrival, key: 'back', tick: 1 },
    { ...secondArrival, key: 'load', tick: 1 }, { ...firstArrival, key: 'back', tick: 1 },
  );
  const point = (graph: BlueprintGraph, node: BlueprintNode) => ({ graphId: graph.id, nodeId: node.id });
  const breakpoints = [point(entrance, show), point(entrance, camera), point(entrance, delay), point(meeting, pause), point(departure, hide)];
  const input = (graph: BlueprintGraph, node: BlueprintNode, pinId: string, value: number | string | boolean) => {
    const link = graph.links.find(item => item.toNodeId === node.id && item.toPinId === pinId)!;
    return { nodeId: node.id, pinId, value, sourceNodeId: link.fromNodeId };
  };
  const arrivalCall = (fixedInputs: Record<string, number>, variables: typeof initialResults, outputs: Record<string, string>) => ({
    graphId: entrance.id, fixedInputs, inputBindings, outputs,
    snapshot: { ...fixedInputs, [companionCount.id]: variables.companion_count, [rainInput.id]: variables.still_raining, [greetingInput.id]: variables.greeting_text },
    inputs: [
      input(entrance, show, 'x', 1 - fixedInputs[nextPosition.id]), input(entrance, camera, 'zoom', fixedInputs[zoomInput.id]),
      input(entrance, publish, 'value', variables.companion_count), input(entrance, recordRain, 'value', variables.still_raining),
      input(entrance, recordGreeting, 'value', variables.greeting_text), input(entrance, write, 'value', fixedInputs[nextPosition.id]),
    ],
  });
  const calls = [
    arrivalCall(firstInputs, initialResults, firstOutputs), arrivalCall(secondInputs, firstResults, secondOutputs),
    { graphId: meeting.id, inputs: [] }, ...[first, second].map(actor => ({ graphId: departure.id, inputs: [input(departure, hide, 'characterId', actor.characterId)] })),
  ];
  return { scenario: 'stage' as const, steps, calls, breakpoints, variableId, captionId: caption.instanceId, unlockId: heroine.assetId };
}

function buildHideOthers(project: Project) {
  project.characters.push({ id: 'friend', name: '小满', color: '#705599', expressions: [{ id: 'ponder', name: '思考', assetId: 'thinking' }] });
  project.variables.push({ id: 'hide_others', name: '隐藏其他角色', type: 'boolean', initial: false, persistent: false });
  function portrait(identity: { characterId: string; instanceId?: string }, expressionId: string, center: number,
    exit: ActorTransitionRule, lifetime?: 'line' | 'persistent') {
    const character = project.characters.find(item => item.id === identity.characterId)!;
    const assetId = character.expressions.find(item => item.id === expressionId)!.assetId;
    const placement = portraitPlacement(project, character.id, expressionId, center, 1, .5);
    const action = defaultShowCharacter({ ...identity, expressionId, ...placement, presetId: undefined, lifetime,
      transition: 'none', duration: 0, wait: true, actorTransitions: { exit } });
    return { id: stageObjectId({ kind: 'actor', ...identity }), action, pose: { ...placement, assetId, rotation: 0, opacity: 1 } };
  }
  const twin = portrait({ characterId: 'heroine' }, 'wonder', .1, { mode: 'dissolve', duration: .25 });
  const target = portrait(first, 'everyday', .3, { mode: 'dissolve', duration: .125 });
  const walker = portrait({ characterId: 'friend' }, 'ponder', .5, { mode: 'move', duration: .5 }, 'line');
  const instant = portrait({ characterId: 'heroine', instanceId: '3' }, 'wonder', .7, { mode: 'none', duration: 0 });
  const persistent = portrait(second, 'ponder', .9, { mode: 'move', duration: 1 }, 'persistent');
  const display = { ...target.action, transition: 'dissolve', duration: .375 } as const;
  const group = blueprintFromPerformance(project, [display], '默认保留同伴');
  const defaultShow = group.nodes[1];
  const pin = defaultShow.pins.find(item => item.id === 'hideOthers');
  assert.ok(pin?.direction === 'input' && pin.dataType === 'boolean' && pin.defaultValue === false, '隐藏其他角色应为默认关闭的布尔输入');

  const focus = blueprintFromPerformance(project, [display, { kind: 'pause', seconds: .125 }], '根据故事参数隐藏同伴');
  const [, show, delay] = focus.nodes;
  const read = blueprintNodeDefaults('getVariable');
  read.properties.variableId = 'hide_others';
  read.pins[0].dataType = 'boolean';
  focus.nodes.push(read);
  assert.equal(connectBlueprintPins(focus, read.id, 'value', show.id, 'hideOthers'), undefined);
  const replace = blueprintFromPerformance(project, [{ ...twin.action, transition: 'dissolve', duration: .5 }], '切换到另一实例');
  const fixedShow = replace.nodes[1];
  fixedShow.properties.hideOthers = true;
  project.blueprints.push(group, focus, replace);
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [
    { id: 'group', text: '大家在长街上站定。', actions: [
      { kind: 'background', assetId: 'road', transition: 'none' }, twin.action, persistent.action,
      { kind: 'blueprint', blueprintId: group.id },
    ] },
    { id: 'focus', text: '人群散去，阿宁和小满留了下来。', actions: [
      walker.action, instant.action, { kind: 'blueprint', blueprintId: focus.id }, { kind: 'blueprint', blueprintId: focus.id },
    ] },
    { id: 'replace', text: '另一道身影走了过来。', actions: [{ kind: 'blueprint', blueprintId: replace.id }] },
  ];
  requireProjectFormat(project, pageAndBindingFormat(project));

  const off = { hide_others: false }, on = { hide_others: true };
  type FocusStep = Omit<Step, 'position' | 'results' | 'writeVariables'> & {
    results: typeof off; writeVariables?: typeof off; steady?: string[];
  };
  const steady = [target.id, persistent.id];
  const pair = { [target.id]: target.pose, [persistent.id]: persistent.pose };
  const together = { ...pair, [twin.id]: twin.pose };
  const original = { lineId: 'group', zoom: 1, actors: together, results: off };
  const crowded = { ...original, lineId: 'focus', actors: { ...together, [walker.id]: walker.pose, [instant.id]: instant.pose }, remaining: .125, steady };
  const focused = { lineId: 'focus', zoom: 1, actors: pair, results: on };
  const steps: FocusStep[] = [
    { ...original, node: defaultShow.id, remaining: .375, actors: { ...together, [target.id]: { ...target.pose, opacity: 0 } } },
    { ...original, tick: .375, steady, shot: 'group' },
    { ...crowded, key: 'advance', nodes: [show.id, delay.id], shot: 'before' },
    { ...crowded, writeVariables: on, results: on },
  ];
  for (let frame = 0; frame < 32; frame++) {
    const elapsed = frame / 64;
    const progress = elapsed / .5;
    const departing: Cast = { [walker.id]: { ...walker.pose, x: walker.pose.x + .15 * progress, opacity: 1 - progress } };
    if (elapsed < .25) departing[twin.id] = { ...twin.pose, opacity: 1 - elapsed / .25 };
    steps.push({ ...focused, steady, departing, remaining: .5 - elapsed, tick: frame === 0 ? .125 : 1 / 64,
      node: frame === 0 ? show.id : undefined, shot: frame === 8 ? 'leaving' : undefined });
  }
  const replacement = { ...focused, lineId: 'replace', actors: { [twin.id]: twin.pose, [persistent.id]: persistent.pose } };
  const entering = (opacity: number) => ({ ...replacement.actors, [twin.id]: { ...twin.pose, opacity } });
  steps.push(
    { ...focused, steady, tick: 1 / 64, node: delay.id, remaining: .125, shot: 'after' },
    { ...focused, steady, tick: .125 }, { ...focused, steady, key: 'save' },
    { ...replacement, key: 'advance', node: fixedShow.id, remaining: .5, actors: entering(0), departing: { [target.id]: target.pose } },
    { ...replacement, tick: .0625, remaining: .4375, actors: entering(.125), departing: { [target.id]: { ...target.pose, opacity: .5 } } },
    { ...replacement, tick: .0625, remaining: .375, actors: entering(.25) },
    { ...replacement, tick: .375, shot: 'replacement' },
    { ...focused, key: 'back', tick: 1 }, { ...original, key: 'back', tick: 1, shot: 'restored' },
    { ...focused, key: 'load', tick: 1, shot: 'loaded' },
  );
  const calls = [
    { graphId: group.id, inputs: [] },
    ...[false, true].map(value => ({ graphId: focus.id, inputs: [{ nodeId: show.id, pinId: 'hideOthers', sourceNodeId: read.id, value }] })),
    { graphId: replace.id, inputs: [] },
  ];
  return { scenario: 'hideOthers' as const, steps, calls, breakpoints: [], persistentId: persistent.id, backgroundId: 'road' };
}

function pictures(directory: string, names: string[]) {
  return Promise.all(names.map(async name => PNG.sync.read(await fs.readFile(path.join(directory, `stage-blueprint-${name}.png`)))));
}

function changed(cast: PNG, other: PNG, start: number, end: number, top: number, bottom: number) {
  const { width, height, data } = cast;
  assert.equal(other.width, width);
  assert.equal(other.height, height);
  let pixels = 0;
  for (let row = Math.floor(height * top); row < height * bottom; row++) {
    for (let column = Math.floor(width * start); column < width * end; column++) {
      const offset = (row * width + column) * 4;
      if (Math.abs(data[offset] - other.data[offset]) + Math.abs(data[offset + 1] - other.data[offset + 1]) + Math.abs(data[offset + 2] - other.data[offset + 2]) > 36) pixels++;
    }
  }
  return pixels / (width * height * (end - start) * (bottom - top));
}

async function checkPictures(directory: string) {
  const [caption, cast, empty] = await pictures(directory, ['caption', 'cast', 'empty']);
  assert.ok(changed(cast, caption, .36, .64, .13, .25) > .005, '画面中没有检测到蓝图字幕的显隐');
  for (const center of [.34, .66]) assert.ok(changed(cast, empty, center - .13, center + .13, .29, .63) > .02, `画面中没有检测到 ${center} 处的角色离场`);
}

async function checkHideOthersPictures(directory: string) {
  const [before, after] = await pictures(directory, ['before', 'after']);
  for (const center of [.1, .5, .7]) {
    assert.ok(changed(before, after, center - .06, center + .06, .26, .6) > .02, `隐藏其他角色后没有检测到 ${center} 处的立绘离场`);
  }
  for (const center of [.3, .9]) {
    assert.ok(changed(before, after, center - .04, center + .04, .26, .6) < .001, `目标或持久角色在 ${center} 处发生了变化`);
  }
}

type StageContext = { root: string; resources: string; scratch: string; output: string };

async function runStageFixture({ root, resources, scratch, output }: StageContext, build: typeof buildStage | typeof buildHideOthers) {
  const executable = await godotExecutable(resources, true);
  const session = await createGodotSession(scratch);
  try {
    const relative = path.relative(await fs.realpath(scratch), session.root);
    assert.ok(relative && !path.isAbsolute(relative) && !relative.startsWith('..'), 'Godot 会话必须位于本次隔离目录内');
    let plan!: ReturnType<typeof build>;
    const fixture = await saveAuthorUiFixture(session.root, 'Godot 蓝图舞台', async context => {
      const project = await prepareDialogueFixture(context);
      for (const asset of project.assets.filter(item => item.category === 'portrait')) {
        Object.assign(asset, pngMetadata(await fs.readFile(path.join(context.fixtureDirectory, asset.path))));
      }
      plan = build(project);
      return project;
    });
    if (plan.scenario === 'stage') assert.ok(fixture.project.schemaVersion >= 56, '剧情蓝图绑定故事变量需要工程格式 56');
    assert.deepEqual(validateProject(fixture.project).filter(issue => issue.severity === 'error'), []);
    const story = compileGodotStory(fixture.project, { blueprintDebug: true, blueprintBreakpoints: plan.breakpoints }, randomUUID());
    assert.deepEqual(story.diagnostics, []);
    if (plan.scenario === 'hideOthers') {
      const bindings = Object.values(story.book.stageActions).flat();
      for (const value of [false, true]) {
        assert.ok(bindings.some(({ values, action }) => values.hideOthers === value && action.kind === 'show'
          && 'hideOthers' in action && action.hideOthers === value), `显示角色动作缺少布尔值 hideOthers=${value}`);
      }
    }
    assert.deepEqual(await session.prepare(resources, fixture.project, fixture.fixtureDirectory, story, new AbortController().signal), []);
    await fs.writeFile(path.join(session.root, 'stage-blueprint-plan.json'), JSON.stringify(plan), { flag: 'wx' });
    const script = path.join(root, 'tests', 'godot', 'stage_blueprint_acceptance.gd');
    const args = ['--path', session.player, '--max-fps', '60', '--script', script, '--', session.book];
    const prefix = plan.scenario === 'hideOthers' ? 'stage-hide-others' : 'stage-blueprint';
    const { stdout, stderr } = await promisify(execFile)(executable, args, { cwd: session.root, timeout: 40000, windowsHide: true, maxBuffer: 4000000 })
      .finally(async () => {
        for (const file of await fs.readdir(session.root)) {
          if (/^stage-blueprint-(?:report\.json|[a-z]+\.png)$/.test(file)) {
            await fs.copyFile(path.join(session.root, file), path.join(output, file.replace('stage-blueprint', prefix)));
          }
        }
      });
    const log = (stdout + '\n' + stderr).split(/\r?\n/).filter(line => !line.startsWith('VNS_GODOT:')).join('\n');
    assert.doesNotMatch(log, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)/i);
    assert.match(log, /VNS_STAGE_BLUEPRINT_ACCEPTED/);
    const report = JSON.parse(await fs.readFile(path.join(session.root, 'stage-blueprint-report.json'), 'utf8'));
    assert.deepEqual(report.errors, []);
    assert.equal(report.samples.length, plan.steps.length);
    assert.deepEqual(report.calls, plan.calls.map((call, index) => ({ ...call, invocationId: index + 1 })));
    for (const step of plan.steps) if (step.shot) assert.ok((await fs.stat(path.join(session.root, `stage-blueprint-${step.shot}.png`))).size > 0);
    if (plan.scenario === 'hideOthers') {
      await checkHideOthersPictures(session.root);
      console.log(`Godot 隐藏其他角色 ${report.samples.length} 个采样点通过，覆盖默认值、动态接线、同角色多实例、持久角色、并行离场、入场等待、回退与读档。`);
      return;
    }
    const unlockedAt = plan.steps.findIndex(step => step.shot === 'cast');
    assert.ok(unlockedAt > 0);
    for (const [index, sample] of report.samples.entries()) {
      assert.deepEqual(sample.actual.unlocked, index < unlockedAt ? [] : [plan.unlockId], `第 ${index + 1} 步的蓝图显式解锁记录错误`);
    }
    await checkPictures(session.root);
    console.log(`Godot 蓝图舞台 ${report.samples.length} 个采样点通过，覆盖断点继续、说话人、同图连续调用、变量输入快照、等待后写回、角色与镜头演出、字幕、暂停、回退、存读档和素材解锁。`);
  } finally { await session.dispose(); }
}

export async function checkGodotStageBlueprints(context: StageContext) {
  await runStageFixture(context, buildStage);
  await runStageFixture(context, buildHideOthers);
}
