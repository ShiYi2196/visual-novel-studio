import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createCustomUiPage, gameFlowSteps } from '../src/core/game-flow';
import { createAuthoringProject, makeId, uiPageInterfaceVersion, type BlueprintGraph, type CustomUiPage, type Project } from '../src/core/model';
import { newPageReceiver } from '../src/core/page-call-blueprint';
import { storyParametersId } from '../src/core/parameter-sets';
import { currentScriptText } from '../src/core/script-text';
import { actionText, prepareStoryForPlayback, projectToText } from '../src/core/text-script';
import { blueprintPageOpening, uiPageOpeningPresets } from '../src/core/ui-page-opening';
import { validateProject } from '../src/core/validate';
import { fitBlueprintCanvas } from './lib/blueprint-canvas';
import { defaultPageParts } from './lib/default-page-parts';
import { observeEmbeddedStory } from './lib/godot-embedded-acceptance';
import type { DesktopAcceptanceContext, DesktopAcceptanceModule } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { assertPopoverItemsReachable } from './lib/popover-acceptance';
import { openStoryMode } from './lib/story-workspace';
import { expectWorkbenchSaved, openUiPageOptions, openUiPageSettings, openUiPageUsage, workbenchSaveState } from './lib/ui-design-controls';

const pageName = '渡船时刻表';
const firstText = '我在码头找到了一张时刻表。';
const secondText = '看来还能赶上末班船。';
const waitDirective = '@等待：0.20 // 等提示音落下';
const passengerInput = { id: 'passenger_count', name: '乘船人数', direction: 'input', dataType: 'number', required: false, defaultValue: 1 } as const;
const fareOutput = { id: 'total_fare', name: '船票总价', direction: 'output', dataType: 'number', required: false, defaultValue: 0 } as const;
const partySize = { id: 'party_size', name: '同行人数', type: 'number', initial: 3, persistent: false } as const;
const tripFare = { id: 'trip_fare', name: '本次船费', type: 'number', initial: 8, persistent: false } as const;
const completedFare = 36;
const themes = ['codexDark', 'codexLight'] as const;
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const usageDialog = (page: Page) => page.getByRole('dialog', { name: '页面入口', exact: true });
const pagePicker = (page: Page) => page.getByLabel('设计页面', { exact: true });

function assertOrdinaryProject(project: Project) {
  assert.deepEqual(project.extensions?.installed ?? [], []);
  assert.deepEqual(project.gamePresets ?? [], []);
  assert.deepEqual(project.editorPages ?? [], []);
  assert.deepEqual(project.minigames, []);
  assert.ok(!project.nodes.some(node => node.kind === 'minigame'));
  assert.ok(!project.blueprints.some(graph => graph.kind === 'minigame' || graph.nodes.some(node => node.type === 'finishMinigame')));
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
}

async function assertStoryChoices(page: Page) {
  const add = page.getByLabel('添加剧情节点', { exact: true });
  await expect(add).toBeVisible();
  await expect(add.locator('option[value="interaction"]')).toHaveCount(1);
  await expect(add.locator('option[value="minigame"], option[value^="preset:"], option[value^="custom:"]')).toHaveCount(0);
  await expect(add).not.toContainText(/限时点击|密码锁|场景交互/u);
}

function assertWire(graph: BlueprintGraph, from: string, output: string, to: string, input: string) {
  assert.ok(graph.links.some(link => link.fromNodeId === from && link.fromPinId === output && link.toNodeId === to && link.toPinId === input),
    `${graph.name} 缺少连线 ${from}.${output} → ${to}.${input}`);
}

function pageEvents(project: Project, target: CustomUiPage) {
  const { closeInput } = defaultPageParts(target);
  const events = project.blueprints.find(graph => graph.uiPageId === target.id);
  assert.ok(events?.kind === 'ui' && !events.nodes.some(node => node.type === 'showUiPage'));
  const click = events.nodes.find(node => node.type === 'eventClick' && node.properties.componentId === closeInput.id);
  const close = events.nodes.find(node => node.type === 'closeUiPage' && node.properties.pageId === target.id);
  assert.ok(click && close && close.properties.reason === 'completed');
  assertWire(events, click.id, 'exec', close.id, 'exec_in');
  return { events, close };
}

