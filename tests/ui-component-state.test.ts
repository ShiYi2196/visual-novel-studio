import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, createBlueprintGraph } from '../src/core/blueprint';
import { createProject, effectiveUiComponents, type UiComponent } from '../src/core/model';
import { createUiComponentStateIndex, resolveUiComponentStates, uiHierarchyDepthLimit } from '../src/core/ui-component-state';
import { resolveUiHierarchy } from '../src/core/ui-hierarchy';
import { projectUiObjectComponents, uiObjectStateSources } from '../src/core/ui-object-projection';
import { createUiControllerPlaybackResolver, resolveUiControllerPage, uiControllerRouteBase, uiControllerRouteGuards } from '../src/core/ui-controller-routes';
import { projectUiControllersForPlayback } from '../src/core/ui-controller-project';
import { uiBehaviorPageDispatch } from '../src/core/ui-behavior-dispatch';
import { uiControlEventType } from '../src/core/ui-control-events';
import { withUiControllerPageInput } from '../src/core/ui-controller-page-ports';
import { dialogueIndicatorDefinition, dialogueIndicatorForTarget, dialogueIndicatorSetting, pageSoundDefinition, pageSoundSetting } from '../src/core/ui-page-media';
import { componentShape, collectReferences } from '../src/core/project-references';

function item(id: string, kind: UiComponent['kind'] = 'panel', fields: Partial<UiComponent> = {}): UiComponent {
  return { id, kind, page: 'main', text: id, x: 0, y: 0, width: 1, height: 1, ...fields };
}

test('同对象图文不从绘制用的点击父级继承停用，根开关才级联到全部成员与子对象', () => {
  const root = item('root', 'panel', { objectRoot: true });
  const button = item('click', 'button', { objectId: root.id });
  const picture = item('picture', 'image', { objectId: root.id });
  const label = item('label', 'text', { objectId: root.id });
  const child = item('child', 'panel', { parentId: root.id, objectRoot: true });
  const audio = item('audio', 'panel', { objectId: child.id, pageAudio: { version: 1, loop: true, volume: 1, fadeIn: 0, fadeOut: 0, onClose: 'stop' } });
  const peers = [label, audio, button, picture, child, root];
  const original = structuredClone(peers), projection = projectUiObjectComponents(peers);
  assert.equal(projection.find(component => component.id === 'picture')?.parentId, 'click');
  const stateIndex = createUiComponentStateIndex(projection);
  const inactiveClick = stateIndex.resolve({ active: component => component.id !== 'click' });
  assert.equal(inactiveClick.get('click')?.paintable, false);
  assert.ok(['picture', 'label', 'child', 'audio', 'root'].every(id => inactiveClick.get(id)?.paintable));
  const hiddenRoot = stateIndex.resolve({ visible: component => component.id !== 'root' });
  assert.ok([...hiddenRoot.values()].every(state => state.active && !state.visible && !state.paintable));
  const inactiveRoot = stateIndex.resolve({ active: component => component.id !== 'root' });
  assert.ok([...inactiveRoot.values()].every(state => !state.active && state.visible && !state.paintable));
  assert.ok([...stateIndex.resolve().values()].every(state => state.paintable));
  assert.deepEqual(peers, original);
  for (const field of ['active', 'visible'] as const) {
    const rows = resolveUiHierarchy(peers.map(component => component.id === button.id ? { ...component, [field]: false } : component));
    assert.equal(rows.find(row => row.component.id === button.id)?.visible, false);
    for (const id of [picture.id, label.id]) {
      const row = rows.find(row => row.component.id === id)!;
      assert.equal(row.visible, true); assert.equal(row.geometry?.visible, true); assert.equal(row.state, 'idle');
    }
  }
  const imageOnly = resolveUiComponentStates(peers.map(component => component === picture ? { ...component, active: false } : component));
  assert.equal(imageOnly.get(picture.id)?.paintable, false); assert.equal(imageOnly.get(label.id)?.paintable, true); assert.equal(imageOnly.get(button.id)?.paintable, true);
  const pageBound = withUiControllerPageInput(button, 'visible', { pageId: 'ui:main', parameterId: 'show_button', type: 'boolean', initial: true });
  assert.equal(projectUiObjectComponents([root, pageBound, picture]).find(component => component.id === picture.id)?.parentId, root.id);
});

test('编辑器眼睛与游戏显示、允许玩家操作相互独立，快照能够覆盖为真', () => {
  const root = item('root', 'panel', { objectRoot: true, editor: { hidden: true } });
  const member = item('click', 'button', { objectId: root.id, active: false, visible: false, disabled: true });
  const index = createUiComponentStateIndex([root, member]);
  const apply = { active: () => true, visible: () => true };
  assert.deepEqual(index.resolve(apply).get(member.id), { active: true, visible: true, paintable: true });
  assert.deepEqual(index.resolve({ ...apply, design: true }).get(member.id), { active: true, visible: false, paintable: false });
  member.active = true; member.visible = true;
  const row = resolveUiHierarchy([root, member]).find(row => row.component.id === member.id)!;
  assert.equal(row.visible, true); assert.equal(row.state, 'disabled');
});

