import assert from 'node:assert/strict';
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { createAuthoringProject, type Project } from '../src/core/model';
import { currentScriptText } from '../src/core/script-text';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { validateProject } from '../src/core/validate';
import { controlAppearance } from './lib/control-appearance';
import type { DesktopAcceptanceContext, DesktopAcceptanceFixture } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openStoryMode } from './lib/story-workspace';
import { expectWorkbenchSaved, workbenchSaveState } from './lib/ui-design-controls';

const words = '🌙别走，听我说。';
const gold = { fontAssetId: 'quick_font', color: '#ffd782', italic: true, speed: 2 } as const;
const blue = { color: '#83d5f6', sizeScale: 1.1 };
const lines = (project: Project) => project.nodes.find(node => node.kind === 'passage')!.lines;

async function fixture({ root, projectFile, name }: DesktopAcceptanceFixture) {
  const project = createAuthoringProject(name);
  const font = 'assets/quick.ttf';
  await mkdir(path.join(path.dirname(projectFile), 'assets'), { recursive: true });
  await copyFile(path.join(process.env.SystemRoot ?? 'C:/Windows', 'Fonts', 'consola.ttf'), path.join(path.dirname(projectFile), font));
  project.resourceSettings = { directory: 'assets', importMode: 'copy', syncFolders: false };
  project.assets.push({ id: gold.fontAssetId, name: '月光', kind: 'font', category: 'font', path: font });
  lines(project)[0] = {
    id: 'quick_dialogue', text: words, actions: [],
    textPresentation: { speed: 'cps', cps: 10, color: '#f5f7f7', sizeScale: 1.1, entrance: 'rise', entranceTime: .45, loop: 'wave', loopStrength: 4 },
    textSpans: [{ start: 1, end: 2, style: gold }, { start: 2, end: 4, style: blue }],
    textPauses: [{ at: 1, seconds: .25 }, { at: 6, seconds: .15 }],
  };
  lines(project).push({ id: 'quick_neighbour', text: '我在听。', actions: [] });
  project.scriptText = currentScriptText(projectToText(project));
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  return project;
}

const row = (page: Page) => page.locator('#line-quick_dialogue');
const toolbar = (page: Page) => row(page).getByRole('toolbar', { name: '选中文字效果', exact: true });
const quick = (page: Page) => toolbar(page).getByRole('group', { name: '选中文字快捷样式', exact: true });
const action = (page: Page, name: string) => quick(page).getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => toolbar(page).getByLabel(name, { exact: true });
const glyphs = (page: Page) => row(page).locator('.text-look-sample-stage .styled-char-loop');

async function selectWords(page: Page, selected: string) {
  const input = row(page).getByRole('textbox', { name: '第1行对白', exact: true });
  await expect(input).toHaveValue(words);
  await input.click();
  await input.press('Control+Home');
  await expect(toolbar(page)).toHaveCount(0);
  const start = words.indexOf(selected);
  assert.ok(start >= 0);
  for (let step = 0; step < Array.from(words.slice(0, start)).length; step++) await input.press('ArrowRight');
  for (let step = 0; step < Array.from(selected).length; step++) await input.press('Shift+ArrowRight');
  await expect(toolbar(page).locator('.text-selection-words')).toHaveText(selected);
  await expect(quick(page).getByRole('button')).toHaveText(['强调', '轻声', '放慢', '淡入', '轻颤', '去掉动画']);
}

async function expectMotion(page: Page, entrance: '' | 'fade' | 'none' | 'mixed', loop: '' | 'shake' | 'none' | 'mixed') {
  await expect(field(page, '局部入场效果')).toHaveValue(entrance);
  await expect(field(page, '局部持续效果')).toHaveValue(loop);
  await expect(action(page, '淡入')).toHaveAttribute('aria-disabled', String(entrance === 'fade'));
  await expect(action(page, '轻颤')).toHaveAttribute('aria-disabled', String(loop === 'shake'));
  await expect(action(page, '去掉动画')).toHaveAttribute('aria-disabled', String(entrance === 'none' && loop === 'none'));
  if (entrance === 'fade') await expect(field(page, '局部入场时间')).toHaveValue('0.3');
  else await expect(field(page, '局部入场时间')).toHaveCount(0);
  if (loop === 'shake') await expect(field(page, '局部动画幅度')).toHaveValue('1');
  else await expect(field(page, '局部动画幅度')).toHaveCount(0);
}

