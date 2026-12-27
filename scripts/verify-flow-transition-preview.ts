import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Locator } from '@playwright/test';
import { PNG } from 'pngjs';
import { createMediaVisual } from '../src/core/media-command';
import { projectSchema, type Asset, type PassageNode } from '../src/core/model';
import { pageAndBindingFormat } from '../src/core/project-format';
import { validateProject } from '../src/core/validate';
import { loadProject } from '../src/desktop/project-store';
import { captureAuthorUiPage, closeAuthorUiElectron, launchAuthorUiElectron, readyAuthorUiWindow, saveAuthorUiFixture, type AuthorUiFixture, type AuthorUiProcess, type AuthorUiWindow } from './lib/author-ui-desktop-fixture';
import { openStoryMode } from './lib/story-workspace';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (process.env.VNS_INSTALLED_EXE) throw new Error('仅验收本地开发构建，不启动安装版。');
const root = await fs.realpath('.');
assert.equal(JSON.parse(await fs.readFile('package.json', 'utf8')).name, 'visual-novel-studio', '请从编辑器目录启动验收。');
await fs.access(path.join(root, 'dist', 'index.html'));
await fs.access(path.join(root, 'dist-desktop', 'main.cjs'));
const parent = path.join(root, 'artifacts');
await fs.mkdir(parent, { recursive: true });
assert.equal(await fs.realpath(parent), parent);
const output = await fs.mkdtemp(path.join(parent, 'flow-transition-preview-'));
const scratch = path.join(output, 'scratch');
console.log(`验收证据：${output}`);

const colors = { sea: [23, 85, 144], port: [181, 61, 82], portrait: [64, 211, 153], light: [252, 192, 46] } as const;
type Pixel = [number, number, readonly number[]];

async function prepare({ project, fixtureDirectory }: AuthorUiFixture) {
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  const directory = path.join(fixtureDirectory, 'assets');
  await fs.mkdir(directory);
  const image = async (id: keyof typeof colors, name: string, category: Asset['category'], width: number, height: number) => {
    const png = new PNG({ width, height }), pixel = [...colors[id], 255];
    for (let offset = 0; offset < png.data.length; offset += 4) png.data.set(pixel, offset);
    await fs.writeFile(path.join(directory, `${id}.png`), PNG.sync.write(png), { flag: 'wx' });
    project.assets.push({ id, name, category, width, height, kind: 'image', path: `assets/${id}.png` });
  };
  await image('sea', '海面', 'scene', 320, 180);
  await image('port', '码头', 'scene', 320, 180);
  await image('portrait', '向导立绘', 'portrait', 256, 500);
  await image('light', '信号灯', 'other', 96, 96);
  project.characters.push({ id: 'guide', name: '向导', color: '#40d399', expressions: [{ id: 'normal', name: '平静', assetId: 'portrait' }] });
  const source = project.nodes.find(node => node.kind === 'passage')!;
  const end = project.nodes.find(node => node.kind === 'end')!;
  source.name = '驶向港口';
  source.lines = [
    { id: 'opening', text: '海面一片平静。', actions: [{ kind: 'background', assetId: 'sea', transition: 'none' }] },
    { id: 'departure', speakerId: 'guide', text: '看，信号灯亮了。', actions: [
      { kind: 'show', characterId: 'guide', expressionId: 'normal', x: .3, y: 1, scale: 1, layer: 10, lifetime: 'line', transition: 'none' },
      createMediaVisual('image', 'light', { instanceId: 'lamp', x: .75, y: .45, width: .15, height: .24, fit: 'stretch', lifetime: 'line' }),
    ] },
  ];
  const target: PassageNode = { ...source, id: 'arrival', name: '抵达码头', x: 860, lines: [
    { id: 'land', text: '船靠岸了。', actions: [{ kind: 'background', assetId: 'port', transition: 'dissolve', duration: .5, wait: true }] },
    { id: 'later', text: '回头望向海面。', actions: [{ kind: 'background', assetId: 'sea', transition: 'none' }] },
  ] };
  end.x = 1410;
  source.next = target.id;
  source.transitions = { next: { mode: 'dissolve', duration: 5 } };
  project.nodes.splice(project.nodes.indexOf(end), 0, target);
  project.schemaVersion = pageAndBindingFormat(project);
  const checked = projectSchema.parse(project);
  assert.deepEqual(validateProject(checked).filter(issue => issue.severity === 'error'), []);
  return checked;
}

