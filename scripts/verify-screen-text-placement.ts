import assert from 'node:assert/strict';
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { createAuthoringProject, type Project } from '../src/core/model';
import { currentScriptText } from '../src/core/script-text';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { validateProject } from '../src/core/validate';
import { controlAppearance } from './lib/control-appearance';
import type { DesktopAcceptanceContext, DesktopAcceptanceFixture } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openStoryMode } from './lib/story-workspace';
import { expectWorkbenchSaved, workbenchSaveState } from './lib/ui-design-controls';

const words = '雨后，街灯一盏盏亮起来。';
const lines = (project: Project) => project.nodes.find(node => node.kind === 'passage')!.lines;

async function fixture({ root, name, projectFile }: DesktopAcceptanceFixture) {
  const project = createAuthoringProject(name);
  const assets = path.join(path.dirname(projectFile), 'assets');
  await mkdir(assets, { recursive: true });
  await copyFile(path.join(root, 'resources/templates/aihong/assets/ai_story_home.png'), path.join(assets, 'street.png'));
  project.resourceSettings = { directory: 'assets', importMode: 'copy', syncFolders: false };
  project.assets.push({ id: 'street', name: '雨后街巷', kind: 'image', category: 'scene', path: 'assets/street.png' });
  project.textPresets = [{ id: 'reader_style', name: '讲述', style: { bold: true, sizeScale: 1.25, textEffects: { outlineWidth: 2, outlineColor: '#182122' } } }];
  project.characters.push({ id: 'reader', name: '阿宁', color: '#287b6d', expressions: [], textPresentation: { presetId: 'reader_style' } });
  lines(project)[0] = {
    id: 'screen_caption', speakerId: 'reader', text: words, actions: [{ kind: 'background', assetId: 'street', transition: 'none' }],
    textPresentation: { presetId: 'builtin_text_instant', align: 'right', textEffects: { shadowX: 2, shadowY: 2 } },
    textSpans: [{ start: 0, end: 2, style: { color: '#ffd782', italic: true } }], textPauses: [{ at: 2, seconds: .25 }],
  };
  lines(project).push({ id: 'caption_neighbour', speakerId: 'reader', text: '你听。', actions: [] });
  project.scriptText = currentScriptText(projectToText(project));
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  return project;
}

const row = (page: Page) => page.locator('#line-screen_caption');
const panel = (page: Page) => row(page).locator('.text-look-placement');
const button = (page: Page, name: string) => panel(page).getByRole('button', { name, exact: true });
const field = (page: Page, label: string) => panel(page).getByLabel(label, { exact: true });
const stage = (page: Page) => page.locator('.story-preview-content[data-preview-key$="/screen_caption"] .ui-dialogue-preview');
const screen = (page: Page) => stage(page).locator('.dialogue-screen-text.is-draggable');
const selected = (page: Page) => row(page).getByRole('toolbar', { name: '选中文字效果' }).locator('.text-selection-words');
const divider = (page: Page) => page.getByRole('separator', { name: '调整文本与预览宽度', exact: true });
const fields = ['横向位置 %', '纵向位置 %', '文字区域宽度 %'];

async function openPosition(page: Page, selectWords = false) {
  await openStoryMode(page, 'script');
  const input = row(page).getByRole('textbox', { name: '第1行对白', exact: true });
  await expect(input).toHaveValue(words);
  await input.click();
  if (selectWords) {
    await input.press('Control+Home');
    await input.press('Shift+ArrowRight');
    await input.press('Shift+ArrowRight');
    await expect(selected(page)).toHaveText('雨后');
  } else await row(page).getByRole('button', { name: '展开第1行台词文字演出', exact: true }).click();
  await row(page).getByRole('tab', { name: '位置', exact: true }).click();
  await expect(panel(page).getByRole('group', { name: '画面字幕快捷定位' }).getByRole('button')).toHaveText(['对话框内', '上方', '居中', '下方字幕']);
  await expect(panel(page)).toContainText('隐藏对话框和说话人名');
  await page.locator('.story-preview-content img.text-stage-background[alt="背景：雨后街巷"]').evaluate(image => (image as HTMLImageElement).decode());
}

