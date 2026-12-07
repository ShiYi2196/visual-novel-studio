import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import type { UiClickStep } from '../src/core/model';
import { actionSlotsFixture } from './fixtures/ui-action-slots';

type Editor = typeof import('../src/renderer/UiActionSlotEditor');
const renderer = build({
  stdin: { contents: "export { UiActionSlotEditor } from './UiActionSlotEditor';", resolveDir: fileURLToPath(new URL('../src/renderer/', import.meta.url)) },
  bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react', 'react/*', 'react-dom', 'react-dom/*'], loader: { '.css': 'empty' }, logLevel: 'silent',
}).then(result => {
  const module = { exports: {} as Editor };
  new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
  return module.exports;
});

async function render(step: UiClickStep) {
  const { UiActionSlotEditor } = await renderer;
  const project = actionSlotsFixture(), component = project.ui.components.find(component => component.id === 'slot_blank')!;
  const before = structuredClone(step);
  const html = renderToStaticMarkup(createElement(UiActionSlotEditor, {
    project, component, pageId: 'ui:main', plan: { id: 'inspect', name: '检查', version: 1, steps: [step] }, step, label: '点击时',
    onChange: () => { throw new Error('查看动作不得写入'); },
  }));
  assert.deepEqual(step, before);
  return html;
}

test('顺序项无启用开关，序号动作共用一行，复制和删除使用更多菜单', async () => {
  const html = await render({ id: 'steps', kind: 'sequence', steps: [
    { id: 'first', kind: 'builtin', action: 'preferences' },
    { id: 'second', kind: 'builtin', action: 'start', newGame: { resetParameters: false } },
  ] });
  assert.doesNotMatch(html, /aria-label="启用第|ui-action-sequence-tools|ui-action-slot-reset/);
  for (const label of ['移动第1项', '第1项更多操作', '选择第1项动作', '选择第2项动作']) assert.ok(html.includes(`aria-label="${label}"`));
  assert.equal((html.match(/type="checkbox"/g) ?? []).length, 1);
  assert.match(html, /重置本局参数/);
  assert.doesNotMatch(html, /type="checkbox"[^>]*checked/);
});

test('旧停用项仍停用，查看不改写也不增加新停用开关', async () => {
  const html = await render({ id: 'steps', kind: 'sequence', steps: [{ id: 'old', kind: 'builtin', action: 'preferences', enabled: false }] });
  assert.match(html, /data-action-inactive="true"/);
  assert.match(html, /旧项已停用/);
  assert.match(html, /aria-label="选择第1项动作"[^>]*disabled/);
  assert.match(html, /aria-label="第1项更多操作"/);
  assert.doesNotMatch(html, /type="checkbox"/);
});
