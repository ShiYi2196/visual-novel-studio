import assert from 'node:assert/strict';
import { expect, type Locator } from '@playwright/test';
import { createProject, uiPageInterfaceVersion, type Project, type UiComponent } from '../../src/core/model';
import { creatorWorkflowProjectFormat, requireProjectFormat, uiConfirmationProjectFormat } from '../../src/core/project-format';
import { workbenchSaveState } from './ui-design-controls';
import type { Ux26DesktopModule } from './ux26-desktop-context';

const ids = { page: 'qa_ux26_transform', design: 'qa_ux26_design', window: 'qa_ux26_window', text: 'qa_ux26_window_text', locked: 'qa_ux26_locked', horizontal: 'qa_ux26_horizontal' };
const command = '设置属性来源与叠加…';
const legacy = { pageId: ids.page, parameterId: 'position' };
const alternate = { pageId: ids.page, parameterId: 'position_alt' };
const scalar = { mode: 'follow', parameterId: ids.horizontal } as const;

function object(project: Project, id = ids.window) {
  const component = project.ui.customPages.find(page => page.id === ids.page)?.components.find(component => component.id === id);
  assert.ok(component, `找不到验收对象 ${id}`);
  return component;
}

function root(id: string, name: string, overrides?: Partial<UiComponent>): UiComponent {
  return { id, name, page: 'custom', kind: 'panel', objectRoot: true, text: '', x: .1, y: .18, width: .28, height: .22, ...overrides };
}

