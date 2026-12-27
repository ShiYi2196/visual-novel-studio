import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createCustomUiPage } from '../src/core/game-flow';
import { createProject, projectSchema, type BlueprintGraph, type Project, type UiComponent } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { addUiAnimationTrack, createUiAnimationClip } from '../src/core/ui-animation-clips';
import { uiButtonClickPlan } from '../src/core/ui-click-steps';
import { ensureUiClickPlan, uiClickLiteral, updateUiButtonClickPlan } from '../src/core/ui-click-steps-authoring';
import { createUiEventGraph, ensureUiClickEvent, uiClickHandlers, uiPageShowGraphIds } from '../src/core/ui-logic';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { splitUiPageDocuments } from '../src/core/ui-page-asset-document';
import { duplicateUiPageBlueprint } from '../src/core/ui-page-blueprint-copy';
import { createUiPageParameter } from '../src/core/ui-page-interface';
import { createUiPrefab, instantiateUiPrefab } from '../src/core/ui-prefab';
import { previewUiLogic } from '../src/core/ui-logic-preview';

function addPageMember(project: Project, pageId: string, kind: 'button' | 'text', name: string) {
  const root = insertUiObject(project, pageId, undefined, { name, x: .1, y: .2, width: .3, height: .1 });
  return addUiObjectComponent(project, pageId, root.id, kind, { name, text: kind === 'text' ? name : '' });
}

