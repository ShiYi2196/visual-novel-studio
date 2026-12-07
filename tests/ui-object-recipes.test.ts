import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, effectiveUiComponents, projectSchema, uiComponentLimit, type Project, type UiButtonState, type UiComponent } from '../src/core/model';
import { extraPreferenceSlot, replacesPreferenceSlider } from '../src/core/preferences';
import { mutateProject } from '../src/core/project-mutation';
import { insertUiTemplate, readUiTemplate, templatePage, volumeSliderGeometry } from '../src/core/ui-component-templates';
import { resolveUiHierarchy } from '../src/core/ui-hierarchy';
import { uiImageAsset } from '../src/core/ui-image';
import { insertUiAuthoringObject, insertUiObjectRecipe, uiObjectRecipeProblem } from '../src/core/ui-object-recipes';
import { removeUiObjectComponent } from '../src/core/ui-objects';

const main = 'ui:main', settings = 'ui:preferences';
const rect = (component: UiComponent) => [component.x, component.y, component.width, component.height];
const reopen = (project: Project) => projectSchema.parse(JSON.parse(JSON.stringify(project)));
const members = (components: readonly UiComponent[], owner: UiComponent) => components.filter(component => component.objectId === owner.id);
function member(components: readonly UiComponent[], owner: UiComponent, kind: UiComponent['kind']) {
  const part = members(components, owner).find(component => component.kind === kind);
  assert.ok(part, `Missing ${kind} on ${owner.name}`);
  return part;
}
const linked = (parameterId: string) => ({ mode: 'follow' as const, parameterId });
const fill = (id: string): UiComponent => ({ id, kind: 'text', page: 'main', text: id, x: 0, y: 0, width: .1, height: .1 });

test('新建按钮把布局留在对象上，图像、文字和交互能独立移除且不会升级旧控件', () => {
  const project = createProject(), legacy: UiComponent = { ...fill('old'), kind: 'button', text: '老按钮', action: 'start' };
  const components = project.ui.components;
  components.push(legacy);
  const owner = insertUiAuthoringObject(project, main, 'button', { name: '主页入口', text: '启程', x: .17, y: .21, width: .32, height: .12, layer: 8,
    layout: { version: 1, rotation: 8 }, style: { opacity: .72, fontSize: 28, textColor: '#ffffff', pressedBackground: '#104458' } });
  assert.equal(owner.objectRoot, true);
  assert.equal(owner.kind, 'panel');
  assert.equal(owner.name, '主页入口');
  assert.equal(owner.text, '');
  assert.equal(owner.action, undefined);
  assert.equal(owner.layer, 8);
  assert.equal(owner.layout?.rotation, 8);
  assert.deepEqual(rect(owner), [.17, .21, .32, .12]);
  assert.deepEqual(owner.style, { opacity: .72 });
  assert.equal(components.length, 5);
  for (const part of members(components, owner)) {
    assert.deepEqual(rect(part), [0, 0, 1, 1]);
    assert.equal(part.layout, undefined);
    assert.equal(part.layer, undefined);
  }
  const caption = member(components, owner, 'text'), click = member(components, owner, 'button'), surface = member(components, owner, 'image');
  assert.deepEqual([caption.text, caption.style?.fontSize, caption.style?.align, caption.style?.opacity, caption.style?.pressedBackground], ['启程', 28, 'center', undefined, undefined]);
  assert.deepEqual([surface.name, surface.style?.pressedBackground, surface.style?.opacity, surface.text], ['图像', '#104458', undefined, '']);
  assert.deepEqual([click.name, click.action, click.text, click.skin], ['点击交互', 'start', '', { hideText: true }]);
  for (const field of ['background', 'hoverBackground', 'pressedBackground', 'selectedBackground', 'disabledBackground'] as const) assert.equal(click.style?.[field], '#00000000');
  const restored = reopen(project);
  assert.equal(restored.schemaVersion, 32);
  assert.equal(restored.ui.components.find(component => component.id === caption.id)?.style?.textBox, 'caption');
  assert.deepEqual(restored.ui.components[0], legacy);
  const before = resolveUiHierarchy(components, { viewport: project }).find(row => row.component.id === caption.id)!.geometry;
  removeUiObjectComponent(project, main, click.id);
  const after = resolveUiHierarchy(project.ui.components, { viewport: project }).find(row => row.component.id === caption.id)!.geometry;
  assert.deepEqual(after?.matrix, before?.matrix);
  assert.deepEqual(members(project.ui.components, owner).map(part => part.id), [surface.id, caption.id]);
  removeUiObjectComponent(restored, main, caption.id);
  assert.equal(member(restored.ui.components, owner, 'button').action, 'start');
  assert.equal(insertUiAuthoringObject(restored, settings, 'button').objectRoot, true);
  assert.equal(restored.ui.components.at(-1)?.action, 'return');
});

