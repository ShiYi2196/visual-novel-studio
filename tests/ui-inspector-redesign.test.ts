import { localChromiumOptions } from './helpers/local-chromium';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, expect, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { createBlueprintGraph } from '../src/core/blueprint';
import { createProject, type Project, type UiComponent } from '../src/core/model';
import { applyUiAnchorPreset, uiAnchorPresets } from '../src/core/ui-inspector-layout';
import { uiInspectorSearchLabels, uiObjectMemberSearchLabels } from '../src/core/ui-inspector-search';
import { resolveUiLayout, uiLayoutValues } from '../src/core/ui-layout';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';

const viewport = { width: 1024, height: 512 };
const coordinates = [0, .5, 1];
const axisParameter = { id: 'offset', name: '位置参数', type: 'number', initial: .125, persistent: false } as const;
const follow = (parameterId: string) => ({ mode: 'follow' as const, parameterId });

function positions(project: Project) {
  return [...resolveUiLayout(project.ui.components, viewport)].map(([id, geometry]) => ({
    id, matrix: geometry.matrix, renderMatrix: geometry.renderMatrix, bounds: geometry.bounds, corners: geometry.visiblePolygon,
  }));
}

test('all nine anchor presets preserve exact world and rendered positions, even in transformed object trees', () => {
  assert.deepEqual(uiAnchorPresets.map(preset => [preset.x, preset.y]), coordinates.flatMap(anchorY => coordinates.map(anchorX => [anchorX, anchorY])));
  for (const preset of uiAnchorPresets) {
    const project = createProject();
    const plain = insertUiObject(project, 'ui:main', undefined, { x: .375, y: .25, width: .25, height: .125 });
    const root = insertUiObject(project, 'ui:main', undefined, {
      x: .125, y: .25, width: .5, height: .5,
      layout: { version: 1, anchorX: .125, anchorY: .375, rotation: 33, scaleX: 1.25, scaleY: .75, pivotX: .5, pivotY: .25, paddingLeft: 16, paddingTop: 8 },
    });
    const child = insertUiObject(project, 'ui:main', undefined, {
      parentId: root.id, x: .25, y: .125, width: .5, height: .25,
      layout: { version: 1, anchorX: .125, anchorY: .375, rotation: -17, scaleX: .75, scaleY: 1.5, pivotX: .25, pivotY: .5 },
    });
    insertUiObject(project, 'ui:main', undefined, { parentId: child.id, x: .125, y: .25, width: .25, height: .5 });
    addUiObjectComponent(project, 'ui:main', child.id, 'text', { text: '嵌套文字' });
    const before = positions(project);
    for (const [name, target] of [['plain root', plain], ['transformed root', root], ['transformed child', child]] as const) {
      const label = `${preset.label}: ${name}`;
      const noop = target === plain && preset.x === 0 && preset.y === 0;
      assert.deepEqual(applyUiAnchorPreset(project, target, preset.x, preset.y), { applied: !noop, skippedAxes: [] }, label);
      const layout = uiLayoutValues(target);
      assert.deepEqual([layout.anchorX, layout.anchorY], [preset.x, preset.y], label);
      assert.deepEqual(positions(project), before, label);
      const after = structuredClone(project);
      assert.deepEqual(applyUiAnchorPreset(project, target, preset.x, preset.y), { applied: false, skippedAxes: [] }, label);
      assert.deepEqual(project, after, label);
    }
  }
});

test('an association on either anchor axis blocks the entire preset without changing the project', () => {
  for (const property of ['anchorX', 'anchorY'] as const) {
    const project = createProject();
    project.variables.push(axisParameter);
    const target = insertUiObject(project, 'ui:main', undefined, { x: .25, y: .125, propertyControls: { [property]: follow(axisParameter.id) } });
    const before = structuredClone(project);
    const result = applyUiAnchorPreset(project, target, .5, 1);
    assert.equal(result.applied, false, property);
    assert.deepEqual(result.skippedAxes, [], property);
    assert.match(result.reason ?? '', /位置参照点已关联参数/, property);
    assert.deepEqual(project, before, property);
  }
});

