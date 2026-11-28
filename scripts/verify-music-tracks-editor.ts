import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { createProject } from '../src/core/model';
import { latestProjectFormat } from '../src/core/project-format';
import { projectToText } from '../src/core/text-script';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { openStoryMode } from './lib/story-workspace';
import { cleanVerificationDirectories } from './lib/verification-cleanup';
import { writeTestTone } from './lib/test-tone';

const root = path.resolve('.');
const output = path.join(path.resolve(process.env.VNS_ARTIFACT_ROOT ?? 'artifacts/music-tracks-editor'), `editor-${randomUUID().slice(0, 8)}`);
const source = path.join(output, 'source'), profile = path.join(output, 'profile');
const project = createProject('多轨试听验收');
project.id = 'music_tracks_desktop_fixture';
project.schemaVersion = latestProjectFormat;
const passage = project.nodes.find(node => node.kind === 'passage')!;
passage.lines = [{ id: 'tracks', text: '多轨预览。', actions: [
  { kind: 'music', assetId: 'score', loop: true, fade: 0 },
  { kind: 'music', assetId: 'texture', loop: true, fade: 0, track: 2 },
  { kind: 'musicVolume', volume: .4, fade: 0, track: 2 },
  { kind: 'pause', seconds: 2 },
] }];
const assets = ['score', 'texture'];
project.assets = assets.map(id => ({ id, name: id, kind: 'audio', category: 'bgm', path: `assets/${id}.wav` }));
project.scriptText = { format: 'vns-text-1', content: projectToText(project) };
const file = path.join(source, 'project.vns.json');
let app: ElectronApplication | undefined, page: Page | undefined, failure: unknown;
const report: Record<string, unknown> = { status: 'running', output };
const pageErrors: string[] = [];
try {
  await fs.mkdir(path.join(source, 'assets'), { recursive: true });
  await Promise.all(assets.map((id, index) => writeTestTone(path.join(source, 'assets', `${id}.wav`), 3, 300 + index * 100)));
  await fs.writeFile(file, JSON.stringify(project));
  app = await launchDesktopFixture({ root, profile, projectFile: file });
  page = await app.firstWindow();
  page.on('pageerror', error => pageErrors.push(error.message));
  await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 45000 });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 740));
  await openStoryMode(page, 'script');
  await page.locator('#line-tracks textarea').click();
  const first = page.locator('audio[data-music-track="1"]'), second = page.locator('audio[data-music-track="2"]');
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  assert.deepEqual(await second.evaluate(audio => [(audio as HTMLAudioElement).volume, (audio as HTMLAudioElement).paused]), [.4, true]);
  await page.screenshot({ path: path.join(output, '01-track-auditions.png') });
  await page.evaluate(() => {
    const original = HTMLMediaElement.prototype.play;
    const started: HTMLMediaElement[] = [];
    Object.assign(window, { qaMusicStarted: started });
    HTMLMediaElement.prototype.play = function () { started.push(this); return original.call(this); };
  });
  const musicPlayers = () => page!.evaluate(() => (window as Window & { qaMusicStarted?: HTMLMediaElement[] }).qaMusicStarted?.map(player => ({ asset: decodeURIComponent(new URL(player.currentSrc || player.src || location.href).pathname).split('/').pop(), paused: player.paused, volume: player.volume })) ?? []);
  await page.getByLabel('随预览播放背景音乐', { exact: true }).check();
  await page.getByRole('button', { name: '播放预览', exact: true }).click();
  await expect.poll(musicPlayers).toEqual(expect.arrayContaining([expect.objectContaining({ asset: 'score.wav', paused: false, volume: 1 }), expect.objectContaining({ asset: 'texture.wav', paused: false, volume: .4 })]));
  await page.getByRole('button', { name: '暂停预览', exact: true }).click();
  assert.ok((await musicPlayers()).every(player => player.paused));
  await openStoryMode(page, 'text');
  const input = page.getByLabel('中文文本剧本', { exact: true });
  await expect(input).toHaveValue(/@音乐音量：0\.4，轨道=2/);
  await input.focus(); await input.press('Control+End'); await input.press('Enter'); await input.press('/');
  await page.getByRole('dialog', { name: '中文指令面板', exact: true }).getByText('停止音乐', { exact: true }).click();
  const picker = page.getByRole('dialog', { name: '命令参数', exact: true });
  await picker.getByLabel('背景音乐轨道', { exact: true }).fill('2');
  await picker.getByLabel('淡出秒数', { exact: true }).fill('0.25');
  await page.screenshot({ path: path.join(output, '02-stop-track-command.png') });
  await picker.getByRole('button', { name: /插入/ }).click();
  await expect(input).toHaveValue(/@停止音乐：0\.25，轨道=2/);
  assert.deepEqual(pageErrors, []);
  report.status = 'passed';
} catch (error) {
  failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error);
  await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined);
} finally {
  await app?.close().catch(error => { failure ??= error; });
  const cleanup = await cleanVerificationDirectories(output, ['source', 'profile']).catch(error => { failure ??= error; return undefined; });
  if (cleanup?.errors.length) failure ??= new Error(JSON.stringify(cleanup.errors));
  if (failure) report.status = 'failed';
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ ...report, pageErrors, cleanup }, null, 2));
}
if (failure) throw failure;