function verifySavedCall(before: Project, saved: Project, target: CustomUiPage) {
  assertOrdinaryProject(saved);
  assert.deepEqual(saved.ui, before.ui);
  assert.deepEqual(saved.gameFlow, before.gameFlow);
  const created = saved.variables.filter(variable => !before.variables.some(previous => previous.id === variable.id));
  assert.deepEqual(saved.variables.filter(variable => !created.includes(variable)), before.variables);
  assert.deepEqual(saved.timelinePresets, before.timelinePresets);
  const { events, close } = pageEvents(saved, target);
  assert.equal(events.id, pageEvents(before, target).events.id);
  const added = saved.blueprints.filter(graph => !before.blueprints.some(previous => previous.id === graph.id));
  assert.equal(added.length, 1, '接入一次应只新增一张入口蓝图');
  assert.equal(saved.blueprints.length, before.blueprints.length + 1);
  const [call] = added;
  assert.equal(call.kind, 'function');
  assert.equal(call.uiPageId, undefined);
  const entry = call.nodes.find(node => node.type === 'event');
  const opens = call.nodes.filter(node => node.type === 'showUiPage');
  assert.ok(entry && opens.length === 1);
  const [open] = opens;
  assert.equal(open.properties.pageId, target.id);
  assert.deepEqual(blueprintPageOpening(saved, target.id, open), uiPageOpeningPresets.dialog.value);
  assertWire(call, entry.id, 'exec', open.id, 'exec_in');
  const outputs = saved.ui.pageInterfaces?.[target.id]?.outputs ?? [];
  assert.equal(created.length, outputs.length ? 1 : 0);
  assert.deepEqual(call.exposedInputs, []);
  assert.deepEqual(call.exposedOutputs.map(pin => pin.id), ['result', 'reason', ...outputs.map(port => port.id)]);
  let previous = open;
  for (const pin of call.exposedOutputs) {
    const write = call.nodes.find(node => node.type === 'setOutput' && node.properties.outputId === pin.id);
    assert.ok(write);
    assertWire(call, previous.id, 'exec_out', write.id, 'exec_in');
    const source = outputs.some(port => port.id === pin.id) ? 'out_' + pin.id : pin.id;
    assertWire(call, open.id, source, write.id, 'value');
    previous = write;
  }
  if (outputs.length) {
    const [receipt] = created;
    assert.equal(receipt.name, target.name + '关闭文字');
    assert.equal(receipt.type, 'string');
    assert.equal(receipt.parameterSetId, storyParametersId);
    assert.equal(receipt.persistent, false);
    const resultWriter = call.nodes.find(node => node.type === 'setVariable' && node.properties.variableId === receipt.id);
    const branch = call.nodes.find(node => node.type === 'branch');
    assert.ok(resultWriter && branch);
    assertWire(call, previous.id, 'exec_out', branch.id, 'exec_in');
    assertWire(call, branch.id, 'true', resultWriter.id, 'exec_in');
    assertWire(call, open.id, 'result', resultWriter.id, 'value');
    assert.equal(close.properties['out_' + fareOutput.id], completedFare);
    assert.equal(call.exposedOutputs.find(pin => pin.id === fareOutput.id)?.dataType, 'number');
    assert.ok(!call.nodes.some(node => node.type === 'getInput'), '已绑定的页面输入应直接读取作品参数');
    const read = call.nodes.find(node => node.type === 'getVariable' && node.properties.variableId === partySize.id);
    const write = call.nodes.find(node => node.type === 'setVariable' && node.properties.variableId === tripFare.id);
    assert.ok(read && write, '入口蓝图缺少同行人数读取或船费写入节点');
    assertWire(call, read.id, 'value', open.id, 'arg_' + passengerInput.id);
    assertWire(call, open.id, 'out_' + fareOutput.id, write.id, 'value');
  }
  const expected = structuredClone(before.nodes);
  const passage = expected.find(node => node.kind === 'passage');
  assert.ok(passage);
  passage.lines[1].actions.push({ kind: 'blueprint', blueprintId: call.id });
  assert.deepEqual(saved.nodes, expected, '应只在指定台词的原有演出末尾追加一次入口调用');
  return { call, open, events };
}

async function findLocalPage(context: DesktopAcceptanceContext, target: CustomUiPage) {
  const { page } = context;
  await context.design();
  await pagePicker(page).click();
  const directory = page.getByRole('dialog', { name: '页面目录', exact: true });
  await directory.getByLabel('搜索页面或扩展', { exact: true }).fill(target.name);
  const item = button(directory.getByRole('region', { name: '本机', exact: true }), target.name);
  await expect(item).toHaveAttribute('data-page-id', target.id);
  await assertPopoverItemsReachable(directory, [item]);
  await item.click();
  await expect(pagePicker(page)).toHaveValue(target.id);
  await expect((await openUiPageSettings(page)).getByLabel('自定义页面名称', { exact: true })).toHaveValue(target.name);
}

async function bindStoryParameters(dialog: Locator) {
  const source = dialog.getByLabel('输入来源 · ' + passengerInput.name, { exact: true });
  const read = dialog.getByLabel('读取参数 · ' + passengerInput.name, { exact: true });
  const summary = dialog.locator('.page-call-extra > summary');
  const receive = dialog.getByLabel('接收结果 · ' + fareOutput.name, { exact: true });
  await source.selectOption('variable');
  await read.selectOption(partySize.id);
  await source.selectOption('fixed');
  const fixed = dialog.getByLabel('页面输入 ' + passengerInput.name, { exact: true });
  await fixed.fill('0');
  await fixed.press('Tab');
  await expect(fixed).toHaveValue('0');
  await source.selectOption('variable');
  await read.selectOption(partySize.id);
  await expect(summary).toBeVisible();
  if (!await receive.isVisible()) await summary.click();
  await receive.selectOption(tripFare.id);
  const receipt = dialog.getByLabel('接收关闭文字', { exact: true });
  await receipt.selectOption(newPageReceiver);
  await expect(receipt.locator('option:checked')).toContainText(pageName + '关闭文字');
  await expect(dialog.locator('.page-call-receivers legend')).toContainText('接收返回内容 · 2');
  await expect(source).toHaveValue('variable');
  await expect(read).toHaveValue(partySize.id);
  await expect(read.locator('option:checked')).toContainText(partySize.name);
  await expect(receive).toHaveValue(tripFare.id);
  await expect(receive.locator('option:checked')).toContainText(tripFare.name);
  await assertPopoverItemsReachable(dialog, [source, read, summary, receive, receipt]);
}