test('anchor presets compensate only changed unbound offset axes and preserve the original bindings', () => {
  for (const [bound, anchorX, anchorY, skippedAxes] of [
    [['x'], .5, 1, ['x']], [['y'], .5, 1, ['y']], [['x', 'y'], .5, 1, ['x', 'y']], [['x'], 0, 1, []],
  ] as const) {
    const project = createProject();
    project.variables.push(axisParameter);
    const propertyControls = Object.fromEntries(bound.map(property => [property, follow(axisParameter.id)]));
    const target = insertUiObject(project, 'ui:main', undefined, { x: .25, y: .125, width: .25, height: .125, propertyControls });
    const before = structuredClone(target);
    const original = positions(project)[0].bounds;
    const label = `${bound.join(',')} at ${anchorX}, ${anchorY}`;
    assert.deepEqual(applyUiAnchorPreset(project, target, anchorX, anchorY), { applied: true, skippedAxes }, label);
    assert.deepEqual([uiLayoutValues(target).anchorX, uiLayoutValues(target).anchorY], [anchorX, anchorY], label);
    assert.deepEqual(target.propertyControls, before.propertyControls, label);
    assert.equal(target.x, bound.some(property => property === 'x') ? before.x : before.x - anchorX, label);
    assert.equal(target.y, bound.some(property => property === 'y') ? before.y : before.y - anchorY, label);
    assert.deepEqual(positions(project)[0].bounds, {
      ...original,
      x: original.x + (skippedAxes.some(property => property === 'x') ? anchorX * viewport.width : 0),
      y: original.y + (skippedAxes.some(property => property === 'y') ? anchorY * viewport.height : 0),
    }, label);
  }
});

function objectFixture() {
  const project = createProject('新版检查器');
  const root = insertUiObject(project, 'ui:main', undefined, { name: '菜单对象' });
  const title = addUiObjectComponent(project, 'ui:main', root.id, 'text', { name: '标题', text: '进入游戏' });
  const image = addUiObjectComponent(project, 'ui:main', root.id, 'image', { name: '插图' });
  const button = addUiObjectComponent(project, 'ui:main', root.id, 'button');
  const panel = addUiObjectComponent(project, 'ui:main', root.id, 'image', { name: '色块' });
  return { project, root, title, image, button, panel };
}

test('root and member search indexes keep plain Chinese labels and legacy aliases without editing data', () => {
  const { project, root, title, image, button, panel } = objectFixture();
  project.variables.push({ id: 'caption', name: '章节标题参数', type: 'string', initial: '序章', persistent: false });
  title.propertyControls = { text: follow('caption') };
  const before = structuredClone(project);
  const indexes: [readonly string[], readonly string[]][] = [
    [uiInspectorSearchLabels(project, root, 'layout'), ['位置参照', '定位基点', '队列位置', '锚点', '轴心', '排列顺序', '更多布局']],
    [uiInspectorSearchLabels(project, root, 'children'), ['排列子对象', '子对象布局', '容器布局', '裁剪与滚动']],
    [uiInspectorSearchLabels(project, root, 'bindings'), ['值的来源', '控制来源', '与参数互相更新', '与参数双向同步', '参数绑定']],
    [uiObjectMemberSearchLabels(project, title), ['标题', '文字内容', '值的来源', '控制来源', '章节标题参数']],
    [uiObjectMemberSearchLabels(project, image), ['插图', '默认图片', '按下图标']],
    [uiObjectMemberSearchLabels(project, button), ['点击交互', '点击动作', '点击行为']],
    [uiObjectMemberSearchLabels(project, panel), ['底板', '背景颜色', '边框', '圆角']],
  ];
  for (const [labels, aliases] of indexes) for (const alias of aliases) assert.ok(labels.includes(alias), alias);
  assert.ok(!uiObjectMemberSearchLabels(project, image).includes('章节标题参数'));
  assert.deepEqual(project, before);
});

declare global {
  interface Window {
    inspectorFixture: {
      render: (project: Project, id: string, pageId: string) => void;
      read: () => { project: Project; selectionCalls: number; commitCalls: number };
      openedGraphs: () => ['script' | 'event', string][];
    };
  }
}

