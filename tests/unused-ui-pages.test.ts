import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuthoringProject, createProject, projectSchema, type UiComponent } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { builtinUiPageRemovalProblem, builtinUiPagesRemovalProblems, removeBuiltinUiPage, removeBuiltinUiPages, unusedBuiltinUiPages } from '../src/core/ui-page-removal';
import { uiAuthoringPages } from '../src/core/ui-page-authoring-visibility';
import { joinUiPageDocuments, splitUiPageDocuments } from '../src/core/ui-page-asset-document';
import { systemUiPrefabSource, buildSystemUiPrefab, systemUiPrefabs } from '../src/core/ui-system-prefabs';
import { createScreens } from '../src/runtime/screens';
import { uiMenuShortcut } from '../src/core/ui-availability';
import { editorPageDirectory } from '../src/core/editor-page-directory';
import { createBlueprintGraph, blueprintNodeDefaults } from '../src/core/blueprint';
import { pageAndBindingFormat } from '../src/core/project-format';
import { pageDirectoryFixture } from './helpers/ui-page-directory';
import { addGameRuntimeBuiltin, addGameRuntimeObject } from '../src/core/game-runtime';

const root = (id: string, page: UiComponent['page']): UiComponent => ({ id, page, kind: 'panel', objectRoot: true, text: '', x: 0, y: 0, width: 1, height: 1 });

