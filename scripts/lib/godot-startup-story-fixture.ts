import assert from 'node:assert/strict';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { addGameFlowStep } from '../../src/core/game-flow-graph';
import type { Project, StoryLine } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { updateUiButtonClickPlan } from '../../src/core/ui-click-steps-authoring';
import { ensureUiClickEvent } from '../../src/core/ui-logic';
import { insertUiAuthoringObject } from '../../src/core/ui-object-recipes';
import { uiObjectMembers } from '../../src/core/ui-objects';
import type { GodotStartupStep } from '../../src/runtime/godot-startup';
import type { compileGodotStory } from '../../src/runtime/godot-story';
import { calculate } from '../../tests/fixtures/godot-ui-events';
import { defaultPageParts } from './default-page-parts';

const lines = {
  ordinary: '我们按照原定航线驶向内港。',
  log_open: '翻开日志，第一页记着灯塔的坐标。',
  log_end: '最后一页夹着一张海图。',
  sea_open: '我们调转船头，驶向外海。',
  sea_end: '海岸线消失在身后的薄雾里。',
};

function line(id: keyof typeof lines): StoryLine {
  return { id, text: lines[id], textPresentation: { speed: 'instant' }, actions: [] };
}

export function prepareStartupStory(project: Project, pageId: string) {
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [line('ordinary')];
  project.nodes.push(
    { ...passage, id: 'harbor_log', name: '灯塔日志', y: 360, lines: [line('log_open'), line('log_end')] },
    { ...passage, id: 'open_sea', name: '外海航线', y: 600, lines: [line('sea_open'), line('sea_end')] },
  );
  project.variables.push(
    { id: 'receipt', name: '读完日志后的印章数', type: 'number', initial: 0, persistent: false },
    { id: 'completed', name: '开场页后续流程执行次数', type: 'number', initial: 0, persistent: true },
  );
  const page = project.ui.customPages.find(item => item.id === pageId)!;
  const close = defaultPageParts(page).closeInput.id;
  const button = (text: string, left: number) => {
    const owner = insertUiAuthoringObject(project, pageId, 'button', {
      name: text, text, action: undefined, x: left, y: .55, width: .22, height: .1,
    });
    return uiObjectMembers(page.components, owner.id).find(member => member.kind === 'button')!.id;
  };
  const read = button('查阅灯塔日志', .26);
  const jump = button('直接驶向外海', .52);
  project.ui.pageVariables = { [pageId]: [{ id: 'stamps', name: '日志印章', type: 'number', initial: 0 }] };
  const graph = project.blueprints.find(item => item.uiPageId === pageId)!;
  const click = ensureUiClickEvent(project, graph, read, pageId);
  const stamped = calculate(graph, click, 'stamps', 'add', 1, true);
  const call = blueprintNodeDefaults('playStory', graph.nodes.length);
  Object.assign(call.properties, { mode: 'call', nodeId: 'harbor_log',
    entryTransition: JSON.stringify({ mode: 'dissolve', duration: .25 }) });
  graph.nodes.push(call);
  const complete = createBlueprintGraph('function', '记录开场页正常完成');
  calculate(complete, complete.nodes[0], 'completed', 'add', 1);
  project.blueprints.push(complete);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, stamped.id, 'exec_out', call.id, 'exec_in'), undefined);
  calculate(graph, call, 'stamps', 'add', 1, true);
  updateUiButtonClickPlan(project, pageId, read, plan => {
    plan.steps = [{ id: 'collect_receipt', kind: 'setVariable', variableId: 'receipt', value: {
      version: 1, type: 'number', base: { kind: 'pageState', pageId, variableId: 'stamps' },
    } }];
  });
  updateUiButtonClickPlan(project, pageId, jump, plan => {
    plan.steps = [
      { id: 'change_course', kind: 'playStory', mode: 'jump', entry: { kind: 'passage', id: 'open_sea' } },
      { id: 'unexpected_return', kind: 'blueprint', graphId: complete.id },
    ];
  });
  addGameFlowStep(project, 'beforeTitle', { kind: 'page', pageId, id: 'log_notice', completion: 'close',
    inputs: { message: '关闭日志后进入标题。' }, opening: { wait: true, autoClose: 2 } });
  addGameFlowStep(project, 'beforeTitle', { kind: 'blueprint', graphId: complete.id });
  addGameFlowStep(project, 'beforeNewGame', { kind: 'page', pageId, id: 'route_notice', completion: 'close',
    inputs: { message: '选择外海航线，或关闭页面按原计划启航。' } });
  addGameFlowStep(project, 'beforeNewGame', { kind: 'blueprint', graphId: complete.id });
  requireProjectFormat(project, pageAndBindingFormat(project));
  return { pageId, read, jump, close, lines };
}

export type StartupStoryPlan = ReturnType<typeof prepareStartupStory>;

export function checkStartupStoryBook(book: ReturnType<typeof compileGodotStory>['book'], plan: StartupStoryPlan) {
  assert.ok(book.startup);
  for (const phase of ['beforeTitle', 'beforeNewGame'] as const) {
    const steps: GodotStartupStep[] = book.startup[phase];
    assert.deepEqual(steps.map(step => step.kind), ['page', 'blueprint']);
    const step = steps[0];
    assert.ok(step.kind === 'page' && step.page.pageId === plan.pageId);
    const { layers, playbacks } = step.page;
    assert.ok(playbacks && playbacks.length === 2);
    const entry = layers.find(layer => layer.id === plan.read)?.button?.events?.[0];
    assert.ok(entry !== undefined && book.uiEvents);
    const call = book.uiEvents.entries[entry].blocks.flatMap(block => block.statements).find(item => item.kind === 'suspend');
    assert.ok(call?.kind === 'suspend' && call.suspendKind === 'story' && call.resumeTarget);
    const index = playbacks.findIndex(item => item.target === 'harbor_log');
    assert.deepEqual(call.payload, { owner: plan.pageId, playback: index });
    assert.deepEqual(playbacks[index], { target: 'harbor_log', mode: 'call', unified: true, transition: { mode: 'dissolve', duration: .25 } });
    const actions = layers.find(layer => layer.id === plan.jump)?.button?.clickPlan?.steps;
    assert.ok(actions?.length === 1 && actions[0].kind === 'story');
    assert.deepEqual(playbacks[actions[0].playback], { target: 'open_sea', mode: 'jump', unified: true });
  }
  for (const target of ['harbor_log', 'open_sea']) assert.equal(book.nodes[target]?.kind, 'passage', target);
}