async function expectDialogue(page: Page) {
  await expect(field(page, '显示位置')).toHaveValue('dialogue');
  await expect(button(page, '对话框内')).toHaveAttribute('aria-pressed', 'true');
  await expect(field(page, fields[0])).toHaveCount(0);
  await expect(stage(page).locator('[data-text-placement="screen"]')).toHaveCount(0);
  await expect(stage(page)).toContainText('阿宁');
  await expect(stage(page).locator('.styled-text')).toHaveText(words);
}

async function expectScreen(page: Page, horizontal: number, vertical: number, width: number, active?: string) {
  await expect(field(page, '显示位置')).toHaveValue('screen');
  const expected = [horizontal, vertical, width];
  for (const [index, label] of fields.entries()) await expect(field(page, label)).toHaveValue(String(expected[index]));
  const pressed = panel(page).locator('.text-placement-quick > button[aria-pressed="true"]');
  if (active) await expect(pressed).toHaveText(active);
  else await expect(pressed).toHaveCount(0);
  await expect(stage(page)).not.toContainText('阿宁');
  await expect(stage(page).locator('.ui-dialogue-native-window, .ui-component')).toHaveCount(0);
  await expect(screen(page)).toHaveText(words);
  await expect(screen(page)).toHaveCSS('text-align', 'right');
  await expect.poll(() => screen(page).evaluate((element, expected) => {
    const view = element.parentElement!.getBoundingClientRect(), box = element.getBoundingClientRect();
    return Math.max(Math.abs(box.left + box.width / 2 - view.left - expected[0] * view.width / 100),
      Math.abs(box.top + box.height / 2 - view.top - expected[1] * view.height / 100), Math.abs(box.width - expected[2] * view.width / 100));
  }, expected)).toBeLessThan(1);
}

async function capture(context: DesktopAcceptanceContext, name: string, narrow: boolean) {
  const { page } = context;
  const group = panel(page).getByRole('group', { name: '画面字幕快捷定位' });
  for (let step = 0; step < 25; step++) {
    const width = await group.evaluate(element => element.clientWidth);
    if (narrow ? width <= 340 : width >= 360) break;
    await divider(page).press(narrow ? 'ArrowLeft' : 'ArrowRight');
  }
  await panel(page).evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await context.assertNoHorizontalOverflow(name, panel(page));
  const active = group.locator('[aria-pressed="true"]');
  const inactive = group.locator('[aria-pressed="false"]').first();
  await active.hover();
  const normal = await controlAppearance(inactive), pressedHover = await controlAppearance(active);
  await inactive.hover();
  const hovered = await controlAppearance(inactive), pressed = await controlAppearance(active);
  assert.notDeepEqual(normal.backgroundRgb, hovered.backgroundRgb);
  assert.deepEqual(pressed.backgroundRgb, pressedHover.backgroundRgb);
  assert.notDeepEqual(pressed.backgroundRgb, hovered.backgroundRgb);
  const colors = { normal, hovered, pressed, pressedHover };
  assert.ok(Object.values(colors).every(color => color.contrast >= 4.5 && color.opacity === '1'));
  const layout = await group.evaluate(element => ({
    width: element.clientWidth,
    buttons: Array.from(element.querySelectorAll('button'), button => {
      const bounds = button.getBoundingClientRect();
      return { label: button.textContent, top: bounds.top, height: bounds.height, width: bounds.width,
        fits: button.scrollWidth <= button.clientWidth && button.scrollHeight <= button.clientHeight,
        visible: getComputedStyle(button).visibility === 'visible' && button.contains(document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2)) };
    }),
  }));
  context.evidence[name] = { layout, colors };
  assert.equal(new Set(layout.buttons.map(item => item.top)).size, narrow ? 2 : 1);
  assert.ok(layout.buttons.every(item => item.visible && item.fits && item.height >= 28));
  await context.capture(name);
}

