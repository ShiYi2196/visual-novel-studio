import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { behaviorScriptPins, compileBehaviorScript } from '../src/core/behavior-script';
import { behaviorScriptTextWriteInputs } from '../src/core/behavior-script-authoring';
import { uiScriptBehaviorSchema } from '../src/core/behavior-script-schema';
import { setUiBehaviorDefinition } from '../src/core/ui-behavior-definition';
import { createBlueprintGraph } from '../src/core/blueprint';
import { createProject, type BlueprintGraph, type UiComponent } from '../src/core/model';
import { uiComponentTargetLabels, uiScriptTextTargetIds } from '../src/core/ui-component-targets';
import { withUiControllerPageInput } from '../src/core/ui-controller-page-ports';

const writer = 'function write_caption(target: component, value: string): void { setText(target, value); }';
const component = (id: string, kind: UiComponent['kind'], patch: Partial<UiComponent> = {}): UiComponent => ({ id, kind, page: 'main', text: '', x: 0, y: 0, width: .5, height: .2, ...patch });
const scriptGraph = (source: string): BlueprintGraph => ({ ...createBlueprintGraph('function', '写入文字'), nodes: [], script: { language: 'vns-ts', version: 1, source }, ...behaviorScriptPins(compileBehaviorScript(source)) });

function fixture() {
  const project = createProject('组件目标');
  const owner = component('owner', 'panel', { name: '信息卡', objectRoot: true });
  const first = component('first', 'text', { name: '标题', text: '甲', objectId: owner.id });
  const second = component('second', 'text', { name: '标题', text: '乙', objectId: owner.id });
  const another = component('another', 'panel', { name: '另一张卡', objectRoot: true });
  const other = component('other', 'text', { name: '标题', objectId: another.id });
  const legacy = component('legacy', 'text', { name: '旧标题', parentId: owner.id });
  const button = component('trigger', 'button', { name: '刷新按钮' });
  const image = component('alone', 'image', { name: '插画' });
  const components = [owner, first, image, second, another, other, legacy, button];
  project.ui.components = components;
  return { project, components, owner, first, second, other, image, button };
}