async function expectPreviewLoops(page: Page, loops: (string | null)[]) {
  await expect.poll(() => glyphs(page).evaluateAll(chars => chars.map(char => char.getAttribute('data-text-loop')))).toEqual(loops);
}

async function capture(context: DesktopAcceptanceContext, name: string, narrow: boolean) {
  const { page } = context;
  const panel = toolbar(page);
  await panel.scrollIntoViewIfNeeded();
  await panel.locator('.text-selection-heading').scrollIntoViewIfNeeded();
  await context.assertNoHorizontalOverflow(name, panel);
  const layout = await panel.evaluate(element => {
    const selection = element.querySelector<HTMLElement>('.text-selection-words')!;
    const words = selection.getBoundingClientRect();
    const input = element.closest('.story-line')!.querySelector('.dialogue-input')!.getBoundingClientRect();
    const heading = element.querySelector('.text-selection-heading')!.getBoundingClientRect();
    const buttons = Array.from(element.querySelectorAll<HTMLButtonElement>('.text-span-quick button'), button => {
      const box = button.getBoundingClientRect();
      return { name: button.textContent, width: box.width, height: box.height, top: box.top,
        visible: getComputedStyle(button).visibility === 'visible' && button.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)),
        fits: button.scrollWidth <= button.clientWidth && button.scrollHeight <= button.clientHeight };
    });
    return { width: element.clientWidth, wordWidth: words.width, wordsFit: selection.scrollWidth <= selection.clientWidth,
      belowInput: heading.top >= input.bottom, belowWords: buttons[0].top >= words.bottom, rows: new Set(buttons.map(button => button.top)).size, buttons };
  });
  const colors = await Promise.all((await quick(page).getByRole('button').all()).map(controlAppearance));
  context.evidence[name] = { layout, colors };
  assert.equal(layout.belowWords, narrow, '实际分栏应切换快捷样式的排列');
  assert.ok(layout.belowInput && layout.wordWidth >= 24 && layout.wordsFit, '快捷样式应在对白下方，短选区可完整阅读');
  assert.ok(layout.rows <= 2 && layout.buttons.every(button => button.visible && button.fits && button.height >= 26));
  assert.ok(colors.every(color => color.contrast >= 4.5 && color.opacity === '1'));
  await context.capture(name);
}

