import assert from 'node:assert/strict';
import type { PNG } from 'pngjs';
import { newNode, type PassageNode, type Project, type Scene } from '../../src/core/model';
import { prepareStoryEventStarter } from '../../src/core/story-event-starter';
import { coverage, scenes } from './godot-release-fixture';

export const explorationId = 'web_harbor';
const pierColor = '#de9a32';

export function addWebExploration(project: Project, scene: Scene, passage: PassageNode) {
  const start = project.nodes.find(node => node.id === project.entryId);
  assert.ok(start?.kind === 'start' && start.next === passage.id && passage.next && scene.objects);
  const sailing = newNode('exploration', scene.id);
  assert.ok(sailing.kind === 'exploration');
  sailing.id = explorationId;
  start.next = sailing.id;
  const { graph, variable } = prepareStoryEventStarter(project, { kind: 'counter', name: '靠岸次数', value: 1 });
  assert.ok(variable);
  project.variables.push(variable, { id: 'at_pier', name: '已靠岸', type: 'boolean', initial: false, persistent: false });
  project.blueprints.push(graph);
  scene.entryActions = [{ kind: 'background', transition: 'none', assetId: 'dawn' }];
  scene.movement = { keyboard: 'arrows', gamepad: true, pointer: 'auto' };
  scene.objects.push({ id: 'pier', name: '码头', x: project.width * .625, y: project.height * .45, overrides: {
    width: project.width * .1, height: project.height / 6, layer: -1, color: pierColor,
    collision: 'trigger', triggerVariableId: 'at_pier', enterBlueprintId: graph.id,
  } });
  sailing.exits.push({ id: 'dock', name: '返回码头', objectId: 'pier', target: 'check_visits' });
  project.nodes.push(sailing, {
    id: 'check_visits', kind: 'condition', name: '出生与返航各靠岸一次', sceneId: scene.id, x: 580, y: 300,
    condition: { kind: 'compare', variableId: variable.id, operator: 'eq', value: 2 }, yes: passage.id, no: passage.next,
  });
}

export function explorationControls({ width, height }: PNG) {
  const edge = Math.min(width, height);
  const inset = Math.round(edge * .071);
  return {
    stick: { x: Math.round(edge * .155), y: Math.round(height - edge * .175) },
    drag: Math.round(edge * .13), menu: { x: width - inset, y: inset },
  };
}

export function observeHarbor(frame: PNG) {
  const { stick } = explorationControls(frame);
  const horizontal = stick.x / frame.width, vertical = stick.y / frame.height;
  const thumb = coverage(frame, [horizontal - .01, vertical - .015, horizontal + .01, vertical + .015], '#ffffff', 100);
  const sky = coverage(frame, [.1, .17, .58, .32], scenes.dawn.sky);
  const pier = coverage(frame, [.59, .49, .66, .52], pierColor);
  const unobstructedSea = coverage(frame, [.18, .71, .68, .94], scenes.dawn.sea);
  return { thumb, sky, pier, unobstructedSea, matches: thumb > .95 && sky > .95 && pier > .95 && unobstructedSea > .99 };
}

export function observePauseMenu(frame: PNG) {
  const heading = coverage(frame, [.3, .10, .7, .26], '#ffdc85', 36);
  const buttons = coverage(frame, [.3, .26, .7, .88], '#ffdc85', 36);
  return { heading, buttons, matches: heading > .001 && buttons > .001 };
}
