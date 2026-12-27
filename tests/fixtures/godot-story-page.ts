import assert from 'node:assert/strict';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { connectPageToStory, createCustomUiPage } from '../../src/core/game-flow';
import { createProject, projectSchema, type BlueprintGraph, type BlueprintNode, type PassageNode, type Project, type StoryLine } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { createUiBuiltinMount, uiBuiltinCornerBadge } from '../../src/core/ui-builtin-components';
import { updateUiButtonClickPlan } from '../../src/core/ui-click-steps-authoring';
import { ensureUiClickEvent, ensureUiPageEvent } from '../../src/core/ui-logic';
import { setBlueprintPageOpening } from '../../src/core/ui-page-opening';
import { insertUiAuthoringObject } from '../../src/core/ui-object-recipes';
import { uiObjectMembers } from '../../src/core/ui-objects';
import { validateProject } from '../../src/core/validate';
import { calculate } from './godot-ui-events';

const inputs = {
  direct: { title: '东堤灯塔', base: 2 },
  nested: { title: '西岬灯塔', base: 5 },
};
const lines = {
  opening: '换班前，我要核对两座灯塔的灯数。',
  direct: '东堤的三盏灯都登记好了。',
  nested: '我把西岬的交接簿放回桌上。',
  accepted: '西岬的六盏灯已经全部登记在册。',
  cancelled: '西岬的记录留给下一班核对。',
  log: '昨夜海上起雾，守塔人从仓库领了一盏灯。',
  reminder: '交接时，记得把窗边那盏备用灯也算上。',
};
const options = ['记下备用灯的位置', '合上日志'];
const captions = { add: '添一盏灯', read: '查阅旧日志', close: '确认交接', defer: '暂缓交接' };
const defaultLamps = -1;

function wire(graph: BlueprintGraph, source: BlueprintNode, output: string, target: BlueprintNode, input: string) {
  assert.equal(connectBlueprintPins(graph, source.id, output, target.id, input), undefined);
}

function addNode(graph: BlueprintGraph, type: BlueprintNode['type'], properties: BlueprintNode['properties']) {
  const node = blueprintNodeDefaults(type, graph.nodes.length);
  Object.assign(node.properties, properties);
  graph.nodes.push(node);
  return node;
}

function counter(project: Project, variableId: string) {
  const graph = createBlueprintGraph('function', project.variables.find(item => item.id === variableId)!.name);
  calculate(graph, graph.nodes[0], variableId, 'add', 1);
  project.blueprints.push(graph);
  return graph.id;
}

function addStory(project: Project) {
  const sceneId = project.scenes[0].id;
  const line = (key: keyof typeof lines): StoryLine => ({
    id: `line_${key}`, text: lines[key], actions: [], textPresentation: { speed: 'instant' },
  });
  const passage = (id: string, name: string, left: number, top: number, next: string, ...keys: (keyof typeof lines)[]): PassageNode => ({
    id, name, sceneId, kind: 'passage', x: left, y: top, next, lines: keys.map(line),
  });
  const handover = passage('handover', '两座灯塔交接', 600, 80, 'check_record', 'direct', 'nested');
  project.nodes = [
    { id: project.entryId, kind: 'start', name: '开始', sceneId, x: 40, y: 80, next: 'opening' },
    passage('opening', '换班', 320, 80, handover.id, 'opening'),
    handover,
    { id: 'check_record', kind: 'condition', name: '核对西岬回执', sceneId, x: 880, y: 80,
      condition: { kind: 'all', conditions: [
        { kind: 'compare', variableId: 'result', operator: 'eq', value: '已登记' },
        { kind: 'compare', variableId: 'reason', operator: 'eq', value: 'completed' },
        { kind: 'compare', variableId: 'lamps', operator: 'eq', value: 6 },
      ] }, yes: 'accepted', no: 'cancelled' },
    passage('accepted', '完成交接', 1160, 80, 'ending', 'accepted'),
    passage('cancelled', '留给下一班', 1160, 320, 'ending', 'cancelled'),
    { id: 'ending', kind: 'end', name: '结束', sceneId, x: 1440, y: 80 },
    passage('log', '守塔日志', 40, 580, 'decision', 'log', 'reminder'),
    { id: 'decision', kind: 'choice', name: '读完日志', sceneId, x: 320, y: 580, prompt: '要记下来吗？', choices: [
      { id: 'note', text: options[0], target: 'take_note' },
      { id: 'skip', text: options[1], target: 'return_log' },
    ] },
    { id: 'take_note', kind: 'set', name: '记下位置', sceneId, x: 600, y: 580,
      variableId: 'notes', operation: 'add', value: 1, next: 'return_log' },
    { id: 'return_log', kind: 'return', name: '返回交接簿', sceneId, x: 880, y: 580 },
  ];
  return handover;
}

