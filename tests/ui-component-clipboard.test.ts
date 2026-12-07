import test from 'node:test';
import assert from 'node:assert/strict';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { createProject, effectiveUiComponents, projectSchema, type UiComponent } from '../src/core/model';
import { createUiParameterBinding, uiClickHandlers } from '../src/core/ui-logic';
import { listUiParameterBindings } from '../src/core/ui-parameter-links';
import { insertUiTemplate, readUiTemplate, setUiSharedTemplateFontSize } from '../src/core/ui-component-templates';
import { captureUiSelection, pasteUiSelection } from '../src/core/ui-component-clipboard';
import { reparentUiComponent, reorderUiList } from '../src/core/ui-hierarchy';
import { createUiAnimationClip, addUiAnimationTrack, uiAnimationClipProblems } from '../src/core/ui-animation-clips';
import { mutateProject } from '../src/core/project-mutation';
import { behaviorScriptPins, compileBehaviorScript } from '../src/core/behavior-script';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { addUiObjectPageMedia, insertUiObject } from '../src/core/ui-objects';
import { dialogueIndicatorSetting } from '../src/core/ui-page-media';
import { addUiAudioSource } from '../src/core/ui-audio-source';
import { createUiPrefab, instantiateUiPrefab } from '../src/core/ui-prefab';

function fixture() {
  const project = createProject('控件复制'), rect = { x: 0, y: 0, width: .2, height: .2 };
  const button: UiComponent = { ...rect, id: 'button', page: 'custom', kind: 'button', text: '按钮' };
  const icon: UiComponent = { ...rect, id: 'icon', page: 'custom', kind: 'image', text: '', parentId: button.id, assetId: 'picture' };
  const label: UiComponent = { ...rect, id: 'label', page: 'custom', kind: 'text', text: '同页另一项' };
  project.assets = [{ id: 'picture', kind: 'image', name: '图标', path: 'icon.png' }];
  project.ui.customPages = [{ id: 'source', name: '来源', modal: true, components: [button, icon, label] }, { id: 'target', name: '目标', modal: true, components: [] }];
  const clip = createUiAnimationClip(project, 'source');
  const track = addUiAnimationTrack(clip, icon, 'opacity'); track.keys.at(-1)!.value = .5;
  const shared = createBlueprintGraph('ui', '共用回调'); button.events = { onClick: shared.id };
  const graph = createBlueprintGraph('ui', '页面事件'); graph.uiPageId = 'source';
  const click = blueprintNodeDefaults('eventClick'), start = blueprintNodeDefaults('playUiAnimation'), write = blueprintNodeDefaults('setUiProperty');
  click.properties.componentId = button.id; start.properties.animationId = clip.id;
  write.properties = { property: 'text', value: icon.id }; // Ordinary text equal to an object ID must remain text.
  const target = blueprintNodeDefaults('literal'); target.pins[0].dataType = 'component'; target.properties.value = label.id;
  graph.nodes.push(click, start, write, target);
  for (const [from, output, to, input] of [[click, 'exec', start, 'exec_in'], [start, 'exec_out', write, 'exec_in'], [target, 'value', write, 'componentId']] as const) {
    assert.equal(connectBlueprintPins(graph, from.id, output, to.id, input), undefined);
  }
  project.blueprints.push(graph, shared);
  return { project, graph, shared, clip, button, icon, label, click, write, target };
}

