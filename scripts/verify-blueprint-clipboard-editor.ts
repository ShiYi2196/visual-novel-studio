import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createProject, type BlueprintGraph, type BlueprintNode, type Project } from '../src/core/model';
import { saveProject } from '../src/desktop/project-store';
import { fitBlueprintCanvas, openBlueprintOptions } from './lib/blueprint-canvas';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (installedExecutable) throw new Error('请使用当前源码的 dist 开发构建验收，不测试已安装的旧版本。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const output = path.join(root, 'artifacts', 'blueprint-clipboard-editor', new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID().slice(0, 8));
const sandbox = path.join(output, 'sandbox');
const source = createProject('蓝图分享 · 作者'), recipient = createProject('蓝图分享 · 朋友');
const original = createBlueprintGraph('function', '蓝图分享来源'), destination = createBlueprintGraph('function', '接收蓝图分享');
original.id = 'share_source'; destination.id = 'share_destination';
function fixtureNode(type: BlueprintNode['type'], id: string, name: string, x: number, y: number) {
  return { ...blueprintNodeDefaults(type), id, name, x, y };
}
const entry = fixtureNode('event', 'share_entry', '原有入口', 0, 0);
const first = fixtureNode('delay', 'share_first', '先等待', 380, 0);
const second = fixtureNode('delay', 'share_second', '再等待', 760, 0);
const calculation = fixtureNode('math', 'share_calc', '秒数相乘', 760, 270);
const reader = fixtureNode('getVariable', 'share_state', '读取作者变量', 380, 270);
const writer = fixtureNode('setVariable', 'share_write', '写入作者变量', 760, 550);
const text = fixtureNode('literal', 'share_text', '可编辑文字', 0, 270);
first.properties.seconds = 1.25; calculation.properties = { operation: 'multiply', a: 2, b: 3 };
reader.properties = { scope: 'project', variableId: 'author_score' }; writer.properties = { ...reader.properties, value: 12 }; text.properties.value = '原有文字';
original.nodes = [entry, first, second, calculation, reader, text, writer];
for (const [from, pin, to, input] of [[entry.id, 'exec', first.id, 'exec_in'], [first.id, 'exec_out', second.id, 'exec_in'], [calculation.id, 'result', second.id, 'seconds'], [reader.id, 'value', writer.id, 'value']]) {
  expect(connectBlueprintPins(original, from, pin, to, input)).toBeUndefined();
}
destination.nodes = [fixtureNode('event', 'recipient_entry', '朋友的入口', 0, 0), fixtureNode('comment', 'recipient_note', '朋友已有的便签', 350, 320)];
source.blueprints = [original]; recipient.blueprints = [destination];
source.variables = [{ id: 'author_score', name: '好感度', type: 'number', initial: 7, persistent: false }];
synchronizeBlueprintSignatures(source);
recipient.variables = [
  { id: 'different_score', name: '好感度', type: 'number', initial: 28, persistent: false },
  { id: 'story_affinity', name: '剧情亲密值', type: 'number', initial: 3, persistent: false },
  { id: 'affinity_title', name: '关系称呼', type: 'string', initial: '好友', persistent: false },
  { id: 'player_affinity', name: '本机记录值', type: 'number', initial: 5, persistent: true },
];
const shared = [first, second, calculation];
const checks: string[] = [], errors: string[] = [];
const record = (name: string) => { checks.push(name); console.log(`PASS ${checks.length}: ${name}`); };
const file = (project: Project) => path.join(sandbox, project.id, 'project.vns.json');
const workspace = (page: Page) => page.locator('.generic-blueprint-workspace:visible');
const canvas = (page: Page) => workspace(page).locator('.flow-container');
const nodes = (page: Page) => canvas(page).locator('.react-flow__node');
const node = (page: Page, id: string) => canvas(page).locator(`.react-flow__node[data-id="${id}"]`);
const review = (page: Page) => page.getByRole('dialog', { name: '核对蓝图片段', exact: true });

async function privateClipboard(page: Page) {
  return page.evaluateHandle(() => {
    const state = { text: '', denyRead: false, denyWrite: false, copies: [] as { shortcutTrusted: boolean; claimed: boolean }[], nativePastes: 0, editablePasteUnclaimed: false };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      async readText() { if (state.denyRead) throw new DOMException('读取被拒绝', 'NotAllowedError'); return state.text; },
      async writeText(value: string) { if (state.denyWrite) throw new DOMException('写入被拒绝', 'NotAllowedError'); state.text = value; },
    } });
    window.addEventListener('keydown', event => {
      if (!event.isTrusted || !event.ctrlKey || event.key.toLowerCase() !== 'c' || !(event.target instanceof Element)) return;
      event.preventDefault();
      const data = new DataTransfer();
      const claimed = !event.target.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: data }));
      state.copies.push({ shortcutTrusted: event.isTrusted, claimed });
      if (claimed) state.text = data.getData('text/plain');
    }, true);
    window.addEventListener('paste', event => {
      const data = new DataTransfer(); data.setData('text/plain', state.text);
      Object.defineProperty(event, 'clipboardData', { value: data });
      if (event.isTrusted) state.nativePastes++;
    }, true);
    window.addEventListener('paste', event => {
      if (event.target instanceof HTMLInputElement) state.editablePasteUnclaimed = !event.defaultPrevented;
      event.preventDefault();
    });
    window.addEventListener('beforeinput', event => { if (event.inputType === 'insertFromPaste') event.preventDefault(); }, true);
    return state;
  });
}

