import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { gameRuntimeVisualPage } from '../src/core/game-runtime';
import { addGameRuntimeUiObject } from '../src/core/game-runtime-ui';
import { hudProgressBinding } from '../src/core/hud-progress';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import { createProject, projectSchema, type Project } from '../src/core/model';
import { createParameterHud, createParameterProgress, parameterHudPlacement, parameterProgressPlacement } from '../src/core/parameter-hud';
import { storyParametersId } from '../src/core/parameter-sets';
import { latestProjectFormat } from '../src/core/project-format';
import { resolveUiLayout } from '../src/core/ui-layout';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { validateProject } from '../src/core/validate';
import { closeLineSheet, lineSheetPreview, storySidePreview } from './lib/line-sheet-workspace';
import type { DesktopAcceptanceContext, DesktopAcceptanceModule, DesktopAcceptanceTheme } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openStoryMode } from './lib/story-workspace';
import { expectWorkbenchSaved, workbenchSaveState } from './lib/ui-design-controls';
import { uiImageFixturePng } from './lib/ui-image-fixture';

const coins = 'hud_coins', lantern = 'hud_lantern', port = 'hud_port', percent = 'hud_percent';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const canvas = (page: Page) => page.locator('[data-game-runtime-editor][data-runtime-page]');

function fixture(name: string) {
  const project = createProject(name);
  project.schemaVersion = latestProjectFormat;
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  project.variables.push(
    { id: coins, name: '金币', type: 'number', initial: 36, persistent: false, setting: { unit: '枚' } },
    { id: lantern, name: '提灯', type: 'boolean', initial: false, persistent: false },
    { id: port, name: '目的地', type: 'string', initial: '月湾港', persistent: false },
    { id: percent, name: '航程', type: 'number', initial: .36, persistent: false, setting: { display: 'percent' } },
    { id: 'hud_local', name: '本机记录', type: 'number', initial: 5, persistent: true },
    { id: 'hud_asset', name: '船旗', type: 'asset', assetKind: 'image', initial: '', persistent: false },
    { id: 'hud_source', name: '当前说话人', type: 'string', initial: '船长', persistent: false, source: 'speaker' },
  );
  project.ui.customPages.push({ id: 'cargo', name: '货舱', modal: true, components: [] });
  insertUiObject(project, 'cargo', 'text', { name: '货舱金币', text: '金币', propertyControls: { text: { mode: 'follow', parameterId: coins } } });
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage);
  const lighting = createLinePerformance('hud_lighting');
  lighting.waitForEnd = true;
  const track = addLineTrack(lighting, 'command');
  putLineCue(lighting, track.id, .1, { kind: 'storyCue', command: { operation: 'set', mode: 'set', variableId: lantern, value: true } });
  passage.lines = [
    { id: 'hud_before', text: '开往月湾港的船就要出发了。', actions: [] },
    { id: 'hud_pay', text: '我付了十二枚金币，收好船票。', actions: [] },
    { id: 'hud_after', text: '上船时，我又数了数钱袋里的金币。', actions: [] },
    { id: 'hud_light', text: '我点亮了提灯。', actions: [lighting] },
    { id: 'hud_lit', text: '灯光照亮了甲板。', actions: [] },
  ];
  return projectSchema.parse(project);
}

function savedHud(project: Project, variableId: string) {
  const hud = project.ui.customPages.find(item => item.id === project.gameRuntime?.pageId);
  assert.ok(hud);
  const matches = hud.components.filter(item => item.kind === 'text' && item.propertyControls?.text?.parameterId === variableId);
  assert.equal(matches.length, 1, '常驻画布中每个参数应只创建一个文字组件。');
  const member = matches[0];
  assert.equal(member.propertyControls?.text?.mode, 'follow');
  const root = hud.components.find(item => item.id === member.objectId);
  assert.ok(root?.objectRoot);
  const ids = { pageId: hud.id, rootId: root.id, memberId: member.id };
  assert.deepEqual(parameterHudPlacement(project, variableId), ids);
  return { ...ids, member };
}

function savedProgress(project: Project, variableId: string, maximum: number, ratio: number) {
  const hud = project.ui.customPages.find(item => item.id === project.gameRuntime?.pageId);
  assert.ok(hud);
  const matches = hud.components.filter(item => hudProgressBinding(project, item)?.parameterId === variableId);
  assert.equal(matches.length, 1, '同一个参数只应有一个常驻进度条。');
  const member = matches[0];
  assert.equal(member.kind, 'progress');
  assert.equal(member.value, ratio);
  const bounds = hudProgressBinding(project, member)?.modifiers[0];
  assert.ok(bounds?.kind === 'clamp');
  assert.deepEqual([bounds.min, bounds.max], [0, maximum]);
  const root = hud.components.find(item => item.id === member.objectId);
  assert.ok(root?.objectRoot);
  const ids = { pageId: hud.id, rootId: root.id, memberId: member.id };
  assert.deepEqual(parameterProgressPlacement(project, variableId), ids);
  return { ...ids, member, ratio };
}

async function selectParameter(page: Page, variableId: string) {
  const workspace = page.locator('.parameter-sets-workspace');
  if (!await workspace.isVisible()) {
    await page.locator('[data-workspace-tab="variables"]').click();
    await workspace.locator(`[data-parameter-set-id="${storyParametersId}"]`).click();
  }
  const row = workspace.locator(`[data-parameter-id="${variableId}"]`);
  await row.click();
  await expect(row).toHaveAttribute('aria-pressed', 'true');
  return workspace.getByRole('complementary', { name: '参数设置', exact: true });
}

