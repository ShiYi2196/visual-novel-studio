import assert from 'node:assert/strict';
import { expect, type Locator, type Page } from '@playwright/test';
import { createProject, type Project, type UiComponent } from '../../src/core/model';
import { creatorWorkflowProjectFormat, pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { createUiEventGraph, ensureUiImageEvent } from '../../src/core/ui-logic';
import { UI_EVENT_OBJECT_MIME, type UiEventObjectDragReference } from '../../src/core/ui-event-object-drag';
import type { Ux26DesktopContext, Ux26DesktopModule } from './ux26-desktop-context';

const ids = {
  page: 'ux_object_events', otherPage: 'ux_object_events_other', graph: 'ux_objects_graph', otherGraph: 'ux_objects_other_graph',
  root: 'ux_author_object', otherRoot: 'ux_other_object', child: 'ux_child_object', image: 'ux_map_image', otherImage: 'ux_stamp_image', button: 'ux_object_button',
  childButton: 'ux_tool_button', childTitle: 'ux_tool_title', repeat: 'ux_history_row',
  pageInput: 'ux_page_caption', pageOutput: 'ux_page_done', state: 'ux_page_state',
  existingImageEvent: 'ux_existing_image_event',
} as const;

function fixture(name: string): Project {
  const project = createProject(name);
  const part = (id: string, label: string, patch: Partial<UiComponent> = {}): UiComponent => {
    const layout = patch.objectId ? { x: 0, y: 0, width: 1, height: 1 } : { x: .1, y: .1, width: .4, height: .3 };
    return { id, name: label, page: 'custom', kind: 'panel', text: '', ...layout, ...patch };
  };
  project.ui.customPages.push({ id: ids.page, name: '码头对象事件', modal: true, components: [
    part(ids.root, '码头工作台', { objectRoot: true }),
    part(ids.image, '航线轮廓图', { kind: 'image', objectId: ids.root }),
    part(ids.otherImage, '天气预报图章', { kind: 'image', objectId: ids.root }),
    part(ids.button, '登记操作', { kind: 'button', objectId: ids.root, skin: { hideText: true } }),
    part(ids.child, '独立工具盒', { objectRoot: true, parentId: ids.root }),
    part(ids.childTitle, '工具盒标题', { kind: 'text', text: '打开工具盒', objectId: ids.child }),
    part(ids.childButton, '工具盒交互', { kind: 'button', objectId: ids.child, skin: { hideText: true } }),
    part(ids.repeat, '台词记录行', { objectRoot: true, parentId: ids.root, repeat: { source: 'history' } }),
  ] }, { id: ids.otherPage, name: '另一张码头页面', modal: true, components: [part(ids.otherRoot, '另一页的工作台', { objectRoot: true })] });
  project.ui.pageInterfaces = { [ids.page]: { version: 1, inputs: [{ id: ids.pageInput, name: '显示文案', direction: 'input', dataType: 'string', required: false, defaultValue: '工作台' }],
    outputs: [{ id: ids.pageOutput, name: '是否完工', direction: 'output', dataType: 'boolean', required: false, defaultValue: false }] } };
  project.ui.pageVariables = { [ids.page]: [{ id: ids.state, name: '已登记数', type: 'number', initial: 2 }] };
  const graph = createUiEventGraph(project, ids.page, '码头对象事件'); graph.id = ids.graph;
  const entry = ensureUiImageEvent(project, graph, ids.image, ids.page, 'loaded'); entry.id = ids.existingImageEvent;
  const other = createUiEventGraph(project, ids.otherPage, '另一张码头页面'); other.id = ids.otherGraph;
  requireProjectFormat(project, pageAndBindingFormat(project));
  return project;
}

const directory = ({ page }: Ux26DesktopContext) => page.locator('.ui-event-directory:visible');
const details = ({ page }: Ux26DesktopContext) => page.locator('.ui-event-details:visible');
const detail = (context: Ux26DesktopContext, key: string) => details(context).locator(`[data-detail-id="${key}"]:visible`);
const canvas = ({ page }: Ux26DesktopContext) => page.getByLabel('蓝图节点画布', { exact: true });
const row = (context: Ux26DesktopContext, id: string) => directory(context).locator(`[data-ui-event-object-id="${id}"]`);
const group = (context: Ux26DesktopContext, id: string) => details(context).locator(`[data-ui-event-component="${id}"]:visible`);
const card = (context: Ux26DesktopContext, id: string) => canvas(context).locator(`.react-flow__node[data-id="${id}"]`);
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const missingObjectMessage = '当前对象已不存在，或不属于这张事件图。';
const graphOf = (project: Project, id: string = ids.graph) => {
  const graph = project.blueprints.find(item => item.id === id);
  assert.ok(graph, id); return graph;
};

async function events(context: Ux26DesktopContext, pageId: string = ids.page) {
  await button(context.page.getByLabel('界面编辑模式', { exact: true }), '事件图').click();
  const picker = context.page.getByLabel('事件图页面', { exact: true });
  if (await picker.inputValue() !== pageId) await picker.selectOption(pageId);
  await expect(context.page.getByLabel('当前页面事件图', { exact: true })).toHaveValue(pageId === ids.page ? ids.graph : ids.otherGraph);
  await expect(canvas(context)).toBeVisible();
}

async function expandComponent(context: Ux26DesktopContext, id: string) {
  const component = group(context, id);
  await expect(component).toBeVisible();
  if (await component.getAttribute('open') === null) await component.locator(':scope > summary').click();
  await expect(component).toHaveJSProperty('open', true);
  await expect(component.locator('.ui-event-control-details')).toBeVisible();
  return component;
}

async function imageEvent(component: Locator, name: string) {
  const action = button(component, name);
  if (!await action.isVisible()) await component.getByText('更多事件', { exact: true }).click();
  await expect(action).toBeVisible();
  return action;
}

interface Point { x: number; y: number }
async function blankPoint(target: Locator): Promise<Point> {
  const spot = await target.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    for (const vertical of [.46, .59, .35, .7, .22, .82]) for (const horizontal of [.66, .8, .52, .36, .18]) {
      const point = { x: bounds.x + bounds.width * horizontal, y: bounds.y + bounds.height * vertical };
      if (document.elementFromPoint(point.x, point.y)?.classList.contains('react-flow__pane')) return point;
    }
  });
  assert.ok(spot, '需要真实空白画布坐标。'); return spot;
}

