import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import type { BrowserWindow, IpcMain, IpcMainEvent, IpcMainInvokeEvent, WebContents } from 'electron';
import { desktopInvokeRoles, desktopSendRoles, type DesktopWindowRole } from '../src/desktop/desktop-ipc-policy';
import { allowsDesktopNavigation, createDesktopIpc, desktopEntryUrl, desktopWindows, DesktopWindowRegistry, isDesktopEntry, secureDesktopWindow } from '../src/desktop/desktop-window-security';

const entry = 'file:///C:/Studio/dist/index.html';
const roles: DesktopWindowRole[] = ['editor', 'assistant', 'preview', 'extensions', 'content'];

function senderFixture(url = entry) {
  const contents = Object.assign(new EventEmitter(), {
    mainFrame: { url },
    url,
    destroyed: false,
    isDestroyed() { return this.destroyed; },
    getURL() { return this.url; },
    opening: undefined as (() => { action: string }) | undefined,
    setWindowOpenHandler(handler: () => { action: string }) { this.opening = handler; },
  });
  const sender = contents as unknown as WebContents;
  const event = { sender, senderFrame: sender.mainFrame } as IpcMainInvokeEvent;
  return { contents, sender, event };
}

function ipcFixture(registry: DesktopWindowRegistry) {
  const handles = new Map<string, (event: IpcMainInvokeEvent, ...args: any[]) => any>();
  const messages = new Map<string, (event: IpcMainEvent, ...args: any[]) => void>();
  const native: Pick<IpcMain, 'handle' | 'on'> = {
    handle(channel, listener) { handles.set(channel, listener); },
    on(channel, listener) { messages.set(channel, listener); return native as IpcMain; },
  };
  return { handles, messages, ipc: createDesktopIpc(native, registry) };
}

test('desktop trust matches the exact entry document, allowing only hash changes and development reloads', () => {
  const desktopDir = path.resolve('desktop-security-fixture', 'dist-desktop');
  assert.equal(desktopEntryUrl(desktopDir), pathToFileURL(path.resolve(desktopDir, '../dist/index.html')).href);
  assert.equal(desktopEntryUrl(desktopDir, ''), desktopEntryUrl(desktopDir));
  assert.equal(desktopEntryUrl(desktopDir, 'http://localhost:5173/editor?mode=dev#preview'), 'http://localhost:5173/editor?mode=dev');
  assert.equal(isDesktopEntry(entry, entry + '#ui-preview'), true);
  assert.equal(allowsDesktopNavigation(entry, entry, true), true);
  assert.equal(allowsDesktopNavigation(entry, entry + '#same-page', true), true);
  for (const target of [entry + '?injected', entry + '.svg', 'file:///C:/Studio/dist/other.html', 'file://server/Studio/dist/index.html', 'https://example.test/', 'data:text/html,test', 'javascript:void(0)', 'about:blank', 'not-a-url']) {
    assert.equal(allowsDesktopNavigation(entry, target, true), false, target);
  }
  assert.equal(allowsDesktopNavigation(entry, entry, false), false);
  const dev = 'http://localhost:5173/editor?mode=dev';
  assert.equal(isDesktopEntry(dev, dev + '#content-browser'), true);
  for (const target of ['http://localhost:5173/other', 'http://localhost:5173/editor?mode=other', 'http://localhost:5174/editor?mode=dev', 'http://localhost.evil.test:5173/editor?mode=dev', 'http://user@localhost:5173/editor?mode=dev']) assert.equal(isDesktopEntry(dev, target), false, target);
  assert.throws(() => desktopEntryUrl(desktopDir, 'data:text/html,test'), /入口地址/);
});

test('registry denies unregistered windows, wrong roles, subframes and navigation even with the same sender', () => {
  const registry = new DesktopWindowRegistry(), fixture = senderFixture();
  assert.equal(registry.allows(fixture.event, ['editor']), false);
  registry.register(fixture.sender, 'editor', entry);
  assert.equal(registry.allows(fixture.event, ['editor']), true);
  assert.equal(registry.allows(fixture.event, ['assistant']), false);
  assert.throws(() => registry.register(fixture.sender, 'assistant', entry), /不能重新分配权限/);
  assert.equal(registry.allows({ ...fixture.event, senderFrame: null }, ['editor']), false);
  assert.equal(registry.allows({ ...fixture.event, senderFrame: { url: entry } as typeof fixture.sender.mainFrame }, ['editor']), false);
  fixture.contents.url = 'https://example.test/';
  assert.equal(registry.allows(fixture.event, ['editor']), false);
  fixture.contents.url = entry;
  fixture.contents.mainFrame.url = 'file:///C:/Downloads/untrusted.html';
  assert.equal(registry.allows(fixture.event, ['editor']), false);
  fixture.contents.url = fixture.contents.mainFrame.url = entry + '#same-page';
  assert.equal(registry.allows(fixture.event, ['editor']), true);
  fixture.contents.destroyed = true;
  assert.equal(registry.allows(fixture.event, ['editor']), false);
  fixture.contents.destroyed = false;
  registry.remove(fixture.sender);
  assert.equal(registry.allows(fixture.event, ['editor']), false);
});

