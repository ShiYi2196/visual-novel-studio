import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { createProject, projectSchema, type Project } from '../src/core/model';
import { createBlueprintGraph } from '../src/core/blueprint';
import { projectToText } from '../src/core/text-script';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';
import { openStoryMode } from './lib/story-workspace';
import { writeTestTone } from './lib/test-tone';

if (process.env.VNS_INSTALLED_EXE) throw new Error('本验收只运行统一编译后的源码版编辑器。');
const root = path.resolve('.');
const output = path.join(path.resolve(process.env.VNS_ARTIFACT_ROOT ?? 'artifacts/editor-choice-dismiss-2026-11-20'), `${new Date().toISOString().replaceAll(':', '-')}-${randomUUID().slice(0, 6)}`);
const projectDir = path.join(output, 'project'), projectFile = path.join(projectDir, 'project.vns.json');
const data = createProject('长选项与素材搜索');
const names = { param: '岚色信任', group: '人物关系', image: '山岚', line: '抵达驿站了。' };
const firstImage = 'landscape_day', secondImage = 'landscape_night', firstSpeaker = 'traveler_0', chosenSpeaker = 'traveler_127';
const galleryId = 'travel_gallery', chosenParam = 'friendship_17', lineId = 'night_entrance';
data.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
data.characters = Array.from({ length: 128 }, (_, i) => ({ id: `traveler_${i}`, name: i === 126 ? '云舟·白昼' : i === 127 ? '云舟·深夜' : `驿站旅人${String(i).padStart(3, '0')}`, color: '#dededb', expressions: [] }));
data.blueprints = Array.from({ length: 24 }, (_, i) => ({ ...createBlueprintGraph('function', i === 23 ? '灯火渐明' : `站台演出${i}`), id: `journey_graph_${i}` }));
data.parameterSets = [{ id: 'flags', name: '剧情标记', kind: 'story' }, { id: 'friends', name: names.group, kind: 'story' }, ...Array.from({ length: 9 }, (_, i) => ({ id: `extra_set_${i}`, name: `备用分组${i}`, kind: 'story' as const }))];
data.variables = Array.from({ length: 48 }, (_, i) => ({ id: `friendship_${i}`, name: i === 17 || i === 18 ? names.param + (i === 17 ? '夜间' : '昼间') : `旅程刻度${i}`, type: 'number', initial: i, persistent: true, parameterSetId: i % 2 ? 'friends' : 'flags' }));
data.variables.push({ id: 'scene_picture', name: '景色预览', type: 'asset', assetKind: 'image', initial: firstImage, persistent: false, parameterSetId: 'friends' });
const imagePaths = { [firstImage]: 'assets/山径/午后_廊桥.png', [secondImage]: 'assets/夜路/城门_秋.png' };
data.assets = [
  ...Object.entries(imagePaths).map(([id, assetPath]) => ({ id, path: assetPath, kind: 'image' as const, category: 'scene' as const, name: names.image, width: 72, height: 44 })),
  { id: 'station_chime', kind: 'audio', name: '钟声', path: 'assets/钟声.wav' },
  { id: 'station_movie', kind: 'video', name: '不可解锁影片', path: 'assets/驿站.webm' },
  { id: 'station_font', kind: 'font', name: '不可解锁字体', path: 'assets/字体.woff2' },
];
const passage = data.nodes.find(n => n.kind === 'passage'); assert.ok(passage?.kind === 'passage');
passage.lines = [{ id: lineId, text: names.line, speakerId: firstSpeaker, actions: [{ kind: 'unlock', assetId: firstImage }] }];
data.ui.pages = { ...data.ui.pages, gallery: { layout: 'custom' } };
data.ui.components = data.ui.components.filter(c => c.page !== 'gallery');
data.ui.components.push({ id: galleryId, name: '驿站画册', page: 'gallery', kind: 'galleryGrid', x: .05, y: .05, width: .8, height: .62, text: '',
  list: { galleryGroups: [{ id: 'stations', name: '过场画面', assetIds: [firstImage, secondImage], unlockWhen: { kind: 'compare', variableId: 'friendship_0', operator: 'eq', value: 0 } }] } });
data.scriptText = { format: 'vns-text-1', content: projectToText(data) };

