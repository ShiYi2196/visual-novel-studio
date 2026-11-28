import assert from 'node:assert/strict';
import test from 'node:test';
import { connectPageToButton, createCustomUiPage, createPageCall, pageConnectionButtons, uiPageUsages } from '../src/core/game-flow';
import { createProject, type UiComponent } from '../src/core/model';
import { uiClickHandlers, uiPageGraphs } from '../src/core/ui-logic';
import { setUiFlowTarget, uiPageFlowEvents } from '../src/core/ui-page-flow';

const main = 'ui:main';

function fixture() {
  const project = createProject('页面控制器 · 流程');
  const target = createCustomUiPage(project, '受控制器打开');
  const extra = createCustomUiPage(project, '另一个页面');
  const graph = createPageCall(project, target.id);
  const button: UiComponent = { page: 'main', kind: 'button', id: 'load_button', action: 'load', text: '自制入口', x: .1, y: .2, width: .3, height: .1 };
  const owner: UiComponent = { ...button, id: 'control', kind: 'panel', text: '', action: undefined, objectRoot: true,
    controller: { version: 1, routes: [{ kind: 'action', action: 'blueprint', blueprintId: graph.id, targetId: button.id }] } };
  project.ui.components = [button, owner];
  return { project, target, extra, graph, button, owner };
}

test('flow, button sources and page usages report the controller action, not the old direct action', () => {
  const { project, target, graph, button } = fixture();
  const before = structuredClone(project);
  assert.deepEqual(uiClickHandlers(project, main, button.id), [{ graphId: graph.id, source: 'action' }]);
  assert.ok(uiPageGraphs(project, main).includes(graph));
  const source = pageConnectionButtons(project).find(item => item.component.id === button.id);
  assert.equal(source?.component.action, 'blueprint');
  assert.equal(source?.component.blueprintId, graph.id);
  assert.ok(uiPageUsages(project, target.id).some(use => use.componentId === button.id && use.graphId === graph.id && !use.reference));
  assert.ok(!uiPageUsages(project, 'ui:save').some(use => use.componentId === button.id));
  const event = uiPageFlowEvents(project, main).find(item => item.componentId === button.id)!;
  assert.deepEqual(event.routes.map(route => route.target), [{ kind: 'page', pageId: target.id, saveMode: 'load' }]);
  assert.equal(event.editable, false);
  assert.equal(event.call, undefined);
  assert.match(event.problem ?? '', /页面控制器管理/);
  assert.deepEqual(project, before);
});

test('flow cannot replace a controller button but adding a preceding page preserves its primary action', () => {
  const { project, extra, graph, button } = fixture();
  const before = structuredClone(project);
  assert.throws(() => setUiFlowTarget(project, main, 'button:' + button.id, { kind: 'page', pageId: extra.id }), /页面控制器管理/);
  assert.throws(() => connectPageToButton(project, extra.id, main, button.id, 'replace'), /页面控制器管理/);
  assert.deepEqual(project, before);
  const appended = connectPageToButton(project, extra.id, main, button.id, 'append');
  assert.deepEqual(uiClickHandlers(project, main, button.id), [{ graphId: appended.id, source: 'beforeClick' }, { graphId: graph.id, source: 'action' }]);
  assert.equal(button.action, 'load');
});

test('writing the base button cannot invalidate the controller in an inheriting scheme', () => {
  const { project, extra, graph, button, owner } = fixture();
  project.ui.components = [button];
  project.ui.instances = [{ id: 'child', name: '派生方案', components: [owner] }];
  const before = structuredClone(project);
  assert.throws(() => setUiFlowTarget(project, main, 'button:' + button.id, { kind: 'page', pageId: extra.id }), /派生方案.*页面控制器/);
  assert.throws(() => connectPageToButton(project, extra.id, main, button.id, 'replace'), /派生方案.*页面控制器/);
  assert.deepEqual(project, before);
  const appended = connectPageToButton(project, extra.id, main, button.id, 'append');
  project.ui.activeInstanceId = 'child';
  assert.deepEqual(uiClickHandlers(project, main, button.id), [{ graphId: appended.id, source: 'beforeClick' }, { graphId: graph.id, source: 'action' }]);
});

test('a restored system menu exit can be materialized and edited from the flow board', () => {
  const { project, extra, button } = fixture();
  const event = uiPageFlowEvents(project, main).find(item => item.nativeSlot === 'main:load');
  assert.ok(event?.editable);
  assert.equal(event.componentId, undefined);
  setUiFlowTarget(project, main, event.id, { kind: 'page', pageId: extra.id });
  assert.equal(button.action, 'load');
  assert.ok(project.ui.components.some(item => item.id !== button.id && item.nativeSlot === 'main:load' && item.action === 'blueprint'));
  assert.ok(uiPageFlowEvents(project, main).find(item => item.id === event.id)?.routes.some(route => route.target.kind === 'page' && route.target.pageId === extra.id));
});
