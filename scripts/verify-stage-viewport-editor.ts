import assert from 'node:assert/strict';
import { openExtensionDisclosure } from './lib/extension-disclosure';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { createProject, type Project, type StageViewport } from '../src/core/model';
import { validateProject } from '../src/core/validate';
import { parseProject, saveProject } from '../src/desktop/project-store';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { openStoryMode } from './lib/story-workspace';
import { openUiPageSettings, selectUiDesignScheme } from './lib/ui-design-controls';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (installedExecutable) throw new Error('演出区域验收仅使用已编译的源码开发版。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const run = new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID().slice(0, 8);
const output = path.join(root, 'artifacts/stage-viewport-2026-11-25/desktop', run);
const isolated = path.join(output, 'fixture'), work = path.join(isolated, 'work');
const projectFile = path.join(work, 'project.vns.json');
const full: StageViewport = { x: 0, y: 0, width: 1, height: 1, fit: 'contain' };
const fixedButton = { x: .76, y: .76, width: .20, height: .12 };
const geometricKeys = ['x', 'y', 'width', 'height'] as const;
type Rect = Pick<StageViewport, typeof geometricKeys[number]>;
type Color = readonly [number, number, number];
const colors = [[43, 126, 158], [67, 139, 95], [191, 114, 57], [130, 76, 140]] as const;
const actorColor: Color = [244, 92, 165];
const checks: string[] = [], errors: string[] = [], processes: { pid?: number; exited: boolean }[] = [];
const bundles = new Set<string>(), evidence: Record<string, unknown> = {};
let app: ElectronApplication | undefined, page: Page | undefined, phase = '制作隔离工程', failure = '';

function fixture() {
  const project = createProject('演出区域桌面验收');
  project.width = 960; project.height = 540;
  project.resourceSettings!.syncFolders = false;
  project.assets = [
    { id: 'stage_image', name: '四色舞台定位图', kind: 'image', category: 'scene', path: 'assets/stage.png', width: 320, height: 180 },
    { id: 'actor_image', name: '演员定位图', kind: 'image', category: 'portrait', path: 'assets/actor.png', width: 120, height: 200 },
  ];
  project.characters = [{ id: 'stage_actor', name: '演出角色', color: '#f45ca5', expressions: [{ id: 'pose', name: '站立', assetId: 'actor_image' }] }];
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  passage.lines = [{ id: 'stage_line', text: '界面不随演出区域移动。', speakerId: 'stage_actor', actions: [
    { kind: 'background', assetId: 'stage_image', transition: 'none' },
    { kind: 'show', characterId: 'stage_actor', expressionId: 'pose', x: .54, y: .65, scale: .65, layer: 10, transition: 'none' },
  ] }];
  project.ui.instances = [{ id: 'stage_variant', name: '另一套界面', components: [] }];
  project.ui.pages = { say: { layout: 'custom', showQuickMenu: false } };
  project.ui.components.push(
    { id: 'fixed_hud', kind: 'button', page: 'say', name: '固定按钮', text: '历史', action: 'history', ...fixedButton, style: { background: '#202530' } },
    { id: 'dialogue_words', kind: 'text', page: 'say', name: '台词', binding: 'dialogue', text: '', x: .04, y: .89, width: .9, height: .09 },
  );
  return project;
}

const authored = fixture();
const read = async (): Promise<Project> => parseProject(JSON.parse(await fs.readFile(projectFile, 'utf8'))).project;
const disk = () => fs.readFile(projectFile, 'utf8');
const problems = (project: Project) => validateProject(project).filter(issue => issue.severity === 'error').map(issue => issue.message);
const record = (message: string) => { checks.push(message); console.log(`PASS ${checks.length}: ${message}`); };
const button = (name: string) => page!.getByRole('button', { name, exact: true });
const canvas = () => page!.locator('.ui-canvas');
const guide = () => canvas().locator('[data-stage-viewport-guide]');
const object = () => canvas().locator('[data-component-id="fixed_hud"]');
const row = () => page!.locator('[data-hierarchy-id="fixed_hud"]');
const group = () => page!.getByLabel('当前页面设置', { exact: true }).locator('[data-ui-inspector-group="演出区域"]');
const regionButton = (name: string) => group().getByRole('button', { name, exact: true });
const field = (key: typeof geometricKeys[number]) => group().locator(`[data-stage-viewport-field="${key}"]`);
const fitField = () => group().getByLabel('演出区域显示方式', { exact: true });
const useFullScreen = () => regionButton('演出区域使用全屏').click();
const inheritRegion = () => regionButton('恢复继承演出区域').click();
const baseRegion = (project: Project) => project.ui.pages?.say?.stageViewport;
const childRegion = (project: Project) => project.ui.instances?.find(scheme => scheme.id === 'stage_variant')?.pages?.say?.stageViewport;
const settle = () => page!.evaluate(async () => { await document.fonts.ready; await new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))); });
const shot = (name: string) => page!.screenshot({ path: path.join(output, name + '.png') });

