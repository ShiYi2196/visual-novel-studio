import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintNodeValuePins } from '../src/core/blueprint';
import { captureBlueprintFragment, parseBlueprintFragment, serializeBlueprintFragment, type BlueprintFragment } from '../src/core/blueprint-clipboard';
import { pasteReviewedBlueprintFragment, reviewBlueprintFragmentPaste } from '../src/core/blueprint-clipboard-mapping';
import { createProject, projectSchema } from '../src/core/model';
import { uiInteractionProjectFormat } from '../src/core/project-format';
import { uiClickLiteral } from '../src/core/ui-click-steps-authoring';
import type { UiClickPlan } from '../src/core/ui-interaction-stack-schema';
import { uiPageOpeningPresets } from '../src/core/ui-page-opening';

const layout = { x: 320, y: 160 };

function fixture() {
  const project = createProject('不分享作品标题');
  project.ui.customPages = [{ id: 'offer', name: '处理选项', modal: true, opening: { ...uiPageOpeningPresets.dialog.value }, components: [] }];
  project.ui.pageInterfaces = { offer: { version: 1, inputs: [{ id: 'amount', name: '数量', direction: 'input', dataType: 'number', required: true }],
    outputs: [{ id: 'receipt', name: '回执', direction: 'output', dataType: 'string', required: false, defaultValue: '未处理' }],
    dialogActions: [{ id: 'apply', label: '放行', role: 'accept' }, { id: 'hold', label: '保留', role: 'other' }, { id: 'dismiss', label: '取消', role: 'cancel' }] } };
  const graph = createBlueprintGraph('ui', '当前页事件'); graph.uiPageId = 'ui:main'; graph.uiInstanceId = 'base';
  project.blueprints.push(graph);
  return { project, graph };
}

function sourceFragment() {
  const source = fixture();
  const motion = { id: 'data_motion', name: '卡片移入', duration: .3, tracks: [{ property: 'x' as const, keys: [{ time: .3, value: .05, easing: 'linear' as const }] }] };
  const nested: UiClickPlan = { id: 'animate_card', name: '展示一张卡片', version: 1, reusable: true,
    steps: [{ id: 'appear', kind: 'animation', presetId: motion.id }, { id: 'finish', kind: 'condition', condition: uiClickLiteral('boolean', true) }],
    outputs: [{ id: 'offered', name: '已展示', type: 'boolean', value: { version: 1, type: 'boolean', base: { kind: 'stepOutput', stepId: 'finish', outputId: 'value' } } }] };
  const root: UiClickPlan = { id: 'offer_flow', name: '选中时展示', version: 1, reusable: true,
    steps: [{ id: 'visit', kind: 'plan', planId: nested.id }],
    outputs: [{ id: 'offered', name: '已展示', type: 'boolean', value: { version: 1, type: 'boolean', base: { kind: 'stepOutput', stepId: 'visit', outputId: 'offered' } } }] };
  source.project.ui.clickPlans = [root, nested, { ...root, id: 'unselected_plan', name: '没有使用的计划' }];
  source.project.ui.animationPresets = [motion];
  const popup = blueprintNodeDefaults('openDataDialog'), execute = blueprintNodeDefaults('runClickPlan');
  popup.properties = { pageId: 'offer', arg_amount: 0 }; execute.properties = { planId: root.id };
  source.graph.nodes.push(popup, execute);
  for (const node of [popup, execute]) synchronizeBlueprintNodeValuePins(source.project, source.graph, node);
  assert.equal(connectBlueprintPins(source.graph, popup.id, 'exec_out', execute.id, 'exec_in'), undefined);
  return { ...source, root, nested, motion, fragment: captureBlueprintFragment(source.project, source.graph, [popup.id, execute.id]) };
}

const review = (target: ReturnType<typeof fixture>, fragment: BlueprintFragment) => reviewBlueprintFragmentPaste(target.project, target.graph, fragment, new Map());