async function run(context: DesktopAcceptanceContext) {
  const expected = lines(await context.read());
  const stopped = { entrance: 'none', loop: 'none' } as const;
  const preview = ['wave', null, null, 'wave', 'shake', 'shake', 'shake', 'wave'];
  expected[0].textSpans = [
    { start: 1, end: 2, style: { ...gold, sizeScale: 1.3, bold: true, ...stopped } },
    { start: 2, end: 3, style: { ...blue, sizeScale: 1.3, bold: true, ...stopped } },
    { start: 3, end: 4, style: blue },
    { start: 4, end: 7, style: { sizeScale: .85, italic: true, speed: .5, entrance: 'fade', entranceTime: .3, loop: 'shake', loopStrength: 1 } },
  ];
  await openStoryMode(context.page, 'script');
  await context.check('混合选区点选强调，原有字形与停顿保留，一次撤销和重做', async () => {
    const { page } = context;
    await context.setTheme('codexDark');
    await selectWords(page, '别走');
    await action(page, '强调').click();
    await expect(action(page, '强调')).toBeDisabled();
    await expect(field(page, '局部大小百分比')).toHaveValue('130');
    await expect(field(page, '局部粗体')).toHaveAttribute('aria-pressed', 'true');
    await expect(field(page, '在选中文字前停顿（秒）')).toHaveValue('0.25');
    await expect(toolbar(page).getByRole('button', { name: '清除效果', exact: true })).toHaveCount(1);
    await expect(glyphs(page).nth(1)).toHaveCSS('font-weight', '700');
    await expect(glyphs(page).nth(1)).toHaveCSS('font-style', 'italic');
    await expect(glyphs(page).nth(2)).toHaveCSS('font-style', 'normal');
    await expect(glyphs(page).nth(3)).toHaveCSS('font-weight', '400');
    const history = page.locator('.header-actions');
    await history.getByRole('button', { name: '撤销', exact: true }).click();
    await expectWorkbenchSaved(page);
    await expect(action(page, '强调')).toBeEnabled();
    await expect(field(page, '局部粗体')).toHaveAttribute('aria-pressed', 'false');
    await history.getByRole('button', { name: '重做', exact: true }).click();
    await expect(action(page, '强调')).toBeDisabled();
  });
  await context.check('深色宽栏从跟随整句叠加淡入和轻颤，跨过选区边界显示多种设置', async () => {
    const { page } = context;
    await expectMotion(page, '', '');
    await action(page, '去掉动画').click();
    await expectMotion(page, 'none', 'none');
    await expectPreviewLoops(page, ['wave', null, null, 'wave', 'wave', 'wave', 'wave', 'wave']);
    await page.keyboard.press('Control+z');
    await expectMotion(page, '', '');
    await expect(glyphs(page).nth(1)).toHaveAttribute('data-text-loop', 'wave');
    await action(page, '淡入').click();
    await expectMotion(page, 'fade', '');
    await expect(glyphs(page).nth(1)).toHaveAttribute('data-text-loop', 'wave');
    await action(page, '轻颤').click();
    await expectMotion(page, 'fade', 'shake');
    await expectPreviewLoops(page, ['wave', 'shake', 'shake', 'wave', 'wave', 'wave', 'wave', 'wave']);
    const divider = page.getByRole('separator', { name: '调整文本与预览宽度', exact: true });
    for (let step = 0; step < 8; step++) await divider.press('ArrowRight');
    await expect(divider).toHaveAttribute('aria-valuenow', '67');
    await expect.poll(() => quick(page).evaluate(group => new Set(Array.from(group.children, button => button.getBoundingClientRect().top)).size)).toBe(1);
    await capture(context, '01-dark-wide', false);
    await divider.press('Home');
    await expect(divider).toHaveAttribute('aria-valuenow', '51');
    await selectWords(page, '别走，');
    await expectMotion(page, 'mixed', 'mixed');
    await expect(field(page, '局部入场效果').locator('option:checked')).toHaveText('多种设置');
    await expect(field(page, '局部持续效果').locator('option:checked')).toHaveText('多种设置');
  });
  await context.check('深色窄栏键盘叠加字形、速度和动画，重复应用不多记一次撤销', async () => {
    const { page } = context;
    await context.setWindowWidth(1052);
    await selectWords(page, '听我说');
    await page.keyboard.press('Tab');
    await expect(action(page, '强调')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(action(page, '轻声')).toBeFocused();
    await page.keyboard.press('Space');
    await expect(action(page, '轻声')).toBeFocused();
    await expect(field(page, '局部大小百分比')).toHaveValue('85');
    await page.keyboard.press('ArrowRight');
    await expect(action(page, '放慢')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(field(page, '局部速度倍数')).toHaveValue('0.5');
    await page.keyboard.press('Control+z');
    await expect(field(page, '局部速度倍数')).toHaveValue('1');
    await expect(action(page, '轻声')).toBeDisabled();
    await page.keyboard.press('Control+y');
    await expect(action(page, '放慢')).toBeDisabled();
    await page.keyboard.press('ArrowRight');
    await expect(action(page, '淡入')).toBeFocused();
    await page.keyboard.press('Enter');
    await expectMotion(page, 'fade', '');
    await page.keyboard.press('ArrowRight');
    await expect(action(page, '轻颤')).toBeFocused();
    await page.keyboard.press('Space');
    await expectMotion(page, 'fade', 'shake');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Control+z');
    await expectMotion(page, 'fade', '');
    await expect(action(page, '放慢')).toBeDisabled();
    await page.keyboard.press('Control+y');
    await expectMotion(page, 'fade', 'shake');
    await expect(action(page, '轻颤')).toBeFocused();
    await expect(action(page, '轻颤')).toHaveCSS('outline-style', 'solid');
    await capture(context, '02-dark-narrow', true);
  });
  await context.check('浅色窄栏首尾键和循环导航，单独去掉选区动画可一步撤销和重做', async () => {
    const { page } = context;
    await context.setTheme('codexLight');
    await selectWords(page, '别走');
    await page.keyboard.press('Tab');
    await page.keyboard.press('ArrowLeft');
    await expect(action(page, '去掉动画')).toBeFocused();
    await page.keyboard.press('Home');
    await expect(action(page, '强调')).toBeFocused();
    await page.keyboard.press('End');
    await expect(action(page, '去掉动画')).toBeFocused();
    await page.keyboard.press('Enter');
    await expectMotion(page, 'none', 'none');
    await expect(action(page, '去掉动画')).toBeFocused();
    await expect(action(page, '强调')).toBeDisabled();
    await expect(field(page, '在选中文字前停顿（秒）')).toHaveValue('0.25');
    await page.keyboard.press('Control+z');
    await expectMotion(page, 'fade', 'shake');
    await page.keyboard.press('Control+y');
    await expectMotion(page, 'none', 'none');
    await expectPreviewLoops(page, preview);
    await expect(action(page, '去掉动画')).toHaveCSS('outline-style', 'solid');
    await action(page, '轻颤').hover();
    await capture(context, '03-light-narrow', true);
  });
  await context.check('统一保存、磁盘重读与真正重开，核对范围、文字源、整句和相邻行', async () => {
    await expect(workbenchSaveState(context.page)).toHaveAttribute('data-unsaved', 'true');
    await context.page.keyboard.press('Control+s');
    await expectWorkbenchSaved(context.page);
    const saved = await context.read();
    assert.deepEqual(lines(saved), expected);
    assert.deepEqual(validateProject(saved).filter(issue => issue.severity === 'error'), []);
    const parsed = applyTextScript(saved, saved.scriptText!.content);
    assert.deepEqual(parsed.issues.filter(issue => issue.severity === 'error'), []);
    assert.deepEqual(lines(parsed.project), expected);
    await context.reopen();
    await openStoryMode(context.page, 'script');
    await context.setTheme('codexLight');
    await selectWords(context.page, '听我说');
    await expectMotion(context.page, 'fade', 'shake');
    await expect(action(context.page, '轻声')).toBeDisabled();
    await expect(action(context.page, '放慢')).toBeDisabled();
    await expect(field(context.page, '局部斜体')).toHaveAttribute('aria-pressed', 'true');
    await selectWords(context.page, '别走');
    await expectMotion(context.page, 'none', 'none');
    await expectPreviewLoops(context.page, preview);
    await expect(action(context.page, '强调')).toBeDisabled();
    await expect(field(context.page, '在选中文字前停顿（秒）')).toHaveValue('0.25');
    assert.deepEqual(lines(await context.read()), expected);
    await capture(context, '04-reopened-wide', false);
  });
  await context.check('两项可分别恢复跟随整句，只有清除效果同时移除强调和开头停顿', async () => {
    const { page } = context;
    await field(page, '局部入场效果').selectOption({ label: '跟随整句' });
    await expectMotion(page, '', 'none');
    await field(page, '局部持续效果').selectOption({ label: '跟随整句' });
    await expectMotion(page, '', '');
    await expect(glyphs(page).nth(1)).toHaveAttribute('data-text-loop', 'wave');
    await expect(action(page, '强调')).toBeDisabled();
    await expect(field(page, '在选中文字前停顿（秒）')).toHaveValue('0.25');
    const undo = page.locator('.header-actions').getByRole('button', { name: '撤销', exact: true });
    await undo.click();
    await expectMotion(page, '', 'none');
    await undo.click();
    await expectMotion(page, 'none', 'none');
    await toolbar(page).getByRole('button', { name: '清除效果', exact: true }).click();
    await expectMotion(page, '', '');
    await expect(action(page, '强调')).toBeEnabled();
    await expect(field(page, '在选中文字前停顿（秒）')).toHaveValue('0');
    await undo.click();
    await expectMotion(page, 'none', 'none');
    await expect(action(page, '强调')).toBeDisabled();
    await expect(field(page, '在选中文字前停顿（秒）')).toHaveValue('0.25');
    await expectWorkbenchSaved(page);
  });
}

await runDesktopAcceptance({ label: '选中文字快捷样式', artifactFolder: 'text-span-quick', modules: { selection: { fixture, run } } });
