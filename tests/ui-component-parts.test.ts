import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, editableUiComponent, effectiveUiComponents, projectSchema, type Project, type UiComponent } from '../src/core/model';
import { addUiPart, removeUiPart, uiPartOptions, type UiPartKind } from '../src/core/ui-component-parts';
import { insertUiTemplate, readUiTemplate, setUiTemplateChannel } from '../src/core/ui-component-templates';
import { addUiAnimationTrack, createUiAnimationClip } from '../src/core/ui-animation-clips';
import { createUiEventGraph, ensureUiClickEvent } from '../src/core/ui-logic';

const main = 'ui:main', settings = 'ui:preferences';

function fixture(kind: 'panel' | 'text' | 'image' | 'button' = 'panel') {
  const project = createProject('可装卸结构');
  const root: UiComponent = { id: 'host', name: '原有控件', page: 'main', kind, text: '原有文字',
    x: .1, y: .2, width: .5, height: .15, style: { background: '#00000000', textColor: '#f5f7f7' } };
  const child: UiComponent = { id: 'existing_child', name: '原有子容器', page: 'main', kind: 'panel', text: '',
    parentId: root.id, x: 0, y: 0, width: 1, height: 1, style: { background: '#00000000' } };
  const descendant: UiComponent = { id: 'existing_descendant', name: '原有子文字', page: 'main', kind: 'text', text: '保留的子项',
    parentId: child.id, x: .1, y: .1, width: .2, height: .2 };
  const sibling: UiComponent = { id: 'outside', name: '独立控件', page: 'main', kind: 'text', text: '旁边的文字',
    x: .7, y: .2, width: .2, height: .1 };
  if (kind === 'image') {
    project.assets.push({ id: 'picture', name: '原图片', kind: 'image', path: 'assets/picture.png' });
    root.assetId = 'picture';
  }
  project.ui.components = [root, child, descendant, sibling];
  return { project, root };
}

function object(project: Project, id: string) {
  const component = effectiveUiComponents(project.ui).find(item => item.id === id);
  assert.ok(component, `控件 ${id} 应继续存在`);
  return component;
}

function status(project: Project, pageId: string, rootId: string, kind: UiPartKind) {
  const result = uiPartOptions(project, pageId, rootId).find(item => item.kind === kind);
  assert.ok(result, `应能读取 ${kind} 的部件状态`);
  return result;
}

function installed(project: Project, pageId: string, rootId: string, kind: UiPartKind) {
  const result = status(project, pageId, rootId, kind);
  assert.equal(result.problem, undefined);
  assert.ok(result.component, `${kind} 应已安装`);
  assert.equal(result.removable, true, `${kind} 应可移除`);
  return result.component;
}

function rect(component: UiComponent) {
  return { x: component.x, y: component.y, width: component.width, height: component.height };
}

function reopen(project: Project, format: 2 | 32 = 2) {
  assert.equal(project.schemaVersion, format);
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.equal(saved.schemaVersion, format);
  return saved;
}

