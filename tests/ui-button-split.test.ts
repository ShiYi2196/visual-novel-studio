import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { createProject, projectSchema, type UiComponent } from '../src/core/model';
import { projectRecoveryOptionsSchema } from '../src/core/project-draft-schema';
import { splitLegacyUiButton, uiButtonSplitProblem } from '../src/core/ui-button-split';
import { prepareUiDraftSave } from '../src/core/ui-draft';
import { resolveUiHierarchy } from '../src/core/ui-hierarchy';
import { createUiEventGraph, ensureUiClickEvent } from '../src/core/ui-logic';
import { removeUiObjectComponent } from '../src/core/ui-objects';
import { createScreens } from '../src/runtime/screens';

const pageId = 'ui:main';
function fixture() {
  const project = createProject();
  const button: UiComponent = { id: 'old_input', kind: 'button', page: 'main', name: '旅程入口', text: '启程', action: 'start', x: .1, y: .34, width: .43, height: .17,
    layer: 7, style: { opacity: .72, fontSize: 29, textColor: '#abcdef', hoverBackground: '#112233', align: 'right', borderWidth: 3 } };
  const neighbor: UiComponent = { id: 'next', page: 'main', kind: 'panel', text: '', x: .5, y: .6, width: .2, height: .3 };
  project.ui.components.push(button, neighbor);
  return { project, button, neighbor };
}

test('简单旧按钮只在主动拆分时迁移；标题、位置和绘制外观在保存、草稿和移除输入后保持', () => {
  const { project, button, neighbor } = fixture(), snapshot = structuredClone(project);
  const screen = (source: string, id: string) => source.split(/\n(?=screen )/).find(body => body.startsWith(`screen vn_components_main_component_${id}(`))!;
  assert.equal(uiButtonSplitProblem(project, pageId, button.id), undefined);
  assert.deepEqual(project, snapshot);
  const original = resolveUiHierarchy(project.ui.components).find(row => row.component.id === button.id)!;
  const owner = splitLegacyUiButton(project, pageId, button.id);
  assert.deepEqual(project.ui.components.slice(0, 2), [owner, neighbor]);
  assert.equal(owner.name, '旅程入口'); assert.equal(owner.layer, 7);
  assert.deepEqual(owner.style, { opacity: .72 });
  const [panel, title, click] = project.ui.components.filter(part => part.objectId === owner.id);
  assert.deepEqual([panel.kind, panel.style?.borderWidth, panel.style?.hoverBackground], ['image', 3, '#112233']);
  assert.deepEqual([title.kind, title.text, title.style?.textBox, title.style?.align], ['text', '启程', 'caption', 'right']);
  assert.deepEqual([click.kind, click.id, click.name, click.text, click.action, click.skin?.hideText], ['button', button.id, '点击交互', '', 'start', true]);
  assert.equal(click.style?.opacity, undefined);
  const restored = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.equal(restored.schemaVersion, 17);
  assert.throws(() => projectSchema.parse({ ...restored, schemaVersion: 16 }), /工程格式 17/);
  assert.equal(projectRecoveryOptionsSchema.safeParse({ uiDraft: { ...restored, schemaVersion: 16 } }).success, false);
  const draft = prepareUiDraftSave(snapshot, { base: snapshot, value: { ...restored, schemaVersion: 1 } });
  assert.deepEqual(draft.conflicts, []);
  assert.equal(draft.project.schemaVersion, 17);
  assert.equal(projectSchema.parse(draft.project).ui.components.find(part => part.id === title.id)?.style?.textBox, 'caption');
  const geometry = () => resolveUiHierarchy(restored.ui.components).find(row => row.component.id === title.id)!;
  assert.deepEqual(geometry().geometry?.matrix, original.geometry?.matrix);
  assert.equal(geometry().component.style?.opacity, original.component.style?.opacity);
  const screens = createScreens(restored);
  assert.ok(screen(screens, button.id).includes(`alt vn_ui_literal(vn_ui_get("${title.id}", "text") or "旅程入口")`));
  assert.match(screen(screens, title.id), /pos \(8, 4\)[\s\S]+yalign 0\.5/);
  assert.doesNotMatch(screen(screens, title.id), /mousewheel|draggable/);
  removeUiObjectComponent(restored, pageId, click.id);
  assert.deepEqual(restored.ui.components.filter(part => part.objectId === owner.id).map(part => part.id), [panel.id, title.id]);
  assert.deepEqual(geometry().geometry?.matrix, original.geometry?.matrix);
  assert.match(screen(createScreens(restored), title.id), /pos \(8, 4\)[\s\S]+yalign 0\.5/);
});

test('已连接的点击事件随原输入标识保留，仍禁止删除被引用的组件', () => {
  const { project, button } = fixture(), graph = createUiEventGraph(project, pageId, '主页事件');
  const event = ensureUiClickEvent(project, graph, button.id, pageId), original = structuredClone(graph);
  const owner = splitLegacyUiButton(project, pageId, button.id);
  assert.deepEqual(graph, original); assert.equal(event.properties.componentId, button.id);
  assert.equal(project.ui.components.find(part => part.id === event.properties.componentId)?.objectId, owner.id);
  assert.throws(() => removeUiObjectComponent(project, pageId, button.id), /引用/);
});

test('不确定能保留原用途时，给出具体原因且不部分更改工程', () => {
  for (const reason of ['布局', '解锁', '模板', '继承', '引用', '皮肤', '子项']) {
    const { project, button, neighbor } = fixture();
    if (reason === '布局') button.layout = { version: 1, rotation: 15 };
    if (reason === '解锁') button.editor = { locked: true };
    if (reason === '模板') button.templatePart = 'button';
    if (reason === '继承') project.ui.instances = [{ id: 'other', name: '另一个外观', components: [] }];
    if (reason === '皮肤') button.skin = { hover: 'old_skin' };
    if (reason === '子项') neighbor.parentId = button.id;
    if (reason === '引用') {
      const graph = createBlueprintGraph('function', '读标题'), read = blueprintNodeDefaults('getUiProperty');
      read.properties = { componentId: button.id, property: 'text' }; graph.nodes.push(read); project.blueprints.push(graph);
    }
    const before = structuredClone(project);
    assert.match(uiButtonSplitProblem(project, pageId, button.id) ?? '', new RegExp(reason));
    assert.throws(() => splitLegacyUiButton(project, pageId, button.id), new RegExp(reason));
    assert.deepEqual(project, before);
  }
});
