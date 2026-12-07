import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { createProject } from '../../src/core/model';
import { gameRuntimeProjectFormat } from '../../src/core/project-format';
import { addUiObjectPageMedia, insertUiObject } from '../../src/core/ui-objects';
import { configureDialogueIndicatorParameter, indicatorDialogueLine, indicatorFirstAsset, indicatorParameterId, indicatorSecondAsset } from './dialogue-indicator-parameter-acceptance';
import type { DesktopAcceptanceModule } from './modular-desktop-context';
import { openUiPreviewWindow, showUiPreviewTestData } from './ui-preview-window';

const ownerName = '句末提示设置';
const groupName = '对白测试素材';
const groupId = 'qa_cue_assets';
const parameterName = '句末提示图标';
const incompatibleId = 'qa_non_image';
const firstImage = { name: '提示图甲', filename: 'indicator-a.png' };
const secondImage = { name: '提示图乙', filename: 'indicator-b.png' };
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const drawnCue = (page: Page) => page.locator('.ui-canvas:visible .ui-continue-indicator:visible, .ui-logic-preview [data-preview-page="ui:say"] .ui-continue-indicator:visible');

async function expectCue(page: Page, filename: string, width: number, height: number) {
  const marker = drawnCue(page);
  await expect(marker).toBeVisible();
  await expect.poll(() => marker.evaluate(element => {
    const image = element as HTMLImageElement;
    const source = image.getAttribute('src') ? decodeURIComponent(new URL(image.src).pathname).split('/').at(-1) : '';
    const ratio = Number.parseFloat(image.style.height) / Number.parseFloat(image.style.width);
    return { loaded: image.complete, source, width: image.naturalWidth, height: image.naturalHeight, ratio: Math.round(ratio * 10000) / 10000 };
  })).toEqual({ loaded: true, source: filename, width, height, ratio: height / width });
}

