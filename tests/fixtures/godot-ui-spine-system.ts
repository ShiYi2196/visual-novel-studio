import assert from 'node:assert/strict';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { gameRuntimeVisualPage } from '../../src/core/game-runtime';
import { projectSchema, type BlueprintNode } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { createUiEventGraph, ensureUiClickEvent, ensureUiSpineEvent, uiPageComponents } from '../../src/core/ui-logic';
import { insertUiAuthoringObject } from '../../src/core/ui-object-recipes';
import { addUiObjectComponent, insertUiObject } from '../../src/core/ui-objects';
import { calculate } from './godot-ui-events';
import { spineControls } from './godot-ui-spine-controls';

export async function spineSystemControls() {
  const fixture = await spineControls();
  const { project, asset, plan } = fixture;
  const canvas = gameRuntimeVisualPage(project);
  const hud = canvas?.components.find(component => component.kind === 'spine');
  assert.ok(canvas && hud?.spine && hud.assetId === asset.id);
  const titleId = 'ui:main';
  const endingId = 'ui:gameOver';
  project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' }, gameOver: { layout: 'custom' } };
  const owner = insertUiObject(project, titleId, undefined, { name: '标题动画', x: .3125, y: .33, width: .375, height: .375 });
  const title = addUiObjectComponent(project, titleId, owner.id, 'spine', { name: '标题动画', assetId: asset.id, spine: { ...hud.spine } });
  const endingOwner = insertUiObject(project, endingId, undefined, { name: '结束动画', x: .25, y: .27, width: .5, height: .5 });
  const ending = addUiObjectComponent(project, endingId, endingOwner.id, 'spine', { name: '结束动画', assetId: asset.id, spine: { ...hud.spine } });

  function button(pageId: string, text: string, left: number, top: number, width: number, action?: 'start' | 'return') {
    const root = insertUiAuthoringObject(project, pageId, 'button', { name: text, text, action, x: left, y: top, width, height: .095 });
    const member = uiPageComponents(project, pageId).find(item => item.objectId === root.id && item.kind === 'button');
    assert.ok(member);
    return member.id;
  }

  function controls(pageId: string, componentId: string, scope: 'title' | 'ending' | 'hud', name: string) {
    const graph = createUiEventGraph(project, pageId, name + '骨骼控制');
    const prefix = scope + '_';
    const buttons: Record<string, string> = {};
    function node(type: BlueprintNode['type'], properties: BlueprintNode['properties']) {
      const item = blueprintNodeDefaults(type, graph.nodes.length);
      Object.assign(item.properties, properties);
      graph.nodes.push(item);
      return item;
    }
    function wire(source: BlueprintNode, output: string, target: BlueprintNode, input: string) {
      assert.equal(connectBlueprintPins(graph, source.id, output, target.id, input), undefined);
    }
    function variable(id: string, initial: number | string) {
      project.variables.push({ id, name: id, type: typeof initial === 'number' ? 'number' : 'string', initial, persistent: false });
    }

    const play = { animation: plan.animation, loop: false, restart: true };
    const commands = [
      ['play', '从头播放', 'playSpine', play], ['pause', '暂停', 'pauseSpine', { paused: true }],
      ['resume', '继续', 'pauseSpine', { paused: false }], ['zero', '零速', 'setSpineSpeed', { speed: 0 }],
      ['speed', '四倍速', 'setSpineSpeed', { speed: 4 }], ['invalid', '无效动画', 'playSpine', play],
    ] as const;
    for (const [index, [key, text, type, settings]] of commands.entries()) {
      buttons[key] = button(pageId, text, .03 + index * .16, .16, .14);
      const click = ensureUiClickEvent(project, graph, buttons[key], pageId);
      const command = node(type, { componentId, ...settings });
      wire(click, 'exec', command, 'exec_in');
      if (key === 'invalid') wire(node('getVariable', { variableId: 'spine_invalid' }), 'value', command, 'animation');
    }

    for (const trigger of ['completed', 'failed'] as const) {
      const event = ensureUiSpineEvent(project, graph, componentId, pageId, trigger);
      const snapshot = prefix + trigger + '_';
      let tail = event;
      for (const pin of ['assetId', 'animation', 'skin', 'position', 'duration', 'error']) {
        const variableId = snapshot + pin.toLowerCase();
        variable(variableId, pin === 'position' || pin === 'duration' ? -1 : 'pending');
        const write = node('setVariable', { variableId });
        wire(tail, tail === event ? 'exec' : 'exec_out', write, 'exec_in');
        if (pin === 'assetId') {
          const format = node('formatText', { format: '{value}' });
          wire(event, pin, format, 'value');
          wire(format, 'text', write, 'value');
        } else wire(event, pin, write, 'value');
        tail = write;
      }
      const count = snapshot + 'count';
      variable(count, 0);
      calculate(graph, tail, count, 'add', 1);
    }
    return { pageId, componentId, prefix, name, buttons };
  }

  const titlePlan = controls(titleId, title.id, 'title', '标题页');
  titlePlan.buttons.start = button(titleId, '开始游戏', .37, .79, .26, 'start');
  const hudPlan = controls(canvas.id, hud.id, 'hud', '常驻画布');
  const endingPlan = controls(endingId, ending.id, 'ending', '结束页');
  endingPlan.buttons.home = button(endingId, '返回标题', .37, .79, .26, 'return');
  synchronizeBlueprintSignatures(project);
  requireProjectFormat(project, pageAndBindingFormat(project));
  projectSchema.parse(project);
  return { ...fixture, plan: { ...plan, name: '普通页', prefix: '', title: titlePlan, hud: hudPlan, ending: endingPlan } };
}