async function verifyConnection(context: DesktopAcceptanceContext, before: Project, target: CustomUiPage) {
  const { page } = context;
  assertOrdinaryProject(before);
  assert.notEqual(target.id, before.gameRuntime?.pageId);
  const hasParameters = !!before.ui.pageInterfaces?.[target.id]?.inputs.length;
  const { titleText, closeText } = defaultPageParts(target);
  const passage = before.nodes.find(node => node.kind === 'passage');
  assert.ok(passage);
  assert.deepEqual(passage.lines.map(line => line.text), [firstText, secondText]);
  const [first, second] = passage.lines;
  const dialog = usageDialog(page);
  const submit = button(dialog, '插入页面');
  const storyEntry = (scope: Locator) => scope.getByRole('button', { name: /^剧情 · /u }).filter({ hasText: secondText });

  for (const theme of themes) {
    await context.check(`${theme} 在第二句前打开叠加弹窗，${theme === 'codexDark' ? '取消后保留原工程' : '确认后显示剧情入口'}`, async () => {
      await context.setTheme(theme);
      const settings = await openUiPageSettings(page);
      await expect(settings).toHaveAttribute('data-page-id', target.id);
      await expect(settings.locator('.ui-inspector-meta-row')).toContainText('自定义页面');
      for (const component of [titleText, closeText]) {
        const painted = page.locator(`.ui-canvas [data-component-id="${component.id}"] .ui-text-content`);
        await expect(painted).toHaveText(component.text);
        await expect(painted).toBeInViewport({ ratio: 0.95 });
      }
      await button(settings, '页面入口').scrollIntoViewIfNeeded();
      await context.capture(`01-page-${theme}`);
      await openUiPageUsage(page);
      await expect(dialog.getByRole('heading')).toContainText(target.name);
      await expect(dialog.locator('.page-connection-usage')).toHaveCount(0);
      await dialog.getByLabel('何时打开', { exact: true }).selectOption('story');
      const section = dialog.getByLabel('页面接入段落', { exact: true });
      const line = dialog.getByLabel('页面接入台词', { exact: true });
      if (theme === 'codexDark') {
        await section.selectOption('');
        await submit.click();
        await expect(dialog.getByRole('alert')).toContainText('请选择要接入的剧情段落');
      }
      await section.selectOption(passage.id);
      await expect(line).toHaveValue(first.id);
      await line.selectOption(second.id);
      await expect(line.locator('option:checked')).toContainText(secondText);
      const opening = dialog.getByLabel('页面接入预设', { exact: true });
      await expect(opening).toBeHidden();
      await expect(dialog.getByLabel('输入来源 · ' + passengerInput.name, { exact: true })).toBeHidden();
      await context.capture('01-entry-' + theme);
      await dialog.locator('.page-call-extra > summary').click();
      await expect(opening).toHaveValue('page');
      const details = dialog.locator('.ui-page-opening-details > summary');
      const presentation = dialog.getByLabel('页面接入显示方式', { exact: true });
      const timing = dialog.getByLabel('页面接入继续时机', { exact: true });
      const lifetime = dialog.getByLabel('页面接入保留范围', { exact: true });
      await details.click();
      await timing.selectOption('continue');
      await expect(presentation).toHaveValue('overlay');
      await expect(timing).toHaveValue('continue');
      await presentation.selectOption('page');
      await expect(timing).toHaveValue('wait');
      await lifetime.selectOption('scene');
      await expect(presentation).toHaveValue('overlay');
      await expect(timing).toHaveValue('continue');
      await expect(lifetime).toHaveValue('scene');
      await timing.selectOption('wait');
      await expect(lifetime).toHaveValue('owner');
      await dialog.getByLabel('页面接入输入方式', { exact: true }).selectOption('passthrough');
      await expect(dialog.getByRole('alert')).toContainText('不接收输入的等待页需要设置自动关闭时间');
      await dialog.getByLabel('页面接入自动关闭秒数', { exact: true }).fill('2');
      await dialog.getByLabel('页面接入自动关闭秒数', { exact: true }).press('Tab');
      await expect(dialog.getByRole('alert')).toHaveCount(0);
      await details.click();
      await opening.selectOption('dialog');
      await expect(dialog.getByLabel('页面接入设置', { exact: true })).toContainText('覆盖层 · 等待关闭 · 拦截底层');
      await assertPopoverItemsReachable(dialog, [line, opening, submit]);
      await line.scrollIntoViewIfNeeded();
      await expect(line).toBeInViewport({ ratio: 0.98 });
      if (hasParameters) await bindStoryParameters(dialog);
      await context.assertPopoverFits(`剧情接入-${theme}`, dialog);
      await context.capture(`02-connect-${theme}`);
      if (theme === 'codexDark') {
        if (hasParameters) {
          await opening.selectOption('notice');
          await expect(submit).toBeDisabled();
          await expect(dialog.getByRole('alert')).toContainText('已选择 2 个接收参数');
          await button(dialog, '清除接收设置').click();
          await expect(submit).toBeEnabled();
          await opening.selectOption('dialog');
          await bindStoryParameters(dialog);
        }
        await button(dialog, '取消').click();
        await expect(dialog).toBeHidden();
        await expectWorkbenchSaved(page);
        assert.deepEqual(await context.save(), before);
        return;
      }
      await submit.click();
      await expect(dialog.getByRole('status')).toContainText(`已接入剧情 · ${passage.name}`);
      await expect(dialog).toContainText('打开位置 · 1');
      await expect(storyEntry(dialog)).toBeVisible();
      await expect(button(dialog, '查看入口蓝图')).toBeEnabled();
      await button(dialog, '完成').click();
      await expect(dialog).toBeHidden();
      await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
      await page.keyboard.press('Control+s');
      await expectWorkbenchSaved(page);
    });
  }

  const saved = await context.read();
  const { call, open, events } = verifySavedCall(before, saved, target);
  context.evidence.connection = { pageId: target.id, eventGraphId: events.id, passageId: passage.id, lineId: second.id, callId: call.id, openId: open.id };
  await context.check('一次撤销同时移除入口与台词调用，重做恢复原标识和全部连线', async () => {
    await button(page, '撤销').click();
    await openUiPageUsage(page);
    await expect(button(dialog, '插入页面')).toBeVisible();
    await expect(storyEntry(dialog)).toHaveCount(0);
    await button(dialog, '取消').click();
    assert.deepEqual(await context.save(), before);
    await button(page, '重做').click();
    assert.deepEqual(await context.save(), saved);
  });

  await context.check('按编辑器播放入口解析磁盘剧本，核对同一句台词的实际演出顺序', async () => {
    const playback = prepareStoryForPlayback(await context.read());
    assert.deepEqual(playback.issues.filter(issue => issue.severity === 'error'), []);
    const actual = playback.project.nodes.find(node => node.id === passage.id);
    assert.ok(actual?.kind === 'passage');
    const actions = actual.lines.find(line => line.id === second.id)?.actions;
    context.evidence.playback = { storedText: !!saved.scriptText, actions };
    if (before.scriptText) {
      assert.ok(saved.scriptText);
      const command = actionText(saved, { kind: 'blueprint', blueprintId: call.id });
      assert.ok(before.scriptText.content.includes(waitDirective));
      assert.equal(saved.scriptText.content, before.scriptText.content.replace(waitDirective, waitDirective + '\n' + command));
      await openStoryMode(page, 'text');
      const source = page.getByRole('textbox', { name: '中文文本剧本', exact: true });
      await expect(source).toBeVisible();
      await context.capture('03-saved-source');
    }
    assert.deepEqual(actions, [...second.actions, { kind: 'blueprint', blueprintId: call.id }], '播放时页面调用丢失，请检查页面接入事务是否同步了文本剧本');
  });

  await context.check('保存重开后由页面定位到第二句，从演出进入同一入口蓝图并返回页面事件图', async () => {
    await context.reopen();
    const reopened = context.page;
    await findLocalPage(context, target);
    await openUiPageUsage(reopened);
    const usage = usageDialog(reopened);
    await expect(usage).toContainText('打开位置 · 1');
    await expect(usage.getByLabel('何时打开', { exact: true })).toHaveCount(0);
    await expect(button(usage, '添加入口')).toBeVisible();
    await expect(storyEntry(usage)).toContainText('第 2 句');
    await context.capture('03-locations');
    await storyEntry(usage).click();
    await expect(usage).toBeHidden();
    await assertStoryChoices(reopened);
    const row = reopened.locator(`#node-${passage.id} #line-${second.id}`);
    const chip = row.locator('[data-action-kind="blueprint"]');
    await expect(row).toHaveClass(/\bselected\b/u);
    await expect(row.locator('.dialogue-input')).toHaveValue(secondText);
    await expect(reopened.locator(`#line-${first.id} [data-action-kind="blueprint"]`)).toHaveCount(0);
    await expect(chip).toHaveCount(1);
    await expect(chip).toContainText('打开页面');
    await expect(chip).toContainText(target.name);
    for (const theme of themes) {
      await context.setTheme(theme);
      await chip.scrollIntoViewIfNeeded();
      await expect(chip).toBeInViewport({ ratio: 0.98 });
      await context.capture(`04-story-${theme}`);
    }
    await chip.click({ modifiers: ['Control'] });
    await expect(reopened.getByLabel('蓝图资源', { exact: true })).toHaveValue(`graph:${call.id}`);
    const card = reopened.locator(`.react-flow__node[data-id="${open.id}"]`);
    await expect(card).toBeVisible();
    const properties = reopened.getByRole('complementary', { name: '蓝图属性', exact: true });
    if (!await properties.isVisible()) await button(reopened, '展开蓝图属性').click();
    await fitBlueprintCanvas(reopened);
    await card.locator('.graph-node-title strong').click();
    await button(properties, '节点参数').click();
    await expect(properties.getByLabel(`${open.name} · 页面`, { exact: true })).toHaveValue(target.id);
    const opening = properties.getByLabel('页面打开预设', { exact: true });
    await expect(opening).toHaveValue('dialog');
    await opening.scrollIntoViewIfNeeded();
    await context.capture('05-entry-graph');
    await button(properties, '编辑界面蓝图').click();
    await expect(reopened.getByLabel('事件图页面', { exact: true })).toHaveValue(target.id);
    await expect(reopened.locator('[data-ui-event-graph-id]')).toHaveAttribute('data-ui-event-graph-id', events.id);
    await fitBlueprintCanvas(reopened);
    await context.capture('06-page-events');
    await expectWorkbenchSaved(reopened);
    assert.deepEqual(await context.read(), saved);
  });
  await context.check('重开工程后用默认 Godot 内嵌试玩本段，关闭普通页面后继续第二句', async () => {
    const current = context.page;
    await openStoryMode(current, 'script');
    await current.locator('#line-' + first.id + ' .dialogue-input').click();
    const game = await observeEmbeddedStory(context.root, path.join(context.output, 'scratch', 'temp'), context.app, current);
    await button(current, '试玩本段').click();
    const session = await game.started();
    const capture = async (name: string) => fs.writeFile(path.join(context.output, name + '.png'), await game.capture(session), { flag: 'wx' });
    const reading = (canAuto: boolean) => expect.poll(() => game.flags(session)).toMatchObject({ canAuto, canSave: true });
    const receipt = saved.variables.find(variable => variable.name === pageName + '关闭文字');
    const expectFare = (fare: number) => expect.poll(() => game.position(session)).toMatchObject({
      lineId: second.id, variables: { [partySize.id]: partySize.initial, [tripFare.id]: fare, ...(receipt && { [receipt.id]: fare === completedFare ? '完成' : '' }) },
    });
    try {
      await reading(true);
      await expect.poll(() => game.position(session)?.lineId).toBe(first.id);
      await capture('07-first-line');
      await expect.poll(async () => {
        if (game.flags(session)?.canAuto && game.position(session)?.lineId === first.id) await game.press(session, 'Enter');
        return game.flags(session)?.canAuto;
      }, { intervals: [400, 500, 900], timeout: 8000 }).toBe(false);
      await reading(false);
      if (hasParameters) await expectFare(tripFare.initial);
      await capture('08-open-page');
      await game.press(session, 'close-page');
      await reading(true);
      await expect.poll(() => game.position(session)?.lineId).toBe(second.id);
      if (hasParameters) await expectFare(completedFare);
      await capture('09-second-line');
      if (hasParameters) {
        await game.reading('回退').click();
        await reading(false);
        await expectFare(tripFare.initial);
        await game.press(session, 'Escape');
        await reading(true);
        await expectFare(tripFare.initial);
        await capture('10-after-cancel');
      }
      assert.deepEqual(game.events.filter(event => event.phase === 'failed' || event.diagnostics?.some(item => item.severity === 'error')), []);
    } finally {
      context.evidence.preview = game.events.map(({ kind, engine, mode, phase, nodeId, lineId, reading, message, variables }) => ({
        kind, engine, mode, phase, nodeId, lineId, reading, message,
        ...(hasParameters && variables && { variables: { [partySize.id]: variables[partySize.id], [tripFare.id]: variables[tripFare.id], ...(receipt && { [receipt.id]: variables[receipt.id] }) } }),
      }));
      await game.button('停止试玩（Shift+F5）').click();
      await game.closed(session);
    }
    await expectWorkbenchSaved(current);
    assert.deepEqual(await context.read(), saved);
  });
}

