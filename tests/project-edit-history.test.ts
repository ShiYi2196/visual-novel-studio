import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema, type Project, type UiComponent } from '../src/core/model';
import { createBlueprintGraph } from '../src/core/blueprint';
import { discoveredAssetChanges } from '../src/core/asset-library';
import { pageAndBindingFormat } from '../src/core/project-format';
import { insertUiTemplate, setUiSharedTemplateFontSize, setUiTemplateFontSize } from '../src/core/ui-component-templates';
import { mergeImportedAssets } from '../src/renderer/AssetImportContext';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { currentScriptText } from '../src/core/script-text';
import { createUiEventGraph } from '../src/core/ui-logic';

function historyFor(project = createProject('同一份工程'), allow: (before: Project, next: Project) => boolean = () => true) {
  return new ProjectEditHistory(project, { allow, reset() {} }, () => {});
}

test('合法未同步文本和错误文本不妨碍界面历史，提交、撤销与重做均不改写剧情', () => {
  for (const valid of [true, false]) {
    const initial = createProject('界面与文本独立编辑');
    const source = projectToText(initial) + (valid ? '\n旁白：尚未同步的台词' : '\n@条件：');
    initial.scriptText = currentScriptText(source);
    const parsed = applyTextScript(initial, source);
    assert.equal(parsed.issues.some(issue => issue.severity === 'error'), !valid);
    if (valid) assert.notEqual(projectToText(parsed.project), projectToText(initial));
    const history = historyFor(initial);
    history.commitUi('添加对象', draft => {
      draft.ui.components.push({ id: 'draft_ui_object', page: 'main', kind: 'panel', objectRoot: true, text: '', x: .2, y: .3, width: .4, height: .1 });
    }, { separate: true });
    const objectAdded = history.project;
    history.commitUi('添加页面事件', draft => { createUiEventGraph(draft, 'ui:main', '标题事件'); }, { separate: true });
    const eventAdded = history.project;
    history.undo(); assert.equal(history.project, objectAdded);
    history.undo(); assert.equal(history.project, initial);
    history.redo(); history.redo(); assert.equal(history.project, eventAdded);
    for (const edited of [objectAdded, eventAdded, history.project]) {
      assert.equal(edited.scriptText, initial.scriptText);
      assert.equal(edited.nodes, initial.nodes);
      assert.equal(edited.chapters, initial.chapters);
      assert.equal(edited.scenes, initial.scenes);
      assert.ok(projectSchema.safeParse(edited).success);
    }
    if (valid) {
      history.commitPrepared('显式应用文本', before => applyTextScript(before, source).project, { separate: true });
      assert.notDeepEqual(history.project.nodes, initial.nodes);
      assert.deepEqual(history.project.ui, eventAdded.ui);
      assert.deepEqual(history.project.blueprints, eventAdded.blueprints);
      history.undo(); assert.equal(history.project, eventAdded);
    }
  }
});

test('界面、事件图、剧本和设置按实际顺序共用一份历史，保存不会新增撤销动作', () => {
  const graph = createBlueprintGraph('function', '修改前');
  const initial = createProject('同一份工程');
  initial.blueprints.push(graph);
  const history = historyFor(initial);
  history.commitUi('改变界面字号', draft => { draft.ui.fontSize = 43; });
  const ui = history.getProject();
  history.commitUi('重命名事件图', draft => { draft.blueprints.find(item => item.id === graph.id)!.name = '修改后'; });
  const events = history.getProject();
  history.commitText('编辑剧本', '旁白：正在编辑');
  const story = history.getProject();
  history.commit('修改作品设置', draft => { draft.name = '新名字'; });
  const saved = history.getProject();
  history.checkpoint(); history.markSaved(saved);
  assert.equal(history.dirty, false);
  for (const expected of [story, events, ui, initial]) { history.undo(); assert.equal(history.getProject(), expected); assert.equal(history.dirty, true); }
  assert.equal(history.canUndo, false);
  for (const expected of [ui, events, story, saved]) { history.redo(); assert.equal(history.getProject(), expected); }
  assert.equal(history.dirty, false);
  assert.equal(history.canRedo, false);
});

test('文本编辑在未应用剧情前按实际内容升级格式，撤销恢复原格式和剧情身份', () => {
  const history = historyFor(), base = history.project;
  history.commitText('编辑剧本', '旁白：示例 {"旋转":45}');
  assert.equal(history.project.schemaVersion, base.schemaVersion);
  history.checkpoint();
  const before = history.project;
  history.commitText('编辑剧本', '@显示角色：变换={"旋转":45}\n旁白：新台词');
  const changed = history.project;
  assert.equal(changed.schemaVersion, 31);
  assert.equal(changed.nodes, base.nodes);
  assert.equal(changed.ui, base.ui);
  assert.ok(projectSchema.safeParse(changed).success);
  history.undo(); assert.equal(history.project, before);
  history.redo(); assert.equal(history.project, changed);
});