test('乱序和深度上限按对象计算，坏父级、重复编号和循环均不执行或绘制', () => {
  const hierarchy = Array.from({ length: uiHierarchyDepthLimit + 1 }, (_, index) => item('root_' + index, 'panel', { objectRoot: true, parentId: index ? 'root_' + (index - 1) : undefined }));
  const validId = hierarchy[uiHierarchyDepthLimit - 1].id;
  const rows = [item('at_limit', 'text', { objectId: validId }), item('too_deep', 'text', { objectId: hierarchy.at(-1)!.id }),
    item('loop_a', 'panel', { parentId: 'loop_b' }), item('loop_b', 'panel', { parentId: 'loop_a' }), item('orphan', 'text', { parentId: 'missing' }),
    item('cross', 'text', { page: 'say', parentId: validId }), item('duplicate'), item('duplicate'), item('under_duplicate', 'text', { parentId: 'duplicate' }),
    item('non_object'), item('bad_owner', 'text', { objectId: 'non_object' }), ...hierarchy.reverse()];
  const calls: string[] = [], states = resolveUiComponentStates(rows, { active: component => { calls.push(component.id); return true; } });
  assert.ok(states.get(validId)?.paintable && states.get('at_limit')?.paintable);
  for (const id of ['too_deep', 'loop_a', 'loop_b', 'orphan', 'cross', 'duplicate', 'under_duplicate', 'bad_owner']) assert.deepEqual(states.get(id), { active: false, visible: false, paintable: false });
  assert.equal(new Set(calls).size, calls.length);
});

test('蓝图可切换的附属点击组件与同对象图文平铺，重投影保持命中和样式来源', () => {
  const project = createProject(), root = item('root', 'panel', { objectRoot: true });
  const button = item('click', 'button', { objectId: root.id }), label = item('label', 'text', { objectId: root.id });
  project.ui.components = [root, button, label];
  const graph = createBlueprintGraph('function', '切换点击'), write = blueprintNodeDefaults('setUiProperty');
  write.properties = { componentId: button.id, property: 'active', value: false }; graph.nodes.push(write); project.blueprints.push(graph);
  const playback = projectUiControllersForPlayback(project), parts = projectUiObjectComponents(playback.ui.components);
  assert.equal(parts.find(component => component.id === label.id)?.parentId, root.id);
  assert.deepEqual(projectUiObjectComponents(parts), parts);
  assert.equal(uiObjectStateSources(parts).get(label.id)?.id, button.id);
  const rows = resolveUiHierarchy(parts, { state: component => component.id === button.id ? 'pressed' : 'idle' });
  assert.equal(rows.find(row => row.component.id === label.id)?.state, 'pressed');
  const cloned: UiComponent[] = structuredClone(parts), clonedButton = cloned.find(component => component.id === button.id)!;
  for (const enabled of [false, true]) {
    clonedButton.active = enabled;
    const snapshot = resolveUiHierarchy(cloned, { state: component => component.id === button.id ? 'pressed' : 'idle' });
    assert.equal(snapshot.find(row => row.component.id === button.id)?.visible, enabled);
    const title = snapshot.find(row => row.component.id === label.id)!;
    assert.equal(title.visible, true); assert.equal(title.geometry?.visible, true); assert.equal(title.state, enabled ? 'pressed' : 'idle');
  }
  assert.equal(project.ui.components[2].parentId, undefined);
});

test('静态关闭逻辑保留错误诊断和引用，但不抢占其他联动或触发实例事件', () => {
  const project = createProject(), caption = item('label', 'text'), press = item('press', 'button');
  const graph = createBlueprintGraph('function', '标题逻辑'); graph.id = 'title_logic';
  graph.exposedInputs = [blueprintPin('caption', '显示文字', 'input', 'component')];
  graph.componentDefinition = { version: 1, routes: { caption: { kind: 'text', binding: 'title' } } };
  graph.nodes = [blueprintNodeDefaults('event')]; project.blueprints.push(graph);
  const owner = item('logic', 'panel', { objectRoot: true, controller: { version: 1, enabled: false, routes: [
    { kind: 'text', binding: 'title', targetId: caption.id }, { kind: 'action', targetId: 'missing', action: 'quit' }] },
    scriptBehaviors: [{ id: 'mounted', definition: true, graphId: graph.id, event: 'click', sourceId: press.id,
      inputs: { caption: { source: 'component', componentId: caption.id } } }] });
  project.ui.components = [owner, press, caption];
  const resolve = () => resolveUiControllerPage(project, project.ui.components);
  assert.equal(resolve().components[2].binding, 'title');
  assert.equal(resolve().problems.length, 1); assert.match(resolve().problems[0].message, /不存在/);
  owner.scriptBehaviors![0].enabled = false;
  assert.equal(resolve().components[2].binding, undefined);
  assert.deepEqual(uiBehaviorPageDispatch(project, project.ui.components).entries, new Map());
  assert.ok(collectReferences(owner, componentShape).some(found => found.id === graph.id));
  assert.ok(collectReferences(owner, componentShape).some(found => found.id === 'missing'));
  owner.scriptBehaviors![0].graphId = 'removed';
  assert.ok(uiBehaviorPageDispatch(project, project.ui.components).problems.some(problem => problem.graphId === 'removed'));
});