async function beginDrag(page: Page, handle: Locator, horizontal: number, vertical: number) {
  await screen(page).hover();
  const view = await stage(page).boundingBox(), bounds = await handle.boundingBox();
  assert.ok(view && bounds && view.width > 200 && view.height > 100);
  const startX = bounds.x + bounds.width / 2, startY = bounds.y + bounds.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + horizontal * view.width, startY + vertical * view.height, { steps: 5 });
  await expect(screen(page)).toBeFocused();
  await expect(screen(page)).toHaveClass(/is-dragging/);
}

async function run(context: DesktopAcceptanceContext) {
  const initial = await context.read();
  const page = context.page;
  await context.check('已有选区直接放在上方，一次撤销、重做保留选区与角色样式', async () => {
    await context.setTheme('codexDark');
    await openPosition(page, true);
    await expectDialogue(page);
    await button(page, '上方').click();
    await expectScreen(page, 50, 18, 80, '上方');
    await expect(screen(page).locator('.styled-text')).toHaveCSS('font-weight', '700');
    await expect(screen(page).locator('[data-text-span]')).toHaveCount(2);
    await expect(screen(page).locator('[data-text-span]').first()).toHaveCSS('color', 'rgb(255, 215, 130)');
    await page.keyboard.press('Control+z');
    await expectDialogue(page);
    await expectWorkbenchSaved(page);
    await page.keyboard.press('Control+y');
    await expectScreen(page, 50, 18, 80, '上方');
    await expect(selected(page)).toHaveText('雨后');
    await capture(context, '01-dark-top', false);
  });
  await context.check('键盘切换居中和下方字幕，重复选择不多记撤销，百分比可微调', async () => {
    await button(page, '上方').press('ArrowRight');
    await expect(button(page, '居中')).toBeFocused();
    await page.keyboard.press('Space');
    await expectScreen(page, 50, 50, 80, '居中');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await expectScreen(page, 50, 82, 80, '下方字幕');
    await expect(button(page, '下方字幕')).toHaveCSS('outline-style', 'solid');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Control+z');
    await expectScreen(page, 50, 50, 80, '居中');
    await page.keyboard.press('Control+y');
    await field(page, fields[2]).fill('64.25');
    await expectScreen(page, 50, 82, 64.25, '下方字幕');
    await page.keyboard.press('Control+z');
    await expectScreen(page, 50, 82, 80, '下方字幕');
    await page.keyboard.press('Control+y');
    await field(page, fields[0]).fill('43.25');
    await field(page, fields[1]).fill('61.5');
    await field(page, fields[1]).press('Tab');
    await expectScreen(page, 43.25, 61.5, 64.25);
    await button(page, '对话框内').click();
    await expectDialogue(page);
    const returned = lines(await context.save())[0];
    assert.deepEqual(returned.textPresentation, { ...lines(initial)[0].textPresentation, placement: 'dialogue', x: .4325, y: .615, width: .6425 });
    await field(page, '显示位置').selectOption('screen');
    await expectScreen(page, 43.25, 61.5, 64.25);
    await button(page, '居中').click();
    await expectScreen(page, 50, 50, 64.25, '居中');
    await context.save();
  });
  await context.check('数值框转入拖动，Esc 和丢失捕获均回退草稿，迟到的松手不写入', async () => {
    await field(page, fields[0]).focus();
    await beginDrag(page, screen(page), .1, -.1);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Escape');
    await expect(screen(page)).not.toHaveClass(/is-dragging/);
    await page.mouse.up();
    await expectScreen(page, 50, 50, 64.25, '居中');
    await expectWorkbenchSaved(page);
    await beginDrag(page, screen(page).locator('.dialogue-screen-handle.is-left'), .08, 0);
    await screen(page).evaluate(element => element.addEventListener('pointermove', (event: Event) => {
      if (event instanceof PointerEvent && element.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId);
    }, { once: true }));
    const view = (await stage(page).boundingBox())!;
    await page.mouse.move(view.x + view.width / 2, view.y + view.height / 3, { steps: 4 });
    await expect(screen(page)).not.toHaveClass(/is-dragging/);
    await page.mouse.up();
    await expect(stage(page).locator('.dialogue-screen-guide')).toHaveCount(0);
    await expectScreen(page, 50, 50, 64.25, '居中');
    await expectWorkbenchSaved(page);
  });
  await context.check('点击聚焦、方向键与 Shift 步幅，拖动吸附中线，Alt 不吸附，两侧手柄调宽', async () => {
    await screen(page).click();
    await expect(screen(page)).toBeFocused();
    await page.keyboard.press('Control+ArrowRight');
    await expectWorkbenchSaved(page);
    await page.keyboard.press('ArrowRight');
    await expectScreen(page, 50.5, 50, 64.25);
    await page.keyboard.press('Shift+ArrowUp');
    await expectScreen(page, 50.5, 45, 64.25);
    await beginDrag(page, screen(page), -.003, .052);
    await expect(stage(page).locator('.dialogue-screen-guide')).toHaveCount(2);
    await page.mouse.up();
    await expectScreen(page, 50, 50, 64.25, '居中');
    await page.keyboard.down('Alt');
    try {
      await beginDrag(page, screen(page), .007, .08);
      await page.mouse.up();
    } finally { await page.keyboard.up('Alt'); }
    await expect.poll(async () => Number(await field(page, fields[1]).inputValue())).toBeCloseTo(58, 0);
    const movedX = Number(await field(page, fields[0]).inputValue());
    assert.ok(movedX > 50 && movedX < 51.2);
    await page.keyboard.press('Control+z');
    await expectScreen(page, 50, 50, 64.25, '居中');
    const handle = screen(page).locator('.dialogue-screen-handle.is-right');
    await beginDrag(page, handle, -.06, 0);
    await page.mouse.up();
    await expect.poll(async () => Number(await field(page, fields[2]).inputValue())).toBeCloseTo(52.25, 0);
    const resized = Number(await field(page, fields[2]).inputValue());
    await expectScreen(page, 50, 50, resized, '居中');
    await page.keyboard.press('Control+z');
    await expectScreen(page, 50, 50, 64.25, '居中');
    await page.keyboard.press('Control+y');
    await expectScreen(page, 50, 50, resized, '居中');
    await page.keyboard.press('Control+z');
    await button(page, '下方字幕').click();
    await expectScreen(page, 50, 82, 64.25, '下方字幕');
    await expect(selected(page)).toHaveText('雨后');
  });
  await context.check('真实分栏与窄窗，深浅主题的常态、悬停及选中态', async () => {
    await context.setWindowWidth(1052);
    await capture(context, '02-dark-narrow', true);
    await context.setTheme('codexLight');
    await expectScreen(page, 50, 82, 64.25, '下方字幕');
    await capture(context, '03-light-narrow', true);
    await divider(page).press('Home');
  });
  await context.check('Ctrl+S、磁盘和文字源往返、关闭并重新打开独立 Electron 进程', async () => {
    await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
    await page.keyboard.press('Control+s');
    await expectWorkbenchSaved(page);
    const saved = await context.read();
    const expected = structuredClone(lines(initial));
    expected[0].textPresentation = { ...expected[0].textPresentation, placement: 'screen', x: .5, y: .82, width: .6425 };
    assert.deepEqual(lines(saved), expected);
    assert.deepEqual(saved.characters, initial.characters);
    assert.deepEqual(saved.textPresets, initial.textPresets);
    assert.deepEqual(validateProject(saved).filter(issue => issue.severity === 'error'), []);
    const parsed = applyTextScript(saved, saved.scriptText!.content);
    assert.deepEqual(parsed.issues.filter(issue => issue.severity === 'error'), []);
    assert.deepEqual(lines(parsed.project), expected);
    await context.reopen();
    const reopened = context.page;
    await openPosition(reopened);
    await expectScreen(reopened, 50, 82, 64.25, '下方字幕');
    await expect(row(reopened).getByLabel('文字演出预设', { exact: true })).toHaveValue('builtin_text_instant');
    await expect(screen(reopened).locator('[data-text-span]')).toHaveCount(2);
    await capture(context, '04-reopened-wide', false);
  });
}

await runDesktopAcceptance({ label: '画面字幕快捷定位', artifactFolder: 'screen-text-placement', modules: { placement: { fixture, run } } });