test('保存完成时只确认提交的版本，并对正在编辑和可撤销版本同步素材路径', () => {
  const initial = createProject();
  initial.assets.push({ id: 'picture', kind: 'image', name: '原画', path: 'assets/old.png' });
  const history = historyFor(initial);
  history.commitUi('改变界面字号', draft => { draft.ui.fontSize = 43; });
  history.checkpoint();
  const submitted = history.getProject();
  history.commitUi('改变界面字号', draft => { draft.ui.fontSize = 48; });
  history.commit('发现素材', draft => { draft.assets.push({ id: 'other', name: '同期导入', kind: 'image', path: 'assets/other.png' }); });
  const saved = history.acceptAssetRelocations(submitted, [{ assetId: 'picture', files: { 'assets/old.png': 'assets/new.png' } }]);
  history.markSaved(saved);
  assert.equal(history.project.ui.fontSize, 48);
  assert.equal(history.project.assets.at(-1)?.id, 'other');
  assert.equal(history.project.assets[0].path, 'assets/new.png');
  assert.equal(history.dirty, true);
  history.undo(); history.undo();
  assert.equal(history.project, saved);
  assert.equal(history.dirty, false);
  history.undo();
  assert.equal(history.project.assets[0].path, 'assets/new.png');
});

test('数值手势按一次撤销；取消或来回拖到初值保留原重做栈，不会倒回外部修改', () => {
  const history = historyFor();
  const base = history.project;
  history.commit('作品名称', draft => { draft.name = '暂时撤销'; });
  history.undo();
  const size = (value: number) => history.commitUi('字号', draft => { draft.ui.fontSize = value; });
  for (const cancel of [true, false]) {
    history.numericEdit.begin(); size(43); size(48);
    if (!cancel) size(base.ui.fontSize);
    history.numericEdit.finish(cancel);
    assert.equal(history.getProject(), base); assert.equal(history.canRedo, true); assert.equal(history.canUndo, false);
  }
  history.numericEdit.begin(); size(56); size(57);
  history.commit('其他窗口的修改', draft => { draft.name = '不得覆盖'; }, { separate: true });
  history.numericEdit.finish(true);
  assert.equal(history.project.name, '不得覆盖'); assert.equal(history.project.ui.fontSize, 57);
  history.undo(); assert.equal(history.project.ui.fontSize, 57);
  history.undo(); assert.equal(history.getProject(), base);
});

test('保存期间新开始的拖动在素材路径同步后仍可取消，恢复到本次保存点', () => {
  const base = createProject(); base.assets.push({ id: 'picture', kind: 'image', name: '原画', path: 'assets/old.png' });
  const history = historyFor(base);
  history.commitUi('文字大小', draft => { draft.ui.fontSize = 36; }); history.checkpoint();
  const submitted = history.project;
  history.numericEdit.begin(); history.commitUi('文字大小', draft => { draft.ui.fontSize = 42; });
  history.markSaved(history.acceptAssetRelocations(submitted, [{ assetId: 'picture', files: { 'assets/old.png': 'assets/new.png' } }]));
  history.commitUi('文字大小', draft => { draft.ui.fontSize = 58; }); history.numericEdit.finish(true);
  assert.equal(history.project.ui.fontSize, 36); assert.equal(history.project.assets[0].path, 'assets/new.png');
  assert.equal(history.dirty, false); history.undo(); assert.equal(history.project.ui.fontSize, base.ui.fontSize);
});

test('统一恢复以一条独立操作入栈；跨工程的恢复基准与后续拒绝的编辑不污染历史', () => {
  const base = createProject('主工程');
  const recovered = { ...base, ui: { ...base.ui, fontSize: 54 } };
  const history = historyFor(base, () => false);
  history.adoptSession({ project: recovered, path: 'project.vns.json', recovered: true, recoveredProjectDirty: true, recoveryUndo: { project: base, dirty: false } });
  assert.equal(history.project.ui.fontSize, 54);
  assert.equal(history.commitUi('受保护的编辑', draft => { draft.ui.fontSize = 65; }), false);
  history.undo(); assert.equal(history.getProject(), base); assert.equal(history.canUndo, false); assert.equal(history.dirty, false);
  history.redo(); assert.equal(history.project.ui.fontSize, 54); assert.equal(history.dirty, true);
  history.adoptSession({ project: recovered, path: 'project.vns.json', recovered: true, recoveredProjectDirty: true, recoveryUndo: { project: createProject(), dirty: false } });
  assert.equal(history.project.ui.fontSize, 54); assert.equal(history.canUndo, false); assert.equal(history.dirty, true);
});

