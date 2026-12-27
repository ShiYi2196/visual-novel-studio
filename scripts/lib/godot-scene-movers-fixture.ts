import assert from 'node:assert/strict';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { makeId, type Project } from '../../src/core/model';
import { latestProjectFormat, requireProjectFormat } from '../../src/core/project-format';

export const moverIds = {
  player: makeId('wasd'), partner: makeId('arrows'), sail: makeId('object'), flag: makeId('asset'),
  occupied: makeId('variable'), entries: makeId('variable'), departures: makeId('variable'),
  first: makeId('line'), second: makeId('line'), shore: makeId('scene'), landed: makeId('line'),
};

const colors = {
  water: '#152839', zone: '#22654E', rock: '#DB675C', player: '#39D1BC', partner: '#ED9453', lamp: '#FFD75A',
};

function addCounter(project: Project, variableId: string, name: string) {
  project.variables.push({ id: variableId, name, type: 'number', initial: 0, persistent: false });
  const graph = createBlueprintGraph('function', '累计' + name);
  const read = blueprintNodeDefaults('getVariable', 1);
  const increment = blueprintNodeDefaults('math', 2);
  const write = blueprintNodeDefaults('setVariable', 3);
  read.properties = { scope: 'project', variableId };
  increment.properties = { operation: 'add', b: 1 };
  write.properties = { scope: 'project', variableId };
  graph.nodes.push(read, increment, write);
  project.blueprints.push(graph);
  synchronizeBlueprintSignatures(project);
  for (const [source, output, target, input] of [
    [graph.nodes[0], 'exec', write, 'exec_in'],
    [read, 'value', increment, 'a'],
    [increment, 'result', write, 'value'],
  ] as const) {
    const problem = connectBlueprintPins(graph, source.id, output, target.id, input);
    assert.equal(problem, undefined, graph.name + '连线失败：' + problem);
  }
  synchronizeBlueprintSignatures(project);
  return graph.id;
}

export function buildMoverScene(project: Project) {
  const ids = moverIds;
  project.name = '移动场景 · 双船会合';
  project.playerDefaults = { textSpeed: 0 };
  project.assets.push({ id: ids.flag, name: '渐变帆', kind: 'image', category: 'scene', path: 'assets/flag.png', width: 8, height: 8 });
  project.variables.push({ id: ids.occupied, name: '会合区有船', type: 'boolean', initial: false, persistent: false });
  const enterBlueprintId = addCounter(project, ids.entries, '进入次数');
  const leaveBlueprintId = addCounter(project, ids.departures, '离开次数');
  const bay = project.scenes[0];
  bay.name = '双船湾';
  bay.movement = { keyboard: 'wasd', gamepad: false, pointer: 'off' };
  bay.objects = [
    { id: ids.sail, name: '斜帆', parentId: ids.player, x: -40, y: 0, overrides: {
      assetId: ids.flag, width: 64, height: 16, rotation: -45, scale: .75, layer: 4, shape: 'circle',
    } },
    { id: ids.player, name: '青船', x: 600, y: 300, overrides: {
      color: colors.player, width: 32, height: 20, rotation: 90, scale: 2, layer: 3,
      speed: 160, control: 'wasd', shape: 'circle',
    } },
    { id: makeId('object'), name: '会合区', x: 600, y: 300, overrides: {
      color: colors.zone, width: 240, height: 160, layer: -1, shape: 'circle', collision: 'trigger',
      triggerVariableId: ids.occupied, enterBlueprintId, leaveBlueprintId,
    } },
    { id: ids.partner, name: '橙船', x: 800, y: 380, overrides: {
      color: colors.partner, width: 60, height: 40, layer: 1, speed: 160, control: 'arrows', shape: 'circle',
    } },
    { id: makeId('object'), name: '橙船航灯', parentId: ids.partner, x: 0, y: -52,
      overrides: { color: colors.lamp, width: 18, height: 16, layer: 2 } },
    { id: makeId('object'), name: '圆礁', x: 1020, y: 300, overrides: {
      color: colors.rock, width: 100, height: 40, scale: 2, collision: 'solid', shape: 'circle',
    } },
    { id: makeId('object'), name: '水面', x: 640, y: 360,
      overrides: { color: colors.water, width: 1280, height: 720, layer: -10 } },
  ];
  project.scenes.push({ id: ids.shore, name: '岸上', chapterId: bay.chapterId });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [
    { id: ids.first, text: 'WASD 驾驶青船，方向键驾驶橙船。两船在绿色水域中央会合。', actions: [] },
    { id: ids.second, text: '两船已会合。按空格离开海湾。', actions: [] },
  ];
  const landing = makeId();
  project.nodes.push({ id: landing, kind: 'passage', sceneId: ids.shore, name: '登岸', x: 560, y: 320, next: passage.next,
    lines: [{ id: ids.landed, text: '两船已经离开会合区。', actions: [] }] });
  passage.next = landing;
  requireProjectFormat(project, latestProjectFormat);
}

const meeting = { playerX: 560, playerY: 220, partnerX: 640, partnerY: 300 };
const positions: Record<string, typeof meeting> = {
  'movers-spawn': { playerX: 600, playerY: 300, partnerX: 800, partnerY: 380 },
  'movers-rock': { playerX: 480, playerY: 300, partnerX: 960, partnerY: 300 },
  'movers-saved': meeting,
  'movers-loaded': meeting,
  'movers-back': meeting,
};

export function checkMoverImage(name: string, expectPixel: (horizontal: number, vertical: number, color: string, tolerance?: number) => void) {
  const { playerX, playerY, partnerX, partnerY } = positions[name];
  expectPixel(708, 366, colors.zone);
  expectPixel(1105, 330, colors.rock);
  expectPixel(1128, 300, colors.water);
  expectPixel(playerX, playerY, colors.player);
  expectPixel(playerX + 14, playerY + 26, colors.player);
  const sailY = playerY - 80;
  expectPixel(playerX - 26, sailY - 26, '#2D62AA', 12);
  expectPixel(playerX + 26, sailY + 26, '#5B62AA', 12);
  expectPixel(playerX + 26, sailY - 26, colors.water);
  expectPixel(playerX - 40, sailY - 40, colors.water);
  expectPixel(partnerX, partnerY, colors.partner);
  expectPixel(partnerX + 24, partnerY + 12, colors.partner);
  expectPixel(partnerX, partnerY - 52, colors.lamp);
  if (name !== 'movers-spawn') {
    expectPixel(600, 300, colors.zone);
    expectPixel(800, 380, colors.water);
    expectPixel(800, 328, colors.water);
  }
}
