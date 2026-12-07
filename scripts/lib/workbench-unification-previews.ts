import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { expect, type Locator } from '@playwright/test';
import { PNG } from 'pngjs';
import { createProject } from '../../src/core/model';
import { AssetDiscovery } from '../../src/desktop/asset-discovery';
import type { DesktopAcceptanceModule } from './modular-desktop-context';
import { reviewDialogs } from './review-native-dialog';
import { spineFixtureAssets, writeUiSpineFixtureAssets } from './ui-spine-fixture';

const imagePath = 'assets/not-spine.png';
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function syntheticImage() {
  const png = new PNG({ width: 96, height: 64 });
  for (let top = 0; top < png.height; top++) for (let left = 0; left < png.width; left++) {
    const tile = Math.floor(left / 12) + Math.floor(top / 8);
    png.data.set([40 + left * 2, 30 + top * 3, tile % 2 ? 200 : 72, tile === 0 ? 0 : 255], (top * png.width + left) * 4);
  }
  return png;
}

async function colorPixel(canvas: Locator) {
  return canvas.evaluate(element => {
    const surface = element as HTMLCanvasElement, gl = surface.getContext('webgl');
    if (!gl) throw new Error('未创建真实 WebGL 上下文。');
    const pixel = new Uint8Array(4); gl.readPixels(Math.floor(surface.width / 2), Math.floor(surface.height / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return [...pixel];
  });
}

export const workbenchPreviewsAcceptance: DesktopAcceptanceModule = {
  async fixture({ name, projectFile }) {
    const directory = path.dirname(projectFile);
    await writeUiSpineFixtureAssets(directory);
    await fs.writeFile(path.join(directory, imagePath), PNG.sync.write(syntheticImage()));
    const project = createProject(name);
    project.assets.push(...structuredClone(spineFixtureAssets), { id: 'wb_crop', name: '裁剪检验图', kind: 'image', path: imagePath, width: 96, height: 64 });
    return project;
  },
  async prepare({ projectFile }, saved) {
    const scanned = await new AssetDiscovery().scan(path.dirname(projectFile), saved);
    const ids = new Set(saved.assets.map(asset => asset.id));
    assert.deepEqual(scanned?.assets.filter(asset => !ids.has(asset.id)).map(asset => asset.path) ?? [], [], '打开预览前夹具包含未登记的素材。');
  },
  async run(context) {
    const { page, evidence, check, capture } = context;
    const dock = page.locator('.content-dock'), dialog = page.locator('dialog.resource-preview-dialog');
    const open = async (id: string) => {
      if (!await dock.isVisible()) await page.keyboard.press('Control+Space');
      await dock.getByLabel('资源显示范围').selectOption('all');
      await dock.locator(`[data-content-key="asset:${id}"]`).dblclick(); await expect(dialog).toBeVisible();
    };
    const close = async () => { await dialog.getByRole('button', { name: '关闭资源预览', exact: true }).click(); await expect(dialog).toHaveCount(0); };
    const projectDirectory = path.dirname(context.projectFile);
    const initial = await context.read(), asset = initial.assets.find(item => item.id === 'wb_crop');
    const states: Record<string, string | null> = {}; evidence.saveStates = states;
    const checkState = async (stage: string, compareProject = false) => {
      states[stage] = await page.locator('.workbench-save-state').getAttribute('data-unsaved');
      if (compareProject || states[stage] !== 'false') {
        if (!await dock.isVisible()) await page.keyboard.press('Control+Space');
        const waiting = context.app.waitForEvent('window', { predicate: child => child !== page });
        await dock.getByRole('button', { name: /在独立资源窗口中打开/ }).click();
        const child = await waiting;
        const closeWindow = child.getByRole('button', { name: /关闭独立资源窗口/ }); await expect(closeWindow).toBeVisible();
        const current = await child.evaluate(async () => (await window.studio?.getContentWindowContext?.())?.project);
        assert.ok(current && current.id === initial.id, '未取得本轮夹具的当前工程。');
        const closed = child.waitForEvent('close');
        await Promise.all([closed, closeWindow.click().catch(reason => { if (!child.isClosed()) throw reason; })]);
        const plain = (value: unknown): Record<string, unknown> => JSON.parse(JSON.stringify(value));
        const before = plain(initial), after = plain(current);
        const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(key => !isDeepStrictEqual(before[key], after[key]));
        evidence.projectComparison = { stage, changed, beforeAssets: initial.assets.map(asset => asset.path), afterAssets: current.assets.map(asset => asset.path) };
        assert.deepEqual(changed, [], `${stage}改变了工程内容`);
      }
      assert.equal(states[stage], 'false', `${stage}产生未保存状态`);
    };
    assert.ok(asset && asset.kind === 'image', '已保存工程缺少裁剪检验图。');
    const sourceFile = path.resolve(projectDirectory, asset.path), relative = path.relative(projectDirectory, sourceFile);
    assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative), '裁剪检验图必须位于隔离作品内。');
    const before = sha256(await fs.readFile(sourceFile));
    assert.equal(before, sha256(PNG.sync.write(syntheticImage())), '已保存的素材必须与原始夹具字节一致。');
    const fixtureSource = path.resolve(projectDirectory, imagePath);
    const retainedFixture = fixtureSource !== sourceFile && await fs.stat(fixtureSource).then(stat => stat.isFile(), (reason: NodeJS.ErrnoException) => { if (reason.code === 'ENOENT') return false; throw reason; });
    await check('双击骨骼可播放、暂停、换动画及皮肤；损坏骨骼显示失败状态', async () => {
      await checkState('启动后');
      await open('rig_a'); const canvas = dialog.locator('canvas');
      await expect(canvas).toHaveAttribute('data-spine-state', 'playing', { timeout: 25_000 });
      await expect.poll(async () => Number(await canvas.getAttribute('data-spine-time'))).toBeGreaterThan(.02);
      await dialog.getByRole('button', { name: '暂停预览' }).click(); await expect(canvas).toHaveAttribute('data-spine-state', 'paused');
      const pausedAt = await canvas.getAttribute('data-spine-time'), warm = await colorPixel(canvas); assert.ok(warm[0] > warm[2] && warm[3] > 200);
      await dialog.getByLabel('骨骼皮肤', { exact: true }).selectOption('alternate'); await expect(canvas).toHaveAttribute('data-spine-skin', 'alternate');
      const cool = await colorPixel(canvas); assert.ok(cool[2] > cool[0] && cool[3] > 200); assert.equal(await canvas.getAttribute('data-spine-time'), pausedAt);
      await dialog.getByLabel('骨骼动画名称').selectOption('quick'); await expect(canvas).toHaveAttribute('data-spine-animation', 'quick');
      await dialog.getByRole('button', { name: '继续预览' }).click(); await expect(canvas).toHaveAttribute('data-spine-state', 'playing');
      evidence.spinePixels = { warm, cool, pausedAt }; await capture('01-spine-animation', dialog); await close();
      await open('rig_broken'); await expect(canvas).toHaveAttribute('data-spine-state', 'failed');
      const broken = initial.assets.find(item => item.id === 'rig_broken'), healthy = initial.assets.find(item => item.id === 'rig_a');
      assert.ok(broken?.spine && healthy?.spine);
      const retry = dialog.getByRole('button', { name: '重新加载', exact: true }), pause = dialog.getByRole('button', { name: '暂停预览' });
      const failure = dialog.getByRole('status');
      await expect(failure).toContainText('无法解析骨骼数据'); await expect(failure).toContainText(broken.name); await expect(failure).toContainText(broken.path);
      await expect(pause).toHaveCount(0); await expect(retry).toBeEnabled();
      const details = dialog.locator('.spine-asset-error details');
      await expect(details.locator('p')).toBeHidden(); await capture('02-spine-failure', dialog);
      await details.getByText('技术详情', { exact: true }).click(); await expect(details.locator('p')).toContainText('JSON');
      await capture('02b-spine-failure-details', dialog);
      const transitions = await dialog.evaluateHandle(element => {
        const phases: string[] = [];
        const observer = new MutationObserver(() => {
          const phase = element.querySelector('canvas')?.dataset.spineState;
          const controls = element.querySelector('.spine-preview-controls'), buttons = Array.from(controls?.querySelectorAll('button') ?? []);
          const reload = buttons.find(button => button.textContent === '重新加载');
          const canPause = buttons.some(button => button.textContent === '暂停预览' && !button.disabled);
          const loading = phase === 'loading' && reload?.disabled && controls?.textContent?.includes('正在加载骨骼动画') && !canPause;
          const failed = phase === 'failed' && reload && !reload.disabled && !canPause;
          if ((loading || failed) && phases.at(-1) !== phase) phases.push(phase!);
        });
        observer.observe(element, { subtree: true, attributes: true, childList: true, characterData: true });
        return { observer, phases };
      });
      try {
        await retry.click();
        await expect.poll(() => transitions.evaluate(record => record.phases)).toEqual(expect.arrayContaining(['loading', 'failed']));
        const phases = await transitions.evaluate(record => record.phases);
        assert.deepEqual(phases.slice(-2), ['loading', 'failed']); evidence.retryStates = phases;
        await expect(failure).toContainText(broken.path); await expect(details.locator('p')).toBeHidden();
      } finally { await transitions.evaluate(record => record.observer.disconnect()); await transitions.dispose(); }
      const brokenFile = path.resolve(projectDirectory, broken.path), healthyFile = path.resolve(projectDirectory, healthy.path);
      for (const file of [brokenFile, healthyFile]) {
        const relative = path.relative(projectDirectory, await fs.realpath(file));
        assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative), '只能替换本次隔离夹具中的骨骼数据。');
      }
      const invalid = await fs.readFile(brokenFile), valid = await fs.readFile(healthyFile);
      assert.equal(invalid.toString(), '{ invalid skeleton');
      try {
        await fs.writeFile(brokenFile, valid); await retry.click();
        await expect(canvas).toHaveAttribute('data-spine-state', 'playing'); await expect.poll(async () => Number(await canvas.getAttribute('data-spine-time'))).toBeGreaterThan(.02);
        await expect(pause).toBeEnabled(); await expect(details).toHaveCount(0); await expect(retry).toHaveCount(0);
        const recovered = await colorPixel(canvas); assert.deepEqual(recovered, warm); evidence.recoveredSpinePixels = recovered;
        await capture('02c-spine-reloaded', dialog);
      } finally { await fs.writeFile(brokenFile, invalid); }
      assert.equal(sha256(await fs.readFile(brokenFile)), sha256(invalid)); await close();
      await checkState('播放与损坏骨骼预览后');
    });
    await check('双主题 199px 工具栏可用；原比例拖选、取消恢复原图', async () => {
      for (const [index, theme] of (['codexDark', 'codexLight'] as const).entries()) {
        if (await dock.isVisible()) await page.keyboard.press('Control+Space');
        await context.setTheme(theme); await checkState(`${theme}切换主题后`); await open('wb_crop'); await dialog.getByRole('button', { name: '裁剪与旋转' }).click();
        const plane = dialog.getByRole('group', { name: '原图裁剪选区' }); await expect(plane).toBeVisible();
        const geometry = await dialog.locator('.asset-crop-tools').evaluate(element => ({ width: element.getBoundingClientRect().width, scroll: element.scrollWidth, client: element.clientWidth }));
        assert.ok(Math.abs(geometry.width - 199) < 1 && geometry.scroll <= geometry.client, JSON.stringify(geometry));
        await dialog.getByLabel('裁剪比例').selectOption('original');
        const rect = await plane.boundingBox(); assert.ok(rect && rect.width > 100 && rect.height > 50);
        const handle = await plane.getByRole('button', { name: '调整裁剪框右下角', exact: true }).boundingBox(); assert.ok(handle);
        await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2); await page.mouse.down(); await page.mouse.move(rect.x + rect.width * .65, rect.y + rect.height * .65, { steps: 6 }); await page.mouse.up();
        const width = Number(await dialog.getByLabel('裁剪宽（像素）').inputValue()), height = Number(await dialog.getByLabel('裁剪高（像素）').inputValue());
        assert.ok(width < 96 && height < 64 && Math.abs(width - height * 1.5) <= 1);
        evidence[theme] = { geometry, width, height }; await capture(`0${index + 3}-crop-${theme}`, dialog);
        await dialog.getByRole('button', { name: '取消编辑' }).click(); await expect(dialog.locator('.resource-preview-media img')).toBeVisible(); await close();
        await checkState(`${theme}取消裁剪后`);
      }
      assert.equal(sha256(await fs.readFile(sourceFile)), before);
    });
    await check('另存对话框取消与同名拒绝均保留编辑；成功后逐像素核对旋转翻转、原件哈希', async () => {
      const dialogs = await reviewDialogs(context);
      await open('wb_crop'); await dialog.getByRole('button', { name: '裁剪与旋转' }).click();
      for (const [label, value] of [['宽', '30'], ['高', '18'], ['左', '12'], ['上', '9']]) {
        const field = dialog.getByLabel(`裁剪${label}（像素）`); await field.fill(value); await field.press('Enter'); await expect(field).toHaveValue(value);
      }
      await dialog.getByRole('button', { name: '向右旋转 90°' }).click(); await dialog.getByRole('button', { name: '水平翻转' }).click();
      const submit = dialog.getByRole('button', { name: '另存 PNG 副本…' });
      await dialogs.queue({ kind: 'save', path: null }); await submit.click();
      await expect.poll(async () => (await dialogs.records()).length).toBe(1); await expect(submit).toBeEnabled();
      await dialogs.queue({ kind: 'save', path: sourceFile }); await submit.click(); await expect(dialog.getByRole('alert')).toContainText('同名文件已存在');
      const destination = path.join(context.fixtureDirectory, '裁剪检验图-副本.png');
      await dialogs.queue({ kind: 'save', path: destination }); await submit.click(); await expect(dialog.getByRole('status')).toContainText('副本已另存为');
      const bytes = await fs.readFile(destination), copy = PNG.sync.read(bytes), original = PNG.sync.read(await fs.readFile(sourceFile));
      assert.deepEqual([copy.width, copy.height], [18, 30]);
      for (let top = 0; top < copy.height; top++) for (let left = 0; left < copy.width; left++) {
        const pos = (top * copy.width + left) * 4, from = ((9 + left) * original.width + (12 + top)) * 4;
        assert.deepEqual(copy.data.subarray(pos, pos + 4), original.data.subarray(from, from + 4));
      }
      const after = sha256(await fs.readFile(sourceFile)); assert.equal(after, before);
      if (retainedFixture) assert.equal(sha256(await fs.readFile(fixtureSource)), before, '保存时保留的原始夹具也必须保持不变。');
      evidence.copy = { assetPath: asset.path, before, after, retainedFixture, digest: sha256(bytes), width: copy.width, height: copy.height, checkedPixels: copy.width * copy.height };
      assert.ok((await dialogs.records()).every(record => !record.unexpected && record.title === '另存图片副本'));
      await capture('05-exported-copy', dialog); await close(); await page.keyboard.press('Control+Space');
      await checkState('另存后', true);
    });
  },
};
