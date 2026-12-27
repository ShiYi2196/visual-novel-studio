import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { blueprintPin, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { exampleBuilder } from '../src/core/blueprint-examples';
import { boundInputsMessage } from '../src/core/blueprint-input-bindings';
import { createProject, type Project, type StageAction, type StoryLine } from '../src/core/model';
import { addParameter, addStoryParameter, gameParametersId, storyParametersId } from '../src/core/parameter-sets';
import { pageAndBindingFormat } from '../src/core/project-format';
import { addProjectGraphs } from '../src/core/project-resources';
import { validateProject } from '../src/core/validate';
import { parseProject, saveProject } from '../src/desktop/project-store';
import { isolate } from './lib/bundled-components-fixture';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { plainDirectory } from './lib/game-template-files';
import { readSavedProjectSource } from './lib/saved-project-data';
import { openStoryMode } from './lib/story-workspace';
import { expectWorkbenchSaved, workbenchSaveState } from './lib/ui-design-controls';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (installedExecutable) throw new Error('剧情蓝图验收仅支持构建后的开发版副本，请清除 VNS_INSTALLED_EXE。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
assert.equal(path.relative(root, process.cwd()), '', '请从 editor 目录运行。');

const initial = createProject('剧情蓝图接收结果验收');
initial.scenes[0].name = '出发前的集市';
const existingId = addStoryParameter(initial, '持有金币', 'number');
const flagId = addStoryParameter(initial, '已领取旅费', 'boolean');
const settingId = addParameter(initial, gameParametersId, 'number');
const amountId = addStoryParameter(initial, '本次旅费', 'number');
const noteId = addStoryParameter(initial, '旅行笔记', 'string');
const imageId = addParameter(initial, storyParametersId, 'image');
const dialogueId = 'current_dialogue';
initial.variables.push({ id: dialogueId, name: '当前台词', type: 'string', initial: '', persistent: false, source: 'dialogue' });
const reward = createBlueprintGraph('function', '发放旅费');
const amount = blueprintPin('amount', '发放金额', 'input', 'number', 10);
const note = blueprintPin('note', '领取备注', 'input', 'string', '');
const paid = blueprintPin('paid', '已经领取', 'input', 'boolean', false);
const icon = blueprintPin('icon', '钱袋图标', 'input', 'asset');
reward.exposedInputs.push(amount, note, paid, icon);
const coins = blueprintPin('starting_coins', '开局金币', 'output', 'number', 0);
reward.exposedOutputs.push(coins);
const payout = exampleBuilder(reward);
payout.chain(reward.nodes[0], payout.node('setOutput', { outputId: coins.id, value: 100 }));
const other = createBlueprintGraph('function', '整理行装');
const packing = exampleBuilder(other);
packing.chain(other.nodes[0], packing.node('return'));
addProjectGraphs(initial, reward, other);

const passage = initial.nodes.find(node => node.kind === 'passage')!;
passage.name = '领取旅费';
const companion = passage.lines[0];
companion.text = '同伴先领了旅费。';
companion.actions = [{ kind: 'blueprint', blueprintId: reward.id }];
const target: StoryLine = {
  id: 'my_reward', text: '我接过装着金币的钱袋。',
  actions: [{ kind: 'blueprint', blueprintId: reward.id }],
};
passage.lines.push(target);
const standaloneId = 'travel_note';
const ending = initial.nodes.find(node => node.kind === 'end')!;
ending.x = 1060;
initial.nodes.splice(initial.nodes.indexOf(ending), 0, {
  id: standaloneId, name: '整理旅行笔记', kind: 'passage', sceneId: passage.sceneId, x: 680, y: passage.y, next: ending.id,
  lines: [{ id: 'travel_note_line', text: '', silent: true, actions: [{ kind: 'blueprint', blueprintId: reward.id }] }],
});
passage.next = standaloneId;
synchronizeBlueprintSignatures(initial);
initial.schemaVersion = pageAndBindingFormat(initial);

const parent = path.join(root, 'artifacts', 'story-blueprint-outputs');
await fs.mkdir(parent, { recursive: true });
await plainDirectory(parent);
const output = await fs.mkdtemp(path.join(parent, 'run-'));
const scratch = path.join(output, 'scratch');
const editor = path.join(scratch, 'editor');
const projectFile = path.join(scratch, 'project', 'project.vns.json');
const errors: string[] = [];
const snapshots: { phase: string; schemaVersion: number; action: StageAction; variableIds: string[] }[] = [];
let phase = '准备隔离副本';
const passageCard = (page: Page) => page.locator(`.react-flow__node[data-id="${passage.id}"]`);
type InputState = Pick<Extract<StageAction, { kind: 'blueprint' }>, 'inputs' | 'inputBindings'>;
const fixedNote = { [note.id]: '旅途顺利' };
const boundInputs = { inputs: fixedNote, inputBindings: { [amount.id]: amountId, [paid.id]: flagId } };

function expectStandalone(project: Project) {
  const node = project.nodes.find(item => item.id === standaloneId);
  assert.ok(node?.kind === 'passage');
  expect(node.lines[0].actions).toEqual([{ kind: 'blueprint', blueprintId: reward.id, inputBindings: { [note.id]: noteId } }]);
}

async function readProject(variableId: string, blueprintId = reward.id, expected: InputState = {}) {
  const { project } = parseProject((await readSavedProjectSource(projectFile)).value);
  expect(project.id).toBe(initial.id);
  expect(validateProject(project).filter(issue => issue.severity === 'error')).toEqual([]);
  const saved = project.nodes.find(node => node.id === passage.id);
  assert.ok(saved?.kind === 'passage');
  const action = saved.lines.find(line => line.id === target.id)?.actions[0];
  assert.ok(action?.kind === 'blueprint');
  snapshots.push({ phase, schemaVersion: project.schemaVersion, action, variableIds: project.variables.map(variable => variable.id) });
  expect(saved.lines).toEqual([companion, { ...target, actions: [action] }]);
  expect(action.blueprintId).toBe(blueprintId);
  const outputs = 'outputs' in action ? action.outputs : undefined;
  expect(outputs ?? {}).toEqual(variableId ? { [coins.id]: variableId } : {});
  expect(action.inputs ?? {}).toEqual(expected.inputs ?? {});
  expect(action.inputBindings ?? {}).toEqual(expected.inputBindings ?? {});
  if (expected.inputBindings) expect(project.schemaVersion).toBe(56);
  else if (variableId) expect(project.schemaVersion).toBe(55);
  return project;
}

async function save(page: Page, variableId: string, blueprintId = reward.id, expected?: InputState) {
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
  await page.keyboard.press('Control+s');
  await expectWorkbenchSaved(page, 30_000);
  return readProject(variableId, blueprintId, expected);
}

async function capture(page: Page, field: Locator, file: string) {
  await field.scrollIntoViewIfNeeded();
  await expect(field).toBeVisible();
  await expect(field).toBeInViewport({ ratio: 1 });
  await field.hover({ trial: true });
  await page.screenshot({ path: path.join(output, file), animations: 'disabled' });
}

async function openLine(page: Page) {
  await page.locator('.view-tabs').getByRole('button', { name: '剧本', exact: true }).click();
  await page.getByRole('group', { name: '剧本编辑模式' }).getByRole('button', { name: '流程编辑', exact: true }).click();
  const directory = page.getByRole('complementary', { name: '剧情目录', exact: true });
  await directory.getByLabel('搜索剧情目录').fill(target.text);
  await directory.locator('.story-search-result').filter({ hasText: target.text }).click();
  const card = passageCard(page);
  await expect(card).toHaveClass(/selected/);
  const dialogue = card.getByRole('textbox', { name: '段落台词', exact: true });
  await expect(dialogue).toHaveAttribute('data-active-line-id', target.id);
  await dialogue.hover({ trial: true });
  const inspector = page.locator('.story-flow-editor-inspector');
  await expect(inspector.locator('.inspector-section-title').filter({ hasText: '本行演出' })).toBeVisible();
  const graphPicker = inspector.locator('.action-editor select').filter({ has: page.locator(`option[value="${reward.id}"]`) });
  await expect(graphPicker).toHaveValue(reward.id);
  await graphPicker.scrollIntoViewIfNeeded();
  const receiver = inspector.locator('select[aria-label="接收结果 开局金币"]');
  await expect(receiver).toBeVisible();
  await receiver.scrollIntoViewIfNeeded();
  const source = (name: string) => inspector.getByRole('combobox', { name: '输入来源 ' + name, exact: true });
  return { receiver, graphPicker, source, inspector };
}

async function withEditor<Result>(profile: string, check: (page: Page) => Promise<Result>) {
  const app = await launchDesktopFixture({ root: editor, profile, projectFile });
  let page: Page | undefined;
  try {
    page = await app.firstWindow({ timeout: 45_000 });
    page.setDefaultTimeout(15_000);
    page.on('pageerror', error => errors.push(error.message));
    await expect(page.locator('.project-title strong')).toHaveText(initial.name, { timeout: 45_000 });
    assert.equal(path.relative(path.join(editor, 'dist/index.html'), fileURLToPath(page.url())), '');
    await expectWorkbenchSaved(page);
    return await check(page);
  } catch (error) {
    await page?.screenshot({ path: path.join(output, 'failure.png'), timeout: 5_000 }).catch(() => undefined);
    throw error;
  } finally {
    await app.close();
  }
}

async function editOutputs(page: Page) {
  phase = '定位第二句台词并核对可接收参数';
  const { receiver, graphPicker, source, inspector } = await openLine(page);
  const option = (value: string) => receiver.locator(`option[value="${value}"]`);
  await expect(receiver).toHaveValue('');
  await expect(option('')).toContainText('不接收');
  await expect(option('__create__')).toContainText('新建本局参数');
  await expect(option(existingId)).toContainText('持有金币');
  await expect(option(flagId)).toHaveCount(0);
  await expect(option(settingId)).toHaveCount(0);

  phase = '绑定已有数值故事参数';
  await receiver.selectOption({ value: existingId });
  await expect(receiver).toHaveValue(existingId);
  const bound = await save(page, existingId);
  expect(bound.variables).toEqual(initial.variables);
  await capture(page, receiver, 'existing.png');

  phase = '解除接收并保留原参数';
  await receiver.selectOption({ value: '' });
  await expect(receiver).toHaveValue('');
  expect((await save(page, '')).variables).toEqual(bound.variables);
  await capture(page, receiver, 'cleared.png');

  phase = '新建本局参数并接收输出';
  await receiver.selectOption({ value: '__create__' });
  await expect(receiver.locator('option:checked')).toHaveText(coins.name);
  const createdId = await receiver.inputValue();
  const created = await save(page, createdId);
  const matches = created.variables.filter(variable => variable.id === createdId);
  expect(matches).toHaveLength(1);
  expect(matches[0]).toMatchObject({ name: coins.name, type: 'number', initial: 0, persistent: false, parameterSetId: storyParametersId });
  expect(matches[0].source).toBeUndefined();
  expect(created.variables.filter(variable => variable.id !== createdId)).toEqual(bound.variables);
  await capture(page, receiver, 'created.png');

  phase = '一次撤销同时移除新参数和绑定';
  await page.getByRole('button', { name: '撤销流程修改', exact: true }).click();
  await expect(receiver).toHaveValue('');
  await expect(option(createdId)).toHaveCount(0);
  expect((await save(page, '')).variables).toEqual(bound.variables);

  phase = '一次重做恢复原参数标识和绑定';
  await page.getByRole('button', { name: '重做流程修改', exact: true }).click();
  await expect(receiver).toHaveValue(createdId);
  expect((await save(page, createdId)).variables).toEqual(created.variables);

  phase = '核对输入来源只列出同类型可写故事参数';
  const amountSource = source(amount.name);
  const noteSource = source(note.name);
  const flagSource = source(paid.name);
  const offered = (field: Locator) => field.locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value));
  expect(await offered(amountSource)).toEqual(['', '__fixed__', existingId, amountId, createdId]);
  expect(await offered(noteSource)).toEqual(['', '__fixed__', noteId]);
  expect(await offered(flagSource)).toEqual(['', '__fixed__', flagId]);
  await expect(source(icon.name)).toHaveCount(0);
  await expect(inspector.getByLabel('单独设置' + icon.name, { exact: true })).toBeVisible();
  await expect(noteSource.locator(`option[value="${dialogueId}"], option[value="${imageId}"]`)).toHaveCount(0);
  await expect(amountSource.locator(`option[value="${settingId}"]`)).toHaveCount(0);

  phase = '编辑固定值并绑定另一项开关输入';
  const overrideAmount = inspector.getByLabel('单独设置' + amount.name, { exact: true });
  const fixedAmount = inspector.getByLabel(amount.name, { exact: true });
  const fixedText = inspector.getByLabel(note.name, { exact: true });
  await expect(amountSource).toHaveValue('');
  await expect(fixedAmount).toBeDisabled();
  await overrideAmount.check();
  await expect(amountSource).toHaveValue('__fixed__');
  await fixedAmount.fill('37');
  await fixedAmount.press('Tab');
  await noteSource.selectOption('__fixed__');
  await fixedText.fill(fixedNote[note.id]);
  await flagSource.selectOption(flagId);
  const mixed = { inputs: { ...fixedNote, [amount.id]: 37 }, inputBindings: { [paid.id]: flagId } };
  expect((await save(page, createdId, reward.id, mixed)).variables).toEqual(created.variables);

  phase = '同一参数同时传入和接收，单次撤销恢复固定值';
  await amountSource.selectOption(createdId);
  await expect(receiver).toHaveValue(createdId);
  await expect(fixedAmount).toHaveCount(0);
  const shared = { inputs: fixedNote, inputBindings: { [amount.id]: createdId, [paid.id]: flagId } };
  await save(page, createdId, reward.id, shared);
  await page.getByRole('button', { name: '撤销流程修改', exact: true }).click();
  await expect(fixedAmount).toHaveValue('37');
  await expect(flagSource).toHaveValue(flagId);
  await save(page, createdId, reward.id, mixed);
  await page.getByRole('button', { name: '重做流程修改', exact: true }).click();
  await expect(amountSource).toHaveValue(createdId);
  await save(page, createdId, reward.id, shared);

  phase = '参数切回固定值和默认值，只修改当前输入';
  await amountSource.selectOption('__fixed__');
  await expect(fixedAmount).toHaveValue('10');
  await save(page, createdId, reward.id, { ...mixed, inputs: { ...fixedNote, [amount.id]: 10 } });
  await amountSource.selectOption(amountId);
  await amountSource.selectOption('');
  await expect(overrideAmount).not.toBeChecked();
  await expect(fixedAmount).toBeDisabled();
  await save(page, createdId, reward.id, { ...mixed, inputs: fixedNote });
  await page.getByRole('button', { name: '撤销流程修改', exact: true }).click();
  await expect(amountSource).toHaveValue(amountId);
  await expect(fixedText).toHaveValue(fixedNote[note.id]);
  await save(page, createdId, reward.id, boundInputs);
  await capture(page, amountSource, 'story-input-sources.png');

  phase = '切换到无输入输出蓝图并清空固定值、输入绑定和接收关系';
  await graphPicker.selectOption({ value: other.id });
  await expect(graphPicker).toHaveValue(other.id);
  await expect(amountSource).toHaveCount(0);
  await expect(receiver).toHaveCount(0);
  expect((await save(page, '', other.id)).variables).toEqual(created.variables);

  phase = '撤销切图并保存原蓝图、输入和接收关系';
  await page.getByRole('button', { name: '撤销流程修改', exact: true }).click();
  await expect(graphPicker).toHaveValue(reward.id);
  await expect(receiver).toHaveValue(createdId);
  await expect(amountSource).toHaveValue(amountId);
  await expect(flagSource).toHaveValue(flagId);
  expect((await save(page, createdId, reward.id, boundInputs)).variables).toEqual(created.variables);

  phase = '独立演出只绑定文字输入，禁止保存为效果和封装';
  await openStoryMode(page, 'script');
  const standalone = page.locator('#node-' + standaloneId);
  const noteInput = standalone.getByRole('combobox', { name: '输入来源 ' + note.name, exact: true });
  await expect(noteInput).toHaveValue('');
  await noteInput.selectOption(noteId);
  await expect(noteInput).toHaveValue(noteId);
  expectStandalone(await save(page, createdId, reward.id, boundInputs));
  await capture(page, noteInput, 'standalone-input.png');
  await standalone.getByRole('button', { name: '为第1行添加效果', exact: true }).click();
  const menu = standalone.getByRole('menu', { name: '添加本行演出', exact: true });
  for (const name of ['保存本行为效果', '封装本行演出为蓝图']) {
    const item = menu.getByRole('menuitem', { name, exact: true });
    await expect(item).toBeDisabled();
    await expect(item).toHaveAttribute('title', boundInputsMessage);
  }
  return createdId;
}

