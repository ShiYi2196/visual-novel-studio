import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { createProject } from '../src/core/model';
import { applyTextScript } from '../src/core/text-script';
import { saveProject, loadProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { openStoryMode } from './lib/story-workspace';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = path.resolve('.');
const runs = path.join(root, 'artifacts/author-workflows-2026-11-27/parameter-layout');
await fs.mkdir(runs, { recursive: true });
const output = await fs.mkdtemp(path.join(runs, 'run-'));
const projectFile = path.join(output, 'fixture/project.vns.json');
const checks: string[] = [], errors: string[] = [];
let app: ElectronApplication | undefined, page: Page | undefined, failure: unknown;

async function measure(field: Locator) {
  return field.evaluate(el => {
    const label = el.closest('label')!;
    const caption = label.querySelector('.field-label')!.getBoundingClientRect();
    const control = el.getBoundingClientRect();
    return { caption: caption.toJSON(), control: control.toJSON(), fits: label.scrollWidth <= label.clientWidth + 1 };
  });
}

try {
  const base = createProject('镜头参数排版');
  const source = '# 章节：第一章\n# 小章节：室内\n# 段落：相遇【meet】\n@对白标记：entrance\n@镜头：0.1，0.2，1.2，0.2，15，匀速，否\n旁白：向窗外看去。\n@返回标题界面';
  const parsed = applyTextScript(base, source);
  assert.deepEqual(parsed.issues, []);
  await saveProject(projectFile, parsed.project);
  app = await launchDesktopFixture({ root, projectFile, profile: path.join(output, 'profile') });
  page = await app.firstWindow(); page.on('pageerror', error => errors.push(error.message));
  await expect(page.locator('.project-title strong')).toHaveText(base.name);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1520, 960));
  await openStoryMode(page, 'text');
  const sourceField = page.getByLabel('中文文本剧本', { exact: true });
  await sourceField.focus();
  await sourceField.evaluate(el => { const input = el as HTMLTextAreaElement; const at = input.value.indexOf('向窗外看去'); if (at < 0) throw new Error('未找到台词'); input.setSelectionRange(at, at); input.dispatchEvent(new Event('select', { bubbles: true })); });
  await sourceField.press('ArrowRight');
  const line = page.locator('.passage-performance-line[data-line-id="entrance"]');
  const camera = line.locator('.line-effect-chip[data-action-kind="camera"]');
  await expect(camera).toBeVisible();
  if (await camera.getAttribute('aria-expanded') !== 'true') await camera.click();
  const panel = line.getByRole('region', { name: '编辑镜头', exact: true });
  const horizontal = panel.getByLabel('横向偏移 %', { exact: true }), vertical = panel.getByLabel('纵向偏移 %', { exact: true });
  const divider = page.getByRole('separator', { name: '调整文本与预览宽度' });
  for (let step = 0; step < 15; step++) await divider.press('ArrowLeft');
  await horizontal.scrollIntoViewIfNeeded();
  const wide = [await measure(horizontal), await measure(vertical)];
  for (const item of wide) {
    assert.ok(item.fits && item.caption.right < item.control.left + 1 && item.caption.top < item.control.bottom && item.caption.bottom > item.control.top, JSON.stringify(item));
  }
  assert.ok(Math.abs(wide[0].control.top - wide[1].control.top) < 2, JSON.stringify(wide));
  await panel.screenshot({ path: path.join(output, 'wide.png') });
  checks.push('宽栏横纵坐标一排，名称和值同行');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1120, 820));
  for (let step = 0; step < 27; step++) await divider.press('ArrowRight');
  const narrow = [await measure(horizontal), await measure(vertical)];
  assert.ok(narrow.every(item => item.fits && item.control.width >= 55), JSON.stringify(narrow));
  assert.ok(narrow[1].control.top >= narrow[0].control.bottom, JSON.stringify(narrow));
  assert.ok(await panel.evaluate(element => element.scrollWidth <= element.clientWidth + 1));
  await panel.screenshot({ path: path.join(output, 'narrow.png') });
  checks.push('窄栏相关参数换行，输入可用且无横向溢出');
  await horizontal.fill('37'); await horizontal.press('Tab');
  await page.getByRole('button', { name: '保存工程', exact: true }).click();
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
  const stored = (await loadProject(projectFile)).project;
  const reopened = stored.scriptText ? applyTextScript(stored, stored.scriptText.content).project : stored;
  const node = reopened.nodes.find(node => node.id === 'meet');
  assert.ok(node?.kind === 'passage');
  const action = node.lines.find(line => line.id === 'entrance')?.actions[0];
  assert.ok(action?.kind === 'camera' && action.x === .37 && action.y === .2);
  checks.push('保存件重开仍为同一句，横移37%，纵移未改');
  assert.deepEqual(errors, []);
} catch (error) { failure = error; await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined); }
finally {
  await app?.close();
  const cleanup = await cleanVerificationDirectories(output, ['fixture', 'profile']);
  if (cleanup.errors.length) failure ??= new Error(JSON.stringify(cleanup.errors));
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ passed: !failure, checks, errors, failure: failure ? String(failure) : undefined }, null, 2));
}
console.log(output);
if (failure) throw failure;