test('位置和不透明度、文字和底色、素材及点击属性分别归属于可编辑的实际接收件', () => {
  const project = createProject(), graph = 'entry_graph', sound = 'ui_sound';
  const controls = { x: linked('left'), layoutRotation: linked('rotation'), layer: linked('depth'), opacity: linked('alpha'),
    fontSize: linked('size'), text: linked('caption'), background: linked('tint'), idleImage: linked('icon'), enabled: linked('ready') };
  const owner = insertUiObjectRecipe(project, main, 'button', { action: undefined, nativeSlot: 'main:start', clickMode: 'replace', blueprintId: graph,
    events: { beforeClick: graph }, clickSoundId: sound, selectedWhen: { kind: 'all', conditions: [] }, propertyControls: controls });
  const components = project.ui.components, click = member(components, owner, 'button');
  assert.deepEqual(owner.propertyControls, { x: controls.x, layoutRotation: controls.layoutRotation, layer: controls.layer, opacity: controls.opacity });
  assert.deepEqual(member(components, owner, 'text').propertyControls, { fontSize: controls.fontSize, text: controls.text });
  assert.deepEqual(member(components, owner, 'image').propertyControls, { background: controls.background, image: controls.idleImage });
  assert.equal(members(components, owner).filter(part => part.kind === 'image').length, 1);
  assert.deepEqual(click.propertyControls, { enabled: controls.enabled });
  assert.deepEqual([click.action, click.nativeSlot, click.blueprintId, click.clickMode, click.clickSoundId, click.events, click.selectedWhen],
    [undefined, 'main:start', graph, 'replace', sound, { beforeClick: graph }, { kind: 'all', conditions: [] }]);
  assert.equal(owner.nativeSlot, undefined);
  const hidden = insertUiObjectRecipe(project, main, 'button', { text: '纯图片', skin: { hideText: true }, tooltip: '' });
  assert.equal(member(components, hidden, 'button').tooltip, '');
  assert.equal(members(components, hidden).some(part => part.kind === 'text'), false);
  const fallback = insertUiObjectRecipe(project, main, 'button', { text: '旧提示', skin: { hideText: true } });
  assert.equal(member(components, fallback, 'button').tooltip, '旧提示');
});

test('只提供悬停皮肤时保持普通底色；按下和选中沿用悬停图，禁用仍有自己的底色', () => {
  const project = createProject();
  const owner = insertUiObjectRecipe(project, main, 'button', { skin: { hover: 'highlight' }, style: { background: '#193944', disabledBackground: '#555555' } });
  const surface = member(project.ui.components, owner, 'image'), image = surface;
  assert.equal(member(project.ui.components, owner, 'text').text, '开始游戏');
  assert.deepEqual([surface.style?.background, surface.style?.hoverBackground, surface.style?.pressedBackground, surface.style?.selectedBackground, surface.style?.disabledBackground],
    ['#193944', '#00000000', '#00000000', '#00000000', '#555555']);
  assert.equal(image.assetId, undefined);
  assert.equal(image.skin?.hover, 'highlight');
  assert.equal(image.imageMode, undefined);
  assert.equal(member(project.ui.components, owner, 'button').skin?.hover, undefined);
});

test('图文按钮各次新建有独立身份和可定位的空图标；交互图片随同一按钮实际状态切换', () => {
  const project = createProject();
  project.assets = ['idle', 'hover', 'pressed'].map(id => ({ id, kind: 'image', name: id, path: `assets/${id}.png` }));
  project.ui.componentTemplates = { imageButton: { fontSize: 30 } };
  const first = insertUiObjectRecipe(project, main, 'imageButton'), second = insertUiObjectRecipe(project, main, 'imageButton');
  const components = project.ui.components;
  assert.equal(components.length, 12);
  assert.equal(new Set(components.map(part => part.id)).size, 12);
  assert.notDeepEqual(rect(first), rect(second));
  assert.equal(components.some(part => part.template || part.templatePart), false);
  const iconOwner = components.find(part => part.objectRoot && part.parentId === first.id)!;
  assert.deepEqual(rect(iconOwner), [.055, .16, .16, .68]);
  const image = member(components, iconOwner, 'image'), click = member(components, first, 'button');
  assert.equal(image.assetId, undefined);
  assert.equal(image.imageMode, 'image');
  assert.equal(image.style?.imageFit, 'contain');
  assert.equal(click.action, undefined);
  assert.equal(member(components, first, 'text').style?.fontSize, 30);
  assert.equal(reopen(project).ui.components.find(part => part.id === image.id)?.assetId, undefined);
  image.assetId = 'idle'; image.skin = { hover: 'hover', pressed: 'pressed' };
  const saved = reopen(project);
  const displayed = (state: UiButtonState) => {
    const row = resolveUiHierarchy(saved.ui.components, { state: part => part.id === click.id ? state : 'idle' }).find(part => part.component.id === image.id)!;
    return uiImageAsset(row.component, row.state);
  };
  assert.deepEqual([displayed('idle'), displayed('hover'), displayed('pressed'), displayed('selected'), displayed('disabled')], ['idle', 'hover', 'pressed', 'hover', 'idle']);
  removeUiObjectComponent(saved, main, click.id);
  assert.equal(displayed('pressed'), 'idle');
  assert.equal(saved.ui.components.find(part => part.id === iconOwner.id)?.parentId, first.id);
});