async function image(name: string, width: number, height: number, color: (horizontal: number, vertical: number) => Color) {
  const png = new PNG({ width, height });
  for (let vertical = 0; vertical < height; vertical++) for (let horizontal = 0; horizontal < width; horizontal++) {
    const offset = (vertical * width + horizontal) * 4;
    png.data.set(color(horizontal / width, vertical / height), offset);
    png.data[offset + 3] = 255;
  }
  await fs.writeFile(path.join(work, 'assets', name + '.png'), PNG.sync.write(png));
}

async function launch() {
  app = await launchDesktopFixture({ root, projectFile, profile: path.join(isolated, 'profile') });
  page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => {
    const editor = BrowserWindow.getAllWindows()[0];
    if (editor.isMaximized()) editor.unmaximize();
    editor.setContentSize(1500, 950); editor.webContents.setBackgroundThrottling(false);
  });
  await expect(page.locator('.project-title strong')).toHaveText(authored.name, { timeout: 45_000 });
  assert.equal(fileURLToPath(page.url()), path.join(root, 'dist/index.html'));
  await page.evaluate('globalThis.__name = value => value');
  for (const name of await page.locator('script[type="module"][src]').evaluateAll(scripts => scripts.map(script => (script as HTMLScriptElement).src.split('/').pop()!))) bundles.add(name);
  assert.ok(bundles.size, '入口必须载入编译后的模块。');
}

async function close() {
  if (!app) return;
  const child = app.process();
  const entry = { pid: child.pid, exited: false }; processes.push(entry);
  await app.close();
  await expect.poll(() => child.exitCode !== null || child.signalCode !== null).toBe(true);
  entry.exited = true; app = undefined; page = undefined;
}

async function design(section = '演出区域') {
  await page!.locator('[data-workspace-tab="ui"]').click();
  await page!.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '设计', exact: true }).click();
  await page!.getByLabel('设计页面', { exact: true }).selectOption('say');
  await expect(object()).toBeVisible();
  await openUiPageSettings(page!, section);
  await settle();
}

async function save() {
  const action = button('保存界面');
  if (await action.isEnabled()) await action.click();
  await expect(page!.locator('.ui-save-status')).toHaveAttribute('data-dirty', 'false');
  await expect(page!.locator('.dirty-dot')).toHaveCount(0);
  return read();
}

async function bounds(target: Locator) {
  const rect = await target.boundingBox();
  assert.ok(rect && rect.width > 0 && rect.height > 0, '画面上的对象必须有可测量的范围：' + target.toString());
  return rect;
}

async function relative(frame: Locator, target: Locator): Promise<Rect> {
  const outer = await bounds(frame), inner = await bounds(target);
  return { x: (inner.x - outer.x) / outer.width, y: (inner.y - outer.y) / outer.height, width: inner.width / outer.width, height: inner.height / outer.height };
}

function near(rect: Rect, expected: Rect, tolerance: number, message: string) {
  for (const key of geometricKeys) assert.ok(Math.abs(rect[key] - expected[key]) <= tolerance, `${message} ${key}: 实测 ${rect[key]}，期望 ${expected[key]}，容差 ${tolerance}`);
}

async function values(): Promise<Rect> {
  const [left, top, width, height] = await Promise.all(geometricKeys.map(async key => Number(await field(key).inputValue()) / 100));
  return { x: left, y: top, width, height };
}

async function editLegacyRegionValues(region: StageViewport) {
  for (const key of geometricKeys) {
    const edit = field(key), text = String(Math.round(region[key] * 100));
    await edit.fill(text); await edit.press('Tab');
    await expect(edit).toHaveValue(text);
  }
  await fitField().selectOption(region.fit);
  near(await values(), region, .0001, '自定义区域后的数值');
}