const orders = [['title', 'icon', 'button'], ['button', 'icon', 'title']] as const;
for (const order of orders) {
  test(`a transparent panel has independent singleton parts in ${order.join(' → ')} order, and removing its click layer preserves the rest`, () => {
    const { project, root } = fixture(), originalRoot = structuredClone(root);
    const initialCount = project.ui.components.length;
    for (const kind of order) addUiPart(project, main, root.id, kind);
    const title = installed(project, main, root.id, 'title');
    const icon = installed(project, main, root.id, 'icon');
    const button = installed(project, main, root.id, 'button');
    assert.deepEqual(uiPartOptions(project, main, root.id).filter(item => item.component).map(item => item.kind), ['title', 'icon', 'button']);
    assert.equal(new Set([root.id, title.id, icon.id, button.id]).size, 4, '点击与显示文字拥有独立对象身份');
    assert.equal(project.ui.components.length, initialCount + 3);
    assert.deepEqual(object(project, root.id), originalRoot);
    for (const [kind, component] of [['title', title], ['icon', icon], ['button', button]] as const) {
      assert.equal(component.parentId, root.id);
      assert.equal(component.templatePart, kind);
      assert.equal(project.ui.components.filter(item => item.parentId === root.id && item.templatePart === kind).length, 1);
    }
    assert.equal(button.kind, 'button');
    assert.equal(button.childLayer, 'background');
    assert.deepEqual(rect(button), { x: 0, y: 0, width: 1, height: 1 });
    assert.equal(button.style?.background, '#00000000');
    assert.equal(button.skin?.hideText, true, '透明点击层不能再次绘制默认按钮文字');
    assert.equal(title.kind, 'text');
    assert.equal(icon.kind, 'image');
    assert.equal(icon.imageMode, 'image');

    const partIds = { title: title.id, icon: icon.id, button: button.id };
    const beforeRepeatedAdd = structuredClone(project);
    for (const kind of [...order].reverse()) assert.equal(addUiPart(project, main, root.id, kind).id, partIds[kind]);
    assert.deepEqual(project, beforeRepeatedAdd, '已安装部件的重复添加不改变工程');
    const saved = reopen(project, 32);
    assert.equal(installed(saved, main, root.id, 'button').id, button.id);
    assert.equal(installed(saved, main, root.id, 'icon').imageMode, 'image');
    assert.throws(() => projectSchema.parse({ ...saved, schemaVersion: 31 }), /新版图像配置.*工程格式 32/);

    const remaining = structuredClone(project.ui.components.filter(item => item.id !== button.id));
    removeUiPart(project, main, root.id, 'button');
    assert.deepEqual(project.ui.components, remaining);
    assert.equal(status(project, main, root.id, 'button').component, undefined);
    assert.equal(installed(project, main, root.id, 'title').id, title.id);
    assert.equal(installed(project, main, root.id, 'icon').id, icon.id);
    assert.equal(object(reopen(project, 32), root.id).kind, 'panel');
    const removed = structuredClone(project);
    removeUiPart(project, main, root.id, 'button');
    assert.deepEqual(project, removed, '重复移除不能影响已保留的部件');
  });
}

test('an inherited format-2 icon with a picture and fill is restored without adding a mode or upgrading', () => {
  const project = createProject(), host = insertUiTemplate(project, main, 'imageButton');
  const icon = installed(project, main, host.id, 'icon');
  project.assets.push({ id: 'legacy_picture', name: '旧图标', kind: 'image', path: 'assets/legacy-picture.png' });
  icon.assetId = 'legacy_picture';
  icon.style = { ...icon.style, background: '#356976' };
  const original = structuredClone(icon);
  project.ui.instances = [{ id: 'derived', name: '派生方案', components: [], hiddenComponentIds: [icon.id] }];
  project.ui.activeInstanceId = 'derived';
  assert.equal(status(project, main, host.id, 'icon').component, undefined);
  const restored = addUiPart(project, main, host.id, 'icon');
  assert.deepEqual(restored, original);
  assert.equal(restored.imageMode, undefined);
  assert.deepEqual(installed(reopen(project), main, host.id, 'icon'), original);
});

test('removing and reinstalling a volume title reflows the default slider without changing its identity or channel', () => {
  const project = createProject('音量行布局'), root = insertUiTemplate(project, settings, 'volumeRow');
  setUiTemplateChannel(project, settings, root.id, 'voiceVolume');
  const before = readUiTemplate(project, settings, root.id)!;
  const titleId = before.title!.id, sliderId = before.slider!.id;
  const originalRoot = structuredClone(before.root);
  assert.deepEqual(rect(before.slider!), { x: .31, y: .07, width: .67, height: .86 });

  removeUiPart(project, settings, root.id, 'title');
  const withoutTitle = readUiTemplate(project, settings, root.id)!;
  assert.equal(withoutTitle.title, undefined);
  assert.equal(effectiveUiComponents(project.ui).some(item => item.id === titleId), false);
  assert.equal(withoutTitle.slider!.id, sliderId);
  assert.deepEqual(rect(withoutTitle.slider!), { x: .02, y: .07, width: .96, height: .86 });
  assert.equal(withoutTitle.channel, 'voiceVolume');
  assert.equal(withoutTitle.slider!.slider?.showLabel, false);
  assert.deepEqual(withoutTitle.root, originalRoot);
  assert.deepEqual(readUiTemplate(reopen(project), settings, root.id)!.problems, []);

  const title = addUiPart(project, settings, root.id, 'title');
  const restored = readUiTemplate(project, settings, root.id)!;
  assert.equal(restored.title!.id, title.id);
  assert.equal(restored.title!.text, '语音音量');
  assert.equal(restored.title!.templateFontSize, restored.sharedFontSize);
  assert.equal(restored.slider!.id, sliderId);
  assert.deepEqual(rect(restored.slider!), { x: .31, y: .07, width: .67, height: .86 });
  assert.equal(restored.channel, 'voiceVolume');
  assert.deepEqual(readUiTemplate(reopen(project), settings, root.id)!.problems, []);
});

