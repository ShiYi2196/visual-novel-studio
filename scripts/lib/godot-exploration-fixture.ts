import assert from 'node:assert/strict';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { ensureGameRuntimeUiPage } from '../../src/core/game-runtime-ui';
import { createProject, newNode, type ExplorationNode, type Project, type UiComponent } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import type { SceneEntity } from '../../src/core/scene-world';
import { prepareStoryEventStarter } from '../../src/core/story-event-starter';
import { createUiEventGraph, ensureUiClickEvent } from '../../src/core/ui-logic';
import { insertUiObject, uiObjectMembers } from '../../src/core/ui-objects';
import { createOptionalUiPanel } from '../../src/core/ui-optional-panels';
import { calculate } from '../../tests/fixtures/godot-ui-events';

export const colors = {
  water: '#16384F', boat: '#5CE1CE', buoy: '#336983', east: '#B88642', north: '#6556A0',
  grass: '#254A38', scout: '#FFE08A', arch: '#458A66',
  signal: '#22655E', pause: '#405687', receipt: '#8B5826', toggle: '#674785',
};

export function addExplorationHud(project: Project) {
  const page = ensureGameRuntimeUiPage(project);
  const counter = { id: 'hud_clicks', name: '发送信号次数', type: 'number', initial: 0, persistent: false } as const;
  const showReceipt = { id: 'hud_show_receipt', name: '显示信号回执', type: 'boolean', initial: true, persistent: false } as const;
  project.variables.push(counter, showReceipt);
  function button(text: string, background: string, fields: Partial<UiComponent>) {
    const owner = insertUiObject(project, page.id, 'button', {
      name: text, text, action: undefined, ...fields,
      style: { background, hoverBackground: background, textColor: '#FFFFFF', align: 'center', fontSize: 24, radius: 9 },
    });
    const [member] = uiObjectMembers(page.components, owner.id);
    assert.equal(member.kind, 'button');
    assert.equal(member.action, fields.action);
    return member.id;
  }
  const controls = { y: .16, width: .16, height: .09 };
  const signal = button('发送信号', colors.signal, { ...controls, x: .04, shortcut: 'K_j' });
  const pause = button('暂停菜单', colors.pause, { ...controls, x: .22, action: 'pause' });
  const row = insertUiObject(project, page.id, undefined, {
    name: '回执横排', x: .04, y: .28, width: .34, height: .08, layout: { version: 1, flow: 'horizontal', gap: 26 },
  });
  const slot = { parentId: row.id, x: 0, y: 0, width: .47, height: 1 };
  const receipt = insertUiObject(project, page.id, 'text', {
    ...slot, name: '信号回执', text: '信号已送达',
    visibleWhen: { kind: 'compare', variableId: counter.id, operator: 'eq', value: 2 },
    propertyControls: { visible: { mode: 'follow', parameterId: showReceipt.id } },
    style: { background: colors.receipt, textColor: '#FFFFFF', align: 'center', fontSize: 24, radius: 9 },
  });
  const toggle = button('切换回执', colors.toggle, slot);
  const buttons = { signal, pause, toggle };
  const graph = createUiEventGraph(project, page.id, page.name);
  const click = ensureUiClickEvent(project, graph, buttons.signal, page.id);
  calculate(graph, click, counter.id, 'add', 1);
  const toggleClick = ensureUiClickEvent(project, graph, buttons.toggle, page.id);
  const read = blueprintNodeDefaults('getVariable', graph.nodes.length);
  read.properties = { scope: 'project', variableId: showReceipt.id };
  const negate = blueprintNodeDefaults('not', graph.nodes.length + 1);
  const write = blueprintNodeDefaults('setVariable', graph.nodes.length + 2);
  write.properties = { ...read.properties, value: false };
  graph.nodes.push(read, negate, write);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, toggleClick.id, 'exec', write.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, read.id, 'value', negate.id, 'a'), undefined);
  assert.equal(connectBlueprintPins(graph, negate.id, 'result', write.id, 'value'), undefined);
  requireProjectFormat(project, pageAndBindingFormat(project));
  return { pageId: page.id, graphId: graph.id, clickId: click.id, toggleClickId: toggleClick.id, receiptId: receipt.id, buttons };
}

