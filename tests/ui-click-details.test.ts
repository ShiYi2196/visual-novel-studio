import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import { blueprintNodeDefaults, connectBlueprintPins } from '../src/core/blueprint';
import { createUiEventGraph, ensureUiClickEvent, uiClickHandlers } from '../src/core/ui-logic';
import { createProject, type Project, type UiComponent } from '../src/core/model';
import { uiInspectorInteractionSummary, uiClickHandlerHasContent } from '../src/core/ui-inspector-interaction';
import { actionSlotsFixture, actionSlotPage, mountActionSlots } from './fixtures/ui-action-slots';

type Inspector = typeof import('../src/renderer/UiInspectorInteraction');
const renderer = build({
  stdin: { contents: "export { UiInspectorInteraction, uiInspectorClickExecutionSteps } from './UiInspectorInteraction';", resolveDir: fileURLToPath(new URL('../src/renderer/', import.meta.url)) },
  bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react', 'react/*', 'react-dom', 'react-dom/*'], loader: { '.css': 'empty' }, logLevel: 'silent',
}).then(result => {
  const module = { exports: {} as Inspector };
  new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
  return module.exports;
});

function fixture() {
  const project = createProject('点击详情');
  const button: UiComponent = { id: 'receiver', name: '点击交互', kind: 'button', page: 'main', text: '路线', action: 'flowchart', x: .1, y: .1, width: .3, height: .1 };
  project.ui.components = [button];
  const graph = createUiEventGraph(project, 'ui:main', '页面'), entry = ensureUiClickEvent(project, graph, button.id, 'ui:main');
  return { project, button, graph, entry };
}

async function inspect(project: Project, component: UiComponent) {
  const { UiInspectorInteraction } = await renderer;
  const before = structuredClone(project);
  const html = renderToStaticMarkup(createElement(UiInspectorInteraction, { project, component, pageId: 'ui:main', compact: true, includeVisibility: false,
    edit: () => { throw Error('浏览不可编辑'); }, commit: () => { throw Error('浏览不可提交'); }, assetUrl: () => undefined, onOpenGraph: () => {} }));
  assert.deepEqual(project, before);
  return html;
}

test('空点击节点不计为操作，不改运行时处理器也不重复显示入口', async () => {
  const { project, button } = fixture(), { uiInspectorClickExecutionSteps } = await renderer;
  assert.equal(uiClickHandlers(project, 'ui:main', button.id).length, 1);
  assert.deepEqual(uiInspectorClickExecutionSteps(project, 'ui:main', button).map(step => step.source), ['action']);
  assert.equal(uiInspectorInteractionSummary(project, button), '点击 → 剧情流程图');
  const html = await inspect(project, button);
  assert.equal((html.match(/aria-label="选择点击时动作"/g) ?? []).length, 1);
  assert.match(html, /aria-label="点击时更多操作"/);
  assert.doesNotMatch(html, /data-ui-click-external|点击执行顺序|添加点击事件|ui-click-steps-heading/);
});

test('实际连线、失效目标及多事件保留来源，仅按实例和页面过滤', async () => {
  const { project, button, graph, entry } = fixture(), { uiInspectorClickExecutionSteps } = await renderer;
  const setter = blueprintNodeDefaults('setVariable'); setter.properties = { variableId: 'score', value: 1 }; graph.nodes.push(setter);
  assert.equal(connectBlueprintPins(graph, entry.id, 'exec', setter.id, 'exec_in'), undefined);
  const empty = blueprintNodeDefaults('eventClick'); empty.properties = { ...entry.properties }; graph.nodes.push(empty);
  assert.deepEqual(uiInspectorClickExecutionSteps(project, 'ui:main', button).map(step => step.source), ['event', 'action']);
  const html = await inspect(project, button);
  assert.equal((html.match(/data-ui-click-external="event"/g) ?? []).length, 1);
  assert.match(html, /aria-label="选择随后执行动作"/);
  assert.doesNotMatch(html, /点击执行顺序|按钮执行顺序/);
  graph.nodes = graph.nodes.filter(node => node.id !== setter.id);
  assert.equal(uiClickHandlerHasContent(project, { source: 'event', graphId: graph.id, nodeId: entry.id }), true);
  assert.equal(uiClickHandlerHasContent(project, { source: 'event', graphId: 'missing', nodeId: 'missing' }), true);
  graph.uiInstanceId = 'other';
  assert.deepEqual(uiInspectorClickExecutionSteps(project, 'ui:main', button).map(step => step.source), ['action']);
});

test('弹窗动态插槽只有一行调用界面，真实多结果与输入保留，无步骤启用开关', async () => {
  const project = actionSlotsFixture(), button = project.ui.components.find(component => component.id === 'slot_blank')!;
  mountActionSlots(project, button, [{ id: 'ask', kind: 'dialog', pageId: actionSlotPage, inputs: { prompt: { version: 1, type: 'string', base: { kind: 'literal', value: '确认重新开始？' } } }, branches: [
    { value: 'accept', steps: [{ id: 'start', kind: 'builtin', action: 'start', newGame: { resetParameters: false } }] },
    { value: 'later', steps: [{ id: 'later', kind: 'noop' }] }, { value: 'cancel', steps: [{ id: 'stop', kind: 'stop' }] },
  ] }]);
  const html = await inspect(project, button);
  assert.equal((html.match(/aria-label="调用界面"/g) ?? []).length, 1);
  assert.doesNotMatch(html, /aria-label="判断来源"|lucide-zap/);
  assert.doesNotMatch(html, /叠加弹窗页面|启用第|点击执行顺序/);
  for (const value of ['提示', '确认重新开始？', '为「同意」执行', '为「稍后」执行', '为「取消」执行', '重置本局参数']) assert.ok(html.includes(value), value);
  const checkboxes = html.match(/<input\b[^>]*type="checkbox"[^>]*>/g) ?? [];
  assert.deepEqual(checkboxes.map(input => input.match(/aria-label="([^"]+)"/)?.[1] ?? '重置本局参数').sort(), ['允许玩家操作', '启用按钮音效', '重置本局参数'].sort());
});