test('volume title removal and reinstallation preserve a manually positioned slider', () => {
  const project = createProject('手调音量行'), root = insertUiTemplate(project, settings, 'volumeRow');
  const slider = readUiTemplate(project, settings, root.id)!.slider!;
  Object.assign(slider, { x: .42, y: .2, width: .49, height: .61 });
  const manual = structuredClone(slider);
  removeUiPart(project, settings, root.id, 'title');
  assert.deepEqual(readUiTemplate(project, settings, root.id)!.slider, manual);
  addUiPart(project, settings, root.id, 'title');
  assert.deepEqual(readUiTemplate(reopen(project), settings, root.id)!.slider, manual);
});

for (const authority of ['parameter', 'animation'] as const) {
  test(`volume title edits preserve default-looking slider geometry owned by a ${authority}`, () => {
    const project = createProject('受控音量行'), root = insertUiTemplate(project, settings, 'volumeRow');
    const slider = readUiTemplate(project, settings, root.id)!.slider!;
    if (authority === 'parameter') {
      project.variables.push({ id: 'slider_x', name: '滑条左距', type: 'number', initial: slider.x, persistent: false });
      slider.propertyControls = { x: { mode: 'follow', parameterId: 'slider_x' } };
    } else {
      addUiAnimationTrack(createUiAnimationClip(project, settings), slider, 'x');
    }
    const originalSlider = structuredClone(slider), animations = structuredClone(project.ui.animations);
    removeUiPart(project, settings, root.id, 'title');
    assert.deepEqual(readUiTemplate(project, settings, root.id)!.slider, originalSlider);
    addUiPart(project, settings, root.id, 'title');
    assert.deepEqual(readUiTemplate(reopen(project), settings, root.id)!.slider, originalSlider);
    assert.deepEqual(project.ui.animations, animations);
  });
}

for (const kind of ['title', 'slider'] as const) {
  test(`removing an inherited volume ${kind} hides only that part and reinstalling restores its original ID and local override`, () => {
    const project = createProject('派生音量行'), root = insertUiTemplate(project, settings, 'volumeRow');
    const originalId = installed(project, settings, root.id, kind).id;
    project.ui.instances = [
      { id: 'parent', name: '父方案', components: [] },
      { id: 'derived', name: '派生方案', baseUiId: 'parent', components: [] },
      { id: 'sibling', name: '另一方案', baseUiId: 'parent', components: [] },
    ];
    project.ui.activeInstanceId = 'parent';
    const inherited = editableUiComponent(project.ui, originalId)!;
    inherited.name = '父方案部件';
    if (kind === 'title') inherited.text = '父方案标题';
    else inherited.preference = 'voiceVolume';
    project.ui.activeInstanceId = 'derived';
    const local = editableUiComponent(project.ui, originalId)!;
    local.name = '派生方案部件';
    if (kind === 'title') { local.text = '派生方案标题'; local.style = { ...local.style, fontSize: 42 }; }
    else local.slider = { ...local.slider, reverse: true };
    const originalPart = structuredClone(local), base = structuredClone(project.ui.components);
    const parent = structuredClone(project.ui.instances[0]), sibling = structuredClone(project.ui.instances[2]);

    removeUiPart(project, settings, root.id, kind);
    assert.equal(status(project, settings, root.id, kind).component, undefined);
    assert.ok(project.ui.instances[1].hiddenComponentIds?.includes(originalId));
    assert.deepEqual(project.ui.instances[1].components.find(item => item.id === originalId), originalPart, '隐藏保留派生方案原有覆盖');
    assert.ok(effectiveUiComponents({ ...project.ui, activeInstanceId: 'sibling' }).some(item => item.id === originalId));
    if (kind === 'title') assert.deepEqual(rect(readUiTemplate(project, settings, root.id)!.slider!), { x: .02, y: .07, width: .96, height: .86 });
    assert.equal(status(reopen(project), settings, root.id, kind).component, undefined);

    const restored = addUiPart(project, settings, root.id, kind);
    assert.equal(restored.id, originalId);
    assert.deepEqual(restored, originalPart);
    assert.equal(project.ui.instances[1].hiddenComponentIds?.includes(originalId), false);
    assert.equal(effectiveUiComponents(project.ui).filter(item => item.id === originalId).length, 1);
    assert.deepEqual(project.ui.components, base);
    assert.deepEqual(project.ui.instances[0], parent);
    assert.deepEqual(project.ui.instances[2], sibling);
    assert.equal(readUiTemplate(project, settings, root.id)!.root.id, root.id);
    if (kind === 'title') assert.deepEqual(rect(readUiTemplate(project, settings, root.id)!.slider!), { x: .31, y: .07, width: .67, height: .86 });
    assert.deepEqual(installed(reopen(project), settings, root.id, kind), originalPart);
  });
}