test('复制整页保留布局与接口契约、重接自己的对象、动画轨道和事件，不复制素材、作品参数、外部调用或动画预设', () => {
  const project = createProject(), page = createCustomUiPage(project, '规则说明'), graph = project.blueprints.find(item => item.uiPageId === page.id)!;
  const other = createCustomUiPage(project, '另一调用页');
  const input = page.components.find(item => item.kind === 'button')!, label = page.components.find(item => item.kind === 'text')!;
  const root = page.components.find(item => item.id === input.objectId)!, labelRoot = page.components.find(item => item.id === label.objectId)!;
  labelRoot.parentId = root.id; labelRoot.editor = { hidden: true, locked: true, listOrder: 11 };
  label.text = input.id;
  const image = page.components.find(item => item.kind === 'image')!;
  project.assets = [{ id: 'page_art', kind: 'image', name: '同一张图', path: 'art.png' }]; image.assetId = 'page_art';
  project.variables.push({ id: 'points', name: '积分', type: 'number', initial: 5, persistent: false });
  project.ui.pageVariables = { [page.id]: [{ id: 'session_points', name: '本次积分', type: 'number', initial: 2 }] };
  createUiPageParameter(project, page.id, 'inputs', '活动名称', 'string');
  createUiPageParameter(project, page.id, 'outputs', '选择', 'string');
  const shared = createBlueprintGraph('ui', '作者共用回调'); project.blueprints.push(shared); input.events = { onClick: shared.id };
  other.components.find(component => component.kind === 'button')!.events = { onClick: shared.id };
  const definition = createBlueprintGraph('function', '文字组件'); definition.componentDefinition = { version: 2, targets: { target: 'text' } };
  definition.exposedInputs.push(blueprintPin('target', '目标', 'input', 'component')); project.blueprints.push(definition);
  label.scriptBehaviors = [{ version: 2 as const, id: 'label_mount', graphId: definition.id, event: 'click', definition: true, sourceId: input.id, inputs: { target: { source: 'self' } } }];
  const clip = createUiAnimationClip(project, page.id), track = addUiAnimationTrack(clip, root, 'x');
  project.ui.animationPresets = [{ id: 'soft_fade', name: '共享的淡入', duration: 1, tracks: [{ property: 'opacity', keys: [{ time: 1, value: 1, easing: 'linear' }] }] }];
  const play = blueprintNodeDefaults('playUiAnimation'); play.properties.animationId = clip.id;
  const preset = blueprintNodeDefaults('playUiAnimationPreset'); Object.assign(preset.properties, { presetId: 'soft_fade', componentId: root.id });
  const set = blueprintNodeDefaults('setVariable'); Object.assign(set.properties, { scope: 'page', pageId: page.id, variableId: 'session_points', value: 8 });
  const setGlobal = blueprintNodeDefaults('setVariable'); Object.assign(setGlobal.properties, { scope: 'project', variableId: 'points', value: 9 });
  const getter = blueprintNodeDefaults('getUiObject'); getter.properties = { pageId: page.id, objectId: labelRoot.id };
  const member = blueprintNodeDefaults('getUiObjectComponent'); member.properties = { pageId: page.id, memberId: label.id, memberKind: 'text' };
  const read = blueprintNodeDefaults('getUiProperty'); read.properties.property = 'text';
  graph.nodes.push(play, preset, set, setGlobal, getter, member, read);
  assert.equal(connectBlueprintPins(graph, getter.id, 'object', member.id, 'object'), undefined);
  assert.equal(connectBlueprintPins(graph, member.id, 'component', read.id, 'componentId'), undefined);
  for (const [previous, next] of [[graph.nodes[0], play], [play, preset], [preset, set], [set, setGlobal]]) {
    assert.equal(connectBlueprintPins(graph, previous.id, previous.type === 'event' ? 'exec' : 'exec_out', next.id, 'exec_in'), undefined);
  }
  synchronizeBlueprintSignatures(project);
  const snapshot = structuredClone(project);
  let copyId = '';
  const next = mutateProject(project, draft => { copyId = duplicateUiPageBlueprint(draft, page.id).id; });
  assert.deepEqual(project, snapshot);
  const reopened = projectSchema.parse(JSON.parse(JSON.stringify(next))), copy = reopened.ui.customPages.find(item => item.id === copyId)!;
  const copyOf = (original: UiComponent) => copy.components[page.components.findIndex(item => item.id === original.id)];
  assert.equal(copy.name, '规则说明 副本'); assert.deepEqual(copyOf(labelRoot).editor, labelRoot.editor);
  assert.equal(copyOf(label).objectId, copyOf(labelRoot).id); assert.equal(copyOf(labelRoot).parentId, copyOf(root).id);
  assert.equal(copyOf(label).text, input.id); assert.equal(copyOf(image).assetId, image.assetId);
  assert.ok(copy.components.every(item => !page.components.some(original => original.id === item.id)));
  const copyGraph = reopened.blueprints.find(item => item.uiPageId === copy.id)!, copyClip = reopened.ui.animations!.find(item => item.pageId === copy.id)!;
  assert.notEqual(copyGraph.id, graph.id); assert.notEqual(copyGraph.name, graph.name); assert.equal(copyGraph.uiInstanceId, undefined);
  assert.ok(copyGraph.nodes.every(node => !graph.nodes.some(original => original.id === node.id)));
  assert.deepEqual(copyGraph.links.map(link => [copyGraph.nodes.findIndex(node => node.id === link.fromNodeId), link.fromPinId, copyGraph.nodes.findIndex(node => node.id === link.toNodeId), link.toPinId]),
    graph.links.map(link => [graph.nodes.findIndex(node => node.id === link.fromNodeId), link.fromPinId, graph.nodes.findIndex(node => node.id === link.toNodeId), link.toPinId]));
  assert.equal(copyGraph.nodes.find(node => node.type === 'closeUiPage')?.properties.pageId, copy.id);
  assert.deepEqual(uiClickHandlers(reopened, copy.id, copyOf(input).id).map(handler => handler.graphId), [copyGraph.id, shared.id]);
  assert.equal(copyGraph.nodes.find(node => node.type === 'getUiObject')?.properties.objectId, copyOf(labelRoot).id);
  assert.equal(copyGraph.nodes.find(node => node.type === 'getUiObjectComponent')?.properties.memberId, copyOf(label).id);
  assert.equal(copyOf(label).scriptBehaviors![0].graphId, definition.id); assert.notEqual(copyOf(label).scriptBehaviors![0].id, 'label_mount');
  assert.equal(copyOf(label).scriptBehaviors![0].sourceId, copyOf(input).id); assert.equal(reopened.blueprints.filter(item => item.componentDefinition).length, 1);
  assert.equal(copyGraph.nodes.find(node => node.type === 'playUiAnimation')?.properties.animationId, copyClip.id);
  assert.notEqual(copyClip.id, clip.id); assert.equal(copyClip.tracks[0].componentId, copyOf(root).id); assert.notEqual(copyClip.tracks[0].id, track.id);
  assert.deepEqual(copyClip.tracks[0].keys.map(({ id: _id, ...values }) => values), track.keys.map(({ id: _id, ...values }) => values));
  assert.ok(copyClip.tracks[0].keys.every(key => !track.keys.some(original => original.id === key.id)));
  assert.deepEqual(copyGraph.nodes.filter(node => node.type === 'setVariable').map(node => node.properties.variableId), [reopened.ui.pageVariables![copy.id][0].id, 'points']);
  assert.notEqual(reopened.ui.pageVariables![copy.id][0].id, 'session_points');
  assert.deepEqual(reopened.ui.pageInterfaces![copy.id], reopened.ui.pageInterfaces![page.id]);
  assert.equal(copyGraph.nodes.find(node => node.type === 'playUiAnimationPreset')?.properties.presetId, 'soft_fade');
  assert.equal(next.ui.animationPresets, project.ui.animationPresets); assert.equal(next.assets, project.assets); assert.equal(next.variables, project.variables);
});