test('v7 消息保留内部连线、闭包步骤和弹窗结果契约，不夹带未选资源', () => {
  const source = sourceFragment(), target = fixture();
  const text = serializeBlueprintFragment(source.fragment), fragment = parseBlueprintFragment(`\`\`\`json\n${text}\n\`\`\``);
  assert.deepEqual(fragment, source.fragment);
  assert.equal(fragment.version, 7);
  assert.equal(fragment.links.length, 1);
  assert.deepEqual(fragment.interaction.clickPlans.map(plan => plan.id), [source.nested.id, source.root.id]);
  assert.equal(fragment.interaction.dialogs[0].outputs[0].dataType, 'string');
  assert.equal(fragment.interaction.dialogs[0].actions.find(item => item.id === 'hold')?.role, 'other');
  assert.deepEqual(fragment.animationPresets, [source.motion]);
  assert.doesNotMatch(text, /没有使用的计划|不分享作品标题/);

  const before = structuredClone(target.project);
  const accepted = review(target, fragment);
  assert.deepEqual(target.project, before);
  assert.deepEqual(accepted.conflicts, []);
  const inserted = pasteReviewedBlueprintFragment(target.project, target.graph, accepted, layout);
  const [first, second] = target.graph.nodes.filter(node => inserted.nodeIds.includes(node.id));
  assert.equal(first.type, 'openDataDialog');
  assert.equal(first.properties.arg_amount, 0);
  assert.equal(first.pins.find(pin => pin.id === 'out_receipt')?.dataType, 'string');
  assert.equal(second.properties.planId, source.root.id);
  assert.equal(second.pins.find(pin => pin.id === 'out_offered')?.dataType, 'boolean');
  assert.deepEqual(target.graph.links, [{ ...fragment.links[0], id: inserted.linkIds[0], fromNodeId: first.id, toNodeId: second.id }]);
  assert.deepEqual(target.project.ui.clickPlans, [source.nested, source.root]);
  assert.deepEqual(target.project.ui.animationPresets, [source.motion]);
  assert.deepEqual(target.project.ui.customPages, before.ui.customPages);
  assert.equal(projectSchema.parse(JSON.parse(JSON.stringify(target.project))).schemaVersion, uiInteractionProjectFormat);
});

test('同编号异内容的步骤和曲线分别复制；重复粘贴沿用匹配副本', () => {
  const { root, nested, motion, fragment } = sourceFragment(), target = fixture();
  target.project.ui.clickPlans = [structuredClone(root), { ...structuredClone(nested), description: '目标的步骤不能覆盖' }];
  target.project.ui.animationPresets = [{ ...structuredClone(motion), duration: 1.5 }];
  const before = structuredClone(target.project);
  const first = review(target, fragment);
  assert.deepEqual(first.conflicts, []);
  assert.match(first.warnings.join(' '), /另存为.*不覆盖/);
  const [nestedCopy, rootCopy] = first.clickPlans, curveCopy = first.animationPresets[0];
  assert.notEqual(nestedCopy.id, nested.id); assert.notEqual(rootCopy.id, root.id); assert.notEqual(curveCopy.id, motion.id);
  assert.deepEqual(rootCopy.steps, [{ ...root.steps[0], planId: nestedCopy.id }]);
  assert.deepEqual(nestedCopy.steps[0], { ...nested.steps[0], presetId: curveCopy.id });
  pasteReviewedBlueprintFragment(target.project, target.graph, first, layout);
  assert.deepEqual(target.project.ui.clickPlans.slice(0, 2), before.ui.clickPlans);
  assert.deepEqual(target.project.ui.animationPresets.slice(0, 1), before.ui.animationPresets);
  const repeated = review(target, fragment);
  assert.deepEqual(repeated.conflicts, []);
  assert.deepEqual(repeated.clickPlans, []);
  assert.deepEqual(repeated.animationPresets, []);
  assert.equal(repeated.fragment.nodes.find(node => node.type === 'runClickPlan')?.properties.planId, rootCopy.id);
  pasteReviewedBlueprintFragment(target.project, target.graph, repeated, layout);
  assert.equal(target.project.ui.clickPlans.length, 4);
});

