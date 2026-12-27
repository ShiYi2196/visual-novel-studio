import assert from 'node:assert/strict';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { flowStepNodeId } from '../../src/core/game-flow-graph';
import { gameFlowSchema } from '../../src/core/game-flow-schema';
import type { Project, UiComponent } from '../../src/core/model';
import { uiClickLiteral, updateUiButtonActionSlot } from '../../src/core/ui-click-steps-authoring';
import { defaultConfirmationPageId } from '../../src/core/ui-confirmation';
import { calculate } from './godot-ui-events';

export function addButtonNewGames(project: Project, delayedGraphId: string, brokenGraphId: string) {
  const main = project.nodes.find(node => node.kind === 'passage')!;
  project.chapters.push({ id: 'island', name: '离岛番外' });
  project.scenes.push({ id: 'island_scene', chapterId: 'island', name: '离岛开场' });
  const position = { sceneId: 'island_scene', x: 120, y: 120 };
  project.nodes.push(
    { ...position, id: 'island_start', name: '离岛入口', kind: 'start', next: 'island_passage' },
    { ...position, id: 'island_passage', name: '离岛值守', kind: 'passage', next: 'island_end',
      lines: [{ id: 'island_line', text: '远处的离岛亮起了一盏灯。', actions: [], textPresentation: { speed: 'instant' } }] },
    { ...position, id: 'island_end', name: '离岛结束', kind: 'end' },
  );
  project.variables.push(
    { id: 'default_runs', name: '本局常规初始化次数', type: 'number', initial: 0, persistent: false },
    { id: 'custom_runs', name: '本机指定初始化次数', type: 'number', initial: 0, persistent: true },
    { id: 'started_with', name: '初始化前计数', type: 'number', initial: -1, persistent: false },
    { id: 'seed_value', name: '起始值', type: 'number', initial: -1, persistent: false },
    { id: 'hard_mode', name: '困难模式', type: 'boolean', initial: true, persistent: false },
    { id: 'nickname', name: '值守人', type: 'string', initial: '未登记', persistent: false },
  );
  const normal = createBlueprintGraph('function', '常规启程');
  const custom = createBlueprintGraph('function', '指定值守人');
  project.blueprints.push(normal, custom);
  calculate(normal, normal.nodes[0], 'default_runs', 'add', 1);
  const noticeId = 'departure_notice';
  const notice: UiComponent[] = [];
  for (const [id, text, top] of [['read_log', '先查看值守日志', .35], ['sail', '沿所选航线启程', .55]] as const) {
    const objectId = id + '_owner';
    notice.push({ id: objectId, page: 'custom', name: text, kind: 'panel', objectRoot: true,
      text: '', x: .3, y: top, width: .4, height: .12 },
    { id, objectId, page: 'custom', kind: 'button', text, x: 0, y: 0, width: 1, height: 1,
      action: id === 'sail' ? 'return' : undefined, style: { background: '#375972', fontSize: 26, textColor: '#ffffff' } });
  }
  project.ui.customPages.push({ id: noticeId, name: '启程前须知', modal: true, background: '#192638', components: notice });
  project.gameFlow = gameFlowSchema.parse({ schemaVersion: 1, beforeTitle: {},
    transitions: { [flowStepNodeId('notice')]: { mode: 'color', color: '#342145', outDuration: .25, hold: 0, inDuration: .25 } },
    beforeNewGame: [{ id: 'default_setup', kind: 'blueprint', graphId: normal.id }, { id: 'notice', kind: 'page', pageId: noticeId }] });
  custom.exposedInputs = [blueprintPin('seed', '起始值', 'input', 'number', 42), blueprintPin('hard', '困难模式', 'input', 'boolean', true),
    blueprintPin('nickname', '值守人', 'input', 'string', '主线')];
  let previous = custom.nodes[0];
  for (const [source, variableId] of [['counter', 'started_with'], ['seed', 'seed_value'], ['hard', 'hard_mode'], ['nickname', 'nickname']]) {
    const read = blueprintNodeDefaults(source === 'counter' ? 'getVariable' : 'getInput');
    read.properties = source === 'counter' ? { variableId: source } : { inputId: source };
    const write = blueprintNodeDefaults('setVariable');
    write.properties = { variableId };
    custom.nodes.push(read, write);
    synchronizeBlueprintSignatures(project);
    assert.equal(connectBlueprintPins(custom, read.id, 'value', write.id, 'value'), undefined);
    assert.equal(connectBlueprintPins(custom, previous.id, previous.type === 'event' ? 'exec' : 'exec_out', write.id, 'exec_in'), undefined);
    previous = write;
  }
  calculate(custom, previous, 'custom_runs', 'add', 1);
  function button(id: string, text: string, page: 'main' | 'gameOver', top: number, newGame?: UiComponent['newGame']) {
    const objectId = id + '_owner';
    project.ui.components.push(
      { id: objectId, page, text: '', name: text, kind: 'panel', objectRoot: true, x: page === 'main' ? .06 : .3, y: top,
        width: page === 'main' ? .21 : .4, height: .095 },
      { id, page, objectId, text, kind: 'button', x: 0, y: 0, width: 1, height: 1, action: 'start', newGame,
        style: { background: '#375972', fontSize: 26, textColor: '#ffffff' } },
    );
  }
  button('island_entry', '带信号去离岛', 'main', .42, { resetParameters: false, graphId: custom.id,
    inputs: { seed: 0, hard: false, nickname: '' }, target: { kind: 'chapter', id: 'island' },
    transition: { mode: 'fade', duration: 1, color: '#125567' } });
  button('route_entry', '按回执启程', 'main', .54);
  button('broken_entry', '初始化异常', 'main', .66, { graphId: brokenGraphId,
    transition: { mode: 'dissolve', duration: .5, color: '#000000' } });
  button('again', '重新值守', 'gameOver', .65, { graphId: custom.id,
    target: { kind: 'scene', id: main.sceneId } });
  updateUiButtonActionSlot(project, noticeId, 'read_log', plan => {
    plan.steps = [{ id: 'log', kind: 'playStory', entry: { kind: 'passage', id: main.id }, mode: 'call' }];
  });
  updateUiButtonActionSlot(project, 'ui:gameOver', 'again', plan => {
    plan.steps = [{ id: 'reenter', kind: 'sequence', steps: plan.steps }];
  });
  updateUiButtonActionSlot(project, 'ui:main', 'route_entry', plan => {
    plan.steps = [{ id: 'ask_route', kind: 'dialog', pageId: defaultConfirmationPageId,
      inputs: { message: uiClickLiteral('string', '按当前回执选择航线吗？') }, branches: [
        { value: 'cancel', steps: [{ id: 'cancel_route', kind: 'stop' }] },
        { value: 'confirm', steps: [{ id: 'route', kind: 'condition',
          condition: { version: 1, type: 'boolean', base: { kind: 'variable', variableId: 'click_empty' } }, branches: [
            { value: true, steps: [{ id: 'without_receipt', kind: 'builtin', action: 'start', newGame: {
              target: { kind: 'passage', id: 'island_passage' }, transition: { mode: 'dissolve', duration: .5, color: '#000000' },
            } }] },
            { value: false, steps: [{ id: 'with_receipt', kind: 'builtin', action: 'start', newGame: {
              graphId: delayedGraphId, transition: { mode: 'none', duration: .5, color: '#000000' },
            } }] },
          ] }] },
      ] }];
  });
}
