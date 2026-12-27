import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, editableUiComponent, effectiveUiComponents, projectSchema, type Project, type UiComponent } from '../src/core/model';
import { addUiAnimationTrack, createUiAnimationClip } from '../src/core/ui-animation-clips';
import { volumeSliderGeometry } from '../src/core/ui-object-authoring';
import { createUiEventGraph, ensureUiClickEvent } from '../src/core/ui-logic';
import { insertUiObjectRecipe } from '../src/core/ui-object-recipes';
import { addUiObjectComponent, insertUiObject, removeUiObjectComponent, uiObjectComponentOptions, uiObjectMembers, uiObjectRoot } from '../src/core/ui-objects';
import { restoreHiddenUiObject } from '../src/core/ui-page-media-transfer';

const main = 'ui:main', settings = 'ui:preferences';

function fixture() {
  const project = createProject('可装卸结构');
  const root = insertUiObject(project, main, undefined, { name: '宿主', x: .1, y: .2, width: .5, height: .15 });
  const child = insertUiObject(project, main, undefined, { name: '原有子容器', parentId: root.id });
  insertUiObject(project, main, 'text', { text: '保留的子项', parentId: child.id });
  insertUiObject(project, main, 'text', { text: '旁边的文字' });
  return { project, root };
}

function current(project: Project, id: string) {
  const item = effectiveUiComponents(project.ui).find(component => component.id === id);
  assert.ok(item, `对象或组件 ${id} 应继续存在`);
  return item;
}

function rect(component: UiComponent) {
  return { x: component.x, y: component.y, width: component.width, height: component.height };
}

const reopen = (project: Project) => projectSchema.parse(JSON.parse(JSON.stringify(project)));

for (const order of [['text', 'image', 'button'], ['button', 'image', 'text']] as const) {
  test(`按 ${order.join(' → ')} 顺序添加成员后，移除点击交互保留显示、子树和兄弟对象`, () => {
    const { project, root } = fixture();
    const original = structuredClone(project.ui.components);
    const members = order.map(kind => addUiObjectComponent(project, main, root.id, kind));
    const button = members.find(item => item.kind === 'button')!;
    const icon = members.find(item => item.kind === 'image')!;
    assert.equal(new Set([root.id, ...members.map(item => item.id)]).size, 4);
    assert.deepEqual(project.ui.components.slice(0, original.length), original);
    for (const member of members) {
      assert.equal(member.objectId, root.id);
      assert.equal(member.parentId, undefined);
      assert.deepEqual(rect(member), { x: 0, y: 0, width: 1, height: 1 });
    }
    assert.equal(button.style?.background, '#00000000');
    assert.equal(button.skin?.hideText, true);
    assert.equal(button.text, '');
    assert.equal(icon.imageMode, 'image');
    const beforeDuplicate = structuredClone(project);
    assert.throws(() => addUiObjectComponent(project, main, root.id, 'button'), /只能有一个接收输入/);
    assert.deepEqual(project, beforeDuplicate);
    const saved = reopen(project);
    assert.equal(saved.schemaVersion, 32);
    assert.equal(current(saved, icon.id).imageMode, 'image');
    assert.throws(() => projectSchema.parse({ ...saved, schemaVersion: 31 }), /新版图像配置.*工程格式 32/);
    const remaining = structuredClone(saved.ui.components.filter(item => item.id !== button.id));
    removeUiObjectComponent(saved, main, button.id);
    assert.deepEqual(saved.ui.components, remaining);
    assert.equal(uiObjectMembers(saved.ui.components, root.id).length, 2);
    assert.ok(uiObjectComponentOptions(saved, main, root.id).some(option => option.kind === 'button' && !option.problem));
    assert.throws(() => removeUiObjectComponent(saved, main, button.id), /对象上的组件/);
    assert.deepEqual(reopen(saved).ui.components, remaining);
  });
}

