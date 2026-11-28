import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject } from '../src/core/model';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { validateProject } from '../src/core/validate';

test('images can display color or await an asset; nonempty invalid references are diagnosed', () => {
  const project = createProject();
  const owner = insertUiObject(project, 'ui:main');
  const receiver = addUiObjectComponent(project, 'ui:main', owner.id, 'image');
  const messages = () => validateProject(project).map(issue => issue.message);
  assert.ok(!messages().includes('界面图片组件尚未选择素材。'));
  receiver.assetId = 'missing_object_image';
  assert.ok(messages().some(message => message.includes('missing_object_image')));
  delete receiver.assetId;
  project.ui.components.push({ ...receiver, id: 'legacy_image', objectId: undefined });
  assert.equal(messages().filter(message => message === '界面图片组件尚未选择素材。').length, 0);
});
