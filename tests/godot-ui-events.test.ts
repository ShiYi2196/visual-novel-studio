import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { projectSchema } from '../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { uiButtonClickPlan } from '../src/core/ui-click-plan-structure';
import { convertUiLegacyClickConfirmation, updateUiButtonActionSlot } from '../src/core/ui-click-steps-authoring';
import { buildUiConfirmationLayout } from '../src/core/ui-confirmation-layout';
import { defaultConfirmationPageId } from '../src/core/ui-confirmation';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { compileGodotStory } from '../src/runtime/godot-story';
import { godotUiEvents } from '../src/runtime/godot-ui-events';
import { godotUiStackValue } from '../src/runtime/godot-ui-value';
import { uiActionSlotProject, uiEventProject } from './fixtures/godot-ui-events';
import { uiWaitsProject } from './fixtures/godot-ui-waits';

test('页面事件、文字绑定和点击传参使用所属页面的变量，同名作品参数独立', () => {
  const project = uiWaitsProject();
  const original = structuredClone(project);
  const { book, warnings, diagnostics } = compileGodotStory(project, { flowStart: 'title' }, 'ui');
  assert.deepEqual([...warnings, ...diagnostics], []);
  assert.deepEqual(book.title?.pageDefaults, { counter: 50 });
  assert.deepEqual(book.ui.dialogue?.pageDefaults, { counter: 0 });
  assert.equal(book.title?.ending?.pageDefaults, undefined);
  assert.equal(book.variables.counter, 0);
  const writes = book.uiEvents!.entries.flatMap(entry => entry.blocks.flatMap(block => block.statements))
    .filter(statement => statement.kind === 'effect' && statement.effectId === 'setVariable' && statement.capabilityScope === 'page');
  assert.equal(writes.length, 3);
  const base = { kind: 'pageState', pageId: 'ui:main', variableId: 'counter' } as const;
  const stack = { version: 1, type: 'number', base } as const;
  const input = godotUiStackValue(project, 'ui:main', stack);
  assert.equal(input.initial, 50);
  assert.deepEqual(input.base, base);
  assert.throws(() => godotUiStackValue(project, 'ui:say', stack), /本页变量/);
  assert.deepEqual(project, original);
});

test('已缓存的入口、独立函数和其他页面不能取得本页变量的读写权限', () => {
  const { project, main, click, helper } = uiEventProject();
  const counter = { id: 'counter', type: 'number' as const, name: '本页', initial: 42 };
  project.ui.pageVariables = { 'ui:main': [counter], 'ui:say': [counter] };
  const read = main.nodes.find(node => node.type === 'getVariable')!;
  read.properties.scope = 'page';
  const handlers = [{ graphId: main.id, nodeId: click.id }];
  const events = godotUiEvents(project);
  assert.deepEqual(events.bind('ui:main', handlers, 'click'), [0]);
  assert.throws(() => events.bind('ui:say', handlers, 'click'), /当前页面/);
  read.properties.pageId = 'ui:say';
  assert.throws(() => godotUiEvents(project).bind('ui:main', handlers, 'click'), /所属页面/);
  const helperWrite = helper.nodes.find(node => node.type === 'setVariable')!;
  Object.assign(helperWrite.properties, { scope: 'page', pageId: 'ui:main' });
  assert.throws(() => events.bind('ui:main', [{ graphId: helper.id }], 'click'), /所属页面/);
  assert.equal(events.data()?.entries.length, 1);
});

test('标题按钮同时指向自己的点击事件图时只执行一次，独立入口和替换模式仍按原绑定处理', () => {
  const { project, main, click } = uiEventProject();
  const signal = project.ui.components.find(item => item.id === 'signal')!;
  delete signal.confirmBeforeClick;
  delete signal.events;
  signal.blueprintId = main.id;
  const compile = () => compileGodotStory(project, { flowStart: 'launch' }, 'ui');
  const entries = ({ book }: ReturnType<typeof compile>) => book.title!.items.find(item => item.id === 'signal')!
    .button!.events?.map(index => book.uiEvents!.entries[index].entries[0].id);
  const show = main.nodes.find(node => node.type === 'event')!;
  assert.deepEqual(entries(compile()), [`entry:${click.id}`, `entry:${show.id}`]);
  main.nodes = main.nodes.filter(node => node !== show);
  main.links = main.links.filter(link => link.fromNodeId !== show.id);
  const original = structuredClone(project);
  const story = compile();
  assert.deepEqual([...story.diagnostics, ...story.warnings], []);
  assert.deepEqual(entries(story), [`entry:${click.id}`]);
  const preview = previewUiLogic(project, project.ui.components, 'ui:main', {}, [{ kind: 'click', componentId: signal.id }], { host: 'title' });
  assert.equal(preview.incomplete, false);
  assert.equal(preview.variables.counter, 2);
  assert.deepEqual(project, original);
  signal.clickMode = 'replace';
  assert.ok(compile().warnings.some(issue => issue.ui?.componentId === signal.id && /唯一入口/.test(issue.message)));
});

