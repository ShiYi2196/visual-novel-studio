import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import { createProject, type Project, type UiComponent } from '../src/core/model';
import { uiClickComponentHasOwnAppearance } from '../src/core/ui-click-component';
import { uiInspectorSearchLabels } from '../src/core/ui-inspector-search';
import { uiButtonAccessibleName } from '../src/core/ui-names';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { migrateLegacyUiProject } from '../src/core/ui-project-migration';

type Inspector = typeof import('../src/renderer/UiInspector') & typeof import('../src/renderer/UiObjectComponents');
let renderer: Promise<Inspector> | undefined;
function loadInspector() {
  return renderer ??= build({
    stdin: { contents: "export { ThemeInspector } from './UiInspector'; export { UiObjectConversion } from './UiObjectComponents';", resolveDir: fileURLToPath(new URL('../src/renderer/', import.meta.url)) },
    bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react', 'react/*', 'react-dom', 'react-dom/*'], loader: { '.css': 'empty' }, logLevel: 'silent',
  }).then(result => {
    const module = { exports: {} as Inspector };
    new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
    return module.exports;
  });
}

const refuseEdits = () => { throw new Error('只读查看不得修改工程'); };
async function inspect(project: Project, component: UiComponent) {
  const { ThemeInspector } = await loadInspector();
  return renderToStaticMarkup(createElement(ThemeInspector, { project, id: component.id, commit: refuseEdits, assetUrl: () => undefined, selectUi: () => {} }));
}

function fixture() {
  const project = createProject('组件属性'), owner = insertUiObject(project, 'ui:main', undefined, { name: '开始入口' });
  const click = addUiObjectComponent(project, 'ui:main', owner.id, 'button');
  const image = addUiObjectComponent(project, 'ui:main', owner.id, 'image', { name: '菜单插画', assetId: undefined });
  const title = addUiObjectComponent(project, 'ui:main', owner.id, 'text', { name: '标题', text: '开始游戏' });
  return { project, owner, click, image, title };
}

function buttonTag(html: string, label: string) {
  const tag = html.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))?.[0];
  assert.ok(tag, label);
  return tag;
}

function memberCard(html: string, member: UiComponent) {
  const marker = `data-ui-object-component="${member.id}"`;
  const start = html.indexOf(marker);
  assert.notEqual(start, -1, member.id);
  const end = html.indexOf('data-ui-object-component="', start + marker.length);
  return html.slice(start, end === -1 ? undefined : end);
}

test('only a transparent attached click receiver omits the composite-button visual editor', () => {
  const { project, click, title } = fixture();
  assert.equal(uiClickComponentHasOwnAppearance(click), false);
  assert.deepEqual(uiInspectorSearchLabels(project, click, 'appearance'), []);
  assert.equal(uiButtonAccessibleName(click, title.text), '开始游戏');
  assert.equal(uiClickComponentHasOwnAppearance({ ...click, name: '继续', text: '旧读屏名称', action: 'start', propertyControls: { opacity: { mode: 'follow', parameterId: 'alpha' } } }), false);
  assert.equal(uiClickComponentHasOwnAppearance({ ...click, style: { ...click.style, borderWidth: 0 } }), false);
  const appearanceOverrides: Partial<UiComponent>[] = [
    { objectId: undefined }, { skin: { hideText: false } }, { skin: { hideText: true, hover: 'custom_hover' } },
    { style: undefined }, { style: { ...click.style, pressedBackground: '#ffffff' } }, { style: { ...click.style, borderWidth: 2 } },
    { propertyControls: { idleImage: { mode: 'follow', parameterId: 'portrait' } } }, { propertyControls: { pressedBackground: { mode: 'follow', parameterId: 'color' } } },
    { style: { ...click.style, borderWidth: 0 }, propertyControls: { borderWidth: { mode: 'follow', parameterId: 'border_size' } } },
  ];
  for (const overrides of appearanceOverrides) assert.equal(uiClickComponentHasOwnAppearance({ ...click, ...overrides }), true, JSON.stringify(overrides));
});

test('migrated buttons with an explicitly disabled border do not retain a false legacy appearance notice', async () => {
  const original = createProject('旧模板');
  original.ui.components = [{ id: 'start_button', name: '开始入口', kind: 'button', page: 'main', text: '开始', action: 'start', x: .1, y: .2, width: .3, height: .1 }];
  const { project } = migrateLegacyUiProject(original, { scope: 'all', includePageMedia: true, skipUnsupported: false });
  const click = project.ui.components.find(component => component.id === 'start_button')!;
  assert.equal(click.style?.borderWidth, 0);
  assert.equal(uiClickComponentHasOwnAppearance(click), false);
  assert.deepEqual(uiInspectorSearchLabels(project, click, 'appearance'), []);
  const card = memberCard(await inspect(project, click), click);
  assert.doesNotMatch(card, /旧式按钮的内置外观|按钮底图与边框/);
  assert.match(card, /由标题控制器驱动/);
});

test('an object and its click receiver share the inline inspector without adding a second picture or caption editor to the receiver', async () => {
  const { project, owner, click, image, title } = fixture(), before = structuredClone(project);
  const object = await inspect(project, owner);
  const focused = await inspect(project, click);
  assert.doesNotMatch(object, /data-ui-focused-member=/);
  assert.ok(focused.includes(`data-ui-focused-member="${click.id}"`));
  for (const html of [object, focused]) {
    assert.match(html, /data-ui-object-root="true"/);
    assert.ok(html.includes(`data-ui-object-components="${owner.id}"`));
    assert.doesNotMatch(html, /aria-label="(?:配置[^" ]+组件|返回所属对象|移除此组件)"/);
    for (const [member, name] of [[click, '点击交互'], [image, '菜单插画'], [title, '标题']] as const) {
      const card = memberCard(html, member);
      assert.ok(card.includes(`<span class="ui-group-title">${name}</span>`));
      assert.match(buttonTag(card, `移除${name}组件`), /role="menuitem"/);
    }
  }
  buttonTag(object, '添加点击交互组件');
  assert.doesNotMatch(buttonTag(object, '添加图像组件'), /\sdisabled(?:=|\s|>)/);
  for (const label of ['添加循环视频组件', '添加骨骼动画组件']) assert.match(buttonTag(object, label), /\sdisabled(?:=|\s|>)/);
  const input = memberCard(focused, click);
  assert.match(input, /data-ui-member-focused="true"/);
  const action = input.match(/<select[^>]*aria-label="点击动作"[^>]*>/)?.[0];
  assert.ok(action);
  assert.doesNotMatch(action, /\sdisabled(?:=|\s|>)/);
  assert.doesNotMatch(input, /data-ui-inspector-group="(?:content|appearance|member-[^"]*-legacy-appearance)"|aria-label="(?:文字|图片(?:素材|来源))"|按钮底图与边框/);
  assert.deepEqual(project, before);
});

test('object image defaults can be empty and old asset parameters stay visible without turning the image into a data-source chooser', async () => {
  const { project, image } = fixture();
  const original = structuredClone(project), receiver = memberCard(await inspect(project, image), image);
  assert.match(receiver, /无默认图片/); assert.match(receiver, /背景颜色、边框和圆角/);
  assert.match(receiver, /aria-label="外观预览状态"/);
  assert.doesNotMatch(receiver, /aria-label="图片来源"|解除旧素材关联/);
  const searchLabels = uiInspectorSearchLabels(project, image, 'content');
  assert.ok(searchLabels.includes('默认图片')); assert.ok(searchLabels.includes('按下图标')); assert.ok(!searchLabels.includes('图片来源'));
  assert.equal(receiver.match(/data-ui-inspector-group="image-interaction-icons"/g)?.length, 1);
  assert.deepEqual(project, original);
  image.assetParameterId = 'missing_asset_parameter';
  const previous = structuredClone(project), existing = memberCard(await inspect(project, image), image);
  assert.match(existing, /旧素材参数/); assert.match(existing, /已失效/); assert.match(existing, /解除旧素材关联/);
  assert.doesNotMatch(existing, /aria-label="图片来源"/); assert.deepEqual(project, previous);
});

test('identically named attachments are distinguishable in card headers and remove menus, including on locked objects', async () => {
  const { project, owner, title } = fixture();
  const repeated = addUiObjectComponent(project, 'ui:main', owner.id, 'text', { name: title.name, text: '退出游戏' });
  const otherKind = addUiObjectComponent(project, 'ui:main', owner.id, 'image', { name: title.name });
  const names = ['标题（文字） #1', '标题（文字） #2', '标题（图像）'];
  const before = structuredClone(project), editable = await inspect(project, owner);
  assert.deepEqual(project, before);
  owner.editor = { locked: true };
  const locked = structuredClone(project), readOnly = await inspect(project, repeated);
  assert.match(readOnly, /<fieldset[^>]*class="ui-inspector-fields"[^>]* disabled/);
  assert.ok(readOnly.includes(`data-ui-focused-member="${repeated.id}"`));
  for (const [index, member] of [title, repeated, otherKind].entries()) {
    const name = names[index];
    const editableCard = memberCard(editable, member), lockedCard = memberCard(readOnly, member);
    for (const card of [editableCard, lockedCard]) {
      assert.ok(card.includes(`<span class="ui-group-title">${name}</span>`));
      assert.match(buttonTag(card, `移除${name}组件`), /role="menuitem"/);
    }
    assert.doesNotMatch(buttonTag(editableCard, `移除${name}组件`), /\sdisabled(?:=|\s|>)/);
    assert.match(buttonTag(lockedCard, `移除${name}组件`), /\sdisabled(?:=|\s|>)/);
  }
  assert.deepEqual(project, locked);
});

test('legacy flat objects and protected templates are explicitly identified and rendered without conversion', async () => {
  const project = createProject();
  const flat: UiComponent = { id: 'legacy_menu', page: 'main', kind: 'button', name: '旧入口', x: .1, y: .2, width: .3, height: .1, text: '返回' };
  project.ui.components.push(flat);
  const before = structuredClone(project), plain = await inspect(project, flat);
  const { UiObjectConversion } = await loadInspector();
  const conversions = () => renderToStaticMarkup(createElement(UiObjectConversion, { project, component: flat, pageId: 'ui:main', commit: refuseEdits, disabled: false }));
  assert.match(plain, /旧版控件：布局与功能/); assert.match(plain, /查看转换方式/); assert.match(plain, /data-ui-inspector-group="content"/);
  assert.match(plain, /<input[^>]*aria-label="文字"[^>]*value="返回"/);
  assert.doesNotMatch(plain, /data-ui-object-root=|data-ui-object-components=|<fieldset[^>]*class="ui-inspector-fields"[^>]* disabled/);
  assert.match(conversions(), /仅包装为对象（保留原控件）/); assert.match(conversions(), />拆分为独立组件<\/button>/); assert.deepEqual(project, before);
  flat.template = { kind: 'imageButton' };
  const withTemplate = structuredClone(project), legacy = await inspect(project, flat);
  assert.match(legacy, /旧版组合结构/); assert.match(legacy, /保持原模板/);
  assert.match(legacy, /data-ui-inspector-group="template-instance"/);
  assert.match(legacy, /<input[^>]*aria-label="按钮文字"[^>]*value="返回"/);
  assert.doesNotMatch(legacy, /data-ui-object-root=|data-ui-object-components=|<fieldset[^>]*class="ui-inspector-fields"[^>]* disabled/);
  assert.doesNotMatch(conversions(), /<button/); assert.deepEqual(project, withTemplate);
});