const blank: DesktopAcceptanceModule = {
  async run(context) {
    const { page } = context;
    await context.check('从项目窗口创建隔离空白项目，在模块编辑中写入两句旁白', async () => {
      const hub = page.getByRole('main', { name: '项目窗口', exact: true });
      await button(hub.getByRole('navigation', { name: '项目操作' }), '新建项目').click();
      const blankProject = hub.getByRole('group', { name: '选择项目模板' }).getByRole('button', { name: /^空白项目/u });
      await blankProject.click();
      await expect(blankProject).toHaveAttribute('aria-pressed', 'true');
      await hub.getByLabel('新项目名称', { exact: true }).fill(context.name);
      await hub.getByLabel('新项目保存位置', { exact: true }).fill(context.fixtureDirectory);
      await button(hub, '创建并打开项目').click();
      await expect(page.locator('.project-title')).toHaveAttribute('title', context.projectFile, { timeout: 45_000 });
      await openStoryMode(page, 'script');
      await assertStoryChoices(page);
      const first = page.getByLabel('第1行对白', { exact: true });
      await first.fill(firstText);
      await first.press('Control+Enter');
      await page.getByLabel('第2行对白', { exact: true }).fill(secondText);
      await first.click();
      assertOrdinaryProject(await context.save());
    });
    const initial = await context.read();
    await context.check('从界面设计新建普通页面，修改名称、页面标题和关闭按钮文字', async () => {
      await context.design();
      const options = await openUiPageOptions(page);
      const create = button(options, '新建自定义页面');
      await assertPopoverItemsReachable(options, [create]);
      await create.click();
      await expect(options).toBeHidden();
      const settings = await openUiPageSettings(page);
      const name = settings.getByLabel('自定义页面名称', { exact: true });
      await name.fill(pageName);
      await name.press('Enter');
      await expect(pagePicker(page).locator('option:checked')).toHaveText(pageName);
      const pageId = await pagePicker(page).inputValue();
      const created = await context.save();
      assertOrdinaryProject(created);
      assert.deepEqual(created.nodes, initial.nodes);
      assert.deepEqual(created.ui.customPages.filter(item => item.id !== pageId), initial.ui.customPages);
      const target = created.ui.customPages.find(item => item.id === pageId);
      assert.ok(target && target.name === pageName);
      const { titleObject, titleText, closeObject, closeText } = defaultPageParts(target);
      const changeText = async (objectId: string, memberId: string, text: string) => {
        await context.selectObject(objectId);
        const card = page.locator(`[data-ui-object-components="${objectId}"] [data-ui-object-component="${memberId}"]`);
        const field = card.getByRole('textbox', { name: '文字', exact: true });
        await field.fill(text);
        await field.press('Tab');
        await expect(page.locator(`.ui-canvas [data-component-id="${memberId}"]`)).toContainText(text);
      };
      await changeText(titleObject.id, titleText.id, '末班船 21:30 · 东码头');
      await changeText(closeObject.id, closeText.id, '收起时刻表');
      const edited = await context.save();
      const parts = defaultPageParts(edited.ui.customPages.find(item => item.id === pageId)!);
      assert.equal(parts.titleText.text, '末班船 21:30 · 东码头');
      assert.equal(parts.closeText.text, '收起时刻表');
      await openUiPageSettings(page);
    });
    const before = await context.read();
    const target = before.ui.customPages.find(item => !initial.ui.customPages.some(previous => previous.id === item.id));
    assert.ok(target);
    await verifyConnection(context, before, target);
  },
};