async function center(target: Locator): Promise<Point> {
  await target.scrollIntoViewIfNeeded();
  const bounds = await target.boundingBox(); assert.ok(bounds);
  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

async function pointerDrag(page: Page, from: Point, to: Point) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  try {
    await page.mouse.move(from.x + 9, from.y + 3, { steps: 3 });
    await page.mouse.move(to.x, to.y, { steps: 18 });
    await page.mouse.move(to.x, to.y);
  } finally { await page.mouse.up(); }
}

async function capturedObjectDrag(context: Ux26DesktopContext, options: { sourceId?: string; rejectedReference?: UiEventObjectDragReference } = {}) {
  const source = row(context, options.sourceId ?? ids.root), destination = await blankPoint(canvas(context));
  await expect(source).toHaveAttribute('draggable', 'true');
  await source.evaluate((element, { mime, rejected }) => {
    const root = element.closest<HTMLElement>('#root'); if (!root) throw new Error('缺少桌面根容器。');
    const controller = new AbortController(), options = { signal: controller.signal };
    const canvasFor = (event: DragEvent) => event.dataTransfer?.types.includes(mime) && event.target instanceof Element ? event.target.closest('.flow-container') : null;
    document.addEventListener('dragstart', (event: DragEvent) => {
      if (!event.composedPath().includes(element)) return;
      const raw = event.dataTransfer?.getData(mime);
      root.dataset.ux26DragStart = JSON.stringify({ trusted: event.isTrusted, raw });
      if (raw && rejected && event.isTrusted) event.dataTransfer!.setData(mime, JSON.stringify(rejected));
    }, { ...options, once: true });
    document.addEventListener('dragover', event => {
      if (canvasFor(event)) root.dataset.ux26DragOver = JSON.stringify({ trusted: event.isTrusted, accepted: event.defaultPrevented, effect: event.dataTransfer?.dropEffect });
    }, options);
    document.addEventListener('drop', event => {
      const canvas = canvasFor(event), flow = canvas?.querySelector('.react-flow'), viewport = flow?.querySelector('.react-flow__viewport');
      if (!flow || !viewport) return;
      const bounds = flow.getBoundingClientRect(), transform = getComputedStyle(viewport).transform, inverse = new DOMMatrix(transform === 'none' ? undefined : transform).inverse();
      const toFlow = (x: number, y: number) => new DOMPoint(x - bounds.left, y - bounds.top).matrixTransform(inverse);
      const point = toFlow(event.clientX, event.clientY), obstacles = [...flow.querySelectorAll('.react-flow__node')].map(node => {
        const rect = node.getBoundingClientRect(), left = toFlow(rect.left, rect.top), right = toFlow(rect.right, rect.bottom);
        return { left: left.x, right: right.x, bottom: right.y };
      });
      root.dataset.ux26DragDrop = JSON.stringify({ trusted: event.isTrusted, raw: event.dataTransfer?.getData(mime), screen: { x: event.clientX, y: event.clientY }, position: { x: point.x, y: point.y }, obstacles });
    }, { ...options, capture: true });
    document.addEventListener('ux26-end-object-drag', () => controller.abort(), { ...options, once: true });
  }, { mime: UI_EVENT_OBJECT_MIME, rejected: options.rejectedReference });
  try { await pointerDrag(context.page, await center(source), destination); }
  finally { await context.page.evaluate(() => document.dispatchEvent(new Event('ux26-end-object-drag'))); }
  const observed = await context.page.locator('#root').evaluate(element => {
    const { ux26DragStart: start, ux26DragOver: over, ux26DragDrop: drop } = element.dataset;
    delete element.dataset.ux26DragStart; delete element.dataset.ux26DragOver; delete element.dataset.ux26DragDrop;
    return { start, over, drop };
  });
  assert.ok(observed.start && observed.over && observed.drop, '真实鼠标手势应依次触发 dragstart、画布 dragover 和 drop。');
  const { trusted, raw } = JSON.parse(observed.start) as { trusted: boolean; raw?: string };
  const over = JSON.parse(observed.over) as { trusted: boolean; accepted: boolean; effect: string };
  const drop = JSON.parse(observed.drop) as { trusted: boolean; raw?: string; screen: Point; position: Point; obstacles: { left: number; right: number; bottom: number }[] };
  assert.equal(trusted, true); assert.ok(raw, '缺少对象 MIME 载荷。'); assert.deepEqual(over, { trusted: true, accepted: true, effect: 'copy' }); assert.equal(drop.trusted, true);
  const reference = JSON.parse(raw) as UiEventObjectDragReference;
  assert.ok(drop.raw); assert.deepEqual(JSON.parse(drop.raw), options.rejectedReference ?? reference, '画布应收到实际投放的对象数据。');
  assert.ok(Math.abs(drop.screen.x - destination.x) <= 2 && Math.abs(drop.screen.y - destination.y) <= 2, '真实释放点应位于选定的画布空白处。');
  return { destination, over, drop, reference };
}

