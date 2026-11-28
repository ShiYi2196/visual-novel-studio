import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema } from '../src/core/model';
import { systemConfirmationProblems } from '../src/core/ui-confirmation-validation';
import { defaultConfirmationPageId, systemUsesConfirmationPage, updateSystemConfirmationRoute } from '../src/core/ui-confirmation';

test('explicitly reenabling load confirmation survives persistence and clearing presentation overrides', () => {
  const project = createProject(); project.schemaVersion = 22;
  const initial = { cancelOnBackdrop: true, routes: { quit: { enabled: false } } };
  project.ui.confirmation = updateSystemConfirmationRoute(initial, 'loadSave', { enabled: false });
  project.ui.confirmation = updateSystemConfirmationRoute(project.ui.confirmation, 'loadSave', { enabled: true, message: '读档？', pageId: defaultConfirmationPageId });
  project.ui.confirmation = updateSystemConfirmationRoute(project.ui.confirmation, 'loadSave', { message: '' });
  const restored = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.deepEqual(restored.ui.confirmation?.routes?.loadSave, { enabled: true });
  assert.deepEqual(initial, { cancelOnBackdrop: true, routes: { quit: { enabled: false } } });
  assert.deepEqual(updateSystemConfirmationRoute(restored.ui.confirmation, 'loadSave'), initial);
  assert.deepEqual(updateSystemConfirmationRoute({ routes: { loadSave: { enabled: true } } }, 'loadSave'), {});
});

test('a configured load route requires safe system defaults even without an explicit enabled flag', () => {
  const project = createProject(), pageId = 'danger';
  project.ui.customPages.push({ id: pageId, name: '危险操作', modal: true, background: '#111111', components: [], opening: { presentation: 'overlay', wait: true, input: 'block', closeOnEscape: true } });
  project.ui.pageInterfaces = { [pageId]: { version: 1, inputs: [{ id: 'cost', name: '费用', dataType: 'number', direction: 'input', required: true }], outputs: [] } };
  assert.equal(systemUsesConfirmationPage(project, pageId), false);
  project.ui.confirmation = updateSystemConfirmationRoute(undefined, 'loadSave', { pageId });
  assert.equal(systemUsesConfirmationPage(project, pageId), true);
  assert.equal(systemConfirmationProblems(project).find(issue => issue.message.includes('读取存档'))?.severity, 'error');
  project.ui.confirmation = updateSystemConfirmationRoute(project.ui.confirmation, 'loadSave', { enabled: false });
  assert.equal(systemUsesConfirmationPage(project, pageId), false);
  assert.equal(systemConfirmationProblems(project).find(issue => issue.message.includes('读取存档'))?.severity, 'warning');
});
