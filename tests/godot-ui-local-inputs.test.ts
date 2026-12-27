import assert from 'node:assert/strict';
import test from 'node:test';
import { addGameDataParameter, gameDataStack } from '../src/core/game-data';
import type { Diagnostic, Project } from '../src/core/model';
import { uiButtonClickPlan } from '../src/core/ui-click-plan-structure';
import { convertUiLegacyClickConfirmation } from '../src/core/ui-click-steps-authoring';
import { withUiControllerPageInput } from '../src/core/ui-controller-page-ports';
import { addUiRepeatContent } from '../src/core/ui-repeat-authoring';
import { uiRepeatParts } from '../src/core/ui-repeat';
import { prepareGodotChoice } from '../src/runtime/godot-choice';
import { compileGodotStory } from '../src/runtime/godot-story';
import { godotConfirmations } from '../src/runtime/godot-ui-confirmation';
import { projectGodotPage } from '../src/runtime/godot-ui-page';
import { localInputsProject } from './fixtures/godot-ui-local-inputs';

const pageId = 'harbor_confirm';
const pageInput = (parameterId: string) => ({ kind: 'pageInput' as const, pageId, parameterId });

function compile(project: Project) {
  const before = structuredClone(project);
  const { book, diagnostics, warnings } = compileGodotStory(project, { flowStart: 'title' }, 'local');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(warnings, []);
  assert.deepEqual(project, before);
  return book;
}

test('同一确认页的不同调用保留整卡、默认值、零、关闭和空文字，不修改作品', () => {
  const project = localInputsProject();
  const book = compile(project);
  const get = (action: string) => book.title!.items.find(layer => layer.button?.action === action)!.button!.confirmation!;
  const start = get('start'), load = get('load');
  assert.deepEqual(start.inputs, { placement: { x: .05, y: .4, width: .5, height: .4 }, message: '现在出航？', port: '南港', count: 0, guided: false });
  assert.equal(load.inputs.port, '北港');
  const panel = project.ui.customPages.find(page => page.id === pageId)!.components.find(item => item.transformInput)!;
  for (const [call, left, summary] of [[load, .55, '北港 · 记录 3 · 领航 是'], [start, .05, '南港 · 记录 0 · 领航 否']] as const) {
    const page = book.ui.confirmations![call.page];
    assert.equal(page.layout!.nodes.find(item => item.id === `${pageId}/${panel.id}`)?.bindings?.x.initial, left);
    assert.ok(page.layers.some(layer => layer.bindings?.text?.initial === summary));
    assert.ok(page.layers.some(layer => layer.gates?.some(gate => gate.initial === call.inputs.guided)));
  }
  const prompts = godotConfirmations(project, {}, () => {});
  const call = prompts.confirm({ pageId, inputs: { ...start.inputs, port: '', message: '' } });
  const again = prompts.confirm({ pageId, inputs: { ...call.inputs, message: '再次出航？' } });
  assert.equal(call.inputs.port, '');
  assert.equal(call.message, '');
  assert.equal(again.page, call.page);
  assert.equal(again.message, '再次出航？');
});

test('点击动作询问接受固定开关、数字和变换修改器，拒绝把不支持的条件当常量', () => {
  const project = localInputsProject();
  const buttonId = project.ui.components.find(item => item.action === 'load')!.id;
  convertUiLegacyClickConfirmation(project, 'ui:main', buttonId);
  const button = project.ui.components.find(item => item.id === buttonId)!;
  const step = uiButtonClickPlan(project.ui, button)!.plan!.steps[0];
  assert.equal(step.kind, 'dialog');
  step.inputs!.placement.modifiers = [{ id: 'move', kind: 'transform', operation: 'offset', value: { x: -.25 } }];
  const call = compile(project).title!.items.find(layer => layer.id === buttonId)!.button!.confirmation!;
  assert.deepEqual(call.inputs.placement, { x: .55 - .25, y: .125, width: .4, height: .5 });
  assert.equal(call.inputs.guided, true);
  assert.equal(call.inputs.count, 3);
  step.inputs!.message.base = { kind: 'content', binding: 'title' };
  const dynamic = compile(project).title!.items.find(layer => layer.id === buttonId)!.button!.clickPlan!.steps[0];
  assert.equal(dynamic.kind, 'dialog');
  assert.equal(dynamic.inputs.message.initial, project.name);
  assert.equal(dynamic.inputs.message.base.kind, 'content');
  step.inputs!.message.base = { kind: 'variable', variableId: 'missing' };
  const blocked = compileGodotStory(project, { flowStart: 'title' }, 'local');
  assert.equal(blocked.book.title!.items.find(layer => layer.id === buttonId)!.button!.action, 'unsupported');
  assert.ok(blocked.warnings.some(issue => issue.ui?.componentId === buttonId));
});