async function checkReopened(page: Page, createdId: string) {
  const { receiver, source, inspector } = await openLine(page);
  await expect(receiver).toHaveValue(createdId);
  await expect(receiver.locator('option:checked')).toHaveText(coins.name);
  await expect(source(amount.name)).toHaveValue(amountId);
  await expect(source(paid.name)).toHaveValue(flagId);
  await expect(source(note.name)).toHaveValue('__fixed__');
  await expect(inspector.getByLabel(note.name, { exact: true })).toHaveValue(fixedNote[note.id]);
  expectStandalone(await readProject(createdId, reward.id, boundInputs));
  await capture(page, receiver, 'reopened.png');

  phase = '从故事参数使用位置返回剧情段落';
  await page.locator('[data-workspace-tab="variables"]').click();
  const storySet = page.locator(`[data-parameter-set-id="${storyParametersId}"]`);
  const parameter = page.locator(`[data-parameter-id="${createdId}"]`);
  await expect(storySet.or(parameter)).toBeVisible();
  if (await storySet.isVisible()) await storySet.click();
  await parameter.click();
  const detail = page.getByRole('complementary', { name: '参数设置', exact: true });
  await expect(detail.getByLabel('参数名称', { exact: true })).toHaveValue(coins.name);
  await detail.locator('summary').filter({ hasText: '使用位置' }).click();
  const usage = detail.locator('.parameter-references button');
  await expect(usage).toHaveCount(1);
  await capture(page, usage, 'usage.png');
  await usage.click();
  const selectedCard = passageCard(page).and(page.locator('.selected'));
  const selectedLine = page.locator(`#line-${target.id}.selected`);
  await expect(selectedCard.or(selectedLine)).toBeVisible();
  await expectWorkbenchSaved(page);

  phase = '重开后独立演出仍读取文字参数';
  await openStoryMode(page, 'script');
  await expect(page.locator('#node-' + standaloneId).getByRole('combobox', { name: '输入来源 ' + note.name, exact: true })).toHaveValue(noteId);
}