export const dialogueIndicatorEditorAcceptance: DesktopAcceptanceModule = {
  async fixture({ name, projectFile }) {
    const project = createProject(name);
    project.ui.pages = { say: { layout: 'custom' } };
    const words = insertUiObject(project, 'ui:say', 'text', { name: '台词', x: .1, y: .65, width: .8, height: .24 });
    const text = project.ui.components.find(component => component.objectId === words.id)!;
    const owner = insertUiObject(project, 'ui:say', undefined, { name: ownerName });
    owner.controller = { version: 1, routes: [{ kind: 'text', targetId: text.id, binding: 'dialogue' }] };
    const cue = addUiObjectPageMedia(project, 'ui:say', owner.id, 'indicator');
    const fixedFormat = project.schemaVersion;
    const assets = configureDialogueIndicatorParameter(project, cue, text);
    cue.dialogueIndicator = { version: 1, targetId: text.id, assetId: indicatorSecondAsset, width: 48 };
    project.schemaVersion = fixedFormat;
    for (const asset of project.assets) asset.category = 'ui';
    project.variables.push({ id: incompatibleId, name: '数值参数', type: 'number', initial: 17, persistent: false, parameterSetId: groupId });
    const passage = project.nodes.find(node => node.kind === 'passage');
    assert.ok(passage);
    passage.lines[0].text = indicatorDialogueLine;
    const projectDirectory = path.dirname(projectFile);
    await mkdir(path.join(projectDirectory, 'assets'), { recursive: true });
    await Promise.all(assets.map(asset => writeFile(path.join(projectDirectory, asset.path), asset.bytes)));
    return project;
  },
  async run(context) {
    const initial = await context.read();
    firstImage.filename = path.basename(initial.assets.find(asset => asset.id === indicatorFirstAsset)!.path);
    secondImage.filename = path.basename(initial.assets.find(asset => asset.id === indicatorSecondAsset)!.path);
    const owner = initial.ui.components.find(component => component.name === ownerName);
    const cue = initial.ui.components.find(component => component.objectId === owner?.id && component.dialogueIndicator);
    assert.ok(owner && cue?.dialogueIndicator);
    assert.ok(initial.schemaVersion < gameRuntimeProjectFormat);
    const savedCue = (project: typeof initial) => project.ui.components.find(component => component.id === cue.id)?.dialogueIndicator;
    const selectCue = async () => {
      await context.design('say');
      await context.selectObject(owner.id);
      const card = context.page.locator(`[data-ui-object-component="${cue.id}"] details.ui-inline-component-card`);
      if (await card.getAttribute('open') === null) await card.locator(':scope > summary').click();
      const source = card.getByLabel('对白继续提示图片来源', { exact: true });
      await expect(source).toBeVisible();
      return { card, source, fixed: card.getByRole('combobox', { name: '对白继续提示图片', exact: true }) };
    };

    await context.check('固定图片与图片参数可切换，分组只提供图片参数，撤销恢复固定图片', async () => {
      const { source, fixed } = await selectCue();
      await expect(source).toHaveValue('');
      await expect(fixed).toHaveValue(secondImage.name);
      await expectCue(context.page, secondImage.filename, 24, 48);
      await expect(source.locator(`optgroup[label="${groupName}"] option`)).toHaveText([parameterName]);
      await expect(source.locator(`option[value="${incompatibleId}"]`)).toHaveCount(0);
      await source.selectOption(indicatorParameterId);
      await expect(fixed).toHaveCount(0);
      await expectCue(context.page, firstImage.filename, 48, 24);
      await button(context.page, '撤销').click();
      await expect(source).toHaveValue('');
      await expect(fixed).toHaveValue(secondImage.name);
      await expectCue(context.page, secondImage.filename, 24, 48);
      await button(context.page, '重做').click();
      await expect(source).toHaveValue(indicatorParameterId);
      await expectCue(context.page, firstImage.filename, 48, 24);
      await context.capture('dialogue-indicator-parameter-design');
    });

    await context.check('独立预演实时更新图片，空值隐藏图标，恢复测试值即恢复初值', async () => {
      const preview = await openUiPreviewWindow(context.app, context.page);
      try {
        await showUiPreviewTestData(preview);
        const label = '预演参数 ' + parameterName;
        const value = preview.getByRole('combobox', { name: label, exact: true });
        const results = preview.getByRole('listbox', { name: label + '搜索结果', exact: true });
        await expect(value).toHaveValue(firstImage.name);
        await expectCue(preview, firstImage.filename, 48, 24);
        await value.fill(secondImage.name);
        await results.getByRole('option').filter({ hasText: secondImage.name }).click();
        await expectCue(preview, secondImage.filename, 24, 48);
        await context.capture('dialogue-indicator-preview-updated', preview);
        await value.click();
        await value.fill('');
        await results.getByRole('option', { name: '无图片', exact: true }).click();
        await expect(value).toHaveValue('');
        await expect(drawnCue(preview)).toHaveCount(0);
        await context.capture('dialogue-indicator-preview-empty', preview);
        await button(preview, '恢复测试值').click();
        await expectCue(preview, firstImage.filename, 48, 24);
      } finally {
        await button(preview, '关闭预览').click();
        await expect.poll(() => preview.isClosed()).toBe(true);
      }
    });

    await context.check('参数改为数值后提示失配并隐藏，撤销恢复图片参数', async () => {
      await context.page.locator('[data-workspace-tab="variables"]').click();
      await context.page.locator(`[data-parameter-set-id="${groupId}"]`).click();
      await context.page.locator(`[data-parameter-id="${indicatorParameterId}"]`).click();
      await context.page.getByLabel('参数类型', { exact: true }).selectOption('number');
      const dialog = context.page.getByRole('dialog', { name: '更改参数类型', exact: true });
      await expect(dialog).toContainText('提示图片');
      await dialog.getByRole('button', { name: '确认更改类型', exact: true }).click();
      const { card, source } = await selectCue();
      const mismatch = card.getByRole('status').filter({ hasText: '来源必须是图片参数' });
      await expect(mismatch).toBeVisible();
      await expect(source.locator('option:checked')).toHaveText(`${parameterName}（类型不匹配）`);
      await expect(drawnCue(context.page)).toHaveCount(0);
      await context.capture('dialogue-indicator-type-mismatch');
      await button(context.page, '撤销').click();
      await expect(source).toHaveValue(indicatorParameterId);
      await expect(mismatch).toHaveCount(0);
      await expectCue(context.page, firstImage.filename, 48, 24);
    });

    for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme} 199px 属性栏可展开且无横向溢出`, async () => {
      await context.setTheme(theme);
      const { source, fixed } = await selectCue();
      const panel = context.page.locator('.ui-inspector-shell .inspector-scroll');
      await context.narrowTo199(panel);
      try {
        await source.scrollIntoViewIfNeeded();
        await context.assertNoHorizontalOverflow(`对白继续提示 ${theme}`, panel, 199);
        await context.capture(`dialogue-indicator-199-${theme}`, panel);
        await source.selectOption('');
        await expect(fixed).toBeVisible();
        await context.assertNoHorizontalOverflow(`固定图片 ${theme}`, panel, 199);
        await context.capture(`dialogue-indicator-fixed-199-${theme}`, panel);
        await button(context.page, '撤销').click();
        await expect(source).toHaveValue(indicatorParameterId);
      } finally { await context.restoreWidth(); }
    });

    await context.check('统一保存和重开保留参数绑定，预演测试没有修改参数初值', async () => {
      const saved = await context.save();
      assert.equal(saved.schemaVersion, gameRuntimeProjectFormat);
      assert.deepEqual(savedCue(saved), { version: 1, targetId: cue.dialogueIndicator?.targetId, parameterId: indicatorParameterId, width: 48 });
      assert.equal(saved.variables.find(parameter => parameter.id === indicatorParameterId)?.initial, indicatorFirstAsset);
      await context.reopen();
      const { source, fixed } = await selectCue();
      await expect(source).toHaveValue(indicatorParameterId);
      await expect(fixed).toHaveCount(0);
      await expectCue(context.page, firstImage.filename, 48, 24);
      await context.capture('dialogue-indicator-reopened');
      context.evidence.dialogueIndicator = { initialFormat: initial.schemaVersion, savedFormat: saved.schemaVersion, componentId: cue.id, parameterId: indicatorParameterId };
    });
  },
};