test('系统确认页转为真正的自定义叠加页：文字来源与固定端口均指向副本', () => {
  const project = createProject('系统确认副本', { confirmationLayout: true });
  const snapshot = structuredClone(project.ui.components), page = duplicateUiPageBlueprint(project, 'ui:messageBox');
  assert.equal(page.opening?.presentation, 'overlay'); assert.ok(page.components.every(component => component.page === 'custom'));
  assert.ok(page.components.every(component => !component.controller));
  const message = page.components.find(component => component.propertyControls?.text?.stack?.base.kind === 'pageInput')!;
  const source = message.propertyControls!.text.stack!.base;
  assert.equal(source.kind, 'pageInput');
  if (source.kind !== 'pageInput') assert.fail('提示文字来源应仍为本页输入');
  assert.equal(source.pageId, page.id); assert.equal(source.parameterId, 'message'); assert.equal(message.kind, 'text');
  assert.deepEqual(project.ui.pageInterfaces![page.id].inputs.map(port => port.id), ['message']);
  assert.deepEqual(project.ui.pageInterfaces![page.id].outputs.map(port => port.id), ['confirmed']);
  assert.deepEqual(project.ui.components, snapshot);
});

test('仅复制所选方案的有效布局和专属图，不更改正在编辑的方案；不混用不同图的局部变量', () => {
  const project = createProject();
  project.ui.pages = { main: { layout: 'custom', background: '#101010' } };
  const base = addPageMember(project, 'ui:main', 'text', '基础标题');
  const hidden = addPageMember(project, 'ui:main', 'text', '已隐藏');
  project.ui.instances = [{ id: 'parent_skin', name: '父方案', parameters: { textColor: '#abcdef' }, components: [{ ...base, text: '继承的标题' }] },
    { id: 'child_skin', name: '子方案', baseUiId: 'parent_skin', components: [], hiddenComponentIds: [hidden.objectId!], pages: { main: { background: '#123456' } } }];
  const exclusive = createUiEventGraph(project, 'ui:main', '仅基础');
  project.ui.activeInstanceId = 'child_skin';
  const added = addPageMember(project, 'ui:main', 'text', '本地标题');
  for (const id of ['parent_skin', 'child_skin']) {
    project.ui.activeInstanceId = id;
    const graph = createUiEventGraph(project, 'ui:main', id);
    graph.localVariables = [{ id: 'local_value', name: '暂存', type: 'number', initial: 0 }];
    const set = blueprintNodeDefaults('setVariable'); set.properties = { scope: 'call', variableId: 'local_value', value: 1 };
    graph.nodes.push(set); assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', set.id, 'exec_in'), undefined);
  }
  delete project.ui.activeInstanceId;
  const saved = structuredClone(project);
  const copy = duplicateUiPageBlueprint(project, 'ui:main', { schemeId: 'child_skin', name: '独立标题' });
  assert.equal(project.ui.activeInstanceId, undefined); assert.equal(copy.name, '独立标题');
  const titles = copy.components.filter(item => item.kind === 'text');
  assert.deepEqual(titles.map(item => item.text), ['继承的标题', added.text]);
  assert.equal(copy.components.length, 4);
  assert.deepEqual(titles.map(item => item.objectId), copy.components.filter(item => item.objectRoot).map(item => item.id));
  assert.equal(copy.background, '#123456');
  assert.deepEqual(copy.appearance, { textColor: '#abcdef' });
  const graphs = project.blueprints.filter(graph => graph.uiPageId === copy.id);
  assert.equal(graphs.length, 2); assert.equal(new Set(graphs.map(graph => graph.localVariables![0].id)).size, 2);
  assert.ok(graphs.every(graph => graph.nodes[1].properties.variableId === graph.localVariables![0].id));
  assert.ok(graphs.every(graph => !graph.uiInstanceId && graph.name !== exclusive.name));
  assert.deepEqual(project.ui.instances, saved.ui.instances); assert.deepEqual(project.ui.components, saved.ui.components);
});

