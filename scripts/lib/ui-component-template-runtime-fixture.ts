import assert from 'node:assert/strict';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createProject, projectSchema, type BlueprintGraph, type BlueprintNode, type VariableValue } from '../../src/core/model';
import { insertUiTemplate, readUiTemplate, setUiTemplateChannel, setUiTemplateIcon, setUiTemplateSlot } from '../../src/core/ui-component-templates';
import { captureUiSelection, pasteUiSelection } from '../../src/core/ui-component-clipboard';
import { createUiEventGraph, ensureUiClickEvent } from '../../src/core/ui-logic';
import { detachableRuntimeFixture } from './ui-detachable-runtime-fixture';

/** Build the same objects and page-owned click handlers an author can insert and copy. */
export function templateRuntimeFixture() {
  const project = createProject('控件模板验收');
  project.id = 'template_runtime_qa';
  project.playerDefaults = { musicVolume: .65, soundVolume: .35, ambientVolume: .8 };
  project.playerPreferenceSettings = { musicVolume: { min: .2, max: .8, step: .01 } };
  project.assets.push({ id: 'qa_icon', kind: 'image', name: '按钮图标', path: 'assets/template-icon.png', width: 8, height: 8 });
  for (const id of ['qa_clicks', 'qa_callbacks', 'qa_story_mark', 'qa_started', 'qa_finished']) {
    project.variables.push({ id, name: id, type: 'number', initial: 0, persistent: false });
  }
  const settings = 'ui:preferences';
  const music = insertUiTemplate(project, settings, 'volumeRow');
  const sound = insertUiTemplate(project, settings, 'volumeRow');
  const linked = insertUiTemplate(project, settings, 'volumeRow');
  setUiTemplateChannel(project, settings, linked.id, 'musicVolume');
  setUiTemplateSlot(project, settings, linked.id, 'ambientVolume');
  const sliders = [music, sound, linked].map((root, index) => {
    const view = readUiTemplate(project, settings, root.id)!;
    Object.assign(root, { x: .43, y: .30 + index * .17, width: .54, height: .115 });
    view.title!.text = ['配乐', '效果声', '同一配乐'][index];
    return view.slider!;
  });
  assert.equal(sliders[0].preference, 'musicVolume');
  assert.equal(sliders[1].preference, 'soundVolume');
  assert.equal(sliders[2].preference, 'musicVolume');
  sliders[2].slider = { ...sliders[2].slider, reverse: true };

  const pageId = 'qa_button_page';
  project.ui.customPages.push({ id: pageId, name: '两个按钮', background: '#17252a', modal: true, components: [] });
  const button = insertUiTemplate(project, pageId, 'imageButton');
  Object.assign(button, { text: '按钮甲', x: .15, y: .25, width: .30, height: .14, action: undefined });
  setUiTemplateIcon(project, pageId, button.id, 'qa_icon');
  const icon = readUiTemplate(project, pageId, button.id)!.icon!;

  function node(graph: BlueprintGraph, type: BlueprintNode['type'], props: Record<string, VariableValue>) {
    const result = blueprintNodeDefaults(type);
    Object.assign(result.properties, props);
    graph.nodes.push(result);
    return result;
  }
  function wire(graph: BlueprintGraph, from: BlueprintNode, output: string, to: BlueprintNode, input = 'exec_in') {
    assert.equal(connectBlueprintPins(graph, from.id, output, to.id, input), undefined);
  }
  function increment(graph: BlueprintGraph, after: BlueprintNode, variableId: string) {
    const read = node(graph, 'getVariable', { variableId });
    const add = node(graph, 'math', { operation: 'add', b: 1 });
    const write = node(graph, 'setVariable', { variableId });
    synchronizeBlueprintSignatures(project);
    wire(graph, read, 'value', add, 'a');
    wire(graph, add, 'result', write, 'value');
    wire(graph, after, after.pins.find(pin => pin.direction === 'output' && pin.dataType === 'exec')!.id, write);
    return write;
  }
  const callback = createBlueprintGraph('function', '记录共用回调');
  project.blueprints.push(callback);
  increment(callback, callback.nodes[0], 'qa_callbacks');
  button.events = { onClick: callback.id };
  const graph = createUiEventGraph(project, pageId, '按钮事件');
  const click = ensureUiClickEvent(project, graph, button.id, pageId);
  const counted = increment(graph, click, 'qa_clicks');
  const delay = node(graph, 'delay', { seconds: .85 });
  const animate = node(graph, 'animateUiProperty', { componentId: icon.id, property: 'opacity', value: .25, duration: .15, easing: 'linear', wait: false });
  wire(graph, counted, 'exec_out', delay);
  wire(graph, delay, 'exec_out', animate);
  const [copyId] = pasteUiSelection(project, captureUiSelection(project, pageId, [button.id], { detach: false }), pageId);
  const page = project.ui.customPages.find(item => item.id === pageId)!;
  Object.assign(page.components.find(item => item.id === copyId)!, { text: '按钮乙', x: .55, y: .25 });
  const copyIcon = readUiTemplate(project, pageId, copyId)!.icon!;
  assert.notEqual(copyIcon.id, icon.id);
  const common = createBlueprintGraph('function', '共用等待');
  project.blueprints.push(common);
  const started = increment(common, common.nodes[0], 'qa_started');
  const wait = node(common, 'delay', { seconds: 1.4 });
  wire(common, started, 'exec_out', wait);
  increment(common, wait, 'qa_finished');
  const senders = [0, 1].map(index => {
    const root = insertUiTemplate(project, pageId, 'imageButton');
    Object.assign(root, { text: index ? '运行乙' : '运行甲', x: index ? .55 : .15, y: .45, width: .30, height: .14, events: { onClick: common.id } });
    return root.id;
  });
  page.components.push({ id: 'qa_close', page: 'custom', kind: 'button', text: '关闭', action: 'return', x: .4, y: .65, width: .2, height: .10 });

  const open = createBlueprintGraph('function', '打开两个按钮');
  project.blueprints.push(open);
  wire(open, open.nodes[0], 'exec', node(open, 'showUiPage', { pageId, wait: true }));
  const passage = project.nodes.find(item => item.kind === 'passage')!;
  passage.lines[0].actions = [{ kind: 'blueprint', blueprintId: open.id }];
  passage.lines[0].text = '按钮页已关闭。';
  const parts = detachableRuntimeFixture(project);
  synchronizeBlueprintSignatures(project);
  return {
    project: projectSchema.parse(project), pageId, buttonId: button.id, copyId, iconId: icon.id, copyIconId: copyIcon.id,
    musicId: sliders[0].id, soundId: sliders[1].id, linkedId: sliders[2].id, senders, parts,
  };
}