test('界面事件按显示、点击入口、回调、主要操作分开编译，函数和用户节点复用同一份程序', () => {
  const { project, main, click, before, callback, primary, helper } = uiEventProject();
  const original = structuredClone(project);
  const { book, warnings, diagnostics } = compileGodotStory(projectSchema.parse(project), { flowStart: 'launch' }, 'ui');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(warnings, []);
  const controls = book.title!.items;
  const signal = controls.find(item => item.id === 'signal')!.button!;
  const events = book.uiEvents!;
  assert.equal(signal.action, 'blueprint');
  assert.equal(signal.shortcut, 'J');
  assert.equal(book.ui.confirmations?.length, 1);
  assert.equal(book.ui.confirmations?.[0].pageId, defaultConfirmationPageId);
  assert.equal(signal.confirmation?.page, 0);
  assert.equal(signal.confirmation?.inputs.message, '发送这次信号吗？');
  const tally = book.ui.dialogue!.layers.find(item => item.id === 'tally')!.button!;
  assert.equal(tally.confirmation?.page, signal.confirmation?.page);
  assert.equal(tally.confirmation?.inputs.message, '记录这次值守吗？');
  assert.deepEqual(signal.events!.map(index => events.entries[index].graphId), [before.id, main.id, callback.id, primary.id]);
  assert.equal(events.entries[signal.events![1]].entries[0].id, `entry:${click.id}`);
  assert.equal(events.entries[book.title!.onShow![0]].entries[0].id, `entry:${main.nodes[0].id}`);
  assert.equal(tally.events![0], signal.events![3]);
  assert.deepEqual(Object.keys(events.helpers), [helper.id]);
  assert.ok(!Object.hasOwn(book.programs, primary.id));
  assert.deepEqual(project, original);
});

test('当前点击动作里的询问分支和顺序操作保留独立事件顺序，确认后只执行一次主操作', () => {
  const { project, primary } = uiActionSlotProject();
  const loaded = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  const original = structuredClone(loaded);
  const { book, warnings, diagnostics } = compileGodotStory(loaded, { flowStart: 'launch' }, 'ui');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(warnings, []);
  const depart = book.title!.items.find(item => item.id === 'depart')!.button!;
  assert.equal(depart.action, 'start');
  assert.equal(depart.confirmation?.inputs.message, '准备启程吗？');
  assert.equal(depart.beforeConfirmation?.length, 1);
  assert.equal(depart.events, undefined);
  const tally = book.ui.dialogue!.layers.find(item => item.id === 'tally')!.button!;
  assert.equal(tally.confirmation?.inputs.message, '记录这次值守吗？');
  assert.equal(tally.beforeConfirmation, undefined);
  assert.deepEqual(tally.events?.map(index => book.uiEvents!.entries[index].graphId), [primary.id]);
  assert.equal(book.ui.confirmations?.length, 1);
  assert.deepEqual(loaded, original);
});

test('旧确认转换为询问步骤后保留文案，停用步骤不恢复原按钮蓝图', () => {
  const { project } = uiEventProject();
  convertUiLegacyClickConfirmation(project, 'ui:say', 'tally');
  const control = project.ui.components.find(item => item.id === 'tally')!;
  const button = () => compileGodotStory(project, { flowStart: 'launch' }, 'ui').book.ui.dialogue!.layers.find(item => item.id === 'tally')!.button!;
  assert.equal(control.confirmBeforeClick, undefined);
  assert.equal(button().confirmation?.message, '记录这次值守吗？');
  assert.equal(button().events?.length, 1);
  uiButtonClickPlan(project.ui, control)!.mount.enabled = false;
  assert.equal(button().events, undefined);
  assert.equal(button().confirmation, undefined);
});