test('变换可按本页开关选择并应用修改器，单个属性的来源优先', () => {
  const project = localInputsProject();
  const panel = project.ui.customPages.find(page => page.id === pageId)!.components.find(item => item.transformInput)!;
  panel.transformInput = { stack: { version: 1, type: 'uiTransform', base: { kind: 'select', condition: pageInput('guided'),
    whenTrue: pageInput('placement'), whenFalse: { kind: 'design' } }, modifiers: [{ id: 'shift', kind: 'transform', operation: 'offset', value: { x: .125 } }] } };
  panel.propertyControls = { width: { mode: 'follow', stack: { version: 1, type: 'number', base: { kind: 'literal', value: .75 } } } };
  const book = compile(project);
  const pages = book.ui.confirmations!.filter(page => page.pageId === pageId);
  assert.equal(pages.length, 2);
  const fields = pages.map(page => page.layout!.nodes.find(item => item.id === `${pageId}/${panel.id}`)!.bindings!);
  assert.deepEqual(fields.map(field => field.x.initial).sort(), [.25 + .125, .55 + .125]);
  assert.ok(fields.every(field => field.width.initial === .75));
});

test('确认页缺必填变换、输入跨页或引用无效时阻止操作，保留其他按钮', () => {
  for (const reason of ['required', 'wrongPage', 'badType']) {
    const project = localInputsProject();
    const inputs = project.ui.components.find(item => item.action === 'load')!.confirmBeforeClick!.inputs!;
    if (reason === 'required') delete inputs.placement;
    if (reason === 'badType') inputs.guided = 1;
    if (reason === 'wrongPage') {
      const panel = project.ui.customPages.find(page => page.id === pageId)!.components.find(item => item.transformInput)!;
      panel.transformInput = { pageId: 'another_page', parameterId: 'placement' };
    }
    const prompts = godotConfirmations(project, {}, () => {});
    assert.throws(() => prompts.confirm({ pageId, inputs }));
    assert.equal(prompts.pages.length, 0);
    if (reason !== 'wrongPage') assert.equal(prompts.confirm(project.ui.components.find(item => item.action === 'start')!.confirmBeforeClick!).message, '现在出航？');
  }
});

test('控制器可用同一页面的数字和开关输入显示文字或改变显隐', () => {
  const project = localInputsProject();
  const warnings: Diagnostic[] = [];
  const text = project.ui.customPages.find(page => page.id === pageId)!.components.find(item => item.kind === 'text')!;
  const number = withUiControllerPageInput({ ...text, objectId: undefined, propertyControls: undefined }, 'text', { pageId, parameterId: 'count', type: 'number', initial: 9 });
  const target = withUiControllerPageInput(number, 'visible', { pageId, parameterId: 'guided', type: 'boolean', initial: true });
  const page = projectGodotPage(project, pageId, 'confirmation', () => {}, warnings, {}, undefined, { components: [target], problems: [] }, { inputs: { count: 0, guided: false } });
  const [layer] = page.layers(page.rows);
  assert.deepEqual(warnings, []);
  assert.equal(layer.bindings?.text?.initial, '0');
  assert.equal(layer.gates?.[0].initial, false);
  const label = layer.bindings?.text, gate = layer.gates?.[0];
  assert.ok(label && 'base' in label && gate && 'base' in gate);
  assert.deepEqual(label.base, { kind: 'template', parts: [pageInput('count')] });
  assert.deepEqual(gate.base, pageInput('guided'));
});

