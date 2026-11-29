import assert from 'node:assert/strict';
import { expect, type Locator } from '@playwright/test';
import { createProject } from '../../src/core/model';
import { uiPageOpeningPresets } from '../../src/core/ui-page-opening';
import type { PagePresetsDesktopModule } from './page-presets-desktop-context';
import { openUiGlobalSettings, openUiPageSettings } from './ui-design-controls';
import { openDisclosureAncestors } from './ui-disclosures';

const popupId = 'qa_typed_slot', otherId = 'qa_other_popup', choice = 'archive';
const button = (scope: Locator, name: string) => scope.getByRole('button', { name, exact: true });
const expand = async (details: Locator) => { await openDisclosureAncestors(details); if (await details.getAttribute('open') === null) await details.locator(':scope > summary').click(); };

async function popupLabelLayout(options: Locator, names: string[], stacked = false) {
  const labels = options.locator('.ui-popup-option-editor > label');
  await expect(labels).toHaveCount(names.length);
  const fields = await labels.evaluateAll(labels => labels.map(label => {
    const caption = Array.from(label.childNodes).find(node => node instanceof Text && node.data.trim());
    const control = label.querySelector('input, select');
    if (!(caption instanceof Text) || !control) throw new Error('弹窗选项字段缺少文字标签或控件。');
    const range = document.createRange(); range.selectNodeContents(caption);
    const rows = Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0);
    const text = range.getBoundingClientRect(), bounds = label.getBoundingClientRect(), input = control.getBoundingClientRect();
    return { name: caption.data.trim(), lines: new Set(rows.map(rect => Math.round(rect.top))).size, textWidth: text.width, font: parseFloat(getComputedStyle(label).fontSize),
      fits: text.left >= bounds.left - 1 && text.right <= bounds.right + 1, controlBelow: input.top >= text.bottom - 1 };
  }));
  assert.deepEqual(fields.map(field => field.name), names);
  for (const field of fields) {
    assert.equal(field.lines, 1, `弹窗选项「${field.name}」应在一行内完整显示。`);
    assert.ok(field.fits && field.textWidth >= field.font * 2 - 1, `弹窗选项「${field.name}」的文字应在字段内且至少显示两个汉字。`);
    if (stacked) assert.ok(field.controlBelow, `199px 弹窗选项「${field.name}」的控件应在标签下一行。`);
  }
  return fields;
}