test('动作槽替换系统操作后使用新目标，明确配置的取消分支按原图执行', () => {
  const { project, primary } = uiActionSlotProject();
  updateUiButtonActionSlot(project, 'ui:main', 'exit', plan => {
    plan.steps = [{ id: 'read', kind: 'builtin', action: 'load' }];
  });
  const tally = project.ui.components.find(item => item.id === 'tally')!;
  const step = uiButtonClickPlan(project.ui, tally)!.plan!.steps[0];
  assert.equal(step.kind, 'dialog');
  step.branches![1].steps = [{ id: 'another', kind: 'blueprint', graphId: primary.id }];
  const { book, warnings } = compileGodotStory(project, { flowStart: 'launch' }, 'ui');
  assert.equal(book.title!.items.find(item => item.id === 'exit')!.button!.action, 'load');
  const button = book.ui.dialogue!.layers.find(item => item.id === 'tally')!.button!;
  assert.deepEqual(warnings, []);
  const question = button.clickPlan!.steps[0];
  assert.equal(question.kind, 'dialog');
  const cancelled = question.branches.find(branch => branch.value === 'cancel')!;
  assert.equal(cancelled.outputs.reason, 'cancelled');
  assert.equal(cancelled.outputs.confirmed, false);
  assert.equal(cancelled.steps[0].kind, 'events');
  assert.equal(book.uiEvents!.entries[cancelled.steps[0].events[0].entry].graphId, primary.id);
});

test('按钮、子预设和蓝图按各自的调用接收结果，逻辑预演确认等待完成才写入', () => {
  const project = uiWaitsProject();
  const original = structuredClone(project);
  const { book, diagnostics, warnings } = compileGodotStory(project, { flowStart: 'title' }, 'receipt');
  assert.deepEqual([...diagnostics, ...warnings], []);
  const button = book.title!.items.find(item => item.id === 'receipt_main')!.button!;
  const route = button.clickPlan!;
  assert.deepEqual(route.inputs, { prompt: '领取本页回执吗？' });
  assert.deepEqual(route.outputs!.total.base, { kind: 'stepOutput', stepId: 'assign', outputId: 'value' });
  const [ask, child, assignment] = route.steps;
  assert.equal(ask.kind, 'dialog');
  assert.equal(ask.inputs.amount.initial, 50);
  assert.equal(ask.confirmation.resultSources!.confirm.quantity.base.kind, 'pageInput');
  assert.equal(child.kind, 'plan');
  assert.deepEqual(child.inputs.count.base, { kind: 'stepOutput', stepId: 'answer', outputId: 'quantity' });
  assert.equal(child.plan.inputs!.allow, true);
  assert.deepEqual(child.plan.outputs!.total.base, { kind: 'stepOutput', stepId: 'answer', outputId: 'amount' });
  const producer = child.plan.steps[1];
  assert.equal(producer.kind, 'events');
  assert.deepEqual(producer.outputTypes, { amount: 'number', empty: 'boolean', zero: 'number' });
  assert.deepEqual(producer.requiredOutputs, ['amount', 'empty', 'zero']);
  assert.deepEqual(producer.events[0].inputs!.count.base, { kind: 'planInput', inputId: 'count' });
  assert.equal(assignment.kind, 'setVariable');
  assert.deepEqual(assignment.value.base, { kind: 'stepOutput', stepId: 'receipt', outputId: 'total' });
  const dialogue = book.ui.dialogue!.layers.find(layer => layer.id === 'receipt_say')!.button!.clickPlan!.steps[0];
  assert.equal(dialogue.kind, 'dialog');
  assert.equal(dialogue.inputs.amount.initial, 0);
  const click = (componentId: string): UiPreviewEvent => ({ kind: 'click', componentId });
  const tick: UiPreviewEvent = { kind: 'advance', seconds: .25 };
  const simulate = (...events: UiPreviewEvent[]) => previewUiLogic(project, project.ui.components, 'ui:main', {}, events, { host: 'title', timed: true });
  const submitted = [click('receipt_main'), click('receipt_yes_click')];
  assert.equal(simulate(click('receipt_caller')).variables.graph_amount, -2);
  const cancelled = simulate(click('receipt_main'), click('receipt_no_click'));
  assert.equal(cancelled.variables.click_reason, 'cancelled');
  assert.equal(cancelled.variables.click_zero, -5);
  assert.equal(simulate(...submitted).variables.click_amount, -1);
  const accepted = simulate(...submitted, tick, click('receipt_caller'), tick);
  assert.equal(accepted.incomplete, false);
  assert.equal(accepted.variables.click_amount, 54);
  assert.equal(accepted.variables.click_zero, 0);
  assert.equal(accepted.variables.click_empty, false);
  assert.equal(accepted.variables.graph_amount, 57);
  assert.deepEqual(project, original);
});

