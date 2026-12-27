import { validateProject } from '../src/core/validate';
import assert from 'node:assert/strict';
import test from 'node:test';
import { uiBehaviorDefinitionSchema, uiScriptBehaviorSchema } from '../src/core/behavior-script-schema';
import { createProject } from '../src/core/model';
import { desktopInvokeRoles } from '../src/desktop/desktop-ipc-policy';

test('current component mounts require an explicit definition and transaction version', () => {
  const mount = { id: 'mount', graphId: 'definition', event: 'show', inputs: {} };
  for (const fields of [{}, { definition: true }, { definition: true, version: 1 }]) {
    assert.equal(uiScriptBehaviorSchema.safeParse({ ...mount, ...fields }).success, false);
  }
  assert.equal(uiScriptBehaviorSchema.safeParse({ ...mount, definition: true, version: 2 }).success, true);
  assert.equal(uiBehaviorDefinitionSchema.safeParse({ version: 1 }).success, false);
  assert.equal(uiBehaviorDefinitionSchema.safeParse({ version: 2 }).success, true);
});

test('current compiler emits one interface lifecycle without obsolete save repair', () => {
  const project = createProject('当前运行时');
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
});

test('retired template-upgrade IPC is not reachable through the desktop allowlist', () => {
  assert.equal('studio:template-upgrade' in desktopInvokeRoles, false);
  assert.equal('studio:template-upgrade-plan' in desktopInvokeRoles, false);
  assert.ok('studio:autosave' in desktopInvokeRoles);
  assert.ok('studio:save' in desktopInvokeRoles);
});
