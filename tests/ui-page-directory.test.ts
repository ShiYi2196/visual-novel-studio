import assert from 'node:assert/strict';
import test from 'node:test';
import { searchUiPageDirectory, uiPageDirectory, uiPickerDirectory } from '../src/core/ui-page-directory';
import { uiPages } from '../src/core/ui-pages';
import { directoryEmptyPageId, directoryPackageId, pageDirectoryFixture } from './helpers/ui-page-directory';

test('页面目录随采用方案和真实继承变化，同名本机页保持独立', () => {
  const project = pageDirectoryFixture('方案与来源');
  const groupOf = (id: string) => uiPageDirectory(project, uiPages(project)).find(group => group.pages.some(page => page.id === id));
  project.ui.systemPageNames = { say: '已经改名的对话页' };
  assert.equal(groupOf('ui:say')?.id, directoryPackageId);
  assert.equal(groupOf(directoryEmptyPageId)?.name, '本机');
  project.ui.activeInstanceId = 'derived_tide';
  assert.equal(groupOf('ui:say')?.id, directoryPackageId);
  delete project.ui.activeInstanceId;
  assert.equal(groupOf('ui:say')?.name, '本机');
});

test('保留来源的可编辑副本和托管自定义页面按稳定标识归类，搜索支持多个词', () => {
  const project = pageDirectoryFixture('来源记录');
  const record = project.extensions!.installed[0];
  const copy = { id: 'retained_page', name: '个人改名', modal: true, components: [] };
  const managed = { ...copy, id: 'managed_page' };
  project.ui.customPages.push(copy, managed);
  const origin = { id: 'example.archived', name: '归档', version: '1.0.0', author: '作者', license: '授权' };
  project.extensions!.credits = [{ ...origin, resourceIds: [copy.id, managed.id] }];
  record.resources.push({ kind: 'gamePage', id: 'game_page', projectId: managed.id, name: '页面', baselineVersion: record.version, baseline: { page: managed } });
  const groups = uiPageDirectory(project, uiPages(project));
  assert.deepEqual(groups.find(group => group.id === origin.id)?.pages.map(page => page.id), [copy.id]);
  assert.deepEqual(searchUiPageDirectory(groups, '潮声 MANAGED').flatMap(group => group.pages.map(page => page.id)), [managed.id]);
  assert.deepEqual(searchUiPageDirectory(groups, '本机 手记').flatMap(group => group.pages.map(page => page.id)), [directoryEmptyPageId]);
  assert.deepEqual(searchUiPageDirectory(groups, '不存在的页面'), []);
  assert.equal(groups[0].name, '本机');
});

test('空停用槽位从目录移除，扩展真实内容按原来源保留', () => {
  const project = pageDirectoryFixture('备用菜单');
  project.extensions!.credits = [{ id: 'example.menu', name: '菜单', version: '1.0.0', author: '甲', license: '授权', resourceIds: [], pages: [{ schemeId: 'tide_scheme', slot: 'pause' }] }];
  const listed = (selected?: string) => uiPickerDirectory(project, uiPages(project), selected, new Map()).flatMap(group => group.pages.map(page => page.id));
  assert.ok(listed().includes('ui:pause')); assert.ok(!listed().includes('ui:keyboard'));
  project.ui.disabledPages = ['pause', 'staff'];
  const before = structuredClone(project);
  const groups = uiPickerDirectory(project, uiPages(project), undefined, new Map());
  assert.ok(groups.find(group => group.id === 'example.menu')?.pages.some(page => page.id === 'ui:pause' && page.disabled));
  assert.ok(!groups.some(group => group.pages.some(page => page.id === 'ui:staff')));
  assert.ok(listed().includes('ui:pause')); assert.ok(listed('ui:pause').includes('ui:pause'));
  assert.deepEqual(searchUiPageDirectory(groups, '已停用 菜单').flatMap(group => group.pages.map(page => page.id)), ['ui:pause']);
  assert.deepEqual(project, before);
});

test('不使用的旧章节布局不再进入目录，明确定位或有效旧调用仍可编辑', () => {
  const project = pageDirectoryFixture('旧章节入口');
  project.ui.pages = { chapterTitle: { layout: 'native' } };
  const available = uiPages(project), before = structuredClone(project);
  assert.ok(!uiPickerDirectory(project, available, undefined, new Map()).some(group => group.pages.some(page => page.id === 'ui:chapterTitle')));
  assert.ok(uiPickerDirectory(project, available, 'ui:chapterTitle', new Map()).some(group => group.pages.some(page => page.id === 'ui:chapterTitle')));
  const reference = { key: 'old-page', label: '旧页面引用', reference: true };
  assert.ok(!uiPickerDirectory(project, available, undefined, new Map([['ui:chapterTitle', [reference]]])).some(group => group.pages.some(page => page.id === 'ui:chapterTitle')));
  assert.ok(uiPickerDirectory(project, available, undefined, new Map([['ui:chapterTitle', [{ ...reference, reference: false }]]])).some(group => group.pages.some(page => page.id === 'ui:chapterTitle')));
  assert.deepEqual(project, before);
});