async function run(profile: string) {
  await fs.mkdir(editor);
  for (const entry of ['package.json', 'dist', 'dist-desktop']) {
    await fs.cp(path.join(root, entry), path.join(editor, entry), { recursive: true, force: false, errorOnExist: true });
  }
  await fs.mkdir(path.dirname(projectFile));
  await saveProject(projectFile, initial);
  expect((await readProject('')).schemaVersion).toBeLessThan(55);
  phase = '启动构建后的编辑器副本';
  const createdId = await withEditor(profile, editOutputs);
  phase = '用全新配置重开已保存工程';
  await withEditor(path.join(scratch, 'reopened-profile'), page => checkReopened(page, createdId));
  expect(errors).toEqual([]);
  return createdId;
}

async function verify() {
  let isolation: Awaited<ReturnType<typeof isolate>> | undefined;
  try {
    isolation = await isolate(scratch);
    return await run(isolation.env.VNS_USER_DATA);
  } finally {
    isolation?.restore();
    const cleanup = await cleanVerificationDirectories(output, ['scratch']);
    expect(cleanup.errors).toEqual([]);
  }
}

const report = path.join(output, 'report.json');
try {
  const createdId = await verify();
  await fs.writeFile(report, JSON.stringify({ status: 'passed', createdId, snapshots, errors }, null, 2));
} catch (error) {
  await fs.writeFile(report, JSON.stringify({ status: 'failed', phase, snapshots, errors, error: String(error) }, null, 2));
  console.error(phase, report);
  throw error;
}
console.log('PASS', report);
