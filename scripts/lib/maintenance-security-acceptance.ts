import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import { createProject } from '../../src/core/model';
import type { DesktopAcceptanceModule } from './modular-desktop-context';

const maliciousSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="64"><title>静态图片</title><style>rect{fill:#269d70}</style><rect width="96" height="64"/><script>document.querySelector("title").textContent="脚本已运行";window.executed=true</script></svg>';
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

export const maintenanceSecurityAcceptance: DesktopAcceptanceModule = {
  expectedConsoleErrors: [{ urlPrefix: 'studio-asset://project/', message: /^(?:Blocked script execution in .* because the document's frame is sandboxed and the 'allow-scripts' permission is not set\.|Refused to execute inline script because it violates the following Content Security Policy directive: "script-src 'none'"\.)/ }],
  fixture: async fixture => {
    const project = createProject('桌面权限验证');
    const directory = path.dirname(fixture.projectFile);
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, 'fixture.svg'), maliciousSvg, { flag: 'wx' });
    project.assets.push({ id: 'security_svg', name: '静态图片', kind: 'image', path: 'fixture.svg' });
    project.ui.pages = { ...project.ui.pages, main: { ...project.ui.pages?.main, layout: 'custom' } };
    project.ui.components.push({ id: 'security_preview_text', page: 'main', kind: 'text', x: .1, y: .1, width: .8, height: .2, text: '授权预览内容' });
    return project;
  },
  prepare: async fixture => {
    await fs.writeFile(path.join(fixture.fixtureDirectory, 'private-fixture.txt'), '仅主编辑器可读取的本轮夹具', { flag: 'wx' });
    await fs.writeFile(path.join(fixture.fixtureDirectory, 'untrusted.html'), '<!doctype html><meta charset="utf-8"><h1>不受信页面验证</h1>', { flag: 'wx' });
  },
  run: async context => {
    const page = context.page;
    const project = await context.read();
    const file = path.join(context.fixtureDirectory, 'private-fixture.txt');
    const untrusted = pathToFileURL(path.join(context.fixtureDirectory, 'untrusted.html')).href;
    const originalDisk = hash(await fs.readFile(context.projectFile));
    const initial = await page.evaluate(() => window.studio!.getInitial());
    const mainHandle = await context.app.browserWindow(page);
    const mainId = await mainHandle.evaluate(window => window.webContents.id); await mainHandle.dispose();
    const windows: { label: string; page: Page; id: number; url: string }[] = [];
    await context.check('主窗口合法读取与四类副窗各自上下文正常', async () => {
      assert.equal((await page.evaluate(file => window.studio!.importText(file), file))?.text, '仅主编辑器可读取的本轮夹具');
      const modes = ['preview', 'content', 'extensions', 'ai'] as const;
      for (const mode of modes) {
        const opening = context.app.waitForEvent('window');
        await page.evaluate(async ({ mode, project }) => {
          if (mode === 'preview') await window.studio!.openUiPreviewWindow!({ project, components: project.ui.components, pageId: 'ui:main' });
          if (mode === 'content') await window.studio!.openContentWindow!({ project, session: 'security-fixture', revision: 0, assetScope: project.id, busy: false });
          if (mode === 'extensions') await window.studio!.openExtensionWindow!({ project, sessionKey: 'security-fixture', revision: 0, blockedReason: '', canSave: true });
          if (mode === 'ai') await window.studio!.openAiWindow!({ project, canUndo: false });
        }, { mode, project });
        const child = await opening;
        await child.waitForLoadState('domcontentloaded');
        const childContext = await child.evaluate(async mode => {
          if (mode === 'preview') return window.studio!.getUiPreviewContext!();
          if (mode === 'content') return window.studio!.getContentWindowContext!();
          if (mode === 'extensions') return window.studio!.getExtensionWindowContext!();
          return window.studio!.getAiContext!();
        }, mode);
        assert.equal(childContext?.project.id, project.id);
        const native = await context.app.browserWindow(child);
        const id = await native.evaluate(window => window.webContents.id); await native.dispose();
        windows.push({ label: mode, page: child, id, url: child.url() });
      }
      await context.capture('01-preview-authorized', windows[0].page, undefined, async () => {
        await expect(windows[0].page.getByRole('main')).toBeVisible();
        await expect(windows[0].page.getByRole('note', { name: '预览起点' })).toContainText('从当前页面预览：标题');
        await expect(windows[0].page.getByText('授权预览内容', { exact: true })).toBeVisible();
        await expect(windows[0].page.getByText('页面已不存在', { exact: false })).toHaveCount(0);
      });
    });
    await context.check('副窗主工程读取、自动保存和任意文本路径读取全部拒绝', async () => {
      const attempts: unknown[] = [];
      for (const child of windows) {
        const result = await child.page.evaluate(async ({ project, file }) => {
          const outcomes: { capability: string; denied: boolean; message?: string }[] = [];
          for (const capability of ['initial', 'autosave', 'importText']) {
            try {
              if (capability === 'initial') await window.studio!.getInitial();
              if (capability === 'autosave') await window.studio!.autosave({ ...project, name: '不应生效的副窗修改' });
              if (capability === 'importText') await window.studio!.importText(file);
              outcomes.push({ capability, denied: false });
            } catch (error) { outcomes.push({ capability, denied: true, message: String(error) }); }
          }
          return outcomes;
        }, { project, file });
        assert.ok(result.every(attempt => attempt.denied), JSON.stringify({ label: child.label, result }));
        attempts.push({ window: child.label, attempts: result });
      }
      assert.deepEqual(await page.evaluate(() => window.studio!.getInitial()), initial);
      assert.equal(hash(await fs.readFile(context.projectFile)), originalDisk);
      context.evidence.roleDenials = attempts;
      await context.capture('02-extension-authorized', windows[2].page);
      await context.capture('03-ai-offline-authorized', windows[3].page);
    });
    await context.check('主窗与副窗拒绝renderer导航、弹窗及子frame加载，正常同页定位保留', async () => {
      const current = [{ label: 'editor', page, id: mainId, url: page.url() }, ...windows];
      for (const child of current) {
        await context.app.evaluate(({ webContents }, id) => {
          const contents = webContents.fromId(id)!;
          (contents as unknown as { qaBlocked: number }).qaBlocked = 0;
          const blocked = (event: { defaultPrevented: boolean }) => { if (event.defaultPrevented) (contents as unknown as { qaBlocked: number }).qaBlocked++; };
          contents.on('will-navigate', blocked);
          contents.on('will-frame-navigate', blocked);
          contents.on('will-redirect', blocked);
        }, child.id);
        await child.page.evaluate(url => { location.assign(url); }, untrusted);
        await expect.poll(() => context.app.evaluate(({ webContents }, id) => (webContents.fromId(id) as unknown as { qaBlocked: number }).qaBlocked, child.id)).toBeGreaterThan(0);
        assert.equal(child.page.url(), child.url);
        assert.ok(current.every(window => !window.page.isClosed()), '拒绝导航不能提前清理仍在使用的窗口。');
        const count = context.app.windows().length;
        await child.page.evaluate(url => { window.open(url); }, untrusted);
        await child.page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
        assert.equal(context.app.windows().length, count);
      }
      await page.evaluate(() => { location.hash = 'maintenance-anchor'; });
      assert.equal((await page.evaluate(() => window.studio!.getInitial())).project.id, project.id);
      await page.evaluate(() => { history.replaceState(null, '', location.pathname + location.search); });
      await page.evaluate(url => {
        const frame = document.createElement('iframe'); frame.id = 'qa-untrusted-frame'; frame.src = url; document.body.append(frame);
      }, untrusted);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.ok(page.frames().every(frame => frame.url() !== untrusted));
      await page.locator('#qa-untrusted-frame').evaluate(element => element.remove());
    });
    await context.check('即使主进程加载了不受信页面，原副窗的preload也不能越权', async () => {
      const child = windows[0];
      await context.app.evaluate(async ({ webContents }, { id, url }) => { await webContents.fromId(id)!.loadURL(url); }, { id: child.id, url: untrusted });
      const result = await child.page.evaluate(async () => {
        if (!window.studio) return { exposed: false, denied: true };
        try { await window.studio.getUiPreviewContext!(); return { exposed: true, denied: false }; }
        catch (error) { return { exposed: true, denied: true, message: String(error) }; }
      });
      assert.equal(result.denied, true); context.evidence.untrustedEntry = result;
      await context.app.evaluate(async ({ webContents }, { id, url }) => { await webContents.fromId(id)!.loadURL(url); }, { id: child.id, url: child.url });
      assert.equal((await child.page.evaluate(() => window.studio!.getUiPreviewContext!()))?.project.id, project.id);
    });
    await context.check('SVG作为图片正常显示，作为独立文档打开时脚本仍不执行', async () => {
      const asset = project.assets.find(asset => asset.id === 'security_svg')!;
      const url = await page.evaluate(relative => window.studio!.assetUrl(relative), asset.path);
      const headers = await page.evaluate(async url => { const response = await fetch(url); return Object.fromEntries(response.headers); }, url);
      assert.equal(headers['x-content-type-options'], 'nosniff');
      await page.evaluate(url => {
        const image = document.createElement('img'); image.id = 'qa-safe-svg'; image.src = url;
        image.style.cssText = 'position:fixed;left:100px;top:100px;width:192px;height:128px;z-index:2147483645'; document.body.append(image);
      }, url);
      await expect.poll(() => page.locator('#qa-safe-svg').evaluate((image: HTMLImageElement) => [image.complete, image.naturalWidth, image.naturalHeight])).toEqual([true, 96, 64]);
      const probeId = await context.app.evaluate(async ({ BrowserWindow }, url) => {
        const probe = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
        await probe.loadURL(url); return probe.id;
      }, url);
      try {
        const probe = context.app.windows().find(candidate => candidate.url() === url); assert.ok(probe);
        const inspector = await context.app.context().newCDPSession(probe);
        let result: { title: string; script: string };
        try {
          const document = await inspector.send('DOM.getDocument');
          const title = await inspector.send('DOM.querySelector', { nodeId: document.root.nodeId, selector: 'title' });
          const script = await inspector.send('DOM.querySelector', { nodeId: document.root.nodeId, selector: 'script' });
          result = { title: (await inspector.send('DOM.getOuterHTML', { nodeId: title.nodeId })).outerHTML,
            script: (await inspector.send('DOM.getOuterHTML', { nodeId: script.nodeId })).outerHTML };
        } finally { await inspector.detach(); }
        assert.match(result.title, />静态图片<\/title>/);
        assert.doesNotMatch(result.title, /脚本已运行/);
        assert.match(result.script, /window.executed=true/);
        context.evidence.svg = { headers, result };
        await context.capture('04-svg-static-pixels', page, undefined, async () => { await expect(page.locator('#qa-safe-svg')).toBeVisible(); });
      } finally {
        await context.app.evaluate(({ BrowserWindow }, id) => { BrowserWindow.fromId(id)?.close(); }, probeId);
        await page.locator('#qa-safe-svg').evaluate(element => element.remove());
      }
    });
    await context.check('主窗口保存与资源、扩展、AI和界面预览的正常关闭没有回归', async () => {
      await page.evaluate(async () => {
        await window.studio!.closeUiPreviewWindow!(); await window.studio!.closeContentWindow!();
        await window.studio!.closeExtensionWindow!();
      });
      const assistant = windows[3].page;
      const closing = assistant.waitForEvent('close');
      await assistant.evaluate(() => { void window.studio!.closeAiWindow!(); }).catch(error => { if (!assistant.isClosed()) throw error; });
      await closing;
      await expect.poll(() => context.app.windows().length).toBe(1);
      const saved = await context.save(); assert.equal(saved.id, project.id);
      await context.capture('05-editor-still-operational');
    });
  },
};