test('one selection maps event chains, typed references between roots and animation tracks, while preserving a shared callback', () => {
  const { project, graph, shared, clip, button, icon, label } = fixture();
  const source = captureUiSelection(project, 'source', [button.id, icon.id, label.id]);
  const [buttonCopy, labelCopy] = pasteUiSelection(project, source, 'source');
  const items = project.ui.customPages[0].components, iconCopy = items.find(c => c.parentId === buttonCopy)!;
  assert.notEqual(iconCopy.id, icon.id); assert.equal(iconCopy.assetId, icon.assetId);
  const [event, callback] = uiClickHandlers(project, 'source', buttonCopy);
  assert.equal(event.source, 'event'); assert.equal(callback.graphId, shared.id);
  const edited = project.blueprints.find(item => item.id === graph.id)!;
  const play = edited.nodes.find(node => node.id === edited.links.find(link => link.fromNodeId === event.nodeId)!.toNodeId)!;
  const copiedClip = project.ui.animations!.find(item => item.id === play.properties.animationId)!;
  assert.notEqual(copiedClip.id, clip.id); assert.equal(copiedClip.tracks[0].componentId, iconCopy.id);
  assert.notEqual(copiedClip.tracks[0].keys[0].id, clip.tracks[0].keys[0].id);
  const copyWrite = edited.nodes.find(node => node.id === edited.links.find(link => link.fromNodeId === play.id)!.toNodeId)!;
  const literal = edited.nodes.find(node => node.id === edited.links.find(link => link.toNodeId === copyWrite.id && link.toPinId === 'componentId')!.fromNodeId)!;
  assert.equal(literal.properties.value, labelCopy); assert.equal(copyWrite.properties.value, icon.id);
  assert.deepEqual(uiAnimationClipProblems(project, copiedClip), []);
  const reopened = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.deepEqual(uiClickHandlers(reopened, 'source', buttonCopy), [event, callback]);
  assert.deepEqual(uiClickHandlers(project, 'source', button.id).map(handler => handler.source), ['event', 'callback']);
});

test('cross-page paste preflights external component and page variable dependencies without losing originals or partially creating clips', () => {
  const { project, graph, button, label, target } = fixture();
  const before = structuredClone(project), cut = captureUiSelection(project, 'source', [button.id], { cut: true });
  assert.throws(() => pasteUiSelection(project, cut, 'target'), /一[并起]选择|一起选中/);
  assert.deepEqual(project, before);
  target.type = 'getVariable'; target.properties = { scope: 'page', variableId: 'page_var', pageId: 'source' }; target.pins[0].dataType = 'string';
  project.ui.pageVariables = { source: [{ id: 'page_var', name: '源页变量', type: 'string', initial: '' }] };
  graph.links.find(link => link.fromNodeId === target.id)!.toPinId = 'value';
  const after = structuredClone(project);
  assert.throws(() => pasteUiSelection(project, captureUiSelection(project, 'source', [button.id, label.id]), 'target'), /原页面的变量/);
  assert.deepEqual(project, after);
});

test('cross-page cut moves current data, keeps component and animation identities, and the move fits a single history transaction', () => {
  const { project, shared, clip, button, icon, label } = fixture();
  const cut = captureUiSelection(project, 'source', [button.id, label.id], { cut: true });
  button.text = '剪切之后的新标题';
  const next = mutateProject(project, draft => { assert.deepEqual(pasteUiSelection(draft, cut, 'target'), [button.id, label.id]); });
  assert.equal(project.ui.customPages[0].components.length, 3); assert.equal(project.ui.customPages[1].components.length, 0);
  const reopened = projectSchema.parse(JSON.parse(JSON.stringify(next)));
  assert.equal(reopened.ui.customPages[0].components.length, 0);
  assert.equal(reopened.ui.customPages[1].components.find(item => item.id === button.id)?.text, button.text);
  const handlers = uiClickHandlers(reopened, 'target', button.id);
  assert.equal(handlers.length, 2); assert.equal(handlers[1].graphId, shared.id);
  assert.equal(uiClickHandlers(reopened, 'source', button.id).length, 0);
  assert.equal(reopened.ui.animations!.length, 1); assert.equal(reopened.ui.animations![0].id, clip.id);
  assert.equal(reopened.ui.animations![0].pageId, 'target'); assert.equal(reopened.ui.animations![0].tracks[0].componentId, icon.id);
});