async function editRegion(editing: boolean) {
  const action = editing ? '编辑演出区域' : '结束演出区域编辑', next = editing ? '结束演出区域编辑' : '编辑演出区域';
  await regionButton(action).click();
  await expect(regionButton(next)).toHaveAttribute('aria-pressed', String(editing));
  await expect(guide()).toHaveCount(editing ? 1 : 0);
  await settle();
}

async function dragRegion(mode: 'move' | 'resize', delta: { x: number; y: number }, cancel = false) {
  const target = guide().locator(`[data-stage-viewport-handle="${mode === 'move' ? 'move' : 'se'}"]`);
  await target.scrollIntoViewIfNeeded();
  const frame = await bounds(canvas()), handle = await bounds(target);
  const start = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
  const before = await relative(canvas(), guide());
  await page!.mouse.move(start.x, start.y); await page!.mouse.down();
  try {
    await page!.mouse.move(start.x + frame.width * delta.x, start.y + frame.height * delta.y, { steps: 8 });
    await settle();
    const during = await relative(canvas(), guide());
    near(during, mode === 'move' ? { ...before, x: before.x + delta.x, y: before.y + delta.y }
      : { ...before, width: before.width + delta.x, height: before.height + delta.y }, .009, '拖动中的导框应跟随指针');
    if (cancel) await page!.keyboard.press('Escape');
  } finally { await page!.mouse.up(); }
  await settle();
  if (cancel) near(await relative(canvas(), guide()), before, .002, '取消拖动后导框退回原处');
}

const backgroundColor = (horizontal: number, vertical: number): Color => colors[(horizontal < .26 ? 0 : 1) + (vertical < .66 ? 0 : 2)];
function visiblePixels(png: PNG, matches: readonly Color[]): Rect {
  let left = png.width, right = -1, top = png.height, bottom = -1;
  for (let vertical = 0; vertical < png.height; vertical++) for (let horizontal = 0; horizontal < png.width; horizontal++) {
    const offset = (vertical * png.width + horizontal) * 4;
    if (!matches.some(color => color.every((value, channel) => Math.abs(value - png.data[offset + channel]) < 5))) continue;
    left = Math.min(left, horizontal); right = Math.max(right, horizontal);
    top = Math.min(top, vertical); bottom = Math.max(bottom, vertical);
  }
  assert.ok(right > left && bottom > top, '截图中未找到测试图像的颜色。');
  return { x: left / png.width, y: top / png.height, width: (right - left + 1) / png.width, height: (bottom - top + 1) / png.height };
}

async function storyImage(name: string, region: StageViewport) {
  await openStoryMode(page!, 'script');
  await page!.locator('#line-stage_line textarea').click();
  const preview = page!.locator('.story-preview-content'), screen = preview.locator('.preview-stage-viewport');
  await expect(screen.locator('.text-stage-background')).toBeVisible();
  await screen.locator('.text-stage-background').evaluate(element => (element as HTMLImageElement).decode());
  await screen.locator('[data-character-id="stage_actor"] img').evaluate(element => (element as HTMLImageElement).decode());
  await expect(screen.locator('[data-preview-component-id="dialogue_words"]')).toContainText('界面不随演出区域移动。');
  const hud = await relative(screen, screen.locator('[data-preview-component-id="fixed_hud"]'));
  near(hud, fixedButton, .012, '剧情预览固定按钮的页面坐标');
  await settle();
  const picture = PNG.sync.read(await screen.screenshot({ path: path.join(output, name + '.png') }));
  const scale = region.fit === 'contain' ? Math.min(region.width, region.height) : Math.max(region.width, region.height);
  const content = { x: region.x + (region.width - scale) / 2, y: region.y + (region.height - scale) / 2, width: scale, height: scale };
  const drawn = visiblePixels(picture, colors), actor = visiblePixels(picture, [actorColor]);
  near(drawn, region.fit === 'cover' ? region : content, Math.max(.009, 3 / picture.height), '背景实际绘制范围');
  const actorWidth = 120 * .65 / authored.width * scale, actorHeight = 200 * .65 / authored.height * scale;
  near(actor, { x: content.x + .54 * scale - actorWidth / 2, y: content.y + .65 * scale - actorHeight, width: actorWidth, height: actorHeight }, Math.max(.012, 3 / picture.height), '角色实际绘制范围');
  for (const [horizontal, vertical] of [[.20, .18], [.33, .28], [.30, .60], [.30, .72], [.72, .70]]) {
    const targetX = content.x + horizontal * scale, targetY = content.y + vertical * scale;
    if (targetX < region.x + .01 || targetX > region.x + region.width - .01 || targetY < region.y + .01 || targetY > region.y + region.height - .01) continue;
    const offset = (Math.floor(targetY * picture.height) * picture.width + Math.floor(targetX * picture.width)) * 4;
    const wanted = backgroundColor(horizontal, vertical);
    assert.ok(wanted.every((value, channel) => Math.abs(value - picture.data[offset + channel]) < 6), `${name} 内容定位点 ${horizontal},${vertical} 的颜色不符。`);
  }
  evidence[name] = { region, content, drawn, actor, hud, screenshotSize: [picture.width, picture.height] };
}