test('secondary windows cannot bypass the main editor through initial, autosave, text import or native trust IPC', () => {
  const registry = new DesktopWindowRegistry(), { ipc, handles } = ipcFixture(registry);
  const protectedChannels = [
    'studio:initial', 'studio:autosave', 'studio:project-recover', 'studio:import-text', 'studio:save',
    'studio:preview', 'studio:preview-control', 'studio:preview-reading', 'studio:preview-viewport', 'studio:blueprint-debug-control',
    'studio:canvas-start', 'studio:canvas-render', 'studio:canvas-stop',
    'studio:resources-import', 'studio:export-check', 'studio:editor-plugins-enable',
  ] as const;
  let executions = 0;
  for (const channel of protectedChannels) ipc.handle(channel, () => { executions++; return 'accepted'; });
  for (const role of roles) {
    const { sender, event } = senderFixture();
    registry.register(sender, role, entry);
    for (const channel of protectedChannels) {
      const call = () => handles.get(channel)!(event, { id: 'known-current-project-id' }, 'C:/private.txt');
      if (role === 'editor') assert.equal(call(), 'accepted');
      else assert.throws(call, /当前窗口或页面/, `${role} ${channel}`);
    }
  }
  assert.equal(executions, protectedChannels.length);
  for (const retired of ['studio:runtime-extensions-trust', 'studio:runtime-extensions-list']) {
    assert.equal(Object.hasOwn(desktopInvokeRoles, retired), false);
  }
  assert.throws(() => ipc.handle('studio:future-unguarded' as keyof typeof desktopInvokeRoles, () => undefined), /尚未声明/);
});

test('secondary windows retain their specific context and mediated actions without borrowing another role', () => {
  const registry = new DesktopWindowRegistry(), { ipc, handles } = ipcFixture(registry);
  const required = {
    assistant: ['studio:ai-context-get', 'studio:ai-config', 'studio:ai-conversation-save', 'studio:ai-attachments-choose', 'studio:ai-request', 'studio:ai-editor-action', 'studio:ai-close-ready'],
    preview: ['studio:ui-preview-get', 'studio:ui-preview-action', 'studio:ui-preview-close'],
    extensions: ['studio:extensions-window-get', 'studio:extensions-list', 'studio:extensions-source', 'studio:extensions-window-action', 'studio:editor-plugins-list', 'studio:editor-plugins-cancel'],
    content: ['studio:content-window-get', 'studio:content-window-action', 'studio:content-window-close', 'studio:image-copy', 'studio:audio-copy'],
  } as const;
  for (const channel of new Set(Object.values(required).flat())) ipc.handle(channel, () => 'allowed');
  for (const role of Object.keys(required) as (keyof typeof required)[]) {
    const fixture = senderFixture(entry + '#window');
    registry.register(fixture.sender, role, entry);
    for (const channel of required[role]) assert.equal(handles.get(channel)!(fixture.event), 'allowed', `${role} ${channel}`);
    for (const other of Object.keys(required) as (keyof typeof required)[]) if (other !== role) assert.throws(() => handles.get(required[other][0])!(fixture.event), /当前窗口或页面/);
    fixture.contents.mainFrame.url = fixture.contents.url = entry + '#main-editor';
    assert.equal(registry.allows(fixture.event, ['editor']), false);
    assert.equal(registry.allows(fixture.event, [role]), true);
    fixture.contents.mainFrame.url = fixture.contents.url = 'https://example.test/';
    for (const channel of required[role]) assert.throws(() => handles.get(channel)!(fixture.event), /当前窗口或页面/);
  }
});

test('audio copy is limited to editor and resource windows, with no child-frame authority', () => {
  const registry = new DesktopWindowRegistry(), { ipc, handles } = ipcFixture(registry);
  ipc.handle('studio:audio-copy', () => 'accepted');
  for (const role of roles) {
    const fixture = senderFixture(); registry.register(fixture.sender, role, entry);
    const invoke = handles.get('studio:audio-copy')!;
    if (role === 'editor' || role === 'content') assert.equal(invoke(fixture.event), 'accepted');
    else assert.throws(() => invoke(fixture.event), /当前窗口或页面/);
    assert.throws(() => invoke({ ...fixture.event, senderFrame: null } as IpcMainInvokeEvent), /当前窗口或页面/);
  }
});