test('target labels group attachments, distinguish duplicate names and keep old parent references readable', () => {
  const { components } = fixture();
  const result = uiComponentTargetLabels(components, { showKind: false });
  assert.deepEqual(result.map(({ component, label }) => [component.id, label]), [
    ['owner', '信息卡'], ['first', '信息卡 / 标题 #1'], ['second', '信息卡 / 标题 #2'], ['alone', '插画'],
    ['another', '另一张卡'], ['other', '另一张卡 / 标题'], ['legacy', '信息卡 / 旧标题'], ['trigger', '刷新按钮'],
  ]);
  const scoped = uiComponentTargetLabels(components, { scopeLabel: () => '主菜单' });
  assert.match(scoped[1].label, /^主菜单 \/ 信息卡 \/ 标题（.+） #1$/);
  assert.match(scoped[2].label, / #2$/);
});

test('text targets are concrete writable captions, not layout objects, repeated rows, hidden captions or source-controlled text', () => {
  const { project, components } = fixture();
  project.variables.push({ id: 'caption', name: '标题变量', type: 'string', initial: '变量文字', persistent: false });
  const repeated = component('repeated', 'panel', { objectRoot: true, repeat: { source: 'choices' } });
  const routed = component('routed', 'text');
  const controller = component('controller', 'panel', { objectRoot: true, controller: { version: 1, routes: [{ kind: 'display', parameterId: 'caption', property: 'text', targetId: routed.id }] } });
  components.push(component('hidden', 'button', { skin: { hideText: true } }), repeated, component('record_text', 'text', { objectId: repeated.id }),
    component('follow', 'text', { propertyControls: { text: { mode: 'follow', parameterId: 'caption' } } }), routed, controller,
    withUiControllerPageInput(component('page_input', 'text'), 'text', { pageId: 'ui:main', parameterId: 'caption', type: 'string', initial: '本次打开' }));
  assert.deepEqual([...uiScriptTextTargetIds(project, components, 'ui:main')], ['first', 'second', 'other', 'legacy', 'trigger']);
});

test('only published component inputs proven to receive text writes use the specialized picker', () => {
  assert.deepEqual([...behaviorScriptTextWriteInputs(scriptGraph(writer))], ['target']);
  const graph = scriptGraph(`function write(target: component, other: component, choice: boolean): void {
    const alias = target;
    if (choice) { const target = other; const unused = getText(target); }
    setText(choice ? alias : target, "文字");
  }`);
  assert.deepEqual([...behaviorScriptTextWriteInputs(graph)], ['target']);
  graph.exposedInputs = graph.exposedInputs.filter(pin => pin.id !== 'target');
  assert.equal(behaviorScriptTextWriteInputs(graph).size, 0);
  for (const source of [
    'function read(target: component): string { return getText(target) + "setText(target, value)"; }',
    'function write(target: component): void { setNumber(target, 2); setText(target, "混合"); }',
    'function write(first: component, second: component, choice: boolean): void { setText(choice ? first : second, "歧义"); }',
    'function write(target: component): void { return; setText(target, "不可到达"); }',
  ]) assert.equal(behaviorScriptTextWriteInputs(scriptGraph(source)).size, 0);
  const broken = scriptGraph(writer);
  assert.equal(behaviorScriptTextWriteInputs(broken).has('target'), true);
  broken.script!.source = 'function';
  assert.equal(behaviorScriptTextWriteInputs(broken).size, 0);
});

async function renderer<Api>(entry: string): Promise<Api> {
  const result = await build({ entryPoints: [fileURLToPath(new URL(`../src/renderer/${entry}.tsx`, import.meta.url))], bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', loader: { '.css': 'empty' }, logLevel: 'silent' });
  const module = { exports: {} as Api };
  new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
  return module.exports;
}

test('blueprint argument picker limits text writes to the known page and preserves a stale selection', async () => {
  const { BlueprintParameterValue } = await renderer<typeof import('../src/renderer/BlueprintCallFields')>('BlueprintCallFields');
  const { project, owner, first, second, image } = fixture(), graph = scriptGraph(writer);
  const foreign = component('foreign', 'text', { page: 'custom' });
  project.ui.customPages.push({ id: 'foreign_page', name: '其他页', modal: true, components: [foreign] });
  const props = { project, graph, pin: graph.exposedInputs[0], componentIds: [owner.id, first.id, second.id, image.id], onChange: () => assert.fail('render must not write') };
  const html = renderToStaticMarkup(createElement(BlueprintParameterValue, { ...props, value: image.id }));
  assert.match(html, /请选择可写文字组件/);
  assert.match(html, /value="first"[^>]*>[^<]*信息卡 \/ 标题[^<]* #1/);
  assert.match(html, /value="second"[^>]*>[^<]*信息卡 \/ 标题[^<]* #2/);
  assert.match(html, /value="alone" disabled="" selected="">[^<]*原目标当前不可写文字/);
  assert.doesNotMatch(html, /value="(?:owner|foreign)"/);
  const numeric = scriptGraph('function number_target(target: component): void { setNumber(target, 5); }');
  const generic = renderToStaticMarkup(createElement(BlueprintParameterValue, { ...props, graph: numeric, pin: numeric.exposedInputs[0], value: image.id }));
  assert.match(generic, /value="alone" selected=""/);
  assert.match(generic, /请选择组件/);
});

test('attaching a text writer never silently binds the first text and renders a named same-page picker', async () => {
  const { addUiScriptBehavior, UiScriptBehaviors } = await renderer<typeof import('../src/renderer/UiScriptBehaviors')>('UiScriptBehaviors');
  for (const existing of [false, true]) {
    const { project, components, button, second, image } = fixture(), graph = scriptGraph(writer);
    project.ui.customPages.push({ id: 'other_page', name: '其他页面', modal: false, components: [component('foreign', 'text', { page: 'custom' })] });
    project.blueprints.push(graph);
    if (existing) button.scriptBehaviors = [{ id: 'legacy_writer', graphId: graph.id, event: 'click', inputs: {} }];
    else {
      const before = structuredClone(project);
      assert.throws(() => addUiScriptBehavior(project, 'ui:main', button.id, graph.id)); assert.deepEqual(project, before);
      setUiBehaviorDefinition(project, graph.id, true);
      addUiScriptBehavior(project, 'ui:main', button.id, graph.id);
    }
    const behavior = button.scriptBehaviors![0];
    assert.equal(behavior.definition, existing ? undefined : true); assert.equal(behavior.event, 'click');
    assert.equal(graph.componentDefinition?.version, existing ? undefined : 1);
    assert.equal(Object.hasOwn(behavior.inputs, 'target'), false);
    assert.equal(uiScriptBehaviorSchema.safeParse(behavior).success, true);
    const picker = () => {
      const html = renderToStaticMarkup(createElement(UiScriptBehaviors, { project, component: button, peers: components, pageId: 'ui:main', commit: () => assert.fail('render must not write') }));
      const field = html.match(/<select[^>]*aria-label="target 组件"[^>]*>[\s\S]*?<\/select>/)?.[0];
      assert.ok(field); assert.doesNotMatch(field.slice(0, field.indexOf('>')), /disabled/); return field;
    };
    if (existing) {
      const legacy = renderToStaticMarkup(createElement(UiScriptBehaviors, { project, component: button, peers: components, pageId: 'ui:main', commit: () => assert.fail('render must not write') }));
      assert.doesNotMatch(legacy, /aria-label="target 组件"/);
      continue;
    }
    const blank = picker();
    assert.match(blank, /value="" selected="">请选择可写文字组件/);
    assert.match(blank, /value="first">信息卡 \/ 标题[^<]* #1/); assert.match(blank, /value="second">信息卡 \/ 标题[^<]* #2/);
    assert.doesNotMatch(blank, /value="(?:alone|foreign|owner)"/);
    behavior.inputs.target = { source: 'component', componentId: second.id };
    assert.match(picker(), /value="second" selected="">信息卡 \/ 标题[^<]* #2/);
    behavior.inputs.target = { source: 'component', componentId: image.id };
    assert.match(picker(), /value="alone" disabled="" selected="">[^<]*原目标当前不可写文字/);
    assert.deepEqual(behavior.inputs.target, { source: 'component', componentId: image.id });
    behavior.inputs.target = { source: 'component', componentId: 'foreign' };
    assert.match(picker(), /value="foreign" disabled="" selected="">foreign（原目标缺失或不在本页）/);
    assert.deepEqual(behavior.inputs.target, { source: 'component', componentId: 'foreign' });
  }
});
