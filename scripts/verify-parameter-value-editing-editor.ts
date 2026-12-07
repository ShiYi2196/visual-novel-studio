import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { createProject } from '../src/core/model';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { defaultShowCharacter } from '../src/core/character-presets';
import { applyTextScript, projectToText, textCommandAction } from '../src/core/text-script';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';

const sourceInput = (page: Page) => page.getByRole('textbox', { name: '中文文本剧本', exact: true });
const menu = (page: Page) => page.getByRole('note', { name: '指令参数提示', exact: true });
async function locate(page: Page, text: string) {
  const input = sourceInput(page); await input.focus();
  await input.evaluate((element: HTMLTextAreaElement, text) => {
    const start = element.value.indexOf(text); if (start < 0) throw new Error('找不到 ' + text);
    const next = element.value.indexOf('\n', start), offset = next < 0 ? element.value.length : next;
    element.setSelectionRange(offset, offset); element.dispatchEvent(new Event('select', { bubbles: true }));
  }, text);
  await input.press('Control+Shift+Space'); await expect(menu(page)).toBeVisible();
}

await runDesktopAcceptance({ label: '参数确认与紧凑编辑', artifactFolder: 'parameter-value-editing-2026-12-01', modules: {
  parameters: {
    fixture: async ({ projectFile }) => {
      const project = createProject('参数确认验收'); project.width = 960; project.height = 540;
      await fs.mkdir(path.dirname(projectFile), { recursive: true });
      await fs.writeFile(path.join(path.dirname(projectFile), 'portrait.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="600"><rect x="55" y="80" width="190" height="510" rx="60" fill="#81b6c9"/><circle cx="150" cy="80" r="65" fill="#ebc08d"/></svg>', { flag: 'wx' });
      await fs.copyFile(path.join(path.dirname(projectFile), 'portrait.svg'), path.join(path.dirname(projectFile), 'scene.svg'));
      project.assets.push({ id: 'portrait', name: '晓岚立绘', kind: 'image', path: 'portrait.svg', width: 300, height: 600 });
      project.assets.push({ id: 'scene', name: '测试场景', kind: 'image', category: 'scene', path: 'scene.svg', width: 300, height: 600 });
      project.characters = [{ id: 'hero', name: '晓岚', color: '#eeeeee', expressions: [{ id: 'smile', name: '微笑', assetId: 'portrait' }], defaultDisplayPresetId: 'center', defaultFramingId: 'full', actorMotions: [{ id: 'nod', name: '点头', phase: 'any', duration: 1, amount: 1, curves: {} }] }];
      const passage = project.nodes.find(node => node.kind === 'passage')!;
      passage.lines = [
        { id: 'manual_line', speakerId: 'hero', text: '摆放菜单保留姿态。', actions: [defaultShowCharacter({ characterId: 'hero', expressionId: 'smile', presetId: 'right', framingId: 'full' })] },
        { id: 'style_line', speakerId: 'hero', text: '逐字速度参数全部列出。', actions: [{ kind: 'background', assetId: 'scene', transition: 'dissolve' }], textPresentation: { speed: 'instant', color: '#e3ad73' } },
        { id: 'animation_line', speakerId: 'hero', text: '动画切换只在确认后发生。', actions: [{ kind: 'playActorMotion', characterId: 'hero', instanceId: '2', wait: true, motion: { source: 'preset', id: 'nod', duration: 2 } }] },
      ];
      project.scriptText = { format: 'vns-text-1', content: projectToText(project) };
      return withAuthorWorkflowFormat(project);
    },
    run: async context => {
      const { page } = context;
      await page.locator('[data-workspace-tab="script"]').click();
      const modes = page.getByRole('group', { name: '剧本编辑模式' });
      await modes.getByRole('button', { name: '文本编辑', exact: true }).click();
      const input = sourceInput(page), hint = menu(page);
      const hide = page.getByRole('button', { name: '隐藏演出', exact: true });
      if (await hide.getAttribute('aria-pressed') === 'true') await hide.click();
      await context.check('点击参数及切换待选目标不修改文本、取消不切换互斥模式', async () => {
        await locate(page, '@显示角色'); const before = await input.inputValue();
        await hint.getByRole('button', { name: '填写入场', exact: true }).click();
        await expect(hint.getByLabel('入场：时长（秒）', { exact: true })).toBeVisible();
        assert.equal(await input.inputValue(), before);
        await hint.getByRole('button', { name: '填写变换', exact: true }).click();
        await expect(hint.getByRole('group', { name: '变换明细' })).toBeVisible();
        assert.equal(await input.inputValue(), before);
        await context.capture('01-dark-pending-transform');
        await hint.getByRole('button', { name: '取消参数编辑' }).click();
        await expect(hint).toHaveCount(0); assert.equal(await input.inputValue(), before);
      });
      await context.check('确认整组一次写入、单次撤销恢复；入场单入口且无分类标签', async () => {
        await locate(page, '@显示角色'); const before = await input.inputValue();
        const labels = await hint.locator('.text-parameter-button').allTextContents();
        const entry = labels.filter(label => label.startsWith('入场'));
        assert.equal(entry.length, 1);
        const start = labels.indexOf(entry[0]); assert.deepEqual(labels.slice(start, start + entry.length), entry);
        await expect(hint.locator('.text-parameter-section-title')).toHaveCount(0);
        await hint.getByRole('button', { name: '填写入场', exact: true }).click();
        await hint.getByLabel('入场：时长（秒）', { exact: true }).fill('2');
        await hint.getByRole('button', { name: '确认入场', exact: true }).click();
        await expect(input).toHaveValue(/入场秒数=2/);
        await input.press('Escape'); await input.press('Control+z'); await expect(input).toHaveValue(before);
        await input.press('Control+y'); await expect(input).toHaveValue(/入场秒数=2/);
      });
      await context.check('手动变换四项直接可见，旋转拖动只在释放提交且 Esc 可取消', async () => {
        await locate(page, '@显示角色');
        const before = await input.inputValue();
        await hint.getByRole('button', { name: '填写变换', exact: true }).click();
        const rotation = hint.getByLabel('变换旋转', { exact: true }); await expect(rotation).toHaveValue('0');
        const label = rotation.locator('..').locator('.field-label'), bounds = await label.boundingBox(); assert.ok(bounds);
        await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2); await page.mouse.down();
        await page.mouse.move(bounds.x + bounds.width / 2 + 45, bounds.y + bounds.height / 2, { steps: 8 });
        assert.equal(await input.inputValue(), before); await page.keyboard.press('Escape'); await page.mouse.up();
        await expect(rotation).toHaveValue('0'); assert.equal(await input.inputValue(), before);
        const current = await label.boundingBox(); assert.ok(current);
        await page.mouse.move(current.x + current.width / 2, current.y + current.height / 2); await page.mouse.down();
        await page.mouse.move(current.x + current.width / 2 + 60, current.y + current.height / 2, { steps: 8 }); await page.mouse.up();
        await expect(input).toHaveValue(/"旋转":/);
        const row = (await input.inputValue()).split('\n').find(row => row.startsWith('@显示角色'))!;
        const action = textCommandAction(await context.read(), row)!; assert.ok(action.kind === 'show'); assert.ok(action.rotation! > 5);
        assert.equal(action.presetId, undefined); assert.equal(action.framingId, undefined);
        await context.capture('02-dark-rotation-drag');
        await input.press('Escape'); await input.press('Control+z'); await expect(input).toHaveValue(before);
        await input.press('Control+y'); await expect(input).toHaveValue(/"旋转":/);
      });
      await context.check('浅色互斥数值输入、未确认取消、拼音选参数及 IME Enter 不误提交', async () => {
        await input.press('Escape'); await context.setTheme('codexLight'); await locate(page, '@文字演出');
        const before = await input.inputValue();
        await hint.getByRole('button', { name: '填写时长', exact: true }).click();
        const duration = hint.getByLabel('时长参数值', { exact: true }); await duration.fill('3');
        assert.equal(await input.inputValue(), before); await duration.press('Escape'); assert.equal(await input.inputValue(), before);
        await hint.getByRole('button', { name: '取消参数编辑' }).click();
        await locate(page, '@文字演出'); await hint.getByRole('button', { name: '填写每秒字数', exact: true }).click();
        const cps = hint.getByLabel('每秒字数参数值', { exact: true }); await cps.fill('20'); await cps.press('Enter');
        await expect(input).toHaveValue(/每秒字数=20/); await expect(input).not.toHaveValue(/速度=瞬间显示/);
        await locate(page, '@文字演出'); await input.press('End'); await input.pressSequentially('，miaobian');
        await page.getByRole('option', { name: /^描边宽度\s/ }).click();
        const width = hint.getByLabel('描边宽度参数值', { exact: true });
        await width.fill('2'); const unfinished = await input.inputValue();
        await width.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: true });
        assert.equal(await input.inputValue(), unfinished);
        await width.press('Enter'); await expect(input).toHaveValue(/描边宽度=2/); await expect(input).not.toHaveValue(/miaobian/);
        await locate(page, '@文字演出'); await context.capture('03-light-text-parameters'); await input.press('Escape');
      });
      await context.check('手动帧选择只编辑草案，确认后模式替换可单次撤销', async () => {
        await locate(page, '@播放角色动画'); const before = await input.inputValue();
        await hint.getByRole('button', { name: '填写手动帧', exact: true }).click(); assert.equal(await input.inputValue(), before);
        const frames = hint.getByLabel('手动帧参数值', { exact: true }); await frames.fill('{}'); assert.equal(await input.inputValue(), before);
        await frames.press('Enter');
        const row = (await input.inputValue()).split('\n').find(row => row.startsWith('@播放角色动画'))!;
        assert.match(row, /手动帧=\{\}/); assert.doesNotMatch(row, /，动画=/);
        await input.press('Escape'); await input.press('Control+z'); await expect(input).toHaveValue(before);
      });
      await context.check('参数值获得焦点后仍可打开资源浏览器，取消无写入，确认仅提交一次', async () => {
        await locate(page, '@背景'); const before = await input.inputValue();
        await hint.getByRole('button', { name: '填写背景素材', exact: true }).click();
        await hint.getByLabel('背景素材参数值', { exact: true }).focus();
        await hint.getByRole('button', { name: '浏览背景素材', exact: true }).click();
        const browser = page.getByRole('dialog', { name: '背景素材资源浏览器', exact: true });
        await expect(browser).toBeVisible(); await browser.getByLabel('搜索可选资源').fill('测试');
        assert.equal(await input.inputValue(), before);
        await browser.getByLabel('搜索可选资源').press('Escape'); await expect(browser).toHaveCount(0);
        assert.equal(await input.inputValue(), before);
        await locate(page, '@背景'); await hint.getByRole('button', { name: '填写背景素材', exact: true }).click();
        await hint.getByLabel('背景素材参数值', { exact: true }).focus();
        await hint.getByRole('button', { name: '浏览背景素材', exact: true }).click();
        await browser.getByRole('button', { name: '预览资源 测试场景', exact: true }).click();
        assert.equal(await input.inputValue(), before); await context.capture('03a-asset-confirmation');
        await browser.getByRole('button', { name: '使用所选资源', exact: true }).click();
        await expect(browser).toHaveCount(0);
        const row = (await input.inputValue()).split('\n').find(row => row.startsWith('@背景'))!;
        const action = textCommandAction(await context.read(), row); assert.ok(action?.kind === 'background'); assert.equal(action.assetId, 'scene');
      });
      await context.check('插入指令的手动变换同样直接展开四项，取消不改剧本', async () => {
        await input.press('Escape'); const before = await input.inputValue();
        await page.getByRole('button', { name: '插入指令', exact: true }).click();
        const palette = page.getByRole('dialog', { name: '中文指令面板', exact: true });
        await palette.getByLabel('筛选中文指令').fill('显示角色');
        await palette.locator('[data-node-picker-item="show"]').click();
        const picker = page.getByRole('dialog', { name: '命令参数', exact: true });
        await picker.getByLabel('摆放方式', { exact: true }).selectOption('manual');
        const transform = picker.getByRole('group', { name: '角色手动变换' });
        await expect(transform).toBeVisible(); assert.equal(await transform.locator('input[type=number]').count(), 4);
        assert.equal(await transform.evaluate(element => !!element.closest('details')), false);
        await transform.getByLabel('旋转 °', { exact: true }).fill('15');
        assert.equal(await input.inputValue(), before); await context.capture('03b-insert-transform');
        await picker.getByRole('button', { name: '取消', exact: true }).click(); await expect(input).toHaveValue(before);
      });
      await context.check('演出编辑手动变换无折叠，相关短字段同排、两类曲线说明可见', async () => {
        await input.press('Escape'); const draft = await context.save();
        assert.deepEqual(applyTextScript(draft, draft.scriptText!.content).issues.filter(issue => issue.severity === 'error'), []);
        await page.getByRole('button', { name: '应用到项目', exact: true }).click(); await context.save();
        await modes.getByRole('button', { name: '模块编辑', exact: true }).click();
        const row = page.locator('#line-manual_line'); await row.locator('textarea').click();
        await row.locator('.line-effect-chip[data-action-kind="show"]').click();
        const editor = row.getByRole('region', { name: '编辑显示角色', exact: true }); await expect(editor).toBeVisible();
        const transform = editor.getByRole('group', { name: '角色手动变换' }); await expect(transform).toBeVisible();
        assert.equal(await transform.evaluate(element => !!element.closest('details')), false);
        const boxes = await transform.locator('.field').evaluateAll(elements => elements.map(element => { const bounds = element.getBoundingClientRect(); return { x: bounds.x, y: bounds.y, width: bounds.width }; }));
        assert.equal(boxes.length, 4); assert.ok(boxes[1].x > boxes[0].x, '短字段应同行');
        const labelsFit = await transform.locator('.field-label').evaluateAll(elements => elements.every(element => {
          const bounds = element.getBoundingClientRect(), field = element.parentElement!.querySelector('input')!.getBoundingClientRect();
          return bounds.height <= parseFloat(getComputedStyle(element).lineHeight) + 1 && element.scrollWidth <= element.clientWidth + 1 && bounds.right <= field.left;
        }));
        assert.ok(labelsFit, '变换名称与单位应在同一行');
        assert.ok(await transform.locator('.field').evaluateAll(elements => elements.every(element => {
          const bounds = element.getBoundingClientRect(), input = element.querySelector('input')!.getBoundingClientRect();
          return input.right <= bounds.right + .5 && element.scrollWidth <= element.clientWidth + 1;
        })), '数值框不能挤入下一个参数');
        const rotation = transform.getByLabel('旋转 °', { exact: true }); await rotation.fill('-25'); await rotation.press('Enter');
        await editor.locator('summary').filter({ hasText: '入场过程中修正轨迹' }).click();
        await expect(editor).toContainText('0～100%');
        await editor.locator('summary').filter({ hasText: '入场结束后继续运动' }).click();
        await expect(editor).toContainText('0 秒从入场结束算起');
        for (const theme of ['codexLight', 'codexDark'] as const) {
          await context.setTheme(theme); await transform.scrollIntoViewIfNeeded(); await context.capture(`04-${theme}-compact-action`);
          await editor.locator('.after-offsets-editor > .muted').scrollIntoViewIfNeeded(); await context.capture(`04a-${theme}-curve-meanings`);
        }
        const saved = await context.save(), show = saved.nodes.flatMap(node => node.kind === 'passage' ? node.lines : []).find(line => line.id === 'manual_line')!.actions[0];
        assert.ok(show.kind === 'show'); assert.equal(show.rotation, -25);
      });
      await context.check('保存重开旋转和引用保持，1024窗口参数无横向溢出', async () => {
        await context.reopen(); await context.setWindowWidth(1024);
        await context.page.getByRole('group', { name: '剧本编辑模式' }).getByRole('button', { name: '文本编辑', exact: true }).click();
        await locate(context.page, '@显示角色');
        await menu(context.page).getByRole('button', { name: '填写变换', exact: true }).click();
        await expect(menu(context.page).getByLabel('变换旋转', { exact: true })).toHaveValue('-25');
        await context.assertPopoverFits('窄窗参数编辑', context.page.locator('.text-assistance'));
        assert.ok(await menu(context.page).evaluate(element => element.scrollWidth <= element.clientWidth + 1));
        await context.capture('05-narrow-transform');
        await menu(context.page).getByRole('button', { name: '取消参数编辑' }).click();
      });
    },
  },
} });
