import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { createProject } from '../src/core/model';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { projectToText } from '../src/core/text-script';
import { currentScriptText } from '../src/core/script-text';
import { saveProject, loadProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

assert.ok(!process.env.VNS_INSTALLED_EXE);
const root = path.resolve('.'), baseline = process.argv.includes('--baseline');
const evidence = path.resolve(process.env.VNS_ARTIFACT_ROOT ?? 'artifacts/character-editor-polish-2026-12-01');
const output = path.join(evidence, 'editor', `run-${baseline ? 'before-' : ''}${randomUUID().slice(0, 8)}`);
const fixture = path.join(output, 'fixture'), profile = path.join(output, 'profile'), projectFile = path.join(fixture, 'project.vns.json');
const checks: string[] = [], errors: string[] = [], screenshots: string[] = [];
const report: Record<string, unknown> = { status: 'running', baseline, checks, errors, screenshots };
const project = createProject('角色调色与动画编辑验收');
project.assets.push({ id: 'portrait', name: '合成立绘', kind: 'image', path: 'portrait.png', width: 1200, height: 2000 });
project.characters = Array.from({ length: 80 }, (_, index) => ({
  id: `actor_${index}`, name: index ? `角色 ${index}` : '测试角色', color: '#cc9988', defaultExpressionId: `normal_${index}`,
  expressions: [{ id: `normal_${index}`, name: '通常', assetId: 'portrait' }],
  nonSpeakerAppearance: { mode: 'color' as const, tint: '#6688aacc', opacity: .4 },
  displayPresets: [{ id: 'station', name: '舞台中央', x: .5, y: .9, scale: .3, useDefaultFraming: false }, { id: 'target', name: '目标站位', x: .22, y: .8, scale: 2, useDefaultFraming: false }], defaultDisplayPresetId: 'station',
  ...(index === 0 ? { actorMotions: [{ id: 'sway', phase: 'any' as const, name: '轻轻摇摆', duration: 2, amount: 1, curves: { rotation: [{ at: 0, value: -8, easing: 'linear' as const }, { at: .5, value: 8, easing: 'ease' as const }, { at: 1, value: 0, easing: 'ease' as const }] } }] } : {}),
}));
project.characters[1].actorMotions = [{ id: 'legacy_sway', name: '旧摇摆', phase: 'any', duration: 1, amount: 1, curves: {} }];
project.characters[1].defaultActorMotions = { enter: { id: 'legacy_sway' }, exit: { id: 'legacy_sway' } };
project.characters[2].baseCharacterId = 'actor_1';
project.characters[3].nonSpeakerAppearance = { mode: 'color', tint: '#ffffff', opacity: 1 };
const passage = project.nodes.find(node => node.kind === 'passage')!;
passage.lines = Array.from({ length: 4000 }, (_, index) => ({ id: `line_${index}`, speakerId: `actor_${index % 80}`, text: `第 ${index + 1} 句：灯光落在街道上，我们沿着河岸慢慢向前。`, actions: [] }));
project.scriptText = currentScriptText(projectToText(project));
report.fixture = { characters: 80, lines: 4000, portrait: '1200 × 2000 合成 PNG' };
let app: ElectronApplication | undefined, page: Page | undefined;
const record = (name: string) => { checks.push(name); console.log('通过：' + name); };
const capture = async (name: string) => { await page!.screenshot({ path: path.join(output, name + '.png') }); screenshots.push(name + '.png'); };
const editNumber = async (scope: Locator, name: string, value: string) => { const input = scope.getByRole('spinbutton', { name, exact: true }); await input.fill(value); await input.press('Tab'); };
const save = async () => { await page!.getByRole('button', { name: '保存工程', exact: true }).click(); await expect(page!.locator('.dirty-dot')).toHaveCount(0); return (await loadProject(projectFile)).project; };
const setColor = async (palette: Locator, value: string) => palette.getByLabel('非发言时乘色', { exact: true }).fill(value);
try {
  await fs.mkdir(fixture, { recursive: true });
  const portrait = new PNG({ width: 1200, height: 2000 });
  for (let row = 0; row < 2000; row++) for (let column = 0; column < 1200; column++) {
    const offset = (row * 1200 + column) * 4;
    const head = ((column - 600) / 210) ** 2 + ((row - 340) / 230) ** 2 < 1;
    const body = row > 540 && row < 1950 && Math.abs(column - 600) < 190 + (row - 540) * .19;
    portrait.data[offset] = head ? 235 : 172;
    portrait.data[offset + 1] = head ? 205 : 114;
    portrait.data[offset + 2] = head ? 176 : 102;
    portrait.data[offset + 3] = head || body ? 255 : 0;
  }
  await fs.writeFile(path.join(fixture, 'portrait.png'), PNG.sync.write(portrait));
  await saveProject(projectFile, withAuthorWorkflowFormat(project));
  report.buildHtmlSha256 = createHash('sha256').update(await fs.readFile('dist/index.html')).digest('hex');
  app = await launchDesktopFixture({ root, projectFile, profile });
  page = await app.firstWindow(); page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.message));
  await page.evaluate('globalThis.__name = (target) => target');
  await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 60000 });
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; if (window.isMaximized()) window.unmaximize(); window.setContentSize(1540, 1000); window.focus(); });
  await expect.poll(() => page!.evaluate(() => [window.innerWidth, window.innerHeight])).toEqual([1540, 1000]);
  await page.locator('[data-workspace-tab="characters"]').click();
  await page.locator('.character-item[data-character-id="actor_0"] > button:first-child').click();
  await page.getByRole('tab', { name: '表情', exact: true }).click();
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled();
  const openPalette = async () => { await page!.getByRole('button', { name: '调色', exact: true }).click(); return page!.getByRole('dialog', { name: '非发言立绘调色' }); };
  let palette = await openPalette();
  await expect(palette.getByRole('img')).toBeVisible();
  await palette.getByRole('img').evaluate(image => (image as HTMLImageElement).decode());
  report.colorSamples = await page.evaluate(async () => {
    const dialog = document.querySelector('dialog[open]')!, input = dialog.querySelector<HTMLInputElement>('input[type=color]')!, swatch = document.querySelector('.character-color-swatch > span')!;
    const originalImage = dialog.querySelector('img');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const inputMs: number[] = [], nextFrameMs: number[] = [];
    let swatchUpdates = 0, dirtySamples = 0, replacedImages = 0;
    const observer = new MutationObserver(records => { swatchUpdates += records.length; }); observer.observe(swatch, { attributes: true, attributeFilter: ['style'] });
    for (let sample = 0; sample < 60; sample++) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const begin = performance.now();
      setter.call(input, '#' + (80 + sample * 2).toString(16) + '88aa'); input.dispatchEvent(new Event('input', { bubbles: true }));
      inputMs.push(performance.now() - begin);
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      nextFrameMs.push(performance.now() - begin);
      if (document.querySelector('.dirty-dot')) dirtySamples++;
      if (dialog.querySelector('img') !== originalImage) replacedImages++;
    }
    observer.disconnect();
    return { count: 60, inputMs, nextFrameMs, swatchUpdates, dirtySamples, replacedImages, mechanism: '原生 input 事件逐帧注入，不是操作系统颜色窗口拖动；下一 RAF 是浏览器回调延迟，不代表完整屏幕帧率' };
  });
  if (baseline) {
    await capture('00-before-color');
    await palette.getByRole('button', { name: '完成', exact: true }).click();
    record('旧开发构建同夹具的逐帧调色采样');
  } else {
    const samples = report.colorSamples as { dirtySamples: number; swatchUpdates: number; replacedImages: number };
    assert.equal(samples.dirtySamples, 0); assert.equal(samples.swatchUpdates, 0); assert.equal(samples.replacedImages, 0);
    await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled();
    await palette.getByRole('button', { name: '取消', exact: true }).click();
    await expect(page.locator('.dirty-dot')).toHaveCount(0);
    palette = await openPalette(); await expect(palette.getByLabel('非发言时乘色', { exact: true })).toHaveValue('#6688aa');
    const range = palette.getByLabel('非发言时不透明度');
    await expect(range).toBeVisible(); await range.focus();
    await range.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const rect = await range.boundingBox(); assert.ok(rect);
    await page.mouse.move(rect.x + rect.width * .4, rect.y + rect.height / 2); await page.mouse.down();
    for (let step = 0; step < 24; step++) await page.mouse.move(rect.x + 8 + (rect.width - 16) * step / 24, rect.y + rect.height / 2);
    await page.mouse.up();
    assert.ok(Number(await range.inputValue()) > .85);
    await expect(palette.getByLabel('非发言时立绘预览').locator(':scope > div')).toHaveCSS('opacity', await range.inputValue());
    await expect(page.locator('.dirty-dot')).toHaveCount(0);
    await palette.getByRole('button', { name: '完成', exact: true }).click();
    let saved = await save();
    assert.equal(saved.characters[0].nonSpeakerAppearance?.tint, '#6688aacc');
    assert.ok(saved.characters[0].nonSpeakerAppearance!.opacity! > .85);
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    saved = await save(); assert.equal(saved.characters[0].nonSpeakerAppearance?.opacity, .4);
    record('调色仅局部更新，真实透明度拖动即时预览，一次完成与一次撤销，八位颜色保留');

    palette = await openPalette();
    await setColor(palette, '#ffffff'); await setColor(palette, '#cc8844');
    await palette.getByLabel('非发言时不透明度').focus(); await page.keyboard.press('Home');
    await expect(palette.getByLabel('非发言时立绘预览').locator(':scope > div')).toHaveCSS('opacity', '0');
    await page.keyboard.press('Control+s'); await page.keyboard.press('Control+z'); await page.keyboard.press('F5');
    await expect(palette).toBeVisible(); await expect(page.locator('.dirty-dot')).toHaveCount(0);
    await page.keyboard.press('Escape'); await expect(palette).not.toBeVisible();
    palette = await openPalette(); await expect(palette.getByLabel('非发言时乘色', { exact: true })).toHaveValue('#6688aa');
    await palette.getByRole('button', { name: '完成', exact: true }).click(); await expect(page.locator('.dirty-dot')).toHaveCount(0);
    palette = await openPalette(); await setColor(palette, '#cc8844');
    await palette.getByLabel('非发言时不透明度').focus(); await page.keyboard.press('Home');
    for (let step = 0; step < 70; step++) await page.keyboard.press('ArrowRight');
    await expect(palette.getByLabel('非发言时不透明度')).toHaveValue('0.7');
    await capture('01-local-color-preview'); await palette.getByRole('button', { name: '完成', exact: true }).click();
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    palette = await openPalette(); await expect(palette.getByLabel('非发言时乘色', { exact: true })).toHaveValue('#6688aa'); await expect(palette.getByLabel('非发言时不透明度')).toHaveValue('0.4'); await palette.getByRole('button', { name: '取消', exact: true }).click();
    await page.getByRole('button', { name: '重做', exact: true }).click();
    saved = await save(); assert.deepEqual(saved.characters[0].nonSpeakerAppearance, { mode: 'color', tint: '#cc8844cc', opacity: .7 });
    record('取消、Esc、无变化完成不写工程；快捷键隔离；颜色与透明度一次撤销/重做');

    await page.getByRole('tab', { name: '角色动画', exact: true }).click();
    const panel = page.getByRole('tabpanel', { name: '角色动画', exact: true });
    await expect(panel.getByLabel('默认入场动画', { exact: true })).toHaveCount(0);
    await expect(panel.getByLabel('默认离场动画', { exact: true })).toHaveCount(0);
    await expect(panel.getByText('旧工程自动播放配置', { exact: true })).toHaveCount(0);
    const image = panel.locator('.actor-motion-preview img');
    const xFrames = panel.getByLabel('横向位置关键帧时间轴');
    await editNumber(panel, '播放头（秒）', '0.5'); await editNumber(panel, '横向位置（%）', '65');
    await expect(panel.locator('.actor-motion-lane')).toHaveCount(0);
    await panel.getByRole('button', { name: '展开测试角色关键帧', exact: true }).click();
    await expect(xFrames.locator('.property-frame-marker')).toHaveCount(2);
    await expect(image).toHaveCSS('left', /.+px/);
    const ruler = panel.getByRole('slider', { name: '角色动画时间标尺' });
    await ruler.focus(); await page.keyboard.press('Home'); await expect(panel.getByLabel('播放头（秒）')).toHaveValue('0');
    await panel.getByRole('button', { name: '下一个关键帧', exact: true }).click(); await expect(panel.getByLabel('播放头（秒）')).toHaveValue('0.5');
    await panel.getByRole('button', { name: '添加不透明度当前关键帧', exact: true }).click();
    await expect(panel.getByRole('button', { name: '删除不透明度当前关键帧' })).toHaveAttribute('aria-pressed', 'true');
    await panel.getByRole('button', { name: '删除不透明度当前关键帧' }).click();
    await xFrames.locator('.property-frame-marker').last().click({ button: 'right' }); await page.getByRole('menuitem', { name: '瞬切', exact: true }).click();
    await expect(xFrames.locator('[data-easing="step"]')).toHaveCount(1);
    const allTracksVisible = async () => {
      const lastTrack = await panel.locator('.actor-motion-lane').last().boundingBox();
      const viewport = await page!.evaluate(() => window.innerHeight); assert.ok(lastTrack && lastTrack.y + lastTrack.height < viewport - 70);
      const stage = await panel.locator('.actor-motion-preview').boundingBox();
      assert.ok(stage && stage.height >= 100, '窄窗预览也须保留可操作的画面高度');
      const firstFrame = await xFrames.locator('.property-frame-marker').first().boundingBox();
      const title = await panel.locator('.actor-motion-lane .actor-motion-track-title').first().boundingBox(); assert.ok(firstFrame && title && firstFrame.x >= title.x + title.width);
    };
    await allTracksVisible();
    await capture('02-motion-dark'); record('通用动画无默认入离场入口，定位播放头、数值打帧、菱形增删和右键瞬切');

    await panel.getByLabel('横向位置帧模式', { exact: true }).selectOption('fixed');
    const beforeStation = await save();
    const untouchedRotation = await panel.getByLabel('旋转（°）', { exact: true }).inputValue();
    await panel.getByLabel('导入角色站位', { exact: true }).selectOption('target');
    await expect(panel.getByLabel('横向位置（%）', { exact: true })).toHaveValue('22');
    await expect(panel.getByLabel('纵向位置（%）', { exact: true })).toHaveValue('80');
    await expect(panel.getByLabel('缩放（%）', { exact: true })).toHaveValue('30');
    await expect(panel.getByLabel('旋转（°）', { exact: true })).toHaveValue(untouchedRotation);
    await expect(panel.getByLabel('预览站位', { exact: true })).toHaveValue('default');
    await expect(panel.getByLabel('横向位置帧模式', { exact: true })).toHaveValue('fixed');
    await expect(panel.getByLabel('纵向位置帧模式', { exact: true })).toHaveValue('add');
    await expect(xFrames.locator('.property-frame-marker')).toHaveCount(2);
    saved = await save();
    assert.equal(saved.characters[0].actorMotions![0].curves.x![1].easing, 'step');
    assert.deepEqual(saved.characters[0].displayPresets, beforeStation.characters[0].displayPresets);
    await capture('02a-import-station');
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    saved = await save(); assert.deepEqual(saved.characters[0].actorMotions, beforeStation.characters[0].actorMotions);
    await page.getByRole('button', { name: '重做', exact: true }).click();
    await expect(panel.getByLabel('横向位置（%）', { exact: true })).toHaveValue('22');
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    record('导入站位写当前位置关键帧，保留缩放/旋转/曲线与混合帧模式，一次撤销重做');

    await editNumber(panel, '播放头（秒）', '1');
    await image.scrollIntoViewIfNeeded(); let imageBox = await image.boundingBox(); assert.ok(imageBox);
    const startLeft = await image.evaluate(element => (element as HTMLElement).style.left);
    await page.mouse.move(imageBox.x + imageBox.width / 2, imageBox.y + imageBox.height / 2); await page.mouse.down(); await page.mouse.move(imageBox.x + imageBox.width / 2 + 24, imageBox.y + imageBox.height / 2 - 10, { steps: 8 });
    assert.notEqual(await image.evaluate(element => (element as HTMLElement).style.left), startLeft);
    await page.keyboard.press('Escape'); await page.mouse.up();
    assert.equal(await image.evaluate(element => (element as HTMLElement).style.left), startLeft);
    imageBox = await image.boundingBox(); assert.ok(imageBox);
    await page.mouse.move(imageBox.x + imageBox.width / 2, imageBox.y + imageBox.height / 2); await page.mouse.down(); await page.mouse.move(imageBox.x + imageBox.width / 2 + 24, imageBox.y + imageBox.height / 2, { steps: 8 }); await page.mouse.up();
    await expect(xFrames.locator('.property-frame-marker')).toHaveCount(3);
    await panel.getByRole('button', { name: '跳到动画开头' }).click(); await panel.getByRole('button', { name: '播放角色动画', exact: true }).click();
    await expect.poll(async () => Number(await panel.getByLabel('播放头（秒）').inputValue())).toBeGreaterThan(.05);
    await panel.getByRole('button', { name: '暂停角色动画', exact: true }).click();
    await panel.getByRole('button', { name: '跳到动画结尾' }).click();
    await expect(panel.getByLabel('播放头（秒）')).toHaveValue('2');
    await panel.getByLabel('时间轴缩放').selectOption('4');
    await panel.locator('.actor-motion-scroll').evaluate(element => { element.scrollLeft = 300; });
    const track = await panel.locator('.actor-motion-track-title').first().boundingBox(), bounds = await panel.locator('.actor-motion-scroll').boundingBox(); assert.ok(track && bounds); assert.ok(Math.abs(track.x - bounds.x) <= 1);
    await panel.getByRole('button', { name: '适配整个动画', exact: true }).click();
    await expect.poll(() => panel.locator('.actor-motion-scroll').evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    record('画布拖拽实时更新，Esc 取消与释放打帧，播放/暂停/终点、缩放与固定轨名');

    await page.getByRole('button', { name: '作品设置', exact: true }).click();
    const settings = page.getByRole('dialog', { name: '作品设置', exact: true });
    await settings.getByRole('button', { name: '编辑器外观', exact: true }).click();
    await settings.getByRole('group', { name: '编辑器配色' }).getByRole('button', { name: /^浅色/ }).click();
    await settings.getByRole('button', { name: '关闭作品设置', exact: true }).click();
    await capture('03-motion-light');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 820));
    await expect.poll(() => panel.locator('.actor-motion-library').evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    await allTracksVisible();
    await capture('04-motion-narrow');
    saved = await save(); assert.equal(saved.characters[0].defaultActorMotions, undefined);
    await fs.writeFile(path.join(output, 'saved-project.json'), JSON.stringify(saved, null, 2));
    await page.reload(); await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 60000 });
    await page.locator('[data-workspace-tab="characters"]').click(); await page.locator('.character-item[data-character-id="actor_0"] > button:first-child').click();
    await page.getByRole('tab', { name: '角色动画', exact: true }).click();
    await expect(page.getByLabel('横向位置关键帧时间轴').locator('.property-frame-marker')).toHaveCount(3);
    record('深浅主题与窄窗口无横向溢出，统一保存重开保留动画');

    await page.locator('.character-item[data-character-id="actor_2"] > button:first-child').click();
    await page.getByText('旧工程自动播放配置', { exact: true }).click();
    await page.getByRole('button', { name: '清除旧自动播放', exact: true }).click();
    await expect(page.getByText('旧工程自动播放配置', { exact: true })).toHaveCount(0);
    saved = await save(); assert.deepEqual(saved.characters[2].defaultActorMotions, { enter: false, exit: false });
    assert.deepEqual(saved.characters[1].defaultActorMotions, project.characters[1].defaultActorMotions);
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await expect(page.getByText('旧工程自动播放配置', { exact: true })).toBeVisible();
    await page.locator('.character-item[data-character-id="actor_1"] > button:first-child').click();
    const legacy = page.locator('.actor-motion-extra').filter({ hasText: '旧工程自动播放配置' });
    if (!await legacy.evaluate(element => (element as HTMLDetailsElement).open)) await legacy.locator('summary').click();
    await legacy.getByRole('button', { name: '清除旧自动播放', exact: true }).click();
    saved = await save(); assert.equal(saved.characters[1].defaultActorMotions, undefined);
    await expect(page.getByText('旧工程自动播放配置', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: '撤销', exact: true }).click(); await save();
    record('旧自动播放仅提供清除，独立与继承角色均可撤销且不影响来源角色');

    await page.locator('.character-item[data-character-id="actor_3"] > button:first-child').click();
    await page.getByRole('tab', { name: '表情', exact: true }).click(); palette = await openPalette();
    const unfilteredImage = await palette.getByRole('img').elementHandle(); assert.ok(unfilteredImage);
    await setColor(palette, '#cc8844'); await setColor(palette, '#ffffff');
    assert.ok(await unfilteredImage.evaluate(element => element.isConnected && element === element.closest('dialog')?.querySelector('img')));
    await expect(palette.getByRole('img')).toHaveCSS('filter', 'none');
    await palette.getByRole('button', { name: '取消', exact: true }).click();
    record('白色与乘色切换保留同一图片节点，无变化取消不写入');
  }
  assert.deepEqual(errors, []); report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error);
  if (page) await capture('failure').catch(() => undefined);
} finally {
  if (app) {
    const child = app.process();
    try { await app.close(); } catch (error) { report.status = 'failed'; report.closeError = String(error); }
    report.process = { pid: child.pid, exitCode: child.exitCode, signal: child.signalCode };
    if (child.exitCode !== 0 || child.signalCode !== null) { report.status = 'failed'; report.exitError = '隔离 Electron 未正常退出 0'; }
  }
  await fs.mkdir(output, { recursive: true });
  try {
    const cleanup = await cleanVerificationDirectories(output, ['fixture', 'profile']); report.cleanup = cleanup;
    if (cleanup.errors.length) report.status = 'failed';
  } catch (error) { report.cleanupError = String(error); report.status = 'failed'; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(path.join(output, 'report.json'));
}
if (report.status !== 'passed') process.exitCode = 1;