async function openHud(context: DesktopAcceptanceContext, variableId: string, action: '显示在游戏画面' | '定位到常驻画布', shot?: string) {
  const detail = await selectParameter(context.page, variableId);
  const entry = detail.getByRole('region', { name: '游戏画面', exact: true });
  const target = entry.getByRole('button', { name: action, exact: true });
  await expect(target).toBeEnabled();
  if (shot) {
    await entry.scrollIntoViewIfNeeded();
    await expect(entry).toBeInViewport({ ratio: .98 });
    await context.assertNoHorizontalOverflow(shot, entry);
    await context.capture(shot);
  }
  await target.click();
  await expect(canvas(context.page)).toBeVisible();
}

async function inspectSelection(page: Page, target: { pageId: string; rootId: string; memberId: string }) {
  const workspace = canvas(page);
  await expect(workspace).toHaveAttribute('data-runtime-page', target.pageId);
  await expect(workspace.locator(`[data-hierarchy-id="${target.rootId}"]`)).toHaveAttribute('aria-selected', 'true');
  const card = workspace.locator(`[data-ui-object-component="${target.memberId}"]`);
  await expect(card).toHaveAttribute('data-ui-member-focused', 'true');
  return { card, component: workspace.locator(`.ui-component[data-component-id="${target.memberId}"]`) };
}

async function inspectHud(page: Page, target: ReturnType<typeof savedHud>, text: RegExp) {
  const { card, component } = await inspectSelection(page, target);
  const content = component.locator('.ui-text-content');
  await expect(content).toHaveText(text);
  await expect(content).toBeInViewport();
  const size = card.getByRole('spinbutton', { name: '字号', exact: true });
  await expect(size).toBeEditable();
  await size.scrollIntoViewIfNeeded();
  await expect(size).toBeInViewport();
  return size;
}

async function inspectFill(track: Locator, fill: Locator, ratio: number) {
  await expect(track).toBeInViewport({ ratio: .98 });
  await expect(fill).toBeVisible();
  await expect(fill).toBeInViewport({ ratio: .98 });
  await expect.poll(async () => {
    const [bar, filled] = await Promise.all([track.boundingBox(), fill.boundingBox()]);
    return bar && filled ? filled.width / bar.width : 0;
  }).toBeCloseTo(ratio, 2);
}

async function inspectProgress(page: Page, target: ReturnType<typeof savedProgress>) {
  const { component } = await inspectSelection(page, target);
  const track = component.locator('.ui-progress-preview');
  await inspectFill(track, track.locator(':scope > span'), target.ratio);
}

async function save(context: DesktopAcceptanceContext, initial: Project) {
  await expect(workbenchSaveState(context.page)).toHaveAttribute('data-unsaved', 'true');
  const saved = await context.save();
  assert.equal(saved.id, initial.id);
  assert.deepEqual(validateProject(saved).filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(saved.variables, initial.variables);
  assert.deepEqual(saved.ui.customPages.filter(item => item.id !== saved.gameRuntime?.pageId), initial.ui.customPages);
  return saved;
}

async function inspectStoryHud(context: DesktopAcceptanceContext, project: Project, lineId: string, amount: number, shot?: string, progressId?: string, maximum = 60) {
  const { page } = context;
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage);
  await page.locator(`#line-${lineId} .dialogue-input`).click();
  const preview = storySidePreview(page);
  await expect(preview).toHaveAttribute('data-preview-key', `${passage.id}/${lineId}`);
  const layer = preview.locator('[aria-label="常驻画布预览"]');
  const items = layer.locator('[data-hud-id]');
  await expect(items).toHaveCount(progressId ? 4 : 3);
  for (const [variableId, text] of [[coins, `金币　${amount}枚`], [lantern, '提灯　关闭'], [port, '目的地　月湾港']] as const) {
    const { memberId } = savedHud(project, variableId);
    const item = layer.locator(`[data-hud-id="${memberId}"]`);
    await expect(item).toHaveJSProperty('textContent', text);
    await expect(item).toBeVisible();
    await expect(item).toBeInViewport({ ratio: .98 });
  }
  if (progressId) {
    const track = layer.locator(`[data-hud-id="${progressId}"]`);
    await inspectFill(track, track.locator('[data-hud-fill]'), amount / maximum);
  }
  const boxes = await items.evaluateAll(elements => elements.map(element => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    const fill = element.querySelector('[data-hud-fill]');
    return { text: fill ? '金币进度条' : element.textContent, left, right, top, bottom, opacity: Number(getComputedStyle(element).opacity),
      ratio: fill ? fill.getBoundingClientRect().width / (right - left) : undefined,
      clipped: element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1 };
  }));
  for (const [index, box] of boxes.entries()) {
    assert.ok(box.opacity > 0 && !box.clipped, `常驻预览不可见或被裁切：${box.text}`);
    for (const other of boxes.slice(index + 1)) {
      assert.ok(box.right <= other.left || other.right <= box.left || box.bottom <= other.top || other.bottom <= box.top,
        `常驻画布预览重叠：${box.text}、${other.text}`);
    }
  }
  if (shot) {
    context.evidence[shot] = boxes;
    await context.capture(shot);
  }
}