const legacyBodies = [['text', 'title', 'panel'], ['image', 'icon', 'panel'], ['button', 'button', 'text']] as const;
for (const [componentKind, partKind, remainingKind] of legacyBodies) {
  test(`an ordinary legacy ${componentKind} root can lose and regain its ${partKind} capability without deleting its hierarchy`, () => {
    const { project, root } = fixture(componentKind);
    assert.equal(project.schemaVersion, 1);
    assert.equal(projectSchema.safeParse(project).success, true);
    assert.equal(installed(project, main, root.id, partKind).id, root.id);
    const otherObjects = structuredClone(project.ui.components.filter(item => item.id !== root.id));
    const originalRect = rect(root), originalText = root.text;

    removeUiPart(project, main, root.id, partKind);
    const retained = object(project, root.id);
    assert.equal(retained.kind, remainingKind);
    assert.equal(retained.name, root.name);
    assert.deepEqual(rect(retained), originalRect);
    for (const component of otherObjects) assert.deepEqual(object(project, component.id), component);
    assert.equal(status(project, main, root.id, partKind).component, undefined);
    if (componentKind === 'button') {
      assert.equal(installed(project, main, root.id, 'title').id, root.id);
      assert.equal(retained.text, originalText, '移除点击后根对象的文字仍保留');
    }
    assert.equal(object(reopen(project), root.id).kind, remainingKind);

    const restored = addUiPart(project, main, root.id, partKind);
    assert.equal(restored.kind, componentKind);
    if (partKind === 'icon') {
      assert.notEqual(restored.id, root.id);
      assert.equal(restored.imageMode, 'image');
    }
    assert.equal(installed(project, main, root.id, partKind).id, restored.id);
    const reinstalled = structuredClone(project);
    assert.equal(addUiPart(project, main, root.id, partKind).id, restored.id);
    assert.deepEqual(project, reinstalled);
    assert.deepEqual(rect(object(project, root.id)), originalRect);
    for (const component of otherObjects) assert.deepEqual(object(project, component.id), component);
    assert.equal(installed(reopen(project, partKind === 'icon' ? 32 : 2), main, root.id, partKind).id, restored.id);
  });
}

test('an external blueprint click reference blocks removing a legacy button capability while its text remains independently detachable', () => {
  const { project, root } = fixture('button');
  const graph = createUiEventGraph(project, main, '外部点击监听');
  const click = ensureUiClickEvent(project, graph, root.id, main);
  assert.equal(root.events, undefined, '引用来自页面蓝图，不依赖按钮自己的回调字段');
  const referencedGraph = structuredClone(graph), before = structuredClone(project);
  assert.throws(() => removeUiPart(project, main, root.id, 'button'), /蓝图.*外部点击监听.*(?:使用|引用)/);
  assert.deepEqual(project, before, '拒绝不能先转根类型、删事件或升级工程格式');
  assert.equal(project.schemaVersion, 1);

  removeUiPart(project, main, root.id, 'title');
  assert.equal(object(project, root.id).kind, 'button');
  assert.equal(object(project, root.id).skin?.hideText, true);
  assert.equal(status(project, main, root.id, 'title').component, undefined);
  assert.equal(installed(project, main, root.id, 'button').id, root.id);
  assert.deepEqual(project.blueprints.find(item => item.id === graph.id), referencedGraph);
  const withoutText = structuredClone(project);
  assert.throws(() => removeUiPart(project, main, root.id, 'button'), /蓝图.*外部点击监听.*(?:使用|引用)/);
  assert.deepEqual(project, withoutText);

  const title = addUiPart(project, main, root.id, 'title');
  assert.equal(title.id, root.id);
  assert.equal(title.text, root.text);
  assert.notEqual(title.skin?.hideText, true);
  assert.equal(project.blueprints.find(item => item.id === graph.id)!.nodes.find(item => item.id === click.id)!.properties.componentId, root.id);
  assert.deepEqual(project.blueprints.find(item => item.id === graph.id), referencedGraph);
  assert.equal(installed(reopen(project), main, root.id, 'button').id, root.id);
});
