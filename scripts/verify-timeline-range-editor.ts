import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { createAudioClip } from '../src/core/audio-clip';
import { blueprintFromPerformance, rawSavedBlueprintAction } from '../src/core/blueprint-authoring';
import { createProject } from '../src/core/model';
import { arrangePerformanceTimeline, performanceTimeline } from '../src/core/performance-timeline';
import { addProjectGraphs } from '../src/core/project-resources';
import { createTimelinePreset } from '../src/core/timeline-component';
import { createVisualObject } from '../src/core/visual-object';
import { saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { openStoryMode } from './lib/story-workspace';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (process.env.VNS_INSTALLED_EXE) throw new Error('本验收只运行编译后的开发版。');
const root = path.resolve('.'), output = path.join(root, 'artifacts/timeline-range', 'editor-' + randomUUID().slice(0, 8));
const file = path.join(output, 'project/project.vns.json'), profile = path.join(output, 'profile');
const project = createProject('剪辑点和区间试听验收');
const passage = project.nodes.find(node => node.kind === 'passage')!;
passage.lines[0].text = '普通对白会自然结束。';
const sound = createAudioClip('range_tone', '连续试听', 4, 'sound'); sound.sourceDuration = 5; sound.offset = .4;
project.assets.push({ id: sound.assetId, name: '试听音', kind: 'audio', path: 'assets/tone.wav' });
const caption = createVisualObject('text'); caption.name = '入出点字幕'; caption.text = caption.name; caption.duration = .8;
const group = createVisualObject('group'); group.name = '局部演出'; group.duration = 2;
const child = createVisualObject('text'); child.name = '组合内字幕'; child.text = child.name; child.startAt = .3; child.duration = .8; group.children = [child];
const graph = blueprintFromPerformance(project, [sound, caption, group], '剪辑点样例');
graph.timelineComponent = true; graph.performanceKind = 'standalone';
const other = createTimelinePreset(project, '独立的空时间轴'); addProjectGraphs(project, graph, other);
const trackMap = [sound, caption, group].map(action => ({ id: 'track_' + action.instanceId, name: action.name }));
const initial = performanceTimeline(project, graph);
arrangePerformanceTimeline(project, graph, initial.clips.map(clip => {
  const action = rawSavedBlueprintAction(graph.nodes.find(node => node.id === clip.nodeId)!);
  assert.ok(action && 'instanceId' in action);
  const index = [sound, caption, group].findIndex(item => item.instanceId === action.instanceId); assert.ok(index >= 0);
  return { ...clip, at: [0, .7, 2][index], trackId: trackMap[index].id };
}), trackMap);

let app: ElectronApplication | undefined, page: Page, phase = '准备夹具';
const checks: string[] = [], errors: string[] = [], evidence: Record<string, unknown> = {};
const report: Record<string, unknown> = { status: 'running', checks, errors, evidence };
const canvas = (nested = false) => page.getByLabel(nested ? '组合轨道画布' : '时间轴画布', { exact: true });
const clock = (nested = false) => page.getByLabel(nested ? '组合当前时间' : '当前时间', { exact: true });
const time = async (nested = false) => parseFloat(await clock(nested).innerText());
const at = (expected: number, nested = false) => expect.poll(async () => Math.abs(await time(nested) - expected)).toBeLessThan(.025);
const button = (name: string) => page.getByRole('button', { name, exact: true });
const rangeMenu = () => page.getByRole('dialog', { name: '预览区间', exact: true });
const loopSwitch = () => rangeMenu().getByRole('checkbox', { name: '循环播放区间', exact: true });
const openRange = async () => { if (!await rangeMenu().isVisible()) await button('预览区间').click(); await expect(rangeMenu()).toBeVisible(); };
const closeRange = async () => { if (await rangeMenu().isVisible()) { await rangeMenu().getByRole('button', { name: '关闭预览区间' }).click(); await expect(rangeMenu()).toBeHidden(); } };
const preview = () => page.locator('.performance-preview .story-preview-content');
const check = async (name: string, work: () => Promise<void>) => { phase = name; await work(); checks.push(name); console.log('通过：' + name); };
async function screenshot(name: string) {
  const image = await page.screenshot({ type: 'jpeg', quality: 64, scale: 'css', timeout: 5000 });
  assert.ok(image.length < 1_000_000, '验收截图必须小于 1 MB'); await fs.writeFile(path.join(output, name + '.jpg'), image);
}
async function openTimeline() {
  await page.locator('[data-workspace-tab="assets"]').click(); await page.getByLabel('资源显示范围', { exact: true }).selectOption('all');
  await page.getByLabel('搜索资源和蓝图', { exact: true }).fill(graph.name); await page.locator(`[data-content-key="timeline:${graph.id}"]`).dblclick();
  await expect(canvas()).toBeVisible();
}
async function recordPlayback(nested = false) {
  return page.evaluateHandle(label => {
    const output = document.querySelector<HTMLElement>(`output[aria-label="${label}"]`)!;
    const values: number[] = [], sources: HTMLAudioElement[] = [];
    const audio: { time: number; event: string }[] = [];
    const original = window.Audio;
    window.Audio = new Proxy(original, { construct(target, args) {
      const media: HTMLAudioElement = Reflect.construct(target, args); sources.push(media);
      for (const event of ['play', 'seeked', 'playing']) media.addEventListener(event, () => audio.push({ event, time: media.currentTime }));
      return media;
    } });
    const record = () => { const current = parseFloat(output.textContent ?? ''); if (Number.isFinite(current) && values.at(-1) !== current) values.push(current); };
    record(); const observer = new MutationObserver(record); observer.observe(output, { subtree: true, characterData: true, childList: true });
    return { values, audio, sources, stop: () => { observer.disconnect(); window.Audio = original; } };
  }, nested ? '组合当前时间' : '当前时间');
}
async function assertTwoLoops(start: number, end: number, nested = false, globalOffset = 0) {
  const probe = await recordPlayback(nested);
  try {
    await preview().getByRole('button', { name: '播放预览', exact: true }).click();
    await expect.poll(() => probe.evaluate(({ values }, [start, end]) => values.filter((value, index) => index > 0 && values[index - 1] > start + (end - start) * .65 && value < start + (end - start) * .35).length, [start, end]), { timeout: 12000 }).toBeGreaterThanOrEqual(2);
    await preview().getByRole('button', { name: '暂停预览', exact: true }).click();
    const result = await probe.evaluate(({ values, audio, sources }) => ({ values, audio, activeAudio: sources.filter(element => !element.paused).length }));
    const samples = result.values.slice(1); assert.ok(samples.length > 8 && samples.every(value => value >= start - .025 && value <= end + .025), JSON.stringify(result));
    assert.equal(result.activeAudio, 0);
    const nearStart = result.audio.filter(event => event.event === 'seeked' && Math.abs(event.time - (globalOffset + start + sound.offset)) < .22);
    assert.ok(nearStart.length >= 2, `该音轨没有回到正确的素材位置：${JSON.stringify(result.audio)}`);
    const paused = await time(nested); await page.waitForTimeout(150); assert.equal(await time(nested), paused);
    evidence[nested ? 'compositionLoops' : 'rootLoops'] = { ...result, sourceStart: globalOffset + start + sound.offset };
  } finally { await probe.evaluate(result => result.stop()); await probe.dispose(); }
}
try {
  const assets = path.join(path.dirname(file), 'assets'); await fs.mkdir(assets, { recursive: true });
  const rate = 8000, bytes = rate * 5 * 2, wav = Buffer.alloc(44 + bytes);
  wav.write('RIFF'); wav.writeUInt32LE(36 + bytes, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(bytes, 40);
  for (let index = 0; index < bytes / 2; index++) wav.writeInt16LE(Math.round(250 * Math.sin(2 * Math.PI * 220 * index / rate)), 44 + index * 2);
  await fs.writeFile(path.join(assets, 'tone.wav'), wav); await saveProject(file, project); const before = await fs.readFile(file);
  app = await launchDesktopFixture({ root, projectFile: file, profile }); page = await app.firstWindow(); page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message)); await page.evaluate('globalThis.__name = value => value');
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; if (win.isMaximized()) win.unmaximize(); win.setContentSize(1280, 850); win.webContents.setBackgroundThrottling(false); });
  await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 45000 }); await openTimeline();
  await check('根标尺逐个跳过不同剪辑点；文本输入不会触发剪辑快捷键', async () => {
    await at(0); await canvas().press(']'); await at(.7); await button('下一个剪辑点').click(); await at(1.5);
    await canvas().press(']'); await at(2); await button('上一个剪辑点').click(); await at(1.5); await canvas().press('['); await at(.7);
    const search = page.getByLabel('搜索演出素材', { exact: true }); await search.fill(''); await search.pressSequentially('iol[]'); await expect(search).toHaveValue('iol[]'); await at(.7);
    await search.fill(''); await openRange(); await expect(loopSwitch()).not.toBeChecked(); await expect(loopSwitch()).toBeDisabled(); await closeRange();
  });
  await check('真实键盘标记入出点，播放跨出点回绕两次，音频按非零素材入点重定位，暂停释放音源', async () => {
    await canvas().press('i'); await canvas().press(']'); await at(1.5); await canvas().press('o');
    await openRange(); await loopSwitch().check(); await screenshot('root-range'); await closeRange();
    await canvas().press('['); await at(.7); await assertTwoLoops(.7, 1.5);
    await canvas().press('l'); await openRange(); await expect(loopSwitch()).not.toBeChecked(); await closeRange();
    await preview().getByRole('button', { name: '播放预览', exact: true }).click(); await expect.poll(() => time(), { timeout: 4000 }).toBeGreaterThan(1.65);
    await preview().getByRole('button', { name: '停止预览', exact: true }).click(); await at(0);
  });
  await check('进入非零起点组合不沿用根区间，子片段区间按局部秒显示、在全局声轨内循环', async () => {
    const parent = canvas().getByRole('button', { name: /^局部演出，开始/ }); await parent.dblclick({ position: { x: 25, y: 12 } }); await expect(canvas(true)).toBeVisible();
    await openRange(); await expect(loopSwitch()).toBeDisabled(); await closeRange();
    await canvas(true).getByRole('button', { name: '组合片段 ' + child.name, exact: true }).click({ position: { x: 22, y: 13 } });
    await openRange(); await rangeMenu().getByRole('button', { name: '使用选中片段', exact: true }).click(); await openRange(); await loopSwitch().check(); await closeRange();
    await assertTwoLoops(.3, 1.1, true, 2); await openRange(); await rangeMenu().getByRole('button', { name: '清除预览区间', exact: true }).click(); await openRange(); await expect(loopSwitch()).toBeDisabled(); await closeRange();
    await page.getByLabel('组合编辑路径').getByRole('button', { name: '返回上层', exact: true }).click(); await expect(canvas()).toBeVisible();
  });
  await check('切换预设与离开时间轴清除试听状态；空时间轴不产生剪辑点；剧本预览自然播完', async () => {
    const captionClip = canvas().getByRole('button', { name: /^入出点字幕，开始/ }); await captionClip.click({ position: { x: 23, y: 13 } });
    await openRange(); await rangeMenu().getByRole('button', { name: '使用选中片段', exact: true }).click(); await openRange(); await loopSwitch().check(); await closeRange();
    const picker = page.getByLabel('时间轴预设', { exact: true }); await picker.selectOption('graph:' + other.id); await expect(canvas()).toBeVisible();
    await at(0); await canvas().press(']'); await at(0); await openRange(); await expect(loopSwitch()).not.toBeChecked(); await expect(loopSwitch()).toBeDisabled(); await closeRange();
    await picker.selectOption('graph:' + graph.id); await openRange(); await expect(loopSwitch()).not.toBeChecked(); await closeRange();
    await openStoryMode(page, 'script'); await expect(page.getByRole('button', { name: '预览区间', exact: true })).toHaveCount(0);
    const ordinary = page.locator('.story-preview-content:visible'); await ordinary.getByRole('button', { name: '播放预览', exact: true }).click();
    await expect(ordinary).toHaveAttribute('data-preview-phase', 'finished', { timeout: 12000 }); await expect(page.locator('.dirty-dot')).toHaveCount(0);
    assert.deepEqual(await fs.readFile(file), before); assert.deepEqual(errors, []);
  });
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.phase = phase; report.error = error instanceof Error ? error.stack : String(error); process.exitCode = 1; console.error(error);
  if (app) await screenshot('failure').catch(() => undefined);
} finally {
  try {
    if (app) { const childProcess = app.process(); await app.close(); await expect.poll(() => childProcess.exitCode !== null || childProcess.signalCode !== null).toBe(true); }
    const cleanup = await cleanVerificationDirectories(output, ['project', 'profile']); report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []);
  } catch (error) { report.status = 'failed'; report.cleanupError = String(error); process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(output);
}