async function setStoryCoins(page: Page) {
  const row = page.locator('#line-hud_pay');
  await row.locator('.dialogue-input').click();
  await row.getByRole('button', { name: '为第2行添加效果', exact: true }).click();
  await row.getByRole('menuitem', { name: '本句演出', exact: true }).click();
  const sheet = lineSheetPreview(page);
  await sheet.getByRole('button', { name: '＋ 新建本句演出', exact: true }).click();
  const panel = sheet.getByRole('region', { name: '本句演出时间轴', exact: true });
  await panel.getByRole('button', { name: '触发点', exact: true }).click();
  await panel.getByRole('button', { name: '修改作品参数', exact: true }).click();
  await panel.getByLabel('指令作品参数', { exact: true }).selectOption(coins);
  await panel.getByLabel('参数修改方式', { exact: true }).selectOption('set');
  const amount = panel.getByLabel('指令参数值', { exact: true });
  await amount.fill('24');
  await amount.press('Tab');
  await expect(amount).toHaveValue('24');
  await closeLineSheet(page);
}

async function checkProgress(context: DesktopAcceptanceContext, initial: Project, theme: DesktopAcceptanceTheme) {
  const { page } = context;
  if (theme === 'codexLight') await context.setWindowWidth(1060);
  const before = await context.read();
  const text = savedHud(before, coins);
  await context.check('百分比按 0～1 单独添加进度条，撤销后保留原有文字', async () => {
    for (const id of [lantern, port, 'hud_local', 'hud_asset']) {
      const detail = await selectParameter(page, id);
      await expect(detail.locator('[data-parameter-progress-action]')).toHaveCount(0);
    }
    const detail = await selectParameter(page, percent);
    const range = detail.locator('.parameter-progress-range');
    await expect(range.locator('summary')).toHaveText('范围 0～1 · 初始进度 36%');
    await expect(range).toHaveJSProperty('open', false);
    await range.locator('summary').click();
    await expect(range.getByLabel('进度条最小值')).toHaveValue('0');
    await expect(range.getByLabel('进度条最大值')).toHaveValue('1');
    await expect(detail.getByRole('button', { name: '显示在游戏画面', exact: true })).toBeEnabled();
    await range.scrollIntoViewIfNeeded();
    await context.capture('08-百分比默认范围');
    await detail.getByRole('button', { name: '添加进度条', exact: true }).click();
    const saved = await save(context, initial);
    const added = savedProgress(saved, percent, 1, .36);
    assert.equal(parameterHudPlacement(saved, percent).memberId, undefined);
    await inspectProgress(page, added);
    await button(page, '撤销').click();
    const undone = await save(context, initial);
    assert.deepEqual(undone.ui, before.ui);
    assert.deepEqual(undone.gameRuntime, before.gameRuntime);
  });

  await context.check('金币默认 36%，拒绝空缺、相等和倒置范围，改为 0～60 后显示 60%', async () => {
    const detail = await selectParameter(page, coins);
    const entry = detail.getByRole('region', { name: '游戏画面', exact: true });
    const add = entry.getByRole('button', { name: '添加进度条', exact: true });
    const summary = entry.locator('.parameter-progress-range > summary');
    await expect(summary).toHaveText('范围 0～100枚 · 初始进度 36%');
    await expect(add).toBeEnabled();
    await summary.click();
    const min = entry.getByLabel('进度条最小值', { exact: true });
    const max = entry.getByLabel('进度条最大值', { exact: true });
    await expect(min).toHaveValue('0');
    await expect(max).toHaveValue('100');
    for (const value of ['', '100', '101']) {
      await min.fill(value);
      await expect(add).toBeDisabled();
      await expect(entry.getByRole('alert')).toBeVisible();
      await expect(entry.getByRole('button', { name: '定位到常驻画布', exact: true })).toBeEnabled();
    }
    await entry.scrollIntoViewIfNeeded();
    await context.assertNoHorizontalOverflow('无效进度条范围', entry);
    await context.capture('09-无效范围');
    await min.fill('0');
    await max.fill('60');
    await max.press('Tab');
    await expect(summary).toHaveText('范围 0～60枚 · 初始进度 60%');
    await expect(entry.getByRole('alert')).toHaveCount(0);
    await expect(add).toBeEnabled();
    await expectWorkbenchSaved(page);
    await expect(button(page, '撤销')).toBeDisabled();
    await entry.scrollIntoViewIfNeeded();
    await context.assertNoHorizontalOverflow('自定义进度条范围', entry);
    await context.capture('10-金币自定义范围');
    await add.click();
    const saved = await save(context, initial);
    const added = savedProgress(saved, coins, 60, .6);
    assert.deepEqual(savedHud(saved, coins), text);
    assert.equal(added.pageId, text.pageId);
    assert.notEqual(added.rootId, text.rootId);
    assert.notEqual(added.memberId, text.memberId);
    await inspectProgress(page, added);
    await context.capture('11-选中金币进度条');
  });

  const created = savedProgress(await context.read(), coins, 60, .6);
  await context.check('单步撤销只移除进度条，重做并读盘核对绑定和对象编号', async () => {
    await button(page, '撤销').click();
    const undone = await save(context, initial);
    assert.equal(parameterProgressPlacement(undone, coins).memberId, undefined);
    assert.deepEqual(undone.ui, before.ui);
    assert.deepEqual(undone.gameRuntime, before.gameRuntime);
    await button(page, '重做').click();
    const restored = await save(context, initial);
    assert.deepEqual(savedProgress(restored, coins, 60, .6), created);
    assert.deepEqual(savedHud(restored, coins), text);
  });

  await context.check('剧本写参后金币由 36 变为 24，进度条从 60% 变为 40%，回看首句恢复', async () => {
    const saved = await context.read();
    await openStoryMode(page, 'script');
    await inspectStoryHud(context, saved, 'hud_before', 36, '12-金币36进度60', created.memberId);
    await inspectStoryHud(context, saved, 'hud_after', 24, '13-金币24进度40', created.memberId);
    await inspectStoryHud(context, saved, 'hud_before', 36, undefined, created.memberId);
    await expectWorkbenchSaved(page);
  });

  await context.check('重开后分别定位金币文字和进度条，保留自定义范围且不新增历史', async () => {
    const saved = await context.read();
    await context.reopen();
    const reopened = context.page;
    await expect(reopened.locator('html')).toHaveAttribute('data-editor-theme', theme);
    if (theme === 'codexLight') await context.setWindowWidth(1060);
    await openHud(context, coins, '定位到常驻画布');
    const size = await inspectHud(reopened, text, /金币\s*36枚/u);
    await expect(size).toHaveValue('30');
    const detail = await selectParameter(reopened, coins);
    const entry = detail.getByRole('region', { name: '游戏画面', exact: true });
    const locate = entry.getByRole('button', { name: '定位到进度条', exact: true });
    await expect(locate).toHaveAccessibleDescription(/范围 0～60枚/u);
    await expect(entry.getByRole('button', { name: '定位到常驻画布', exact: true })).toBeEnabled();
    await expect(entry.locator('.parameter-progress-range')).toHaveJSProperty('open', false);
    await entry.scrollIntoViewIfNeeded();
    await context.assertNoHorizontalOverflow('文字和进度条定位入口', entry);
    await context.capture('14-文字和进度条定位入口');
    await locate.click();
    await inspectProgress(reopened, created);
    await expectWorkbenchSaved(reopened);
    await expect(button(reopened, '撤销')).toBeDisabled();
    await context.capture('15-重开定位到进度条');
    await openStoryMode(reopened, 'script');
    await inspectStoryHud(context, saved, 'hud_after', 24, undefined, created.memberId);
    await expectWorkbenchSaved(reopened);
    assert.deepEqual(await context.read(), saved);
  });

  await context.check('原地修改上限，取消和无效输入不写入，撤销时清除未应用的草稿', async () => {
    const reopened = context.page;
    const detail = await selectParameter(reopened, coins);
    const entry = detail.getByRole('region', { name: '游戏画面', exact: true });
    const summary = entry.locator('.parameter-progress-range > summary');
    const apply = entry.getByRole('button', { name: '应用范围', exact: true });
    const cancel = entry.getByRole('button', { name: '取消修改', exact: true });
    const maximum = entry.getByLabel('进度条最大值', { exact: true });
    await summary.click();
    await expect(maximum).toHaveValue('60');
    await expect(apply).toBeDisabled();
    await maximum.fill('0');
    await expect(apply).toBeDisabled();
    await expect(entry.getByRole('alert')).toHaveText('最大值应大于最小值。');
    await expect(entry.getByRole('button', { name: '定位到进度条', exact: true })).toBeEnabled();
    await cancel.click();
    await expect(maximum).toHaveValue('60');
    await expect(cancel).toBeDisabled();
    await maximum.fill('120');
    await expect(summary).toHaveText('范围 0～120枚 · 初始进度 30% · 未应用');
    await expectWorkbenchSaved(reopened);
    await expect(button(reopened, '撤销')).toBeDisabled();
    await entry.scrollIntoViewIfNeeded();
    await context.assertNoHorizontalOverflow('已创建进度条的范围修改', entry);
    await context.capture('16-调整上限为120');
    await apply.click();
    const changed = await save(context, initial);
    const edited = savedProgress(changed, coins, 120, .3);
    assert.equal(edited.rootId, created.rootId);
    assert.equal(edited.memberId, created.memberId);
    assert.deepEqual(edited.member.style, created.member.style);
    assert.deepEqual(savedHud(changed, coins), text);
    await expect(summary).toHaveText('范围 0～120枚 · 初始进度 30%');
    await summary.click();
    await maximum.fill('90');
    await expect(summary).toContainText('未应用');
    await button(reopened, '撤销').click();
    await expect(summary).toHaveText('范围 0～60枚 · 初始进度 60%');
    const undone = await save(context, initial);
    assert.deepEqual(savedProgress(undone, coins, 60, .6), created);
    await button(reopened, '重做').click();
    const restored = await save(context, initial);
    assert.deepEqual(restored.ui, changed.ui);
    await expect(summary).toHaveText('范围 0～120枚 · 初始进度 30%');
  });

  await context.check('保存重开后，金币 24 枚按新上限 120 显示 20%', async () => {
    const saved = await context.read();
    await context.reopen();
    if (theme === 'codexLight') await context.setWindowWidth(1060);
    const detail = await selectParameter(context.page, coins);
    await expect(detail.locator('.parameter-progress-range > summary')).toHaveText('范围 0～120枚 · 初始进度 30%');
    await detail.getByRole('button', { name: '定位到进度条', exact: true }).click();
    await inspectProgress(context.page, savedProgress(saved, coins, 120, .3));
    await openStoryMode(context.page, 'script');
    await inspectStoryHud(context, saved, 'hud_after', 24, '17-上限120金币24进度20', created.memberId, 120);
    await expectWorkbenchSaved(context.page);
    assert.deepEqual(await context.read(), saved);
  });

  await context.check('文字和进度条分别跟随提灯关闭和开启，支持解除、撤销及重开', async () => {
    const current = context.page;
    const detail = await selectParameter(current, coins);
    const entry = detail.getByRole('region', { name: '游戏画面', exact: true });
    const labelGate = entry.getByRole('combobox', { name: '文字显示条件', exact: true });
    const barGate = entry.getByRole('combobox', { name: '进度条显示条件', exact: true });
    await expect(labelGate.locator('option')).toHaveText(['无条件', '提灯开启时', '提灯关闭时']);
    await labelGate.selectOption({ label: '提灯关闭时' });
    await barGate.selectOption({ label: '提灯开启时' });
    const gated = await save(context, initial);
    const expected = { kind: 'compare', variableId: lantern, operator: 'eq' };
    assert.deepEqual(savedHud(gated, coins).member.visibleWhen, { ...expected, value: false });
    assert.deepEqual(savedProgress(gated, coins, 120, .3).member.visibleWhen, { ...expected, value: true });
    await entry.scrollIntoViewIfNeeded();
    await context.assertNoHorizontalOverflow('文字和进度条显示条件', entry);
    await context.capture('18-独立显示条件');
    await barGate.selectOption({ label: '无条件' });
    const cleared = await save(context, initial);
    assert.equal(savedProgress(cleared, coins, 120, .3).member.visibleWhen, undefined);
    assert.deepEqual(savedHud(cleared, coins), savedHud(gated, coins));
    await button(current, '撤销').click();
    assert.deepEqual((await save(context, initial)).ui, gated.ui);
    await context.reopen();
    if (theme === 'codexLight') await context.setWindowWidth(1060);
    const reopened = context.page;
    await openStoryMode(reopened, 'script');
    const passage = gated.nodes.find(node => node.kind === 'passage');
    assert.ok(passage);
    const preview = storySidePreview(reopened);
    const layer = preview.locator('[aria-label="常驻画布预览"]');
    const label = layer.locator(`[data-hud-id="${text.memberId}"]`);
    const bar = layer.locator(`[data-hud-id="${created.memberId}"]`);
    const tools = preview.getByRole('region', { name: '本句快捷操作' });
    const inspector = tools.getByRole('region', { name: '本句常驻控件' });
    const toggle = tools.getByRole('button', { name: '常驻画布', exact: true });
    const onlyHidden = inspector.getByRole('checkbox', { name: '只看隐藏' });
    for (const [index, lit] of [false, true, false].entries()) {
      const lineId = lit ? 'hud_lit' : 'hud_after';
      await reopened.locator(`#line-${lineId} .dialogue-input`).click();
      await expect(preview).toHaveAttribute('data-preview-key', `${passage.id}/${lineId}`);
      await expect(layer.locator(`[data-hud-id="${savedHud(gated, lantern).memberId}"]`)).toHaveText(lit ? '提灯　开启' : '提灯　关闭');
      await expect(label).toHaveCount(lit ? 0 : 1);
      await expect(bar).toHaveCount(lit ? 1 : 0);
      if (lit) {
        await inspectFill(bar, bar.locator('[data-hud-fill]'), .2);
        await context.capture('19-提灯开启时只显示进度条');
      } else await expect(label).toHaveText('金币　24枚');
      if (index === 0) {
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await toggle.press('Enter');
        await expect(inspector.locator('[data-hud-member][data-visible=true]')).toHaveCount(await layer.locator('[data-hud-id]').count());
        await onlyHidden.check();
      }
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(onlyHidden).toBeChecked();
      const hidden = inspector.locator('[data-hud-member]');
      await expect(hidden).toHaveCount(1);
      await expect(hidden).toHaveAttribute('data-hud-member', lit ? text.memberId : created.memberId);
      await expect(hidden).toHaveAttribute('data-visible', 'false');
      await expect(hidden).toContainText(lit ? '需要「提灯」关闭，当前开启' : '需要「提灯」开启，当前关闭');
      await hidden.scrollIntoViewIfNeeded();
      await context.assertNoHorizontalOverflow('本句常驻控件', tools);
      if (lit) await context.capture('20-本句隐藏的金币文字');
    }
    await expectWorkbenchSaved(reopened);
    await inspector.locator('[data-hud-member]').press('Enter');
    await inspectSelection(reopened, savedProgress(gated, coins, 120, .3));
    await expectWorkbenchSaved(reopened);
    assert.deepEqual((await context.read()).ui, gated.ui);
  });
}