export const uiPopupResultsAcceptance = {
  fixture({ name }) {
    const project = createProject(name);
    project.ui.customPages.push(...[{ id: popupId, name: '存档操作' }, { id: otherId, name: '城市操作' }].map(page => ({ ...page, modal: true, components: [], opening: { ...uiPageOpeningPresets.dialog.value } })));
    project.ui.pageInterfaces = { [popupId]: { version: 1,
      inputs: [{ id: 'number', name: '序号', dataType: 'number', direction: 'input', required: true }, { id: 'caption', name: '存档标题', dataType: 'string', direction: 'input', required: false }],
      outputs: [{ id: 'copies', name: '备份数量', dataType: 'number', direction: 'output', required: false, defaultValue: 0 }] } };
    return project;
  },
  async run(context) {
    const { check, evidence } = context;
    const openActions = async () => {
      await context.design(popupId);
      const settings = await openUiPageSettings(context.page);
      await button(settings, '在事件图编辑输入与结果').click();
      const workspace = context.page.locator('.ui-event-workspace:visible'), open = button(workspace, '编辑弹窗选项');
      await expect(open).toBeVisible(); await open.click();
      return workspace.locator('[data-ui-popup-actions]:visible');
    };
    await check('事件图作者定义第三种结果，保留稳定标识与页面的原始输入输出', async () => {
      const editor = await openActions();
      await expect(editor.getByLabel('选择弹窗选项', { exact: true }).locator('option')).toHaveCount(2);
      await button(editor, '新增弹窗选项').click();
      evidence.popupNewLabels = await popupLabelLayout(editor, ['名称', '稳定标识']);
      await editor.getByLabel('新弹窗选项名称', { exact: true }).fill('备份后覆盖');
      await editor.getByLabel('新弹窗选项标识', { exact: true }).fill(choice);
      await button(editor, '创建选项').click();
      await expect(editor.getByLabel('选择弹窗选项', { exact: true })).toHaveValue(choice);
      const project = await context.save(), definition = project.ui.pageInterfaces?.[popupId];
      assert.equal(project.schemaVersion, 25);
      assert.deepEqual(definition?.dialogActions?.map(action => action.id), ['confirm', 'cancel', choice]);
      assert.deepEqual(definition?.inputs.map(input => input.id), ['number', 'caption']);
      assert.deepEqual(definition?.outputs.map(output => output.id), ['copies']);
      evidence.popupEditLabels = await popupLabelLayout(editor, ['名称', '角色']);
      await context.capture('popup-choices-in-event-directory', editor);
    });

    await check('覆盖存档可以传槽号和标题，询问条件只读偏好，取消不可作放行', async () => {
      await context.design(popupId);
      const global = await openUiGlobalSettings(context.page), route = global.locator('[data-confirm-route="overwriteSave"]');
      await expand(route);
      await route.getByLabel('覆盖存档确认框页面', { exact: true }).selectOption(popupId);
      const fields = route.locator('[data-system-popup-arguments]'); await expand(fields);
      const accepted = fields.getByLabel('覆盖存档放行选项', { exact: true });
      await expect(accepted.locator('option[value="cancel"]')).toHaveCount(0);
      await accepted.selectOption(choice);
      const number = fields.locator('[data-system-popup-input="number"]'), caption = fields.locator('[data-system-popup-input="caption"]');
      await expand(number);
      await number.getByLabel('基础来源', { exact: true }).selectOption('system:slotIndex');
      await expand(caption);
      await caption.getByLabel('基础来源', { exact: true }).selectOption('system:slotTitle');
      await expect(caption.locator('[data-ui-value-preview]')).toContainText('示例存档');
      const when = fields.locator('[data-system-when]'); await expand(when);
      await when.getByLabel('基础来源', { exact: true }).selectOption('preference:fullscreen:');
      await expect(route.getByRole('alert')).toHaveCount(0);
      const quit = global.locator('[data-confirm-route="quit"]'); await expand(quit);
      const quitCondition = quit.locator('[data-system-when]'); await expand(quitCondition);
      await expect(quitCondition.locator('select[data-ui-value-base] option[value="system:slotOccupied"]')).toHaveCount(0);
      await quit.locator(':scope > summary').click();
      await caption.scrollIntoViewIfNeeded();
      await context.capture('system-popup-input-sources', caption);
      await button(global, '关闭作品设置').click();
      const saved = await context.save(), mapped = saved.ui.confirmation?.routes?.overwriteSave;
      assert.equal(mapped?.acceptActionId, choice); assert.deepEqual(mapped.inputs?.number.base, { kind: 'system', field: 'slotIndex' });
      assert.deepEqual(mapped.inputs?.caption.base, { kind: 'system', field: 'slotTitle' }); assert.deepEqual(mapped.when?.base, { kind: 'preference', key: 'fullscreen' });
      evidence.popupSystemRoute = mapped;
    });

    await check('切换确认框先告知清理范围；重开后两套主题的实参没有越界', async () => {
      await context.reopen();
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme);
        const global = await openUiGlobalSettings(context.page), route = global.locator('[data-confirm-route="overwriteSave"]'); await expand(route);
        const picker = route.getByLabel('覆盖存档确认框页面', { exact: true });
        await expect(picker).toHaveValue(popupId);
        await picker.selectOption(otherId);
        const pending = route.getByRole('alertdialog', { name: '更换系统弹窗' }); await expect(pending).toBeVisible();
        await button(pending, '保留原设置').click(); await expect(picker).toHaveValue(popupId);
        const fields = route.locator('[data-system-popup-arguments]'); await expand(fields);
        const number = fields.locator('[data-system-popup-input="number"]'); await expand(number);
        await expect(number.getByLabel('基础来源', { exact: true })).toHaveValue('system:slotIndex');
        await expect(fields.getByLabel('覆盖存档放行选项', { exact: true })).toHaveValue(choice);
        await context.assertNoHorizontalOverflow('系统弹窗实参 ' + theme, fields);
        await number.scrollIntoViewIfNeeded();
        await context.capture('system-popup-saved-' + theme, number);
        await button(global, '关闭作品设置').click();
        const choices = await openActions(), workspace = context.page.locator('.ui-event-workspace:visible');
        const handle = workspace.getByRole('separator', { name: '调整事件图属性栏宽度', exact: true });
        await handle.press('Home'); await expect(handle).toHaveAttribute('aria-valuenow', '199');
        const panel = workspace.getByRole('complementary', { name: '事件图属性', exact: true });
        assert.ok(Math.abs((await panel.boundingBox())!.width - 199) < 1);
        await choices.getByLabel('选择弹窗选项', { exact: true }).selectOption(choice);
        await expect(choices.getByLabel('弹窗选项名称', { exact: true })).toHaveValue('备份后覆盖');
        await choices.locator('.ui-popup-option-editor').scrollIntoViewIfNeeded();
        evidence['popupEditLabels199-' + theme] = await popupLabelLayout(choices, ['名称', '角色'], true);
        await context.assertNoHorizontalOverflow('199px 弹窗选项 ' + theme, panel);
        await context.capture('popup-actions-199-' + theme, panel);
        await button(choices, '新增弹窗选项').click();
        evidence['popupNewLabels199-' + theme] = await popupLabelLayout(choices, ['名称', '稳定标识'], true);
        await context.assertNoHorizontalOverflow('199px 新增弹窗选项 ' + theme, panel);
        await context.capture('popup-new-action-199-' + theme, choices);
        await button(choices, '取消').click();
        await button(panel, '恢复默认事件图布局').click();
      }
    });
  },
} satisfies PagePresetsDesktopModule;
