import assert from 'node:assert/strict';
import { expect, type Locator } from '@playwright/test';
import { createProject, uiPageInterfaceVersion, type Project, type UiComponent } from '../../src/core/model';
import { requireProjectFormat, uiConfirmationProjectFormat, uiInteractionProjectFormat } from '../../src/core/project-format';
import type { PagePresetsDesktopModule } from './page-presets-desktop-context';
import { expectWorkbenchSaved } from './ui-design-controls';

const ids = { page: 'qa_value_sources', root: 'qa_value_root', text: 'qa_value_text', sync: 'qa_value_sync', locked: 'qa_value_locked', position: 'qa_value_position', message: 'qa_value_message' };
const sourceCommand = '设置属性来源与叠加…';

function authored(project: Project, id: string): UiComponent {
  const member = project.ui.customPages.find(page => page.id === ids.page)?.components.find(component => component.id === id);
  assert.ok(member, '来源验收组件不存在：' + id);
  return member;
}

async function open(group: Locator) {
  if (await group.getAttribute('open') === null) await group.locator(':scope > summary').click();
  await expect(group).toHaveJSProperty('open', true);
}

export const uiValueSourcesAcceptance = {
  fixture({ name }) {
    const project = createProject(name);
    project.id = 'qa_ui_value_source_project';
    project.variables.push(
      { id: ids.position, name: '验收横向位置', type: 'number', persistent: false, initial: .18 },
      { id: ids.message, name: '同步文字', type: 'string', persistent: false, initial: '原同步标题' },
    );
    const root = { id: ids.root, name: '灯塔标牌', kind: 'panel', page: 'custom', objectRoot: true, text: '', x: .1, y: .15, width: .65, height: .31 } as const;
    const text = { id: ids.text, name: '标题文字', kind: 'text', page: 'custom', objectId: ids.root, text: '原设计标题', x: 0, y: 0, width: 1, height: 1 } as const;
    project.ui.customPages.push({ id: ids.page, name: '来源堆栈验收页', modal: false, components: [root, text,
      { ...text, id: ids.sync, name: '同步标签', propertyControls: { text: { mode: 'sync', parameterId: ids.message } } },
      { ...text, id: ids.locked, name: '锁定标签', editor: { locked: true } },
    ] });
    project.ui.pageInterfaces = { [ids.page]: { version: uiPageInterfaceVersion, inputs: [{ id: 'heading', name: '传入标题', direction: 'input', dataType: 'string', required: false, defaultValue: '海港' }], outputs: [] } };
    requireProjectFormat(project, uiConfirmationProjectFormat);
    return project;
  },
  async run(context) {
    const { check, capture, design, selectObject, narrowTo199, restoreWidth, setTheme, assertNoHorizontalOverflow, save, reopen, evidence } = context;
    const page = () => context.page;
    const inspector = () => page().locator('.ui-inspector:visible');
    const panel = () => page().locator('.ui-inspector-shell .inspector-scroll:visible');
    const view = () => inspector().locator('.ui-inspector-view:not([hidden])');
    const group = (id: string) => view().locator(`[data-ui-inspector-group="${id}"]`);
    const card = (id: string) => view().locator(`[data-ui-object-component="${id}"]`);
    const positionField = () => group('layout').locator('.field[data-ui-property="x"]');
    const showRoot = async () => {
      await design(ids.page);
      await selectObject(ids.root);
      await expect(inspector().getByRole('tab', { name: '对象设置', exact: true })).toHaveAttribute('aria-selected', 'true');
      await open(group('layout'));
    };
    const stack = (field: Locator) => field.locator('[data-ui-property-stack]');
    const result = (editor: Locator, value: string) => expect(editor.locator('[data-ui-value-preview] strong')).toHaveText(value);
    const captureResult = async (name: string, editor: Locator, scrollPanel = panel()) => {
      const preview = editor.locator('[data-ui-value-preview]');
      await preview.evaluate(element => element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }));
      await expect(preview).toBeInViewport({ ratio: 1 });
      await capture(name, scrollPanel);
    };
    const command = (editor: Locator, name: string) => editor.getByRole('button', { name, exact: true });
    const add = async (editor: Locator, type: string) => {
      await editor.getByLabel('添加修改器类型', { exact: true }).selectOption(type);
      await command(editor, '添加修改器').click();
    };
    const begin = async (field: Locator, keyboard = false) => {
      const label = field.locator('.field-label');
      if (keyboard) await label.press('Shift+F10'); else await label.click({ button: 'right' });
      const propertyMenu = page().getByRole('menu', { name: '属性控制菜单', exact: true });
      await expect(propertyMenu).toBeVisible();
      await propertyMenu.getByRole('menuitem', { name: sourceCommand, exact: true }).click();
      await expect(stack(field)).toBeVisible();
      return stack(field);
    };
    await showRoot();
    await check('未绑定属性无常驻入口；Shift+F10 打开原地编辑，Esc 返回原属性', async () => {
      const position = positionField();
      await expect(position.locator('[data-ui-property-source-badge]')).toHaveCount(0);
      await expect(position.locator('button')).toHaveCount(0);
      const editor = await begin(position, true);
      await result(editor, '0.1'); await expect(editor.getByLabel('基础来源', { exact: true })).toBeFocused();
      await page().keyboard.press('Escape'); await expect(editor).toHaveCount(0);
      await expect(position.locator('.field-label')).toBeFocused();
      await expectWorkbenchSaved(page());
      evidence.cleanField = true;
    });
    await check('保存结构化数值来源；拖排、键盘排序、禁用、删除和撤销产生可比较结果', async () => {
      const position = positionField(), editor = await begin(position);
      await editor.getByLabel('基础来源', { exact: true }).selectOption({ label: '验收横向位置' });
      await add(editor, 'number');
      await editor.getByRole('spinbutton', { name: '运算数值', exact: true }).fill('0.04');
      await add(editor, 'number');
      const modifiers = editor.locator('[data-ui-value-modifier]');
      const firstId = await modifiers.first().getAttribute('data-ui-value-modifier-id');
      const secondId = await modifiers.last().getAttribute('data-ui-value-modifier-id');
      assert.ok(firstId && secondId && firstId !== secondId);
      await modifiers.last().getByLabel('数值运算方式', { exact: true }).selectOption('multiply');
      await modifiers.last().getByRole('spinbutton', { name: '运算数值', exact: true }).fill('2');
      await result(editor, '0.44');
      await modifiers.last().getByRole('button', { name: '排序第 2 项', exact: true }).dragTo(modifiers.first(), { targetPosition: { x: 12, y: 3 } });
      await expect(modifiers.first()).toHaveAttribute('data-ui-value-modifier-id', secondId);
      await result(editor, '0.4');
      await modifiers.first().getByRole('button', { name: '排序第 1 项', exact: true }).press('ArrowDown');
      await result(editor, '0.44');
      await modifiers.first().getByRole('button', { name: '排序第 1 项', exact: true }).press('ArrowDown');
      await result(editor, '0.4');
      await modifiers.last().getByRole('checkbox').uncheck(); await result(editor, '0.36');
      await modifiers.last().getByRole('button', { name: '删除第 2 项 数值运算', exact: true }).click(); await expect(modifiers).toHaveCount(1);
      await page().getByRole('button', { name: '撤销', exact: true }).click();
      await expect(modifiers).toHaveCount(2); await expect(modifiers.last().getByRole('checkbox')).not.toBeChecked();
      await result(editor, '0.36');
      await command(editor, '收起').click(); await expect(stack(position)).toHaveCount(0);
      const badge = position.locator('[data-ui-property-source-badge]');
      await expect(badge).toContainText('验收横向位置'); await badge.click(); await result(stack(position), '0.36');
      evidence.ordering = [firstId, secondId];
    });
    await check('深浅主题 199px 展开态不溢出；保存与重开不改原设计值', async () => {
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await setTheme(theme);
        const position = positionField(), scrollPanel = panel();
        if (!await stack(position).isVisible()) await position.locator('[data-ui-property-source-badge]').click();
        await narrowTo199(scrollPanel);
        await result(stack(position), '0.36');
        await assertNoHorizontalOverflow(`${theme} 来源堆栈`, scrollPanel, 199);
        await captureResult(`value-sources-${theme}-199`, stack(position), scrollPanel);
        await restoreWidth();
      }
      const saved = await save(), root = authored(saved, ids.root), savedStack = root.propertyControls?.x?.stack;
      assert.equal(saved.schemaVersion, uiInteractionProjectFormat); assert.equal(root.x, .1);
      assert.deepEqual(savedStack?.base, { kind: 'variable', variableId: ids.position });
      assert.deepEqual(savedStack?.modifiers?.map(row => [row.kind, row.kind === 'number' ? row.operation : null, row.enabled !== false]), [['number', 'multiply', true], ['number', 'add', false]]);
      const previousPage = page();
      await reopen();
      assert.ok(previousPage.isClosed(), '重开必须关闭原来的隔离窗口。');
      assert.notEqual(page(), previousPage, '重开后必须使用新的隔离窗口。');
      await showRoot();
      const reopenedPosition = positionField();
      await reopenedPosition.locator('[data-ui-property-source-badge]').click();
      await result(stack(reopenedPosition), '0.36');
      evidence.savedProperty = savedStack;
    });
    await check('组件⋯入口支持属性定位；双向同步无修改器，锁定组件不能编辑', async () => {
      const sync = card(ids.sync), locked = card(ids.locked);
      const cardDialog = page().getByRole('dialog', { name: '设置属性来源与叠加', exact: true });
      const memberMenu = (member: Locator) => member.locator(':scope > .ui-card-header-menu summary');
      await memberMenu(sync).click();
      await sync.getByRole('menuitem', { name: sourceCommand, exact: true }).click();
      await expect(cardDialog).toBeVisible(); await cardDialog.getByLabel('选择来源属性').selectOption('text');
      await expect(cardDialog).toContainText('双向同步需要直连可写参数'); await expect(cardDialog.locator('[data-ui-value-add-modifier]')).toHaveCount(0);
      await command(cardDialog, '完成').click(); await expect(memberMenu(sync)).toBeFocused();
      await memberMenu(locked).click(); await expect(locked.getByRole('menuitem', { name: sourceCommand, exact: true })).toBeDisabled();
      await page().keyboard.press('Escape'); await expect(cardDialog).toHaveCount(0);
      const saved = await save(); assert.deepEqual(authored(saved, ids.sync).propertyControls?.text, { mode: 'sync', parameterId: ids.message });
      assert.equal(authored(saved, ids.locked).propertyControls, undefined);
      evidence.directSync = true;
    });
    await check('文字模板与格式修改器读页面输入；输入法候选不发布，确认后单步撤销', async () => {
      const currentPage = page();
      const member = card(ids.text);
      await open(member.locator(':scope > .ui-inline-component-card'));
      const field = member.locator('.field[data-ui-property="text"]');
      const editor = await begin(field);
      await editor.getByLabel('基础来源', { exact: true }).selectOption('template');
      await command(editor, '插入来源').click();
      await editor.getByLabel('第 2 段动态文字', { exact: true }).selectOption({ label: '传入标题' });
      await result(editor, '原设计标题海港');
      const draft = editor.getByRole('textbox', { name: '第 1 段固定文字', exact: true });
      await draft.focus(); await draft.press('Control+a');
      const cdp = await currentPage.context().newCDPSession(currentPage);
      try {
        const candidate = 'gang';
        await cdp.send('Input.imeSetComposition', { text: candidate, selectionStart: candidate.length, selectionEnd: candidate.length });
        await expect(draft).toHaveValue(candidate); await result(editor, '原设计标题海港');
        await cdp.send('Input.insertText', { text: '港口：' });
        await result(editor, '港口：海港');
      } finally { await cdp.detach(); }
      await currentPage.getByRole('button', { name: '撤销', exact: true }).click(); await result(editor, '原设计标题海港');
      await currentPage.getByRole('button', { name: '重做', exact: true }).click(); await result(editor, '港口：海港');
      await add(editor, 'format');
      await expect(editor.getByText('设置显示格式', { exact: true })).toHaveCount(0);
      const prefix = editor.getByRole('textbox', { name: '显示文字前缀', exact: true });
      await prefix.focus();
      const formatSession = await currentPage.context().newCDPSession(currentPage);
      try {
        await formatSession.send('Input.imeSetComposition', { text: 'chao', selectionStart: 4, selectionEnd: 4 });
        await expect(prefix).toHaveValue('chao'); await result(editor, '港口：海港');
        await formatSession.send('Input.insertText', { text: '潮讯·' });
        await result(editor, '潮讯·港口：海港');
      } finally { await formatSession.detach(); }
      await currentPage.getByRole('button', { name: '撤销', exact: true }).click(); await result(editor, '港口：海港');
      await currentPage.getByRole('button', { name: '重做', exact: true }).click(); await result(editor, '潮讯·港口：海港');
      await captureResult('value-source-template-ime', editor);
      const saved = authored(await save(), ids.text);
      assert.equal(saved.text, '原设计标题');
      assert.deepEqual(saved.propertyControls?.text?.stack?.base, { kind: 'template', parts: ['港口：', { kind: 'pageInput', pageId: ids.page, parameterId: 'heading' }] });
      const row = saved.propertyControls?.text?.stack?.modifiers?.[0];
      assert.equal(row?.kind === 'format' && row.format.prefix, '潮讯·');
      evidence.composition = '潮讯·港口：海港';
    });
  },
} satisfies PagePresetsDesktopModule;