function addDialogue(project: Project) {
  project.ui.pages = { say: { layout: 'custom', showQuickMenu: false } };
  insertUiAuthoringObject(project, 'ui:say', 'text', {
    name: '交接回执', text: '', x: .1, y: .32, width: .8, height: .12,
    visibleWhen: { kind: 'compare', variableId: 'resumed', operator: 'eq', value: 1 },
    style: { align: 'center', fontSize: 28, textColor: '#ffda87' },
    propertyControls: { text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'template', parts: [
      '西岬回执 · ', { kind: 'variable', variableId: 'result' }, ' · ', { kind: 'variable', variableId: 'reason' },
      ' · 灯数 ', { kind: 'variable', variableId: 'lamps' },
    ] } } } },
  });
  insertUiAuthoringObject(project, 'ui:say', 'text', {
    name: '正文', text: '', binding: 'dialogue', x: .1, y: .7, width: .8, height: .2,
    style: { align: 'center', fontSize: 32, textColor: project.ui.textColor },
  });
}

function addCalls(project: Project, pageId: string, passage: PassageNode) {
  const [direct, nested] = passage.lines;
  const before = counter(project, 't0');
  const after = counter(project, 't1');
  direct.actions.push({ kind: 'blueprint', blueprintId: before });
  const entry = connectPageToStory(project, pageId, passage.id, direct.id, true, true, { inputs: inputs.direct });
  direct.actions.push({ kind: 'blueprint', blueprintId: after });

  const caller = createBlueprintGraph('function', '核对西岬交接回执');
  project.blueprints.push(caller);
  const entered = calculate(caller, caller.nodes[0], 'entered', 'add', 1);
  const call = addNode(caller, 'callFunction', { graphId: entry.id, arg_title: inputs.nested.title, arg_base: inputs.nested.base });
  const writes = ['result', 'reason', 'lamps'].map(variableId => addNode(caller, 'setVariable', { variableId }));
  synchronizeBlueprintSignatures(project);
  wire(caller, entered, 'exec_out', call, 'exec_in');
  let previous = call;
  for (const write of writes) {
    wire(caller, previous, 'exec_out', write, 'exec_in');
    wire(caller, call, `out_${write.properties.variableId}`, write, 'value');
    previous = write;
  }
  calculate(caller, previous, 'resumed', 'add', 1);
  nested.actions.push({ kind: 'blueprint', blueprintId: before }, { kind: 'blueprint', blueprintId: caller.id },
    { kind: 'blueprint', blueprintId: after });
  return { callId: passage.id, entryId: entry.id, callerId: caller.id, showId: entry.nodes.find(node => node.type === 'showUiPage')!.id };
}