test('按钮私有步骤、上一步结果和挂载实例独立，共享步骤预设沿用同一 ID', () => {
  const project = createProject(), page = createCustomUiPage(project, '步骤');
  const buttonId = page.components.find(component => component.kind === 'button')!.id;
  project.variables.push({ id: 'points', name: '积分', type: 'number', initial: 0, persistent: false });
  ensureUiClickPlan(project, page.id, buttonId, 'empty');
  const original = updateUiButtonClickPlan(project, page.id, buttonId, plan => { plan.steps = [
    { id: 'first', kind: 'setVariable', variableId: 'points', value: uiClickLiteral('number', 4) },
    { id: 'second', kind: 'setVariable', variableId: 'points', value: { version: 1, type: 'number', base: { kind: 'stepOutput', stepId: 'first', outputId: 'value' } } },
  ]; });
  const presetId = 'legacy_preset';
  project.ui.clickPlans!.push({ version: 1, id: presetId, name: '旧工程通用操作', steps: [], reusable: true });
  project.ui.clickPlans!.find(plan => plan.id === original.id)!.steps.push({ id: 'call', kind: 'plan', planId: presetId });
  const sourceButton = project.ui.customPages[0].components.find(component => component.id === buttonId)!;
  const copy = duplicateUiPageBlueprint(project, page.id), button = copy.components.find(component => component.kind === 'button')!;
  assert.notEqual(button.scriptBehaviors![0].id, sourceButton.scriptBehaviors![0].id);
  const plan = uiButtonClickPlan(project.ui, button)!.plan!;
  assert.notEqual(plan.id, original.id); assert.ok(plan.steps.every(step => !original.steps.some(source => source.id === step.id)));
  const second = plan.steps[1], call = plan.steps[2]; assert.ok(second.kind === 'setVariable' && second.value.base.kind === 'stepOutput');
  assert.equal(second.value.base.stepId, plan.steps[0].id); assert.equal(second.variableId, 'points');
  assert.ok(call.kind === 'plan'); assert.equal(call.planId, presetId); assert.equal(project.ui.clickPlans!.filter(item => item.reusable).length, 1);
});

test('复制预制体实例保留模板与基线，不共用实例、实物对象或部件映射', () => {
  const project = createProject();
  project.ui.customPages.push({ id: 'source', name: '原页', modal: true, components: [] });
  const source = addPageMember(project, 'source', 'text', '标题');
  const prefab = createUiPrefab(project, 'source', [source.objectId!], '文字实例');
  const rootId = instantiateUiPrefab(project, prefab.id, 'source', {});
  const instance = project.ui.prefabInstances!.find(instance => instance.rootId === rootId)!;
  const baseline = structuredClone(instance.baseline), copy = duplicateUiPageBlueprint(project, 'source');
  const second = project.ui.prefabInstances!.find(instance => instance.pageId === copy.id)!;
  assert.equal(second.prefabId, prefab.id); assert.notEqual(second.rootId, instance.rootId); assert.notEqual(second.id, instance.id);
  assert.equal(second.ids[prefab.rootId], second.rootId); assert.ok(copy.components.some(component => component.id === second.rootId));
  const title = prefab.components.find(item => item.kind === 'text')!;
  assert.notEqual(second.ids[title.id], instance.ids[title.id]);
  assert.equal(copy.components.find(item => item.id === second.ids[title.id])?.objectId, second.rootId);
  assert.deepEqual(second.baseline, baseline); assert.notEqual(second.baseline, instance.baseline); assert.equal(project.ui.prefabs!.length, 1);
});

test('原生黑盒、共用监听器和固定回调均解释原因，失败不改原工程或已有草稿', () => {
  const project = createProject(), page = createCustomUiPage(project, '待复制');
  const button = page.components.find(item => item.kind === 'button')!;
  const other = createCustomUiPage(project, '另一页');
  const before = structuredClone(project);
  assert.throws(() => duplicateUiPageBlueprint(project, 'ui:save'), /原生系统布局/);
  assert.throws(() => duplicateUiPageBlueprint(project, 'ui:main', { schemeId: 'missing' }), /方案已不存在/);
  assert.deepEqual(project, before);
  const shared = createBlueprintGraph('ui', '共用事件'); project.blueprints.push(shared);
  other.components.find(component => component.kind === 'button')!.events = { onClick: shared.id };
  ensureUiClickEvent(project, shared, button.id, page.id);
  const withListener = structuredClone(project);
  assert.throws(() => duplicateUiPageBlueprint(project, page.id), /直接监听原页/); assert.deepEqual(project, withListener);
  shared.nodes = shared.nodes.filter(node => node.type !== 'eventClick');
  const action = blueprintNodeDefaults('setUiProperty'); Object.assign(action.properties, { componentId: button.id, property: 'text', value: '原件' });
  shared.nodes.push(action); button.events = { onClick: shared.id };
  const fixed = structuredClone(project);
  const edited = mutateProject(project, draft => {
    draft.name = '保留本次编辑';
    assert.throws(() => duplicateUiPageBlueprint(draft, page.id), /共用逻辑.*固定引用/);
  });
  assert.deepEqual(project, fixed); assert.deepEqual(edited, { ...fixed, name: '保留本次编辑' });
});