let app: ElectronApplication | undefined, page: Page, phase = '生成隔离工程';
const checks: string[] = [], errors: string[] = [], processes: { pid?: number; exited: boolean }[] = [];
const evidence: Record<string, unknown> = {};
const report: { status: string; checks: string[]; errors: string[]; processes: typeof processes; evidence: typeof evidence; failure?: string; phase?: string } = { status: 'running', checks, errors, processes, evidence };
const record = () => fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
const read = async (): Promise<Project> => projectSchema.parse(JSON.parse(await fs.readFile(projectFile, 'utf8')));
const story = (p: Project) => { const row = p.nodes.find(n => n.kind === 'passage' && n.lines.some(l => l.id === lineId)); assert.ok(row?.kind === 'passage'); return row.lines.find(l => l.id === lineId)!; };
const laterStory = async () => story(await read());
const getParam = (p: Project) => p.variables.find(v => v.id === 'scene_picture')!.initial;
const getCondition = (p: Project) => p.ui.components.find(c => c.id === galleryId)!.list!.galleryGroups![0].unlockWhen;
const button = (name: string) => page.getByRole('button', { name, exact: true });
const field = (name: string) => page.getByLabel(name, { exact: true });
const row = () => page.locator(`#line-${lineId}`);
async function check(name: string, fn: () => Promise<void>) { phase = name; await fn(); checks.push(name); await record(); console.log('通过 ' + name); }
async function launch() {
  app = await launchDesktopFixture({ root, projectFile, profile: path.join(output, 'profile') });
  processes.push({ pid: app.process().pid, exited: false });
  page = await app.firstWindow(); page.setDefaultTimeout(12000); page.on('pageerror', e => errors.push(e.message));
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; if (w.isMaximized()) w.unmaximize(); w.setContentSize(1440, 905); w.webContents.setBackgroundThrottling(false); });
  await expect(page.locator('.project-title strong')).toHaveText(data.name, { timeout: 45000 });
  assert.equal(path.resolve(fileURLToPath(page.url())), path.join(root, 'dist/index.html'));
  await page.evaluate('globalThis.__name = x => x');
}
async function close() {
  if (!app) return;
  const proc = app.process(); await app.close(); await expect.poll(() => proc.exitCode !== null || proc.signalCode !== null).toBe(true);
  processes[processes.length - 1].exited = true; app = undefined;
}
async function save() { await button('保存工程').click(); await expect(page.locator('.dirty-dot')).toHaveCount(0); return read(); }
async function watchChoice(target: Locator) {
  await target.evaluate(el => { const root = document.documentElement; root.dataset.choiceChange = '0'; el.addEventListener('change', () => { root.dataset.choiceChange = String(1 + Number(root.dataset.choiceChange)); }); });
}
const changes = (n: number) => expect(page.locator('html')).toHaveAttribute('data-choice-change', String(n));
const popup = () => page.locator('[data-editor-select-search]');
const options = () => popup().getByRole('listbox');
const search = () => popup().getByRole('combobox', { name: '搜索选项', exact: true });
async function open(target: Locator, keyboard = false) {
  if (keyboard) { await target.focus(); await page.keyboard.press('Enter'); } else await target.click();
  await expect(options()).toBeVisible(); await expect(search()).toBeFocused(); return search();
}
async function clickLabelPart(target: Locator, part: 'text' | 'blank' | 'asset-gap') {
  await target.scrollIntoViewIfNeeded();
  const point = await target.evaluate((element, part) => {
    const label = (element as HTMLInputElement | HTMLSelectElement).labels?.[0];
    const caption = label?.querySelector('.field-label');
    if (!label || !caption) throw new Error('验收字段缺少原生标签');
    const range = document.createRange(); range.selectNodeContents(caption);
    const text = range.getBoundingClientRect(), bounds = caption.getBoundingClientRect();
    let x = text.left + Math.min(3, text.width / 2), y = text.top + text.height / 2;
    if (part === 'blank') {
      if (bounds.right - text.right < 6) throw new Error('字段标题没有足够的实际留白');
      x = text.right + 3;
    } else if (part === 'asset-gap') {
      const mini = element.closest('.ui-asset-field')?.querySelector('.ui-asset-mini')?.getBoundingClientRect(), input = element.getBoundingClientRect();
      if (!mini || input.left - mini.right < 2) throw new Error('素材预览与输入间没有实际间隙');
      x = (mini.right + input.left) / 2; y = input.top + input.height / 2;
    }
    const hit = document.elementFromPoint(x, y);
    if (!hit || hit.closest('label') !== label || hit.closest('input, select, button, summary')) throw new Error('验收坐标没有命中标签的预期区域');
    return { x, y };
  }, part);
  await page.mouse.click(point.x, point.y);
}
async function enterStory() { await openStoryMode(page, 'script'); await expect(row()).toBeVisible(); }
async function assets(fieldName: string, owner: Locator) {
  await owner.getByRole('button', { name: '浏览' + fieldName, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: fieldName + '资源浏览器', exact: true }); await expect(dialog).toBeVisible(); return dialog;
}
async function pickNight(dialog: Locator, query: string) {
  await dialog.getByLabel('搜索可选资源', { exact: true }).fill(query);
  const card = dialog.getByRole('button', { name: '预览资源 ' + names.image, exact: true }); await expect(card).toHaveCount(1); await card.click();
  const detail = dialog.getByLabel('资源预览', { exact: true }); await expect(detail.locator('code')).toHaveText(imagePaths[secondImage]);
  await expect.poll(async () => detail.locator('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth === 72)).toBe(true);
}
async function enterParameters() {
  await page.locator('[data-workspace-tab="variables"]').click();
  const item = page.locator('[data-parameter-id="scene_picture"]');
  if (!await item.isVisible()) await page.locator('[data-parameter-set-id="friends"]').click();
  await item.click(); return page.getByRole('complementary', { name: '参数设置', exact: true });
}
async function enterGallery() {
  await page.locator('[data-workspace-tab="ui"]').click(); await page.getByLabel('界面编辑模式').getByRole('button', { name: '设计', exact: true }).click();
  await field('设计页面').selectOption('gallery'); await page.locator(`[data-hierarchy-id="${galleryId}"] .ui-hierarchy-caption`).click();
  const manage = button('管理图鉴内容'); if (!await manage.isVisible()) {
    const content = page.locator('.ui-inspector [data-ui-inspector-group="content"] > summary'); await content.click();
  }
  await manage.click(); const dialog = page.getByRole('dialog', { name: '管理图鉴内容', exact: true }); await expect(dialog).toBeVisible(); return dialog;
}
try {
  await fs.mkdir(projectDir, { recursive: true });
  for (const [id, assetPath] of Object.entries(imagePaths)) {
    const img = new PNG({ width: 72, height: 44 });
    for (let i = 0; i < img.data.length; i += 4) { img.data[i] = id === firstImage ? 183 : 78; img.data[i + 1] = 105 + (i / 4 % 30); img.data[i + 2] = id === firstImage ? 70 : 195; img.data[i + 3] = 255; }
    const file = path.join(projectDir, assetPath); await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, PNG.sync.write(img));
  }
  await writeTestTone(path.join(projectDir, 'assets/钟声.wav'), .1);
  await fs.writeFile(projectFile, JSON.stringify(projectSchema.parse(data))); await launch();
  await check('剧本：128 个角色按中文搜索，空结果不改值，Esc 取消，方向键选中末项只写一次', async () => {
    await enterStory(); const who = row().getByLabel('第1行说话人', { exact: true }); await expect(who).toHaveValue(firstSpeaker); await watchChoice(who);
    let input = await open(who); await input.fill('未创建的陌生旅客'); await expect(options().getByRole('option')).toHaveCount(0);
    await page.keyboard.press('Escape'); await expect(options()).toHaveCount(0); await expect(who).toBeFocused(); await expect(who).toHaveValue(firstSpeaker); await changes(0);
    input = await open(who, true); await input.fill('云舟'); await expect(options().getByRole('option')).toHaveCount(2);
    await expect(options()).toContainText('云舟·白昼'); await expect(options()).toContainText('云舟·深夜');
    await page.keyboard.press('ArrowDown'); await page.screenshot({ path: path.join(output, 'story-speaker-search.png') });
    await page.keyboard.press('Enter'); await expect(who).toHaveValue(chosenSpeaker); await changes(1);
    assert.equal((await laterStory()).speakerId, firstSpeaker); await button('撤销').click(); await expect(who).toHaveValue(firstSpeaker);
    await button('重做').click(); await expect(who).toHaveValue(chosenSpeaker); assert.equal(story(await save()).speakerId, chosenSpeaker);
  });
  await check('剧本解锁素材：只列图片和音频，同名图片按文件名与路径识别，选中取消无改动，明确确认并保存', async () => {
    await row().locator('.line-effect-chip[data-action-kind="unlock"]').click();
    let dialog = await assets('解锁素材', row());
    await expect(dialog.getByRole('button', { name: '预览资源 山岚', exact: true })).toHaveCount(2);
    await expect(dialog.getByRole('button', { name: '预览资源 钟声', exact: true })).toHaveCount(1);
    await expect(dialog.getByRole('button', { name: /预览资源 不可解锁/ })).toHaveCount(0);
    await pickNight(dialog, '城门_秋.png'); await dialog.getByRole('button', { name: '取消', exact: true }).click(); await expect(dialog).toHaveCount(0);
    await expect(row().getByRole('button', { name: '浏览解锁素材' })).toHaveAttribute('title', /午后_廊桥\.png/); assert.equal(story(await save()).actions.find(a => a.kind === 'unlock')?.assetId, firstImage);
    dialog = await assets('解锁素材', row()); await pickNight(dialog, '夜路'); await dialog.screenshot({ path: path.join(output, 'unlock-asset-picker.png') });
    await dialog.getByRole('button', { name: '使用所选资源', exact: true }).click(); await expect(dialog).toHaveCount(0);
    const saved = await save(); assert.equal(story(saved).actions.find(a => a.kind === 'unlock')?.assetId, secondImage);
  });
  await check('蓝图：在蓝图资源中按名称查找并打开真实蓝图', async () => {
    await page.locator('[data-workspace-tab="blueprint"]').click(); const target = field('蓝图资源'); await expect(target).toHaveValue('graph:journey_graph_0');
    const input = await open(target); await input.fill('灯火渐明'); const option = options().getByRole('option', { name: /灯火渐明/ });
    await expect(option).toHaveCount(1); await option.click(); await expect(target).toHaveValue('graph:journey_graph_23');
    await expect(page.locator(`.react-flow__node[data-id="${data.blueprints[23].nodes[0].id}"]`)).toBeVisible();
  });
  await check('界面画廊：弹窗内搜索分组参数；Esc 仅关搜索，点击参数只更新一次，已选分组条件单独保存', async () => {
    const dialog = await enterGallery(), condition = dialog.getByLabel('条件状态', { exact: true }); await expect(condition).toHaveValue('friendship_0'); await watchChoice(condition);
    let input = await open(condition); await input.fill(names.group);
    await expect(options().getByRole('option', { name: /岚色信任夜间/ })).toHaveCount(1); await expect(options().getByRole('option', { name: /岚色信任昼间/ })).toHaveCount(0);
    await page.keyboard.press('Escape'); await expect(options()).toHaveCount(0); await expect(dialog).toBeVisible(); await expect(condition).toBeFocused(); await changes(0);
    input = await open(condition); await input.fill(names.param); await expect(options().getByRole('option')).toHaveCount(2);
    await expect(options()).toContainText(names.group); await expect(options()).toContainText('剧情标记');
    await page.screenshot({ path: path.join(output, 'gallery-group-search.png') }); await options().getByRole('option', { name: /岚色信任夜间/ }).click();
    await expect(condition).toHaveValue(chosenParam); await changes(1); await dialog.getByRole('button', { name: '完成' }).click();
    await button('保存界面').click(); await expect(page.locator('.ui-save-status')).toHaveText('已保存');
    assert.deepEqual(getCondition(await read()), { kind: 'compare', variableId: chosenParam, operator: 'eq', value: 17 });
  });
  await check('参数集：只有两个值时保持原生选择，图片初始值能预览同名文件且类型正确', async () => {
    const details = await enterParameters(), storage = details.getByLabel('保存方式', { exact: true });
    await expect(storage.locator('option')).toHaveCount(2); await storage.focus(); await page.keyboard.press('ArrowDown'); await expect(storage).toHaveValue('local'); await expect(options()).toHaveCount(0);
    await page.keyboard.press('ArrowUp'); await expect(storage).toHaveValue('save');
    const dialog = await assets('初始值', details); await expect(dialog.getByRole('button', { name: /预览资源 (不可解锁|钟声)/ })).toHaveCount(0);
    await pickNight(dialog, '城门_秋'); await dialog.getByRole('button', { name: '使用所选资源', exact: true }).click(); await expect(dialog).toHaveCount(0); assert.equal(getParam(await save()), secondImage);
  });
  await check('长下拉：标题空白只关闭且不重开，标题文字与键盘/辅助点击仍可打开，选择同项不写入', async () => {
    const details = await enterParameters(); await details.locator('summary').filter({ hasText: '分组与引用' }).click();
    const target = details.getByLabel('所属参数集', { exact: true }); await watchChoice(target); await open(target);
    await clickLabelPart(target, 'blank'); await expect(popup()).toHaveCount(0);
    await clickLabelPart(target, 'blank'); await expect(popup()).toHaveCount(0); await expect(target).not.toBeFocused();
    await clickLabelPart(target, 'text'); await expect(search()).toBeFocused();
    await page.keyboard.press('Escape'); await expect(target).toBeFocused();
    await page.keyboard.press('ArrowDown'); await expect(search()).toBeFocused();
    await page.keyboard.press('Tab'); await expect(popup()).toHaveCount(0); await expect(target).not.toBeFocused();
    await page.keyboard.press('Shift+Tab'); await expect(target).toBeFocused();
    await target.evaluate(element => (element as HTMLSelectElement).click()); await expect(search()).toBeFocused();
    await search().fill(names.group); await options().getByRole('option', { name: names.group, exact: true }).click();
    await expect(popup()).toHaveCount(0); await expect(target).toHaveValue('friends'); await changes(0);
    // Short native selects share Field, but must retain their original keyboard behavior.
    const short = details.getByLabel('参数类型', { exact: true }); await clickLabelPart(short, 'blank'); await expect(short).not.toBeFocused();
    await clickLabelPart(short, 'text'); await expect(short).toBeFocused(); await page.keyboard.press('Escape'); await expect(popup()).toHaveCount(0);
  });
  await check('素材搜索：标题和预览间隙只关闭，Esc与选值后再次点击可展开，Tab和方向键保留', async () => {
    const details = await enterParameters(), target = details.getByRole('combobox', { name: '初始值', exact: true });
    const list = page.getByRole('listbox', { name: '初始值搜索结果', exact: true });
    await target.click(); await expect(list).toBeVisible(); await clickLabelPart(target, 'blank'); await expect(list).toHaveCount(0);
    await clickLabelPart(target, 'blank'); await expect(list).toHaveCount(0); await expect(target).not.toBeFocused();
    await target.click(); await expect(list).toBeVisible(); await clickLabelPart(target, 'asset-gap'); await expect(list).toHaveCount(0);
    await clickLabelPart(target, 'text'); await expect(list).toBeVisible(); await page.keyboard.press('Escape'); await expect(list).toHaveCount(0); await expect(target).toBeFocused();
    await target.click(); await expect(list).toBeVisible(); await target.fill('城门_秋'); await expect(list.getByRole('option')).toHaveCount(1);
    await list.getByRole('option').click(); await expect(list).toHaveCount(0); await expect(target).toBeFocused(); await expect(target).toHaveValue(names.image);
    await target.click(); await expect(list).toBeVisible(); await page.keyboard.press('Escape'); await page.keyboard.press('ArrowDown'); await expect(list).toBeVisible();
    await page.keyboard.press('Tab'); await expect(list).toHaveCount(0); await expect(details.getByRole('button', { name: '浏览初始值', exact: true })).toBeFocused();
    await page.keyboard.press('Shift+Tab'); await expect(target).toBeFocused(); await expect(list).toBeVisible();
    await clickLabelPart(target, 'asset-gap'); await expect(list).toHaveCount(0); assert.equal(getParam(await save()), secondImage);
    await page.screenshot({ path: path.join(output, 'choice-label-dismiss.png') });
  });
  await check('边界：大列表按可见范围渲染；同值重名仍区分位置，禁用分组和移除的控件不能产生修改', async () => {
    const tag = 'long-choice-boundary-probe';
    await page.evaluate(id => {
      const host = document.createElement('div'); host.id = id; Object.assign(host.style, { position: 'fixed', top: '85px', left: '130px', zIndex: '2', background: '#333' });
      const select = document.createElement('select'); select.setAttribute('aria-label', '长单选边界实例');
      const group = (name: string, disabled = false) => { const g = document.createElement('optgroup'); g.label = name; g.disabled = disabled; select.append(g); return g; };
      const permitted = group('可选集'); for (let i = 0; i < 1400; i++) permitted.append(new Option(`普通条目${i}`, `probe_${i}`));
      group('锁定集', true).append(new Option('禁止落笔', 'disabled_pool'));
      const duplicates = group('显示顺序'); duplicates.append(new Option('同值重名', 'equal'), new Option('同值重名', 'equal'));
      const marker = new Option('准备移除', 'will_leave'); duplicates.append(marker);
      select.addEventListener('change', () => { host.dataset.lastIndex = String(select.selectedIndex); host.dataset.count = String(Number(host.dataset.count ?? 0) + 1); });
      host.append(select); document.body.append(host);
    }, tag);
    const probe = page.locator('#' + tag), target = probe.locator('select');
    try {
      let input = await open(target); const all = await target.locator('option').count(), rendered = await options().getByRole('option').count();
      assert.equal(all, 1404); assert.ok(rendered > 0 && rendered < 45, `${all} 项只需渲染可见行，实际 ${rendered}`); evidence.virtualRows = { all, rendered };
      await input.fill('禁止落笔'); const disabled = options().getByRole('option', { name: /禁止落笔/ }); await expect(disabled).toBeDisabled();
      await page.keyboard.press('Enter'); await expect(target).toHaveValue('probe_0'); await expect(options()).toBeVisible();
      await input.fill('同值重名'); const equal = options().getByRole('option', { name: /同值重名/ }); await expect(equal).toHaveCount(2);
      assert.notEqual(await equal.nth(0).innerText(), await equal.nth(1).innerText()); await equal.nth(1).click(); await expect(target).toHaveValue('equal');
      await expect(probe).toHaveAttribute('data-last-index', '1402'); await expect(probe).toHaveAttribute('data-count', '1');
      input = await open(target); await input.fill('准备移除'); await expect(options().getByRole('option')).toHaveCount(1);
      await target.evaluate(e => (e as HTMLSelectElement).remove()); await expect(options()).toHaveCount(0);
      await expect(probe).toHaveAttribute('data-count', '1');
    } finally { await probe.evaluate(e => e.remove()); }
  });
  await check('关闭进程后重开，角色、解锁素材、画廊条件及参数初始值仍正确', async () => {
    const before = await read(); await close(); await launch(); await enterStory(); await expect(row().getByLabel('第1行说话人', { exact: true })).toHaveValue(chosenSpeaker);
    await row().locator('.line-effect-chip[data-action-kind="unlock"]').click(); await expect(row().getByRole('button', { name: '浏览解锁素材' })).toHaveAttribute('title', /夜路[\\/]城门_秋\.png/);
    const gallery = await enterGallery(); await expect(gallery.getByLabel('条件状态', { exact: true })).toHaveValue(chosenParam); await gallery.getByRole('button', { name: '完成' }).click();
    const details = await enterParameters(); await expect(details.getByRole('button', { name: '浏览初始值', exact: true })).toHaveAttribute('title', /夜路[\\/]城门_秋\.png/);
    assert.deepEqual(await read(), before); assert.deepEqual(errors, []); evidence.counts = { characters: data.characters.length, graphs: data.blueprints.length, parameters: data.variables.length };
  });
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.phase = phase; report.failure = error instanceof Error ? error.stack : String(error); process.exitCode = 1; console.error(report.failure);
  await app?.windows()[0]?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined);
} finally {
  try { await close(); const cleaned = await cleanVerificationDirectories(output, ['project', 'profile']); assert.deepEqual(cleaned.errors, []); }
  catch (error) { report.status = 'failed'; report.failure = `${report.failure ?? ''}\n${error}`; process.exitCode = 1; }
  await record(); console.log(output);
}
