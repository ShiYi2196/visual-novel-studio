import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { EditorAppearance } from '../src/renderer/EditorAppearance';
import { colorContrast, editorPalette, editorThemes, initializeEditorTheme, readEditorTheme, setEditorTheme, type EditorTheme } from '../src/renderer/editor-theme';

function environment(context: TestContext, saved: Record<string, string> = {}) {
  const values = new Map(Object.entries(saved)), tokens = new Map<string, string>();
  const root = { dataset: {} as Record<string, string>, style: { colorScheme: '', setProperty: (key: string, value: string) => tokens.set(key, value) } };
  const events = new EventTarget();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) };
  for (const [name, value] of Object.entries({ localStorage: storage, document: { documentElement: root }, window: events })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    context.after(() => { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); });
  }
  const changed = (key: string | null) => events.dispatchEvent(Object.assign(new Event('storage'), { key }));
  return { values, tokens, root, events, storage, changed };
}

test('编辑器只公开深色与浅色，设置页只有两项且不提供自定义色板', context => {
  environment(context);
  assert.deepEqual(Object.keys(editorThemes), ['codexDark', 'codexLight']);
  const html = renderToStaticMarkup(createElement(EditorAppearance));
  assert.equal((html.match(/class="editor-theme-card"/g) ?? []).length, 2);
  assert.match(html, /深色/);
  assert.match(html, /浅色/);
  assert.doesNotMatch(html, /自定义|custom-palette|蓝灰|石墨|type="color"/);
});

for (const [stored, expected] of [
  ['codexDark', 'codexDark'], ['codexLight', 'codexLight'], ['custom', 'codexDark'],
  ['studio', 'codexDark'], ['ue5', 'codexDark'], ['unknown', 'codexDark'], ['', 'codexDark'],
] as const) test(`偏好 ${stored || '空值'} 安全读取为官方配色，不改写其他偏好`, context => {
  const saved = { 'vns:editor-theme': stored, 'vns:editor-custom-palette': '{"background":"#ffffff","text":"#ffffff"}', 'vns:workspace-order': '["ui","story"]', 'vns:text-palette': '{"colors":{"heading":"#123456"},"speakers":{}}' };
  const { values } = environment(context, saved);
  assert.equal(readEditorTheme(), expected);
  initializeEditorTheme();
  assert.deepEqual(Object.fromEntries(values), saved);
});

test('偏好不可读取或无法写入时，默认配色和本次切换仍可绘制', context => {
  const { storage, root } = environment(context);
  context.mock.method(storage, 'getItem', () => { throw new Error('禁止读取'); });
  context.mock.method(storage, 'setItem', () => { throw new Error('禁止写入'); });
  assert.equal(readEditorTheme(), 'codexDark');
  initializeEditorTheme();
  assert.equal(root.dataset.editorTheme, 'codexDark');
  setEditorTheme('codexLight');
  assert.equal(root.dataset.editorLight, 'true');
});

test('切换只保存当前主题，跨窗口变化与清空偏好保持同步，旧色板变化无效', context => {
  const { root, values, events, changed } = environment(context, { other: 'keep' });
  let notifications = 0;
  events.addEventListener('editor-theme-change', () => notifications++);
  initializeEditorTheme();
  setEditorTheme('codexLight');
  assert.equal(readEditorTheme(), 'codexLight');
  assert.equal(root.style.colorScheme, 'light');
  assert.deepEqual(Object.fromEntries(values), { other: 'keep', 'vns:editor-theme': 'codexLight' });
  values.set('vns:editor-theme', 'studio'); changed('vns:editor-theme');
  assert.equal(root.dataset.editorTheme, 'codexDark');
  values.set('vns:editor-theme', 'codexLight'); changed('vns:editor-custom-palette');
  assert.equal(root.dataset.editorTheme, 'codexDark');
  changed('vns:editor-theme');
  assert.equal(root.dataset.editorTheme, 'codexLight');
  values.clear(); changed(null);
  assert.equal(root.dataset.editorTheme, 'codexDark');
  assert.equal(notifications, 4);
});

test('两套官方配色的实际表面文字、次要文字和重点按钮均达到 4.5:1', context => {
  const { tokens } = environment(context);
  for (const theme of Object.keys(editorThemes) as EditorTheme[]) {
    setEditorTheme(theme);
    const palette = editorPalette(theme);
    for (const surface of ['background', 'panel', 'raised', 'toolbar', 'input', 'selection', 'node', 'nodeTitle'] as const) {
      for (const role of ['text', 'muted']) {
        const foreground = tokens.get(`--editor-${surface}-${role}`)!;
        assert.ok(colorContrast(foreground, palette[surface]) >= 4.5, `${theme} ${surface} ${role}: ${foreground} / ${palette[surface]}`);
      }
    }
    assert.ok(colorContrast(tokens.get('--editor-on-accent')!, palette.accent) >= 4.5);
  }
});