function hudAcceptance(theme: DesktopAcceptanceTheme): DesktopAcceptanceModule {
  return {
    fixture: ({ name }) => fixture(name),
    async run(context) {
      const { page } = context;
      const initial = await context.read();
      assert.equal(initial.gameRuntime, undefined);
      await context.setTheme(theme);
      if (theme === 'codexLight') await context.setWindowWidth(1060);
      await context.check('仅普通参数提供入口，首次创建并选中常驻文字', async () => {
        for (const id of ['hud_local', 'hud_asset']) {
          const detail = await selectParameter(page, id);
          await expect(detail.locator('[data-parameter-hud-action]')).toHaveCount(0);
        }
        await expect(page.locator('[data-parameter-id="hud_source"]')).toHaveCount(0);
        await expectWorkbenchSaved(page);
        await openHud(context, coins, '显示在游戏画面', '01-参数入口');
        const created = savedHud(await save(context, initial), coins);
        await inspectHud(page, created, /金币\s*36枚/u);
        await context.capture('02-新建并选中文字');
      });

      const created = savedHud(await context.read(), coins);
      await context.check('单步撤销首次创建，读盘核对画布移除，重做恢复原对象', async () => {
        await button(page, '撤销').click();
        await expect(canvas(page)).toHaveCount(0);
        const undone = await save(context, initial);
        assert.deepEqual(undone.gameRuntime, initial.gameRuntime);
        assert.deepEqual(undone.ui, initial.ui);
        await button(page, '重做').click();
        await inspectHud(page, created, /金币\s*36枚/u);
        assert.deepEqual(savedHud(await save(context, initial), coins), created);
      });

      await context.check('编辑字号，重新定位无修改，撤销和重做仍指向字号', async () => {
        const size = await inspectHud(page, created, /金币\s*36枚/u);
        const original = await size.inputValue();
        assert.notEqual(original, '30');
        await size.fill('30');
        await size.press('Tab');
        const edited = savedHud(await save(context, initial), coins);
        assert.equal(edited.member.style?.fontSize, 30);
        assert.equal(edited.memberId, created.memberId);
        await openHud(context, coins, '定位到常驻画布', '03-已有文字入口');
        const located = await inspectHud(page, created, /金币\s*36枚/u);
        await expect(located).toHaveValue('30');
        await expectWorkbenchSaved(page);
        await button(page, '撤销').click();
        await expect(located).toHaveValue(original);
        await button(page, '重做').click();
        await expect(located).toHaveValue('30');
        await expectWorkbenchSaved(page);
      });

      await context.check('更改参数初始值，画布文字随之更新，撤销后恢复', async () => {
        const detail = await selectParameter(page, coins);
        const value = detail.getByRole('spinbutton', { name: '初始值', exact: true });
        await value.fill('57');
        await value.press('Tab');
        await openHud(context, coins, '定位到常驻画布');
        await inspectHud(page, created, /金币\s*57枚/u);
        await button(page, '撤销').click();
        await inspectHud(page, created, /金币\s*36枚/u);
        await expectWorkbenchSaved(page);
      });

      await context.check('开关与文字复用常驻画布，保持原有绑定和样式', async () => {
        for (const [variableId, text] of [[lantern, /提灯\s*关闭/u], [port, /目的地\s*月湾港/u]] as const) {
          await openHud(context, variableId, '显示在游戏画面');
          const saved = await save(context, initial);
          const added = savedHud(saved, variableId);
          assert.equal(added.pageId, created.pageId);
          assert.notEqual(added.rootId, created.rootId);
          assert.equal(savedHud(saved, coins).member.style?.fontSize, 30);
          await inspectHud(page, added, text);
        }
        await context.capture('04-三种参数同屏');
      });

      await context.check('返回剧本核对三项常驻文字，写参后下一句更新，回看首句恢复', async () => {
        const before = await context.read();
        await openStoryMode(page, 'script');
        await inspectStoryHud(context, before, 'hud_before', 36, '05-剧本三项常驻文字');
        await inspectStoryHud(context, before, 'hud_after', 36);
        await expectWorkbenchSaved(page);
        await setStoryCoins(page);
        const saved = await save(context, initial);
        const passage = saved.nodes.find(node => node.kind === 'passage');
        const sheet = passage?.lines.find(line => line.id === 'hud_pay')?.actions.find(action => action.kind === 'linePerformance');
        assert.ok(sheet);
        assert.deepEqual(sheet.cues.map(cue => cue.action.kind === 'storyCue' && cue.action.command), [
          { operation: 'set', variableId: coins, mode: 'set', value: 24 },
        ]);
        assert.deepEqual(saved.ui, before.ui);
        await inspectStoryHud(context, saved, 'hud_after', 24, '06-写参后下一句');
        await inspectStoryHud(context, saved, 'hud_before', 36);
        await expectWorkbenchSaved(page);
      });

      await context.check('重开隔离工程并从多个对象中定位原文字', async () => {
        const saved = await context.read();
        const targets = [coins, lantern, port].map(id => savedHud(saved, id));
        assert.equal(new Set(targets.map(target => target.rootId)).size, 3);
        await context.reopen();
        await expect(context.page.locator('html')).toHaveAttribute('data-editor-theme', theme);
        await openHud(context, coins, '定位到常驻画布');
        const size = await inspectHud(context.page, created, /金币\s*36枚/u);
        await expect(size).toHaveValue('30');
        await expectWorkbenchSaved(context.page);
        await expect(button(context.page, '撤销')).toBeDisabled();
        await context.capture('07-重开定位与字号');
        await openStoryMode(context.page, 'script');
        await inspectStoryHud(context, saved, 'hud_after', 24);
        await expectWorkbenchSaved(context.page);
        assert.deepEqual(await context.read(), saved);
      });
      await checkProgress(context, initial, theme);
    },
  };
}

