import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createProject, type BlueprintGraph, type Project } from '../../src/core/model';
import { componentV2ProjectFormat, requireProjectFormat } from '../../src/core/project-format';
import { syncUiBehaviorGraphFromRoutes } from '../../src/core/ui-behavior-graph';
import { saveProject } from '../../src/desktop/project-store';
import { fitBlueprintCanvas, openBlueprintOptions } from './blueprint-canvas';
import { installedExecutable, launchDesktopFixture } from './desktop-fixture';
import { cleanVerificationDirectories } from './verification-cleanup';

function fixture(name: string, componentName: string, stateName: string, fieldName: string) {
  const project = createProject(name), graph = createBlueprintGraph('function', componentName);
  graph.id = 'clipboard_component';
  graph.componentDefinition = {
    version: 2,
    state: [{ id: 'remaining', name: stateName, type: 'number', initial: 12 }],
    fields: { limit: { type: 'number' } },
    events: [{ id: 'when_shown', event: 'show', entryNodeId: graph.nodes[0].id }],
    messages: [{ name: 'updated', payloadType: 'number', description: `${stateName}已更新` }],
    capabilities: { emits: ['updated'] },
  };
  graph.exposedInputs = [blueprintPin('limit', fieldName, 'input', 'number')];
  project.blueprints = [graph];
  requireProjectFormat(project, componentV2ProjectFormat);
  return { project, graph };
}

function addRouteFixture(project: Project, name: string, field: 'caption' | 'speaker') {
  const graph = createBlueprintGraph('function', name);
  graph.exposedInputs = [blueprintPin('caption', '正文', 'input', 'component'), blueprintPin('speaker', '发言人', 'input', 'component')];
  graph.componentDefinition = { version: 1, routes: { [field]: { kind: 'text', binding: field === 'caption' ? 'dialogue' : 'speaker' } } };
  syncUiBehaviorGraphFromRoutes(graph);
  project.blueprints.push(graph);
  return graph;
}

const canvas = (page: Page) => page.locator('.generic-blueprint-workspace:visible .flow-container');
const nodes = (page: Page) => canvas(page).locator('.react-flow__node');
const dialog = (page: Page) => page.getByRole('dialog', { name: '核对蓝图片段', exact: true });

async function useIsolatedClipboard(page: Page) {
  return page.evaluateHandle(() => {
    const clipboard = { text: '' };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      async readText() { return clipboard.text; },
      async writeText(text: string) { clipboard.text = text; },
    } });
    return clipboard;
  });
}

async function openGraph(page: Page, graph: BlueprintGraph) {
  const picker = page.getByLabel('蓝图资源', { exact: true });
  await picker.selectOption(`graph:${graph.id}`);
  await expect(picker).toHaveValue(`graph:${graph.id}`);
  await expect(nodes(page)).toHaveCount(graph.nodes.length);
  await fitBlueprintCanvas(page);
}

async function paste(page: Page) {
  await (await openBlueprintOptions(page)).getByRole('button', { name: '粘贴蓝图片段', exact: true }).click();
}

