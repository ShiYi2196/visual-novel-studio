import assert from 'node:assert/strict';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { connectPageToStory } from '../../src/core/game-flow';
import { projectSchema, type BlueprintNode, type CustomUiPage } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { createUiEventGraph, ensureUiClickEvent, ensureUiSpineEvent } from '../../src/core/ui-logic';
import { insertUiAuthoringObject } from '../../src/core/ui-object-recipes';
import { addUiObjectComponent, insertUiObject } from '../../src/core/ui-objects';
import { spineGamePage } from './godot-ui-spine';

export async function spineControls() {
  const { project, chapter, left, right, hud, asset, template } = await spineGamePage();
  assert.ok(asset.spine);
  const motion = asset.spine.animations.find(item => item.name === left.spine?.animation);
  assert.ok(motion && motion.duration > 0 && asset.spine.skins.includes('default'));
  const animation = motion.name;
  const invalid = 'missing_spine_motion';
  assert.ok(!asset.spine.animations.some(item => item.name === invalid));
  for (const component of [left, right, hud]) component.spine = { ...component.spine, skin: 'default' };
  const page: CustomUiPage = { id: 'spine_controls', name: '骨骼播放控制', modal: true, components: [] };
  project.ui.customPages.push(page);
  const graph = createUiEventGraph(project, page.id, page.name);
  function window(name: string, horizontal: number) {
    const owner = insertUiObject(project, page.id, undefined, { name, x: horizontal, y: .12, width: .375, height: .375 });
    return addUiObjectComponent(project, page.id, owner.id, 'spine', { name, assetId: asset.id, spine: { ...left.spine } });
  }
  const target = window('受控动画', .0625);
  const mirror = window('循环对照', .5625);
  function variable(id: string, initial: number | string) {
    project.variables.push({ id, name: id, type: typeof initial === 'number' ? 'number' : 'string', initial, persistent: false });
  }
  function node(type: BlueprintNode['type'], properties: BlueprintNode['properties']) {
    const item = blueprintNodeDefaults(type, graph.nodes.length);
    Object.assign(item.properties, properties);
    graph.nodes.push(item);
    return item;
  }
  function wire(source: BlueprintNode, output: string, destination: BlueprintNode, input: string) {
    assert.equal(connectBlueprintPins(graph, source.id, output, destination.id, input), undefined);
  }
  function append(source: BlueprintNode, destination: BlueprintNode) {
    wire(source, source.type.startsWith('event') ? 'exec' : 'exec_out', destination, 'exec_in');
    return destination;
  }
  variable('spine_invalid', invalid);
  variable('spine_result', 'pending');
  const buttons: Record<string, string> = {};
  const play = { animation, loop: false, restart: true };
  const commands = [
    ['play', '从头播放', 'playSpine', play], ['pause', '暂停', 'pauseSpine', { paused: true }],
    ['resume', '继续', 'pauseSpine', { paused: false }], ['zero', '零速', 'setSpineSpeed', { speed: 0 }],
    ['speed', '四倍速', 'setSpineSpeed', { speed: 4 }], ['invalid', '无效动画', 'playSpine', play],
  ] as const;
  for (const [index, [key, text, type, settings]] of commands.entries()) {
    const owner = insertUiAuthoringObject(project, page.id, 'button', { name: text, text, action: undefined,
      x: .06 + index % 3 * .31, y: .6 + Math.floor(index / 3) * .15, width: .26, height: .1 });
    const button = page.components.find(item => item.kind === 'button' && item.objectId === owner.id);
    assert.ok(button);
    buttons[key] = button.id;
    const click = ensureUiClickEvent(project, graph, button.id, page.id);
    const command = append(click, node(type, { componentId: target.id, ...settings }));
    if (key === 'invalid') wire(node('getVariable', { variableId: 'spine_invalid' }), 'value', command, 'animation');
  }
  for (const trigger of ['completed', 'failed'] as const) {
    const guard = ensureUiSpineEvent(project, graph, mirror.id, page.id, trigger);
    const guardId = 'mirror_' + trigger;
    variable(guardId, 0);
    append(guard, node('setVariable', { variableId: guardId, value: 1 }));
    const event = ensureUiSpineEvent(project, graph, target.id, page.id, trigger);
    const count = trigger + '_count';
    variable(count, 0);
    const increment = node('math', { operation: 'add', b: 1 });
    wire(node('getVariable', { variableId: count }), 'value', increment, 'a');
    let tail = append(event, node('setVariable', { variableId: count }));
    wire(increment, 'result', tail, 'value');
    for (const pin of ['assetId', 'animation', 'skin', 'position', 'duration', 'error']) {
      const variableId = trigger + '_' + pin.toLowerCase();
      variable(variableId, pin === 'position' || pin === 'duration' ? -1 : 'pending');
      tail = append(tail, node('setVariable', { variableId }));
      if (pin === 'assetId') {
        const format = node('formatText', { format: '{value}' });
        wire(event, pin, format, 'value');
        wire(format, 'text', tail, 'value');
      } else wire(event, pin, tail, 'value');
    }
    if (trigger === 'completed') {
      const close = append(tail, node('closeUiPage', { pageId: page.id, reason: 'completed' }));
      wire(event, 'animation', close, 'result');
    }
  }
  chapter.lines[0].textPresentation = { speed: 'instant' };
  const line = { id: 'spine_return', text: '骨骼动画播放完成。', actions: [] };
  chapter.lines.push(line);
  connectPageToStory(project, page.id, chapter.id, line.id, true, true, { resultVariableId: 'spine_result' });
  synchronizeBlueprintSignatures(project);
  requireProjectFormat(project, pageAndBindingFormat(project));
  projectSchema.parse(project);
  const plan = { pageId: page.id, buttons, assetId: asset.id, animation, duration: motion.duration, invalid, lineId: line.id };
  return { project, asset, template, plan };
}