export function explorationProject(route: 'free' | 'linked'): Project {
  const project = createProject(route === 'free' ? '自由探索 · 无尽海湾' : '自由探索 · 登岛', { confirmationLayout: true });
  createOptionalUiPanel(project, 'pause');
  project.ui.menuShortcutPage = 'pause';
  project.playerDefaults = { textSpeed: 0, skipAll: true };
  const chapterId = project.chapters[0].id;
  const sail = newNode('exploration', 'bay');
  assert.ok(sail.kind === 'exploration');
  assert.equal(sail.name, '自由探索');
  assert.deepEqual(sail.exits, []);
  sail.id = 'sail';
  project.nodes = [
    { id: project.entryId, kind: 'start', sceneId: 'bay', name: '开始', x: 40, y: 300, next: sail.id },
    sail,
  ];
  const counter = { id: 'visits', name: '触发区进入次数', type: 'number', initial: 0, persistent: false } as const;
  project.variables.push(counter);
  const { graph } = prepareStoryEventStarter(project, { kind: 'counter', variableId: counter.id, name: counter.name, value: 1 });
  project.blueprints.push(graph);
  function zone(id: string, name: string, horizontal: number, vertical: number, color: string, width = 96): SceneEntity {
    const triggerVariableId = 'at_' + id;
    project.variables.push({ id: triggerVariableId, name: '位于' + name, type: 'boolean', initial: false, persistent: false });
    return { id, name, x: horizontal, y: vertical, overrides: {
      color, width, height: 112, layer: -1, collision: 'trigger', triggerVariableId, enterBlueprintId: graph.id,
    } };
  }
  const bay: SceneEntity[] = [
    { id: 'water', name: '海面', x: 640, y: 360, overrides: { width: 1280, height: 720, color: colors.water, layer: -2 } },
    { id: 'boat', name: '小船', x: 320, y: 300, overrides: { width: 40, height: 40, color: colors.boat, speed: 320 } },
    zone('buoy', '浮标', 560, 300, colors.buoy),
  ];
  project.scenes = [{ id: 'bay', name: '海湾', chapterId, objects: bay,
    movement: { keyboard: 'arrows', gamepad: true, pointer: 'always' } }];
  if (route === 'linked') {
    bay.push(zone('east', '东码头', 800, 300, colors.east), zone('north', '北码头', 560, 100, colors.north));
    sail.exits = [
      { id: 'shortcut', name: '直达码头', objectId: 'north', target: 'legacy' },
      { id: 'to_island', name: '前往海岛', objectId: 'east', target: 'walk' },
    ];
    project.scenes.push(
      { id: 'island', name: '海岛', chapterId, movement: { keyboard: 'wasd', gamepad: true, pointer: 'always' }, objects: [
        { id: 'grass', name: '草地', x: 640, y: 360, overrides: { width: 1280, height: 720, color: colors.grass, layer: -2 } },
        { id: 'scout', name: '旅人', x: 640, y: 300, overrides: { width: 40, height: 40, color: colors.scout, speed: 320 } },
        zone('arch', '灯塔拱门', 640, 300, colors.arch, 192),
      ] },
      { id: 'quay', name: '码头', chapterId, movement: { keyboard: 'arrows', gamepad: true, pointer: 'off' }, objects: [
        { id: 'cart', name: '货车', x: 320, y: 300, overrides: { width: 40, height: 40, color: colors.boat, speed: 320 } },
      ] },
    );
    const walk: ExplorationNode = { id: 'walk', kind: 'exploration', name: '岛上漫步', sceneId: 'island', x: 560, y: 300,
      exits: [{ id: 'enter_tower', name: '进入灯塔', objectId: 'arch', target: 'arrival' }] };
    project.nodes.push(
      walk,
      { id: 'arrival', kind: 'passage', name: '抵达灯塔', sceneId: 'island', x: 820, y: 300, next: walk.id, lines: [
        { id: 'light', text: '灯塔的光越过了海湾。', actions: [] },
        { id: 'home', text: '远处的船亮起了归航的信号。', actions: [] },
      ] },
      { id: 'legacy', kind: 'passage', name: '码头送货', sceneId: 'quay', x: 560, y: 60, next: 'finish',
        lines: [{ id: 'cargo', text: '货车沿码头缓慢前进。', actions: [] }] },
      { id: 'finish', kind: 'end', name: '返回标题界面', sceneId: 'quay', x: 820, y: 60 },
    );
  }
  requireProjectFormat(project, pageAndBindingFormat(project));
  return project;
}
