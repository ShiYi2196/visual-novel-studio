import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { captureBlueprintFragment } from '../src/core/blueprint-clipboard';
import { pasteReviewedBlueprintFragment, reviewBlueprintFragmentPaste } from '../src/core/blueprint-clipboard-mapping';
import { createProject, projectSchema, uiPrefabInternalIds, type Project, type UiComponent, type UiPrefab } from '../src/core/model';
import { projectDraftSchema } from '../src/core/project-draft-schema';
import { checkProjectFormatError, creatorWorkflowProjectFormat, pageAndBindingFormat, UnsupportedProjectFormatError, withAuthorWorkflowFormat, withStoredTextFormat } from '../src/core/project-format';
import { prepareProjectRecovery } from '../src/desktop/project-store';

function objectGraph() {
  const graph = createBlueprintGraph('ui', '界面事件');
  graph.uiPageId = 'ui:main';
  const getter = blueprintNodeDefaults('getUiObject');
  getter.properties = { pageId: graph.uiPageId, objectId: 'window_root' };
  graph.nodes.push(getter);
  return { graph, getter };
}

test('统一历史和普通控件不要求格式 26，新对象读取包括预制体快照则必须显式升级', () => {
  const base = createProject(), root: UiComponent = { id: 'window_root', kind: 'panel', page: 'main', text: '', objectRoot: true, x: 0, y: 0, width: 1, height: 1 };
  const { graph } = objectGraph();
  const prefab: UiPrefab = { version: 1, id: 'window_template', revision: 1, rootId: root.id, name: '窗口', components: [root], graphs: [graph], animations: [], bindings: [], exposed: [] };
  const ids = Object.fromEntries(uiPrefabInternalIds(prefab).map(identity => [identity, `instance_${identity}`]));
  const legacy: Project = { ...base, schemaVersion: 25, ui: { ...base.ui, components: [root] } };
  const renamed = { ...legacy, name: '改名' };
  assert.equal(withAuthorWorkflowFormat(renamed, legacy), renamed);
  const candidates: Project[] = [
    { ...legacy, blueprints: [graph] },
    { ...legacy, ui: { ...legacy.ui, prefabs: [prefab] } },
    { ...legacy, ui: { ...legacy.ui, prefabInstances: [{ id: 'prior', prefabId: prefab.id, rootId: ids[root.id], pageId: 'ui:main', ids, bindings: {}, baseline: prefab }] } },
    { ...legacy, textPresets: [{ id: 'hold', name: '保持', style: { entranceAnimation: { easing: 'step' } } }] },
  ];
  for (const value of candidates) {
    assert.equal(pageAndBindingFormat(value), creatorWorkflowProjectFormat);
    const result = projectSchema.safeParse(value);
    assert.equal(result.success, false);
    if (!result.success) assert.throws(() => checkProjectFormatError(result.error), UnsupportedProjectFormatError);
    assert.equal(projectDraftSchema.safeParse(value).success, false);
    const upgraded = withAuthorWorkflowFormat(value, legacy);
    assert.equal(upgraded.schemaVersion, 26);
    assert.equal(projectSchema.parse(upgraded).schemaVersion, 26);
    assert.equal(legacy.schemaVersion, 25);
  }
});

test('尚未应用的手写瞬切在保存及自动恢复边界升版，普通文本和旧曲线不会触发', () => {
  const base = createProject();
  for (const [content, expected] of [
    ['旁白：瞬切，step。\n; @镜头：缓动=瞬切\n@镜头：缓动=缓出', 1],
    ['# 章节：开始\n@镜头：时长=1，缓动=瞬切', 26],
  ] as const) {
    const value: Project = { ...base, scriptText: { format: 'vns-text-1', content } };
    const saved = withStoredTextFormat(value);
    assert.equal(saved.schemaVersion, expected);
    assert.equal(saved.scriptText, value.scriptText);
    const recovered = prepareProjectRecovery(value);
    assert.equal(recovered.project.schemaVersion, expected);
    assert.equal(recovered.project.scriptText?.content, content);
    assert.equal(value.schemaVersion, 1);
  }
});

test('粘贴已核对的对象引用时由事务本身提升目标工程格式', () => {
  const project = createProject(), { graph, getter } = objectGraph();
  project.ui.components = [{ id: 'window_root', kind: 'panel', objectRoot: true, page: 'main', text: '', x: 0, y: 0, width: 1, height: 1 }];
  project.schemaVersion = 25;
  const target = createBlueprintGraph('ui', '另一事件图'); target.uiPageId = graph.uiPageId;
  project.blueprints = [target];
  const fragment = captureBlueprintFragment(project, graph, [getter.id]);
  const review = reviewBlueprintFragmentPaste(project, target, fragment, new Map());
  assert.equal(project.schemaVersion, 25);
  assert.equal(pasteReviewedBlueprintFragment(project, target, review, { x: 10, y: 20 }).nodeIds.length, 1);
  assert.equal(project.schemaVersion, 26);
  assert.equal(projectSchema.parse(project).schemaVersion, 26);
});