for (const owner of ['base', 'parent'] as const) test(`cross-page cut protects a ${owner} confirmation window referenced by a descendant scheme`, () => {
  const project = createProject();
  project.ui.instances = [
    { id: 'parent', name: '父方案', components: [] },
    { id: 'child', name: '子方案', baseUiId: 'parent', components: [] },
    { id: 'descendant', name: '末级方案', baseUiId: 'child', components: [] },
  ];
  if (owner === 'parent') project.ui.activeInstanceId = owner;
  const sourcePage = 'ui:messageBox', targetPage = 'ui:main';
  const window = insertUiObject(project, sourcePage), descendant = project.ui.instances[2];
  descendant.pages = { messageBox: { dialogMotion: { preset: 'scale', duration: .2, windowId: window.id } } };
  const cut = captureUiSelection(project, sourcePage, [window.id], { cut: true }), before = structuredClone(project);
  assert.throws(() => pasteUiSelection(project, cut, targetPage), /末级方案.*进出场动效仍引用所选窗口/);
  assert.deepEqual(project, before);
  const [copiedId] = pasteUiSelection(project, captureUiSelection(project, sourcePage, [window.id]), targetPage);
  assert.notEqual(copiedId, window.id);
  assert.equal(descendant.pages.messageBox?.dialogMotion?.windowId, window.id);
  delete descendant.pages;
  assert.deepEqual(pasteUiSelection(project, cut, targetPage), [window.id]);
  assert.equal(effectiveUiComponents(project.ui).find(component => component.id === window.id)?.page, 'main');
});

test('a shared callback hard-coded to the original icon explains the conflict before duplicating anything', () => {
  const { project, shared, icon, button } = fixture();
  const hide = blueprintNodeDefaults('setUiProperty'); hide.properties = { componentId: icon.id, property: 'visible', value: false };
  shared.nodes.push(hide); connectBlueprintPins(shared, shared.nodes[0].id, 'exec', hide.id, 'exec_in');
  const before = structuredClone(project);
  assert.throws(() => pasteUiSelection(project, captureUiSelection(project, 'source', [button.id]), 'source'), /共用回调.*原控件/);
  assert.deepEqual(project, before);
});

test('duplicating just a template part produces an ordinary child, while the group preserves the part role', () => {
  const { project, button, icon } = fixture();
  project.schemaVersion = 2; button.template = { kind: 'imageButton' }; icon.templatePart = 'icon';
  const [part] = pasteUiSelection(project, captureUiSelection(project, 'source', [icon.id], { detach: false }), 'source');
  assert.equal(project.ui.customPages[0].components.find(c => c.id === part)!.templatePart, undefined);
  const [copy] = pasteUiSelection(project, captureUiSelection(project, 'source', [button.id]), 'source');
  assert.equal(project.ui.customPages[0].components.filter(c => c.parentId === copy && c.templatePart === 'icon').length, 1);
});

test('a title cut or copied to the page root keeps its appearance but stops following the old row', () => {
  const project = createProject('独立标题'), page = 'ui:preferences';
  const row = insertUiTemplate(project, page, 'volumeRow'), title = readUiTemplate(project, page, row.id)!.title!;
  const initial = structuredClone(project), copy = captureUiSelection(project, page, [title.id]);
  const cut = captureUiSelection(project, page, [title.id], { cut: true });
  assert.deepEqual(project, initial);
  const [copyId] = pasteUiSelection(project, copy, page);
  const copied = project.ui.components.find(c => c.id === copyId)!;
  assert.notEqual(copyId, title.id); assert.equal(copied.parentId, undefined); assert.equal(copied.templatePart, undefined);
  assert.equal(copied.templateFontSize, undefined); assert.equal(copied.style?.fontSize, title.style?.fontSize);
  assert.equal(readUiTemplate(project, page, row.id)?.title?.id, title.id);
  setUiSharedTemplateFontSize(project, 'volumeRow', 32);
  const moved = mutateProject(project, draft => { assert.deepEqual(pasteUiSelection(draft, cut, page), [title.id]); });
  assert.equal(readUiTemplate(project, page, row.id)?.title?.id, title.id);
  assert.equal(readUiTemplate(moved, page, row.id)?.title, undefined);
  setUiSharedTemplateFontSize(moved, 'volumeRow', 44);
  const standalone = projectSchema.parse(JSON.parse(JSON.stringify(moved))).ui.components.find(c => c.id === title.id)!;
  assert.equal(standalone.parentId, undefined); assert.equal(standalone.templatePart, undefined); assert.equal(standalone.templateFontSize, undefined);
  assert.equal(standalone.style?.fontSize, 32); assert.equal(standalone.text, title.text);
});

