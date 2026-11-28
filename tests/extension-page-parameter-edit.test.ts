import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject } from '../src/core/model';
import { changeUiPageParameter, createUiPageParameter, recoverUiPageInterface, removeUiPageParameter } from '../src/core/ui-page-interface';
import { adopt, expectCandidate, install, packageSource, pageProject, sayControls, sayPage } from './helpers/extension-packages';

test('采用中的页面参数保护横跨界面方案，不锁住作品自己的参数和显示名称', () => {
  const address = 'ui:say', author = pageProject(sayControls());
  const port = createUiPageParameter(author, address, 'inputs', '名牌', 'string');
  const source = packageSource('sample.edit-ports', '1.0.0', author, [sayPage()]);
  const target = createProject();
  target.ui.instances = [{ id: 'variation', name: '备用', components: [] }];
  target.ui.activeInstanceId = 'variation';
  const local = createUiPageParameter(target, address, 'inputs', '作品文字', 'string');
  const installed = expectCandidate(install(target, source));
  assert.deepEqual(installed.ui.pageInterfaces, target.ui.pageInterfaces);
  const claimed = adopt(installed, source.manifest.id, 'say_page');
  delete claimed.ui.activeInstanceId;
  changeUiPageParameter(claimed, address, 'inputs', { ...port, name: '本作名牌' });
  removeUiPageParameter(claimed, address, 'inputs', local.id);
  const before = structuredClone(claimed);
  for (const edit of [() => removeUiPageParameter(claimed, address, 'inputs', port.id), () => recoverUiPageInterface(claimed, address),
    () => changeUiPageParameter(claimed, address, 'inputs', { ...port, dataType: 'number', defaultValue: 1 }),
    () => changeUiPageParameter(claimed, address, 'inputs', { ...port, defaultValue: '陌生人' })]) {
    assert.throws(edit, /扩展.*恢复原页.*解除关联/);
    assert.deepEqual(claimed, before);
  }
});
