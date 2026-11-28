import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication } from '@playwright/test';
import { assetFiles } from '../src/core/model';
import { assetSourcePath, parseProject } from '../src/desktop/project-store';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (installedExecutable) throw new Error('本机对照示例验收仅使用编译后的开发版编辑器。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const source = path.resolve(process.env.VNS_HUNGRY_LAMB_PROJECT ?? path.join(root, '../示例作品/饿殍·城外歇脚（原版界面对照）/project.vns.json'));
const output = path.join(root, 'artifacts/hungry-lamb-reference-2026-11-25/desktop', new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID().slice(0, 8));
const scratch = path.join(output, 'fixture'), copy = path.join(scratch, 'project'), projectFile = path.join(copy, 'project.vns.json');
const pages = [
  { slot: 'main', selected: 'hl_title_start', images: ['hl_title_actors', 'hl_title_logo', 'hl_title_start'], controls: { hl_title_actors: 'image', hl_title_logo: 'image', hl_title_start: 'button', hl_title_preferences: 'button' } },
  { slot: 'say', selected: 'hl_say_body', images: ['hl_say_backdrop', 'hl_say_history'], controls: { hl_say_backdrop: 'image', hl_say_speaker: 'text', hl_say_body: 'text', hl_say_history: 'button' } },
  { slot: 'choice', selected: 'hl_choice_list', images: ['hl_choice_list', 'hl_choice_hide'], controls: { hl_choice_list: 'choiceList', hl_choice_hide: 'button' } },
] as const;
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const checks: string[] = [], errors: string[] = [];
const report: Record<string, unknown> = { status: 'running', source, checks, errors };
let app: ElectronApplication | undefined;
let original: Buffer | undefined;
const fail = (error: unknown) => { report.status = 'failed'; errors.push(String(error)); process.exitCode = 1; };

await fs.mkdir(copy, { recursive: true });
try {
  original = await fs.readFile(source);
  const project = parseProject(JSON.parse(original.toString('utf8'))).project;
  report.originalHash = digest(original);
  await fs.writeFile(projectFile, original);
  for (const asset of project.assets) {
    assert.ok(!asset.externalPath && !Object.keys(asset.externalFiles ?? {}).length, `示例不能依赖外部素材：${asset.name}`);
    for (const relative of assetFiles(asset)) {
      const target = assetSourcePath(copy, asset, relative);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.copyFile(assetSourcePath(path.dirname(source), asset, relative), target);
    }
  }
  app = await launchDesktopFixture({ root, profile: path.join(scratch, 'profile'), projectFile });
  const page = await app.firstWindow();
  page.on('pageerror', error => errors.push(error.message));
  await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 45_000 });
  assert.equal(fileURLToPath(page.url()), path.join(root, 'dist/index.html'));
  report.renderer = await page.locator('script[type="module"][src]').evaluateAll(scripts => scripts.map(script => (script as HTMLScriptElement).src.split('/').pop()));
  await page.locator('[data-workspace-tab="ui"]').click();
  await page.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '设计', exact: true }).click();
  const picker = page.getByLabel('设计页面', { exact: true });
  const canvas = (id: string) => page.locator(`.ui-canvas [data-component-id="${id}"]`);
  const row = (id: string) => page.locator(`[data-hierarchy-id="${id}"]`);
  for (const spec of pages) {
    await picker.selectOption(spec.slot);
    await expect(picker).toHaveValue(spec.slot);
    for (const [id, kind] of Object.entries(spec.controls)) {
      await expect(row(id)).toHaveCount(1);
      await expect(canvas(id)).toBeVisible();
      await expect(canvas(id)).toHaveClass(new RegExp(`\\b${kind}\\b`));
    }
    await row(spec.selected).locator('.ui-hierarchy-caption').click();
    await expect(row(spec.selected)).toHaveAttribute('aria-selected', 'true');
    await expect(canvas(spec.selected)).toHaveClass(/\bselected\b/);
    for (const id of spec.images) await expect.poll(() => canvas(id).locator('img').evaluateAll(images => images.some(image => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0)), { message: `原作皮肤未加载：${id}` }).toBe(true);
    await page.screenshot({ path: path.join(output, spec.slot + '.png') });
    checks.push(`${spec.slot}：确认画布和层级控件、皮肤图片，选中 ${spec.selected}。`);
  }
  assert.deepEqual(errors, []);
  report.status = 'passed';
} catch (error) { fail(error); }
finally {
  if (app) try { await app.close(); } catch (error) { fail(error); }
  if (original) try {
    report.finalOriginalHash = digest(await fs.readFile(source));
    assert.equal(report.finalOriginalHash, report.originalHash, '源工程被修改');
  } catch (error) { fail(error); }
  const cleanup = await cleanVerificationDirectories(output, ['fixture']);
  report.cleanup = cleanup;
  if (cleanup.errors.length) fail('隔离目录清理失败');
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  for (const error of errors) console.error(error);
  console.log(path.join(output, 'report.json'));
}