const manager = () => page!.getByRole('dialog', { name: '扩展', exact: true });
const extensionAction = (name: string) => manager().getByRole('button', { name, exact: true });
const pick = (filename: string) => app!.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, filename);

async function packagePage(region: StageViewport) {
  const before = await disk(), share = path.join(isolated, 'share');
  await fs.mkdir(share, { recursive: true });
  await button('扩展').click();
  await extensionAction('制作扩展…').click();
  const author = page!.getByRole('dialog', { name: '制作扩展', exact: true });
  await author.getByRole('group', { name: '要分享的页面', exact: true }).getByRole('checkbox', { name: /对话页/ }).check();
  await author.getByLabel('扩展名称', { exact: true }).fill('带演出区域的对话页');
  await author.getByLabel('作者', { exact: true }).fill('验收作者');
  await author.getByLabel('许可', { exact: true }).fill('仅供桌面验收');
  await author.getByRole('button', { name: '检查内容', exact: true }).click();
  const review = author.getByRole('region', { name: '导出预览', exact: true });
  await expect(review).toContainText('包含 1 个页面。');
  await expect(review.getByRole('alert')).toHaveCount(0);
  await pick(share);
  await review.getByRole('button', { name: '选择文件夹并保存', exact: true }).click();
  await expect(author.getByRole('heading', { name: '扩展已保存' })).toBeVisible();
  await author.getByRole('button', { name: '完成', exact: true }).click();
  await extensionAction('关闭扩展').click();
  const folders = await fs.readdir(share); assert.equal(folders.length, 1);
  const directory = path.join(share, folders[0]), manifestPath = path.join(directory, 'extension.vns.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  const content = parseProject(JSON.parse(await fs.readFile(path.join(directory, 'project.vns.json'), 'utf8'))).project;
  assert.deepEqual(baseRegion(content), region);
  assert.deepEqual(content.assets, []); assert.deepEqual(content.characters, []);
  assert.equal(JSON.stringify(content).includes('界面不随演出区域移动。'), false);
  assert.deepEqual(manifest.provides, [{ kind: 'page', id: 'page_say', name: '对话页', slot: 'say' }]);
  assert.equal(await disk(), before);
  evidence.package = { provides: manifest.provides, stage: baseRegion(content), assets: content.assets.length, characters: content.characters.length };
  return { id: String(manifest.id), manifestPath };
}

async function packageRoundTrip(source: { id: string; manifestPath: string }, region: StageViewport) {
  const previous = await read();
  assert.equal(previous.ui.activeInstanceId, 'stage_variant');
  assert.equal(childRegion(previous), null);
  await button('扩展').click();
  await pick(source.manifestPath);
  await extensionAction('选择本地扩展…').click();
  const item = manager().locator(`[data-extension-id="${source.id}"]`);
  await item.click();
  async function confirm(action: string, accept: string) {
    if (action === '移除扩展') await openExtensionDisclosure(manager(), '管理已添加的内容');
    await extensionAction(action).click();
    const review = manager().getByRole('region', { name: '影响预览', exact: true });
    await expect(review).toBeVisible();
    const impact = await review.innerText();
    await expect(review.getByRole('alert')).toHaveCount(0);
    await review.getByRole('button', { name: accept, exact: true }).click();
    await expect(review).toBeHidden();
    return impact;
  }
  const adding = await confirm('添加到项目', '确认添加');
  assert.deepEqual((await read()).ui, previous.ui);
  await extensionAction('本项目使用').click();
  await item.click();
  const adopting = await confirm('用作对话页', '确认采用');
  const adopted = await read();
  assert.deepEqual(childRegion(adopted), region); assert.deepEqual(baseRegion(adopted), region);
  assert.deepEqual(adopted.nodes, previous.nodes); assert.deepEqual(adopted.assets, previous.assets);
  await shot('07-package-adopted');
  const restoring = await confirm('恢复原对话页', '确认恢复');
  assert.deepEqual((await read()).ui, previous.ui);
  await confirm('移除扩展', '确认移除');
  const removed = await read();
  assert.deepEqual({ ...removed, schemaVersion: previous.schemaVersion }, previous);
  await extensionAction('关闭扩展').click();
  evidence.impacts = { adding, adopting, restoring };
}

async function exercise() {
  await fs.mkdir(path.join(work, 'assets'), { recursive: true });
  await image('stage', 320, 180, backgroundColor);
  await image('actor', 120, 200, () => actorColor);
  const initial = (await saveProject(projectFile, authored)).project;
  assert.deepEqual(problems(initial), []);
  const unconfiguredFile = await disk();
  phase = '启动已编译的桌面编辑器';
  await launch();

  phase = '未配置的工程仍然全屏';
  await storyImage('01-full-screen', full);
  const newSettings = () => page!.getByLabel('当前页面设置', { exact: true });
  await design('演出显示');
  await expect(button('保存界面')).toBeDisabled();
  await expect(newSettings().getByText('在对象上配置', { exact: true })).toBeVisible();
  await expect(group()).toHaveCount(0);
  await expect(newSettings().getByRole('button', { name: '自定义演出区域', exact: true })).toHaveCount(0);
  await expect(field('width')).toHaveCount(0);
  assert.equal(baseRegion(await read()), undefined);
  assert.equal(await disk(), unconfiguredFile);
  record('未配置时剧本实际画面仍然铺满；页面只提示使用新的组件，旧设置不出现，也不产生草稿。');

  phase = '打开带已有演出区域的旧档并编辑';
  await close();
  const legacy = structuredClone(initial);
  legacy.schemaVersion = 5;
  legacy.ui.pages!.say!.stageViewport = { x: .1, y: .1, width: .8, height: .75, fit: 'contain' };
  await saveProject(projectFile, legacy);
  const oldFile = await disk();
  await launch(); await design();
  const requested: StageViewport = { x: .12, y: .12, width: .42, height: .62, fit: 'contain' };
  await editLegacyRegionValues(requested);
  await editRegion(true);
  near(await relative(canvas(), guide()), requested, .008, '从数值建立区域后，画布导框应对齐');
  near(await relative(canvas(), object()), fixedButton, .01, '画布里的固定按钮');
  await shot('02-authoring');

  phase = '拖动区域、缩放手柄和撤销重做';
  const moveBy = { x: .06, y: .04 }, growBy = { x: .07, y: .05 };
  await dragRegion('move', { x: -.03, y: .025 }, true);
  near(await values(), requested, .001, '按 Esc 取消时不提交拖动');
  await dragRegion('move', moveBy);
  const moved = await values();
  near(moved, { ...requested, x: requested.x + moveBy.x, y: requested.y + moveBy.y }, .009, '鼠标平移应更改起点、不改尺寸');
  await dragRegion('resize', growBy);
  const resized = await values();
  near(resized, { ...moved, width: moved.width + growBy.x, height: moved.height + growBy.y }, .009, '拖动右下手柄应更改尺寸、不改起点');
  near(await relative(canvas(), guide()), resized, .008, '鼠标释放后导框与数值应一致');
  await page!.locator('.app-header').getByRole('button', { name: '撤销', exact: true }).click();
  near(await values(), moved, .001, '一次撤销应回到缩放前');
  await page!.locator('.app-header').getByRole('button', { name: '撤销', exact: true }).click();
  near(await values(), requested, .001, '再撤销一次应回到平移前');
  for (const previous of [moved, resized]) {
    await page!.locator('.app-header').getByRole('button', { name: '重做', exact: true }).click();
    near(await values(), previous, .001, '一次重做对应一次完整拖动');
  }
  await editRegion(false);
  await object().click();
  await expect(row()).toHaveAttribute('aria-selected', 'true');
  near(await relative(canvas(), object()), fixedButton, .01, '结束编辑后点选固定按钮不会移动它');
  assert.equal(await disk(), oldFile, '草稿没有保存前不改工程。');
  const adapted = await save(), contained = baseRegion(adapted);
  assert.ok(contained && contained.fit === 'contain');
  assert.equal(adapted.schemaVersion, 5);
  near(contained, resized, .001, '保存的区域和字段显示应一致');
  assert.deepEqual(adapted.nodes, initial.nodes); assert.deepEqual(adapted.ui.components, initial.ui.components);
  assert.deepEqual(problems(adapted), []);
  evidence.gestures = { requested, moveBy, moved, growBy, resized, saved: contained };
  record('属性数值、画布导框和鼠标位移相符，Esc 能取消未完成的拖动，拖一次可撤销或重做一次；结束区域编辑后画布可以直接选中普通按钮，控件数据及剧本原样保留。');

  phase = '保存重开与完整显示、填充裁切';
  const savedFile = await disk();
  await close(); await launch();
  await storyImage('03-contained', contained);
  await design();
  assert.equal(await disk(), savedFile);
  near(await values(), contained, .001, '重开后的区域数值');
  await fitField().selectOption('cover');
  const filled = await save(), covered = baseRegion(filled);
  assert.deepEqual(covered, { ...contained, fit: 'cover' });
  assert.ok(covered);
  await storyImage('04-covered', covered);
  record('关窗重开保留区域。实际剧本预览截图里，完整显示会留边，填充会裁切；四色定位点和角色的实际像素位置按同一比例变化，固定按钮与台词仍在整页上。');

  phase = '把区域随对话页做成扩展';
  await design();
  const source = await packagePage(covered);
  record('从编辑器制作对话页扩展：包里的页面带着保存的演出区域，不带作品剧情、角色或舞台图片，制作本身没有改写作品。');

  phase = '派生方案显式全屏';
  await selectUiDesignScheme(page!, 'stage_variant');
  await openUiPageSettings(page!, '演出区域');
  await expect(field('x')).toHaveJSProperty('readOnly', true);
  await expect(fitField()).toBeDisabled();
  near(await values(), covered, .001, '派生方案首次打开应继承父区域');
  await useFullScreen();
  const overridden = await save();
  assert.equal(childRegion(overridden), null); assert.deepEqual(baseRegion(overridden), covered);
  await storyImage('05-variant-full-screen', full);
  record('派生方案能单独设为全屏，选择持久化为显式全屏，剧本预览也确实铺满；上级演出区域未被修改。');

  phase = '添加、采用与恢复演出区域';
  await design();
  await packageRoundTrip(source, covered);
  record('添加扩展不改变当前页面；只在派生方案中采用后才套用包的区域，恢复后取回显式全屏，移除扩展不改变本地页面或剧本。');

  phase = '派生方案恢复继承后重新打开';
  await openUiPageSettings(page!, '演出区域');
  await inheritRegion();
  const inherited = await save();
  assert.equal(childRegion(inherited), undefined); assert.deepEqual(baseRegion(inherited), covered);
  assert.deepEqual(inherited.ui.components, initial.ui.components); assert.deepEqual(inherited.nodes, initial.nodes);
  assert.deepEqual(problems(inherited), []);
  const finalFile = await disk();
  await close(); await launch();
  await storyImage('08-variant-inherited', covered);
  await design();
  near(await values(), covered, .001, '重新打开后仍读取上级的演出区域');
  assert.equal(await disk(), finalFile);
  await shot('09-reopened');
  record('恢复继承会移除本地覆盖。再次关窗重开，父区域重新作用于派生方案，画面、角色和正常界面的定位都正确。');
  assert.deepEqual(errors, []);
}

try {
  await exercise();
} catch (error) {
  failure = error instanceof Error ? error.stack ?? error.message : String(error);
  process.exitCode = 1;
  console.error(`FAILED during ${phase}\n${failure}`);
  if (page && !page.isClosed()) await shot('failure').catch(() => undefined);
} finally {
  try { await close(); } catch (error) { failure += '\n' + String(error); process.exitCode = 1; }
  const cleanup = await cleanVerificationDirectories(output, ['fixture']);
  if (cleanup.errors.length) process.exitCode = 1;
  const report = { passed: !failure && !cleanup.errors.length, phase, checks, errors, renderer: [...bundles], processes, evidence, failure, cleanup };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(path.join(output, 'report.json'));
}
