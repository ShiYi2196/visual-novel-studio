import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { createProject } from '../src/core/model';
import { initialAudioEdits, renderAudioCopy } from '../src/core/asset-audio-edit';
import type { DesktopAcceptanceModule } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { reviewDialogs } from './lib/review-native-dialog';
import { controlAppearance } from './lib/control-appearance';

const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const fixtureWav = () => renderAudioCopy(Array.from({ length: 2 }, (_, channel) => Float32Array.from({ length: 48000 * 4 }, (_, frame) => .45 * Math.sin(2 * Math.PI * (channel ? 330 : 220) * frame / 48000) * (.6 + .4 * Math.sin(frame / 48000 * Math.PI) ** 2))), 48000, initialAudioEdits(4));
export const audioResourceEditor: DesktopAcceptanceModule = {
  async fixture({ name, projectFile }) {
    const folder = path.join(path.dirname(projectFile), 'assets'); await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(folder, 'audio.wav'), new Uint8Array(fixtureWav().bytes));
    const project = createProject(name); project.assets.push({ id: 'audio_edit_fixture', name: '潮声剪辑练习', kind: 'audio', path: 'assets/audio.wav', category: 'sound' }); return project;
  },
  async run(context) {
    let page = context.page;
    const { check, evidence, capture } = context;
    const saved = await context.read(), originalAsset = saved.assets.find(item => item.id === 'audio_edit_fixture')!;
    const originalFile = path.resolve(path.dirname(context.projectFile), originalAsset.path), originalHash = hash(await fs.readFile(originalFile));
    const dialog = () => page.locator('dialog.resource-preview-dialog');
    const wave = () => dialog().getByRole('group', { name: '音频波形选区' });
    const field = (label: string) => dialog().getByLabel(label, { exact: true });
    const set = async (label: string, value: number) => { await field(label).fill(String(value)); await field(label).press('Enter'); await field(label).blur(); };
    const readRange = async () => ({ start: Number(await wave().getAttribute('data-start')), end: Number(await wave().getAttribute('data-end')) });
    const open = async (target = context.page, key = 'audio_edit_fixture') => {
      page = target;
      if (target === context.page && !await page.locator('.content-browser:visible').isVisible()) await page.locator('[data-workspace-tab="assets"]').click();
      const browser = page.locator('.content-browser:visible');
      await browser.getByLabel('资源显示范围').selectOption('all');
      await browser.locator(`[data-content-key="asset:${key}"]`).dblclick();
      await dialog().getByRole('button', { name: '剪辑与调音', exact: true }).click(); await expect(wave()).toBeVisible();
    };
    const drag = async (edge: 'start' | 'end', seconds: number, release = true) => {
      const bounds = await wave().boundingBox(), handle = await wave().locator(`[data-audio-edge=${edge}]`).boundingBox(); assert.ok(bounds && handle);
      await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2); await page.mouse.down();
      await page.mouse.move(handle.x + handle.width / 2 + bounds.width * seconds / 4, handle.y + handle.height / 2, { steps: 7 });
      if (release) await page.mouse.up();
    };
    const analyzePlayback = async (target: Page) => target.locator('audio[aria-label="音频编辑试听"]').evaluate(async element => {
      const player = element as HTMLAudioElement, bytes = await (await fetch(player.src)).arrayBuffer(), view = new DataView(bytes);
      let peak = 0, sum = 0;
      for (let offset = 44; offset < bytes.byteLength; offset += 2) { const value = view.getInt16(offset, true) / 32768; peak = Math.max(peak, Math.abs(value)); sum += value * value; }
      return { channels: view.getUint16(22, true), duration: player.duration, peak, rms: Math.sqrt(sum / ((bytes.byteLength - 44) / 2)), bytes: Array.from(new Uint8Array(bytes)) };
    });
    await check('真实资源入口显示完整波形；手柄、方向键和Esc调整选区，原素材不变', async () => {
      await open(); assert.deepEqual(await readRange(), { start: 0, end: 4 });
      const hit = await wave().locator('[data-audio-edge]').evaluateAll(elements => elements.map(element => { const rect = element.getBoundingClientRect(); return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)); }));
      assert.deepEqual(hit, [true, true]);
      await drag('start', .5); await drag('end', -.5);
      const selected = await readRange(); assert.ok(Math.abs(selected.start - .5) < .01 && Math.abs(selected.end - 3.5) < .01);
      await wave().locator('[data-audio-edge=start]').press('ArrowRight'); assert.ok(Math.abs((await readRange()).start - selected.start - .01) < .0001);
      const before = await readRange(); await drag('end', -.4, false);
      try { assert.notDeepEqual(await readRange(), before); await page.keyboard.press('Escape'); } finally { await page.mouse.up(); }
      assert.deepEqual(await readRange(), before); await expect(dialog()).toBeVisible();
      await capture('01-waveform-selection-dark', dialog()); evidence.pointerSelection = before;
    });
    await check('精确参数、数值拖动取消、撤销重做和恢复原音频只影响本次编辑', async () => {
      await set('剪辑起点（秒）', .75); await set('剪辑终点（秒）', 3.25);
      await set('音量（dB）', -6); await dialog().getByRole('button', { name: '撤销音频编辑' }).click(); await expect(field('音量（dB）')).toHaveValue('0');
      await dialog().getByRole('button', { name: '重做音频编辑' }).click(); await expect(field('音量（dB）')).toHaveValue('-6');
      const label = field('音量（dB）').locator('..').locator('span'), bounds = await label.boundingBox(); assert.ok(bounds);
      await page.mouse.move(bounds.x + 10, bounds.y + bounds.height / 2); await page.mouse.down(); await page.mouse.move(bounds.x + 50, bounds.y + bounds.height / 2, { steps: 6 });
      try { assert.notEqual(await field('音量（dB）').inputValue(), '-6'); await page.keyboard.press('Escape'); } finally { await page.mouse.up(); }
      await expect(field('音量（dB）')).toHaveValue('-6');
      await set('淡入（秒）', .25); await set('淡出（秒）', .5); await field('峰值标准化至 −1 dB').check(); await field('转为单声道').check();
      await dialog().getByRole('button', { name: '恢复原音频' }).click(); assert.deepEqual(await readRange(), { start: 0, end: 4 });
      await dialog().getByRole('button', { name: '撤销音频编辑' }).click(); assert.deepEqual(await readRange(), { start: .75, end: 3.25 });
      await expect(field('转为单声道')).toBeChecked(); await expect(field('峰值标准化至 −1 dB')).toBeChecked();
      assert.equal(hash(await fs.readFile(originalFile)), originalHash); assert.deepEqual(await context.read(), saved);
    });
    let heard: Uint8Array;
    await check('实际处理试听与原始片段对照，播放头推进，暂停停止及关闭释放播放', async () => {
      await dialog().getByRole('button', { name: '播放试听' }).click();
      await expect.poll(() => dialog().locator('audio').evaluate(element => (element as HTMLAudioElement).currentTime)).toBeGreaterThan(.1);
      await dialog().getByRole('button', { name: '暂停试听' }).click();
      const processed = await analyzePlayback(page); heard = new Uint8Array(processed.bytes);
      assert.equal(processed.channels, 1); assert.equal(processed.duration, 2.5); assert.ok(processed.peak < .45 && processed.peak > .2);
      await expect(dialog().getByRole('status').filter({ hasText: /^处理后峰值/ })).toBeVisible();
      await capture('02-processed-playback', dialog());
      await field('试听内容').selectOption('original'); await dialog().getByRole('button', { name: '播放试听' }).click();
      await expect.poll(() => dialog().locator('audio').evaluate(element => (element as HTMLAudioElement).currentTime)).toBeGreaterThan(.05);
      await dialog().getByRole('button', { name: '暂停试听' }).click();
      const original = await analyzePlayback(page); assert.equal(original.channels, 2); assert.equal(original.duration, 2.5); assert.ok(original.rms > processed.rms);
      await dialog().getByRole('button', { name: '停止试听' }).click(); await expect(wave()).toHaveAttribute('data-position', '0.75');
      evidence.playback = { processed: { ...processed, bytes: undefined }, original: { ...original, bytes: undefined } };
    });
    const exportFile = path.join(context.fixtureDirectory, '潮声剪辑结果.wav');
    await check('取消另存、同名拒绝和最终WAV与试听逐字节一致，项目无隐式修改', async () => {
      const dialogs = await reviewDialogs(context), save = dialog().getByRole('button', { name: '另存 WAV 副本…', exact: true });
      await dialogs.queue({ kind: 'save', path: null }); await save.click(); await expect(save).toBeEnabled();
      const existing = path.join(context.fixtureDirectory, '不应覆盖.wav'); await fs.writeFile(existing, 'keep');
      await dialogs.queue({ kind: 'save', path: existing }); await save.click(); await expect(dialog().getByRole('alert')).toContainText('同名文件已存在'); assert.equal(await fs.readFile(existing, 'utf8'), 'keep');
      assert.deepEqual(await readRange(), { start: .75, end: 3.25 });
      await dialogs.queue({ kind: 'save', path: exportFile }); await save.click(); await expect(dialog().locator('.asset-copy-saved')).toContainText('副本已另存为');
      const bytes = await fs.readFile(exportFile); assert.deepEqual(new Uint8Array(bytes), heard!);
      assert.equal(bytes.readUInt16LE(22), 1); assert.equal(bytes.readUInt32LE(24), 48000); assert.equal(bytes.length, 44 + 120000 * 2);
      assert.equal(bytes.readInt16LE(44), 0); assert.equal(bytes.readInt16LE(bytes.length - 2), 0);
      assert.equal(hash(await fs.readFile(originalFile)), originalHash); assert.deepEqual(await context.read(), saved);
      await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
      evidence.export = { bytes: bytes.length, sha256: hash(bytes), matchesAudition: true, originalHash, dialogs: await dialogs.records() };
      await fs.writeFile(path.join(context.output, 'processed-sample.wav'), bytes);
      await capture('03-saved-copy', dialog()); await dialog().getByRole('button', { name: '关闭资源预览', exact: true }).click();
    });
    await check('深浅主题窄窗口字段与手柄完整，关闭编辑停止音频且再次打开恢复原文件', async () => {
      await context.setWindowWidth(1052);
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme); await open(); await set('剪辑起点（秒）', .5); await set('淡出（秒）', .4);
        await context.assertNoHorizontalOverflow('音频编辑面板', dialog()); await context.assertPopoverFits('音频编辑弹窗', dialog());
        const submit = dialog().getByRole('button', { name: '另存 WAV 副本…', exact: true }), states: Record<string, unknown> = {};
        for (const state of ['normal', 'hover', 'focus']) {
          if (state === 'normal') await wave().hover();
          if (state === 'hover') await submit.hover();
          if (state === 'focus') { await wave().hover(); await submit.focus(); await submit.press('Shift+Tab'); await page.keyboard.press('Tab'); await expect(submit).toBeFocused(); }
          const colors = await controlAppearance(submit);
          assert.ok(colors.contrast >= 4.5, JSON.stringify({ theme, state, colors })); states[state] = colors;
        }
        evidence[`${theme}SaveStates`] = states;
        await submit.hover();
        await capture(`04-audio-${theme}`, dialog());
        await dialog().getByRole('button', { name: '播放试听' }).click(); await expect.poll(() => dialog().locator('audio').evaluate(element => (element as HTMLAudioElement).paused)).toBe(false);
        await dialog().getByRole('button', { name: '取消编辑' }).click();
        assert.equal(await page.locator('audio').evaluateAll(elements => elements.filter(element => !(element as HTMLAudioElement).paused).length), 0);
        await dialog().getByRole('button', { name: '关闭资源预览', exact: true }).click();
      }
      await context.restoreWidth();
    });
    await check('独立资源窗口使用同一编辑器和受限IPC，保存副本且正常关闭', async () => {
      const [detached] = await Promise.all([context.app.waitForEvent('window'), context.page.locator('.content-browser:visible').getByRole('button', { name: '在独立资源窗口中打开（Ctrl+空格）', exact: true }).click()]);
      await expect(detached.getByRole('main', { name: '独立资源窗口' })).toBeVisible(); await open(detached);
      await set('剪辑起点（秒）', 1); await set('剪辑终点（秒）', 2); await set('音量（dB）', -3);
      const dialogs = await reviewDialogs({ ...context, page: detached }), file = path.join(context.fixtureDirectory, '独立窗口剪辑.wav');
      await dialogs.queue({ kind: 'save', path: file }); await dialog().getByRole('button', { name: '另存 WAV 副本…' }).click();
      await expect(dialog().locator('.asset-copy-saved')).toContainText('副本已另存为'); assert.equal((await fs.readFile(file)).length, 44 + 48000 * 4);
      const rejected = await detached.evaluate(async () => { try { await window.studio!.saveAudioCopy!('invalid', new Uint8Array([1, 2, 3])); return false; } catch { return true; } }); assert.equal(rejected, true);
      evidence.detachedDialogs = await dialogs.records(); await capture('05-detached-copy', detached);
      await dialog().getByRole('button', { name: '关闭资源预览', exact: true }).click(); await detached.getByRole('button', { name: '关闭独立资源窗口（Ctrl+空格）', exact: true }).click(); await expect.poll(() => detached.isClosed()).toBe(true); page = context.page;
    });
    await check('导出的WAV可正常导入、保存重开并播放，原音频仍逐字节不变', async () => {
      await page.locator('[data-workspace-tab="assets"]').click();
      const dialogs = await reviewDialogs(context); const browser = page.locator('.content-browser:visible');
      await dialogs.queue({ kind: 'open', path: exportFile }); await browser.getByRole('button', { name: '导入', exact: true }).click(); await browser.getByRole('button', { name: '导入素材', exact: true }).click();
      await expect(browser.locator('[data-content-key^="asset:"]').filter({ hasText: '潮声剪辑结果' })).toBeVisible();
      const after = await context.save(), imported = after.assets.find(item => item.name === '潮声剪辑结果'); assert.ok(imported);
      assert.equal(hash(await fs.readFile(path.resolve(path.dirname(context.projectFile), imported.path))), hash(await fs.readFile(exportFile)));
      await context.reopen(); page = context.page; await open(page, imported.id); assert.deepEqual(await readRange(), { start: 0, end: 2.5 });
      await dialog().getByRole('button', { name: '播放试听' }).click(); await expect.poll(() => dialog().locator('audio').evaluate(element => (element as HTMLAudioElement).currentTime)).toBeGreaterThan(.05);
      await capture('06-reimported-copy', dialog()); await dialog().getByRole('button', { name: '关闭资源预览', exact: true }).click();
      assert.equal(hash(await fs.readFile(originalFile)), originalHash); evidence.reimport = { id: imported.id, duration: 2.5, sourceUnchanged: true };
    });
  },
};

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await runDesktopAcceptance({ artifactFolder: 'audio-resource-editing-2026-12-06', label: '音频剪辑与声音调节', modules: { audio: audioResourceEditor } });
}