test('调用预设的中止出口经过计算节点也不能读取本次输出', () => {
  const project = uiWaitsProject();
  const graph = project.blueprints.find(item => item.nodes.some(node => node.type === 'runClickPlan'))!;
  const call = graph.nodes.find(node => node.type === 'runClickPlan')!;
  const abort = graph.links.find(link => link.fromNodeId === call.id && link.fromPinId === 'aborted')!;
  const math = blueprintNodeDefaults('math');
  graph.nodes.push(math);
  assert.equal(connectBlueprintPins(graph, call.id, 'out_total', math.id, 'a'), undefined);
  assert.equal(connectBlueprintPins(graph, math.id, 'result', abort.toNodeId, 'value'), undefined);
  const { book, warnings } = compileGodotStory(project, { flowStart: 'title' }, 'bad-result');
  assert.equal(book.title!.items.find(item => item.id === 'receipt_caller')!.button!.action, 'unsupported');
  assert.ok(warnings.some(issue => issue.ui?.componentId === 'receipt_caller' && issue.message.includes('完成出口')));
  assert.ok(book.title!.items.find(item => item.id === 'receipt_main')!.button!.clickPlan);
});

test('只声明业务输入的数据弹窗不会被补上系统确认的提示或开关', () => {
  const project = uiWaitsProject();
  const page = project.ui.customPages.find(item => item.id === 'receipt_dialog')!;
  const definition = project.ui.pageInterfaces![page.id];
  definition.inputs = definition.inputs.filter(input => input.id !== 'message');
  const caption = page.components.find(component => component.id === 'receipt_text')!;
  delete caption.propertyControls;
  caption.text = '是否领取回执？';
  for (const plan of project.ui.clickPlans!) for (const step of plan.steps) {
    if (step.kind === 'dialog' && step.pageId === page.id) delete step.inputs!.message;
  }
  const { book, warnings, diagnostics } = compileGodotStory(project, { flowStart: 'title' }, 'data-dialog');
  assert.deepEqual([...diagnostics, ...warnings], []);
  const question = book.title!.items.find(item => item.id === 'receipt_main')!.button!.clickPlan!.steps[0];
  assert.equal(question.kind, 'dialog');
  assert.equal(question.confirmation.messageInputId, undefined);
  assert.deepEqual(question.confirmation.inputs, { amount: 50 });
  assert.equal(question.confirmation.resultSources!.confirm.quantity.base.kind, 'pageInput');
  assert.ok(question.branches.every(branch => !Object.hasOwn(branch.outputs, 'confirmed')));
});

test('事件图调用的步骤预设先等待询问，再按完成和中止出口继续', () => {
  const project = uiWaitsProject();
  const plan = project.ui.clickPlans!.find(item => item.id === 'late_receipt')!;
  plan.steps.unshift({ kind: 'dialog', id: 'check_receipt', pageId: defaultConfirmationPageId, inputs: {
    message: { version: 1, type: 'string', base: { kind: 'template', parts: ['核对数量：', { kind: 'planInput', inputId: 'count' }] } },
  } });
  const { book, warnings, diagnostics } = compileGodotStory(project, { flowStart: 'title' }, 'confirm-plan');
  assert.deepEqual([...diagnostics, ...warnings], []);
  const button = book.title!.items.find(item => item.id === 'receipt_caller')!.button!;
  const statements = book.uiEvents!.entries[button.events![0]].blocks.flatMap(block => block.statements);
  assert.ok(statements.some(statement => statement.kind === 'suspend' && statement.suspendKind === 'confirm'));
  assert.ok(statements.some(statement => statement.kind === 'callGraph'));
  assert.equal(statements.filter(statement => statement.kind === 'effect' && statement.capabilityScope === 'project').length, 2);
});