test('无 uiPageId 的单页回调、监听器、专属图与按钮步骤间接调用都随页复制，但不升级成自动显示事件', () => {
  const project = createProject();
  const page = { id: 'one_page', name: '单页回调', modal: true, components: [] };
  project.ui.customPages.push(page);
  const button = addPageMember(project, page.id, 'button', '点击');
  const label = addPageMember(project, page.id, 'text', '标题');
  const owned = createUiEventGraph(project, page.id, '页面专属'), direct = createBlueprintGraph('function', '旧回调');
  const child = createBlueprintGraph('ui', '间接事件'), stepGraph = createBlueprintGraph('ui', '步骤调用'), listener = createBlueprintGraph('ui', '旧监听');
  project.blueprints.push(direct, child, stepGraph, listener);
  button.events = { beforeClick: direct.id };
  const write = (graph: BlueprintGraph, entry: BlueprintGraph['nodes'][number], value: string) => {
    const node = blueprintNodeDefaults('setUiProperty'); node.properties = { componentId: label.id, property: 'text', value };
    graph.nodes.push(node); assert.equal(connectBlueprintPins(graph, entry.id, 'exec', node.id, 'exec_in'), undefined);
  };
  write(direct, direct.nodes[0], '回调'); write(child, child.nodes[0], '专属图'); write(stepGraph, stepGraph.nodes[0], '执行步骤');
  write(listener, ensureUiClickEvent(project, listener, button.id, page.id), '监听');
  const call = blueprintNodeDefaults('callFunction'); call.properties.graphId = child.id; owned.nodes.push(call);
  assert.equal(connectBlueprintPins(owned, owned.nodes[0].id, 'exec', call.id, 'exec_in'), undefined);
  ensureUiClickPlan(project, page.id, button.id, 'empty');
  const plan = updateUiButtonClickPlan(project, page.id, button.id, plan => { plan.steps = [{ id: 'call_step', kind: 'blueprint', graphId: stepGraph.id }]; });
  synchronizeBlueprintSignatures(project);
  const before = structuredClone(project), next = mutateProject(project, draft => { duplicateUiPageBlueprint(draft, page.id); });
  const copy = next.ui.customPages.at(-1)!;
  const copyButton = copy.components.find(item => item.kind === 'button')!, copyLabel = copy.components.find(item => item.kind === 'text')!;
  const copyRoot = next.blueprints.find(graph => graph.uiPageId === copy.id)!, copyPlan = uiButtonClickPlan(next.ui, copyButton)!.plan!;
  const copies = next.blueprints.filter(graph => !before.blueprints.some(original => graph.id === original.id));
  const targetOf = (id: unknown) => { const found = copies.find(graph => graph.id === id); assert.ok(found); return found; };
  const first = targetOf(copyButton.events!.beforeClick), nested = targetOf(copyRoot.nodes.find(node => node.type === 'callFunction')!.properties.graphId);
  const step = copyPlan.steps[0]; assert.ok(step.kind === 'blueprint'); const last = targetOf(step.graphId);
  const click = uiClickHandlers(next, copy.id, copyButton.id).find(handler => handler.source === 'event')!, heard = targetOf(click.graphId);
  assert.equal(copies.length, 5); assert.notEqual(copyPlan.id, plan.id);
  for (const graph of [first, nested, heard, last]) {
    assert.equal(graph.uiPageId, undefined);
    assert.equal(graph.nodes.find(node => node.type === 'setUiProperty')!.properties.componentId, copyLabel.id);
  }
  assert.deepEqual(uiPageShowGraphIds(next, copy.id), [copyRoot.id]);
  assert.equal(previewUiLogic(next, copy.components, copy.id, {}, []).components.find(row => row.component.id === copyLabel.id)?.component.text, '专属图');
  assert.equal(previewUiLogic(next, copy.components, copy.id, {}, [{ kind: 'click', componentId: copyButton.id }]).components.find(row => row.component.id === copyLabel.id)?.component.text, '执行步骤');
  const docs = splitUiPageDocuments(next).pages, sourceDoc = docs.find(doc => doc.pageId === page.id)!, copyDoc = docs.find(doc => doc.pageId === copy.id)!;
  assert.deepEqual(new Set(sourceDoc.blueprints?.map(graph => graph.id)), new Set([owned, direct, child, stepGraph, listener].map(graph => graph.id)));
  assert.deepEqual(new Set(copyDoc.blueprints?.map(graph => graph.id)), new Set(copies.map(graph => graph.id)));
  assert.deepEqual(sourceDoc.clickPlans?.map(plan => plan.id), [plan.id]); assert.deepEqual(copyDoc.clickPlans?.map(plan => plan.id), [copyPlan.id]);
  assert.deepEqual(project, before);
});