test('停用根保留编译路由与原值，重启后单独取回本路由，隐藏宿主仍可驱动其他对象', () => {
  const project = createProject(), button = item('button', 'button', { action: 'return' });
  const root = item('parent', 'panel', { objectRoot: true, active: false });
  const owner = item('logic', 'panel', { objectRoot: true, parentId: root.id, controller: { version: 1, routes: [{ kind: 'action', action: 'quit', targetId: button.id }] } });
  const caption = item('caption', 'text', { binding: 'title' }), alternate = item('alternate', 'text');
  owner.controller!.routes.push({ kind: 'text', binding: 'title', targetId: alternate.id });
  project.ui.components = [root, owner, button, caption, alternate];
  const authored = structuredClone(project.ui.components);
  assert.equal(resolveUiControllerPage(project, project.ui.components).components[2].action, 'return');
  const playback = projectUiControllersForPlayback(project), game = playback.ui.components;
  assert.equal(game[2].action, 'quit'); assert.equal(uiControllerRouteBase(game[2]).action, 'return');
  assert.deepEqual(uiControllerRouteGuards(game[2]), [{ ownerId: owner.id, route: owner.controller!.routes[0] }]);
  assert.ok(uiControllerRouteGuards(game[3])[0].displaced);
  const resolve = createUiControllerPlaybackResolver(project);
  for (const enabled of [false, true, false, true]) {
    const states = resolveUiComponentStates(game, { active: component => component.id === root.id ? enabled : undefined, visible: component => component.id !== owner.id });
    const active = (id: string) => states.get(id)?.active === true;
    assert.equal(resolve(game[2], active).action, enabled ? 'quit' : 'return');
    assert.equal(resolve(game[3], active).binding, enabled ? undefined : 'title');
    assert.equal(resolve(game[4], active).binding, enabled ? 'title' : undefined);
  }
  assert.deepEqual(project.ui.components, authored);
  assert.ok(!JSON.stringify(game[2]).includes('ownerId'));
});

test('派生界面更换了同效果联动的来源时，运行期守卫保留派生方案的对象身份', () => {
  const project = createProject(), target = item('target', 'button');
  const route = { kind: 'action', targetId: target.id, action: 'return' } as const;
  const first = item('first', 'panel', { objectRoot: true, controller: { version: 1, routes: [route] } });
  const second = item('second', 'panel', { objectRoot: true, controller: { version: 1, routes: [route] } });
  project.ui.components = [first, target];
  project.ui.instances = [{ id: 'variation', name: '新来源', components: [second], hiddenComponentIds: [first.id] }];
  const { ui } = projectUiControllersForPlayback(project);
  const sources = (activeInstanceId?: string) => uiControllerRouteGuards(effectiveUiComponents({ ...ui, activeInstanceId }).find(component => component.id === target.id)).map(guard => guard.ownerId);
  assert.deepEqual(sources(), [first.id]); assert.deepEqual(sources('variation'), [second.id]);
});

test('同一目标由不同逻辑提供文字和显示，单独停用不撤销另一属性', () => {
  const project = createProject(), caption = item('caption', 'text', { text: '静态文本' });
  project.variables.push({ id: 'show', name: '显示', type: 'boolean', initial: false, persistent: false });
  const textHost = item('text_host', 'panel', { objectRoot: true, controller: { version: 1, routes: [{ kind: 'text', binding: 'title', targetId: caption.id }] } });
  const visibilityHost = item('visibility_host', 'panel', { objectRoot: true, controller: { version: 1, routes: [{ kind: 'display', property: 'visible', parameterId: 'show', targetId: caption.id }] } });
  project.ui.components = [caption, textHost, visibilityHost];
  const { components, problems } = resolveUiControllerPage(project, project.ui.components, 'ui:main', { deferActive: true });
  assert.deepEqual(problems, []);
  const resolve = createUiControllerPlaybackResolver(project);
  for (const textEnabled of [false, true]) for (const visibilityEnabled of [false, true]) {
    const result = resolve(components[0], id => id === textHost.id ? textEnabled : id === visibilityHost.id ? visibilityEnabled : true);
    assert.equal(result.binding, textEnabled ? 'title' : undefined);
    assert.equal(result.propertyControls?.visible?.parameterId, visibilityEnabled ? 'show' : undefined);
    assert.equal(result.text, '静态文本');
  }
});