test('子预设按条件返回音效，写入后继续使用本次结果，只打包可选声音', () => {
  const project = uiWaitsProject();
  project.variables.push({ id: 'tone', name: '回执音效', type: 'asset', assetKind: 'audio', initial: '', persistent: false });
  for (const id of ['yes_tone', 'no_tone', 'unused_tone']) project.assets.push({ id, name: id, kind: 'audio', category: 'sound', path: 'assets/' + id + '.wav' });
  project.ui.clickPlans!.push({ version: 1, id: 'choose_tone', name: '选择提示声', reusable: true, steps: [],
    inputs: [{ id: 'alternative', name: '备选', type: 'asset' }],
    outputs: [{ id: 'chosen', name: '选中', type: 'asset', value: { version: 1, type: 'asset', base: { kind: 'select',
      condition: { kind: 'variable', variableId: 'click_empty' }, whenTrue: { kind: 'resource', resource: 'asset', id: 'yes_tone' },
      whenFalse: { kind: 'planInput', inputId: 'alternative' },
    } } }],
  });
  const plan = project.ui.clickPlans!.find(item => item.id === 'receive_main')!;
  delete plan.outputs;
  plan.steps = [
    { id: 'pick', kind: 'plan', planId: 'choose_tone', inputs: { alternative: { version: 1, type: 'asset', base: { kind: 'resource', resource: 'asset', id: 'no_tone' } } } },
    { id: 'save', kind: 'setVariable', variableId: 'tone', value: { version: 1, type: 'asset', base: { kind: 'stepOutput', stepId: 'pick', outputId: 'chosen' } } },
    { id: 'play', kind: 'sound', asset: { version: 1, type: 'asset', base: { kind: 'stepOutput', stepId: 'save', outputId: 'value' } } },
  ];
  const { book, media, diagnostics, warnings } = compileGodotStory(project, { flowStart: 'title' }, 'receipt-sounds');
  assert.deepEqual([...diagnostics, ...warnings], []);
  const sound = book.title!.items.find(item => item.id === 'receipt_main')!.button!.clickPlan!.steps[2];
  assert.equal(sound.kind, 'sound');
  assert.deepEqual(sound.assetIds, ['yes_tone', 'no_tone']);
  assert.deepEqual([...media.keys()].filter(id => id.endsWith('_tone')).sort(), ['no_tone', 'yes_tone']);
});

test('失效端口、嵌套预设跨页读取和分支内部结果均会停用引用按钮', () => {
  for (const fault of ['output', 'scope', 'branch', 'recursive']) {
    const project = uiWaitsProject();
    const plan = project.ui.clickPlans!.find(item => item.id === 'late_receipt')!;
    const returned = plan.outputs![0].value;
    if (fault === 'output') returned.base = { kind: 'stepOutput', stepId: 'answer', outputId: 'missing' };
    if (fault === 'scope') returned.base = { kind: 'pageState', pageId: 'ui:say', variableId: 'counter' };
    if (fault === 'recursive') plan.steps.push({ kind: 'plan', id: 'again', planId: plan.id });
    if (fault === 'branch') {
      const condition = plan.steps[0];
      assert.equal(condition.kind, 'condition');
      condition.branches = [{ value: true, steps: [plan.steps.pop()!] }];
    }
    const { book, warnings } = compileGodotStory(project, { flowStart: 'title' }, 'bad-receipt');
    const button = book.title!.items.find(item => item.id === 'receipt_main')!.button!;
    assert.equal(button.action, 'unsupported', fault);
    assert.equal(button.clickPlan, undefined);
    assert.ok(warnings.some(issue => issue.ui?.componentId === 'receipt_main'), fault);
  }
});

test('作者已清空的自定义确认页不会被默认布局替换', () => {
  const { project } = uiEventProject();
  project.ui.pages!.messageBox = { layout: 'custom' };
  const { book, warnings } = compileGodotStory(project, { flowStart: 'launch' }, 'ui');
  assert.equal(book.title!.items.find(item => item.id === 'signal')!.button!.action, 'unsupported');
  assert.ok(warnings.some(issue => issue.ui?.componentId === 'signal'));
});