test('a cut icon keeps its animation on the same page; external playback blocks a cross-page move before the source is touched', () => {
  const { project, button, icon, clip, click } = fixture();
  project.schemaVersion = 2; button.template = { kind: 'imageButton' }; icon.templatePart = 'icon';
  const before = structuredClone(project), cut = captureUiSelection(project, 'source', [icon.id], { cut: true });
  assert.throws(() => pasteUiSelection(project, cut, 'target'), /页面事件.*还在使用/);
  assert.deepEqual(project, before);
  assert.deepEqual(pasteUiSelection(project, cut, 'source'), [icon.id]);
  const moved = project.ui.customPages[0].components.find(c => c.id === icon.id)!;
  assert.equal(moved.parentId, undefined); assert.equal(moved.templatePart, undefined); assert.equal(moved.assetId, icon.assetId);
  assert.equal(project.ui.animations![0].id, clip.id); assert.deepEqual(uiAnimationClipProblems(project, project.ui.animations![0]), []);
  assert.equal(uiClickHandlers(project, 'source', button.id)[0].nodeId, click.id);
});

test('sorting siblings keeps their roles; reparenting a part into another template preserves its own original part', () => {
  const project = createProject('部件换父'), page = 'ui:preferences';
  const a = insertUiTemplate(project, page, 'volumeRow'), b = insertUiTemplate(project, page, 'volumeRow');
  const { title, slider } = readUiTemplate(project, page, a.id)!;
  const other = readUiTemplate(project, page, b.id)!.title!, objects = project.ui.components;
  const sameParent = reparentUiComponent(objects, title!.id, a.id, project);
  Object.assign(title!, sameParent);
  for (const { id, change } of reorderUiList(objects, title!.id, slider!.id, 'before', project)) Object.assign(objects.find(c => c.id === id)!, change);
  assert.equal(title!.templatePart, 'title'); assert.equal(title!.templateFontSize, 24);
  for (const { id, change } of reorderUiList(objects, title!.id, other.id, 'after', project)) Object.assign(objects.find(c => c.id === id)!, change);
  assert.equal(title!.parentId, b.id); assert.equal(title!.templatePart, undefined); assert.equal(title!.templateFontSize, undefined);
  assert.equal(readUiTemplate(project, page, a.id)?.title, undefined);
  assert.equal(readUiTemplate(project, page, b.id)?.title?.id, other.id);
  assert.deepEqual(readUiTemplate(project, page, b.id)?.problems, []);
});

test('pasting a following title uses the latest shared size, including after undoing the insertion into an older-format project', () => {
  const project = createProject('剪贴中的模板');
  const earlier = structuredClone(project);
  const root = insertUiTemplate(project, 'ui:preferences', 'volumeRow');
  const source = captureUiSelection(project, 'ui:preferences', [root.id]);
  setUiSharedTemplateFontSize(project, 'volumeRow', 36);
  const [copy] = pasteUiSelection(project, source, 'ui:preferences');
  assert.equal(readUiTemplate(project, 'ui:preferences', copy)?.fontSize, 36);
  assert.equal(readUiTemplate(project, 'ui:preferences', copy)?.fontMode, 'shared');
  const [first] = pasteUiSelection(earlier, source, 'ui:preferences');
  assert.equal(earlier.schemaVersion, 2); assert.equal(readUiTemplate(earlier, 'ui:preferences', first)?.fontMode, 'shared');
});