test('可重启的输入事件保留类型和分派定义，隐藏不影响独立的页面显示逻辑', () => {
  const project = createProject(), graph = createBlueprintGraph('function', '输入行为');
  graph.componentDefinition = { version: 1 }; project.blueprints = [graph];
  project.variables.push({ id: 'nickname', name: '名字', type: 'string', initial: '', persistent: false });
  const owner = item('host', 'panel', { objectRoot: true, active: false, visible: false,
    controller: { version: 1, routes: [{ kind: 'input', parameterId: 'nickname', targetId: 'input' }] },
    scriptBehaviors: [{ id: 'on_commit', event: 'textCommitted', definition: true, sourceId: 'input', graphId: graph.id, inputs: {} },
      { id: 'on_show', event: 'show', definition: true, graphId: graph.id, inputs: {} }] });
  const input = item('input', 'preferenceChoice', { objectId: owner.id }); project.ui.components = [owner, input];
  assert.equal(uiControlEventType(project, input.id, 'ui:main'), 'string');
  const dispatch = uiBehaviorPageDispatch(project, project.ui.components);
  assert.deepEqual(dispatch.problems, []);
  assert.equal(dispatch.entries.get('textCommitted:input')?.[0].source.id, input.id);
  assert.equal(dispatch.entries.get('show:')?.[0].host.id, owner.id);
  owner.active = true;
  assert.deepEqual(resolveUiComponentStates(project.ui.components).get(owner.id), { active: true, visible: false, paintable: false });
  assert.equal(uiBehaviorPageDispatch(project, project.ui.components).entries.get('show:')?.length, 1);
  owner.scriptBehaviors![1].enabled = false;
  const enabled = uiBehaviorPageDispatch(project, project.ui.components);
  assert.equal(enabled.entries.has('show:'), false); assert.equal(enabled.entries.has('textCommitted:input'), true);
});

test('对白提示的编译定义可恢复，隐藏提示或目标仅影响当帧绘制', () => {
  const project = createProject(), root = item('words', 'panel', { page: 'say', objectRoot: true });
  const text = item('line', 'text', { page: 'say', objectId: root.id, binding: 'dialogue' });
  const indicator = item('cue', 'panel', { page: 'say', objectId: root.id, active: false, dialogueIndicator: { version: 1, targetId: text.id, assetId: 'cue_image' } });
  project.ui.components = [root, text, indicator];
  assert.equal(dialogueIndicatorDefinition(project, text.id).assetId, 'cue_image');
  assert.equal(dialogueIndicatorSetting(project, text.id).assetId, undefined);
  assert.equal(dialogueIndicatorForTarget(project, text.id).assetId, undefined);
  const index = createUiComponentStateIndex(project.ui.components);
  assert.equal(dialogueIndicatorForTarget(project, text.id, index.resolve({ active: () => true })).assetId, 'cue_image');
  assert.equal(dialogueIndicatorForTarget(project, text.id, index.resolve({ active: () => true, visible: component => component.id !== text.id })).assetId, undefined);
  assert.equal(indicator.active, false);
});

test('隐藏页面音效对象不静音；按启用参数回退旧音效，再启用恢复', () => {
  const project = createProject(), root = item('sound_root', 'panel', { objectRoot: true, visible: false, propertyControls: { active: { mode: 'follow', parameterId: 'allowed' } } });
  const sound = item('sound', 'panel', { objectId: root.id, pageSound: { version: 1, hoverSoundId: null, clickSoundId: 'local_click' } });
  project.ui.clickSoundId = 'global_click'; project.ui.hoverSoundId = 'global_hover'; project.ui.components = [root, sound];
  project.variables.push({ id: 'allowed', name: '启用页面音效', type: 'boolean', initial: false, persistent: false });
  const definition = pageSoundDefinition(project, 'ui:main');
  assert.equal(definition.componentId, sound.id);
  assert.deepEqual(definition.enabled, { clickSoundId: 'local_click', hoverSoundId: undefined });
  assert.deepEqual(pageSoundSetting(project, 'ui:main'), { clickSoundId: 'global_click', hoverSoundId: 'global_hover' });
  const states = resolveUiComponentStates(project.ui.components, { active: () => true });
  assert.deepEqual(pageSoundSetting(project, 'ui:main', project.ui.components, states), definition.enabled);
});