const blankAcceptance: DesktopAcceptanceModule = {
  fixture: ({ name }) => fixture(name),
  async run(context) {
    const { page } = context;
    const initial = await context.read();
    assert.equal(initial.gameRuntime, undefined);
    async function openSetup() {
      const { page } = context;
      const preview = storySidePreview(page);
      const inspector = preview.getByRole('region', { name: '本句常驻控件' });
      await openStoryMode(page, 'script');
      await page.locator('#line-hud_before .dialogue-input').click();
      if (!await inspector.isVisible()) await preview.getByRole('button', { name: '常驻画布', exact: true }).click();
      await expect(inspector).toContainText('显示在游戏画面');
      await expectWorkbenchSaved(page);
      return inspector;
    }
    await context.check('空作品可查看引导、进入参数集，尚未创建画布', async () => {
      await context.setTheme('codexLight');
      await context.setWindowWidth(1060);
      const inspector = await openSetup();
      await inspector.scrollIntoViewIfNeeded();
      await context.assertNoHorizontalOverflow('常驻画布引导', inspector);
      await context.capture('01-空画布引导');
      await inspector.getByRole('button', { name: '打开参数集' }).click();
      await expect(page.locator('.parameter-sets-workspace')).toBeVisible();
      await expectWorkbenchSaved(page);
      assert.deepEqual(await context.read(), initial);
    });
    await context.check('明确新建后打开画布，撤销、重做和重开均保留预期数据', async () => {
      const inspector = await openSetup();
      await inspector.getByRole('button', { name: '新建空白画布' }).click();
      await expect(canvas(page)).toBeVisible();
      const saved = await save(context, initial);
      const created = gameRuntimeVisualPage(saved)!;
      assert.deepEqual(created.components, []);
      assert.deepEqual(saved.gameRuntime?.objects, []);
      await button(page, '撤销').click();
      await expect(canvas(page)).toHaveCount(0);
      const undone = await save(context, initial);
      assert.deepEqual(undone.gameRuntime, initial.gameRuntime);
      assert.deepEqual(undone.ui, initial.ui);
      await button(page, '重做').click();
      assert.deepEqual(gameRuntimeVisualPage(await save(context, initial)), created);
      await context.reopen();
      const reopened = await openSetup();
      await reopened.getByRole('button', { name: '编辑画布' }).click();
      await expect(canvas(context.page)).toHaveAttribute('data-runtime-page', created.id);
      await expectWorkbenchSaved(context.page);
    });
  },
};