test('existing automatic parameter-link graphs keep working and remain editable on an independently copied control', () => {
  const { project, label } = fixture();
  project.variables.push({ id: 'opacity_var', name: '淡入值', type: 'number', initial: .5, persistent: false });
  const binding = createUiParameterBinding(project, label.id, 'opacity', 'opacity_var', 'source');
  const [copy] = pasteUiSelection(project, captureUiSelection(project, 'source', [label.id]), 'target');
  const copiedBinding = listUiParameterBindings(project, copy, 'target').find(item => item.variableId === 'opacity_var');
  assert.equal(copiedBinding?.managed, true); assert.notEqual(copiedBinding?.graphId, binding.id);
  assert.equal(listUiParameterBindings(project, label.id, 'source').find(item => item.graphId === binding.id)?.managed, true);
});

function scriptedControls() {
  const project = createProject('组件实例复制'), graph = createBlueprintGraph('function', '设置标题');
  const source = 'function caption(target: component, value: string): void { setText(target, value); }';
  graph.nodes = []; graph.links = []; graph.script = { language: 'vns-ts', version: 2, source }; Object.assign(graph, behaviorScriptPins(compileBehaviorScript(source, { version: 2 })));
  graph.componentDefinition = { version: 2, fields: { target: { type: 'component', targetKind: 'text' } }, capabilities: { objects: [{ fieldId: 'target', access: 'write' }] } };
  project.blueprints = [graph]; project.schemaVersion = 23;
  const button: UiComponent = { id: 'script_button', kind: 'button', page: 'custom', text: '更新', x: 0, y: 0, width: .2, height: .1,
    scriptBehaviors: [{ id: 'caption_behavior', graphId: graph.id, definition: true, version: 2, event: 'click', inputs: { target: { source: 'component', componentId: 'script_label' }, value: { source: 'constant', value: 'script_label' } } }] };
  const label: UiComponent = { id: 'script_label', kind: 'text', page: 'custom', text: '原文字', x: .3, y: 0, width: .2, height: .1 };
  project.ui.customPages = [{ id: 'source', name: '来源', modal: true, components: [button, label] }, { id: 'target', name: '目标', modal: true, components: [] }];
  return { project, graph, button, label };
}

test('ordinary control copies remap attached behaviors and component arguments without rewriting literal text', () => {
  for (const pageId of ['source', 'target']) {
    const { project, graph, button, label } = scriptedControls();
    const [buttonId, labelId] = pasteUiSelection(project, captureUiSelection(project, 'source', [button.id, label.id]), pageId);
    const page = project.ui.customPages.find(page => page.id === pageId)!, copy = page.components.find(component => component.id === buttonId)!;
    const behavior = copy.scriptBehaviors![0];
    assert.notEqual(behavior.id, button.scriptBehaviors![0].id); assert.equal(behavior.graphId, graph.id);
    assert.deepEqual(behavior.inputs.target, { source: 'component', componentId: labelId }); assert.deepEqual(behavior.inputs.value, { source: 'constant', value: label.id });
    const result = previewUiLogic(project, page.components, pageId, {}, [{ kind: 'click', componentId: buttonId }], { timed: true });
    assert.equal(result.incomplete, false); assert.equal(result.components.find(item => item.component.id === labelId)?.component.text, label.id);
    assert.equal(project.ui.customPages[0].components.find(component => component.id === label.id)?.text, '原文字');
    if (pageId === 'source') assert.equal(result.components.find(item => item.component.id === label.id)?.component.text, '原文字');
    projectSchema.parse(project);
  }
});