const text: DesktopAcceptanceModule = {
  fixture({ name }) {
    const project = createAuthoringProject(name);
    const passage = project.nodes.find(node => node.kind === 'passage');
    assert.ok(passage);
    passage.lines[0].text = firstText;
    passage.lines.push({ id: makeId('line'), text: secondText, actions: [{ kind: 'pause', seconds: 0.2 }] });
    const target = createCustomUiPage(project, pageName);
    project.variables.push({ ...tripFare }, { ...partySize });
    (project.ui.pageInterfaces ??= {})[target.id] = {
      version: uiPageInterfaceVersion, inputs: [{ ...passengerInput }], outputs: [{ ...fareOutput }],
    };
    const { close } = pageEvents(project, target);
    close.properties['out_' + fareOutput.id] = completedFare;
    synchronizeBlueprintSignatures(project);
    project.scriptText = currentScriptText('// 保留创作说明\n' + projectToText(project).replace('@等待：0.2', waitDirective));
    return project;
  },
  async run(context) {
    const before = await context.read();
    const target = before.ui.customPages.find(item => item.name === pageName);
    assert.ok(target);
    await context.check('从本机目录选择已有页面，原文本剧本的第二句带有等待演出', async () => {
      assert.deepEqual(before.ui.pageInterfaces?.[target.id]?.inputs, [passengerInput]);
      assert.deepEqual(before.ui.pageInterfaces?.[target.id]?.outputs, [fareOutput]);
      const playback = prepareStoryForPlayback(before);
      assert.deepEqual(playback.issues.filter(issue => issue.severity === 'error'), []);
      const passage = playback.project.nodes.find(node => node.kind === 'passage');
      assert.deepEqual(passage?.lines[1].actions, [{ kind: 'pause', seconds: 0.2 }]);
      await findLocalPage(context, target);
    });
    await verifyConnection(context, before, target);
  },
};