test('音量行生成真实标题和设置滑条，按当前方案选择下一声道，不覆盖系统行或旧模板', () => {
  const project = createProject(), old = insertUiTemplate(project, main, 'imageButton');
  const oldParts = structuredClone(project.ui.components);
  project.ui.instances = [{ id: 'compact', name: '紧凑', components: [] }]; project.ui.activeInstanceId = 'compact';
  project.playerPreferenceSettings = { musicVolume: { name: '音乐响度' } };
  project.ui.componentTemplates = { volumeRow: { fontSize: 31 } };
  const first = insertUiObjectRecipe(project, settings, 'volumeRow'), second = insertUiObjectRecipe(project, settings, 'volumeRow');
  const scoped = project.ui.instances[0].components;
  assert.equal(scoped.length, 10);
  assert.equal(first.name, '音乐响度');
  assert.equal(members(scoped, first).length, 0);
  for (const [owner, channel] of [[first, 'musicVolume'], [second, 'soundVolume']] as const) {
    const children = scoped.filter(part => part.parentId === owner.id);
    assert.equal(children.length, 2);
    const title = member(scoped, children[0], 'text'), slider = member(scoped, children[1], 'preference');
    assert.equal(title.text, owner.name);
    assert.deepEqual([title.style?.fontSize, title.style?.align], [31, 'left']);
    assert.deepEqual([slider.preference, slider.nativeSlot, slider.slider?.showLabel, slider.slider?.showPercentage], [channel, extraPreferenceSlot, false, true]);
    assert.equal(replacesPreferenceSlider(slider, channel), false);
    assert.deepEqual(rect(children[1]), Object.values(volumeSliderGeometry(true)));
  }
  assert.deepEqual(project.ui.components, oldParts);
  assert.equal(readUiTemplate(project, main, old.id)?.kind, 'imageButton');
  assert.equal(effectiveUiComponents(reopen(project).ui).length, oldParts.length + 10);
  assert.equal(uiObjectRecipeProblem(project, main, 'volumeRow'), undefined);
  assert.equal(uiObjectRecipeProblem(project, 'ui:voiceSettings', 'volumeRow'), undefined);
  assert.ok(uiObjectRecipeProblem(project, settings, 'volumeRow', { preference: 'textSpeed' }));
});

test('容量按整个预设树预检，子对象及附着组件也计数；最后一个组件失败不留下半个对象', () => {
  const project = createProject();
  project.ui.components.push(fill('sentinel'));
  const local = project.ui.components, entry = local[0], before = structuredClone(project);
  assert.throws(() => insertUiObjectRecipe(project, main, 'button', { action: 'minigameSuccess' }), /小游戏/);
  assert.deepEqual(project, before);
  assert.equal(local, project.ui.components);
  assert.equal(entry, local[0]);
  assert.equal(project.schemaVersion, 1);
  assert.throws(() => insertUiObjectRecipe(project, main, 'button', { propertyControls: { hoverImage: linked('hover') } }), /不能无损/);
  assert.deepEqual(project, before);
  local.push(...Array.from({ length: uiComponentLimit - 6 }, (_, index) => fill(`spacer_${index}`)));
  assert.match(uiObjectRecipeProblem(project, main, 'imageButton') ?? '', /需要 6 .*仅剩 5/);
  assert.throws(() => insertUiObjectRecipe(project, main, 'imageButton'), /仅剩 5/);
  assert.equal(local.length, uiComponentLimit - 5);
  local.pop();
  assert.equal(uiObjectRecipeProblem(project, main, 'imageButton'), undefined);
  insertUiObjectRecipe(project, main, 'imageButton');
  assert.equal(local.length, uiComponentLimit);
});

test('新建可在同一撤销事务内连续嵌套；传入锁定状态不会阻止自身预设的初始化', () => {
  const base = createProject(), original = fill('untouched'); base.ui.components.push(original);
  const next = mutateProject(base, draft => {
    const owner = insertUiAuthoringObject(draft, main, undefined, { name: '容器' });
    const local = templatePage(draft, main)!.local;
    const first = insertUiObjectRecipe(draft, main, 'imageButton', { parentId: owner.id, editor: { locked: true } });
    const second = insertUiObjectRecipe(draft, main, 'button', { parentId: owner.id });
    assert.equal(local, templatePage(draft, main)!.local);
    assert.equal(first.editor?.locked, true);
    assert.equal(second.parentId, first.parentId);
    assert.throws(() => insertUiObjectRecipe(draft, main, 'button', { parentId: first.id }), /解锁/);
    assert.equal(local.length, 12);
  });
  assert.equal(next.ui.components[0], original);
  assert.equal(base.ui.components.length, 1);
  assert.equal(base.schemaVersion, 1);
  assert.equal(reopen(next).schemaVersion, 32);
});