test('ordinary behavior cuts keep identities and cross-page missing or incoming targets reject atomically', () => {
  const { project, button, label } = scriptedControls(), before = structuredClone(project);
  assert.throws(() => pasteUiSelection(project, captureUiSelection(project, 'source', [button.id]), 'target'), /组件.*一并选择/);
  assert.deepEqual(project, before);
  assert.throws(() => pasteUiSelection(project, captureUiSelection(project, 'source', [label.id], { cut: true }), 'target'), /组件.*还在使用/);
  assert.deepEqual(project, before);
  pasteUiSelection(project, captureUiSelection(project, 'source', [button.id, label.id], { cut: true }), 'target');
  const moved = project.ui.customPages[1].components.find(component => component.id === button.id)!;
  assert.equal(moved.scriptBehaviors![0].id, 'caption_behavior'); assert.deepEqual(moved.scriptBehaviors![0].inputs.target, { source: 'component', componentId: label.id });
  assert.equal(project.ui.customPages[0].components.length, 0);
});

test('copying an object with page music to another page preserves the settings but cannot add a second source', () => {
  const project = createProject('复制页面音乐');
  project.ui.customPages = [
    { id: 'source', name: '来源', modal: true, components: [] },
    { id: 'target', name: '目标', modal: true, components: [] },
  ];
  project.assets = [{ id: 'page_music', kind: 'audio', name: '页面曲', path: 'assets/page.ogg' }];
  const root = insertUiObject(project, 'source', undefined, { name: '音乐对象' });
  const media = addUiAudioSource(project, 'source', root.id);
  Object.assign(media.audioSource!, { assetId: 'page_music', volume: .6, fadeOut: .7 });
  const clipboard = captureUiSelection(project, 'source', [root.id]);
  const [samePageCopy] = pasteUiSelection(project, clipboard, 'source');
  assert.notEqual(samePageCopy, root.id);
  const [copyId] = pasteUiSelection(project, clipboard, 'target');
  const copy = project.ui.customPages[1].components.find(component => component.objectId === copyId)!;
  assert.notEqual(copy.id, media.id);
  assert.deepEqual(copy.audioSource, media.audioSource);
  const [another] = pasteUiSelection(project, clipboard, 'target');
  assert.notEqual(another, copyId);
  assert.deepEqual(pasteUiSelection(project, captureUiSelection(project, 'source', [root.id], { cut: true }), 'source'), [root.id]);
  assert.ok(project.ui.customPages[0].components.some(component => component.id === media.id));
  projectSchema.parse(project);
});

test('pasting audio into the base scheme also checks the affected derived schemes', () => {
  const project = createProject('继承方案音乐');
  const main = insertUiObject(project, 'ui:main', undefined, { name: '主菜单音乐' });
  addUiAudioSource(project, 'ui:main', main.id);
  project.ui.instances = [{ id: 'child_scheme', name: '派生方案', components: [] }];
  project.ui.activeInstanceId = 'child_scheme';
  const options = insertUiObject(project, 'ui:preferences', undefined, { name: '设置音乐' });
  const local = addUiAudioSource(project, 'ui:preferences', options.id);
  project.ui.activeInstanceId = undefined;
  const clipboard = captureUiSelection(project, 'ui:main', [main.id]);
  const [copied] = pasteUiSelection(project, clipboard, 'ui:preferences');
  assert.ok(project.ui.components.some(component => component.objectId === copied && component.audioSource));
  assert.ok(project.ui.instances[0].components.some(component => component.id === local.id));
});

test('duplicating a prefab instance with a page music component is atomic and works on a free page', () => {
  const project = createProject('复制页面音乐实例'), pageId = 'ui:main';
  const source = insertUiObject(project, pageId, undefined, { name: '音乐对象' });
  addUiAudioSource(project, pageId, source.id);
  const prefab = createUiPrefab(project, pageId, [source.id], '音乐预制体');
  const root = instantiateUiPrefab(project, prefab.id, 'ui:preferences', {});
  const clipboard = captureUiSelection(project, 'ui:preferences', [root], { detach: false });
  assert.equal(clipboard.prefabInstances?.length, 1);
  const [samePageCopy] = pasteUiSelection(project, clipboard, 'ui:preferences');
  assert.notEqual(samePageCopy, root);
  const before = structuredClone(project);
  const next = mutateProject(project, draft => { pasteUiSelection(draft, clipboard, 'ui:save'); });
  assert.deepEqual(project, before);
  const copy = next.ui.prefabInstances!.find(instance => instance.pageId === 'ui:save')!;
  assert.notEqual(copy.rootId, root);
  const audio = next.ui.components.find(component => component.objectId === copy.rootId && component.audioSource)!;
  assert.ok(audio?.audioSource);
});