test('跨页共用的非预设步骤仍共享；若其间接回调写入原页对象，拒绝并保留原件', () => {
  const project = createProject();
  project.ui.customPages = [{ id: 'first_page', name: '甲', modal: true, components: [] }, { id: 'second_page', name: '乙', modal: true, components: [] }];
  const firstButton = addPageMember(project, 'first_page', 'button', '甲按钮');
  const secondButton = addPageMember(project, 'second_page', 'button', '乙按钮');
  const label = addPageMember(project, 'first_page', 'text', '甲标题');
  const shared = createBlueprintGraph('ui', '两个按钮共用的回调'); project.blueprints.push(shared);
  const planId = 'shared_steps'; project.ui.clickPlans = [{ id: planId, name: '两页共用', version: 1, steps: [{ id: 'shared_call', kind: 'blueprint', graphId: shared.id }] }];
  for (const button of [firstButton, secondButton]) button.scriptBehaviors = [{ id: 'mount_' + button.id, graphId: '', event: 'click', inputs: {}, builtin: { type: 'clickSteps', version: 1, fields: { plan: planId } } }];
  const copy = duplicateUiPageBlueprint(project, 'first_page');
  const copiedButton = copy.components.find(item => item.kind === 'button')!;
  assert.equal(uiButtonClickPlan(project.ui, copiedButton)!.planId, planId); assert.equal(project.ui.clickPlans.length, 1); assert.equal(project.blueprints.length, 1);
  const write = blueprintNodeDefaults('setUiProperty'); write.properties = { componentId: label.id, property: 'text', value: '不能指向原件' };
  shared.nodes.push(write); assert.equal(connectBlueprintPins(shared, shared.nodes[0].id, 'exec', write.id, 'exec_in'), undefined);
  const before = structuredClone(project);
  assert.throws(() => duplicateUiPageBlueprint(project, 'first_page'), /共用逻辑.*固定引用/); assert.deepEqual(project, before);
});

test('自定义页面上限不产生半张页面，默认名字自动避开已有副本', () => {
  const project = createProject(); project.ui.customPages.push({ id: 'source', name: '名单', modal: true, components: [] });
  assert.equal(duplicateUiPageBlueprint(project, 'source').name, '名单 副本');
  assert.equal(duplicateUiPageBlueprint(project, 'source').name, '名单 副本 2');
  while (project.ui.customPages.length < 64) project.ui.customPages.push({ id: `extra_${project.ui.customPages.length}`, name: '其他', modal: true, components: [] });
  const before = structuredClone(project);
  assert.throws(() => duplicateUiPageBlueprint(project, 'source'), /64.*上限/);
  assert.deepEqual(project, before);
});

test('候选副本超过动画库上限时，连已完成重映射的页面、专属图和格式版本也不提交', () => {
  const project = createProject(), source = createCustomUiPage(project, '带动画的页面');
  createUiAnimationClip(project, source.id);
  const other = { id: 'other', name: '其他动画', modal: true, components: [] };
  project.ui.customPages.push(other);
  for (let index = 1; index < 256; index++) project.ui.animations!.push({ id: `clip_${index}`, name: `其他动画 ${index}`, pageId: other.id, duration: 1, tracks: [] });
  const snapshot = structuredClone(project);
  assert.throws(() => duplicateUiPageBlueprint(project, source.id), /不能复制页面/);
  assert.deepEqual(project, snapshot);
});
