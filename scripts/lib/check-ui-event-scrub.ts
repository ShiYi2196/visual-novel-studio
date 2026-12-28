import assert from 'node:assert/strict';
import { expect, type Page } from '@playwright/test';
import { blueprintNodeDefaults, callablePins, connectBlueprintPins } from '../../src/core/blueprint';
import type { BlueprintGraph, Project } from '../../src/core/model';
import { createUiEventGraph, ensureUiClickEvent } from '../../src/core/ui-logic';
import { addUiObjectComponent, insertUiObject } from '../../src/core/ui-objects';

const pageId = 'ui:main', objectId = 'scrub_event_object', buttonId = 'scrub_event_button', callId = 'scrub_event_timeline_call';

export function prepareUiEventScrub(project: Project, graph: BlueprintGraph) {
  project.ui.pages = { ...project.ui.pages, main: { ...project.ui.pages?.main, layout: 'custom' } };
  const root = insertUiObject(project, pageId, undefined, { name: '预览演出按钮', x: .1, y: .1, width: .2, height: .1 });
  root.id = objectId;
  addUiObjectComponent(project, pageId, objectId, 'button', { name: '点击播放', text: '播放演出' }).id = buttonId;
  const owner = createUiEventGraph(project, pageId, '播放头验收');
  owner.id = 'scrub_page_events';
  const click = ensureUiClickEvent(project, owner, buttonId, pageId);
  click.id = 'scrub_button_clicked';
  const call = blueprintNodeDefaults('callFunction');
  Object.assign(call, { id: callId, name: graph.name, x: click.x + 360, y: click.y, pins: callablePins(graph) });
  call.properties.graphId = graph.id;
  owner.nodes.push(call);
  assert.equal(connectBlueprintPins(owner, click.id, 'exec', call.id, 'exec_in'), undefined);
}

export async function checkUiEventScrub(page: Page, graph: BlueprintGraph) {
  await page.locator('[data-workspace-tab="ui"]').click();
  await page.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '事件图', exact: true }).click();
  await page.getByLabel('事件图页面', { exact: true }).selectOption(pageId);
  const editor = page.locator('.ui-event-editor');
  await editor.locator(`[data-ui-component-id="${objectId}"]`).click();
  const locate = editor.getByRole('button', { name: '点击时', exact: true });
  await expect(locate).toHaveText('定位 →'); await locate.click();
  await editor.getByRole('button', { name: '框选全部节点', exact: true }).click();
  await editor.locator(`.react-flow__node[data-id="${callId}"] .graph-node-title`).dblclick();

  const timeline = editor.getByRole('region', { name: '界面事件的演出时间轴', exact: true });
  await expect(timeline.locator(':scope > .workspace-toolbar > strong')).toHaveText(graph.name);
  const stage = timeline.locator('.story-preview-content');
  await expect(stage).toBeVisible();
  await expect(timeline.getByRole('slider', { name: '演出预览进度', exact: true })).toHaveCount(0);
  const canvas = timeline.getByLabel('时间轴画布', { exact: true }), ruler = canvas.getByLabel('时间标尺', { exact: true });
  const head = ruler.getByRole('slider', { name: '时间轴播放头', exact: true });
  const time = async () => Number(await head.getAttribute('aria-valuenow'));
  await expect(head).toBeVisible();
  await timeline.getByLabel('时间轴吸附', { exact: true }).uncheck();
  await timeline.getByLabel('轨道缩放', { exact: true }).selectOption('100');
  await expect(canvas).toHaveAttribute('data-zoom', '100');
  await head.press('Home'); await expect(head).toHaveAttribute('aria-valuenow', '0');
  const label = await ruler.locator(':scope > span').boundingBox(); assert.ok(label);
  await page.mouse.click(label.x + label.width + 50, label.y + label.height / 2);
  await expect.poll(async () => Math.abs(await time() - .5)).toBeLessThan(.02);
  await expect(head).toBeFocused();
  const start = await time();
  await page.keyboard.press('Space'); await expect(stage).toHaveAttribute('data-preview-phase', /^(actions|dialogue)$/);
  await expect.poll(time).toBeGreaterThan(start + .12);
  await page.keyboard.press('Space'); await expect(stage).toHaveAttribute('data-preview-phase', 'paused');
}