function indicatorClipboardFixture() {
  const project = createProject('复制对白继续提示'), pageId = 'ui:say';
  project.assets = [{ id: 'next_image', kind: 'image', name: '继续图标', path: 'assets/next.png', width: 24, height: 12 }];
  project.ui.components = [];
  project.ui.instances = [{ id: 'source_scheme', name: '来源方案', components: [] }, { id: 'target_scheme', name: '目标方案', components: [] }];
  project.ui.activeInstanceId = 'source_scheme';
  const words = insertUiObject(project, pageId, 'text', { name: '台词文字' });
  const text = effectiveUiComponents(project.ui).find(component => component.objectId === words.id)!;
  const cueOwner = insertUiObject(project, pageId, undefined, { name: '对白逻辑' });
  const cue = addUiObjectPageMedia(project, pageId, cueOwner.id, 'indicator');
  Object.assign(cue.dialogueIndicator!, { targetId: text.id, assetId: 'next_image', width: 29 });
  return { project, pageId, words, text, cueOwner, cue };
}

test('pasting a cue and its text into a different scheme remaps both routes, while duplicating it in place rejects atomically', () => {
  const { project, pageId, words, text, cueOwner, cue } = indicatorClipboardFixture();
  cueOwner.controller = { version: 1, routes: [{ kind: 'text', binding: 'dialogue', targetId: text.id }] };
  const selection = [cueOwner.id, words.id];
  const before = structuredClone(project);
  assert.throws(() => pasteUiSelection(project, captureUiSelection(project, pageId, selection, { detach: false }), pageId), /同一页面只能有一个对白继续提示组件/);
  assert.deepEqual(project, before);
  const clipboard = captureUiSelection(project, pageId, selection);
  project.ui.activeInstanceId = 'target_scheme';
  const ids = pasteUiSelection(project, clipboard, pageId);
  const peers = effectiveUiComponents(project.ui), cueCopy = peers.find(component => component.dialogueIndicator)!;
  const textCopy = peers.find(component => component.kind === 'text')!;
  assert.ok(ids.includes(cueCopy.objectId!) && ids.includes(textCopy.objectId!));
  assert.notEqual(textCopy.id, text.id);
  assert.notEqual(cueCopy.id, cue.id);
  assert.equal(cue.dialogueIndicator!.targetId, text.id);
  assert.deepEqual(cueCopy.dialogueIndicator, { ...cue.dialogueIndicator, targetId: textCopy.id });
  assert.equal(peers.find(component => component.id === cueCopy.objectId)?.controller?.routes[0]?.targetId, textCopy.id);
  assert.equal(dialogueIndicatorSetting(project, textCopy.id).assetId, 'next_image');
  projectSchema.parse(project);
});

test('a missing text selection rejects atomically while a complete dialogue group can move to another page', () => {
  const { project, pageId, words, cueOwner } = indicatorClipboardFixture();
  const cueOnly = captureUiSelection(project, pageId, [cueOwner.id]);
  const withWords = captureUiSelection(project, pageId, [cueOwner.id, words.id]);
  const movingWords = captureUiSelection(project, pageId, [words.id], { cut: true });
  const before = structuredClone(project);
  assert.throws(() => pasteUiSelection(project, movingWords, 'ui:main'), /对白继续提示.*还在使用所选文字组件/);
  assert.deepEqual(project, before);
  const inserted = pasteUiSelection(project, withWords, 'ui:main');
  assert.ok(inserted.length > 0);
  project.ui.activeInstanceId = 'target_scheme';
  const switched = structuredClone(project);
  assert.throws(() => pasteUiSelection(project, cueOnly, pageId), /请一并选择该文字的所属对象/);
  assert.deepEqual(project, switched);
});
