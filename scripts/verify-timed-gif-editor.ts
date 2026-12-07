import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { signalColors, signalGif, timedGifFixture } from './lib/timed-gif-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

assert.ok(!process.env.VNS_INSTALLED_EXE);
const root = path.resolve('.'), family = path.resolve(process.env.VNS_ARTIFACT_ROOT || 'artifacts/character-and-line-authoring-2026-12-01', 'timed-images/editor');
await fs.mkdir(family, { recursive: true });
const output = await fs.mkdtemp(path.join(family, 'run-')), fixture = path.join(output, 'project');
const { project, relative, clip, graph } = timedGifFixture(), projectFile = path.join(fixture, 'project.vns.json');
const samples: unknown[] = [], errors: string[] = [], report: Record<string, unknown> = { status: 'running', samples, errors };
let app: ElectronApplication | undefined, page: Page | undefined;
try {
  await fs.mkdir(path.dirname(path.join(fixture, relative)), { recursive: true });
  await fs.writeFile(path.join(fixture, relative), signalGif); await saveProject(projectFile, project);
  const before = await fs.readFile(projectFile);
  app = await launchDesktopFixture({ root, projectFile, profile: path.join(output, 'profile') });
  const main = page = await app.firstWindow(); main.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1450, 930));
  await expect(main.locator('.project-title strong')).toHaveText(project.name, { timeout: 45000 });
  await main.locator('[data-workspace-tab="assets"]').click(); await main.getByLabel('资源显示范围', { exact: true }).selectOption('all');
  await main.getByLabel('搜索资源和蓝图', { exact: true }).fill(graph.name); await main.locator(`[data-content-key="timeline:${graph.id}"]`).dblclick();
  await main.getByLabel('轨道缩放', { exact: true }).selectOption('60');
  const ruler = main.getByLabel('时间轴画布', { exact: true }).locator('.timeline-ruler');
  const rendered = main.locator(`.timeline-preview [data-visual-instance="${clip.instanceId}"] foreignObject`), artwork = rendered.locator('canvas');
  async function seek(time: number) {
    const origin = await ruler.locator(':scope > span').boundingBox(); assert.ok(origin);
    await main.mouse.click(origin.x + origin.width + time * 60, origin.y + origin.height / 2);
  }
  async function check(time: number, index: number, shot: string, delay = 0) {
    await seek(time); await expect(rendered).toHaveAttribute('data-gif-frame', String(index));
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    await expect(rendered).toHaveAttribute('data-gif-frame', String(index));
    const png = PNG.sync.read(await artwork.screenshot()), offset = (Math.floor(png.height / 2) * png.width + Math.floor(png.width / 2)) * 4;
    const rgb = [...png.data.subarray(offset, offset + 3)]; assert.deepEqual(rgb, signalColors[index]);
    await main.screenshot({ path: path.join(output, shot + '.png') }); samples.push({ time, index, rgb, pausedMilliseconds: delay, shot });
  }
  await seek(.2); await expect(rendered).toHaveCount(0);
  await check(.65, 0, '01-first'); await check(1.1, 1, '02-held-green', 1550); await check(1.8, 2, '03-blue');
  await check(2.1, 0, '04-loop'); await check(3.9, 2, '05-end-hold'); await check(1.1, 1, '06-backward');
  await seek(.6); await expect(rendered).toHaveAttribute('data-gif-frame', '0');
  await main.getByRole('button', { name: '播放预览', exact: true }).click();
  await expect(rendered).toHaveAttribute('data-gif-frame', '1'); await expect(rendered).toHaveAttribute('data-gif-frame', '2');
  await main.getByRole('button', { name: '暂停预览', exact: true }).click();
  const held = await rendered.getAttribute('data-gif-frame'); assert.ok(held);
  await new Promise(resolve => setTimeout(resolve, 800)); await expect(rendered).toHaveAttribute('data-gif-frame', held);
  await main.screenshot({ path: path.join(output, '07-play-then-pause.png') }); samples.push({ playback: [0, 1, 2], paused: held });
  assert.deepEqual(await fs.readFile(projectFile), before); assert.deepEqual(errors, []); report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = String(error); process.exitCode = 1; console.error(error);
  await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined);
} finally {
  try { if (app) { const child = app.process(); await app.close(); await expect.poll(() => child.exitCode !== null || child.signalCode !== null).toBe(true); }
    const cleanup = await cleanVerificationDirectories(output, ['project', 'profile']); report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []);
  } catch (error) { report.status = 'failed'; report.cleanupError = String(error); process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(output);
}