async function dropWithoutWindowSession(context: Ux26DesktopContext, reference: UiEventObjectDragReference) {
  const target = canvas(context), point = await blankPoint(target);
  await target.evaluate((element, { mime, raw, point }) => {
    const transfer = new DataTransfer(); transfer.setData(mime, raw);
    const pane = document.elementFromPoint(point.x, point.y);
    if (!pane || !element.contains(pane)) throw new Error('测试投放点已改变。');
    pane.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, clientX: point.x, clientY: point.y, bubbles: true, cancelable: true }));
  }, { mime: UI_EVENT_OBJECT_MIME, raw: JSON.stringify(reference), point });
}

export const acceptance: Ux26DesktopModule = {
  fixture: ({ name }) => fixture(name),
  async run(context) {
    await context.design(ids.page);
    await events(context);
    const expectedRows = [ids.root, ids.child, ids.repeat].sort();
    await context.check('对象目录按根分行，搜索直接成员定位宿主并保留画布选择', async () => {
      const rows = directory(context).locator('[data-ui-event-object-id]');
      await expect(rows).toHaveCount(expectedRows.length);
      assert.deepEqual((await rows.evaluateAll(items => items.map(item => item.getAttribute('data-ui-event-object-id')))).sort(), expectedRows);
      await expect(row(context, ids.repeat)).toHaveAttribute('draggable', 'false');
      const original = card(context, ids.existingImageEvent);
      await original.locator('.graph-node-title strong').click();
      await expect(original).toHaveClass(/\bselected\b/);
      const search = directory(context).getByLabel('搜索我的界面', { exact: true });
      await search.fill('天气预报图章');
      await expect(rows).toHaveCount(1);
      await expect(row(context, ids.root)).toBeVisible();
      await row(context, ids.root).press('Enter');
      await expect(original).toHaveClass(/\bselected\b/);
      await expect(row(context, ids.root)).toHaveAttribute('aria-pressed', 'true');
      await expect(group(context, ids.image)).toContainText('航线轮廓图');
      await expect(group(context, ids.otherImage)).toContainText('天气预报图章');
      await expect(group(context, ids.button)).toContainText('登记操作');
      await expect(group(context, ids.child)).toHaveCount(0);
      await expect(group(context, ids.childTitle)).toHaveCount(0);
      await search.fill('工具盒标题');
      await expect(rows).toHaveCount(1);
      await row(context, ids.child).click();
      await expect(group(context, ids.childTitle)).toContainText('工具盒标题');
      await expect(button(group(context, ids.childButton), '点击时')).toBeVisible();
      await expect(group(context, ids.button)).toHaveCount(0);
      await search.fill('');
      await context.capture('object-directory-child-members');
    });

    await context.check('同类成员独立创建、定位并添加控制节点；设计定位打开正确组件', async () => {
      await row(context, ids.root).click();
      const first = await expandComponent(context, ids.image), second = await expandComponent(context, ids.otherImage);
      const existing = await imageEvent(first, '图片加载成功时'), add = await imageEvent(second, '图片加载成功时');
      await expect(existing).toHaveText('定位 →'); await expect(add).toHaveText('＋ 添加');
      await add.click();
      const afterAdd = graphOf(await context.save());
      const searched = afterAdd.nodes.find(node => node.type === 'eventImage' && node.properties.componentId === ids.otherImage);
      assert.ok(searched); assert.equal(searched.properties.trigger, 'loaded');
      assert.equal(afterAdd.nodes.filter(node => node.type === 'eventImage').length, 2);
      await expect(card(context, searched.id)).toHaveClass(/\bselected\b/);
      await row(context, ids.root).click(); await expandComponent(context, ids.otherImage);
      await expect(add).toHaveText('定位 →'); await add.click();
      await expect(card(context, searched.id)).toHaveClass(/\bselected\b/);
      await row(context, ids.root).click(); await expandComponent(context, ids.otherImage);
      await button(second, '读取属性').click();
      const saved = graphOf(await context.save());
      assert.deepEqual(saved.nodes.filter(node => node.type === 'eventImage').map(node => node.id), afterAdd.nodes.filter(node => node.type === 'eventImage').map(node => node.id));
      assert.ok(saved.nodes.some(node => node.type === 'getUiProperty' && node.properties.componentId === ids.otherImage));
      await row(context, ids.root).click(); await expandComponent(context, ids.otherImage);
      await button(second, '在设计中定位').click();
      const focused = context.page.locator(`.ui-inspector [data-ui-object-component="${ids.otherImage}"][data-ui-member-focused="true"]`);
      await expect(focused).toBeVisible();
      await events(context);
      context.evidence.memberEvent = { node: searched.id, componentId: searched.properties.componentId, trigger: searched.properties.trigger };
    });

    await context.check('页面显示事件、输入结果与状态目录仍然能打开完整详情', async () => {
      const graph = graphOf(await context.read()), show = graph.nodes.find(node => node.type === 'event'); assert.ok(show);
      await directory(context).locator(`[data-event-node-id="${show.id}"]`).click();
      await expect(card(context, show.id)).toHaveClass(/\bselected\b/);
      const iface = directory(context).getByRole('region', { name: '页面输入与输出', exact: true });
      await iface.locator(`[data-page-parameter-id="${ids.pageInput}"]`).getByRole('button', { name: /^编辑页面/u }).click();
      await expect(details(context).getByLabel('显示文案 · 默认值', { exact: true })).toHaveValue('工作台');
      await iface.locator(`[data-page-parameter-id="${ids.pageOutput}"]`).getByRole('button', { name: /^编辑页面/u }).click();
      await expect(details(context).locator(`[data-detail-id="page-output:${ids.page}:${ids.pageOutput}"]:visible`)).toBeVisible();
      const state = directory(context).getByRole('region', { name: '页面变量', exact: true });
      await state.locator(`[data-state-variable-id="${ids.state}"]`).getByRole('button', { name: /^编辑变量/u }).click();
      await expect(details(context).getByRole('spinbutton', { name: '状态初始值 已登记数', exact: true })).toHaveValue('2');
    });

    await context.check('真实对象拖入生成引用，由对象输出按真实成员建节点并自动接线', async () => {
      const before = await context.read(); assert.ok(before.schemaVersion < creatorWorkflowProjectFormat);
      const beforeNodes = graphOf(before).nodes.length;
      const { reference, destination, drop, over } = await capturedObjectDrag(context);
      assert.deepEqual(reference, { version: 1, projectId: before.id, pageId: ids.page, objectId: ids.root, instanceId: 'custom' });
      await expect(canvas(context).locator('.react-flow__node')).toHaveCount(beforeNodes + 1);
      const saved = await context.save(); assert.equal(saved.schemaVersion, creatorWorkflowProjectFormat);
      const object = graphOf(saved).nodes.find(node => node.type === 'getUiObject'); assert.ok(object);
      assert.equal(object.properties.objectId, ids.root); assert.equal(object.properties.pageId, ids.page);
      assert.ok(object.pins.some(pin => pin.id === 'object' && pin.dataType === 'uiObject'));
      assert.ok(Math.abs(object.x - drop.position.x) <= 2 && object.y >= drop.position.y - 2, '保存的对象节点应落在鼠标对应的画布坐标。');
      assert.ok(Math.abs(object.y - drop.position.y) <= 2 || drop.obstacles.some(rect => rect.right + 16 > object.x && Math.abs(rect.bottom + 40 - object.y) <= 3), '允许垂直避让已有卡片，但不能丢失拖放位置。');
      await expect(card(context, object.id)).toBeVisible();
      const handle = card(context, object.id).locator('[data-pin-id="object"] .react-flow__handle.source');
      await pointerDrag(context.page, await center(handle), await blankPoint(canvas(context)));
      const picker = context.page.getByRole('dialog', { name: '添加蓝图节点', exact: true });
      await expect(picker.locator(`[data-node-picker-item="member:${ids.otherImage}"]`)).toBeVisible();
      const members = picker.locator('[data-node-picker-item^="member:"]');
      assert.deepEqual((await members.evaluateAll(items => items.map(item => item.getAttribute('data-node-picker-item')))).sort(),
        [ids.image, ids.otherImage, ids.button].map(id => `member:${id}`).sort());
      await picker.locator(`[data-node-picker-item="member:${ids.otherImage}"]`).click();
      const connected = graphOf(await context.save()), member = connected.nodes.find(node => node.type === 'getUiObjectComponent'); assert.ok(member);
      assert.equal(member.properties.memberId, ids.otherImage); assert.equal(member.properties.memberKind, 'image');
      assert.ok(connected.links.some(link => link.fromNodeId === object.id && link.fromPinId === 'object' && link.toNodeId === member.id && link.toPinId === 'object'));
      context.evidence.objectDrag = { trusted: drop.trusted, reference, destination, dropEffect: over.effect, dropPosition: drop.position, storedPosition: { x: object.x, y: object.y }, object: object.id, member: member.id };
      const memberDetail = detail(context, `node:${ids.graph}:${member.id}`);
      await expect(memberDetail).toBeVisible();
      const neighbors = memberDetail.locator('.blueprint-neighbors:visible');
      await expect(neighbors).toHaveCount(1);
      await expect(neighbors.locator('summary')).toContainText('入 1 · 出 0');
      const memberSelect = memberDetail.getByRole('combobox', { name: '实挂组件', exact: true });
      await expect(memberSelect).toHaveCount(1);
      await expect(memberSelect).toHaveValue(ids.otherImage);
      await context.capture('object-reference-linked');
      await button(context.page, '撤销').click();
      const reverted = graphOf(await context.save());
      assert.ok(reverted.nodes.some(node => node.id === object.id)); assert.ok(!reverted.nodes.some(node => node.id === member.id));
      assert.ok(!reverted.links.some(link => link.toNodeId === member.id));
      await expect(detail(context, `graph:${ids.graph}`)).toBeVisible();
      await button(context.page, '重做').click();
      const redone = graphOf(await context.save());
      assert.ok(redone.nodes.some(node => node.id === member.id)); assert.ok(redone.links.some(link => link.toNodeId === member.id));
    });

    await context.check('根引脚直接选择实挂图片属性，两个可编辑节点和两条线一起撤销重做', async () => {
      const before = graphOf(await context.read()), object = before.nodes.find(node => node.type === 'getUiObject'); assert.ok(object);
      const handle = card(context, object.id).locator('[data-pin-id="object"] .react-flow__handle.source');
      await context.page.keyboard.down('Control');
      try { await pointerDrag(context.page, await center(handle), await blankPoint(canvas(context))); } finally { await context.page.keyboard.up('Control'); }
      const picker = context.page.getByRole('dialog', { name: '添加蓝图节点', exact: true });
      const componentGroup = picker.locator(`[data-node-picker-group="${ids.image}"]`);
      await expect(componentGroup).toHaveText(/航线轮廓图/); await expect(componentGroup).toHaveAttribute('aria-expanded', 'false');
      await expect(picker.locator(`[data-node-picker-group="${ids.child}"]`)).toHaveCount(0);
      await componentGroup.click();
      const via = (operation: string) => picker.locator(`[data-node-picker-item="via:${ids.image}:${operation}"]`);
      await expect(via('getUiProperty:image')).toHaveCount(1); await expect(via('animateUiProperty:opacity')).toHaveCount(1); await expect(via('playUiVideo')).toHaveCount(0);
      await picker.getByRole('textbox', { name: '搜索要添加的节点' }).fill('图片素材');
      await expect(via('setUiProperty:image')).toBeVisible();
      await expect(detail(context, `graph:${ids.graph}`)).toBeVisible();
      await expect(details(context).getByText(missingObjectMessage, { exact: true })).toHaveCount(0);
      await context.capture('object-member-direct-actions'); await via('setUiProperty:image').click();
      const updated = graphOf(await context.save()), added = updated.nodes.filter(node => !before.nodes.some(previous => previous.id === node.id));
      assert.equal(added.length, 2); const member = added.find(node => node.type === 'getUiObjectComponent'), setter = added.find(node => node.type === 'setUiProperty'); assert.ok(member && setter);
      assert.equal(member.properties.memberId, ids.image); assert.equal(member.properties.memberKind, 'image'); assert.equal(setter.properties.property, 'image'); assert.equal(setter.properties.componentId, undefined);
      const links = updated.links.filter(link => !before.links.some(previous => previous.id === link.id));
      assert.deepEqual(links.map(link => [link.fromNodeId, link.fromPinId, link.toNodeId, link.toPinId]), [[object.id, 'object', member.id, 'object'], [member.id, 'component', setter.id, 'componentId']]);
      assert.equal(updated.links.length, before.links.length + 2); assert.ok(member.x < setter.x);
      await button(context.page, '撤销').click(); assert.deepEqual(graphOf(await context.save()), before);
      await button(context.page, '重做').click(); assert.deepEqual(graphOf(await context.save()), updated);
      context.evidence.directObjectOperation = { object: object.id, member: member.id, operation: setter.id, links: links.map(link => link.id) };
    });

    await context.check('从组件输出拖线仅列本组件能力并接入真实目标端口', async () => {
      const before = graphOf(await context.read()), member = before.nodes.find(node => node.type === 'getUiObjectComponent' && node.properties.memberId === ids.otherImage); assert.ok(member);
      const handle = card(context, member.id).locator('[data-pin-id="component"] .react-flow__handle.source');
      await pointerDrag(context.page, await center(handle), await blankPoint(canvas(context)));
      const picker = context.page.getByRole('dialog', { name: '添加蓝图节点', exact: true });
      await expect(picker.locator('[data-node-picker-item="playUiVideo"]')).toHaveCount(0);
      await expect(picker.locator('[data-node-picker-item="animateUiProperty:opacity"]')).toHaveCount(1);
      await picker.getByRole('textbox', { name: '搜索要添加的节点' }).fill('图片素材');
      await picker.locator('[data-node-picker-item="getUiProperty:image"]').click();
      const updated = graphOf(await context.save()), added = updated.nodes.filter(node => !before.nodes.some(previous => previous.id === node.id));
      assert.equal(added.length, 1); assert.equal(added[0].type, 'getUiProperty'); assert.equal(added[0].properties.componentId, undefined);
      assert.ok(updated.links.some(link => link.fromNodeId === member.id && link.fromPinId === 'component' && link.toNodeId === added[0].id && link.toPinId === 'componentId'));
    });

    await context.check('其他作品、跨页、错误方案、成员冒充对象与重复行拖放被拒绝，不增加节点', async () => {
      const original = await context.read(), here = graphOf(original).nodes.length, elsewhere = graphOf(original, ids.otherGraph).nodes.length;
      const reference = { version: 1, projectId: original.id, pageId: ids.page, objectId: ids.root, instanceId: 'custom' } as const;
      const status = context.page.locator('.blueprint-status:visible');
      const checks: { layer: 'window' | 'canvas'; message: string; source?: string; trusted: boolean }[] = [];
      context.evidence.rejectedObjects = checks;
      const nodes = canvas(context).locator('.react-flow__node'), beforeStatus = await status.textContent();
      await dropWithoutWindowSession(context, reference);
      const windowStatus = context.page.locator('.status-message:visible');
      await expect(windowStatus).toContainText('过期窗口的资源'); assert.equal(await status.textContent(), beforeStatus); await expect(nodes).toHaveCount(here);
      checks.push({ layer: 'window', message: (await windowStatus.innerText()).trim(), trusted: false });
      const rejectOnCanvas = async (sourceId: string, rejectedReference: UiEventObjectDragReference, reason: string, expectedNodes: number) => {
        const gesture = await capturedObjectDrag(context, { sourceId, rejectedReference });
        assert.equal(gesture.reference.objectId, sourceId); await expect(status).toContainText(reason); await expect(nodes).toHaveCount(expectedNodes);
        checks.push({ layer: 'canvas', source: sourceId, message: (await status.locator(':scope > span').innerText()).trim(), trusted: gesture.drop.trusted });
      };
      await rejectOnCanvas(ids.root, { ...reference, projectId: 'external_project' }, '其他作品', here);
      await rejectOnCanvas(ids.root, { ...reference, instanceId: 'other_scheme' }, '当前方案', here);
      await rejectOnCanvas(ids.root, { ...reference, objectId: ids.childButton }, '不能作为单一对象引用', here);
      await rejectOnCanvas(ids.root, { ...reference, objectId: ids.repeat }, '不能作为单一对象引用', here);
      await row(context, ids.root).click();
      await expect(detail(context, `component:${ids.root}`)).toBeVisible();
      await events(context, ids.otherPage);
      await expect(row(context, ids.root)).toHaveCount(0);
      await expect(detail(context, `component:${ids.root}`)).toHaveCount(0);
      await rejectOnCanvas(ids.otherRoot, reference, '所属页面', elsewhere);
      assert.deepEqual(await context.save(), original);
      await events(context);
    });

    await context.check('199px 对象属性在深浅主题均可展开并无横向溢出', async () => {
      const separator = context.page.getByRole('separator', { name: '调整事件图属性栏宽度', exact: true });
      await context.setWindowWidth(1024); await separator.press('Home');
      await expect(separator).toHaveAttribute('aria-valuenow', '199');
      await row(context, ids.root).click();
      const member = await expandComponent(context, ids.otherImage);
      await imageEvent(member, '图片加载失败时');
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme);
        await context.assertNoHorizontalOverflow('对象事件 199px · ' + theme, details(context), 199);
        await context.assertNoHorizontalOverflow('对象事件内容 · ' + theme, details(context).locator('.ui-event-detail-scroll'));
        await context.capture('object-details-199-' + theme);
      }
      await context.restoreWidth();
    });

    await context.check('真实删除对象才提示不可用，撤销后恢复该对象详情', async () => {
      await row(context, ids.child).click();
      const objectDetail = detail(context, `component:${ids.child}`);
      await expect(objectDetail).toContainText('独立工具盒');
      await button(context.page.getByLabel('界面编辑模式', { exact: true }), '设计').click();
      const designRow = context.page.locator(`.ui-hierarchy [data-hierarchy-id="${ids.child}"]:visible`);
      await expect(designRow).toBeVisible(); await designRow.press('Delete');
      await expect(designRow).toHaveCount(0);
      await events(context);
      await expect(row(context, ids.child)).toHaveCount(0);
      await expect(objectDetail.getByRole('status')).toContainText(missingObjectMessage);
      await button(context.page, '撤销').click();
      await expect(row(context, ids.child)).toBeVisible();
      await expect(objectDetail).toContainText('独立工具盒');
      await expect(objectDetail.getByText(missingObjectMessage, { exact: true })).toHaveCount(0);
    });
  },
};
