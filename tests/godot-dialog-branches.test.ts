import assert from 'node:assert/strict';
import test from 'node:test';
import { createDialogBranchesProject } from './fixtures/godot-dialog-branches';
import { uiButtonClickPlan } from '../src/core/ui-click-plan-structure';
import { compiledButtonUses } from '../src/runtime/godot-ui-click-plan';
import { compileGodotStory } from '../src/runtime/godot-story';

function routeFixture() {
  const project = createDialogBranchesProject();
  const button = project.ui.components.find(item => item.kind === 'button' && uiButtonClickPlan(project.ui, item)?.plan?.steps.some(step => step.id === 'review_route'))!;
  return { project, button, plan: uiButtonClickPlan(project.ui, button)!.plan! };
}

test('标题弹窗按稳定结果分流，使用点击实参并把本次选择传给同步蓝图', () => {
  const project = createDialogBranchesProject(), original = structuredClone(project);
  const { book, warnings, diagnostics } = compileGodotStory(project, { flowStart: 'title' }, 'dialog');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(warnings, []);
  const steps = book.title!.items.find(layer => layer.action === 'load')!.button!.clickPlan!.steps;
  assert.deepEqual(steps.map(step => step.kind), ['dialog', 'dialog', 'events', 'condition', 'builtin']);
  const [select, review, call] = steps;
  assert.equal(select.kind, 'dialog');
  assert.equal(select.inputs.prompt.base.kind, 'template');
  assert.equal(select.inputs.snapshot_count.initial, 12);
  assert.equal(select.inputs.placement.base.kind, 'select');
  const page = book.ui.confirmations![select.confirmation.page];
  assert.deepEqual(Object.values(page.resultActions).sort(), ['cancel', 'one', 'two']);
  assert.deepEqual(select.branches.find(branch => branch.value === 'cancel')!.steps, [{ kind: 'stop' }]);
  const routes = select.branches.filter(branch => branch.value !== 'cancel');
  assert.deepEqual(Object.fromEntries(routes.map(branch => [branch.value, branch.outputs.quantity])), { one: 1, two: 2 });
  for (const branch of routes) assert.deepEqual(branch.steps.map(step => step.kind), ['events']);
  assert.equal(review.kind, 'dialog');
  assert.deepEqual(review.branches.map(branch => branch.value), ['confirm']);
  assert.equal(review.branches[0].outputs.actionId, 'confirm');
  assert.equal(review.inputs.message.base.kind, 'template');
  assert.deepEqual(review.inputs.message.base.parts[1], { kind: 'stepOutput', stepId: select.id, outputId: 'quantity' });
  assert.equal(call.kind, 'events');
  assert.deepEqual(call.events[0].inputs!.answer.base, review.inputs.message.base.parts[1]);
  const start = book.title!.items.find(layer => layer.action === 'start')!.button!;
  assert.ok(compiledButtonUses(start, 'start'));
  assert.ok(!compiledButtonUses(start, 'load'));
  const choice = start.clickPlan!.steps[0];
  assert.equal(choice.kind, 'dialog');
  const condition = choice.branches.find(branch => branch.value === 'one')!.steps[0];
  assert.equal(condition.kind, 'condition');
  const open = condition.branches.find(branch => branch.value)!.steps;
  assert.deepEqual(open.map(step => step.kind), ['dialog', 'builtin']);
  assert.equal(open[0].kind, 'dialog');
  assert.equal(open[0].branches[0].outputs.confirmed, true);
  assert.deepEqual(project, original);
});