const draft: DesktopAcceptanceModule = {
  async fixture(fixture) {
    const project = await text.fixture!(fixture);
    project.scriptText!.content = project.scriptText!.content.replace(secondText, '这句还在改，暂时不应用。');
    return project;
  },
  async run(context) {
    const before = await context.read();
    const target = before.ui.customPages.find(item => item.name === pageName);
    assert.ok(target);
    await context.check('未同步草稿保护剧情入口，按钮和流程仍可选择，取消不改草稿', async () => {
      const { page } = context;
      await findLocalPage(context, target);
      await openUiPageUsage(page);
      const dialog = usageDialog(page);
      const destination = dialog.getByLabel('何时打开', { exact: true });
      await destination.selectOption('story');
      await expect(dialog.getByRole('alert')).toContainText('尚未同步');
      await expect(button(dialog, '插入页面')).toBeDisabled();
      await expect(dialog.getByLabel('页面接入段落', { exact: true })).toHaveCount(0);
      await context.capture('01-unsynced-text');
      for (const value of ['button', 'beforeTitle', 'beforeNewGame']) {
        await destination.selectOption(value);
        await expect(dialog.getByRole('alert')).toHaveCount(0);
        await expect(button(dialog, value === 'button' ? '绑定按钮' : '加入流程')).toBeEnabled();
      }
      await button(dialog, '取消').click();
      assert.deepEqual(await context.read(), before);
    });
  },
};

const quick: DesktopAcceptanceModule = {
  fixture({ name }) {
    const project = createAuthoringProject(name);
    const passage = project.nodes.find(node => node.kind === 'passage')!;
    passage.lines[0].text = firstText;
    passage.lines.push({ id: makeId('line'), text: firstText, actions: [{ kind: 'pause', seconds: .2 }] });
    project.scriptText = currentScriptText(('// 保留创作说明\n' + projectToText(project).replace('@等待：0.2', waitDirective)).replaceAll('\n', '\r\n'));
    return project;
  },
  async run(context) {
    const { page } = context;
    const initial = await context.read();
    const passage = initial.nodes.find(node => node.kind === 'passage')!;
    const [first, second] = passage.lines;
    const dialog = page.getByRole('dialog', { name: '插入页面', exact: true });
    const firstRow = page.locator('#line-' + first.id);
    const secondRow = page.locator('#line-' + second.id);
    const menu = async () => {
      await firstRow.locator('.dialogue-input').click();
      await secondRow.locator('.dialogue-input').click({ button: 'right' });
      await page.getByRole('menuitem', { name: '在这句前插入页面', exact: true }).click();
      await expect(dialog.locator('.story-page-target')).toContainText('在第 2 句前打开');
    };
    const newName = dialog.getByRole('textbox', { name: '新页面名称' });
    const assertSecond = async (before: Project) => {
      await expect(dialog).toBeHidden();
      await expect(firstRow.locator('[data-action-kind="blueprint"]')).toHaveCount(0);
      await expect(secondRow.locator('[data-action-kind="blueprint"]')).toHaveCount(1);
      const saved = await context.save();
      assertOrdinaryProject(saved);
      const call = saved.blueprints.at(-1)!;
      const command = actionText(saved, { kind: 'blueprint', blueprintId: call.id });
      assert.equal(saved.scriptText!.content, before.scriptText!.content.replace(waitDirective, waitDirective + '\r\n' + command));
      return saved;
    };
    await openStoryMode(page, 'script');
    await context.check('只选台词即可新建页面，取消和撤销都不留下空页面', async () => {
      await context.setTheme('codexDark');
      await secondRow.locator('.dialogue-input').click();
      await button(page, '插入页面').click();
      await expect(dialog.locator('select')).toHaveCount(0);
      await expect(newName).toBeFocused();
      await newName.fill('临时页面');
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expectWorkbenchSaved(page);
      await menu();
      await newName.fill(pageName);
      await context.capture('01-create-page');
      await button(dialog, '新建并插入').click();
      const saved = await assertSecond(initial);
      assert.equal(saved.ui.customPages.length, initial.ui.customPages.length + 1);
      assert.equal(saved.blueprints.length, initial.blueprints.length + 2);
      await button(page, '撤销').click();
      assert.deepEqual(await context.save(), initial);
      await button(page, '重做').click();
      assert.deepEqual(await context.save(), saved);
    });
    await context.check('从剧本选择已有页面，保留台词、注释与原有演出，默认隐藏可选设置', async () => {
      const saved = await context.read();
      const target = saved.ui.customPages.find(item => item.name === pageName)!;
      for (const theme of themes) {
        await context.setTheme(theme);
        await menu();
        const picker = dialog.getByLabel('选择页面', { exact: true });
        await expect(picker).toHaveValue(target.id);
        await expect(picker.locator('option')).toHaveCount(2);
        await expect(dialog.getByRole('combobox')).toHaveCount(1);
        await expect(dialog.locator('.ui-page-opening')).toBeHidden();
        await context.capture('02-quick-' + theme);
        if (theme === 'codexDark') {
          await button(dialog, '取消').click();
          await expectWorkbenchSaved(page);
        } else {
          await button(dialog, '插入').click();
          await expect(dialog).toBeHidden();
          await expect(firstRow.locator('[data-action-kind="blueprint"]')).toHaveCount(0);
          await expect(secondRow.locator('[data-action-kind="blueprint"]')).toHaveCount(2);
          const updated = await context.save();
          assert.deepEqual(updated.ui, saved.ui);
          assert.equal(updated.blueprints.length, saved.blueprints.length + 1);
          assert.ok(updated.scriptText?.content.includes(waitDirective));
          await button(page, '撤销').click();
          assert.deepEqual(await context.save(), saved);
          await context.capture('03-inserted');
        }
      }
    });
  },
};