for (const kind of ['text', 'image', 'button'] as const) {
  test(`移除最后一个 ${kind} 成员并重新添加，宿主和已有层级保持原样`, () => {
    const { project, root } = fixture();
    const original = structuredClone(project.ui.components);
    const first = addUiObjectComponent(project, main, root.id, kind);
    removeUiObjectComponent(project, main, first.id);
    assert.deepEqual(project.ui.components, original);
    assert.deepEqual(uiObjectMembers(reopen(project).ui.components, root.id), []);
    const replacement = addUiObjectComponent(project, main, root.id, kind);
    assert.notEqual(replacement.id, first.id);
    assert.equal(replacement.objectId, root.id);
    assert.deepEqual(uiObjectMembers(reopen(project).ui.components, root.id), [replacement]);
    assert.deepEqual(project.ui.components.slice(0, original.length), original);
  });
}

test('派生方案恢复继承的图标后保留图片素材、填色和图像模式', () => {
  const project = createProject();
  project.assets.push({ id: 'picture', name: '图标', kind: 'image', path: 'assets/picture.png' });
  const button = insertUiObjectRecipe(project, main, 'imageButton');
  const child = project.ui.components.find(item => item.parentId === button.id)!;
  const [icon] = uiObjectMembers(project.ui.components, child.id);
  icon.assetId = 'picture';
  icon.style = { ...icon.style, background: '#356976' };
  const original = structuredClone(icon);
  project.ui.instances = [{ id: 'derived', name: '派生方案', components: [] }];
  project.ui.activeInstanceId = 'derived';
  removeUiObjectComponent(project, main, icon.id);
  assert.deepEqual(uiObjectMembers(effectiveUiComponents(project.ui), child.id), []);
  restoreHiddenUiObject(project, icon.id);
  assert.deepEqual(current(reopen(project), icon.id), original);
  assert.deepEqual(project.ui.instances[0].components, []);
});

function volumeFixture() {
  const project = createProject('音量行布局');
  const root = insertUiObjectRecipe(project, settings, 'volumeRow', { preference: 'voiceVolume' });
  const components = project.ui.components;
  const title = components.find(item => item.kind === 'text')!;
  const slider = components.find(item => item.kind === 'preference')!;
  const titleOwner = uiObjectRoot(components, title.id)!;
  const sliderOwner = uiObjectRoot(components, slider.id)!;
  assert.equal(titleOwner.parentId, root.id);
  assert.equal(sliderOwner.parentId, root.id);
  return { project, root, title, slider, titleOwner, sliderOwner };
}

for (const placement of ['默认', '手调', '参数', '动画'] as const) {
  test(`标题成员装卸保留${placement}布局的音量子对象、滑条身份和声道`, () => {
    const { project, root, title, slider, titleOwner, sliderOwner } = volumeFixture();
    assert.deepEqual(rect(sliderOwner), volumeSliderGeometry);
    assert.equal(title.text, '语音音量');
    assert.equal(slider.slider?.showLabel, false);
    if (placement === '手调') Object.assign(sliderOwner, { x: .42, y: .2, width: .49, height: .61 });
    if (placement === '参数') {
      project.variables.push({ id: 'slider_x', name: '滑条左距', type: 'number', initial: sliderOwner.x, persistent: false });
      sliderOwner.propertyControls = { x: { mode: 'follow', parameterId: 'slider_x' } };
    }
    if (placement === '动画') addUiAnimationTrack(createUiAnimationClip(project, settings), sliderOwner, 'x');
    const original = structuredClone([root, sliderOwner, slider]);
    const animations = structuredClone(project.ui.animations);
    removeUiObjectComponent(project, settings, title.id);
    assert.deepEqual(uiObjectMembers(project.ui.components, titleOwner.id), []);
    assert.deepEqual(original.map(item => current(project, item.id)), original);
    const replacement = addUiObjectComponent(project, settings, titleOwner.id, 'text', { text: title.text });
    const saved = reopen(project);
    assert.equal(current(saved, replacement.id).text, '语音音量');
    assert.deepEqual(original.map(item => current(saved, item.id)), original);
    assert.deepEqual(saved.ui.animations, animations);
  });
}