async function verify(display: AuthorUiWindow) {
  const fixture = await saveAuthorUiFixture(path.join(scratch, display.theme), '连线参考帧', prepare);
  const source = fixture.project.nodes.find(node => node.kind === 'passage')!;
  const end = fixture.project.nodes.find(node => node.kind === 'end')!;
  const initial = await fs.readFile(fixture.projectFile);
  const record: AuthorUiProcess = { normalCloseRequested: false, closeObserved: false, fallback: false };
  const app = await launchAuthorUiElectron(root, fixture, display, record);
  const errors: string[] = [], screenshots: string[] = [];
  app.context().on('weberror', event => errors.push(event.error().message));
  try {
    const page = await app.firstWindow();
    await readyAuthorUiWindow(app, page, root, fixture, display, record);
    await openStoryMode(page, 'script');
    const connection = page.locator(`[data-module-continuation-source="${source.id}"]`);
    const toggle = connection.getByRole('button', { name: '过渡设置', exact: true });
    const preview = connection.locator('[data-flow-transition-preview]');
    const slider = preview.getByRole('slider', { name: '效果示意进度', exact: true });
    const button = (name: string) => preview.getByRole('button', { name, exact: true });
    const history = (name: string) => page.locator('.header-actions').getByRole('button', { name, exact: true }).click();
    const screenshot = async (name: string, panel: Locator, ...pixels: Pixel[]) => {
      const stage = panel.locator('.flow-transition-samples');
      await panel.scrollIntoViewIfNeeded();
      await stage.scrollIntoViewIfNeeded();
      await expect(stage).toBeInViewport({ ratio: .95 });
      assert.ok(await panel.evaluate(element => element.scrollWidth <= element.clientWidth + 1), '预览横向溢出');
      await panel.locator('img').evaluateAll(images => Promise.all(images.map(image => (image as HTMLImageElement).decode())));
      const filename = `${display.theme}-${name}.png`;
      await expect(async () => {
        const bounds = await stage.boundingBox();
        assert.ok(bounds && bounds.width > 100 && bounds.height > 50);
        const { png } = await captureAuthorUiPage(app, page, page, root, fixture);
        const bitmap = PNG.sync.read(png);
        for (const [horizontal, vertical, expected] of pixels) {
          const column = Math.floor(bounds.x + bounds.width * horizontal), row = Math.floor(bounds.y + bounds.height * vertical);
          const offset = (row * bitmap.width + column) * 4;
          const actual = [...bitmap.data.subarray(offset, offset + 3)];
          assert.ok(expected.every((value, index) => Math.abs(actual[index] - value) < 12), `${name} 像素 ${column},${row} 为 ${actual}，预期 ${expected}`);
        }
        await fs.writeFile(path.join(output, filename), png, { flag: 'wx' });
      }).toPass({ timeout: 8000 });
      screenshots.push(filename);
    };

    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('[data-flow-transition-frame]')).toHaveCount(0);
    await toggle.press('Enter');
    await expect(preview).toHaveAttribute('data-preview-mode', 'reference');
    await expect(preview).toContainText('静态舞台参考');
    const before = preview.locator('[data-flow-transition-frame="before"]');
    const after = preview.locator('[data-flow-transition-frame="after"]');
    await expect(before).toHaveAttribute('data-line-id', 'departure');
    await expect(after).toHaveAttribute('data-line-id', 'land');
    await expect(before.locator('[data-stage-character="guide"] img')).toHaveCount(1);
    await expect(before.locator('[data-visual-instance="lamp"] image')).toHaveCount(1);
    await expect(after.locator('[data-stage-character], [data-visual-instance]')).toHaveCount(0);
    await expect(preview.locator('.text-stage-background')).toHaveCount(2);
    await expect(preview.locator('audio, video')).toHaveCount(0);
    await screenshot('before', preview, [.1, .1, colors.sea], [.3, .7, colors.portrait], [.75, .45, colors.light]);
    await button('播放效果示意').click();
    await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(20);
    await button('暂停效果示意').click();
    await expect(preview).toHaveAttribute('data-playing', 'false');
    const paused = await slider.inputValue();
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(slider).toHaveValue(paused);
    const track = await slider.boundingBox();
    assert.ok(track && track.width > 65);
    await page.mouse.move(track.x + .15 * track.width, track.y + track.height / 2);
    await page.mouse.down();
    await page.mouse.move(track.x + .5 * track.width, track.y + track.height / 2, { steps: 8 });
    await page.mouse.up();
    const dragged = await slider.inputValue(), progress = Number(dragged) / 1000;
    assert.ok(progress > .45 && progress < .55);
    await screenshot('dissolve', preview, [.1, .1, colors.sea.map((value, index) => value * (1 - progress) + colors.port[index] * progress)]);
    await button('切换到样例').press('Enter');
    await expect(preview).toHaveAttribute('data-preview-mode', 'sample');
    await expect(preview.locator('.flow-transition-sample.after')).toBeVisible();
    await expect(before).toHaveCount(0);
    await expect(slider).toHaveValue(dragged);
    await button('切回参考帧').press('Space');
    await expect(slider).toHaveValue(dragged);
    await slider.press('End');
    await expect(slider).toHaveValue('1000');
    await screenshot('after', preview, [.1, .1, colors.port], [.3, .7, colors.port], [.75, .45, colors.port]);
    await slider.press('ArrowLeft');
    await expect(slider).toHaveValue('999');
    await button('重播效果示意').click();
    await expect(preview).toHaveAttribute('data-playing', 'true');
    await slider.press('Space');
    await expect(preview).toHaveAttribute('data-playing', 'false');
    await slider.press('Home');
    await expect(slider).toHaveValue('0');
    await expect(page.locator('.dirty-dot')).toHaveCount(0);
    assert.deepEqual(await fs.readFile(fixture.projectFile), initial);

    const mode = connection.getByRole('combobox', { name: '过渡方式', exact: true });
    await mode.selectOption('color');
    await slider.press('Home');
    await slider.click();
    await expect(preview.locator('.flow-transition-sample-color')).toBeVisible();
    await screenshot('color', preview, [.1, .1, [0, 0, 0]]);
    await mode.selectOption('none');
    await expect(preview).toContainText('直接切换');
    await mode.selectOption('inherit');
    await expect(preview).toHaveCount(0);
    await mode.selectOption('dissolve');
    const duration = connection.getByRole('spinbutton', { name: '总时长（秒）', exact: true });
    await duration.fill('1.6');
    await duration.press('Tab');
    await expect(preview).toContainText('1.6 秒');
    const target = connection.locator('[data-module-continuation-target]');
    const reconnect = async (id: string) => {
      await target.focus();
      await target.selectOption(id);
      await expect(target).toHaveValue(id);
    };
    await reconnect('');
    await expect(preview).toHaveAttribute('data-preview-mode', 'sample');
    await expect(preview.getByRole('status')).toContainText('尚未连接');
    await expect(duration).toHaveValue('1.6');
    await slider.press('End');
    await expect(preview.locator('.flow-transition-sample.after')).toHaveCSS('opacity', '1');
    await screenshot('disconnected', preview);
    await history('撤销');
    await expect(preview).toHaveAttribute('data-preview-mode', 'reference');
    await history('重做');
    await expect(target).toHaveValue('');
    await reconnect(end.id);
    await expect(preview.getByRole('status')).toContainText('两个对白段落');
    await reconnect('arrival');
    await expect(preview).toHaveAttribute('data-preview-mode', 'reference');
    await expect(slider).toHaveValue('0');
    await toggle.click();
    await expect(preview).toHaveCount(0);
    await page.keyboard.press('Control+s');
    await expect(page.locator('.workbench-save-state')).toHaveText('已保存', { timeout: 30_000 });
    const saved = (await loadProject(fixture.projectFile, fixture.project.id, null)).project;
    const expected = structuredClone(fixture.project.nodes);
    expected.find(node => node.id === source.id)!.transitions = { next: { mode: 'dissolve', duration: 1.6 } };
    assert.deepEqual(saved.nodes, expected);

    if (display.theme === 'codexDark') {
      await page.getByRole('group', { name: '剧本编辑模式' }).getByRole('button', { name: '流程编辑', exact: true }).click();
      await page.locator('.story-directory .tree-node').filter({ hasText: source.name }).click();
      const canvas = page.getByRole('region', { name: '流程图', exact: true });
      const marker = canvas.locator(`[data-flow-transition-edge="${source.id}:next"]`);
      await expect(canvas).toHaveAttribute('data-flow-scope', /^chapter:/);
      await canvas.getByRole('button', { name: '适应全图', exact: true }).click();
      await expect(marker).toBeInViewport();
      await marker.click();
      const shared = page.locator('.story-flow-editor-inspector [data-flow-transition-preview]');
      await expect(shared).toHaveAttribute('data-preview-mode', 'reference');
      await screenshot('graph', shared, [.1, .1, colors.sea], [.75, .45, colors.light]);
      await expect(page.locator('.dirty-dot')).toHaveCount(0);
    }
  } finally {
    await closeAuthorUiElectron(app, record);
  }
  assert.deepEqual(errors, []);
  return { display, screenshots, record };
}

const environment = new Map<string, string | undefined>();
try {
  for (const key of ['APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'TEMP', 'TMP', 'TMPDIR']) {
    const directory = path.join(scratch, key);
    await fs.mkdir(directory, { recursive: true });
    environment.set(key, process.env[key]);
    process.env[key] = directory;
  }
  const results = [
    await verify({ width: 1460, height: 900, theme: 'codexDark', scale: 1 }),
    await verify({ width: 1040, height: 780, theme: 'codexLight', scale: 1 }),
  ];
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(results, null, 2), { flag: 'wx' });
} finally {
  for (const [key, value] of environment) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  const cleanup = await cleanVerificationDirectories(output, ['scratch']);
  assert.deepEqual(cleanup.errors, []);
}
console.log('连线过渡参考帧双主题窗口验收通过，隔离工程和用户数据已清理。');