const routes: DesktopAcceptanceModule = {
  async fixture(fixture) {
    const project = await text.fixture!(fixture);
    const target = project.ui.customPages.find(item => item.name === pageName)!;
    const inputs = project.ui.pageInterfaces![target.id].inputs;
    const input = inputs[0];
    input.required = true;
    delete input.defaultValue;
    inputs.push({ id: 'return_ticket', name: '往返票', direction: 'input', dataType: 'boolean', required: true, defaultValue: false });
    createCustomUiPage(project, '码头告示');
    synchronizeBlueprintSignatures(project);
    return project;
  },
  async run(context) {
    const { page } = context;
    const before = await context.read();
    const target = before.ui.customPages.find(item => item.name === pageName)!;
    const host = before.ui.customPages.find(item => item.name === '码头告示')!;
    const launcher = defaultPageParts(host).closeInput;
    const dialog = usageDialog(page);
    await context.check('必填项直接可见，已有按钮可选择参数并写回，取消接收不会新增变量', async () => {
      await context.design(target.id);
      await openUiPageUsage(page);
      await dialog.getByLabel('何时打开', { exact: true }).selectOption('button');
      await dialog.getByLabel('页面接入按钮', { exact: true }).selectOption(host.id + ':' + launcher.id);
      await expect(dialog.locator('.page-connection-bindings')).toContainText('码头告示');
      await expect(dialog.locator('.page-connection-bindings')).not.toContainText('无主操作');
      await expect(dialog.getByLabel('输入来源 · ' + passengerInput.name, { exact: true })).toBeVisible();
      const optional = dialog.getByLabel('输入来源 · 往返票', { exact: true });
      await expect(optional).toBeHidden();
      await expect(dialog.getByLabel('接收关闭文字', { exact: true })).toBeHidden();
      await button(dialog, '绑定按钮').click();
      await expect(dialog.getByRole('alert')).toContainText('缺少页面输入');
      await context.capture('01-button-required');
      await bindStoryParameters(dialog);
      await expect(optional).toBeVisible();
      await expect(optional).toHaveValue('default');
      await expect(dialog.getByText('默认值为 关', { exact: true })).toBeVisible();
      await dialog.getByLabel('接收关闭文字', { exact: true }).selectOption('');
      await dialog.getByLabel('页面接入按钮方式').selectOption('replace');
      await context.capture('02-button-result');
      await button(dialog, '绑定按钮').click();
      await expect(dialog.getByRole('status')).toContainText('已接入按钮');
      await button(dialog, '完成').click();
      const saved = await context.save();
      assert.deepEqual(saved.variables, before.variables);
      const connected = defaultPageParts(saved.ui.customPages.find(item => item.id === host.id)!).closeInput;
      assert.equal(connected.action, 'blueprint');
      const graph = saved.blueprints.find(item => item.id === connected.blueprintId)!;
      assert.ok(graph.nodes.some(node => node.type === 'getVariable' && node.properties.variableId === partySize.id));
      assert.ok(graph.nodes.some(node => node.type === 'setVariable' && node.properties.variableId === tripFare.id));
    });
    await context.check('已有入口先显示按钮位置，再添加新游戏流程，保存后两处入口均可定位', async () => {
      await openUiPageUsage(page);
      await expect(dialog.getByRole('button', { name: /^按钮 · 码头告示/u })).toBeVisible();
      await button(dialog, '添加入口').click();
      await dialog.getByLabel('何时打开', { exact: true }).selectOption('button');
      await dialog.getByLabel('页面接入按钮', { exact: true }).selectOption(host.id + ':' + launcher.id);
      await expect(dialog.locator('.page-connection-bindings')).toContainText('打开 · ' + pageName);
      await button(dialog, '返回列表').click();
      await expect(dialog.getByRole('button', { name: /^按钮 · 码头告示/u })).toBeVisible();
      await expectWorkbenchSaved(page);
      await button(dialog, '添加入口').click();
      await expect(dialog.getByLabel('页面接入按钮', { exact: true })).toHaveValue('');
      await dialog.getByLabel('何时打开', { exact: true }).selectOption('beforeNewGame');
      await expect(dialog.getByLabel('页面输入 · 提供 往返票', { exact: true })).toBeHidden();
      await dialog.getByLabel('页面输入 · 提供 ' + passengerInput.name, { exact: true }).check();
      await dialog.getByLabel('页面输入 ' + passengerInput.name, { exact: true }).fill('2');
      const completion = dialog.getByLabel('页面接入完成方式', { exact: true });
      await expect(completion).toHaveValue('close');
      await completion.selectOption('auto');
      await dialog.getByLabel('页面接入停留秒数', { exact: true }).fill('1.5');
      await dialog.locator('.page-call-extra > summary').click();
      const preset = dialog.getByLabel('页面接入预设', { exact: true });
      await expect(preset.locator('option[value="hud"], option[value="notice"]')).toHaveCount(0);
      await preset.selectOption('dialog');
      await dialog.locator('.ui-page-opening-details > summary').click();
      await expect(dialog.getByLabel('页面接入继续时机')).toHaveCount(0);
      await dialog.getByLabel('页面接入输入方式', { exact: true }).selectOption('passthrough');
      await completion.selectOption('close');
      await expect(dialog.getByRole('alert')).toContainText('页面不接收输入');
      await expect(button(dialog, '加入流程')).toBeDisabled();
      await completion.selectOption('auto');
      await expect(dialog.getByRole('alert')).toHaveCount(0);
      await dialog.getByLabel('页面接入输入方式', { exact: true }).selectOption('modal');
      await dialog.locator('.ui-page-opening-details > summary').click();
      await dialog.getByLabel('页面接入取消后', { exact: true }).selectOption('title');
      await dialog.getByRole('checkbox', { name: '允许玩家按空格跳过这一页' }).check();
      await dialog.getByLabel('何时打开', { exact: true }).selectOption('button');
      await expect(completion).toHaveCount(0);
      await dialog.getByLabel('何时打开', { exact: true }).selectOption('beforeNewGame');
      await expect(completion).toHaveValue('auto');
      await expect(dialog.getByLabel('页面接入停留秒数', { exact: true })).toHaveValue('1.5');
      await expect(dialog.locator('.page-call-extra > summary')).toContainText('取消回标题 · 允许跳过');
      await context.capture('03-game-flow');
      await button(dialog, '加入流程').click();
      await expect(dialog.getByRole('status')).toContainText('新游戏前流程');
      await button(dialog, '完成').click();
      const saved = await context.save();
      assertOrdinaryProject(saved);
      const step = gameFlowSteps(saved, 'beforeNewGame').find(item => item.kind === 'page' && item.pageId === target.id);
      assert.ok(step?.kind === 'page');
      assert.equal(step.inputs?.[passengerInput.id], 2);
      assert.deepEqual(step.opening, uiPageOpeningPresets.dialog.value);
      assert.equal(step.completion, 'auto');
      assert.equal(step.duration, 1.5);
      assert.equal(step.cancel, 'title');
      assert.equal(step.allowSkip, true);
      assert.equal(step.saveMode, undefined);
      assert.deepEqual(saved.ui.customPages.find(item => item.id === target.id)?.opening, target.opening);
      await context.reopen();
      await context.design(target.id);
      await openUiPageUsage(context.page);
      const usage = usageDialog(context.page);
      await expect(usage.getByRole('button', { name: /^按钮 · 码头告示/u })).toBeVisible();
      await expect(usage.getByRole('button', { name: /流程蓝图 · 新游戏前流程/u })).toBeVisible();
      await context.capture('04-saved-entries');
      await usage.getByRole('button', { name: /流程蓝图 · 新游戏前流程/u }).click();
      const inspector = context.page.getByLabel('流程节点属性', { exact: true });
      await expect(inspector.getByLabel('节点页面', { exact: true })).toHaveValue(target.id);
      const nodeCompletion = inspector.getByLabel('节点完成方式', { exact: true });
      await expect(nodeCompletion).toHaveValue('auto');
      await expect(inspector.getByLabel('节点停留秒数', { exact: true })).toHaveValue('1.5');
      await expect(inspector.getByLabel('节点取消后', { exact: true })).toHaveValue('title');
      await expect(inspector.getByRole('checkbox', { name: '允许玩家按空格跳过这一页' })).toBeChecked();
      await expectWorkbenchSaved(context.page);
      await context.setTheme('codexLight');
      await context.capture('05-flow-node');
      await nodeCompletion.selectOption('confirm');
      const edited = await context.save();
      const updated = gameFlowSteps(edited, 'beforeNewGame').find(item => item.id === step.id);
      assert.ok(updated?.kind === 'page');
      assert.equal(updated.completion, 'confirm');
      assert.deepEqual(updated.inputs, step.inputs);
      assert.deepEqual(updated.opening, step.opening);
      assert.equal(updated.cancel, 'title');
      assert.equal(updated.allowSkip, true);
    });
  },
};

await runDesktopAcceptance({ label: '普通页面接入剧情', artifactFolder: 'story-page', modules: { quick, blank, text, draft, routes } });
