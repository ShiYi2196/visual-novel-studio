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

type Inspector = typeof import('../src/renderer/UiInspector');
let renderer: Promise<Inspector> | undefined;
function loadInspector() {
  return renderer ??= build({
    stdin: { contents: "export { ThemeInspector } from './UiInspector';", resolveDir: fileURLToPath(new URL('../src/renderer/', import.meta.url)) },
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

test('current click receivers with an explicitly disabled border show no composite appearance controls', async () => {
  const { project, click } = fixture();
  click.action = 'start';
  click.style = { ...click.style, borderWidth: 0 };
  assert.equal(click.style?.borderWidth, 0);
  assert.equal(uiClickComponentHasOwnAppearance(click), false);
  assert.deepEqual(uiInspectorSearchLabels(project, click, 'appearance'), []);
  const card = memberCard(await inspect(project, click), click);
  assert.doesNotMatch(card, /旧式按钮的内置外观|按钮底图与边框/);
  assert.doesNotMatch(card, /由标题控制器驱动/);
  assert.match(card, /开始新游戏/);
  assert.doesNotMatch(card, /aria-label="查看开始新游戏的来源"/);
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
  const action = buttonTag(input, '选择点击时动作');
  assert.match(input, /data-action-kind="noop"/);
  assert.doesNotMatch(input, /<select[^>]*aria-label="点击动作"/);
  assert.doesNotMatch(action, /\sdisabled(?:=|\s|>)/);
  assert.doesNotMatch(input, /data-ui-inspector-group="(?:content|appearance|member-[^"]*-legacy-appearance)"|aria-label="(?:文字|图片(?:素材|来源))"|按钮底图与边框/);
  assert.deepEqual(project, before);
});

test('object images default to picture mode with an empty asset and retain the old asset parameter entry', async () => {
  const { project, image } = fixture();
  const original = structuredClone(project), receiver = memberCard(await inspect(project, image), image);
  assert.match(receiver, /无默认图片/);
  assert.match(receiver, /role="group" aria-label="图像类型"/);
  assert.match(receiver, /<button[^>]*aria-pressed="true"[^>]*>图片<\/button>/);
  assert.match(receiver, /<button[^>]*aria-pressed="false"[^>]*>自定义色块<\/button>/);
  assert.doesNotMatch(receiver, /data-ui-design-field="background"|data-ui-inspector-group="legacy-image-fill"/);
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

test('color mode exposes only the fill inputs and a legacy combined image retains its compatibility entry', async () => {
  const { project, image } = fixture();
  project.assets.push({ id: 'legacy_picture', name: '旧图片', kind: 'image', path: 'assets/legacy-picture.png' });
  image.assetId = 'legacy_picture';
  image.style = { background: '#356976' };
  image.imageMode = 'color';
  const color = memberCard(await inspect(project, image), image);
  assert.match(color, /<button[^>]*aria-pressed="true"[^>]*>自定义色块<\/button>/);
  assert.match(color, /data-ui-design-field="background"/);
  assert.match(color, /<input[^>]*aria-label="色块颜色颜色值"[^>]*value="#356976"/);
  assert.doesNotMatch(color, /aria-label="图片素材"|data-ui-inspector-group="image-interaction-icons"/);
  delete image.imageMode;
  const original = structuredClone(project), legacy = memberCard(await inspect(project, image), image);
  assert.match(legacy, /<button[^>]*aria-pressed="true"[^>]*>图片<\/button>/);
  assert.match(legacy, /data-ui-inspector-group="legacy-image-fill"/);
  assert.match(legacy, /旧版图片底色/);
  assert.doesNotMatch(legacy, /data-ui-design-field="background"/);
  assert.deepEqual(project, original);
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