export const ux26TransformAcceptance = {
  fixture({ name }) {
    const project = createProject(name);
    project.id = 'qa_ux26_transform_project';
    project.width = 1600;
    project.height = 900;
    project.variables.push({ id: ids.horizontal, name: '独立横向位置', type: 'number', persistent: false, initial: .42 });
    project.ui.customPages.push({ id: ids.page, name: '对象整卡变换验收', modal: false, components: [
      root(ids.design, '无关联的对象'),
      root(ids.window, '灯塔窗口', { transformInput: legacy, propertyControls: { x: scalar } }),
      { id: ids.text, objectId: ids.window, page: 'custom', kind: 'text', name: '窗口文字', text: '灯塔窗口', x: 0, y: 0, width: 1, height: 1, style: { fontSize: 28 } },
      root(ids.locked, '锁定的对象', { editor: { locked: true }, x: .65 }),
    ] });
    project.ui.pageInterfaces = { [ids.page]: { version: uiPageInterfaceVersion, inputs: [
      { id: legacy.parameterId, name: '入口变换', direction: 'input', dataType: 'uiTransform', required: false, defaultValue: { x: .27, y: .33, scaleX: 1.2, rotation: 5 } },
      { id: alternate.parameterId, name: '备用变换', direction: 'input', dataType: 'uiTransform', required: false, defaultValue: { x: .12, y: .5 } },
    ], outputs: [] } };
    requireProjectFormat(project, uiConfirmationProjectFormat);
    return project;
  },
  async run(context) {
    const { check, capture, design, selectObject, setTheme, narrowTo199, restoreWidth, assertNoHorizontalOverflow, read, save, reopen, evidence } = context;
    const page = () => context.page;
    const inspector = () => page().locator('.ui-inspector:visible');
    const panel = () => page().locator('.ui-inspector-shell .inspector-scroll:visible');
    const link = () => inspector().locator('[data-ui-transform-link]:visible');
    const group = () => link().locator('[data-ui-inspector-group="layout"]');
    const heading = () => group().locator(':scope > summary');
    const badge = () => link().locator('[data-ui-transform-source-badge]');
    const stack = () => link().locator('[data-ui-transform-stack]');
    const base = (scope = stack()) => scope.getByLabel('基础来源', { exact: true });
    const preview = () => stack().locator('[data-ui-value-preview]');
    const rows = () => stack().locator('[data-ui-value-modifier="transform"]');
    const transformMenu = () => page().getByRole('menu', { name: '界面变换关联菜单', exact: true });
    const fieldMenu = () => page().getByRole('menu', { name: '属性控制菜单', exact: true });
    const objectMenu = () => inspector().getByRole('menu', { name: '更多设置', exact: true });
    const objectMenuTrigger = () => inspector().locator('summary[aria-label="更多设置"]');
    const undo = () => page().getByRole('button', { name: '撤销', exact: true });
    const show = async (id: string, expand = true) => {
      await selectObject(id);
      if (expand && await group().getAttribute('open') === null) await heading().click();
      if (expand) await expect(group()).toHaveJSProperty('open', true);
    };
    const open = async (origin = heading(), keyboard = false) => {
      if (keyboard) await origin.press('Shift+F10'); else await origin.click({ button: 'right' });
      await expect(transformMenu()).toBeVisible();
      await expect(fieldMenu()).toHaveCount(0);
      await transformMenu().getByRole('menuitem', { name: command, exact: true }).click();
      await expect(stack()).toBeVisible();
      await expect(base()).toBeFocused();
    };
    const result = async (...parts: string[]) => {
      for (const part of parts) await expect(preview().locator('strong')).toContainText(part);
    };
    const addTransform = async (operation: 'offset' | 'scale', fields: readonly (readonly [string, string])[]) => {
      await stack().getByLabel('添加修改器类型', { exact: true }).selectOption('transform');
      await stack().getByRole('button', { name: '添加修改器', exact: true }).click();
      const row = rows().last();
      await row.getByLabel('界面变换修改方式', { exact: true }).selectOption(operation);
      const disclosure = row.locator('details.ui-value-source-list');
      await disclosure.locator(':scope > summary').click();
      for (const [field, value] of fields) {
        await row.getByRole('checkbox', { name: `${operation === 'offset' ? '偏移' : '缩放'}${field}`, exact: true }).check();
        await row.getByRole('spinbutton', { name: field, exact: true }).fill(value);
      }
      await disclosure.locator(':scope > summary').click();
    };
    const canvasTransform = (id = ids.window) => page().locator(`.ui-canvas [data-component-id="${id}"]`).evaluate(element => {
      const matrix = new DOMMatrixReadOnly((element as HTMLElement).style.transform);
      const canvas = element.closest<HTMLElement>('.ui-canvas');
      if (!canvas?.style.width || !canvas.style.height) throw new Error('未找到实际设计画布尺寸。');
      return { x: matrix.e / parseFloat(canvas.style.width), y: matrix.f / parseFloat(canvas.style.height), scaleX: Math.hypot(matrix.a, matrix.b), rotation: Math.atan2(matrix.b, matrix.a) * 180 / Math.PI };
    });
    const canvasEquals = async (expected: Awaited<ReturnType<typeof canvasTransform>>) => {
      for (const id of [ids.window, ids.text]) {
        await expect.poll(async () => {
          const actual = await canvasTransform(id);
          return Math.max(Math.abs(actual.x - expected.x), Math.abs(actual.y - expected.y), Math.abs(actual.scaleX - expected.scaleX));
        }, { message: `${id} 画布位置和缩放` }).toBeLessThan(.00003);
        await expect.poll(async () => Math.abs((await canvasTransform(id)).rotation - expected.rotation), { message: `${id} 画布角度` }).toBeLessThan(.0002);
      }
    };

    await design(ids.page);
    await check('无关联不显示徽标；折叠的整卡右键及对象 ⋯ 均进入同一编辑器，不写入工程', async () => {
      const baseline = await read();
      await show(ids.design, false);
      await expect(badge()).toHaveCount(0);
      if (await group().getAttribute('open') !== null) await heading().click();
      await expect(group()).toHaveJSProperty('open', false);
      await open();
      await expect(base()).toHaveValue('design');
      await result('横向位置 0.1 ·', '纵向位置 0.18 ·');
      await heading().click();
      await expect(stack()).toBeHidden();
      await open(heading(), true);
      await base().press('Escape');
      await expect(stack()).toHaveCount(0);
      await expect(heading()).toBeFocused();
      await expect(badge()).toHaveCount(0);
      await objectMenuTrigger().click();
      await objectMenu().getByRole('menuitem', { name: command, exact: true }).click();
      const dialog = page().getByRole('dialog', { name: '设置属性来源与叠加', exact: true });
      const property = dialog.getByLabel('选择来源属性', { exact: true });
      await expect(property.locator('option').first()).not.toHaveAttribute('value', 'transformInput');
      await property.selectOption('transformInput');
      await expect(base(dialog)).toHaveValue('design');
      await expect(dialog.locator('[data-ui-value-preview] strong')).toContainText('纵向位置 0.18 ·');
      await dialog.getByRole('button', { name: '完成', exact: true }).click();
      await expect(objectMenuTrigger()).toBeFocused();
      await expect(workbenchSaveState(page())).toHaveAttribute('data-unsaved', 'false');
      assert.deepEqual(await read(), baseline);
    });

    await check('旧版整卡绑定原样预览；仅切换页输入仍保持格式 22，单字段独立', async () => {
      await show(ids.window);
      await expect(badge()).toHaveText('页面输入：入口变换');
      await badge().click();
      await expect(base()).toBeFocused();
      await expect(base()).toHaveValue(JSON.stringify(['pageInput', ids.page, legacy.parameterId]));
      await result('横向位置 0.42 ·', '纵向位置 0.33 ·', '旋转角度 5 ·');
      await canvasEquals({ x: .42, y: .33, scaleX: 1.2, rotation: 5 });
      await expect(workbenchSaveState(page())).toHaveAttribute('data-unsaved', 'false');
      assert.deepEqual(object(await read()).transformInput, legacy);
      await base().selectOption({ label: '备用变换' });
      await result('横向位置 0.42 ·', '纵向位置 0.5 ·');
      const simple = await save();
      assert.equal(simple.schemaVersion, uiConfirmationProjectFormat);
      assert.deepEqual(object(simple).transformInput, alternate);
      assert.deepEqual(object(simple).propertyControls?.x, scalar);
      const horizontal = group().locator('.field[data-ui-property="x"] .field-label');
      await horizontal.press('Shift+F10');
      await expect(fieldMenu()).toBeVisible();
      await expect(transformMenu()).toHaveCount(0);
      await page().keyboard.press('Escape');
      await open(heading(), true);
      await stack().getByRole('button', { name: '恢复设计值', exact: true }).click();
      await expect(badge()).toHaveCount(0);
      await canvasEquals({ x: .42, y: .18, scaleX: 1, rotation: 0 });
    });

    await check('设计值与传入变换均可叠加偏移、缩放和旋转；真实画布与子对象同步，单字段优先', async () => {
      if (!await stack().isVisible()) await open();
      await expect(base()).toHaveValue('design');
      await addTransform('offset', [['横向位置', '.06'], ['纵向位置', '.08'], ['旋转角度', '15']]);
      await addTransform('scale', [['纵向位置', '1.5'], ['横向缩放', '1.25']]);
      await expect(rows()).toHaveCount(2);
      await result('横向位置 0.42 ·', '纵向位置 0.39 ·', '横向缩放 1.25 ·', '旋转角度 15 ·');
      await canvasEquals({ x: .42, y: .39, scaleX: 1.25, rotation: 15 });
      await base().selectOption({ label: '入口变换' });
      await result('横向位置 0.42 ·', '纵向位置 0.615 ·', '横向缩放 1.5 ·', '旋转角度 20 ·');
      await canvasEquals({ x: .42, y: .615, scaleX: 1.5, rotation: 20 });
      const offset = await rows().first().getAttribute('data-ui-value-modifier-id');
      const scale = await rows().last().getAttribute('data-ui-value-modifier-id');
      assert.ok(offset && scale && offset !== scale);
      await rows().last().getByRole('button', { name: '排序第 2 项', exact: true }).dragTo(rows().first(), { targetPosition: { x: 16, y: 3 } });
      await expect(rows().first()).toHaveAttribute('data-ui-value-modifier-id', scale);
      await result('纵向位置 0.575 ·');
      await canvasEquals({ x: .42, y: .575, scaleX: 1.5, rotation: 20 });
      await rows().last().getByRole('checkbox', { name: '启用第 2 项 界面变换', exact: true }).uncheck();
      await result('纵向位置 0.495 ·', '旋转角度 5 ·');
      await rows().last().getByRole('button', { name: '删除第 2 项 界面变换', exact: true }).click();
      await expect(rows()).toHaveCount(1);
      await undo().click();
      await expect(rows()).toHaveCount(2);
      await expect(rows().last().getByRole('checkbox', { name: '启用第 2 项 界面变换', exact: true })).not.toBeChecked();
      await rows().last().getByRole('checkbox', { name: '启用第 2 项 界面变换', exact: true }).check();
      await result('纵向位置 0.575 ·', '旋转角度 20 ·');
    });

    await check('深浅主题 199px 检查真实展开态及视口截图；保存并重开后还原完整堆栈', async () => {
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await setTheme(theme);
        if (!await stack().isVisible()) await badge().click();
        const viewport = panel();
        await narrowTo199(viewport);
        const modifierFields = rows().last().locator('details.ui-value-source-list');
        if (await modifierFields.getAttribute('open') === null) await modifierFields.locator(':scope > summary').click();
        await expect(modifierFields.getByRole('spinbutton', { name: '旋转角度', exact: true })).toBeVisible();
        await result('横向位置 0.42 ·', '纵向位置 0.575 ·', '旋转角度 20 ·');
        await preview().evaluate(element => element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }));
        await expect(preview()).toBeInViewport({ ratio: 1 });
        await assertNoHorizontalOverflow(`${theme} 界面变换整卡`, viewport, 199);
        await capture(`transform-${theme}-199`, viewport);
        await restoreWidth();
      }
      const saved = await save(), authored = object(saved), before = object(await read());
      const binding = authored.transformInput;
      assert.equal(saved.schemaVersion, creatorWorkflowProjectFormat);
      assert.deepEqual(authored, before);
      assert.deepEqual([authored.x, authored.y, authored.width, authored.height, authored.layout], [.1, .18, .28, .22, undefined]);
      assert.deepEqual(authored.propertyControls?.x, scalar);
      assert.deepEqual(binding?.stack?.base, { kind: 'pageInput', ...legacy });
      assert.deepEqual(binding?.stack?.modifiers?.map(row => row.kind === 'transform' ? [row.operation, row.value, row.enabled !== false] : [row.kind]), [
        ['scale', { y: 1.5, scaleX: 1.25 }, true], ['offset', { x: .06, y: .08, rotation: 15 }, true],
      ]);
      const previousWindow = page();
      await reopen();
      assert.ok(previousWindow.isClosed());
      assert.notEqual(page(), previousWindow);
      await design(ids.page);
      await show(ids.window);
      await expect(badge()).toContainText('入口变换');
      await badge().click();
      await result('横向位置 0.42 ·', '纵向位置 0.575 ·', '旋转角度 20 ·');
      await canvasEquals({ x: .42, y: .575, scaleX: 1.5, rotation: 20 });
      assert.deepEqual(object(await read()).transformInput, binding);
      evidence.structuredTransform = binding;
    });

    await check('解除可撤销；锁定对象不显示整卡快捷入口，也不能从 ⋯ 写入', async () => {
      const saved = await read();
      await heading().click({ button: 'right' });
      await transformMenu().getByRole('menuitem', { name: '解除界面变换关联', exact: true }).click();
      await expect(badge()).toHaveCount(0);
      await canvasEquals({ x: .42, y: .18, scaleX: 1, rotation: 0 });
      await undo().click();
      await expect(badge()).toContainText('入口变换');
      await canvasEquals({ x: .42, y: .575, scaleX: 1.5, rotation: 20 });
      await show(ids.locked);
      await expect(stack()).toHaveCount(0);
      await expect(badge()).toHaveCount(0);
      await objectMenuTrigger().click();
      await expect(objectMenu().getByRole('menuitem', { name: command, exact: true })).toBeDisabled();
      await page().keyboard.press('Escape');
      const restored = await save();
      assert.deepEqual(object(restored), object(saved));
      assert.deepEqual(object(restored, ids.locked), object(saved, ids.locked));
      evidence.undoAndLock = true;
    });
  },
} satisfies Ux26DesktopModule;