test('新空白作品移除暂停与旧章节布局、预制体和空文件，菜单仍打开存读档', () => {
  const project = createAuthoringProject(), split = splitUiPageDocuments(project, true);
  for (const page of ['pause', 'chapterSelect', 'chapterTitle', 'voiceSettings', 'staff', 'keyboard'] as const) {
    assert.equal(project.ui.pages?.[page], undefined);
    assert.ok(!project.ui.components.some(component => component.page === page));
    assert.ok(!systemUiPrefabs.some(prefab => prefab.id === page));
    assert.ok(!uiAuthoringPages(project).some(item => item.id === 'ui:' + page));
    assert.ok(!split.pages.some(item => item.pageId === 'ui:' + page));
  }
  assert.deepEqual(joinUiPageDocuments(split), project);
  assert.equal(uiMenuShortcut(project.ui), 'save');
  assert.doesNotMatch(createScreens(project), /^screen pause_menu\(/m);
  assert.doesNotMatch(createScreens(project), /^screen (voice_settings|staff_roll)\(/m);
  assert.match(createScreens(project), /^screen input\(prompt\):/m);
  assert.ok(project.gameRuntime?.objects.some(object => object.components.some(component => component.builtin?.type === 'audioSettings')));
  assert.ok(!project.ui.components.some(component => component.action === 'voiceSettings'));
});

test('四页整体删除按最终保留图检查内部引用，原子提交且保留常驻声音与参数', () => {
  const project = createAuthoringProject();
  project.characters.push({ id: 'qa_voice_actor', name: '阿岚', color: '#FFFFFF', expressions: [] });
  const voice = addGameRuntimeObject(project, '角色声音');
  addGameRuntimeBuiltin(project, voice.id, 'characterVolumeList').builtin!.entries!.push({ id: 'qa_voice_row', characterId: 'qa_voice_actor', binding: { source: 'constant', value: .42 } });
  for (const page of ['pause', 'voiceSettings', 'staff', 'keyboard'] as const) {
    project.ui.components.push(root('old_' + page, page));
    project.ui.pages![page] = { layout: 'custom' };
  }
  project.ui.components.push({ ...root('pause_voice', 'pause'), objectRoot: undefined, kind: 'button', action: 'voiceSettings' });
  project.ui.menuShortcutPage = 'pause';
  project.ui.disabledPages = project.ui.disabledPages?.filter(page => page !== 'pause');
  const original = structuredClone(project), ids = unusedBuiltinUiPages(project).map(page => page.id);
  assert.equal(ids.length, 4);
  assert.ok(builtinUiPageRemovalProblem(project, 'ui:voiceSettings'));
  assert.deepEqual(builtinUiPagesRemovalProblems(project, ids), []);
  const next = mutateProject(project, draft => removeBuiltinUiPages(draft, ids));
  assert.deepEqual(project, original);
  assert.deepEqual(unusedBuiltinUiPages(next), []);
  assert.deepEqual(next.variables, original.variables); assert.deepEqual(next.gameRuntime, original.gameRuntime);
  assert.equal(next.ui.menuShortcutPage, 'save');
  assert.deepEqual(joinUiPageDocuments(splitUiPageDocuments(next, true)), next);
  projectSchema.parse(next);
});

test('批量清理遇到外部引用或锁定不删除任何一页，读取旧工程也不自动清理', () => {
  for (const blocked of ['reference', 'locked'] as const) {
    const project = createProject();
    project.ui.disabledPages = ['voiceSettings', 'staff', 'keyboard'];
    project.ui.components = [root('pause_old', 'pause'), root('staff_old', 'staff')];
    if (blocked === 'reference') project.ui.components.push({ ...root('credit_button', 'main'), objectRoot: undefined, kind: 'button', action: 'staff' });
    else project.ui.components[1].editor = { locked: true };
    const before = structuredClone(project), ids = unusedBuiltinUiPages(project).map(page => page.id);
    assert.equal(ids.length, 2);
    assert.ok(builtinUiPagesRemovalProblems(project, ids).length);
    assert.throws(() => removeBuiltinUiPages(project, ids));
    assert.deepEqual(project, before);
  }
});

test('普通input引脚和同名文字不恢复虚拟键盘，明确页面引用仍可定位', () => {
  const project = createAuthoringProject();
  project.ui.components.find(component => component.kind === 'text')!.text = 'ui:keyboard';
  project.variables.push({ id: 'unrelated_caption', name: 'keyboard', type: 'string', initial: 'input', persistent: false });
  assert.ok(!uiAuthoringPages(project).some(page => page.id === 'ui:keyboard'));
  const graph = createBlueprintGraph('function', '保留输入页引用'), node = blueprintNodeDefaults('showUiPage');
  node.properties.pageId = 'ui:keyboard'; graph.nodes.push(node); project.blueprints.push(graph);
  assert.ok(uiAuthoringPages(project).some(page => page.id === 'ui:keyboard'));
});

test('空停用页不再生成目录和磁盘正文；真正的旧内容跨方案保留且无读时修改', () => {
  const project = createProject(); project.ui.disabledPages = ['staff', 'keyboard', 'gameOver'];
  project.ui.instances = [{ id: 'alternate', name: '作者方案', components: [root('authored_staff', 'staff')] }];
  const original = structuredClone(project), split = splitUiPageDocuments(project, true);
  assert.ok(uiAuthoringPages(project).some(page => page.id === 'ui:staff'));
  assert.ok(!uiAuthoringPages(project).some(page => page.id === 'ui:keyboard'));
  assert.ok(!split.pages.some(page => page.pageId === 'ui:keyboard'));
  assert.ok(split.pages.some(page => page.pageId === 'ui:staff'));
  assert.deepEqual(joinUiPageDocuments(split), original); assert.deepEqual(project, original);
  const broken = structuredClone(split); broken.pages = broken.pages.filter(page => page.pageId !== 'ui:staff');
  assert.throws(() => joinUiPageDocuments(broken), /页面文档集合与索引/);
  const missingIndex = structuredClone(split); delete missingIndex.order.omittedBuiltins;
  assert.throws(() => joinUiPageDocuments(missingIndex), /缺页/);
  const duplicatedIndex = structuredClone(split); duplicatedIndex.order.omittedBuiltins!.push(duplicatedIndex.order.omittedBuiltins![0]);
  assert.throws(() => joinUiPageDocuments(duplicatedIndex), /缺页/);
});

test('真正删除暂停的全方案对象、私有页面数据和官方来源，一步撤销可恢复原内容', () => {
  const project = createProject(); let serial = 0;
  project.ui.components = buildSystemUiPrefab(project, 'pause', 'ui:pause', () => 'pause_part_' + ++serial);
  project.ui.pages = { pause: { layout: 'custom' } };
  project.ui.prefabs = [systemUiPrefabSource(project, 'pause', 'ui:pause')];
  project.ui.instances = [{ id: 'alternate', name: '另一方案', components: [root('other_pause', 'pause')], pages: { pause: { background: '#112233' } } }];
  project.ui.pageVariables = { 'ui:pause': [{ id: 'visits', name: '次数', type: 'number', initial: 0 }] };
  project.ui.menuShortcutPage = 'pause';
  const original = structuredClone(project);
  assert.equal(builtinUiPageRemovalProblem(project, 'ui:pause'), undefined);
  const next = mutateProject(project, draft => removeBuiltinUiPage(draft, 'ui:pause'));
  assert.deepEqual(project, original);
  assert.equal(next.ui.components.length, 0); assert.equal(next.ui.instances![0].components.length, 0);
  assert.equal(next.ui.prefabs!.length, 0); assert.equal(next.ui.pageVariables!['ui:pause'], undefined);
  assert.equal(next.ui.menuShortcutPage, 'save');
  assert.ok(!uiAuthoringPages(next).some(page => page.id === 'ui:pause'));
  next.schemaVersion = pageAndBindingFormat(next); projectSchema.parse(next);
  assert.deepEqual(joinUiPageDocuments(splitUiPageDocuments(next)), next);
});

test('其他方案按钮和断开蓝图节点仍阻止删除，拒绝不改工程', () => {
  for (const source of ['button', 'graph'] as const) {
    const project = createProject(); project.ui.components = [root('pause_root', 'pause')];
    if (source === 'button') project.ui.instances = [{ id: 'other', name: '其他方案', components: [{ ...root('open_pause', 'main'), objectRoot: undefined, kind: 'button', action: 'pause' }] }];
    else { const graph = createBlueprintGraph('function', '还未接线'); const node = blueprintNodeDefaults('showUiPage'); node.properties.pageId = 'ui:pause'; graph.nodes.push(node); project.blueprints.push(graph); }
    const original = structuredClone(project);
    assert.ok(builtinUiPageRemovalProblem(project, 'ui:pause'));
    assert.throws(() => removeBuiltinUiPage(project, 'ui:pause')); assert.deepEqual(project, original);
  }
});

test('旧停用页的外部组件引用不随页面删除；当前普通系统页不能误删', () => {
  const project = createProject(); project.ui.disabledPages = ['staff']; project.ui.components = [root('credits', 'staff')];
  const graph = createBlueprintGraph('function', '读取旧对象'), node = blueprintNodeDefaults('getUiProperty'); node.properties.componentId = 'credits'; graph.nodes.push(node); project.blueprints.push(graph);
  assert.match(builtinUiPageRemovalProblem(project, 'ui:staff')!, /引用/);
  assert.match(builtinUiPageRemovalProblem(project, 'ui:say')!, /仅可删除/);
});

test('编辑页按真实扩展身份分类，同名本机内容不误归类，搜索跨组且不修改工程', () => {
  const project = pageDirectoryFixture('编辑页分类');
  project.editorPages = [{ id: 'local_editor', name: '潮声', kind: 'gamePresets', presetIds: [] }, { id: 'extension_editor', name: '场景交互', kind: 'gamePresets', presetIds: [] }];
  project.extensions!.installed[0].resources.push({ kind: 'editorPage', id: 'source_editor', projectId: 'extension_editor', name: '场景交互', baselineVersion: '1.0.0', baseline: structuredClone(project.editorPages[1]) });
  const original = structuredClone(project), entries = [{ id: 'script', name: '剧本' }];
  const groups = editorPageDirectory(project, entries);
  assert.deepEqual(groups.map(group => group.name), ['本项目', '潮声扩展']);
  assert.deepEqual(groups[0].pages.map(page => page.id), ['script', 'editor-page:local_editor']);
  assert.deepEqual(editorPageDirectory(project, entries, '潮声 场景').flatMap(group => group.pages.map(page => page.id)), ['editor-page:extension_editor']);
  assert.deepEqual(project, original);
});
