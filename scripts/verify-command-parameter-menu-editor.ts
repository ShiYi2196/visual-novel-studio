import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { createProject } from '../src/core/model';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { defaultShowCharacter, resolveShowAction, resolveShowTarget } from '../src/core/character-presets';
import { applyTextScript, projectToText, textCommandAction } from '../src/core/text-script';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';

const sourceInput = (page: Page) => page.getByRole('textbox', { name: '中文文本剧本', exact: true });
const menu = (page: Page) => page.getByRole('note', { name: '指令参数提示', exact: true });
async function locate(page: Page, text: string, end = true) {
  const input = sourceInput(page); await input.focus();
  await input.evaluate((element: HTMLTextAreaElement, { text, end }) => {
    const start = element.value.indexOf(text); if (start < 0) throw new Error('剧本中找不到 ' + text);
    const offset = end ? (element.value.indexOf('\n', start) < 0 ? element.value.length : element.value.indexOf('\n', start)) : start + text.length + (/[：:]/.test(element.value[start + text.length] ?? '') ? 1 : 0);
    element.setSelectionRange(offset, offset); element.dispatchEvent(new Event('select', { bubbles: true }));
  }, { text, end });
  if (text.startsWith('@')) { await input.press('Control+Shift+Space'); await expect(menu(page)).toBeVisible(); }
}
async function compactLayout(page: Page) {
  const hint = menu(page);
  await expect(hint.locator('.text-parameter-section-title, .text-parameter-radio, .text-parameter-section')).toHaveCount(0);
  const geometry = await hint.locator('.text-parameter-flow').evaluate(element => {
    const bounds = element.getBoundingClientRect(), style = getComputedStyle(element), gap = parseFloat(style.columnGap);
    const items = [...element.children].map(child => child.getBoundingClientRect());
    let used = 0, expectedRows = 1;
    const rows: number[] = [];
    for (const item of items) {
      if (used && used + gap + item.width > bounds.width + 1) { expectedRows++; used = 0; }
      used += (used ? gap : 0) + item.width;
      const center = item.y + item.height / 2;
      if (!rows.some(row => Math.abs(row - center) <= 1)) rows.push(center);
    }
    return { width: bounds.width, height: bounds.height, overflow: element.scrollWidth - element.clientWidth, layout: style.display, wraps: style.flexWrap, rows: rows.length, expectedRows, rowSpacing: rows.slice(1).map((row, index) => row - rows[index]) };
  });
  assert.equal(geometry.layout, 'flex'); assert.equal(geometry.wraps, 'wrap'); assert.ok(geometry.overflow <= 1);
  const role = await hint.getByRole('button', { name: '填写角色', exact: true }).boundingBox();
  const placement = await hint.getByRole('group', { name: '摆放方式', exact: true }).boundingBox();
  assert.ok(role && placement); assert.ok(Math.abs((role.y + role.height / 2) - (placement.y + placement.height / 2)) <= 1, '角色与摆放选项直接同行，不按旧分类另起一行');
  assert.equal(geometry.rows, geometry.expectedRows, '换行仅由实际参数宽度决定，不额外插入分类行');
  assert.ok(geometry.rowSpacing.every(spacing => spacing <= 32), '连续参数行之间不保留分类留白');
  return geometry;
}
await runDesktopAcceptance({ label: '紧凑指令参数', artifactFolder: 'command-parameter-compact-2026-12-01', modules: {
  menu: {
    fixture: async ({ projectFile }) => {
      const project = createProject('指令参数菜单验收'); project.width = 960; project.height = 540;
      await fs.mkdir(path.dirname(projectFile), { recursive: true });
      await fs.writeFile(path.join(path.dirname(projectFile), 'portrait.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="600"><rect x="55" y="80" width="190" height="510" rx="60" fill="#81b6c9"/><circle cx="150" cy="80" r="65" fill="#ebc08d"/></svg>', { flag: 'wx' });
      project.assets.push({ id: 'portrait', name: '晓岚立绘', kind: 'image', path: 'portrait.svg', width: 300, height: 600 });
      project.characters = [{ id: 'hero', name: '晓岚', color: '#eeeeee', expressions: [{ id: 'ai_expression_ad5b02400d6d2949855a', name: '微笑', assetId: 'portrait' }], defaultDisplayPresetId: 'center', defaultFramingId: 'full' }];
      project.characters[0].actorMotions = [{ id: 'nod', name: '点头', phase: 'any', duration: 1, amount: 1, curves: {} }];
      const passage = project.nodes.find(node => node.kind === 'passage')!;
      passage.lines = [
        { id: 'summary_line', speakerId: 'hero', text: '核对角色摘要。', actions: [defaultShowCharacter({ expressionId: project.characters[0].expressions[0].id })] },
        { id: 'manual_line', speakerId: 'hero', text: '摆放菜单保留姿态。', actions: [defaultShowCharacter({ characterId: 'hero', presetId: 'right', framingId: 'full' })] },
        { id: 'style_line', speakerId: 'hero', text: '逐字速度参数全部列出。', actions: [], textPresentation: { speed: 'instant', color: '#e3ad73' } },
        { id: 'animation_line', speakerId: 'hero', text: '角色动画预设与手动帧单选。', actions: [{ kind: 'playActorMotion', characterId: 'hero', instanceId: '2', wait: true, motion: { source: 'preset', id: 'nod', duration: 2 } }] },
      ];
      project.scriptText = { format: 'vns-text-1', content: projectToText(project) };
      return withAuthorWorkflowFormat(project);
    },
    run: async context => {
      const { page } = context;
      await page.locator('[data-workspace-tab="script"]').click();
      await page.getByRole('group', { name: '剧本编辑模式' }).getByRole('button', { name: '文本编辑', exact: true }).click();
      const input = sourceInput(page), hint = menu(page);
      const hide = page.getByRole('button', { name: '隐藏演出', exact: true });
      if (await hide.getAttribute('aria-pressed') === 'true') await hide.click();
      const initial = await context.read();
      await context.check('自动角色摘要使用当前发言人和表情名，去掉默认副本与内部编号', async () => {
        await locate(page, '核对角色摘要。'); await input.press('Escape');
        const chip = page.locator('.passage-performance-line[data-line-id="summary_line"] .line-effect-chip[data-action-kind="show"]');
        await expect(chip).toContainText('晓岚（跟随台词）'); await expect(chip).toContainText('表情：微笑');
        await expect(chip).not.toContainText('ai_expression'); await expect(chip).not.toContainText('第 1 个'); await expect(chip).not.toContainText('角色默认');
        await context.capture('01-readable-summary');
      });
      await context.check('深色参数连续排列，无类别标签和强制分类行；互斥项直接点击且查看不改文本', async () => {
        await locate(page, '@显示角色', false);
        const before = await input.inputValue();
        assert.ok(!before.includes('【right】') && !before.includes('【full】'), '稳定预设编号只保留在底层文本');
        await expect(hint.getByRole('button', { name: /^(常用|摆放|角色动画|角色过渡|显示与等待)$/ })).toHaveCount(0);
        await expect(hint).not.toContainText('单选');
        const geometry = await compactLayout(page);
        await fs.writeFile(path.join(context.output, 'compact-layout-dark.json'), JSON.stringify(geometry, null, 2) + '\n', { flag: 'wx' });
        await expect(hint.getByRole('button', { name: '填写角色', exact: true })).toBeVisible();
        await expect(hint.getByRole('button', { name: '填写入场', exact: true })).toBeVisible();
        await expect(hint.getByRole('button', { name: '填写入场动画幅度', exact: true })).toHaveCount(0);
        assert.equal(await hint.getByRole('button', { name: '填写角色', exact: true }).evaluate(element => getComputedStyle(element, '::after').content), 'none');
        await context.capture('02-dark-compact-parameters');
        await expect(hint.getByRole('button', { name: '填写站位预设', exact: true })).toHaveAttribute('aria-pressed', 'true');
        await expect(hint.getByRole('button', { name: '填写变换', exact: true })).toHaveAttribute('aria-pressed', 'false');
        await expect(hint.getByRole('button', { name: '填写站位预设', exact: true })).toBeVisible();
        await expect(hint.getByRole('button', { name: '填写立绘构图', exact: true })).toBeVisible();
        await expect(hint.getByRole('button', { name: '填写变换', exact: true })).toBeVisible();
        await expect(hint.getByRole('button', { name: '填写横向位置', exact: true })).toHaveCount(0);
        assert.equal(await input.inputValue(), before); await context.capture('03-placement-choice');
        const row = before.split('\n').find(row => row.startsWith('@显示角色') && row.includes('立绘构图'))!;
        await locate(page, row);
        await hint.getByRole('button', { name: '填写站位预设', exact: true }).click();
        await expect(page.getByRole('option', { name: /^右\s/ })).toBeVisible();
        assert.equal(await input.inputValue(), before);
        await input.press('Escape');
        const saved = await context.save();
        assert.match(saved.scriptText!.content, /右【right】/); assert.match(saved.scriptText!.content, /全身【full】/);
      });
      await context.check('切手动保留实际姿态，变换表单改值写回文本并支持取消和撤销', async () => {
        const text = await input.inputValue();
        const row = text.split('\n').find(row => row.startsWith('@显示角色') && row.includes('立绘构图'))!;
        await locate(page, row);
        const original = textCommandAction(initial, row)!; assert.ok(original.kind === 'show');
        const expected = resolveShowAction(initial, resolveShowTarget(initial, original, 'hero')!);
        await hint.getByRole('button', { name: '填写变换', exact: true }).click();
        await expect(hint).toBeVisible();
        await context.assertPopoverFits('长行切换后的参数菜单', page.locator('.text-assistance'));
        const transform = hint.getByRole('group', { name: '变换明细', exact: true }); await expect(transform).toBeVisible();
        await expect(hint.getByRole('button', { name: '填写变换', exact: true })).toHaveAttribute('aria-pressed', 'true');
        await expect(hint.getByRole('button', { name: '填写站位预设', exact: true })).toBeVisible();
        assert.ok(Math.abs(Number(await transform.getByLabel('变换横向位置', { exact: true }).inputValue()) - expected.x) < 1e-9);
        const y = transform.getByLabel('变换纵向位置', { exact: true });
        const before = await input.inputValue(); await y.fill('9.1'); await y.press('Escape'); assert.equal(await input.inputValue(), before);
        await y.fill('1.25'); await y.press('Enter');
        await expect(input).toHaveValue(/"纵向位置":1.25/); await context.capture('04-transform-fields');
        await input.press('Escape'); await input.press('Control+z'); await expect(input).toHaveValue(before);
        await input.press('Control+y'); await expect(input).toHaveValue(/"纵向位置":1.25/);
      });
      await context.check('浅色文字参数全部列出，直接选互斥数值同步速度，搜索仍可定位参数', async () => {
        await input.press('Escape'); await context.setTheme('codexLight');
        await locate(page, '@文字演出');
        await expect(hint.getByRole('button', { name: '填写时长', exact: true })).toBeVisible();
        await expect(hint.getByRole('button', { name: '填写每秒字数', exact: true })).toBeVisible();
        await expect(hint.getByRole('button', { name: '填写入场', exact: true })).toBeVisible();
        await expect(hint.getByRole('button', { name: '填写打字音音量', exact: true })).toBeVisible();
        const before = await input.inputValue();
        await hint.getByRole('button', { name: '瞬间显示', exact: true }).click();
        assert.equal(await input.inputValue(), before, '查看已有参数不可改写正文');
        await hint.getByRole('button', { name: '填写时长', exact: true }).click();
        await input.pressSequentially('3');
        await hint.getByRole('button', { name: '填写每秒字数', exact: true }).click();
        await input.pressSequentially('20'); await input.press('Escape');
        await locate(page, '@文字演出');
        await expect(hint.getByRole('button', { name: '填写每秒字数', exact: true })).toHaveAttribute('aria-pressed', 'true');
        const textLine = (await input.inputValue()).split('\n').find(line => line.startsWith('@文字演出'))!;
        assert.match(textLine, /速度=按速度/); assert.ok(!/(?:^|，)时长=/.test(textLine));
        await expect(hint.getByRole('button', { name: '填写颜色', exact: true })).toBeVisible();
        await expect(hint.getByRole('button', { name: '按速度', exact: true })).toHaveCount(0);
        await hint.getByRole('group', { name: '逐字显示方式' }).scrollIntoViewIfNeeded();
        await context.capture('05-light-text-compact');
        await input.press('End'); await input.pressSequentially('，miaobian');
        await expect(page.getByRole('option', { name: /^描边宽度\s/ })).toBeVisible();
        await page.getByRole('option', { name: /^描边宽度\s/ }).click();
        await input.pressSequentially('2'); await input.press('Escape');
        await expect(input).not.toHaveValue(/miaobian/);
        await expect(input).toHaveValue(/每秒字数=20/);
        await expect(input).toHaveValue(/描边宽度=2/);
      });
      await context.check('动画预设与手动帧同组单选，切换支持撤销并保留角色引用', async () => {
        await locate(page, '@播放角色动画');
        await expect(hint.getByRole('button', { name: '填写动画', exact: true })).toBeVisible();
        await expect(hint.getByRole('button', { name: '填写手动帧', exact: true })).toBeVisible();
        const before = await input.inputValue();
        await hint.getByRole('button', { name: '填写手动帧', exact: true }).click();
        await input.pressSequentially('{}');
        await expect(hint.getByRole('button', { name: '填写手动帧', exact: true })).toHaveAttribute('aria-pressed', 'true');
        const row = (await input.inputValue()).split('\n').find(line => line.startsWith('@播放角色动画'))!;
        assert.ok(!/(?:^|，)动画=/.test(row));
        const action = textCommandAction(initial, row)!; assert.ok(action.kind === 'playActorMotion'); assert.equal(action.motion.source, 'inline'); assert.equal(action.instanceId, '2'); assert.equal(action.wait, true); assert.equal(action.motion.duration, 2);
        await context.capture('06-motion-exclusive');
        await input.press('Escape'); await input.press('Control+z'); await input.press('Control+z');
        await expect(input).toHaveValue(before);
      });
      await context.check('保存重开保持角色引用、变换与文字速度，窄窗口菜单位于文本区内', async () => {
        await input.press('Escape'); const draft = await context.save();
        assert.match(draft.scriptText!.content, /"纵向位置":1.25/);
        const parsed = applyTextScript(draft, draft.scriptText!.content);
        assert.deepEqual(parsed.issues.filter(issue => issue.severity === 'error'), []);
        await page.getByRole('button', { name: '应用到项目', exact: true }).click();
        const saved = await context.save();
        const passage = saved.nodes.find(node => node.kind === 'passage')!;
        const action = passage.lines.find(line => line.id === 'manual_line')!.actions[0]; assert.ok(action.kind === 'show');
        assert.equal(action.y, 1.25); assert.equal(action.presetId, undefined); assert.equal(action.framingId, undefined);
        assert.equal(passage.lines.find(line => line.id === 'summary_line')!.actions[0].kind, 'show');
        await context.reopen(); await context.setWindowWidth(1024);
        await locate(context.page, '@显示角色', false);
        await context.assertPopoverFits('1024参数菜单', context.page.locator('.text-assistance'));
        const geometry = await compactLayout(context.page);
        await fs.writeFile(path.join(context.output, 'compact-layout-narrow.json'), JSON.stringify(geometry, null, 2) + '\n', { flag: 'wx' });
        await expect(menu(context.page).getByRole('button', { name: '填写入场', exact: true })).toBeVisible();
        await context.capture('07-narrow-compact'); await sourceInput(context.page).press('Escape');
        assert.deepEqual((await context.read()).nodes, saved.nodes);
      });
    },
  },
} });
