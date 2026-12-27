import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuthoringProject, createProject, type UiComponent } from '../src/core/model';
import { projectContent } from '../src/core/content-browser';
import { uiAuthoringPages, retiredUiPagesInUse, storedUiPagesInUse } from '../src/core/ui-page-authoring-visibility';
import { uiPage } from '../src/core/ui-pages';
import { uiActionGroups } from '../src/core/ui-action-authoring';
import { uiFlowTargets } from '../src/core/ui-page-flow';
import { systemLibraryPrefab, systemPrefabSourceId, systemUiPrefabs } from '../src/core/ui-system-prefabs';

const object = (id: string, page: UiComponent['page'] = 'main'): UiComponent => ({ id, kind: 'panel', objectRoot: true, page, text: '', x: 0, y: 0, width: 1, height: 1 });

test('新空白项目不生成章节选择，但运行时旧地址、剧情目录及流程图保留', () => {
  const project = createAuthoringProject();
  assert.equal(project.ui.pages?.chapterSelect, undefined);
  assert.equal(project.ui.components.some(item => item.page === 'chapterSelect'), false);
  assert.equal(project.ui.prefabs?.some(item => item.id === systemPrefabSourceId('chapterSelect')), false);
  assert.equal(systemUiPrefabs.some(item => item.id === 'chapterSelect'), false);
  assert.ok(uiPage(project, 'ui:chapterSelect'));
  assert.ok(project.chapters.length && project.scenes.length && project.nodes.length);
  assert.ok(projectContent(project).some(item => item.id === 'ui:flowchart'));
  assert.equal(projectContent(project).some(item => item.id === 'ui:chapterSelect'), false);
  assert.equal(uiFlowTargets(project, 'ui:main').some(item => item.kind === 'page' && item.pageId === 'ui:chapterSelect'), false);
});

test('旧页面布局和其他方案的对象仍可维护，不重写旧工程', () => {
  for (const use of ['settings', 'objects', 'scheme'] as const) {
    const project = createProject();
    if (use === 'settings') project.ui.pages = { chapterSelect: { layout: 'native' } };
    if (use === 'objects') project.ui.components.push(object('old_chapters', 'chapterSelect'));
    if (use === 'scheme') project.ui.instances = [{ id: 'legacy', name: '旧方案', components: [object('old_chapters', 'chapterSelect')] }];
    const original = structuredClone(project);
    assert.ok(uiAuthoringPages(project).some(item => item.id === 'ui:chapterSelect'), use);
    assert.deepEqual(project, original);
  }
});

test('已有旧按钮与页面引用保留可选目标；移除最后引用后目录立即收起', () => {
  const project = createProject(), button: UiComponent = { ...object('old_button'), kind: 'button', objectRoot: undefined, action: 'chapterSelect' };
  project.ui.components.push(button);
  assert.ok(storedUiPagesInUse(project, ['chapterSelect']).has('chapterSelect'));
  assert.equal(retiredUiPagesInUse(project).has('chapterSelect'), false);
  assert.ok(uiActionGroups(project, button).flatMap(group => group.actions).includes('chapterSelect'));
  assert.ok(uiFlowTargets(project, 'ui:main').some(item => item.kind === 'page' && item.pageId === 'ui:chapterSelect'));
  delete button.action;
  assert.equal(storedUiPagesInUse(project, ['chapterSelect']).has('chapterSelect'), false);
  assert.equal(uiActionGroups(project, button).flatMap(group => group.actions).includes('chapterSelect'), false);
  project.ui.systemPageNames = { chapterSelect: '旧章节目录' };
  assert.ok(projectContent(project).some(item => item.id === 'ui:chapterSelect' && item.name === '旧章节目录'));
});

test('停用名单本身不恢复按需入口，旧预制体身份仍可识别', () => {
  const project = createProject(); project.ui.disabledPages = ['chapterSelect'];
  assert.equal(uiAuthoringPages(project).some(item => item.id === 'ui:chapterSelect'), false);
  assert.ok(systemLibraryPrefab(systemPrefabSourceId('chapterSelect')));
});