async function inspectorBrowserBundle() {
  const result = await build({
    stdin: {
      contents: `
        import { createElement } from 'react';
        import { flushSync } from 'react-dom';
        import { createRoot } from 'react-dom/client';
        import { effectiveUiComponents } from '../core/model';
        import { resolveUiHierarchy } from '../core/ui-hierarchy';
        import { uiComponentPageId } from '../core/ui-page-settings';
        import { ThemeInspector } from './UiInspector';
        const root = createRoot(document.getElementById('fixture'));
        let project, commitCalls = 0, selectionCalls = 0, mount = 0, opened = [];
        window.inspectorFixture = {
          render(next, id, pageId) {
            project = next; commitCalls = selectionCalls = 0; opened = [];
            const components = effectiveUiComponents(project.ui).filter(component => uiComponentPageId(project, component) === pageId);
            const previewScene = {
              rows: resolveUiHierarchy(components, { viewport: { width: project.width, height: project.height }, design: true }),
              snapshots: new Map(), bindings: {},
            };
            flushSync(() => root.render(createElement(ThemeInspector, {
              key: ++mount, project, id, pageContext: { pageId, settings: null, previewScene,
                onOpenDefinition: graphId => opened.push(['script', graphId]), onOpenGraph: graphId => opened.push(['event', graphId]),
              }, assetUrl: () => undefined,
              commit: () => { commitCalls++; throw new Error('查看检查器不得修改工程'); },
              selectUi: () => { selectionCalls++; },
            })));
          },
          read: () => ({ project, commitCalls, selectionCalls }),
          openedGraphs: () => opened,
        };`,
      resolveDir: fileURLToPath(new URL('../src/renderer/', import.meta.url)),
    },
    bundle: true, write: false, platform: 'browser', format: 'iife', loader: { '.css': 'empty' }, logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  return result.outputFiles[0].text;
}

function renderInspector(page: Page, project: Project, target: UiComponent, pageId = 'ui:main') {
  return page.evaluate(({ project, id, pageId }) => window.inspectorFixture.render(project, id, pageId), { project, id: target.id, pageId });
}

async function assertReadOnly(page: Page, before: Project) {
  assert.deepEqual(await page.evaluate(() => window.inspectorFixture.read()), { project: before, commitCalls: 0, selectionCalls: 0 });
}

const group = (page: Page, id: string) => page.locator(`[data-ui-inspector-group="${id}"]`);
const card = (page: Page, member: UiComponent) => page.locator(`[data-ui-object-component="${member.id}"]`);

test('redesigned inspector browser regressions', async context => {
  const bundle = await inspectorBrowserBundle();
  const browser = await chromium.launch({ ...localChromiumOptions(chromium.executablePath()), headless: true });
  context.after(() => browser.close());
  async function withInspector(check: (page: Page) => Promise<void>) {
    const isolated = await browser.newContext({ offline: true });
    try {
      const page = await isolated.newPage();
      const errors: Error[] = [];
      page.on('pageerror', error => errors.push(error));
      await page.route('https://inspector.test/', route => route.fulfill({ contentType: 'text/html', body: '<div id="fixture"></div>' }));
      await page.goto('https://inspector.test/');
      await page.addStyleTag({ content: readFileSync(new URL('../src/renderer/ui-property-control.css', import.meta.url), 'utf8') });
      await page.addScriptTag({ content: bundle });
      assert.deepEqual(errors, []);
      await check(page);
      assert.deepEqual(errors, []);
    } finally {
      await isolated.close();
    }
  }

  await context.test('selecting any common attached kind preserves the root and all sibling cards, focusing only the selected card', () => withInspector(async page => {
    const { project, root, title, image, button, panel } = objectFixture();
    const before = structuredClone(project), members = [title, image, button, panel];
    for (const selected of members) {
      await renderInspector(page, project, selected);
      const inspector = page.locator('.ui-inspector');
      await expect(inspector).toHaveAttribute('data-ui-object-root', 'true');
      await expect(inspector).toHaveAttribute('data-ui-focused-member', selected.id);
      await expect(page.getByRole('textbox', { name: '控件显示名称' })).toHaveValue(root.name!);
      const stack = page.locator(`[data-ui-object-components="${root.id}"]`);
      await expect(stack.locator('[data-ui-object-component]')).toHaveCount(members.length);
      for (const member of members) await expect(stack.locator(`[data-ui-object-component="${member.id}"] > details > summary`)).toBeVisible();
      await expect(stack.locator('[data-ui-member-focused="true"]')).toHaveCount(1);
      await expect(card(page, selected)).toHaveAttribute('data-ui-member-focused', 'true');
      await expect(group(page, `member-${selected.id}`)).toHaveJSProperty('open', true);
      await expect(page.getByRole('button', { name: '返回所属对象' })).toHaveCount(0);
      await assertReadOnly(page, before);
    }
  }));

  await context.test('组件名与属性名组合搜索仅显示对应编辑区，清空后恢复折叠和原字段', () => withInspector(async page => {
    for (const style of ['ui-inspector-groups', 'ui-object-components']) {
      await page.addStyleTag({ content: readFileSync(new URL('../src/renderer/' + style + '.css', import.meta.url), 'utf8') });
    }
    const { project, root, title, image, button } = objectFixture();
    const before = structuredClone(project);
    await renderInspector(page, project, root);
    const search = page.getByRole('searchbox', { name: '搜索控件属性', exact: true });
    const titleCard = card(page, title);
    const text = titleCard.getByLabel('文字', { exact: true });
    await expect(text).toBeVisible();
    const original = await text.elementHandle();
    const effects = titleCard.locator('[data-ui-inspector-group="appearance-text-effects"]');
    const background = group(page, 'member-' + title.id + '-appearance');
    await background.locator(':scope > summary').click();
    await expect(background).toHaveJSProperty('open', true);
    await search.fill('标题 阴影柔化');
    await expect(effects).toBeVisible();
    await expect(effects).toHaveJSProperty('open', true);
    await expect(background).toBeHidden();
    await expect(card(page, image)).toBeHidden();
    await expect(card(page, button)).toBeHidden();
    await search.fill('插图 按下图标');
    await expect(titleCard).toBeHidden();
    await expect(card(page, image).locator('[data-ui-inspector-group="image-interaction-icons"]')).toHaveJSProperty('open', true);
    await search.fill('更多交互设置');
    await expect(group(page, 'interaction-more-' + button.id)).toHaveJSProperty('open', true);
    await expect(card(page, image)).toBeHidden();
    await search.fill('');
    await expect(effects).toHaveJSProperty('open', false);
    await expect(background).toBeVisible();
    await expect(background).toHaveJSProperty('open', true);
    await expect(text).toHaveValue(title.text);
    assert.equal(await original.evaluate(element => element.isConnected), true);
    await original.dispose();
    await assertReadOnly(page, before);
  }));

  await context.test('同一对象的两个文字组件独立保留文字效果的折叠状态', () => withInspector(async page => {
    const project = createProject();
    const root = insertUiObject(project, 'ui:main', undefined, { name: '双栏标题' });
    const first = addUiObjectComponent(project, 'ui:main', root.id, 'text', { name: '主标题' });
    const second = addUiObjectComponent(project, 'ui:main', root.id, 'text', { name: '副标题' });
    const before = structuredClone(project);
    await renderInspector(page, project, root);
    const effects = (member: UiComponent) => card(page, member).locator('[data-ui-inspector-group="appearance-text-effects"]');
    await effects(first).locator(':scope > summary').click();
    await expect(effects(first)).toHaveJSProperty('open', true);
    await expect(effects(second)).toHaveJSProperty('open', false);
    const search = page.getByRole('searchbox', { name: '搜索控件属性', exact: true });
    await search.fill('文字效果');
    await expect(effects(second)).toHaveJSProperty('open', true);
    await search.clear();
    await expect(effects(first)).toHaveJSProperty('open', true);
    await expect(effects(second)).toHaveJSProperty('open', false);
    await assertReadOnly(page, before);
  }));

  await context.test('对象和按钮组件菜单按显示、点击前和点击时事件打开原图，查看不创建兼容卡或修改工程', () => withInspector(async page => {
    const project = createProject('旧逻辑导航'), pageId = 'ui:main';
    const root = insertUiObject(project, pageId);
    const shown = createBlueprintGraph('ui', '显示回调'), clicked = createBlueprintGraph('ui', '点击回调');
    shown.uiPageId = clicked.uiPageId = pageId;
    const script = createBlueprintGraph('function', '原点击脚本');
    script.nodes = []; script.links = []; script.script = { version: 1, language: 'vns-ts', source: 'function oldClick(): void { return; }' };
    project.blueprints.push(shown, clicked, script);
    const objectMenu = page.locator('.ui-inspector-title-row .ui-card-menu');
    const oldCard = page.locator('details[data-ui-inspector-group^="legacy-component-"], .ui-legacy-component-card');
    const editableOldSelectors = page.locator('select[aria-label="显示事件蓝图"], select[aria-label="按钮页面接入入口"], select[aria-label="点击事件蓝图"], select[aria-label="原点击事件模式"]');
    await renderInspector(page, project, root);
    await expect(oldCard).toHaveCount(0);

    root.events = { onShow: shown.id };
    await renderInspector(page, project, root);
    await expect(page.locator('.ui-object-empty')).toHaveCount(0);
    await expect(editableOldSelectors).toHaveCount(0);
    await expect(oldCard).toHaveCount(0);
    await objectMenu.locator('summary').click();
    await objectMenu.getByRole('menuitem', { name: '打开显示时事件 · 显示回调', exact: true }).click();
    assert.deepEqual(await page.evaluate(() => window.inspectorFixture.openedGraphs()), [['event', shown.id]]);
    await assertReadOnly(page, project);

    const member = addUiObjectComponent(project, pageId, root.id, 'button');
    const other = insertUiObject(project, pageId, undefined, { name: '另一按钮', x: 0, y: 0, width: .3, height: .1 });
    const button = addUiObjectComponent(project, pageId, other.id, 'button', { text: '确认' });
    member.events = { beforeClick: clicked.id };
    button.events = { onClick: clicked.id };
    for (const selected of [root, member, other, button]) {
      await renderInspector(page, project, selected);
      const target = selected === root || selected === member ? member : button;
      const menu = card(page, target).locator('.ui-card-header-menu .ui-card-menu');
      await expect(oldCard).toHaveCount(0);
      await expect(editableOldSelectors).toHaveCount(0);
      await menu.locator('summary').click();
      await menu.getByRole('menuitem', { name: target === member ? '打开点击前事件 · 点击回调' : '打开点击时事件 · 点击回调', exact: true }).click();
      assert.deepEqual(await page.evaluate(() => window.inspectorFixture.openedGraphs()), [['event', clicked.id]]);
      await assertReadOnly(page, project);
    }
  }));

  await context.test('association sources stay isolated by card without hiding unbound sibling components', () => withInspector(async page => {
    const { project, root, title, image, button, panel } = objectFixture();
    await renderInspector(page, project, title);
    await expect(page.getByRole('button', { name: /^已关联 \(/ })).toHaveCount(0);
    await assertReadOnly(page, structuredClone(project));

    project.variables.push(
      { id: 'root_position', name: '对象位置参数', type: 'number', initial: .1, persistent: false },
      { id: 'title_alpha', name: '标题透明度参数', type: 'number', initial: .5, persistent: false },
      { id: 'caption', name: '动态标题参数', type: 'string', initial: '新标题', persistent: false },
    );
    root.propertyControls = { x: follow('root_position') };
    title.propertyControls = { opacity: follow('title_alpha'), text: follow('caption') };
    insertUiObject(project, 'ui:main', undefined, { propertyControls: { x: follow('root_position') } });
    const before = structuredClone(project);
    await renderInspector(page, project, image);
    await expect(page.getByRole('group', { name: '属性筛选', exact: true })).toHaveCount(0);
    await expect(page.locator('.ui-property-link-trigger')).toHaveCount(0);
    const [rootLayout, titleOpacity, imageOpacity] = ['layout', `member-${title.id}-visibility`, `member-${image.id}-visibility`].map(id => group(page, id));
    for (const section of [rootLayout, titleOpacity, imageOpacity]) if (await section.getAttribute('open') === null) await section.locator(':scope > summary').click();
    await expect(group(page, 'visibility')).toHaveCount(0);
    const opacityLink = '不透明度控制来源';
    await expect(rootLayout.getByText('跟随：对象位置参数', { exact: true })).toBeVisible();
    await expect(titleOpacity.getByLabel(opacityLink, { exact: true })).toHaveText('跟随：标题透明度参数');
    await expect(card(page, title).getByLabel('文字控制来源', { exact: true })).toHaveText('跟随：动态标题参数');
    await expect(imageOpacity.getByLabel(opacityLink, { exact: true })).toHaveCount(0);
    await expect(imageOpacity.getByLabel('控件不透明度 %', { exact: true })).toHaveValue('100');
    await expect(card(page, image)).not.toContainText(/对象位置参数|标题透明度参数|动态标题参数/);

    for (const unbound of [image, button, panel]) await expect(card(page, unbound)).toBeVisible();
    await assertReadOnly(page, before);
  }));

  await context.test('only broken associations offer contextual repair, isolated by owning root or member', () => withInspector(async page => {
    const { project, root, title, image } = objectFixture();
    project.variables.push({ id: 'alpha', name: '透明度参数', type: 'number', initial: .8, persistent: false });
    root.propertyControls = { opacity: follow('alpha') };
    await renderInspector(page, project, title);
    await expect(page.getByRole('group', { name: '待修复关联' })).toHaveCount(0);

    root.propertyControls.retiredOffset = follow('alpha');
    title.propertyControls = { text: follow('removed_caption') };
    const before = structuredClone(project);
    await renderInspector(page, project, title);
    const rootRepairs = page.locator(`[data-ui-property-repairs="${root.id}"]`), memberRepairs = card(page, title).getByRole('group', { name: '待修复关联' });
    await expect(rootRepairs.locator('[data-linked-property]')).toHaveCount(1);
    await expect(rootRepairs.locator('[data-linked-property="retiredOffset"]')).toContainText('透明度参数');
    await expect(memberRepairs.locator('[data-linked-property="text"]')).toContainText('参数已删除');
    await expect(card(page, image).getByRole('group', { name: '待修复关联' })).toHaveCount(0);
    const source = rootRepairs.getByRole('note');
    await source.click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await source.press('Shift+F10');
    const menu = page.getByRole('menu', { name: '属性控制菜单' });
    await expect(menu.getByRole('menuitem', { name: '默认设置' })).toBeEnabled();
    await expect(menu.getByRole('menuitem', { name: '关联参数…' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(source).toBeFocused();
    await memberRepairs.getByRole('note').click({ button: 'right' });
    await expect(menu.getByRole('menuitem', { name: '关联参数…' })).toBeEnabled();
    await menu.getByRole('menuitem', { name: '关联参数…' }).click();
    const dialog = page.getByRole('dialog', { name: '属性控制设置' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    await assertReadOnly(page, before);
  }));

  await context.test('object preview starts off and toggles without editing through the Object menu', () => withInspector(async page => {
    const { project, root } = objectFixture();
    const before = structuredClone(project);
    await renderInspector(page, project, root);
    const preview = page.locator('[aria-label="控件预览"]');
    const menuTrigger = page.locator('summary[aria-label="更多设置"]');
    const toggle = page.getByRole('menu', { name: '更多设置' }).getByRole('menuitem', { name: '单独预览对象' });
    await expect(preview).toHaveCount(0);
    await expect(toggle).toBeHidden();
    await menuTrigger.click();
    await toggle.click();
    await expect(preview).toBeVisible();
    await menuTrigger.click();
    await toggle.click();
    await expect(preview).toHaveCount(0);
    await assertReadOnly(page, before);
  }));

  await context.test('component switches are an opt-in editor preference and disabled state remains discoverable', () => withInspector(async page => {
    const { project, root, title } = objectFixture();
    title.active = false;
    const before = structuredClone(project);
    await renderInspector(page, project, root);
    const switches = page.locator('.ui-active-checkbox');
    const menu = page.getByRole('menu', { name: '更多设置', exact: true });
    const toggle = async (name: string) => {
      await page.locator('summary[aria-label="更多设置"]').click();
      await menu.getByRole('menuitem', { name, exact: true }).click();
    };
    await expect(switches).toHaveCount(0);
    await expect(page.getByRole('group', { name: '对象状态', exact: true })).toHaveCount(0);
    await expect(page.locator('.ui-meta-chip').filter({ hasText: /^界面对象$/ })).toHaveCount(0);
    await expect(card(page, title).locator('summary').first()).toContainText('已停用');
    await toggle('显示组件开关');
    await expect(switches).toHaveCount(4);
    await expect(card(page, title).getByRole('checkbox', { name: '启用标题组件', exact: true })).not.toBeChecked();
    assert.equal(await page.evaluate(() => localStorage.getItem('vns.ui-inspector.show-component-switches')), 'true');
    await renderInspector(page, project, title);
    await expect(switches).toHaveCount(4);
    await toggle('显示组件开关');
    await expect(switches).toHaveCount(0);
    await expect(card(page, title).locator('summary').first()).toContainText('已停用');
    await toggle('对象状态与关联');
    await expect(page.getByRole('group', { name: '对象状态', exact: true })).toBeVisible();
    await expect(page.getByLabel('启用对象', { exact: true })).toBeChecked();
    await toggle('对象状态与关联');
    await expect(page.getByRole('group', { name: '对象状态', exact: true })).toHaveCount(0);
    await assertReadOnly(page, before);
  }));

  await context.test('scheme badges, advanced sections and repeat search appear only in the relevant context', () => withInspector(async page => {
    const project = createProject();
    const container = insertUiObject(project, 'ui:say', undefined, { name: '列表容器' });
    const row = insertUiObject(project, 'ui:say', undefined, { name: '记录行', parentId: container.id });
    const badge = (label: string) => page.locator('.ui-meta-chip').and(page.getByText(label, { exact: true }));
    const render = async (target: UiComponent) => {
      const before = structuredClone(project);
      await renderInspector(page, project, target, 'ui:say');
      await assertReadOnly(page, before);
    };
    await render(container);
    await expect(page.getByText('基础界面', { exact: true })).toHaveCount(0);
    for (const id of ['capabilities', 'children', 'arrange', 'scroll', 'repeat']) await expect(group(page, id)).toHaveCount(0);
    await expect(page.locator('.ui-property-control-hint')).toHaveCount(0);
    await expect(group(page, 'layout')).toHaveJSProperty('open', true);
    const search = page.getByRole('searchbox', { name: '搜索控件属性' });
    for (const alias of ['每条记录显示一行', '按数据重复', '排列子对象']) {
      await search.fill(alias);
      const section = group(page, alias === '排列子对象' ? 'arrange' : 'repeat');
      await expect(section).toBeVisible();
      await expect(section).toHaveJSProperty('open', true);
    }
    await search.fill('');
    await expect(group(page, 'repeat')).toHaveCount(0);
    await expect(group(page, 'arrange')).toHaveCount(0);
    await assertReadOnly(page, structuredClone(project));

    project.ui.instances = [{ id: 'derived', name: '派生方案', components: [] }];
    await render(container);
    await expect(badge('基础界面')).toBeVisible();
    project.ui.activeInstanceId = 'derived';
    await render(container);
    await expect(badge('沿用基础界面')).toBeVisible();
    await expect(badge('基础界面')).toHaveCount(0);
    const override: UiComponent = { ...container, layout: { version: 1, flow: 'vertical' } };
    project.ui.instances[0].components.push(override);
    await render(container);
    await expect(badge('本方案已单独修改')).toBeVisible();
    await expect(badge('沿用基础界面')).toHaveCount(0);
    await expect(group(page, 'arrange')).toBeVisible();
    await expect(group(page, 'arrange').locator(':scope > summary')).toContainText('纵向排列');
    await expect(group(page, 'repeat')).toHaveCount(0);

    row.repeat = { source: 'history', gap: 8 };
    await render(row);
    const repeat = group(page, 'repeat');
    await expect(repeat.locator(':scope > summary')).toContainText('每条记录显示一行');
    await expect(repeat).toHaveJSProperty('open', true);
    await expect(repeat.getByLabel('按数据重复的数据来源')).toHaveValue('history');
  }));
});