function addPage(project: Project) {
  const page = createCustomUiPage(project, '灯塔交接簿');
  const pageId = page.id;
  project.ui.pageVariables = { [pageId]: [{ id: 'count', name: '当前灯数', type: 'number', initial: 0 }] };
  project.ui.pageInterfaces = { [pageId]: { version: 1, inputs: [
    { id: 'title', name: '灯塔名称', direction: 'input', dataType: 'string', required: false, defaultValue: '未指定灯塔' },
    { id: 'base', name: '原有灯数', direction: 'input', dataType: 'number', required: false, defaultValue: 0 },
  ], outputs: [
    { id: 'lamps', name: '交接灯数', direction: 'output', dataType: 'number', required: false, defaultValue: defaultLamps },
  ] } };
  insertUiAuthoringObject(project, pageId, 'text', {
    name: '本次交接', text: '', x: .1, y: .34, width: .8, height: .1,
    style: { align: 'center', fontSize: 28, textColor: '#ffda87' },
    propertyControls: { text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'template', parts: [
      { kind: 'pageInput', pageId, parameterId: 'title' }, ' · 原有 ', { kind: 'pageInput', pageId, parameterId: 'base' },
      ' 盏 · 当前 ', { kind: 'pageState', pageId, variableId: 'count' }, ' 盏',
    ] } } } },
  });
  const closeButton = page.components.find(component => component.kind === 'button')!;
  const owner = page.components.find(component => component.id === closeButton.objectId)!;
  closeButton.tooltip = captions.close;
  owner.x = .28;
  owner.y = .63;
  uiObjectMembers(page.components, owner.id).find(member => member.kind === 'text')!.text = captions.close;
  function button(text: string, left: number, top: number) {
    const root = insertUiAuthoringObject(project, pageId, 'button', {
      name: text, text, action: undefined, x: left, y: top, width: .2, height: .1,
      style: { background: '#20586a', hoverBackground: '#29768a', textColor: '#ffffff', fontSize: 26, radius: 9 },
    });
    return uiObjectMembers(page.components, root.id).find(member => member.kind === 'button')!.id;
  }
  const buttons = {
    add: button(captions.add, .28, .49), read: button(captions.read, .52, .49),
    close: closeButton.id, defer: button(captions.defer, .52, .63),
  };
  const addButton = page.components.find(component => component.id === buttons.add)!;
  const badge = createUiBuiltinMount(uiBuiltinCornerBadge, 'add_lamp_badge');
  badge.builtin.fields = { asset: 'lamp', label: '+1', position: 'topRight', scale: .23 };
  addButton.scriptBehaviors = [...(addButton.scriptBehaviors ?? []), badge];
  const graph = project.blueprints.find(item => item.uiPageId === pageId)!;
  const close = graph.nodes.find(node => node.type === 'closeUiPage')!;
  close.properties.result = '已登记';
  const shown = calculate(graph, graph.nodes[0], 'shows', 'add', 1);
  const base = addNode(graph, 'getPageInput', { pageId, parameterId: 'base' });
  const count = { pageId, scope: 'page', variableId: 'count' };
  const initialize = addNode(graph, 'setVariable', count);
  const current = addNode(graph, 'getVariable', count);
  const added = calculate(graph, ensureUiClickEvent(project, graph, buttons.add, pageId), 'count', 'add', 1, true);
  const draft = addNode(graph, 'setPageOutput', { pageId, parameterId: 'lamps' });
  const defer = ensureUiClickEvent(project, graph, buttons.defer, pageId);
  const postpone = addNode(graph, 'closeUiPage', { pageId, result: '暂缓', reason: 'cancelled' });
  synchronizeBlueprintSignatures(project);
  wire(graph, shown, 'exec_out', initialize, 'exec_in');
  wire(graph, base, 'value', initialize, 'value');
  wire(graph, added, 'exec_out', draft, 'exec_in');
  wire(graph, base, 'value', draft, 'value');
  wire(graph, current, 'value', close, 'out_lamps');
  wire(graph, defer, 'exec', postpone, 'exec_in');

  const opened = counter(project, 'opened');
  const returned = counter(project, 'returned');
  updateUiButtonClickPlan(project, pageId, buttons.read, plan => {
    plan.steps = [
      { id: 'open_log', kind: 'blueprint', graphId: opened },
      { id: 'read_log', kind: 'playStory', mode: 'call', nodeId: 'log' },
      { id: 'return_logbook', kind: 'blueprint', graphId: returned },
    ];
  });
  return { pageId, title: page.name, buttons };
}

export type StoryPageRoute = 'normal' | 'seek' | 'loop' | 'reentry' | 'timing' | 'detached' | 'detached-none' | 'detached-owner' | 'detached-lifecycle';