test('蓝图片段不猜同名弹窗，不接受同名异类型的端口或同编号异角色', () => {
  const { fragment } = sourceFragment();
  for (const change of ['id', 'type', 'role'] as const) {
    const target = fixture(), definition = target.project.ui.pageInterfaces!.offer;
    if (change === 'id') {
      const page = target.project.ui.customPages[0]; page.id = 'local_offer';
      target.project.ui.pageInterfaces = { local_offer: definition };
    } else if (change === 'type') definition.outputs[0] = { ...definition.outputs[0], dataType: 'boolean', defaultValue: false };
    else definition.dialogActions![0].role = 'other';
    const before = structuredClone(target.project), refused = review(target, fragment);
    const message = change === 'id' ? /^弹窗「处理选项」\(offer\).*蓝图和依赖页面一起制作成扩展/ : /^弹窗「处理选项」\(offer\).*动作角色已改变；不会按名称绑定/;
    assert.match(refused.conflicts[0] ?? '', message);
    if (change === 'id') assert.match(refused.conflicts.join(' '), /页面输入「数量」\(amount\).*缺失/);
    if (change === 'type') assert.match(refused.conflicts.join(' '), /页面输出「回执」\(receipt\).*类型／权限不兼容/);
    assert.throws(() => pasteReviewedBlueprintFragment(target.project, target.graph, refused, layout), { message });
    assert.deepEqual(target.project, before);
  }
});

test('未显式选择页面的返回节点复制时保留来源弹窗，只能粘贴到该页事件图', () => {
  const source = fixture(), target = fixture();
  source.graph.uiPageId = 'offer';
  const finish = blueprintNodeDefaults('finishDataDialog');
  finish.properties = { actionId: 'hold', out_receipt: '稍后处理' };
  source.graph.nodes.push(finish);
  synchronizeBlueprintNodeValuePins(source.project, source.graph, finish);

  const copied = captureBlueprintFragment(source.project, source.graph, [finish.id]);
  const fragment = parseBlueprintFragment(serializeBlueprintFragment(copied));
  assert.equal(fragment.version, 7);
  assert.deepEqual(fragment.interaction.dialogs.map(item => item.pageId), ['offer']);
  assert.equal(finish.properties.pageId, undefined);
  assert.equal(fragment.nodes[0].properties.pageId, 'offer');
  assert.match(review(target, fragment).conflicts.join(' '), /提交结果必须属于当前弹窗页面/);

  target.graph.uiPageId = 'offer';
  const accepted = review(target, fragment);
  assert.deepEqual(accepted.conflicts, []);
  const inserted = pasteReviewedBlueprintFragment(target.project, target.graph, accepted, layout);
  const node = target.graph.nodes.find(item => item.id === inserted.nodeIds[0]);
  assert.deepEqual(node?.properties, { pageId: 'offer', actionId: 'hold', out_receipt: '稍后处理' });
});

test('步骤依赖文案只是提示，不能用名称替换外部 ID；未知版本和夹带资源拒绝解析', () => {
  const source = sourceFragment(), target = fixture();
  const variable = { id: 'quota', name: '共享额度', type: 'number' as const, initial: 10, persistent: false };
  source.project.variables.push(variable);
  target.project.variables.push({ ...variable, id: 'different_quota' });
  source.root.steps.push({ id: 'change', kind: 'setVariable', variableId: variable.id, value: uiClickLiteral('number', 15) });
  const copied = captureBlueprintFragment(source.project, source.graph, source.graph.nodes.slice(1).map(node => node.id));
  assert.equal(copied.version, 7);
  assert.ok(copied.interaction.external.some(item => item.kind === 'variable' && item.id === variable.id));
  const refused = review(target, copied), before = structuredClone(target.project);
  assert.match(refused.conflicts.join(' '), /共享额度.*不会按名称替代/);
  assert.throws(() => pasteReviewedBlueprintFragment(target.project, target.graph, refused, layout), /共享额度/);
  assert.deepEqual(target.project, before);
  target.project.variables.push({ ...variable, type: 'string', initial: '10' });
  assert.match(review(target, copied).conflicts.join(' '), /类型／权限不兼容/);
  for (const forged of [
    { ...copied, version: 8 },
    { ...copied, interaction: { ...copied.interaction, clickPlans: copied.interaction.clickPlans.map(plan => ({ ...plan, version: 2 })) } },
    { ...copied, interaction: { ...copied.interaction, clickPlans: [...copied.interaction.clickPlans, { ...source.nested, id: 'extra_plan' }] } },
    { ...copied, interaction: { ...copied.interaction, external: [] } },
  ]) assert.throws(() => parseBlueprintFragment(JSON.stringify(forged)), /不支持|无法识别|不对应/);
});
