import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { parseAiResponse } from '../src/core/ai';
import type { AiEditorCommand } from '../src/core/ai-editor-commands';
import { createProject } from '../src/core/model';
import { saveProject } from '../src/desktop/project-store';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { createUiDesignObject } from './lib/ui-design-controls';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (installedExecutable) throw new Error('旧命令拒绝验收只使用统一构建后的隔离源码开发版。');
const obsolete = 'discardUiDraft';
assert.throws(() => parseAiResponse(JSON.stringify({ message: '', operations: [], editorCommands: [obsolete] })), /编辑格式无效/);

const root = path.resolve('.'), parent = path.join(root, 'artifacts/ux26-ai-command-2026-11-30');
await fs.mkdir(parent, { recursive: true });
const output = await fs.mkdtemp(path.join(parent, 'run-'));
assert.equal(path.relative(output, await fs.realpath(output)), '');
const profile = path.join(output, 'profile'), projectFile = path.join(output, 'project/project.vns.json');
const project = createProject('旧界面命令拒绝验收');
let app: ElectronApplication | undefined, page: Page | undefined, failure: unknown;
let rejection = '', objectId = '';
try {
  await saveProject(projectFile, project);
  const before = await fs.readFile(projectFile, 'utf8');
  app = await launchDesktopFixture({ root, profile, projectFile });
  page = await app.firstWindow();
  await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 45_000 });
  await page.locator('[data-workspace-tab="ui"]').click();
  objectId = await createUiDesignObject(page, 'text');
  const dirty = page.locator('.project-title .dirty-dot');
  await expect(dirty).toBeVisible();
  const opened = app.waitForEvent('window');
  await page.getByRole('button', { name: 'AI 助手', exact: true }).click();
  const assistant = await opened;
  await expect(assistant.locator('.ai-assistant-window')).toBeVisible();
  const snapshot = () => assistant.evaluate(() => window.studio!.getAiContext!());
  await expect.poll(async () => (await snapshot())?.canUndo).toBe(true);
  const edited = await snapshot();
  assert.ok(edited);
  assert.equal(edited.project.id, project.id);
  assert.ok(edited.project.ui.components.some(component => component.id === objectId && component.objectRoot));

  rejection = await assistant.evaluate(async ({ projectId, command }) => {
    const result = await Promise.race([
      window.studio!.runAiEditorAction!({ projectId, kind: 'command', command: command as AiEditorCommand })
        .then(() => '旧命令意外通过', error => String(error)),
      new Promise<string>(resolve => setTimeout(() => resolve('主进程未及时拒绝旧命令'), 5_000)),
    ]);
    return result;
  }, { projectId: project.id, command: obsolete });
  assert.match(rejection, /invalid_value|Invalid option/);
  const after = await snapshot();
  assert.deepEqual(after?.project, edited.project);
  assert.equal(after?.canUndo, true);
  await expect(page.locator(`[data-hierarchy-id="${objectId}"]`)).toBeVisible();
  await expect(page.getByRole('dialog', { name: '保存界面修改', exact: true })).toHaveCount(0);
  await expect(dirty).toBeVisible();
  assert.equal(await fs.readFile(projectFile, 'utf8'), before);
} catch (error) {
  failure = error;
  await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined);
} finally {
  let cleanup: Awaited<ReturnType<typeof cleanVerificationDirectories>> | undefined;
  try {
    await app?.close();
    cleanup = await cleanVerificationDirectories(output, ['profile', 'project']);
    assert.deepEqual(cleanup.errors, []);
  } catch (error) { failure ??= error; }
  const report = { status: failure ? 'failed' : 'passed', externalApiCalled: false, command: obsolete, rejection, objectId, cleanup, error: failure ? String(failure) : undefined };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(output);
}
if (failure) throw failure;