function addLoop(project: Project, entry: BlueprintGraph) {
  project.variables.push({ id: 'round', name: '巡视次数', type: 'number', initial: 0, persistent: false });
  const first = entry.nodes.find(node => node.type === 'showUiPage')!;
  const write = entry.nodes.find(node => node.type === 'setOutput')!;
  const base = entry.nodes.find(node => node.type === 'getInput' && node.properties.inputId === 'base')!;
  const rounds = addNode(entry, 'forLoop', { firstIndex: 1, lastIndex: 1000 });
  const record = addNode(entry, 'setVariable', { variableId: 'round' });
  const condition = addNode(entry, 'compare', { operator: 'eq', b: inputs.direct.base });
  const branch = addNode(entry, 'branch', {});
  const repeat = addNode(entry, 'forLoop', { firstIndex: 1, lastIndex: 2 });
  const second = addNode(entry, 'showUiPage', { ...first.properties });
  second.pageOpening = { ...first.pageOpening };
  synchronizeBlueprintSignatures(project);
  wire(entry, entry.nodes[0], 'exec', rounds, 'exec_in');
  wire(entry, rounds, 'loop_body', record, 'exec_in');
  wire(entry, rounds, 'index', record, 'value');
  wire(entry, rounds, 'completed', branch, 'exec_in');
  wire(entry, base, 'value', condition, 'a');
  wire(entry, condition, 'result', branch, 'condition');
  wire(entry, branch, 'true', first, 'exec_in');
  wire(entry, branch, 'false', repeat, 'exec_in');
  wire(entry, first, 'exec_out', repeat, 'exec_in');
  wire(entry, repeat, 'loop_body', second, 'exec_in');
  for (const read of entry.nodes.filter(node => node.type === 'getInput')) wire(entry, read, 'value', second, 'arg_' + read.properties.inputId);
  wire(entry, repeat, 'completed', write, 'exec_in');
  return second.id;
}

function addReentry(project: Project, entryId: string) {
  project.variables.push({ id: 'inner', name: '重复打开原因', type: 'string', initial: '', persistent: false },
    { id: 'inner_lamps', name: '重复打开灯数', type: 'number', initial: 100, persistent: false });
  const graph = createBlueprintGraph('function', '日志中尝试重开交接簿');
  project.blueprints.push(graph);
  const call = addNode(graph, 'callFunction', { graphId: entryId, arg_title: '日志中的交接', arg_base: 99 });
  const reason = addNode(graph, 'setVariable', { variableId: 'inner' });
  const lamps = addNode(graph, 'setVariable', { variableId: 'inner_lamps' });
  const log = project.nodes.find(node => node.id === 'log');
  assert.ok(log?.kind === 'passage');
  log.lines[0].actions.push({ kind: 'blueprint', blueprintId: graph.id });
  const returned = project.blueprints.find(item => item.name === '读完日志次数')!;
  const delay = addNode(returned, 'delay', { seconds: 10 });
  synchronizeBlueprintSignatures(project);
  wire(graph, graph.nodes[0], 'exec', call, 'exec_in');
  wire(graph, call, 'exec_out', reason, 'exec_in');
  wire(graph, call, 'out_reason', reason, 'value');
  wire(graph, reason, 'exec_out', lamps, 'exec_in');
  wire(graph, call, 'out_lamps', lamps, 'value');
  wire(returned, returned.nodes[0], 'exec', delay, 'exec_in');
  wire(returned, delay, 'exec_out', returned.nodes.find(node => node.type === 'setVariable')!, 'exec_in');
}

function addTimers(project: Project, pageId: string) {
  project.variables.push({ id: 'timer_hits', name: '到期事件数', type: 'number', initial: 0, persistent: false });
  const graph = project.blueprints.find(item => item.uiPageId === pageId)!;
  for (const [interval, amount] of [[2.75, 7], [3, 8], [3.25, 9]]) {
    const timer = addNode(graph, 'eventTimer', { pageId, ...(graph.uiInstanceId && { uiInstanceId: graph.uiInstanceId }), interval, repeat: false });
    const output = addNode(graph, 'setPageOutput', { pageId, parameterId: 'lamps', value: amount });
    synchronizeBlueprintSignatures(project);
    wire(graph, timer, 'exec', output, 'exec_in');
    calculate(graph, output, 'timer_hits', 'add', 1);
  }
}

function addLifecycleCounters(project: Project, pageId: string) {
  const phases = ['created', 'focusGained', 'focusLost', 'closeRequested', 'closed'] as const;
  for (const phase of phases) {
    const id = 'lifecycle_' + phase.replace(/[A-Z]/g, letter => '_' + letter.toLowerCase());
    project.variables.push({ id, name: `页面${phase}`, type: 'number', initial: 0, persistent: false });
    const { graph, node } = ensureUiPageEvent(project, pageId, `交接页面 · ${phase}`, phase);
    const write = calculate(graph, node, id, 'add', 1);
    if (phase === 'closeRequested') {
      const delay = addNode(graph, 'delay', { seconds: 0.4 });
      wire(graph, write, 'exec_out', delay, 'exec_in');
    }
  }
}

