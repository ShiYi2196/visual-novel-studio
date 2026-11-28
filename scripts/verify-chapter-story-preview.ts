import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator } from '@playwright/test';
import { assetFiles, projectSchema } from '../src/core/model';
import { projectGraphs } from '../src/core/project-resources';
import { saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { openStoryMode } from './lib/story-workspace';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
assert.equal(path.resolve('.').toLowerCase(), root.toLowerCase());
assert.ok(!process.env.VNS_INSTALLED_EXE, '只验收当前开发版构建。');
const template = path.join(root, 'resources/templates/aihong'), source = path.join(template, 'project.vns.json');
const output = path.join(root, 'artifacts/chapter-story-preview', randomUUID());
const projectDir = path.join(output, 'project'), file = path.join(projectDir, 'project.vns.json');
const errors: string[] = [], report: Record<string, unknown> = { status: 'running', errors };
const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
let app: ElectronApplication | undefined;

async function pausedPose(preview: Locator) {
  await expect(preview).toHaveAttribute('data-preview-phase', 'paused');
  const stage = preview.locator('.preview-stage-viewport');
  await expect.poll(() => stage.locator('[data-glyph-particle]').count()).toBeGreaterThan(0);
  await expect(stage.locator('[data-glyph-error]')).toHaveCount(0);
  const particles = await stage.locator('[data-glyph-particle]').evaluateAll(elements => elements.map(element =>
    ['cx', 'cy', 'r', 'opacity'].map(attribute => Number(element.getAttribute(attribute)).toFixed(5))));
  assert.ok(particles.some(particle => Number(particle[2]) > 0 && Number(particle[3]) > 0));
  return { count: particles.length, hash: digest(JSON.stringify(particles)) };
}

async function resume(preview: Locator, start: number) {
  const observation = preview.evaluate(async (element, start) => {
    const slider = element.querySelector<HTMLInputElement>('input[aria-label="演出预览进度"]')!;
    const end = performance.now() + 12000;
    return new Promise<{ minimum: number; last: number; painted: boolean }>((resolve, reject) => {
      let minimum = Infinity, painted = false;
      const observe = () => {
        if (performance.now() >= end) { reject(new Error('未观察到章节续播时的时钟和非空粒子画面。')); return; }
        if (element.getAttribute('data-preview-phase') === 'actions') {
          const clock = slider.valueAsNumber;
          minimum = Math.min(minimum, clock);
          if (!painted) {
            const vector = element.querySelector('.preview-stage-viewport [data-glyph-particle]');
            painted = !!vector && Number(vector.getAttribute('r')) > 0 && Number(vector.getAttribute('opacity')) > 0;
            if (!painted) for (const canvas of element.querySelectorAll<HTMLCanvasElement>('.preview-stage-viewport canvas[data-glyph-batch]')) {
              const context = canvas.getContext('2d');
              if (context && canvas.width > 1 && canvas.height > 1 && context.getImageData(0, 0, canvas.width, canvas.height).data.some((value, index) => index % 4 === 3 && value > 0)) { painted = true; break; }
            }
          }
          if (painted && clock >= start + .18) { resolve({ minimum, last: clock, painted }); return; }
        }
        requestAnimationFrame(observe);
      };
      requestAnimationFrame(observe);
    });
  }, start);
  const [sample] = await Promise.all([observation, preview.getByRole('button', { name: '播放预览', exact: true }).click()]);
  assert.ok(sample.minimum >= start - .011, `续播时播放头从 ${start} 倒退到 ${sample.minimum}`);
  await preview.getByRole('button', { name: '暂停预览', exact: true }).click();
  await expect(preview).toHaveAttribute('data-preview-phase', 'paused');
  return sample;
}

await fs.mkdir(projectDir, { recursive: true });
try {
  const seed = await fs.readFile(source), project = projectSchema.parse(JSON.parse(seed.toString()));
  const owner = projectGraphs(project).find(graph => graph.chapterVariant === 'image' && graph.callName === '章节进入演出');
  const passage = project.nodes.find(node => node.id === 'ai_title_one'); assert.ok(owner && passage?.kind === 'passage');
  const line = passage.lines.find(line => line.silent && line.actions.some(action => action.kind === 'blueprint' && action.blueprintId === owner.id));
  assert.ok(line && project.scriptText?.content.includes(`@章节进入演出【${owner.id}】`), '随附首章必须保留原始章节蓝图调用。');
  project.resourceSettings = { ...project.resourceSettings, directory: 'assets', importMode: 'reference', syncFolders: false };
  const assetsRoot = await fs.realpath(path.join(template, 'assets'));
  for (const asset of project.assets) {
    assert.ok(!asset.externalPath && !Object.keys(asset.externalFiles ?? {}).length, '不允许模板引用外部作品。');
    asset.externalFiles = {};
    for (const relative of assetFiles(asset)) {
      const absolute = path.resolve(template, relative); assert.ok(absolute.startsWith(assetsRoot + path.sep));
      const real = await fs.realpath(absolute); assert.ok(real.startsWith(assetsRoot + path.sep));
      asset.externalFiles[relative] = real;
    }
  }
  await saveProject(file, project); const original = await fs.readFile(file);
  app = await launchDesktopFixture({ root, profile: path.join(output, 'profile'), projectFile: file, devUrl: '' });
  const page = await app.firstWindow(); page.on('pageerror', error => errors.push(error.message));
  await page.evaluate('globalThis.__name = value => value');
  await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 60000 });
  assert.equal(path.resolve(fileURLToPath(page.url())).toLowerCase(), path.join(root, 'dist/index.html').toLowerCase());
  await openStoryMode(page, 'text');
  const editor = page.getByLabel('中文文本剧本', { exact: true });
  const offset = (await editor.inputValue()).search(/^@章节进入演出(?=【|[:：]|\s|$)/m); assert.ok(offset >= 0, '首章的演出调用应在文本剧本中可见。');
  await editor.focus(); await editor.evaluate((element, offset) => (element as HTMLTextAreaElement).setSelectionRange(offset, offset), offset + 1);
  await editor.press('ArrowRight');
  const preview = page.locator('.story-preview-content:not(.timeline-player)');
  await expect(preview).toHaveAttribute('data-preview-key', passage.id + '/' + line.id);
  await expect(page.getByRole('slider', { name: '时间轴播放头', exact: true })).toHaveCount(0);
  const seconds = preview.getByLabel('定位演出时间（秒）', { exact: true });
  const seek = async (at: number) => {
    await seconds.fill(String(at)); await seconds.press('Tab');
    await expect.poll(async () => Math.abs(Number(await seconds.inputValue()) - at)).toBeLessThan(1e-8);
    return pausedPose(preview);
  };
  const anchor = 3.125, before = await seek(anchor), nearby = await seek(anchor + .001);
  assert.notEqual(before.hash, nearby.hash, '相隔 1 毫秒的粒子画面不应吸附到同一播放帧。');
  assert.deepEqual(await seek(anchor), before);
  const first = await resume(preview, anchor), paused = Number(await seconds.inputValue()), held = await pausedPose(preview);
  assert.ok(paused >= first.last - .011); assert.notEqual(held.hash, before.hash);
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  assert.equal(Number(await seconds.inputValue()), paused); assert.deepEqual(await pausedPose(preview), held);
  const second = await resume(preview, paused);
  assert.deepEqual(await seek(paused), held, '从播放返回暂停时刻应重现同一粒子姿态。');
  assert.deepEqual(await seek(anchor), before, '倒拖回 3.125 秒应重现起始画面。');
  await expect(page.locator('.dirty-dot')).toHaveCount(0); assert.deepEqual(await fs.readFile(file), original); assert.deepEqual(await fs.readFile(source), seed); assert.deepEqual(errors, []);
  Object.assign(report, { status: 'passed', lineId: line.id, graphId: owner.id, templateSha256: digest(seed), anchor, before, nearby, first, paused, held, second });
} catch (error) { report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); process.exitCode = 1; }
finally {
  const child = app?.process();
  try { if (app && child) { await app.close(); await expect.poll(() => child.exitCode ?? child.signalCode, { timeout: 15000 }).not.toBeNull(); } }
  catch (error) { report.status = 'failed'; report.exitError = String(error); process.exitCode = 1; }
  try { assert.ok(!child || child.exitCode !== null || child.signalCode !== null, '隔离编辑器未退出，不能清理活动目录。'); const cleanup = await cleanVerificationDirectories(output, ['project', 'profile']); report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []); }
  catch (error) { report.status = 'failed'; report.cleanupError = String(error); process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(output, report.status); if (report.error) console.error(report.error);
}