test('自定义确认页面沿用作品布局、文字输入和取消设置，复用时不改写页面原件', () => {
  const { project } = uiEventProject();
  const pageId = 'signal_prompt';
  const layout = buildUiConfirmationLayout({ pageId, colors: project.ui, makeId: role => 'signal_' + role, imageMode: 'color' });
  layout.components.find(item => item.id === layout.textId)!.style = { fontSize: 34, textColor: '#ffeebb' };
  project.ui.customPages.push({ id: pageId, name: '值守询问', modal: true, background: '#112233', components: layout.components,
    opening: { presentation: 'overlay', wait: true, input: 'block', closeOnEscape: true }, cancellation: { escape: false, backdrop: true } });
  const button = project.ui.components.find(item => item.id === 'signal')!;
  button.confirmBeforeClick = { pageId, inputs: { message: '确定发出「剧情试玩」信号？' } };
  project.ui.components.find(item => item.id === 'depart')!.confirmBeforeClick = { pageId };
  requireProjectFormat(project, pageAndBindingFormat(project));
  const before = structuredClone(project);
  const { book, diagnostics, warnings } = compileGodotStory(projectSchema.parse(project), { flowStart: 'title' }, 'ui');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(warnings, []);
  const start = book.title!.items.find(item => item.id === 'depart')!.button!.confirmation!;
  const signal = book.title!.items.find(item => item.id === 'signal')!.button!.confirmation!;
  assert.equal(book.ui.confirmations!.length, 2);
  assert.equal(start.page, signal.page);
  assert.equal(start.message, '确认继续吗？');
  assert.equal(signal.message, button.confirmBeforeClick.inputs!.message);
  const page = book.ui.confirmations![start.page];
  assert.equal(page.pageId, pageId);
  assert.equal(page.escape, false);
  assert.equal(page.backdrop, true);
  assert.ok(page.content?.includes(layout.textId));
  assert.deepEqual(page.labels, [{ id: layout.textId, input: 'message' }]);
  assert.equal(page.layers.find(item => item.id === layout.textId)!.style.fontSize, 34);
  assert.deepEqual(project, before);
});

test('无效确认页、错误输入、缺少取消入口或嵌套询问均停用整条操作，不绕过确认执行蓝图', () => {
  for (const cause of ['missing', 'disabled', 'input', 'cancel', 'recursive', 'unbound'] as const) {
    const { project } = uiEventProject();
    const guard = project.ui.components.find(item => item.id === 'signal')!.confirmBeforeClick!;
    const layout = buildUiConfirmationLayout({ pageId: defaultConfirmationPageId, colors: project.ui, makeId: role => 'guard_' + role });
    project.ui.components.push(...layout.components);
    if (cause === 'missing') guard.pageId = 'gone';
    if (cause === 'disabled') project.ui.disabledPages = ['messageBox'];
    if (cause === 'input') guard.inputs = { message: true };
    if (cause === 'cancel') layout.components.find(item => item.id === layout.buttonIds.confirmNo)!.disabled = true;
    if (cause === 'recursive') layout.components.find(item => item.id === layout.buttonIds.confirmYes)!.confirmBeforeClick = {};
    if (cause === 'unbound') layout.components.find(item => item.id === layout.textId)!.propertyControls = undefined;
    const { book, diagnostics, warnings } = compileGodotStory(project, { flowStart: 'title' }, 'ui');
    const button = book.title!.items.find(item => item.id === 'signal')!.button!;
    assert.equal(button.action, 'unsupported', cause);
    assert.equal(button.events, undefined);
    assert.equal(button.confirmation, undefined);
    assert.ok(warnings.some(issue => issue.ui?.componentId === 'signal'), cause);
    assert.deepEqual(diagnostics, []);
  }
});

