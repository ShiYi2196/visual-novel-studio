import assert from 'node:assert/strict';
import { expect, type Locator, type Page } from '@playwright/test';
import type { Project } from '../../src/core/model';
import { defaultConfirmationPageId } from '../../src/core/ui-confirmation';
import { openUiPageSettings } from './ui-design-controls';

export async function verifyConfirmationInterfaceValueEditors(page: Page, save: () => Promise<Project>, shot: (name: string) => Promise<void>) {
  await page.getByLabel('设计页面', { exact: true }).selectOption('messageBox');
  const settings = await openUiPageSettings(page, '输入与结果');
  const create = async (direction: 'inputs' | 'outputs', name: string, type: string) => {
    const list = settings.locator(`[data-page-parameter-direction="${direction}"]`);
    await list.getByRole('button', { name: '新增', exact: true }).click();
    const form = list.getByRole('form', { name: '创建页面参数', exact: true });
    await form.getByLabel('页面参数名称', { exact: true }).fill(name);
    await form.getByRole('combobox', { name: '页面参数类型', exact: true }).click();
    await form.getByRole('option', { name: type, exact: true }).click();
    return form;
  };
  const expand = async (section: Locator) => {
    if (await section.getAttribute('open') === null) await section.locator(':scope > summary').click();
    await expect(section).toHaveJSProperty('open', true);
  };
  const name = '窗口设计覆盖', form = await create('inputs', name, '界面变换'), transforms = form.locator('[data-ui-transform-input]');
  await expand(transforms);
  await transforms.getByLabel('覆盖不透明度', { exact: true }).check();
  await transforms.getByLabel('不透明度', { exact: true }).fill('0');
  await transforms.getByLabel('不透明度', { exact: true }).press('Tab');
  await transforms.getByLabel('覆盖旋转角度', { exact: true }).check();
  await transforms.getByLabel('旋转角度', { exact: true }).fill('-15');
  await transforms.getByLabel('旋转角度', { exact: true }).press('Tab');
  await expect(transforms.getByLabel('覆盖宽度', { exact: true })).not.toBeChecked();
  await expect(transforms.getByLabel('宽度', { exact: true })).toHaveCount(0);
  await form.getByRole('button', { name: '创建参数', exact: true }).click();
  const selected = settings.locator('[data-page-parameter-direction="inputs"] [data-page-parameter-details-id]');
  await expect(selected).toContainText(name);
  await expand(selected.locator('[data-ui-transform-input]'));
  await expect(selected.getByLabel('不透明度', { exact: true })).toHaveValue('0');
  await expect(selected.getByLabel('旋转角度', { exact: true })).toHaveValue('-15');
  await shot('extended-parameter-transform');

  const resultName = '保留本次选择', result = await create('outputs', resultName, '开关');
  await result.getByLabel('页面参数默认值', { exact: true }).selectOption('true');
  await result.getByRole('button', { name: '创建参数', exact: true }).click();
  const project = await save(), definition = project.ui.pageInterfaces?.[defaultConfirmationPageId];
  const input = definition?.inputs.find(parameter => parameter.name === name), output = definition?.outputs.find(parameter => parameter.name === resultName);
  assert.equal(input?.dataType, 'uiTransform'); assert.deepEqual(input?.defaultValue, { rotation: -15, opacity: 0 });
  assert.equal(output?.dataType, 'boolean'); assert.equal(output?.defaultValue, true);
  assert.equal(definition?.inputs.filter(parameter => parameter.id === 'message').length, 1);
  assert.equal(definition?.outputs.filter(parameter => parameter.id === 'confirmed').length, 1);
  assert.ok(!project.variables.some(variable => variable.name === name || variable.name === resultName));
  return { inputId: input!.id, outputId: output!.id };
}