test('多轮询问只编译一次公共后续，保留点击前确认和未匹配结果的停止语义', () => {
  const { project, button, plan } = routeFixture();
  button.confirmBeforeClick = { inputs: { message: '继续选择航线吗？' } };
  const first = plan.steps[0];
  assert.equal(first.kind, 'dialog');
  const calls = Array.from({ length: 24 }, (_, index) => ({ ...first, id: 'select_' + index,
    branches: [{ value: 'one', steps: [] }, { value: 'two', steps: [] }] }));
  plan.steps = [...calls, { ...first, id: 'final', branches: undefined, passActionId: 'two' }, { id: 'read', kind: 'builtin', action: 'load' }];
  const { book, diagnostics, warnings } = compileGodotStory(project, { flowStart: 'title' }, 'chain');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(warnings, []);
  const compiled = book.title!.items.find(layer => layer.id === button.id)!.button!;
  assert.equal(compiled.confirmation?.message, '继续选择航线吗？');
  const steps = compiled.clickPlan!.steps;
  assert.equal(steps.length, 26);
  assert.equal(steps.filter(step => step.kind === 'dialog' && step.branches.every(branch => !branch.steps.length)).length, 25);
  const last = steps.at(-2)!;
  assert.equal(last.kind, 'dialog');
  assert.deepEqual(last.branches.map(branch => branch.value), ['two']);
  assert.deepEqual(steps.at(-1), { kind: 'builtin', action: 'load' });
});

test('下一次询问使用前一轮返回的图片时，保留不同航线的资源并排除取消结果', () => {
  const { project, button } = routeFixture();
  const { book, diagnostics, warnings, media } = compileGodotStory(project, { flowStart: 'title' }, 'images');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(warnings, []);
  assert.deepEqual([...media.keys()].sort(), ['one', 'two']);
  const [first, review] = book.title!.items.find(layer => layer.id === button.id)!.button!.clickPlan!.steps;
  assert.equal(first.kind, 'dialog');
  assert.equal(review.kind, 'dialog');
  assert.deepEqual(review.inputs.cover.base, { kind: 'stepOutput', stepId: first.id, outputId: 'picture' });
  for (const branch of first.branches) assert.equal(branch.outputs.picture, branch.value);
  const page = book.ui.confirmations![review.confirmation.page];
  const image = page.layers.find(layer => layer.bindings?.image)?.bindings?.image;
  assert.ok(image && 'base' in image);
  assert.deepEqual(image.base, { kind: 'pageInput', pageId: page.pageId, parameterId: 'cover' });
});

test('第二轮询问引用了分支内部的结果时停用整个按钮，不能绕过确认直接读档', () => {
  const { project, button, plan } = routeFixture();
  const [first, review] = plan.steps;
  assert.equal(first.kind, 'dialog');
  assert.equal(review.kind, 'dialog');
  first.branches![1].steps.push({ ...structuredClone(review), id: 'inside' });
  review.inputs!.message = { version: 1, type: 'string', base: { kind: 'stepOutput', stepId: 'inside', outputId: 'actionId' } };
  const { warnings, book } = compileGodotStory(project, { flowStart: 'title' }, 'invalid');
  assert.ok(warnings.some(issue => issue.ui?.componentId === button.id && /当前执行路径.*「inside」/.test(issue.message)));
  const blocked = book.title!.items.find(layer => layer.id === button.id)!.button!;
  assert.equal(blocked.action, 'unsupported');
  assert.equal(blocked.clickPlan, undefined);
});

test('缺失弹窗结果按钮时禁止执行后续步骤', () => {
  const project = createDialogBranchesProject();
  const dialog = project.ui.customPages[0];
  const broken = project.blueprints.find(graph => graph.uiPageId === dialog.id && graph.nodes.some(node => node.type === 'finishDataDialog'))!;
  const finish = broken.nodes.find(node => node.type === 'finishDataDialog' && node.properties.actionId === 'two')!;
  broken.links = broken.links.filter(link => link.toNodeId !== finish.id);
  const { warnings, book } = compileGodotStory(project, { flowStart: 'title' }, 'dialog');
  assert.ok(warnings.some(issue => issue.message.includes('弹窗')));
  const blocked = book.title!.items.find(layer => layer.action === 'unsupported')!.button!;
  assert.equal(blocked.events ?? blocked.clickPlan, undefined);
});