test('同页显示事件和按钮分开编译，按钮保留等待、后续回调和原来的系统操作', () => {
  const { project, main, click } = uiEventProject();
  const wait = blueprintNodeDefaults('delay');
  wait.properties.seconds = 0.5;
  main.nodes.push(wait);
  assert.equal(connectBlueprintPins(main, click.id, 'exec', wait.id, 'exec_in'), undefined);
  const { book, warnings, diagnostics } = compileGodotStory(project, { flowStart: 'title' }, 'ui');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(warnings, []);
  const signal = book.title!.items.find(item => item.id === 'signal')!.button!;
  assert.equal(signal.action, 'blueprint');
  assert.equal(signal.events!.length, 4);
  const statements = (index: number) => book.uiEvents!.entries[index].blocks.flatMap(block => block.statements);
  assert.ok(statements(signal.events![1]).some(item => item.kind === 'suspend' && item.suspendKind === 'time'));
  assert.ok(!statements(book.title!.onShow![0]).some(item => item.kind === 'suspend'));
  assert.equal(book.title!.items.find(item => item.id === 'depart')!.action, 'start');
});

test('点击编译缓存不能让含等待的入口或嵌套用户节点混入显示事件', () => {
  const { project, primary, helper, callback } = uiEventProject();
  const wait = blueprintNodeDefaults('delay');
  helper.nodes.push(wait);
  assert.equal(connectBlueprintPins(helper, helper.nodes[0].id, 'exec', wait.id, 'exec_in'), undefined);
  const call = blueprintNodeDefaults('callMacro');
  call.properties = { graphId: helper.id, wait: true };
  callback.nodes.push(call);
  assert.equal(connectBlueprintPins(callback, callback.nodes[0].id, 'exec', call.id, 'exec_in'), undefined);
  synchronizeBlueprintSignatures(project);
  const events = godotUiEvents(project);
  const action = [{ graphId: primary.id }];
  assert.throws(() => events.bind('ui:main', action), /显示.*等待/);
  assert.equal(events.data(), undefined);
  assert.deepEqual(events.bindCalls('ui:main', action, {}), [{ entry: 0 }]);
  assert.throws(() => events.bind('ui:main', action), /显示.*等待/);
  assert.throws(() => events.bind('ui:main', [{ graphId: callback.id }]), /显示.*等待/);
  assert.deepEqual(events.bind('ui:main', action, 'click'), [0]);
  assert.equal(events.data()!.entries.length, 1);
  assert.deepEqual(Object.keys(events.data()!.helpers), [helper.id]);
});

test('界面不能借用其他页面的事件、异步调用、递归函数或未授权的数据源', () => {
  for (const change of ['page', 'async', 'recursion', 'source', 'capability'] as const) {
    const { project, primary, helper, dialogue } = uiEventProject();
    const signal = project.ui.components.find(item => item.id === 'signal')!;
    if (change === 'page') signal.blueprintId = dialogue.id;
    if (change === 'async') primary.nodes[1].properties.wait = false;
    if (change === 'recursion') Object.assign(primary.nodes[1].properties, { graphId: primary.id });
    if (change === 'capability') helper.requiredCapabilities = ['minigame'];
    if (change === 'source') {
      const write = blueprintNodeDefaults('setVariable');
      write.properties = { variableId: 'counter', scope: 'page', value: 123 };
      primary.nodes.push(write);
      assert.equal(connectBlueprintPins(primary, primary.nodes[0].id, 'exec', write.id, 'exec_in'), undefined);
    }
    const { book, warnings } = compileGodotStory(project, { flowStart: 'title' }, 'ui');
    assert.equal(book.title!.items.find(item => item.id === 'signal')!.action, 'unsupported', change);
    assert.ok(warnings.some(issue => issue.ui?.componentId === 'signal'), change);
  }
});

test('页面事件不能通过数据线借用其他入口执行的调用结果', () => {
  const { project, main, click, helper } = uiEventProject();
  helper.exposedOutputs = [blueprintPin('total', '结果', 'output', 'number', 0)];
  const call = blueprintNodeDefaults('callMacro');
  call.properties.graphId = helper.id;
  const write = blueprintNodeDefaults('setVariable');
  write.properties.variableId = 'counter';
  main.nodes.push(call, write);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(main, main.nodes[0].id, 'exec', call.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(main, click.id, 'exec', write.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(main, call.id, 'out_total', write.id, 'value'), undefined);
  const { book, diagnostics, warnings } = compileGodotStory(project, { flowStart: 'title' }, 'ui');
  assert.deepEqual(diagnostics, []);
  assert.ok(book.title!.onShow?.length);
  assert.equal(book.title!.items.find(item => item.id === 'signal')!.action, 'unsupported');
  assert.ok(warnings.some(issue => issue.ui?.componentId === 'signal' && issue.message.includes('执行线')));
});
