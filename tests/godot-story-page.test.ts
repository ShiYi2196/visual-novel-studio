import assert from 'node:assert/strict';
import test from 'node:test';
import { adaptBlueprintNodeToPin, blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { lowerBlueprintGraph } from '../src/core/blueprints/lowering';
import { createUiBuiltinMount, uiBuiltinCornerBadge } from '../src/core/ui-builtin-components';
import { setBlueprintPageOpening } from '../src/core/ui-page-opening';
import { updateUiButtonClickPlan } from '../src/core/ui-click-steps-authoring';
import { compileGodotStory } from '../src/runtime/godot-story';
import { storyPageFixture } from './fixtures/godot-story-page';

function setup() {
  const fixture = storyPageFixture();
  const { project, plan } = fixture;
  const entry = project.blueprints.find(item => item.id === plan.entryId)!;
  const open = entry.nodes.find(item => item.id === plan.showId)!;
  const passage = project.nodes.find(item => item.id === plan.callId);
  assert.ok(passage?.kind === 'passage');
  return { ...fixture, entry, open, passage };
}

test('剧情蓝图直接和嵌套打开同一页面，复用布局并保留返回连线和间接剧情', () => {
  const { project, plan, entry } = setup();
  const before = structuredClone(project);
  const { book, diagnostics, warnings } = compileGodotStory(project, {}, 'handover');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(warnings, []);
  assert.deepEqual(project, before);
  assert.equal(project.nodes.some(node => node.kind === 'minigame'), false);
  assert.equal(book.nodes[plan.callId]?.kind, 'passage');
  assert.equal(book.nodes.log?.kind, 'passage');
  const calls = Object.values(book.pageCalls ?? {});
  assert.equal(calls.length, 1);
  assert.equal(calls[0].variants.length, 1);
  const page = calls[0].variants[0].page;
  assert.equal(page.pageId, plan.pageId);
  assert.equal(page.outputs.lamps, plan.defaultLamps);
  assert.equal(page.playbacks?.[0].target, 'log');
  const compiled = book.programs[entry.id].blocks.flatMap(block => block.statements);
  const suspend = compiled.find(item => item.kind === 'suspend');
  assert.ok(suspend?.kind === 'suspend' && suspend.suspendKind === 'page');
  assert.equal(suspend.resultSlot, `page:${plan.showId}`);
  assert.ok(suspend.resumeTarget);
  assert.equal(compiled.filter(item => item.kind === 'effect' && item.effectId === 'setOutput').length, 3);
  assert.ok(lowerBlueprintGraph(project, entry, { profile: 'godot-component-transaction' }).diagnostics.length);
  assert.ok(lowerBlueprintGraph(project, entry, { profile: 'godot-flow' }).diagnostics.length);
});

test('图标角标随宿主编译，复合按钮在最后一个前景成员之后绘制，停用后不收集图片', () => {
  const { project, plan } = setup();
  const components = project.ui.customPages.find(page => page.id === plan.pageId)!.components;
  const button = components.find(component => component.id === plan.buttons.add)!;
  const image = components.find(component => component.kind === 'image' && component.objectId === button.objectId)!;
  const text = components.find(component => component.kind === 'text' && component.objectId === button.objectId)!;
  const label = createUiBuiltinMount(uiBuiltinCornerBadge, 'label_badge');
  label.builtin.fields = { label: '  已  读  ', position: 'bottomLeft', scale: .2 };
  text.scriptBehaviors = [label];
  const icon = createUiBuiltinMount(uiBuiltinCornerBadge, 'image_badge');
  icon.builtin.fields = { asset: 'lamp', position: 'bottomRight' };
  image.scriptBehaviors = [icon];
  const { book, media, diagnostics, warnings } = compileGodotStory(project, {}, 'badges');
  assert.deepEqual([...diagnostics, ...warnings], []);
  const layers = Object.values(book.pageCalls!)[0].variants[0].page.layers;
  const badge = (id: string) => layers.find(layer => layer.id === id)?.badge;
  assert.equal(badge(button.id)?.after, text.id);
  assert.equal(badge(button.id)?.label, '+1');
  assert.equal(badge(text.id)?.label, '已 读');
  assert.equal(badge(text.id)?.top, false);
  assert.equal(badge(text.id)?.right, false);
  assert.equal(badge(image.id)?.assetId, 'lamp');
  assert.equal(badge(image.id)?.after, undefined);
  assert.ok(media.has('lamp'));
  for (const component of [button, image]) component.scriptBehaviors!.find(mount => mount.builtin?.type === uiBuiltinCornerBadge.type)!.enabled = false;
  const disabled = compileGodotStory(project, {}, 'no-icons');
  assert.deepEqual(disabled.diagnostics, []);
  assert.ok(!disabled.media.has('lamp'));
  assert.equal(Object.values(disabled.book.pageCalls!)[0].variants[0].page.layers.filter(layer => layer.badge).length, 1);
});

test('独立页及弹窗支持输入、自动关闭、禁止 Esc 和指令中的本次页面参数', () => {
  const { project, plan, open } = setup();
  setBlueprintPageOpening(open, { presentation: 'overlay', wait: true, input: 'block', closeOnEscape: false, autoClose: 2.5 });
  updateUiButtonClickPlan(project, plan.pageId, plan.buttons.read, click => {
    click.steps.unshift({ id: 'copy_base', kind: 'setVariable', variableId: 'lamps', value: {
      version: 1, type: 'number', base: { kind: 'pageInput', pageId: plan.pageId, parameterId: 'base' },
    } });
  });
  const { book, diagnostics } = compileGodotStory(project, {}, 'overlay');
  assert.deepEqual(diagnostics, []);
  const page = Object.values(book.pageCalls ?? {})[0].variants[0].page;
  assert.equal(page.opening?.presentation, 'overlay');
  assert.equal(page.opening?.closeOnEscape, false);
  assert.equal(page.opening?.autoClose, 2.5);
  const first = page.layers.find(layer => layer.id === plan.buttons.read)?.button?.clickPlan?.steps[0];
  assert.ok(first?.kind === 'setVariable');
  assert.equal(first.value.base.kind, 'pageInput');
});

test('常驻和临时覆盖页允许显示后继续并保留页面输出默认值', () => {
  for (const opening of [
    { presentation: 'overlay' as const, wait: false, input: 'controls' as const, lifetime: 'game' as const, closeOnEscape: false, autoClose: 0 },
    { presentation: 'overlay' as const, wait: false, input: 'none' as const, lifetime: 'owner' as const, closeOnEscape: false, autoClose: 3 },
  ]) {
    const { project, plan, open, entry } = setup();
    setBlueprintPageOpening(open, opening);
    const page = project.ui.customPages.find(item => item.id === plan.pageId)!;
    const readButton = page.components.find(item => item.id === plan.buttons.read)!;
    const readObjectId = readButton.objectId;
    page.components = page.components.filter(item => item.id !== readObjectId && item.objectId !== readObjectId);
    const { book, diagnostics, warnings } = compileGodotStory(project, {}, 'detached-story-page');
    assert.deepEqual(diagnostics, []);
    assert.deepEqual(warnings, []);
    const call = Object.values(book.pageCalls ?? {}).flatMap(item => item.variants).find(variant => variant.page.pageId === plan.pageId)!;
    assert.equal(call.page.opening?.wait, false);
    assert.equal(call.page.opening?.presentation, 'overlay');
    assert.deepEqual(call.page.outputs, { lamps: plan.defaultLamps });
    const statements = book.programs[entry.id].blocks.flatMap(block => block.statements);
    assert.ok(statements.some(item => item.kind === 'suspend' && item.suspendKind === 'page'));
  }
});

test('剧情打开页面仍需要固定目标、等待和输入设置，常量连线也要定位到调用行', () => {
  for (const pinId of ['pageId', 'wait', 'modalMode']) {
    const { project, plan, open, entry, passage } = setup();
    const literal = adaptBlueprintNodeToPin(blueprintNodeDefaults('literal'), open.pins.find(pin => pin.id === pinId));
    literal.properties.value = pinId === 'pageId' ? plan.pageId : pinId === 'wait' ? true : 'modal';
    entry.nodes.push(literal);
    assert.equal(connectBlueprintPins(entry, literal.id, 'value', open.id, pinId), undefined);
    synchronizeBlueprintSignatures(project);
    const { diagnostics } = compileGodotStory(project, {}, 'linked-page');
    assert.ok(diagnostics.some(issue => issue.nodeId === plan.callId && issue.lineId === passage.lines[0].id
      && issue.message.includes('页面、等待和底层输入方式需要在节点上指定')), JSON.stringify({ pinId, diagnostics }));
  }
});

test('页面已移除、配置互相冲突、输出过期或调用点过晚时定位到实际剧情行', () => {
  for (const fault of ['missing', 'background', 'noninteractive', 'pin', 'late']) {
    const { project, plan, open, passage } = setup();
    if (fault === 'missing') project.ui.customPages = project.ui.customPages.filter(page => page.id !== plan.pageId);
    if (fault === 'background') setBlueprintPageOpening(open, { wait: false });
    if (fault === 'noninteractive') setBlueprintPageOpening(open, { input: 'none', autoClose: 0 });
    if (fault === 'pin') open.pins = open.pins.filter(pin => pin.id !== 'out_lamps');
    if (fault === 'late') passage.lines[0].actions.unshift({ kind: 'startDialogue' });
    const { diagnostics } = compileGodotStory(project, {}, 'invalid-page');
    assert.ok(diagnostics.some(issue => issue.nodeId === plan.callId && issue.lineId === passage.lines[0].id && issue.message.includes('页')),
      JSON.stringify({ fault, diagnostics }));
  }
});
