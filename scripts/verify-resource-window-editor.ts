import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { createProject, projectSchema } from '../src/core/model';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { fitBlueprintCanvas } from './lib/blueprint-canvas';
import { expectCandidate, install, packageSource } from '../tests/helpers/extension-packages';
import { currentScriptText } from '../src/core/script-text';
import { projectToText } from '../src/core/text-script';
import { saveProject } from '../src/desktop/project-store';
import { storyFlowVoiceWav } from '../tests/fixtures/story-flow-editor';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

assert.equal(process.platform, 'win32'); assert.ok(!installedExecutable); assert.deepEqual(process.argv.slice(2), []);
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const parent = path.resolve(process.env.VNS_ARTIFACT_ROOT ?? path.join(root, 'artifacts/package-workflow-2026-11-27'), 'resource-window');
assert.ok(parent.startsWith(path.join(root, 'artifacts') + path.sep));
await fs.mkdir(parent, { recursive: true });
assert.equal((await fs.realpath(parent)).toLowerCase(), parent.toLowerCase());
const output = await fs.mkdtemp(path.join(parent, 'run-'));
const fixture = path.join(output, 'fixture'), profile = path.join(output, 'profile'), temp = path.join(fixture, 'temp');
const projectFile = path.join(fixture, 'first/project.vns.json'), otherFile = path.join(fixture, 'second/project.vns.json');
const author = createProject('隔离扩展作者');
author.assets.push({ id: 'guard_image', name: '包内保护图片', kind: 'image', path: 'assets/guard.png' });
const guardGraph = createBlueprintGraph('effect', '保护图片演出'), guardNode = blueprintNodeDefaults('showBackground', 1);
guardNode.properties.assetId = 'guard_image'; guardGraph.nodes.push(guardNode);
guardGraph.links.push({ id: 'show_guard_image', fromNodeId: guardGraph.nodes[0].id, fromPinId: 'exec', toNodeId: guardNode.id, toPinId: 'exec_in' }); author.blueprints.push(guardGraph);
const source = expectCandidate(install(createProject('资源双窗验收 · 第一部'), packageSource('fixture.window.guard', '1.0.0', author, [{ kind: 'blueprint', id: guardGraph.id, name: guardGraph.name }]))), line = '在灯塔下等你。';
const guarded = source.assets.find(asset => asset.name === '包内保护图片')!; assert.ok(guarded);
source.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
source.assets.push({ id: 'window_image', name: '雨夜幕布', kind: 'image', category: 'scene', path: 'assets/rain.png' }, { id: 'window_voice', name: '雨夜配音', kind: 'audio', category: 'voice', path: 'assets/voice.wav' });
source.nodes = [{ kind: 'passage', id: 'window_passage', name: '灯塔', sceneId: source.scenes[0].id, x: 40, y: 40, lines: [{ id: 'window_line', text: line, actions: [] }] }];
source.entryId = 'window_passage'; source.scriptText = currentScriptText(projectToText(source));
const second = createProject('资源双窗验收 · 同 ID 副本'); second.id = source.id;
const graph = createBlueprintGraph('function', '跨窗素材引用'); graph.id = 'window_graph';
const background = blueprintNodeDefaults('showBackground', 1); background.id = 'window_bg_node'; graph.nodes.push(background); source.blueprints.push(graph); second.blueprints.push(structuredClone(graph));
const repeatedAsset = source.assets.find(asset => asset.id === 'window_image')!; second.assets.push({ ...repeatedAsset, name: '同 ID 的另一张图片' });
const checks: string[] = [], screenshots: string[] = [], pageErrors: string[] = [];
const dragDiagnostics: Record<string, unknown>[] = [];
let app: ElectronApplication | undefined, main: Page | undefined, resource: Page | undefined, failure: unknown, phase = '准备隔离工程', normalExit = false;
let child: ReturnType<ElectronApplication['process']> | undefined;
const mainPage = () => main!, windowPage = () => resource!;
const input = () => mainPage().getByRole('textbox', { name: '中文文本剧本', exact: true });
const dock = () => mainPage().locator('.content-browser.content-dock');
const dialog = () => mainPage().getByRole('dialog', { name: '将素材添加到台词' });
const snapshot = async () => { const context = await windowPage().evaluate(() => window.studio!.getContentWindowContext!()); assert.ok(context); return context; };
const watch = (page: Page) => { page.setDefaultTimeout(15000); page.on('pageerror', error => pageErrors.push(error.message)); };
async function shot(name: string) {
  for (const [surface, page] of [['main', main], ['resource', resource]] as const) if (page && !page.isClosed()) {
    const file = `${name}-${surface}.png`; await page.screenshot({ path: path.join(output, file) }); screenshots.push(file);
  }
}
async function openDetached(action: () => Promise<unknown>) {
  const [page] = await Promise.all([app!.waitForEvent('window'), action()]);
  resource = page; watch(page); await expect(page.locator('main[aria-label="独立资源窗口"]')).toBeVisible();
  assert.equal(new URL(page.url()).hash, '#content-browser');
}
async function closeFromResource(action: (page: Page) => Promise<unknown>) {
  const page = windowPage(), closed = page.waitForEvent('close');
  await Promise.all([closed, action(page).catch(error => { if (!page.isClosed()) throw error; })]);
}
async function arrange() {
  return app!.evaluate(({ BrowserWindow, screen }) => {
    const resourceWindow = BrowserWindow.getAllWindows().find(entry => entry.webContents.getURL().endsWith('#content-browser'))!;
    const editor = BrowserWindow.getAllWindows().find(entry => entry !== resourceWindow)!;
    const { workArea } = screen.getDisplayMatching(editor.getBounds());
    if (editor.isMaximized()) editor.unmaximize();
    editor.setBounds({ x: workArea.x, y: workArea.y, width: Math.min(1450, workArea.width), height: Math.min(890, workArea.height) });
    const width = Math.min(620, workArea.width), height = Math.min(640, workArea.height);
    resourceWindow.setBounds({ x: workArea.x + workArea.width - width, y: workArea.y, width, height });
    editor.show(); editor.moveTop(); editor.focus(); resourceWindow.show(); resourceWindow.moveTop(); resourceWindow.focus();
    return { requestedWidth: width, bounds: resourceWindow.getBounds(), movable: resourceWindow.isMovable(), resizable: resourceWindow.isResizable(), modal: resourceWindow.isModal(), child: resourceWindow.getParentWindow() !== null, editor: editor.id, resource: resourceWindow.id };
  });
}
type Point = { x: number; y: number };
async function crossWindowDrag(assetId: string, from: Point, to: Point) {
  const events: Record<string, unknown[]> = {};
  const cdp = process.env.VNS_RESOURCE_DRAG_DRIVER === 'chromium';
  const listeners = await Promise.all(([["source", windowPage()], ["destination", mainPage()]] as const).map(async ([side, surface]) => {
    await surface.evaluate('globalThis.__name ??= value => value');
    const records = await surface.evaluateHandle(() => {
      const trace: { type: string; target: string; key?: string; types?: string[]; x: number; y: number; trusted: boolean }[] = [];
      const handler = (event: Event) => {
        if (!(event instanceof MouseEvent) || !(event.target instanceof Element)) return;
        const record = { type: event.type, target: `${event.target.tagName}.${event.target.getAttribute('class') ?? ''}`, key: event.target.closest<HTMLElement>('[data-content-key]')?.dataset.contentKey, types: event instanceof DragEvent ? [...(event.dataTransfer?.types ?? [])] : undefined, x: event.clientX, y: event.clientY, trusted: event.isTrusted };
        if (event.type !== 'dragover' || trace.at(-1)?.type !== 'dragover') trace.push(record); else trace[trace.length - 1] = record;
      };
      const kinds = ['mousedown', 'dragstart', 'dragover', 'drop', 'dragend', 'mouseup'];
      for (const kind of kinds) window.addEventListener(kind, handler, true);
      return { trace, end: () => { for (const kind of kinds) window.removeEventListener(kind, handler, true); } };
    });
    return { records, side };
  }));
  const points = await app!.evaluate(({ BrowserWindow, screen }, args) => {
    const resourceWindow = BrowserWindow.getAllWindows().find(entry => entry.webContents.getURL().endsWith('#content-browser'))!;
    const editor = BrowserWindow.getAllWindows().find(entry => entry !== resourceWindow)!;
    const order = { editor: editor.isAlwaysOnTop(), resource: resourceWindow.isAlwaysOnTop() };
    const area = resourceWindow.getContentBounds(), destination = editor.getContentBounds();
    const scale = resourceWindow.webContents.getZoomFactor(), targetScale = editor.webContents.getZoomFactor();
    return { start: screen.dipToScreenPoint({ x: Math.round(area.x + args.from.x * scale), y: Math.round(area.y + args.from.y * scale) }), end: screen.dipToScreenPoint({ x: Math.round(destination.x + args.to.x * targetScale), y: Math.round(destination.y + args.to.y * targetScale) }), sourceHandle: resourceWindow.getNativeWindowHandle().readUInt32LE(), targetHandle: editor.getNativeWindowHandle().readUInt32LE(), processId: process.pid, sourceContent: area, targetContent: destination, sourceBounds: resourceWindow.getBounds(), targetBounds: editor.getBounds(), sourceZoom: scale, targetZoom: targetScale, editorId: editor.id, resourceId: resourceWindow.id, order };
  }, { from, to });
  const native = String.raw`$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class VnsDrag {
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int X,Y; }
  [DllImport("user32")] public static extern bool SetProcessDPIAware();
  [DllImport("user32")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32")] public static extern bool GetCursorPos(out Point value);
  [DllImport("user32")] public static extern bool SetCursorPos(int x,int y);
  [DllImport("user32")] public static extern IntPtr WindowFromPoint(Point p);
  [DllImport("user32")] public static extern IntPtr GetAncestor(IntPtr handle,uint type);
  [DllImport("user32")] public static extern uint GetWindowThreadProcessId(IntPtr handle,out uint processId);
  [DllImport("user32")] public static extern void mouse_event(uint flags,uint x,uint y,uint data,UIntPtr extra);
  public static long Owner(int x,int y) { return GetAncestor(WindowFromPoint(new Point{X=x,Y=y}),2).ToInt64(); }
  public static uint ProcessId(long handle) { uint result; GetWindowThreadProcessId(new IntPtr(handle),out result); return result; }
}
'@
[void][VnsDrag]::SetThreadDpiAwarenessContext([IntPtr](-4))
$sx=${points.start.x}; $sy=${points.start.y}; $tx=${points.end.x}; $ty=${points.end.y}
$source=[VnsDrag]::Owner($sx,$sy); $target=[VnsDrag]::Owner($tx,$ty)
$sourceProcess=[VnsDrag]::ProcessId($source); $targetProcess=[VnsDrag]::ProcessId($target)
$matched=($source -eq ${points.sourceHandle} -and $target -eq ${points.targetHandle} -and $sourceProcess -eq ${points.processId} -and $targetProcess -eq ${points.processId})
Write-Output (ConvertTo-Json -Compress @{ matched=$matched; sourceHandle=$source; targetHandle=$target; sourcePid=$sourceProcess; targetPid=$targetProcess })
if (-not $matched) { throw '端点不属于本次验收的预期窗口和进程，未按下鼠标。' }
$previous = New-Object 'VnsDrag+Point'; if (-not [VnsDrag]::GetCursorPos([ref]$previous)) { throw 'Windows 不允许读取当前输入桌面的指针，本次未发出按键或拖放。' }
if (-not [VnsDrag]::SetCursorPos($sx,$sy)) { throw 'Windows 不允许定位当前输入桌面的指针，本次未发出按键或拖放。' }
$position = New-Object 'VnsDrag+Point'
if (-not [VnsDrag]::GetCursorPos([ref]$position) -or $position.X -ne $sx -or $position.Y -ne $sy) { [void][VnsDrag]::SetCursorPos($previous.X,$previous.Y); throw "指针停在 ($($position.X),$($position.Y))，未到达隔离窗口目标 ($sx,$sy)，本次未发出按键或拖放。" }
try {
 Start-Sleep -Milliseconds 100
 [VnsDrag]::mouse_event(2,0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 90
 for ($step=1;$step -le 48;$step++) { [void][VnsDrag]::SetCursorPos([int]($sx+($tx-$sx)*$step/48),[int]($sy+($ty-$sy)*$step/48)); Start-Sleep -Milliseconds 16 }
 Start-Sleep -Milliseconds 160
} finally { [VnsDrag]::mouse_event(4,0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 100; [void][VnsDrag]::SetCursorPos($previous.X,$previous.Y) }`;
  let observed = '';
  try {
    await app!.evaluate(({ BrowserWindow }, { editorId, resourceId }) => {
      const editor = BrowserWindow.fromId(editorId)!, resource = BrowserWindow.fromId(resourceId)!;
      editor.show(); editor.setAlwaysOnTop(true); editor.moveTop(); editor.focus();
      resource.show(); resource.setAlwaysOnTop(true); resource.moveTop(); resource.focus();
    }, points);
    if (cdp) {
      const source = windowPage().locator(`[data-content-key="asset:${assetId}"]`);
      const items = await source.evaluate(element => {
        const transfer = new DataTransfer();
        element.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: transfer }));
        return [...transfer.types].map(mimeType => ({ mimeType, data: transfer.getData(mimeType) }));
      });
      assert.ok(items.some(item => item.mimeType === 'application/vnd.vns.resource-session'));
      assert.equal(items.find(item => item.mimeType === 'application/vns-asset')?.data, assetId);
      const destination = await mainPage().context().newCDPSession(mainPage());
      try {
        for (const type of ['dragEnter', 'dragOver', 'drop'] as const) await destination.send('Input.dispatchDragEvent', { type, ...to, data: { items, dragOperationsMask: 1 } });
        observed = JSON.stringify({ driver: 'Chromium CDP', sourceEvent: 'synthetic dragstart on rendered card', types: items.map(item => item.mimeType), nativePointer: false });
      } finally {
        await destination.detach();
      }
    } else {
      const result = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', Buffer.from(native, 'utf16le').toString('base64')], { windowsHide: true, timeout: 30000, env: { ...process.env, TMP: temp, TEMP: temp } });
      observed = result.stdout.trim();
    }
  } catch (error) {
    observed = String((error as { stdout?: string }).stdout ?? '').trim();
    const stderr = String((error as { stderr?: string }).stderr ?? '');
    const diagnostic = (stderr.match(/<S S="Error">([^<]*)/)?.[1] ?? stderr).replaceAll('_x000D__x000A_', '\n').trim().split('\n')[0] || String(error).slice(0, 240);
    throw new Error(`${cdp ? 'Chromium 双窗' : 'Windows 物理'}拖放未完成：${assetId}；期望 PID ${points.processId}，HWND ${points.sourceHandle} → ${points.targetHandle}；实际：${observed}；${diagnostic}`);
  } finally {
    await app!.evaluate(({ BrowserWindow }, { editorId, resourceId, order }) => { BrowserWindow.fromId(resourceId)?.setAlwaysOnTop(order.resource); BrowserWindow.fromId(editorId)?.setAlwaysOnTop(order.editor); }, points);
    for (const { records, side } of listeners) { events[side] = await records.evaluate(value => { value.end(); return value.trace; }); await records.dispose(); }
    dragDiagnostics.push({ assetId, from, to, ...points, events, observed: observed.startsWith('{') ? JSON.parse(observed) : observed });
    await fs.writeFile(path.join(output, 'native-drag-endpoints.json'), JSON.stringify(dragDiagnostics, null, 2));
  }
}
async function dropAsset(id: string) {
  const tile = windowPage().locator(`[data-content-key="asset:${id}"]`);
  await tile.scrollIntoViewIfNeeded(); const tileBox = await tile.boundingBox();
  const row = (await input().inputValue()).split('\n').findIndex(value => value.includes(line)) + 1;
  assert.ok(row > 0); const rowBox = await mainPage().locator(`[data-text-row="${row}"]`).boundingBox(), inputBox = await input().boundingBox();
  assert.ok(tileBox && rowBox && inputBox);
  await crossWindowDrag(id, { x: tileBox.x + tileBox.width / 2, y: tileBox.y + tileBox.height / 2 }, { x: inputBox.x + 22, y: rowBox.y + rowBox.height / 2 });
  await expect(dialog()).toBeVisible(); await expect(dialog()).toContainText(`第 ${row} 行`);
  await dialog().getByRole('button', { name: '添加到台词' }).click(); await expect(dialog()).toHaveCount(0);
}
try {
  await fs.mkdir(temp, { recursive: true }); await fs.mkdir(path.join(path.dirname(projectFile), 'assets'), { recursive: true });
  await fs.mkdir(path.dirname(otherFile), { recursive: true });
  const png = new PNG({ width: 24, height: 16 }); png.data.fill(196);
  await fs.writeFile(path.join(path.dirname(projectFile), 'assets/rain.png'), PNG.sync.write(png));
  await fs.mkdir(path.join(path.dirname(otherFile), 'assets'), { recursive: true }); await fs.writeFile(path.join(path.dirname(otherFile), repeatedAsset.path), PNG.sync.write(png));
  const guardFile = path.resolve(path.dirname(projectFile), guarded.path); assert.ok(guardFile.startsWith(path.dirname(projectFile) + path.sep));
  await fs.mkdir(path.dirname(guardFile), { recursive: true }); await fs.writeFile(guardFile, PNG.sync.write(png));
  await fs.writeFile(path.join(path.dirname(projectFile), 'assets/voice.wav'), storyFlowVoiceWav());
  await saveProject(projectFile, source); await saveProject(otherFile, second);
  const priorContentRoot = process.env.VNS_CONTENT_ROOT; process.env.VNS_CONTENT_ROOT = path.join(fixture, 'content-root');
  try { app = await launchDesktopFixture({ root, projectFile, profile }); child = app.process(); }
  finally { if (priorContentRoot === undefined) delete process.env.VNS_CONTENT_ROOT; else process.env.VNS_CONTENT_ROOT = priorContentRoot; }
  main = await app.firstWindow(); watch(main);
  await expect(main.locator('.project-title strong')).toHaveText(source.name, { timeout: 45000 });
  assert.equal(path.resolve(fileURLToPath(main.url())), path.join(root, 'dist/index.html'));
  if (!await input().isVisible()) await main.getByRole('button', { name: '文本编辑', exact: true }).click();
  phase = 'Ctrl+空格、物理空格合成状态与长按';
  await input().focus(); await main.keyboard.press('Control+Space'); await expect(dock()).toBeVisible();
  const synthetic = (repeat: boolean) => mainPage().evaluate(repeat => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ctrlKey: true, code: 'Space', key: 'Process', isComposing: true, repeat });
    (document.activeElement ?? document.body).dispatchEvent(event); return event.defaultPrevented;
  }, repeat);
  assert.equal(await synthetic(true), true); await expect(dock()).toBeVisible();
  assert.equal(await synthetic(false), true); await expect(dock()).toHaveCount(0);
  await main.keyboard.press('Control+Space'); await expect(dock()).toBeVisible(); checks.push(phase);
  phase = '脱离、移动缩放与重新停靠';
  const detach = () => openDetached(() => dock().getByRole('button', { name: /在独立资源窗口中打开/ }).click());
  await detach(); const native = await arrange(); assert.ok(native.resizable && native.movable && !native.modal && !native.child); assert.notEqual(native.editor, native.resource);
  assert.ok(Math.abs(native.bounds.width - native.requestedWidth) <= 2, `Windows 窗框缩放后的宽度：${native.bounds.width}，请求：${native.requestedWidth}`); await expect(dock()).toHaveCount(0); await expect(main.getByRole('button', { name: '资源管理器 Ctrl+空格', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await shot('01-detached');
  await closeFromResource(page => page.getByRole('button', { name: '停靠到主编辑器' }).click()); await expect(dock()).toBeVisible();
  await detach(); await arrange(); await closeFromResource(page => page.keyboard.press('Control+Space'));
  await openDetached(() => mainPage().keyboard.press('Control+Space')); await arrange(); checks.push(phase);
  phase = '资源窗改名与主窗撤销';
  await windowPage().getByLabel('资源显示范围', { exact: true }).selectOption('all');
  const tile = windowPage().locator('[data-content-key="asset:window_image"]'); await tile.click(); await tile.press('F2');
  const rename = windowPage().getByRole('dialog').filter({ hasText: '重命名' }); await rename.getByRole('textbox').fill('改名的幕布');
  await windowPage().keyboard.press('Control+Space'); await expect(rename).toBeVisible(); await rename.getByRole('textbox').press('Enter');
  await expect(tile).toContainText('改名的幕布'); await expect(main.locator('.dirty-dot')).toHaveCount(1);
  await expect.poll(() => app!.evaluate(({ BrowserWindow }) => BrowserWindow.getFocusedWindow()?.webContents.getURL().endsWith('#content-browser'))).toBe(true);
  await tile.click(); await tile.press('F2'); await expect(rename).toBeVisible(); await rename.getByRole('button', { name: '确定', exact: true }).focus();
  await windowPage().keyboard.press('Control+z'); await expect(rename).toBeVisible(); await expect(main.locator('.dirty-dot')).toHaveCount(1);
  await main.getByRole('button', { name: '撤销文本修改', exact: true }).click(); await expect(tile).toContainText('雨夜幕布'); checks.push(phase);
  await expect(rename).toHaveCount(0); await expect(windowPage().locator('.content-status')).toContainText('重新核对');
  phase = '主窗撤销使旧文件夹删除确认失效';
  await windowPage().getByLabel('资源显示范围', { exact: true }).selectOption('folder');
  await windowPage().getByRole('button', { name: '新建', exact: true }).click();
  await windowPage().getByRole('button', { name: '文件夹', exact: true }).click();
  const folderName = windowPage().getByRole('dialog', { name: '新建文件夹', exact: true }).getByRole('textbox');
  await folderName.fill('确认前的空文件夹'); await folderName.press('Enter');
  const pendingFolder = windowPage().locator('.folder-item').filter({ hasText: '确认前的空文件夹' });
  await expect(pendingFolder).toBeVisible();
  await pendingFolder.click(); await pendingFolder.press('Delete');
  const staleDelete = windowPage().getByRole('alertdialog', { name: '删除资源', exact: true });
  await expect(staleDelete).toContainText('确认前的空文件夹');
  await main.getByRole('button', { name: '撤销文本修改', exact: true }).click();
  await expect(staleDelete).toHaveCount(0); await expect(pendingFolder).toHaveCount(0);
  await expect(windowPage().locator('.content-status')).toContainText('重新核对'); checks.push(phase);
  phase = '主窗取消扩展修改，独立窗丢弃待确认状态';
  await windowPage().getByLabel('资源显示范围', { exact: true }).selectOption('all');
  const protectedTile = windowPage().locator(`[data-content-key="asset:${guarded.id}"]`);
  await protectedTile.click(); await protectedTile.press('F2');
  const protectedName = windowPage().getByRole('dialog', { name: '重命名', exact: true }).getByRole('textbox');
  await protectedName.fill('不应保存的名字');
  const confirmation = main.waitForEvent('dialog').then(async event => { const text = event.message(); await event.dismiss(); return text; });
  await protectedName.press('Enter'); assert.match(await confirmation, /扩展/);
  await expect(windowPage().getByRole('alert')).toContainText('已取消'); await expect(main.locator('.dirty-dot')).toHaveCount(0);
  await expect.poll(() => app!.evaluate(({ BrowserWindow }) => BrowserWindow.getFocusedWindow()?.webContents.getURL().endsWith('#content-browser'))).toBe(true);
  assert.equal((await snapshot()).project.assets.find(asset => asset.id === guarded.id)?.name, '包内保护图片');
  assert.ok(!await windowPage().locator('.content-browser').getByText('不应保存的名字').count()); checks.push(phase);
  phase = '资源窗选择、清空与主窗蓝图取值不污染撤销历史';
  const openGraph = async () => {
    await mainPage().locator('[data-workspace-tab="blueprint"]').click(); await mainPage().getByLabel('蓝图资源', { exact: true }).selectOption('graph:' + graph.id);
    await fitBlueprintCanvas(mainPage());
  };
  await main.locator('[data-workspace-tab="assets"]').click();
  const library = main.locator('.content-browser.content-workspace'); await expect(library).toBeVisible();
  await library.getByLabel('资源显示范围', { exact: true }).selectOption('all'); await library.locator(`[data-content-key="asset:${guarded.id}"]`).click();
  await openGraph();
  const card = main.locator(`.react-flow__node[data-id="${background.id}"]`), useSelected = card.locator('[data-pin-id="assetId"]').getByRole('button', { name: /^使用资源管理器选中素材/ });
  await windowPage().getByLabel('资源显示范围', { exact: true }).selectOption('all');
  await expect(useSelected).toHaveAttribute('title', '使用 ' + guarded.name);
  await tile.click(); await expect(useSelected).toHaveAttribute('title', '使用 ' + repeatedAsset.name);
  await tile.click({ modifiers: ['Control'] }); await expect(useSelected).toBeDisabled(); await expect(main.locator('.dirty-dot')).toHaveCount(0);
  await tile.click(); await expect(useSelected).toBeEnabled(); await useSelected.click();
  await expect.poll(async () => (await snapshot()).project.blueprints.find(entry => entry.id === graph.id)!.nodes.find(entry => entry.id === background.id)!.properties.assetId).toBe(repeatedAsset.id);
  await main.locator('[data-workspace-tab="script"]').click(); if (!await input().isVisible()) await main.getByRole('button', { name: '文本编辑', exact: true }).click(); checks.push(phase);
  phase = process.env.VNS_RESOURCE_DRAG_DRIVER === 'chromium' ? 'Chromium 双窗真实卡片载荷投放图片与音频（非物理指针）' : 'Windows 原生跨窗拖入图片与音频';
  await arrange(); await dropAsset('window_image'); await dropAsset('window_voice');
  await main.getByRole('button', { name: '保存工程', exact: true }).click(); await expect(main.locator('.dirty-dot')).toHaveCount(0);
  const saved = projectSchema.parse(JSON.parse(await fs.readFile(projectFile, 'utf8')));
  const passage = saved.nodes.find(item => item.id === 'window_passage'); assert.ok(passage?.kind === 'passage');
  assert.equal(passage.lines[0].voiceId, 'window_voice'); assert.ok(passage.lines[0].actions.some(action => action.kind === 'background' && action.assetId === 'window_image'));
  await shot('02-dragged'); checks.push(phase);
  phase = '等待主窗原生导入时拒绝关闭资源窗';
  await app.evaluate(({ dialog }) => {
    dialog.showOpenDialog = (async () => new Promise(resolve => {
      (globalThis as typeof globalThis & { finishResourceImport?: () => void }).finishResourceImport = () => resolve({ canceled: true, filePaths: [] });
    })) as typeof dialog.showOpenDialog;
  });
  await windowPage().getByRole('button', { name: '导入', exact: true }).click();
  await windowPage().getByRole('button', { name: '导入素材', exact: true }).click();
  await expect.poll(() => app!.evaluate(() => typeof (globalThis as typeof globalThis & { finishResourceImport?: () => void }).finishResourceImport)).toBe('function');
  const refused = await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows().find(entry => entry.webContents.getURL().endsWith('#content-browser'))!; win.close(); return !win.isDestroyed(); });
  assert.equal(refused, true); await expect(windowPage().locator('.content-window-panel')).toHaveAttribute('aria-busy', 'true');
  await app.evaluate(() => (globalThis as typeof globalThis & { finishResourceImport: () => void }).finishResourceImport());
  await expect(windowPage().locator('.content-window-panel')).toHaveAttribute('aria-busy', 'false');
  await expect(windowPage().getByRole('alert')).toContainText('取消'); checks.push(phase);
  phase = '切换同 ID 作品，拒绝上一会话请求';
  const previous = await snapshot();
  const previousDrag = await tile.evaluate(element => {
    const dataTransfer = new DataTransfer(); element.dispatchEvent(new DragEvent('dragstart', { dataTransfer, bubbles: true, cancelable: true }));
    return Object.fromEntries([...dataTransfer.types].map(type => [type, dataTransfer.getData(type)]));
  });
  assert.ok(previousDrag['application/vnd.vns.resource-session']); assert.equal(previousDrag['application/vns-asset'], repeatedAsset.id);
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [file] })) as typeof dialog.showOpenDialog; }, otherFile);
  await main.getByRole('button', { name: '打开工程', exact: true }).click(); await expect(main.locator('.project-title strong')).toHaveText(second.name);
  await expect.poll(async () => (await snapshot()).project.name).toBe(second.name); assert.notEqual((await snapshot()).session, previous.session);
  const rejected = await windowPage().evaluate(async stamp => {
    try { const reply = await window.studio!.requestContentWindowAction!({ ...stamp, operation: { kind: 'undo' } }); return !reply.ok; }
    catch (error) { return /切换|重试|更新/.test(String(error)); }
  }, { session: previous.session, revision: previous.revision });
  assert.equal(rejected, true); await expect(main.locator('.dirty-dot')).toHaveCount(0); checks.push(phase);
  phase = '旧窗口的普通资源拖放和选择不能作用于同 ID 新资源';
  await openGraph(); const canvas = main.locator('.generic-blueprint-workspace .flow-container'); await expect(canvas).toBeVisible();
  await windowPage().evaluate(stale => window.studio!.setContentWindowSelection!({ session: stale, assetId: 'window_image' }), previous.session);
  const beforeDrop = (await snapshot()).project.blueprints.find(entry => entry.id === graph.id)!.nodes.length;
  await canvas.evaluate((element, payload) => { const dataTransfer = new DataTransfer(); for (const [type, value] of Object.entries(payload)) dataTransfer.setData(type, value); const rect = element.getBoundingClientRect(); element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer, clientX: rect.x + 30, clientY: rect.y + 30 })); }, previousDrag);
  await expect(main.locator('.status-message')).toContainText('过期窗口'); await expect(useSelected).toBeDisabled();
  assert.equal((await snapshot()).project.blueprints.find(entry => entry.id === graph.id)!.nodes.length, beforeDrop); await expect(main.locator('.dirty-dot')).toHaveCount(0); checks.push(phase);
  phase = '隐藏抽屉选中的同 ID 素材不能遗留到下一份工程';
  await closeFromResource(page => page.getByRole('button', { name: '停靠到主编辑器', exact: true }).click());
  const dockTile = dock().locator(`[data-content-key="asset:${repeatedAsset.id}"]`);
  await dock().getByLabel('资源显示范围', { exact: true }).selectOption('all'); await dock().getByLabel('搜索资源和蓝图', { exact: true }).fill('同 ID');
  await dockTile.click(); await expect(useSelected).toHaveAttribute('title', '使用 同 ID 的另一张图片');
  await main.keyboard.press('Control+Space'); await expect(dock()).toHaveCount(0);
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [file] })) as typeof dialog.showOpenDialog; }, projectFile);
  await main.getByRole('button', { name: '打开工程', exact: true }).click(); await expect(main.locator('.project-title strong')).toHaveText(source.name);
  await openGraph(); await expect(dock()).toHaveCount(0); await main.keyboard.press('Control+Space'); await expect(dock()).toBeVisible();
  await expect(dock().getByLabel('搜索资源和蓝图', { exact: true })).toHaveValue(''); await expect(dock().getByLabel('资源显示范围', { exact: true })).toHaveValue('folder');
  await expect(useSelected).toBeDisabled(); await dock().getByLabel('资源显示范围', { exact: true }).selectOption('all'); await expect(dockTile).toHaveAttribute('aria-pressed', 'false');
  await expect(useSelected).toBeDisabled(); await expect(main.locator('.dirty-dot')).toHaveCount(0); await detach(); checks.push(phase);
  phase = '关主窗同步释放资源窗和隔离进程';
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(entry => !entry.webContents.getURL().endsWith('#content-browser'))!.close());
  await expect.poll(() => child?.exitCode, { timeout: 20000 }).toBe(0); assert.equal(windowPage().isClosed(), true); normalExit = true; checks.push(phase); assert.deepEqual(pageErrors, []);
} catch (error) { failure = error; console.error(phase, error); await shot('failure').catch(() => undefined); }
finally {
  try { if (app && !normalExit) await app.close(); }
  catch (error) { failure ??= error; }
  try { if (child) await expect.poll(() => child!.exitCode !== null || child!.signalCode !== null, { timeout: 12000 }).toBe(true); assert.deepEqual((await cleanVerificationDirectories(output, ['fixture', 'profile'])).errors, []); }
  catch (error) { failure ??= error; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ status: failure ? 'failed' : 'passed', phase, checks, screenshots, pageErrors, normalExit, pid: child?.pid, exitCode: child?.exitCode, signal: child?.signalCode, error: failure instanceof Error ? failure.stack : failure }, null, 2));
}
if (failure) process.exitCode = 1; else console.log('通过：' + path.join(output, 'report.json'));