test('选项行仅编译一次，父区域与子树分开布局，本行文字和按钮按记录读取', () => {
  const project = localInputsProject();
  const choice = compile(project).ui.choice!;
  const repeat = choice.list.repeat!;
  assert.equal(repeat.gap, 12);
  assert.equal(repeat.scrollbar, true);
  assert.equal(repeat.width, 768);
  assert.equal(repeat.height, 72);
  assert.equal(choice.list.frame.height, 360);
  assert.equal(repeat.layout.nodes.find(node => !node.parent)?.values.width, 1);
  assert.ok(choice.layout!.nodes.some(node => node.id === repeat.frame.layoutId));
  assert.ok(!choice.layout!.nodes.some(node => node.id.endsWith('/' + repeat.buttonId)));
  assert.deepEqual(choice.before.map(layer => layer.text), ['选择航线']);
  assert.equal(choice.after.length, 0);
  const button = repeat.layers.find(layer => layer.id === repeat.buttonId)!;
  assert.equal(button.button?.action, 'choiceRow');
  assert.equal(button.bindings?.enabled?.initial, true);
  const text = repeat.layers.find(layer => layer.id === repeat.growing)!.bindings!.text!;
  assert.ok('base' in text);
  assert.deepEqual(text.base, { kind: 'row', field: 'choiceText' });
});

test('本行文字兼容已关联的只读参数，选中时变换保留两个分支', () => {
  const project = localInputsProject();
  const parameterId = addGameDataParameter(project, 'choiceText');
  const text = project.ui.components.find(item => item.page === 'choice' && item.propertyControls?.text)!;
  text.propertyControls = { text: { mode: 'follow', parameterId } };
  const owner = project.ui.components.find(item => item.id === text.objectId)!;
  owner.transformInput = { stack: { version: 1, type: 'uiTransform', base: { kind: 'select', condition: { kind: 'row', field: 'choiceSelected' },
    whenTrue: { kind: 'literal', value: { width: .7 } }, whenFalse: { kind: 'design' } } } };
  const repeat = compile(project).ui.choice!.list.repeat!;
  const words = repeat.layers.find(layer => layer.id === text.id)!.bindings!.text!;
  const width = repeat.layout.nodes.find(node => node.id.endsWith('/' + owner.id))!.bindings!.width;
  assert.ok('base' in words && 'base' in width && width.base.kind === 'select');
  assert.deepEqual(words.base, { kind: 'row', field: 'choiceText' });
  assert.deepEqual(width.base.condition, { kind: 'row', field: 'choiceSelected' });
  assert.equal(width.initial, owner.width);
});

test('编辑器自动创建的行使用图片、文字、点击交互三个组件，显示实际选项', () => {
  const project = localInputsProject();
  const row = project.ui.components.find(item => item.repeat)!;
  const parts = new Set(uiRepeatParts(project.ui.components, row).map(part => part.id));
  project.ui.components = project.ui.components.filter(part => part === row || !parts.has(part.id));
  const [buttonId] = addUiRepeatContent(project, row.id);
  const repeat = compile(project).ui.choice!.list.repeat!;
  assert.equal(repeat.buttonId, buttonId);
  assert.deepEqual(repeat.layers.map(layer => layer.kind).sort(), ['button', 'image', 'text']);
  assert.equal(repeat.layers.find(layer => layer.id === repeat.growing)?.kind, 'text');
  assert.equal(repeat.layers.find(layer => layer.id === buttonId)?.button?.tooltip, '');
});

test('错误行来源、缺操作、限制条数或嵌套确认时回退，避免丢失剧情选项', () => {
  for (const reason of ['field', 'action', 'limit', 'guard']) {
    const project = localInputsProject();
    const button = project.ui.components.find(item => item.recordAction)!;
    if (reason === 'field') project.ui.components.find(item => item.page === 'choice' && item.propertyControls?.text)!.propertyControls!.text.stack = gameDataStack('historyDialogue');
    if (reason === 'action') delete button.recordAction;
    if (reason === 'guard') button.confirmBeforeClick = {};
    if (reason === 'limit') project.ui.components.find(item => item.repeat)!.repeat!.limit = 1;
    const warnings: Diagnostic[] = [];
    assert.equal(prepareGodotChoice(project, () => {}, warnings), undefined, reason);
    assert.equal(warnings[0].code, 'preview.godot.choice');
    assert.match(warnings[0].message, /默认选项/);
  }
});