export function storyPageFixture(route: StoryPageRoute = 'normal') {
  const project = createProject('灯塔交接');
  project.assets.push({ id: 'lamp', name: '灯标', kind: 'image', path: 'assets/lamp.png' });
  project.variables = Object.entries({
    t0: '台词前置次数', t1: '台词后置次数', entered: '外层调用次数', resumed: '外层返回次数',
    shows: '交接簿显示次数', opened: '翻阅日志次数', returned: '读完日志次数', notes: '摘记次数',
  }).map(([id, name]) => ({ id, name, type: 'number', initial: 0, persistent: false }));
  project.variables.push(
    { id: 'result', name: '交接结果', type: 'string', initial: '待交接', persistent: false },
    { id: 'reason', name: '关闭原因', type: 'string', initial: '待核对', persistent: false },
    { id: 'lamps', name: '已登记灯数', type: 'number', initial: 0, persistent: false },
  );
  const passage = addStory(project);
  addDialogue(project);
  const page = addPage(project);
  const calls = addCalls(project, page.pageId, passage);
  const entry = project.blueprints.find(graph => graph.id === calls.entryId)!;
  const secondId = route === 'loop' ? addLoop(project, entry) : undefined;
  if (route === 'reentry') addReentry(project, calls.entryId);
  if (route === 'timing') addTimers(project, page.pageId);
  if (route === 'detached' || route === 'detached-none' || route === 'detached-owner' || route === 'detached-lifecycle') {
    const readId = page.buttons.read;
    const customPage = project.ui.customPages.find(item => item.id === page.pageId)!;
    const objectId = customPage.components.find(component => component.id === readId)!.objectId;
    customPage.components = customPage.components.filter(component => component.id !== objectId && component.objectId !== objectId);
  }
  const seek = route === 'seek' || route === 'timing';
  if (route === 'detached' || route === 'detached-none' || route === 'detached-owner' || route === 'detached-lifecycle') setBlueprintPageOpening(entry.nodes.find(node => node.id === calls.showId)!,
    { presentation: 'overlay', wait: false, input: route === 'detached-none' || route === 'detached-owner' ? 'none' : 'controls', lifetime: route === 'detached-owner' ? 'owner' : 'game', autoClose: route === 'detached-none' ? 3 : 0, closeOnEscape: false });
  if (route === 'detached-lifecycle') addLifecycleCounters(project, page.pageId);
  if (seek) setBlueprintPageOpening(entry.nodes.find(node => node.id === calls.showId)!,
    { presentation: 'overlay', wait: true, input: 'block', autoClose: 3, closeOnEscape: false });
  synchronizeBlueprintSignatures(project);
  requireProjectFormat(project, pageAndBindingFormat(project));
  const parsed = projectSchema.parse(project);
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  const initial = Object.fromEntries(parsed.variables.map(variable => [variable.id, variable.initial]));
  return {
    project: parsed,
    plan: { ...page, ...calls, inputs, captions, lines, options, initial, defaultLamps, route, seek, secondId },
    shots: route === 'seek' ? ['seek', 'auto-close'] : route === 'timing' ? ['timer-deadline']
      : route === 'detached' ? ['detached-open', 'detached-loaded', 'detached-closed']
      : route === 'detached-none' ? ['detached-none-open', 'detached-none-closed']
      : route === 'detached-owner' ? ['detached-owner-open', 'detached-owner-closed']
      : route === 'detached-lifecycle' ? ['detached-lifecycle-open', 'detached-lifecycle-blurred', 'detached-lifecycle-focused', 'detached-lifecycle-closed']
      : route === 'loop' ? ['loop-loaded', 'branch-defaults'] : route === 'reentry' ? ['reentry', 'cancel-wait']
      : ['opening', 'direct', 'first-return', 'nested', 'edited', 'deferred', 'loaded', 'log', 'choice',
      'returned', 'log-loaded', 'reselect', 'cancelled', 'rollback', 'completed', 'accepted'],
  };
}