test('导出面板只可撤销栈顶的导出修改，不会跳过另一窗口刚提交的界面编辑', () => {
  const history = historyFor();
  history.commit('导出设置', draft => { draft.name = '导出设置变更'; }, { separate: true, scope: 'export' });
  const exporting = history.project;
  history.commitUi('界面', draft => { draft.ui.fontSize = 44; });
  const both = history.project;
  history.undo('export'); assert.equal(history.project, both);
  history.undo(); assert.equal(history.project, exporting);
  history.undo('export'); assert.notEqual(history.project, exporting);
  history.redo('export'); assert.equal(history.project, exporting);
  history.redo('export'); assert.equal(history.project, exporting);
});

test('常见界面坐标编辑不检查未变的剧情和蓝图，改用属性来源才提升原格式', () => {
  const base = createProject(); base.schemaVersion = 22;
  const button: UiComponent = { id: 'button', page: 'main', kind: 'button', text: '继续', x: 0, y: 0, width: .2, height: .1 };
  base.ui.instances = [{ id: 'theme', name: '方案', components: [button] }];
  let scans = 0;
  const watched = <Row>(rows: Row[]) => new Proxy(rows, { get(target, key, receiver) {
    if (key === 'some') scans++;
    return Reflect.get(target, key, receiver);
  } });
  base.blueprints = watched([createBlueprintGraph('function', '未变的蓝图')]); base.nodes = watched(base.nodes);
  const history = historyFor(base);
  for (const x of [.1, .2, .25]) history.commitUi('位置', draft => { draft.ui.instances![0].components[0].x = x; });
  assert.equal(history.project.schemaVersion, 22); assert.equal(scans, 0);
  history.commitUi('属性来源', draft => {
    draft.ui.instances![0].components[0].propertyControls = { x: { mode: 'follow', stack: { version: 1, type: 'number', base: { kind: 'literal', value: .4 } } } };
  });
  assert.equal(history.project.schemaVersion, 25); assert.equal(scans, 0);
  assert.equal(pageAndBindingFormat(history.project), 25);
  assert.equal(projectSchema.safeParse(history.project).success, true);
  history.undo(); assert.equal(history.project.schemaVersion, 22);
});

test('删去旧系统确认接口的显式声明时也检查未改动的控制器，按需升版', () => {
  const base = createProject(); base.schemaVersion = 15;
  base.ui.components = [{ id: 'owner', page: 'messageBox', kind: 'panel', objectRoot: true, text: '', x: 0, y: 0, width: 1, height: 1,
    controller: { version: 1, routes: [], openSlots: [{ kind: 'pageInput', pageId: 'ui:messageBox', parameterId: 'message', property: 'text' }] } }];
  base.ui.pageInterfaces = { 'ui:messageBox': { version: 1, inputs: [{ id: 'message', name: '提示', dataType: 'string', direction: 'input', required: false }], outputs: [] } };
  assert.equal(pageAndBindingFormat(base), 15);
  const history = historyFor(base);
  history.commitUi('界面字号', draft => { draft.ui.fontSize = 41; }); assert.equal(history.project.schemaVersion, 15);
  history.commitUi('移除显式端口', draft => { delete draft.ui.pageInterfaces; }); assert.equal(history.project.schemaVersion, 22);
  assert.equal(projectSchema.safeParse(history.project).success, true);
  history.undo(); assert.equal(history.project.schemaVersion, 15);
});

test('素材对话框仅合入其打开后新增项，不恢复同时删除的素材或目录', () => {
  const before = createProject(); before.assets.push({ id: 'old', name: '旧图', kind: 'image', path: 'assets/old.png' });
  before.contentBrowser = { folders: [{ id: 'deleted', name: '已删除' }], assignments: {}, favorites: [] };
  const imported = structuredClone(before);
  for (const id of ['first', 'second']) imported.assets.push({ id, name: id, kind: 'image', path: `assets/${id}.png` });
  imported.contentBrowser!.folders.push({ id: 'child', name: '失去父目录', parentId: 'deleted' }, { id: 'root', name: '新目录' }, { id: 'leaf', name: '子目录', parentId: 'root' });
  imported.contentBrowser!.assignments = { 'asset:first': 'child', 'asset:second': 'leaf' };
  const history = historyFor(before);
  history.commit('删除素材及目录', draft => { draft.assets = []; draft.contentBrowser!.folders = []; });
  history.commit('导入素材', draft => mergeImportedAssets(draft, discoveredAssetChanges(before, imported), before));
  assert.deepEqual(history.project.assets.map(asset => asset.id), ['first', 'second']);
  assert.deepEqual(history.project.contentBrowser!.folders.map(folder => folder.id), ['root', 'leaf']);
  assert.deepEqual(history.project.contentBrowser!.assignments, { 'asset:second': 'leaf' });
  history.undo(); assert.deepEqual(history.project.assets, []); assert.deepEqual(history.project.contentBrowser!.folders, []);
});