let app: ElectronApplication | undefined, page: Page | undefined, phase = '创建合成工程';
async function launch(project: Project, graph: BlueprintGraph) {
  app = await launchDesktopFixture({ root, profile: path.join(sandbox, project.id + '-profile'), projectFile: file(project) });
  const current = await app.firstWindow(); page = current; current.setDefaultTimeout(10000);
  current.on('pageerror', error => errors.push(error.message));
  await expect(current.locator('.project-title strong')).toHaveText(project.name);
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.setContentSize(1650, 1050); window.focus(); });
  expect(new URL(current.url()).protocol).toBe('file:');
  await current.locator('[data-workspace-tab="blueprint"]').click();
  await current.getByLabel('蓝图资源', { exact: true }).selectOption('graph:' + graph.id);
  await fitBlueprintCanvas(current);
  return { page: current, clipboard: await privateClipboard(current) };
}
async function panePoint(page: Page) {
  return canvas(page).locator('.react-flow__pane').evaluate(pane => {
    const box = pane.getBoundingClientRect();
    for (let y = Math.ceil(box.top + 35); y < box.bottom - 25; y += 32) for (let x = Math.ceil(box.left + 35); x < box.right - 25; x += 32) {
      if (document.elementFromPoint(x, y) === pane) return { x, y };
    }
    throw new Error('没有找到不被节点、连线或浮层遮挡的画布空白处。');
  });
}
async function select(page: Page, ids: string[]) {
  const title = (id: string) => node(page, id).locator('.graph-node-title strong').first();
  if (await canvas(page).locator('.react-flow__node.selected').count()) {
    const at = await panePoint(page); await page.mouse.click(at.x, at.y);
    await expect(canvas(page).locator('.react-flow__node.selected')).toHaveCount(0);
  }
  await title(ids[0]).click();
  for (const id of ids.slice(1)) await title(id).click({ modifiers: ['Control'] });
  await expect(canvas(page).locator('.react-flow__node.selected')).toHaveCount(ids.length);
}
async function save(page: Page, project: Project) {
  await page.getByRole('button', { name: '保存工程', exact: true }).click(); await expect(page.locator('.dirty-dot')).toHaveCount(0);
  return JSON.parse(await fs.readFile(file(project), 'utf8')) as Project;
}
async function paste(page: Page) {
  await canvas(page).focus(); await expect(canvas(page)).toBeFocused(); await page.keyboard.press('Control+v');
}
const graphOf = (project: Project, id: string) => project.blueprints.find(graph => graph.id === id)!;
let failure: string | undefined;
try {
  for (const project of [source, recipient]) { await fs.mkdir(path.dirname(file(project)), { recursive: true }); await saveProject(file(project), project); }
  const sender = await launch(source, original);
  const sourceGraph = graphOf(await save(sender.page, source), original.id);
  phase = '发送方多选，执行线、数据线与边界线';
  await select(sender.page, shared.map(item => item.id));
  await sender.page.keyboard.press('Control+c');
  expect(await sender.clipboard.evaluate(state => state.copies.at(-1))).toEqual({ shortcutTrusted: true, claimed: true });
  const message = await sender.clipboard.evaluate(state => state.text);
  const fragment = JSON.parse(message);
  expect(fragment).toMatchObject({ format: 'vns.blueprint-fragment', version: 1, source: { projectId: source.id, graphId: original.id }, boundaryLinks: 1 });
  expect(fragment.nodes).toHaveLength(3); expect(fragment.links).toHaveLength(2);
  expect(message).not.toContain('原有入口'); expect(message).not.toContain('author_score');
  record('Ctrl+C 对框选的 3 个节点生成可发送的纯 JSON；只保留两条内部连线，外部连线只计数。');

  phase = '右键所选节点与系统写入被拒绝';
  const selectedPoint = await node(sender.page, first.id).locator('.graph-node-title strong').first().evaluate(element => {
    const box = element.getBoundingClientRect(), x = box.x + box.width / 2, y = box.y + box.height / 2;
    if (!document.elementFromPoint(x, y)?.closest('.react-flow__node.selected, .react-flow__nodesselection-rect')) throw new Error('所选节点标题或多选框必须是右键命中的对象。');
    return { x, y };
  });
  await sender.clipboard.evaluate(state => { state.text = '右键之前'; });
  await sender.page.mouse.click(selectedPoint.x, selectedPoint.y, { button: 'right' });
  const nodeMenu = sender.page.getByRole('menu', { name: '蓝图节点操作', exact: true });
  await expect(nodeMenu).toBeVisible(); await expect(canvas(sender.page).locator('.react-flow__node.selected')).toHaveCount(3);
  await nodeMenu.getByRole('menuitem', { name: '复制为分享文本', exact: true }).click();
  expect(await sender.clipboard.evaluate(state => state.text)).toBe(message);
  await expect(canvas(sender.page).locator('.react-flow__node.selected')).toHaveCount(3);
  await sender.clipboard.evaluate(state => { state.denyWrite = true; state.text = '原剪贴板'; });
  await (await openBlueprintOptions(sender.page)).getByRole('button', { name: '复制为分享文本', exact: true }).click();
  const manualCopy = sender.page.getByRole('dialog', { name: '复制分享文本', exact: true }), copyText = manualCopy.getByRole('textbox', { name: '蓝图分享文本', exact: true });
  await expect(copyText).toBeVisible(); const manualMessage = await copyText.inputValue(); expect(manualMessage).toBe(message);
  expect(await copyText.evaluate(element => { const field = element as HTMLTextAreaElement; return [field.readOnly, field.selectionStart, field.selectionEnd]; })).toEqual([true, 0, manualMessage.length]);
  expect(await sender.clipboard.evaluate(state => state.text)).toBe('原剪贴板');
  await manualCopy.getByRole('button', { name: '关闭', exact: true }).click(); await sender.clipboard.evaluate(state => { state.denyWrite = false; });
  record('对选中节点或多选框右键仍复制完整组；系统拒绝写入时，备用框选中可手动发送的完整文本，不覆盖剪贴板。');

  phase = '画布全选保护事件入口';
  await canvas(sender.page).focus(); await sender.page.keyboard.press('Control+a');
  await expect(canvas(sender.page).locator('.react-flow__node.selected')).toHaveCount(sourceGraph.nodes.length);
  await sender.page.keyboard.press('Control+c');
  const all = JSON.parse(await sender.clipboard.evaluate(state => state.text));
  expect(all.omittedEntry).toBe(true); expect(all.nodes).toHaveLength(sourceGraph.nodes.length - 1); expect(all.links).toHaveLength(3);
  expect(all.nodes.map((node: BlueprintNode) => node.type)).not.toContain('event'); expect(all.boundaryLinks).toBe(1);
  record('画布 Ctrl+A 全选时，分享文本省略唯一事件入口并明确计数，保留其余节点和内部连线。');

  phase = '菜单复制与输入框快捷键';
  await select(sender.page, [reader.id]);
  const options = await openBlueprintOptions(sender.page);
  await options.getByRole('button', { name: '复制为分享文本', exact: true }).click();
  const dependencyMessage = await sender.clipboard.evaluate(state => state.text);
  expect(JSON.parse(dependencyMessage).nodes[0].properties.variableId).toBe('author_score');
  const field = node(sender.page, text.id).getByRole('textbox');
  await field.click(); await field.press('Control+a'); await field.press('Control+c');
  expect(await sender.clipboard.evaluate(state => state.copies.at(-1))).toEqual({ shortcutTrusted: true, claimed: false });
  await field.press('Control+v');
  expect(await sender.clipboard.evaluate(state => ({ native: state.nativePastes, unclaimed: state.editablePasteUnclaimed }))).toEqual({ native: 1, unclaimed: true });
  await expect(field).toHaveValue('原有文字'); await expect(nodes(sender.page)).toHaveCount(sourceGraph.nodes.length);
  expect(graphOf(await save(sender.page, source), original.id)).toEqual(sourceGraph);
  record('菜单复制可分享变量节点；节点内文字框不拦截复制粘贴，没有新增节点、覆盖来源或改变原图。');

  phase = '分享读写同一变量的两个节点';
  await select(sender.page, [reader.id, writer.id]); await sender.page.keyboard.press('Control+c');
  const variableMessage = await sender.clipboard.evaluate(state => state.text);
  const variableFragment = JSON.parse(variableMessage);
  expect(variableFragment.nodes).toHaveLength(2); expect(variableFragment.links).toHaveLength(1);
  expect(variableFragment.nodes.map((item: BlueprintNode) => item.properties.variableId)).toEqual(['author_score', 'author_score']);
  expect(variableFragment.nodes.map((item: BlueprintNode) => item.pins.find(pin => pin.id === 'value')?.dataType)).toEqual(['number', 'number']);
  expect(variableFragment.links[0]).toMatchObject({ fromNodeId: reader.id, fromPinId: 'value', toNodeId: writer.id, toPinId: 'value' });
  phase = '同图快捷粘贴及菜单主动换变量';
  await paste(sender.page); await expect(review(sender.page)).toHaveCount(0); await expect(nodes(sender.page)).toHaveCount(sourceGraph.nodes.length + 2);
  await sender.page.getByRole('button', { name: '撤销', exact: true }).click();
  await (await openBlueprintOptions(sender.page)).getByRole('button', { name: '粘贴蓝图片段', exact: true }).click();
  const localReview = review(sender.page); await expect(localReview.getByRole('combobox', { name: '将好感度映射到' })).toHaveValue('');
  await localReview.getByRole('button', { name: '取消', exact: true }).click();
  expect(graphOf(await save(sender.page, source), original.id)).toEqual(sourceGraph);
  record('同图兼容变量可直接 Ctrl+V，菜单粘贴可主动选择映射；撤销或取消保留原图。');
  await app!.close(); app = undefined;

  phase = '独立接收方从聊天文本粘贴';
  const friend = await launch(recipient, destination);
  const before = graphOf(await save(friend.page, recipient), destination.id);
  await friend.clipboard.evaluate((state, sharedText) => { state.text = '\uFEFF```json\r\n' + sharedText + '\r\n```'; }, message);
  await paste(friend.page); await expect(nodes(friend.page)).toHaveCount(before.nodes.length + 3);
  expect(await friend.clipboard.evaluate(state => state.nativePastes)).toBe(1);
  await expect(canvas(friend.page).locator('.react-flow__node.selected')).toHaveCount(3); await expect(review(friend.page)).toHaveCount(0);
  const after = graphOf(await save(friend.page, recipient), destination.id);
  const copies = shared.map(item => after.nodes.find(copy => copy.name === item.name)!);
  for (const [index, copy] of copies.entries()) {
    const authored = sourceGraph.nodes.find(node => node.id === shared[index].id)!;
    expect(copy.id).not.toBe(authored.id); expect(copy.properties).toEqual(authored.properties); expect(copy.pins).toEqual(authored.pins);
    expect(copy.x - copies[0].x).toBeCloseTo(authored.x - first.x); expect(copy.y - copies[0].y).toBeCloseTo(authored.y - first.y);
  }
  expect(after.nodes.filter(node => before.nodes.some(existing => existing.id === node.id))).toEqual(before.nodes);
  expect(after.links).toHaveLength(2);
  expect(after.links).toEqual(expect.arrayContaining([
    expect.objectContaining({ fromNodeId: copies[0].id, fromPinId: 'exec_out', toNodeId: copies[1].id, toPinId: 'exec_in' }),
    expect.objectContaining({ fromNodeId: copies[2].id, fromPinId: 'result', toNodeId: copies[1].id, toPinId: 'seconds' }),
  ]));
  expect(after.links.some(link => sourceGraph.links.some(original => original.id === link.id))).toBe(false);
  await friend.page.screenshot({ path: path.join(output, 'received-fragment.png') });
  record('在另一工程和独立进程粘贴聊天代码块，创建全新节点与连线 ID，保留参数、布局与全部内部引脚，不自动接到旧图。');

  phase = '单步撤销、重做和重复粘贴';
  await friend.page.getByRole('button', { name: '撤销', exact: true }).click(); expect(graphOf(await save(friend.page, recipient), destination.id)).toEqual(before);
  await friend.page.getByRole('button', { name: '重做', exact: true }).click(); expect(graphOf(await save(friend.page, recipient), destination.id)).toEqual(after);
  await paste(friend.page); await expect(nodes(friend.page)).toHaveCount(after.nodes.length + 3);
  const repeated = graphOf(await save(friend.page, recipient), destination.id);
  expect(new Set(repeated.nodes.map(node => node.id)).size).toBe(repeated.nodes.length);
  expect(new Set(repeated.links.map(link => link.id)).size).toBe(repeated.links.length);
  await friend.page.getByRole('button', { name: '撤销', exact: true }).click(); expect(graphOf(await save(friend.page, recipient), destination.id)).toEqual(after);
  record('整组粘贴只占一次撤销，重做恢复相同 ID；重复粘贴产生独立副本，一次撤销不会动第一组。');

  phase = '空白处右键按点击位置粘贴';
  const click = await panePoint(friend.page); await friend.page.mouse.click(click.x, click.y, { button: 'right' });
  const picker = friend.page.getByRole('dialog', { name: '添加蓝图节点', exact: true });
  await expect(picker).toBeVisible(); await picker.locator('.node-picker-heading').getByRole('button', { name: '粘贴蓝图片段', exact: true }).click();
  await expect(nodes(friend.page)).toHaveCount(after.nodes.length + shared.length); await expect(picker).toHaveCount(0);
  const added = canvas(friend.page).locator('.react-flow__node.selected').filter({ has: friend.page.locator(`.graph-node-title strong[title="${first.name}"]`) });
  const placed = (await added.boundingBox())!;
  expect(Math.abs(placed.x - click.x)).toBeLessThan(3); expect(Math.abs(placed.y - click.y)).toBeLessThan(3);
  await friend.page.getByRole('button', { name: '撤销', exact: true }).click(); expect(graphOf(await save(friend.page, recipient), destination.id)).toEqual(after);
  record('空白处右键的节点搜索标题栏可粘贴；片段左上角与实际点击位置匹配，一次撤销整组恢复。');

  phase = '系统读取被拒绝时手工接收分享文本';
  await friend.clipboard.evaluate(state => { state.denyRead = true; });
  await (await openBlueprintOptions(friend.page)).getByRole('button', { name: '粘贴蓝图片段', exact: true }).click();
  const manualPaste = friend.page.getByRole('dialog', { name: '从文本粘贴蓝图片段', exact: true });
  const pasteButton = manualPaste.getByRole('button', { name: '粘贴', exact: true });
  await expect(pasteButton).toBeDisabled(); await manualPaste.getByRole('textbox', { name: '蓝图分享文本', exact: true }).fill(manualMessage);
  await pasteButton.click(); await expect(manualPaste).toHaveCount(0); await expect(nodes(friend.page)).toHaveCount(after.nodes.length + shared.length);
  const manualResult = graphOf(await save(friend.page, recipient), destination.id); expect(manualResult.links).toHaveLength(after.links.length + 2);
  await friend.page.getByRole('button', { name: '撤销', exact: true }).click(); expect(graphOf(await save(friend.page, recipient), destination.id)).toEqual(after);
  await friend.clipboard.evaluate(state => { state.denyRead = false; });
  record('系统拒绝读取时可手工输入发送方备用框的同一份文本；空文本禁用粘贴，成功后可整组撤销。');

  phase = '损坏的聊天消息';
  const status = workspace(friend.page).locator('.blueprint-status'); const previousStatus = await status.textContent();
  await friend.clipboard.evaluate((state, sharedText) => { state.text = sharedText.slice(0, -5); }, message);
  await paste(friend.page); await expect(status).not.toHaveText(previousStatus!); await expect(status).toContainText(/片段|JSON|数据|格式|损坏|截断/);
  expect(graphOf(await save(friend.page, recipient), destination.id)).toEqual(after);
  record('截断的 JSON 不写入工程，画布给出失败反馈。');

  phase = '无法识别的分享版本';
  await friend.clipboard.evaluate((state, sharedText) => { state.text = JSON.stringify({ ...JSON.parse(sharedText), version: 999 }); }, message);
  await paste(friend.page); await expect(status).toContainText('不支持这个蓝图片段版本');
  expect(graphOf(await save(friend.page, recipient), destination.id)).toEqual(after);
  record('接收方拒绝未知版本，提示双方核对编辑器版本，不修改目标工程。');

  phase = '外部变量、同名冲突及取消确认';
  await friend.clipboard.evaluate((state, sharedText) => { state.text = sharedText; }, dependencyMessage);
  await (await openBlueprintOptions(friend.page)).getByRole('button', { name: '粘贴蓝图片段', exact: true }).click();
  await expect(review(friend.page)).toBeVisible(); await expect(review(friend.page)).toContainText(/变量/);
  await expect(nodes(friend.page)).toHaveCount(after.nodes.length);
  await friend.page.screenshot({ path: path.join(output, 'review-dependency.png') });
  await review(friend.page).getByRole('button', { name: '取消', exact: true }).click();
  expect(graphOf(await save(friend.page, recipient), destination.id)).toEqual(after);
  await paste(friend.page); await review(friend.page).getByRole('button', { name: '仍然粘贴', exact: true }).click();
  await expect(nodes(friend.page)).toHaveCount(after.nodes.length + 1);
  const saved = await save(friend.page, recipient), beforeMapping = graphOf(saved, destination.id);
  expect(beforeMapping.nodes.find(node => node.name === reader.name)?.properties.variableId).toBe('author_score');
  expect(saved.variables).toEqual(recipient.variables); expect(beforeMapping.links).toEqual(after.links);
  record('外部变量需核对；取消完全不改图，确认不会因名称相同而接到朋友的变量，也不导入变量。');

  phase = '同一来源只选一次，候选严格兼容，取消不改图';
  await friend.clipboard.evaluate((state, sharedText) => { state.text = sharedText; }, variableMessage);
  await paste(friend.page);
  const mapping = review(friend.page).getByRole('combobox', { name: '将好感度映射到', exact: true });
  await expect(review(friend.page).getByRole('combobox')).toHaveCount(1); await expect(mapping).toHaveValue('');
  const choices = await mapping.locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value));
  expect(choices.sort()).toEqual(['', 'different_score', 'story_affinity']);
  await mapping.selectOption('different_score'); await expect(nodes(friend.page)).toHaveCount(beforeMapping.nodes.length);
  await review(friend.page).getByRole('button', { name: '取消', exact: true }).click();
  const cancelled = await save(friend.page, recipient);
  expect(graphOf(cancelled, destination.id)).toEqual(beforeMapping); expect(cancelled.variables).toEqual(saved.variables);
  record('同一变量的读写节点共用一行，不默认挑同名变量，也不列文字或本机变量；选好后取消，整图和变量定义不变。');

  phase = '显式映射整个读写组并保存内部连线';
  await paste(friend.page); await expect(mapping).toHaveValue(''); await mapping.selectOption('story_affinity');
  await friend.page.screenshot({ path: path.join(output, 'review-variable-mapping.png') });
  await review(friend.page).getByRole('button', { name: '应用映射并粘贴', exact: true }).click();
  await expect(review(friend.page)).toHaveCount(0); await expect(nodes(friend.page)).toHaveCount(beforeMapping.nodes.length + 2);
  const mapped = await save(friend.page, recipient), finalGraph = graphOf(mapped, destination.id);
  expect(mapped.variables).toEqual(saved.variables);
  const existingNodes = new Set(beforeMapping.nodes.map(item => item.id)), existingLinks = new Set(beforeMapping.links.map(item => item.id));
  const mappedNodes = finalGraph.nodes.filter(item => !existingNodes.has(item.id)), mappedLinks = finalGraph.links.filter(item => !existingLinks.has(item.id));
  expect({ ...finalGraph, nodes: finalGraph.nodes.filter(item => existingNodes.has(item.id)), links: finalGraph.links.filter(item => existingLinks.has(item.id)) }).toEqual(beforeMapping);
  for (const authored of [reader, writer]) {
    const copy = mappedNodes.find(item => item.type === authored.type)!;
    expect(copy.id).not.toBe(authored.id); expect(copy.properties).toEqual({ ...authored.properties, variableId: 'story_affinity' });
  }
  expect(mappedLinks).toHaveLength(1); expect(mappedLinks[0].id).not.toBe(variableFragment.links[0].id);
  expect(mappedLinks[0]).toMatchObject({ fromNodeId: mappedNodes.find(item => item.type === 'getVariable')!.id, fromPinId: 'value', toNodeId: mappedNodes.find(item => item.type === 'setVariable')!.id, toPinId: 'value' });
  expect(await friend.clipboard.evaluate(state => state.text)).toBe(variableMessage);
  expect(graphOf(JSON.parse(await fs.readFile(file(source), 'utf8')) as Project, original.id)).toEqual(sourceGraph);
  record('确认选择不同名的目标变量，两处均改用其 ID；未触及旧图、两边的源引用或接收方变量定义，新增的数据线仍连接正确。');

  phase = '撤销和重做已映射的整组节点';
  await friend.page.getByRole('button', { name: '撤销', exact: true }).click(); expect(graphOf(await save(friend.page, recipient), destination.id)).toEqual(beforeMapping);
  await friend.page.getByRole('button', { name: '重做', exact: true }).click(); expect(graphOf(await save(friend.page, recipient), destination.id)).toEqual(finalGraph);
  record('变量映射与粘贴只占一个撤销步骤；重做恢复相同节点、目标变量和连线。');

  phase = '接收方重新启动';
  await app!.close(); app = undefined; const again = await launch(recipient, destination);
  await expect(nodes(again.page)).toHaveCount(finalGraph.nodes.length); expect(graphOf(await save(again.page, recipient), destination.id)).toEqual(finalGraph);
  expect(errors).toEqual([]); record('保存并完全重启后，参数和连线仍在，两个进程均无渲染异常。');
} catch (error) {
  failure = error instanceof Error ? error.message : String(error); process.exitCode = 1;
  if (page && !page.isClosed()) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined);
} finally {
  await app?.close();
  const cleanup = await cleanVerificationDirectories(output, ['sandbox']);
  if (cleanup.errors.length) process.exitCode = 1;
  const report = { passed: !failure && !cleanup.errors.length, renderer: 'dist', phase, checks, errors, failure, cleanup,
    clipboard: '真实键盘 Ctrl+C 对应隔离的 DOM copy 事件；Ctrl+V 使用 Chromium 的可信 paste，只替换其 DataTransfer。菜单使用独立纯文本 clipboard。未读取、写入或清空 Windows 剪贴板；输入框验证原生事件未被产品消费，不测试系统原文本的实际插入。', output };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
}