for (const kind of ['text', 'preference'] as const) {
  test(`隐藏再恢复继承的 ${kind} 成员时保留派生方案覆盖和原始身份`, () => {
    const { project, title, slider, titleOwner, sliderOwner } = volumeFixture();
    const member = kind === 'text' ? title : slider;
    project.ui.instances = [
      { id: 'parent', name: '父方案', components: [] },
      { id: 'derived', name: '派生方案', baseUiId: 'parent', components: [] },
      { id: 'sibling', name: '另一方案', baseUiId: 'parent', components: [] },
    ];
    project.ui.activeInstanceId = 'parent';
    const inherited = editableUiComponent(project.ui, member.id)!;
    inherited.name = '父方案组件';
    if (kind === 'text') inherited.text = '父方案标题';
    else inherited.preference = 'musicVolume';
    project.ui.activeInstanceId = 'derived';
    const local = editableUiComponent(project.ui, member.id)!;
    local.name = '派生方案组件';
    if (kind === 'text') {
      local.text = '派生方案标题';
      local.style = { ...local.style, fontSize: 42 };
    } else local.slider = { ...local.slider, reverse: true };
    const before = structuredClone(project);
    removeUiObjectComponent(project, settings, member.id);
    assert.deepEqual(project.ui.instances[1].hiddenComponentIds, [member.id]);
    assert.deepEqual(project.ui.instances[1].components, before.ui.instances![1].components);
    const saved = reopen(project);
    assert.ok(!effectiveUiComponents(saved.ui).some(item => item.id === member.id));
    assert.deepEqual(current(saved, titleOwner.id), titleOwner);
    assert.deepEqual(current(saved, sliderOwner.id), sliderOwner);
    assert.deepEqual(effectiveUiComponents({ ...saved.ui, activeInstanceId: 'sibling' }).find(item => item.id === member.id), inherited);
    restoreHiddenUiObject(saved, member.id);
    assert.deepEqual(saved.ui.instances![1].hiddenComponentIds, []);
    assert.deepEqual(current(reopen(saved), member.id), local);
    assert.deepEqual(saved.ui.components, before.ui.components);
    assert.deepEqual(saved.ui.instances![0], before.ui.instances![0]);
    assert.deepEqual(saved.ui.instances![2], before.ui.instances![2]);
  });
}

test('页面蓝图监听点击时保护按钮成员，仍可独立更换文字成员', () => {
  const { project, root } = fixture();
  const button = addUiObjectComponent(project, main, root.id, 'button');
  const title = addUiObjectComponent(project, main, root.id, 'text');
  const graph = createUiEventGraph(project, main, '外部点击监听');
  const click = ensureUiClickEvent(project, graph, button.id, main);
  assert.equal(button.events, undefined);
  const referencedGraph = structuredClone(graph);
  const removeButton = () => removeUiObjectComponent(project, main, button.id);
  const before = structuredClone(project);
  assert.throws(removeButton, /蓝图.*外部点击监听.*引用/);
  assert.deepEqual(project, before);
  removeUiObjectComponent(project, main, title.id);
  assert.deepEqual(uiObjectMembers(project.ui.components, root.id), [button]);
  const withoutText = structuredClone(project);
  assert.throws(removeButton, /蓝图.*外部点击监听.*引用/);
  assert.deepEqual(project, withoutText);
  addUiObjectComponent(project, main, root.id, 'text', { text: '新标题' });
  const saved = reopen(project);
  const savedGraph = saved.blueprints.find(item => item.id === graph.id)!;
  assert.equal(savedGraph.nodes.find(item => item.id === click.id)!.properties.componentId, button.id);
  assert.deepEqual(project.blueprints.find(item => item.id === graph.id), referencedGraph);
  assert.equal(current(saved, button.id).objectId, root.id);
});