export async function verifyReviewClipboard(root: string, outputRoot: string) {
  if (installedExecutable) throw new Error('组件片段验收仅使用开发版。');
  const output = path.join(outputRoot, 'clipboard');
  const sandbox = path.join(output, 'clipboard-sandbox');
  const source = fixture('组件剪贴板 · 作者', '倒计时组件', '剩余秒数', '最长秒数');
  const target = fixture('组件剪贴板 · 接收', '商店组件', '剩余购买次数', '购买限制');
  const routeSource = addRouteFixture(source.project, '转接发言人', 'speaker'), routeTarget = addRouteFixture(source.project, '转接正文', 'caption');
  const incompatible = fixture('不兼容组件夹具', '文字状态组件', '货物名称', '购买限制').graph;
  incompatible.id = 'different_component';
  if (incompatible.componentDefinition?.version !== 2) throw new Error('缺少组件契约夹具。');
  incompatible.componentDefinition.state = [{ id: 'remaining', name: '货物名称', type: 'string', initial: '货物' }];
  target.project.blueprints.push(incompatible);
  const read = { ...blueprintNodeDefaults('getComponentState'), id: 'read_count', x: 300, y: 0 };
  const write = { ...blueprintNodeDefaults('setComponentState'), id: 'write_count', x: 610, y: 0 };
  const input = { ...blueprintNodeDefaults('getInput'), id: 'read_limit', x: 300, y: 240 };
  const emit = { ...blueprintNodeDefaults('sendComponentMessage'), id: 'send_updated', x: 610, y: 240 };
  read.properties.stateId = write.properties.stateId = 'remaining';
  input.properties.inputId = 'limit'; emit.properties.message = 'updated';
  source.graph.nodes.push(read, write, input, emit);
  synchronizeBlueprintSignatures(source.project); synchronizeBlueprintSignatures(target.project);
  expect(connectBlueprintPins(source.graph, read.id, 'value', write.id, 'value')).toBeUndefined();

  const file = (project: Project) => path.join(sandbox, project.id, 'project.vns.json');
  const checks: string[] = [], errors: string[] = [];
  const save = async (page: Page, project: Project) => {
    await page.getByRole('button', { name: '保存工程', exact: true }).click();
    await expect(page.locator('.dirty-dot')).toHaveCount(0);
    return JSON.parse(await fs.readFile(file(project), 'utf8')) as Project;
  };
  let app: ElectronApplication | undefined, activePage: Page | undefined, failure: string | undefined;
  let phase = '创建隔离夹具';
  async function launch(work: { project: Project; graph: BlueprintGraph }) {
    app = await launchDesktopFixture({ root, profile: path.join(sandbox, `${work.project.id}-profile`), projectFile: file(work.project) });
    const page = activePage = await app.firstWindow(); page.setDefaultTimeout(12000);
    page.on('pageerror', error => errors.push(error.message));
    await expect(page.locator('.project-title strong')).toHaveText(work.project.name);
    await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.setContentSize(1440, 960); window.focus(); });
    expect(new URL(page.url()).protocol).toBe('file:');
    await page.locator('[data-workspace-tab="blueprint"]').click();
    await openGraph(page, work.graph);
    return { page, clipboard: await useIsolatedClipboard(page) };
  }
  try {
    for (const work of [source, target]) {
      await fs.mkdir(path.dirname(file(work.project)), { recursive: true });
      await saveProject(file(work.project), work.project);
    }
    phase = '同图直接粘贴';
    const sender = await launch(source);
    await canvas(sender.page).focus(); await sender.page.keyboard.press('Control+a');
    await expect(canvas(sender.page).locator('.react-flow__node.selected')).toHaveCount(source.graph.nodes.length);
    await (await openBlueprintOptions(sender.page)).getByRole('button', { name: '复制为分享文本', exact: true }).click();
    const shared = await sender.clipboard.evaluate(clipboard => clipboard.text);
    expect(JSON.parse(shared)).toMatchObject({ version: 5, omittedEntry: true, componentReferences: {
      [read.id]: { kind: 'state', id: 'remaining', declaration: { name: '剩余秒数' } },
      [input.id]: { kind: 'field', id: 'limit' }, [emit.id]: { kind: 'send', id: 'updated' },
    } });
    await paste(sender.page);
    await expect(dialog(sender.page)).toHaveCount(0);
    await expect(nodes(sender.page)).toHaveCount(source.graph.nodes.length + 4);
    await sender.page.getByRole('button', { name: '撤销', exact: true }).click();
    await expect(nodes(sender.page)).toHaveCount(source.graph.nodes.length);
    checks.push('同图复制仅分享所选引用契约，无额外确认，一次撤销回到原图。');

    phase = '组件路由：同图拒绝重复，不同字段可粘贴';
    await openGraph(sender.page, routeSource);
    const beforeRoutes = await save(sender.page, source.project);
    await canvas(sender.page).focus(); await sender.page.keyboard.press('Control+a');
    await expect(canvas(sender.page).locator('.react-flow__node.selected')).toHaveCount(routeSource.nodes.length);
    await (await openBlueprintOptions(sender.page)).getByRole('button', { name: '复制为分享文本', exact: true }).click();
    const routeText = JSON.parse(await sender.clipboard.evaluate(clipboard => clipboard.text));
    expect(routeText.nodes.map((node: { type: string }) => node.type)).toEqual(['getInput', 'uiComponentRoute']);
    expect(routeText.links).toHaveLength(1);
    await paste(sender.page);
    await expect(sender.page.locator('.blueprint-status')).toContainText('组件字段“发言人”的页面功能接线重复，未粘贴');
    await expect(dialog(sender.page)).toHaveCount(0);
    await expect(nodes(sender.page)).toHaveCount(routeSource.nodes.length);
    await expect(sender.page.locator('.dirty-dot')).toHaveCount(0);
    expect((await save(sender.page, source.project)).blueprints).toEqual(beforeRoutes.blueprints);
    await sender.page.screenshot({ path: path.join(output, 'clipboard-duplicate-page-route.png') });

    await openGraph(sender.page, routeTarget);
    await paste(sender.page); await dialog(sender.page).getByRole('button', { name: '仍然粘贴', exact: true }).click();
    await expect(dialog(sender.page)).toHaveCount(0);
    await expect(nodes(sender.page)).toHaveCount(routeTarget.nodes.length + 2);
    const savedRoute = (await save(sender.page, source.project)).blueprints.find(graph => graph.id === routeTarget.id)!;
    const previousRoute = beforeRoutes.blueprints.find(graph => graph.id === routeTarget.id)!;
    expect(savedRoute.nodes.slice(0, previousRoute.nodes.length)).toEqual(previousRoute.nodes);
    expect(savedRoute.links.slice(0, previousRoute.links.length)).toEqual(previousRoute.links);
    expect(savedRoute.links).toHaveLength(previousRoute.links.length + 1);
    expect(savedRoute.componentDefinition?.routes).toEqual({ caption: { kind: 'text', binding: 'dialogue' }, speaker: { kind: 'text', binding: 'speaker' } });
    await sender.page.getByRole('button', { name: '撤销', exact: true }).click();
    expect((await save(sender.page, source.project)).blueprints).toEqual(beforeRoutes.blueprints);
    checks.push('同图复制完整页面功能接线会拒绝重复字段，未改节点、连线或路由；不同字段可粘贴并可一次撤销。');
    await app!.close(); app = undefined;

    phase = '跨作品同名引用核对';
    const receiver = await launch(target);
    await receiver.clipboard.evaluate((clipboard, text) => { clipboard.text = '```json\n' + text + '\n```'; }, shared);
    const before = await save(receiver.page, target.project);
    await paste(receiver.page);
    const review = dialog(receiver.page);
    await expect(review.getByRole('heading', { name: '待核对事项', exact: true })).toBeVisible();
    await expect(review.getByRole('listitem')).toHaveCount(4);
    await expect(review).toContainText(/实例状态.*倒计时组件.*剩余秒数.*商店组件.*剩余购买次数/);
    await expect(review).toContainText(/组件字段.*最长秒数.*购买限制/);
    await expect(review).toContainText(/发送组件消息.*剩余秒数已更新.*剩余购买次数已更新/);
    await receiver.page.screenshot({ path: path.join(output, 'clipboard-review-components.png') });
    await review.getByRole('button', { name: '取消', exact: true }).click();
    expect((await save(receiver.page, target.project)).blueprints).toEqual(before.blueprints);

    await paste(receiver.page); await review.getByRole('button', { name: '仍然粘贴', exact: true }).click();
    await expect(review).toHaveCount(0);
    await expect(nodes(receiver.page)).toHaveCount(target.graph.nodes.length + 4);
    const imported = (await save(receiver.page, target.project)).blueprints.find(graph => graph.id === target.graph.id)!;
    expect(imported.componentDefinition).toEqual(before.blueprints.find(graph => graph.id === target.graph.id)!.componentDefinition);
    expect(imported.nodes.filter(node => node.type !== 'event').map(node => node.properties)).toEqual([read.properties, write.properties, input.properties, emit.properties]);
    expect(imported.links).toEqual([expect.objectContaining({ fromNodeId: imported.nodes.find(node => node.type === 'getComponentState')!.id,
      toNodeId: imported.nodes.find(node => node.type === 'setComponentState')!.id, fromPinId: 'value', toPinId: 'value' })]);
    await receiver.page.getByRole('button', { name: '撤销', exact: true }).click();
    expect((await save(receiver.page, target.project)).blueprints).toEqual(before.blueprints);
    checks.push('跨作品同 ID、同类型的状态、字段和消息均展示来源／目标；取消不写入，明确确认后保留连线且可一次撤销。');

    phase = '旧片段与不兼容目标';
    await receiver.clipboard.evaluate((clipboard, text) => {
      const legacy = JSON.parse(text); legacy.version = 1; delete legacy.componentReferences;
      clipboard.text = JSON.stringify(legacy);
    }, shared);
    await paste(receiver.page);
    await expect(review).toContainText('片段未记录所属组件或页面的契约');
    await expect(review.getByRole('button', { name: '仍然粘贴', exact: true })).toBeEnabled();
    await review.getByRole('button', { name: '取消', exact: true }).click();
    await receiver.clipboard.evaluate((clipboard, text) => { clipboard.text = text; }, shared);
    await openGraph(receiver.page, incompatible); await paste(receiver.page);
    const conflicts = review.getByRole('region', { name: '不兼容的组件引用', exact: true }).getByRole('listitem');
    await expect(conflicts).toHaveCount(2);
    for (const [index, node] of [read, write].entries()) {
      const item = conflicts.nth(index);
      await expect(item).toContainText(node.name);
      await expect(item).toContainText(/来源：.*倒计时组件.*剩余秒数.*目标：.*文字状态组件.*货物名称.*实例状态的类型或列表项类型不兼容/);
    }
    const warnings = review.getByRole('region', { name: '待核对事项', exact: true });
    await expect(warnings.getByRole('listitem')).toHaveCount(2);
    await expect(warnings).not.toContainText('实例状态的类型或列表项类型不兼容');
    await expect(review.getByRole('button', { name: '无法粘贴', exact: true })).toBeDisabled();
    await receiver.page.screenshot({ path: path.join(output, 'clipboard-incompatible-components.png') });
    await review.getByRole('button', { name: '取消', exact: true }).click();
    expect((await save(receiver.page, target.project)).blueprints).toEqual(before.blueprints);
    expect(errors).toEqual([]);
    checks.push('旧文本能读但未知作用域须核对；类型不兼容直接禁用粘贴，不修改目标。');
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
    await activePage?.screenshot({ path: path.join(output, 'clipboard-failure.png') }).catch(() => undefined);
  } finally {
    await app?.close();
  }
  const cleanup = await cleanVerificationDirectories(output, ['clipboard-sandbox']);
  const report = { passed: !failure && !cleanup.errors.length, phase, checks, failure, errors, cleanup, output };
  await fs.writeFile(path.join(output, 'clipboard-report.json'), JSON.stringify(report, null, 2));
  if (!report.passed) throw new Error(`组件片段验收失败（${phase}）：${failure ?? cleanup.errors.map(issue => issue.error).join('；')}`);
  return report;
}
