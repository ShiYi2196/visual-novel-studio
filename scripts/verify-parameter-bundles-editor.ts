import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { createProject } from '../src/core/model';
import { defaultShowCharacter } from '../src/core/character-presets';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { projectToText, textCommandAction } from '../src/core/text-script';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';

const input = (page: Page) => page.getByRole('textbox', { name: '中文文本剧本', exact: true });
const hint = (page: Page) => page.getByRole('note', { name: '指令参数提示', exact: true });
const entry = (page: Page, name: string) => hint(page).getByRole('button', { name: `填写${name}`, exact: true });
async function locate(page: Page, text: string) {
  const field = input(page); await field.focus();
  await field.evaluate((element: HTMLTextAreaElement, text) => {
    const start = element.value.indexOf(text); if (start < 0) throw new Error('找不到 ' + text);
    const next = element.value.indexOf('\n', start), offset = next < 0 ? element.value.length : next;
    element.setSelectionRange(offset, offset); element.dispatchEvent(new Event('select', { bubbles: true }));
  }, text);
  await field.press('Control+Shift+Space'); await expect(hint(page)).toBeVisible();
}

await runDesktopAcceptance({ label: '参数整组与设置状态', artifactFolder: 'parameter-bundles-2026-12-02', modules: {
  parameters: {
    fixture: async ({ projectFile }) => {
      const project = createProject('参数整组验收'); project.width = 960; project.height = 540;
      await fs.mkdir(path.dirname(projectFile), { recursive: true });
      await fs.writeFile(path.join(path.dirname(projectFile), 'portrait.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="600"><rect x="55" y="80" width="190" height="510" rx="60" fill="#81b6c9"/><circle cx="150" cy="80" r="65" fill="#ebc08d"/></svg>', { flag: 'wx' });
      project.assets = [{ id: 'portrait', name: '立绘', kind: 'image', path: 'portrait.svg', width: 300, height: 600 }];
      project.characters = [{ id: 'hero', name: '晓岚', color: '#eeeeee', expressions: [{ id: 'smile', name: '微笑', assetId: 'portrait' }], actorMotions: [{ id: 'nod', name: '点头', phase: 'any', duration: 1, amount: 1, curves: {} }] }];
      const passage = project.nodes.find(node => node.kind === 'passage')!;
      passage.lines = [{ id: 'actor_line', speakerId: 'hero', text: '入场与离场整组设置。', actions: [defaultShowCharacter({ characterId: 'hero', expressionId: 'smile', presetId: 'right', layer: 0, wait: false })] }, { id: 'text_line', speakerId: 'hero', text: '文字的入场也能整组配置。', actions: [], textPresentation: { color: '#e3ad73' } }];
      project.scriptText = { format: 'vns-text-1', content: projectToText(project) };
      return withAuthorWorkflowFormat(project);
    },
    run: async context => {
      let page = context.page;
      await page.locator('[data-workspace-tab="script"]').click();
      await page.getByRole('group', { name: '剧本编辑模式' }).getByRole('button', { name: '文本编辑', exact: true }).click();
      const hide = page.getByRole('button', { name: '隐藏演出', exact: true });
      if (await hide.getAttribute('aria-pressed') === 'true') await hide.click();
      await context.check('阶段合成单入口；明确设置与默认值分开标记', async () => {
        await locate(page, '@显示角色');
        for (const name of ['入场', '更新', '离场']) { await expect(entry(page, name)).toHaveCount(1); await expect(entry(page, name)).toHaveAttribute('data-configured', 'false'); }
        await expect(entry(page, '入场秒数')).toHaveCount(0); await expect(entry(page, '入场动画')).toHaveCount(0);
        for (const name of ['角色', '图层', '等待完成', '站位预设']) await expect(entry(page, name)).toHaveAttribute('data-configured', 'true');
        await expect(hint(page).locator('.text-parameter-button svg')).toHaveCount(0);
        await expect(entry(page, '立绘构图')).toHaveAttribute('data-configured', 'false');
        await context.capture('01-dark-configured-entries');
      });
      await context.check('选择与修改整个入场组不写入正文；动画条件字段出现且取消无更改', async () => {
        const before = await input(page).inputValue(); await entry(page, '入场').click();
        const group = hint(page).getByRole('group', { name: '入场参数', exact: true });
        await expect(group.getByLabel('入场：动画时长', { exact: true })).toHaveCount(0);
        await group.getByLabel('入场：过渡', { exact: true }).selectOption('移动');
        await group.getByLabel('入场：时长（秒）', { exact: true }).fill('0.8');
        await group.getByLabel('入场：角色动画', { exact: true }).selectOption({ label: '点头' });
        await group.getByLabel('入场：播放方式', { exact: true }).selectOption({ label: '同时播放' });
        await group.getByLabel('入场：动画时长', { exact: true }).fill('1.6');
        await group.getByLabel('入场：幅度', { exact: true }).fill('0.5');
        assert.equal(await input(page).inputValue(), before); await expect(entry(page, '入场')).toHaveAttribute('data-configured', 'false');
        await context.capture('02-dark-pending-bundle');
        await group.getByRole('button', { name: '取消参数编辑', exact: true }).click();
        assert.equal(await input(page).inputValue(), before);
      });
      await context.check('整组确认一次写入、一次撤销；动画与其他参数稳定引用保持', async () => {
        await locate(page, '@显示角色'); const before = await input(page).inputValue(); await entry(page, '入场').click();
        const group = hint(page).getByRole('group', { name: '入场参数', exact: true });
        await group.getByLabel('入场：过渡', { exact: true }).selectOption('移动');
        await group.getByLabel('入场：时长（秒）', { exact: true }).fill('0.8');
        await group.getByLabel('入场：角色动画', { exact: true }).selectOption({ label: '点头' });
        await group.getByLabel('入场：播放方式', { exact: true }).selectOption({ label: '同时播放' });
        await group.getByLabel('入场：动画时长', { exact: true }).fill('1.6');
        await group.getByLabel('入场：幅度', { exact: true }).fill('0.5');
        await group.getByRole('button', { name: '确认入场', exact: true }).click();
        await expect(input(page)).toHaveValue(/入场动画幅度=0.5/); await expect(entry(page, '入场')).toHaveAttribute('data-configured', 'true');
        await input(page).press('Escape'); await input(page).press('Control+z'); await expect(input(page)).toHaveValue(before);
        await input(page).press('Control+y'); await expect(input(page)).toHaveValue(/入场动画秒数=1.6/);
        const saved = await context.save(); assert.match(saved.scriptText!.content, /入场动画=点头【nod】/); assert.match(saved.scriptText!.content, /角色=晓岚【hero】/);
        const action = textCommandAction(saved, saved.scriptText!.content.split('\n').find(line => line.startsWith('@显示角色'))!)!;
        assert.ok(action.kind === 'show'); assert.deepEqual(action.actorMotion, { id: 'nod', duration: 1.6, amount: .5, blend: 'parallel' }); assert.equal(action.layer, 0); assert.equal(action.wait, false);
        await locate(page, '@显示角色'); await context.capture('03-dark-committed-bundle');
      });
      await context.check('数值拖动与 Esc 仅调整待确认值；清空单项和整组均保持事务', async () => {
        await entry(page, '入场').click(); const before = await input(page).inputValue();
        const group = hint(page).getByRole('group', { name: '入场参数', exact: true });
        const amount = group.getByLabel('入场：幅度', { exact: true }), label = amount.locator('..').locator('.field-label');
        const box = await label.boundingBox(); assert.ok(box);
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 6 });
        assert.equal(await input(page).inputValue(), before); await page.keyboard.press('Escape'); await page.mouse.up(); await expect(amount).toHaveValue('0.5');
        await amount.fill(''); await expect(amount).toHaveValue(''); assert.equal(await input(page).inputValue(), before);
        await group.getByRole('button', { name: '清空入场设置', exact: true }).click(); assert.equal(await input(page).inputValue(), before);
        await group.getByRole('button', { name: '取消参数编辑', exact: true }).click(); assert.equal(await input(page).inputValue(), before);
        await locate(page, '@显示角色'); await entry(page, '入场').click();
        await hint(page).getByRole('button', { name: '清空入场设置', exact: true }).click(); await hint(page).getByRole('button', { name: '确认入场', exact: true }).click();
        await expect(input(page)).not.toHaveValue(/入场动画=/); await expect(entry(page, '入场')).toHaveAttribute('data-configured', 'false');
        await input(page).press('Escape'); await input(page).press('Control+z'); await expect(input(page)).toHaveValue(before);
      });
      await context.check('浅色更新整组、零秒标记与文字入场整组可编辑', async () => {
        await context.setTheme('codexLight'); await locate(page, '@显示角色'); await entry(page, '更新').click();
        const group = hint(page).getByRole('group', { name: '更新参数', exact: true });
        await group.getByLabel('更新：过渡', { exact: true }).selectOption('立即'); await group.getByLabel('更新：时长（秒）', { exact: true }).fill('0');
        await group.getByRole('button', { name: '确认更新', exact: true }).click(); await expect(entry(page, '更新')).toHaveAttribute('data-configured', 'true');
        await context.capture('04-light-set-states');
        await locate(page, '@文字演出'); const before = await input(page).inputValue(); await entry(page, '入场').click();
        const text = hint(page).getByRole('group', { name: '入场参数', exact: true });
        await text.getByLabel('入场：方式', { exact: true }).selectOption('逐字落下'); await text.getByLabel('入场：时间', { exact: true }).fill('0.3'); await text.getByLabel('入场：旋转', { exact: true }).fill('15');
        assert.equal(await input(page).inputValue(), before); await context.capture('05-light-text-entrance');
        await text.getByRole('button', { name: '取消参数编辑', exact: true }).click(); assert.equal(await input(page).inputValue(), before);
      });
      await context.check('搜索旧字段打开同一整组，取消无追加，确认移除搜索词', async () => {
        await locate(page, '@显示角色'); await input(page).press('End'); await input(page).pressSequentially('，lichangmiaoshu');
        await page.getByRole('option', { name: /^离场秒数\s/ }).click(); const before = await input(page).inputValue();
        const group = hint(page).getByRole('group', { name: '离场参数', exact: true });
        await group.getByLabel('离场：时长（秒）', { exact: true }).fill('1.4'); assert.equal(await input(page).inputValue(), before);
        await group.getByRole('button', { name: '确认离场', exact: true }).click(); await expect(input(page)).not.toHaveValue(/lichangmiaoshu/); await expect(input(page)).toHaveValue(/离场秒数=1.4/);
      });
      await context.check('保存重开与窄窗双主题保留组值和已设置状态，无横向溢出', async () => {
        await input(page).press('Escape'); await context.save(); await context.reopen(); page = context.page;
        await page.getByRole('group', { name: '剧本编辑模式' }).getByRole('button', { name: '文本编辑', exact: true }).click();
        await context.setWindowWidth(1024);
        for (const theme of ['codexDark', 'codexLight'] as const) {
          await context.setTheme(theme); await locate(page, '@显示角色'); await expect(entry(page, '入场')).toHaveAttribute('data-configured', 'true'); await expect(entry(page, '离场')).toHaveAttribute('data-configured', 'true');
          await expect(hint(page).locator('.text-parameter-button svg')).toHaveCount(0);
          const configuredFill = await entry(page, '入场').evaluate(element => getComputedStyle(element).backgroundColor);
          const defaultFill = await entry(page, '立绘构图').evaluate(element => getComputedStyle(element).backgroundColor);
          assert.notEqual(configuredFill, defaultFill, `${theme} 已设置项必须有独立高亮`);
          await entry(page, '入场').click(); const group = hint(page).getByRole('group', { name: '入场参数', exact: true });
          await expect(group.getByLabel('入场：动画时长', { exact: true })).toHaveValue('1.6');
          await context.assertPopoverFits(`窄窗参数组-${theme}`, page.locator('.text-assistance'));
          assert.ok(await group.evaluate(element => element.scrollWidth <= element.clientWidth + 1));
          assert.ok(await group.locator('label').evaluateAll(elements => elements.every(element => { const bounds = element.getBoundingClientRect(), field = element.querySelector('input,select')!.getBoundingClientRect(), label = element.querySelector('.field-label')!.getBoundingClientRect(); return field.right <= bounds.right + .5 && label.right <= field.left + .5; })));
          await context.capture(`06-${theme}-narrow-bundle`); await group.getByRole('button', { name: '取消参数编辑', exact: true }).click();
        }
      });
    },
  },
} });