test('unauthorized one-way replies are ignored before they can settle a pending save or cross-window action', () => {
  const registry = new DesktopWindowRegistry(), { ipc, messages } = ipcFixture(registry);
  let settled = 0;
  ipc.on('studio:close-check-result', () => { settled++; });
  ipc.on('studio:content-window-result', () => { settled++; });
  const editor = senderFixture(), child = senderFixture();
  registry.register(editor.sender, 'editor', entry);
  registry.register(child.sender, 'content', entry);
  for (const listener of messages.values()) {
    assert.doesNotThrow(() => listener(child.event as IpcMainEvent, { unchanged: true, ok: true }));
    assert.doesNotThrow(() => listener({ ...editor.event, senderFrame: null } as IpcMainEvent));
    assert.equal(settled, 0);
  }
  for (const listener of messages.values()) listener(editor.event as IpcMainEvent);
  assert.equal(settled, 2);
  assert.throws(() => ipc.on('studio:future-reply' as keyof typeof desktopSendRoles, () => undefined), /尚未声明/);
});

test('界面预览操作回执只接受编辑器主框架，错误来源的回执不影响后续请求', () => {
  const registry = new DesktopWindowRegistry(), { ipc, messages, handles } = ipcFixture(registry);
  let accepted = 0;
  ipc.on('studio:ui-preview-action-result', () => { accepted++; });
  ipc.handle('studio:ui-preview-get', () => 'current-session');
  const receive = messages.get('studio:ui-preview-action-result')!;
  for (const role of roles) {
    const fixture = senderFixture(role === 'preview' ? entry + '#ui-preview' : entry);
    registry.register(fixture.sender, role, entry);
    const before = accepted;
    assert.doesNotThrow(() => receive({ ...fixture.event, senderFrame: null } as IpcMainEvent, {}));
    assert.equal(accepted, before);
    receive(fixture.event as IpcMainEvent, {});
    assert.equal(accepted, before + (role === 'editor' ? 1 : 0));
    if (role === 'preview') assert.equal(handles.get('studio:ui-preview-get')!(fixture.event), 'current-session');
  }
});

test('all registered windows share navigation, frame, popup and teardown protections', () => {
  const fixture = senderFixture(), window = { webContents: fixture.sender } as BrowserWindow;
  assert.equal(secureDesktopWindow(window, 'editor', { desktopDir: path.resolve('desktop-security-fixture/dist-desktop'), devUrl: entry }), entry);
  assert.deepEqual(fixture.contents.opening?.(), { action: 'deny' });
  assert.equal(desktopWindows.allows(fixture.event, ['editor']), true);
  const navigation = (name: string, url: string, isMainFrame: boolean) => {
    let prevented = false;
    fixture.contents.emit(name, { url, isMainFrame, preventDefault() { prevented = true; } }, url, false, isMainFrame);
    return prevented;
  };
  for (const name of ['will-navigate', 'will-frame-navigate', 'will-redirect']) {
    assert.equal(navigation(name, 'https://example.test/', true), true, name);
    assert.equal(navigation(name, entry + '#same-page', true), false, name);
  }
  assert.equal(navigation('will-frame-navigate', entry, false), true);
  assert.equal(navigation('will-redirect', entry, false), true);
  assert.equal(navigation('will-attach-webview', entry, true), true);
  fixture.contents.emit('destroyed');
  assert.equal(desktopWindows.allows(fixture.event, ['editor']), false);
});

test('every desktop IPC registration declares a role and uses the guarded registrar', async () => {
  const directory = new URL('../src/desktop/', import.meta.url);
  const files = (await readdir(directory)).filter(file => file.endsWith('.ts'));
  const registered = { handle: new Set<string>(), on: new Set<string>() };
  for (const file of files) {
    const source = await readFile(new URL(file, directory), 'utf8');
    const handlers = [...source.matchAll(/\bipcMain\.(handle|on)\(['"]([^'"]+)['"]/gu)];
    if (handlers.length) assert.match(source, /import\s*\{\s*desktopIpc as ipcMain\s*\}\s*from\s*['"]\.\/desktop-ipc['"]/u, file);
    if (file !== 'desktop-ipc.ts') assert.doesNotMatch(source, /import\s*\{[^}]*\bipcMain\b[^}]*\}\s*from\s*['"]electron['"]/u, file);
    for (const [, kind, channel] of handlers) {
      const channels = registered[kind as 'handle' | 'on'];
      assert.equal(channels.has(channel), false, 'duplicate ' + channel);
      channels.add(channel);
    }
    if (source.includes('new BrowserWindow(')) assert.match(source, /secureDesktopWindow\(/u, file);
  }
  assert.deepEqual([...registered.handle].sort(), Object.keys(desktopInvokeRoles).sort());
  assert.deepEqual([...registered.on].sort(), Object.keys(desktopSendRoles).sort());
});
