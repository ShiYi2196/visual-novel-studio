import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { blueprintInputValue, blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { latestProjectFormat } from '../src/core/project-format';
import { validateProject } from '../src/core/validate';
import { loadProject } from '../src/desktop/project-store';
import { captureAuthorUiPage, closeAuthorUiElectron, createAuthorUiRun, launchAuthorUiElectron, readyAuthorUiWindow, saveAuthorUiFixture,
  type AuthorUiFixture, type AuthorUiProcess, type AuthorUiShot, type AuthorUiTheme } from './lib/author-ui-desktop-fixture';
import { fitBlueprintCanvas } from './lib/blueprint-canvas';
import { expectWorkbenchSaved, workbenchSaveState } from './lib/ui-design-controls';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const graphId = 'hide_others_graph', nodeId = 'hide_others_actor';
const label = '隐藏其他角色', hint = '持续显示的角色会保留。';

function prepare({ project }: AuthorUiFixture) {
  project.schemaVersion = latestProjectFormat;
  const graph = createBlueprintGraph('function', '角色出场');
  graph.id = graphId;
  const actor = blueprintNodeDefaults('showCharacter', 1);
  actor.id = nodeId;
  graph.nodes.push(actor);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', nodeId, 'exec_in'), undefined);
  project.blueprints.push(graph);
  synchronizeBlueprintSignatures(project);
}

async function checkDisk(fixture: AuthorUiFixture, enabled: boolean) {
  const session = await loadProject(fixture.projectFile, fixture.project.id, null);
  assert.equal(session.recovered, false, '必须读到隔离工程的正式保存版本。');
  assert.deepEqual(validateProject(session.project).filter(issue => issue.severity === 'error'), []);
  const graph = session.project.blueprints.find(item => item.id === graphId);
  const actor = graph?.nodes.find(item => item.id === nodeId);
  assert.ok(actor?.type === 'showCharacter');
  expect(actor.pins.find(pin => pin.id === 'hideOthers')).toMatchObject({ name: label, direction: 'input', dataType: 'boolean', defaultValue: false });
  assert.equal(blueprintInputValue(actor, 'hideOthers'), enabled);
  assert.equal(blueprintInputValue(actor, 'lifetime'), 'line');
}

async function expectReadable(text: Locator) {
  await expect(text).toBeVisible();
  await expect(text).toBeInViewport({ ratio: 0.99 });
  assert.ok(await text.evaluate(element => element.scrollWidth <= element.clientWidth + 1 && element.scrollHeight <= element.clientHeight + 1),
    '属性栏文字被裁切：' + await text.innerText());
}

async function exercise(page: Page, shot: AuthorUiShot, reopened: boolean) {
  await page.locator('[data-workspace-tab="blueprint"]').click();
  await page.getByLabel('蓝图资源', { exact: true }).selectOption('graph:' + graphId);
  const canvas = page.locator('[aria-label="蓝图节点画布"]:visible');
  await expect(canvas).toHaveAttribute('data-graph-id', graphId);
  await fitBlueprintCanvas(page);
  const actor = canvas.locator(`.react-flow__node[data-id="${nodeId}"]`);
  await actor.locator('.graph-node-title').getByText('显示角色', { exact: true }).click();
  await expect(actor).toHaveClass(/selected/);
  const panel = page.locator('aside[aria-label="蓝图属性"]:visible');
  const field = panel.locator('.field:has(select[aria-label="显示范围"]) + .field');
  const control = field.getByRole('combobox', { name: label, exact: true });
  const help = field.locator('.field-help summary');
  const expectValue = async (enabled: boolean) => {
    await expect(control).toHaveValue(String(enabled));
    await expect(control.locator('option:checked')).toHaveText(enabled ? '是' : '否');
    if (enabled) await expect(actor.locator('[data-pin-id="hideOthers"] select')).toHaveValue('true');
  };
  await expectReadable(panel.getByText('显示范围', { exact: true }));
  await expectReadable(field.getByText(label, { exact: true }));
  await expect(control).toBeEnabled();
  await expect(control).toBeInViewport({ ratio: 0.99 });
  await expect(help).toHaveAttribute('title', hint);
  await expect(help).toBeInViewport({ ratio: 0.99 });
  await expectValue(reopened);
  await expectWorkbenchSaved(page);
  await shot(reopened ? '03-重开已开启' : '01-默认关闭');

  await control.hover();
  await control.selectOption({ label: reopened ? '否' : '是' });
  await expectValue(!reopened);
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
  if (!reopened) {
    await canvas.press('Control+z');
    await expectValue(false);
    await expectWorkbenchSaved(page);
    await canvas.press('Control+y');
    await expectValue(true);
    await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
    await help.click();
    const explanation = field.getByText(hint, { exact: true });
    await explanation.scrollIntoViewIfNeeded();
    await expectReadable(explanation);
    await expect(field).toBeInViewport({ ratio: 0.99 });
    await shot('02-开启与说明');
  }
  await canvas.press('Control+s');
  await expectWorkbenchSaved(page, 30_000);
}

assert.deepEqual(process.argv.slice(2), []);
assert.ok(!process.env.VNS_INSTALLED_EXE && !process.env.VNS_DEV_URL, '只验收本仓库的开发构建。');
const output = await createAuthorUiRun(root), scratch = path.join(output, 'scratch');
const environment = new Map<string, string | undefined>();
const records: AuthorUiProcess[] = [];

async function run(theme: AuthorUiTheme) {
  const name = theme === 'codexDark' ? '深色' : '浅色';
  const fixture = await saveAuthorUiFixture(path.join(scratch, theme), name + '显示角色', prepare);
  const display = { width: 1440, height: 900, scale: 1, theme };
  await checkDisk(fixture, false);
  for (const reopened of [false, true]) {
    const record: AuthorUiProcess = { normalCloseRequested: false, closeObserved: false, fallback: false };
    records.push(record);
    const errors: string[] = [];
    const app = await launchAuthorUiElectron(root, fixture, display, record);
    try {
      app.context().on('weberror', event => errors.push(event.error().message));
      const page = await app.firstWindow({ timeout: 30_000 });
      await readyAuthorUiWindow(app, page, root, fixture, display, record);
      assert.equal(await page.evaluate(async () => (await window.studio!.getInitial()).recovered), false);
      await exercise(page, async title => {
        const { png } = await captureAuthorUiPage(app, page, page, root, fixture);
        await fs.writeFile(path.join(output, `${name}-${title}.png`), png, { flag: 'wx' });
      }, reopened);
      await checkDisk(fixture, !reopened);
    } finally {
      await closeAuthorUiElectron(app, record);
    }
    assert.deepEqual(errors, []);
  }
  console.log(name + '主题已核对默认值、说明、撤销重做、保存重开和关闭后读盘。');
}

try {
  for (const key of ['APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'TEMP', 'TMP', 'TMPDIR']) {
    environment.set(key, process.env[key]);
    const directory = path.join(scratch, key);
    await fs.mkdir(directory, { recursive: true });
    process.env[key] = directory;
  }
  await run('codexDark');
  await run('codexLight');
} finally {
  for (const [key, value] of environment) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  assert.ok(records.every(record => record.pid === undefined || record.closeObserved), '隔离进程尚未退出，保留 ' + scratch);
  assert.equal(path.relative(output, await fs.realpath(output)), '');
  const cleanup = await cleanVerificationDirectories(output, ['scratch']);
  assert.deepEqual(cleanup.errors, []);
  console.log('请逐张目检深浅主题截图，核对标签、选项和说明的可读性 ' + output);
}
