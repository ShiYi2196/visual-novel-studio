import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { captureBlueprintFragment, parseBlueprintFragment, pasteBlueprintFragment, serializeBlueprintFragment } from '../src/core/blueprint-clipboard';
import { blueprintUiPropertyPins, setBlueprintUiPropertyRows } from '../src/core/blueprint-ui-property-batch';
import { buildExtension } from '../src/core/extension-authoring';
import { createProject, projectSchema, type BlueprintNode, type UiComponent } from '../src/core/model';
import { projectDraftSchema, projectRecoveryOptionsSchema } from '../src/core/project-draft-schema';
import { pageAndBindingFormat, withAuthorWorkflowFormat } from '../src/core/project-format';
import { mergeUiDraft } from '../src/core/ui-draft';

const notice = (): UiComponent => ({ id: 'notice', page: 'main', kind: 'text', text: '提示', x: 0, y: 0, width: .5, height: .2 });

function graphFixture(node: BlueprintNode) {
  const project = createProject(), graph = createBlueprintGraph('ui', '组件属性');
  graph.uiPageId = 'ui:main'; graph.nodes.push(node); project.blueprints.push(graph);
  return { project, fragment: captureBlueprintFragment(project, graph, [node.id]) };
}

test('binding activation alone upgrades the UI draft and recovery envelope without upgrading its saved base or legacy visibility', () => {
  const base = createProject(); base.ui.components.push(notice());
  base.variables.push({ id: 'flag', name: '开关', type: 'boolean', initial: true, persistent: false });
  const value = structuredClone(base), component = value.ui.components[0];
  const follow = { mode: 'follow' as const, parameterId: 'flag' };
  component.propertyControls = { visible: follow };
  assert.equal(pageAndBindingFormat(value), 1);
  component.propertyControls.active = follow;
  assert.equal(component.active, undefined);
  assert.equal(pageAndBindingFormat(value), 22);
  assert.equal(withAuthorWorkflowFormat(value, base).schemaVersion, 22);
  assert.equal(projectDraftSchema.safeParse(value).success, false);
  const merged = mergeUiDraft(base, { base, value });
  assert.deepEqual(merged.conflicts, []);
  const recovered = projectRecoveryOptionsSchema.parse({ uiDraft: merged.project }).uiDraft!;
  assert.equal(recovered.schemaVersion, 22);
  assert.deepEqual(projectSchema.parse(recovered).ui.components[0].propertyControls, { active: follow, visible: follow });
  assert.equal(base.schemaVersion, 1); assert.equal(base.ui.components[0].propertyControls, undefined);
});

test('reading, resetting or writing activation in a graph gates both the project and its shareable fragment', () => {
  for (const type of ['getUiProperty', 'getUiDefault', 'resetUiProperty', 'setUiProperty'] as const) {
    for (const property of ['active', 'visible', 'enabled']) {
      const node = blueprintNodeDefaults(type); node.properties.property = property;
      const { project, fragment } = graphFixture(node);
      assert.equal(pageAndBindingFormat(project), property === 'active' ? 22 : 1, `${type}/${property}`);
      assert.equal(fragment.version, property === 'active' ? 4 : 1);
      assert.deepEqual(parseBlueprintFragment(serializeBlueprintFragment(fragment)), fragment);
      if (property === 'active') assert.throws(() => parseBlueprintFragment(JSON.stringify({ ...fragment, version: 1 })), /版本.*组件启停/);
    }
  }
});

test('batch writes use the declared target property, not pin IDs, text values or stale legacy metadata', () => {
  const node = blueprintNodeDefaults('setUiProperty');
  function setRows(property: string) {
    setBlueprintUiPropertyRows(node, [{ id: 'value', property: 'visible', writeMode: 'override' }, { id: 'value_active', property, writeMode: 'override' }]);
    node.pins = blueprintUiPropertyPins(node)!;
  }
  setRows('text'); node.properties.value_active = 'active'; node.properties.property = 'active';
  const legacy = graphFixture(node);
  assert.equal(pageAndBindingFormat(legacy.project), 1); assert.equal(legacy.fragment.version, 1);
  node.properties.value_active = false; setRows('active');
  const { project, fragment } = graphFixture(node);
  assert.equal(pageAndBindingFormat(project), 22); assert.equal(fragment.version, 4);
  const destination = createProject(), graph = createBlueprintGraph('ui', '接收界面');
  destination.blueprints.push(graph);
  const imported = pasteBlueprintFragment(graph, parseBlueprintFragment(serializeBlueprintFragment(fragment)), { x: 80, y: 100 });
  assert.equal(graph.nodes.find(item => item.id === imported.nodeIds[0])?.properties.value_active, false);
  assert.equal(pageAndBindingFormat(destination), 22);
});

test('a package from a format-22 work requires only the features of its exported page', () => {
  const author = createProject('旧格式22作品', { confirmationLayout: true }), component = notice(); author.ui.components.push(component);
  (author.ui.pages ??= {}).main = { layout: 'custom' };
  const metadata = { id: 'test.selected-format', name: '导出内容判版', version: '1.0.0', author: '测试', license: 'CC0' };
  const exportMain = () => {
    const built = buildExtension(author, { pages: ['main'], blueprints: [] }, metadata, {});
    assert.deepEqual(built.problems, []); assert.ok(built.project);
    return built.project;
  };
  const legacy = exportMain();
  assert.deepEqual(legacy.ui.components.map(item => item.id), [component.id]);
  assert.ok(legacy.extensions?.credits?.length); assert.equal(legacy.schemaVersion, 9);
  author.ui.components.push({ ...notice(), id: 'notice_root', kind: 'panel', text: '', objectRoot: true });
  assert.equal(exportMain().schemaVersion, 13);
  component.active = false;
  const gated = exportMain();
  assert.equal(gated.schemaVersion, 22); assert.equal(gated.ui.components.find(item => item.id === component.id)?.active, false);
  assert.equal(author.schemaVersion, 22); assert.ok(author.ui.pages?.messageBox);
});