const buttonAcceptance: DesktopAcceptanceModule = {
  async fixture({ name, projectFile }) {
    const project = fixture(name);
    for (const id of ['hud_unlit', 'hud_beacon']) {
      const file = 'assets/' + id + '.png';
      const destination = path.join(path.dirname(projectFile), file);
      await mkdir(path.dirname(destination), { recursive: true });
      await writeFile(destination, uiImageFixturePng(id === 'hud_beacon'));
      project.assets.push({ id, path: file, kind: 'image', name: id === 'hud_beacon' ? '亮灯' : '熄灯', width: 64, height: 32 });
    }
    const { root } = addGameRuntimeUiObject(project, '航线操作区');
    const hud = gameRuntimeVisualPage(project)!;
    Object.assign(root, { x: .7, y: .22, width: .45, height: .2 });
    root.layout = { version: 1, pivotX: .5, pivotY: .5, rotation: -12, scaleX: .85, scaleY: 1.1 };
    const target = insertUiObject(project, hud.id, 'button', {
      parentId: root.id, x: .1, y: .125, width: .8, height: .75, text: '航线设置', action: 'preferences', skin: { hideText: true },
      selectedWhen: { kind: 'compare', variableId: lantern, operator: 'eq', value: true },
      style: { background: '#214b68', selectedBackground: '#157458', radius: 14, borderWidth: 2, borderColor: '#ebf6ff' },
    });
    addUiObjectComponent(project, hud.id, target.id, 'image', {
      assetId: 'hud_unlit', imageMode: 'image', skin: { selected: 'hud_beacon' }, style: { imageFit: 'contain' },
      region: { mode: 'custom', x: .06, y: .2, width: .27, height: .6 },
    });
    addUiObjectComponent(project, hud.id, target.id, 'text', {
      propertyControls: { text: { mode: 'follow', parameterId: port } },
      region: { mode: 'custom', x: .35, y: .2, width: .6, height: .65 },
      style: { align: 'center', fontSize: 44, textColor: '#ffffff', selectedTextColor: '#ffe48f' },
    });
    insertUiObject(project, hud.id, 'button', {
      x: .57, y: .43, width: .26, height: .1, text: '航海日志', action: 'history',
      propertyControls: { visible: { mode: 'follow', parameterId: lantern } },
      visibleWhen: { kind: 'compare', variableId: coins, operator: 'gte', value: 30 },
    });
    const stopped = addGameRuntimeUiObject(project, '停用的操作区');
    stopped.object.enabled = false;
    stopped.root.propertyControls = { active: { mode: 'follow', parameterId: lantern } };
    insertUiObject(project, hud.id, 'button', { parentId: stopped.root.id, text: '停用的读档按钮', action: 'load' });
    createParameterHud(project, lantern);
    createParameterProgress(project, coins, { min: 0, max: 60 });
    const saved = projectSchema.parse(project);
    assert.deepEqual(validateProject(saved).filter(issue => issue.severity === 'error'), []);
    return saved;
  },
  async run(context) {
    const { page } = context;
    const saved = await context.read();
    const hud = gameRuntimeVisualPage(saved)!;
    const passage = saved.nodes.find(node => node.kind === 'passage');
    assert.ok(passage);
    const frames = resolveUiLayout(hud.components, saved);
    const control = hud.components.find(item => item.kind === 'button' && item.action === 'preferences')!;
    const icon = hud.components.find(item => item.objectId === control.objectId && item.kind === 'image')!;
    const title = hud.components.find(item => item.objectId === control.objectId && item.kind === 'text')!;
    const history = hud.components.find(item => item.action === 'history')!;
    const stopped = hud.components.find(item => item.action === 'load')!;
    const preview = storySidePreview(page);
    const layer = preview.locator('[aria-label="常驻画布预览"]');
    const member = (id: string) => layer.locator(`[data-hud-id="${id}"]`);
    await context.setTheme('codexDark');
    await openStoryMode(page, 'script');
    for (const [lineId, lit, shot] of [
      ['hud_after', false, '01-熄灯与旋转图文按钮'], ['hud_lit', true, '02-点灯后选中与显示日志'], ['hud_before', false, '03-回看恢复'],
    ] as const) {
      await context.check(shot, async () => {
        if (lit) {
          await context.setTheme('codexLight');
          await context.setWindowWidth(1060);
        }
        await page.locator(`#line-${lineId} .dialogue-input`).click();
        await expect(preview).toHaveAttribute('data-preview-key', `${passage.id}/${lineId}`);
        await expect(member(savedHud(saved, lantern).memberId)).toHaveText(lit ? '提灯　开启' : '提灯　关闭');
        await expect(layer.locator('[data-hud-id]')).toHaveCount(lit ? 6 : 5);
        const bar = member(savedProgress(saved, coins, 60, .6).memberId);
        await inspectFill(bar, bar.locator('[data-hud-fill]'), .6);
        await expect(member(stopped.id)).toHaveCount(0);
        await expect(member(history.id)).toHaveCount(lit ? 1 : 0);
        if (lit) await expect(member(history.id)).toHaveText('航海日志');
        await expect(member(title.id)).toHaveText('月湾港');
        await expect(member(title.id)).toHaveCSS('color', lit ? 'rgb(255, 228, 143)' : 'rgb(255, 255, 255)');
        await expect(member(control.id)).toHaveText('');
        await expect(member(control.id)).toHaveCSS('background-color', lit ? 'rgb(21, 116, 88)' : 'rgb(33, 75, 104)');
        const image = member(icon.id).locator('svg.ui-image-surface');
        await expect(image).toHaveAttribute('data-ui-image-source', lit ? 'hud_beacon' : 'hud_unlit');
        await expect(image).toBeVisible();
        await expect(layer).toHaveJSProperty('inert', true);
        await expect(layer.locator('button, [role="button"], [tabindex], [contenteditable]')).toHaveCount(0);
        const viewport = await layer.boundingBox();
        assert.ok(viewport && viewport.width > 0);
        const scale = viewport.width / saved.width;
        for (const { id } of [control, icon, title]) {
          const part = member(id);
          await expect(part).toHaveAttribute('data-preview-state', lit ? 'selected' : 'idle');
          await expect(part).toBeInViewport({ ratio: .98 });
          const box = await part.boundingBox();
          const expected = frames.get(id)!.bounds;
          assert.ok(box && Math.abs(box.x - viewport.x - expected.x * scale) < 1 && Math.abs(box.y - viewport.y - expected.y * scale) < 1
            && Math.abs(box.width - expected.width * scale) < 1 && Math.abs(box.height - expected.height * scale) < 1, '常驻图文的位置或缩放与画布不一致');
          assert.equal(await part.evaluate(element => {
            const bounds = element.getBoundingClientRect();
            const hit = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
            return !!hit?.closest('.preview-stage-viewport') && !hit.closest('[aria-label="常驻画布预览"]');
          }), true, '预览装饰不能拦截舞台点击');
        }
        const target = await image.boundingBox();
        assert.ok(target);
        await page.mouse.click(target.x + target.width / 2, target.y + target.height / 2);
        await expect(member(control.id)).toHaveAttribute('data-preview-state', lit ? 'selected' : 'idle');
        await expectWorkbenchSaved(page);
        await context.capture(shot);
      });
    }
    await context.check('隐藏的交互组件说明关联开关与父级停用，点击定位到原成员', async () => {
      await page.locator('#line-hud_before .dialogue-input').click();
      const toggle = preview.getByRole('button', { name: '常驻画布', exact: true });
      await toggle.click();
      const inspector = preview.getByRole('region', { name: '本句常驻控件' });
      const row = (id: string) => inspector.locator('[data-hud-member="' + id + '"]');
      await expect(inspector).toContainText('显示 5 · 隐藏 2');
      await expect(row(history.id)).toContainText('显示开关「提灯」已关闭');
      await expect(row(stopped.id)).toContainText('「停用的操作区」常驻对象已停用');
      await inspector.getByRole('checkbox', { name: '只看隐藏' }).check();
      await expect(inspector.locator('[data-hud-member]')).toHaveCount(2);
      await row(stopped.id).scrollIntoViewIfNeeded();
      await context.assertNoHorizontalOverflow('隐藏的交互组件', inspector);
      await context.capture('04-隐藏的交互组件');
      await toggle.click();
      await expect(inspector).toHaveCount(0);
      await toggle.click();
      await row(history.id).click();
      await inspectSelection(page, { pageId: hud.id, rootId: history.objectId!, memberId: history.id });
      await expectWorkbenchSaved(page);
    });
    assert.deepEqual(await context.read(), saved);
  },
};

await runDesktopAcceptance({
  artifactFolder: 'parameter-hud', label: '参数显示在游戏画面',
  modules: { dark: hudAcceptance('codexDark'), light: hudAcceptance('codexLight'), buttons: buttonAcceptance, blank: blankAcceptance },
});
