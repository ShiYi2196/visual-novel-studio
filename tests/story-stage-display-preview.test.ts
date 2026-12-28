import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createProject, type Project, type UiComponent } from '../src/core/model';
import { uiStageDisplayProjectFormat } from '../src/core/project-format';
import { createVisualObject } from '../src/core/visual-object';

type Renderer = typeof import('../src/renderer/StoryPreview') & typeof import('../src/renderer/DialoguePreview') & typeof import('../src/renderer/VisualObjectPreview');
type DialogueProps = ComponentProps<Renderer['DialoguePreview']>;
let rendererPromise: Promise<Renderer> | undefined;
function renderer() {
  return rendererPromise ??= build({ stdin: { contents: "export { TextPreview } from './StoryPreview'; export { DialoguePreview } from './DialoguePreview'; export { VisualObjectPreview } from './VisualObjectPreview';", resolveDir: fileURLToPath(new URL('../src/renderer/', import.meta.url)) },
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', loader: { '.css': 'empty' }, logLevel: 'silent' }).then(result => {
    const module = { exports: {} as Renderer };
    new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
    return module.exports;
  });
}

function fixture() {
  const project = createProject('对白接收端');
  project.schemaVersion = uiStageDisplayProjectFormat;
  const panel = { page: 'say', kind: 'panel', x: 0, y: 0, width: 1, height: 1, text: '' } as const;
  const owner: UiComponent = { ...panel, id: 'owner', objectRoot: true, controller: { version: 1, routes: [{ kind: 'stageDisplay', targetId: 'target' }] } };
  const frame: UiComponent = { ...panel, id: 'frame', objectRoot: true, width: .5, height: .75 };
  const target: UiComponent = { ...panel, id: 'target', name: '画面', objectId: frame.id, stageDisplay: { version: 1, fit: 'cover' } };
  const spare: UiComponent = { ...target, id: 'same_name' };
  project.ui.pages = { say: { layout: 'custom' } };
  project.ui.components = [owner, frame, spare, target];
  return { project, owner, frame, target, spare };
}

const assetUrl = (id?: string) => id && `/fixture/${id}`;
test('剧情结构保留切换入口但不渲染舞台', async () => {
  const { TextPreview } = await renderer();
  const { project } = fixture();
  const props = { project, source: '', sourceMap: [], assetUrl, headerActions: createElement('button', {}, '画面或结构') };
  const structure = renderToStaticMarkup(createElement(TextPreview, { ...props, alternateContent: createElement('p', {}, '结构内容') }));
  assert.match(structure, /data-preview-phase="structure"/);
  assert.match(structure, /画面或结构.*结构内容/);
  assert.doesNotMatch(structure, /text-live-preview|preview-stage-frame|preview-stage-tools/);
});

test('明确选择段落但未选择具体行时从首句预览', async () => {
  const { TextPreview } = await renderer();
  const project = createProject('段落预览');
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines[0].text = '这是段落的首句。';
  const markup = renderToStaticMarkup(createElement(TextPreview, { project, source: '', sourceMap: [], assetUrl, selection: { nodeId: passage.id, lineId: '' } }));
  assert.ok(markup.includes(`data-preview-key="${passage.id}/${passage.lines[0].id}"`));
});

async function dialogue(project: Project, props: Partial<DialogueProps> = {}) {
  const { DialoguePreview } = await renderer();
  const calls: boolean[] = [];
  const markup = renderToStaticMarkup(createElement(DialoguePreview, { project, text: '台词', assetUrl, ...props, renderStage: routed => {
    calls.push(routed);
    return createElement('i', { 'data-scene': 'only' });
  } }));
  return { markup, calls };
}

test('Godot 接手后保留对白接收端和画面文字排版，停止隐藏的逐字动画', async () => {
  const { project } = fixture();
  const props: DialogueProps = { project, assetUrl, text: '台词', speaker: '船长', interactionOnly: true, look: { loop: 'wave' }, reveal: .1 };
  const spoken = await dialogue(project, props);
  assert.deepEqual(spoken.calls, [true]);
  assert.match(spoken.markup, /船长 .*台词/);
  assert.doesNotMatch(spoken.markup, /styled-char|data-text-loop/);
  const screen = await dialogue(project, { ...props, look: { placement: 'screen', loop: 'wave' }, onPlaceText: () => {},
    marks: { spans: [{ start: 0, end: 1, style: { sizeScale: 2, loop: 'shake' } }] } });
  assert.deepEqual(screen.calls, [false]);
  assert.match(screen.markup, /is-draggable/);
  assert.match(screen.markup, /font-size:2em[^>]*>台/);
  assert.doesNotMatch(screen.markup, /styled-char-loop|data-text-loop/);
  const fallback = await dialogue(createProject('本地对白'), { look: props.look });
  assert.match(fallback.markup, /class="styled-char-loop" data-text-loop="wave"/);
});

test('Godot 接手后仅编辑框和播放中的视频声音需要对象图层', async () => {
  const { VisualObjectPreview } = await renderer();
  type Props = ComponentProps<typeof VisualObjectPreview>;
  const project = createProject('媒体预览');
  const image = createVisualObject('image', 'clouds');
  const movie = createVisualObject('video', 'waves');
  const requested: (string | undefined)[] = [];
  const render = (object: Props['object'], props: Partial<Props> = {}) => renderToStaticMarkup(createElement(VisualObjectPreview, {
    project, object, interactionOnly: true, elapsed: .4, playing: false, assetUrl: id => { requested.push(id); return assetUrl(id); }, ...props,
  }));
  const editing = { selected: () => false, select: () => {}, move: () => {} };
  assert.equal(render(image), '');
  assert.equal(render(image, { playing: true, editing: { ...editing, canSelect: () => false } }), '');
  assert.equal(render(movie), '');
  assert.equal(render({ ...movie, muted: true }, { playing: true }), '');
  const editable = render({ ...image, maskAssetId: 'mask' }, { editing });
  assert.match(editable, /data-visual-handle=/);
  assert.doesNotMatch(editable, /<image|<mask/);
  assert.deepEqual(requested, []);
  const group = { ...createVisualObject('group'), children: [image, movie] };
  assert.match(render(group, { playing: true }), /<video/);
  assert.deepEqual(requested, ['waves']);
  const frame: Props['frame'] = { object: image, elapsed: .4,
    blend: { previous: { object: movie, elapsed: 1 }, elapsed: .4, rule: { mode: 'dissolve', duration: 1 } } };
  assert.equal(render(image, { frame }), '');
  assert.match(render(image, { frame, playing: true }), /<video/);
  assert.deepEqual(requested, ['waves', 'waves']);
  assert.ok(render(image, { interactionOnly: false }).includes('<image href="/fixture/clouds"'));
  assert.match(render(movie, { interactionOnly: false }), /<video/);
});

test('dialogue paints one sampled stage on the wired attachment, using local size rather than the rotated bounding box', async () => {
  const { project, frame, target } = fixture();
  frame.layout = { version: 1, rotation: 32, scaleX: -.8, scaleY: 1.2, pivotX: .5, pivotY: .5 };
  frame.x = .5; frame.y = .5;
  project.ui.pages!.say!.stageViewport = { x: .05, y: .1, width: .3, height: .35, fit: 'contain' };
  project.variables.push({ id: 'shown', name: '显示', type: 'boolean', initial: true, persistent: false });
  target.propertyControls = { visible: { mode: 'follow', parameterId: 'shown' } };
  let result = await dialogue(project);
  assert.deepEqual(result.calls, [true]);
  assert.match(result.markup, /data-preview-component-id="target"[^>]*><div data-stage-display-surface="target" data-stage-display-fit="cover"[^>]*><div[^>]*width:150%;height:100%[^>]*><i data-scene="only"/);
  assert.doesNotMatch(result.markup, /data-stage-display-surface="same_name"/);
  target.stageDisplay!.fit = 'contain';
  result = await dialogue(project);
  assert.deepEqual(result.calls, [true]);
  assert.match(result.markup, /data-stage-display-fit="contain"[^>]*><div[^>]*width:100%;height:66\.6\d*%/);
});

test('hiding the receiver, hiding its owner, and clipping its whole ancestor suppress the scene without falling back', async () => {
  const { project, frame, target } = fixture();
  project.variables.push({ id: 'visible', name: '窗口可见', type: 'boolean', initial: false, persistent: false });
  target.propertyControls = { visible: { mode: 'follow', parameterId: 'visible' } };
  assert.deepEqual((await dialogue(project)).calls, []);
  delete target.propertyControls;
  frame.visibleWhen = { kind: 'compare', variableId: 'visible', operator: 'eq', value: true };
  assert.deepEqual((await dialogue(project)).calls, []);
  delete frame.visibleWhen;
  frame.style = { opacity: 0 };
  assert.deepEqual((await dialogue(project)).calls, []);
  delete frame.style;
  frame.width = 0;
  assert.deepEqual((await dialogue(project)).calls, []);
  frame.width = 1; frame.x = 2;
  const mask: UiComponent = { ...frame, id: 'mask', x: 0, width: .5, layout: { version: 1, clip: true } };
  frame.parentId = mask.id; project.ui.components.push(mask);
  assert.deepEqual((await dialogue(project)).calls, []);
  frame.x = .25;
  const partial = await dialogue(project);
  assert.deepEqual(partial.calls, [true]);
  assert.match(partial.markup, /data-preview-component-id="target"[^>]*clip-path:polygon\(/);
});

test('only a live dialogue page can claim the scene; detached, disabled and screen-text pages retain the legacy stage', async () => {
  const { project, owner } = fixture();
  const screen = await dialogue(project, { look: { placement: 'screen' } });
  assert.deepEqual(screen.calls, [false]);
  assert.doesNotMatch(screen.markup, /data-stage-display-surface|data-preview-component-id/);
  assert.ok(screen.markup.indexOf('data-scene="only"') < screen.markup.indexOf('class="ui-dialogue-preview'));
  assert.deepEqual((await dialogue(project, { stagePageActive: false })).calls, [false]);
  project.ui.disabledPages = ['say'];
  const disabled = await dialogue(project);
  assert.deepEqual(disabled.calls, [false]);
  assert.match(disabled.markup, /ui-dialogue-native-window/);
  delete project.ui.disabledPages;
  owner.controller!.routes = [];
  const unwired = await dialogue(project);
  assert.deepEqual(unwired.calls, [false]);
  assert.doesNotMatch(unwired.markup, /data-stage-display-surface/);
});

test('the story player mounts one actual scene, leaves dialogue off the standalone stage and preserves the inherited legacy viewport', async () => {
  const { project, owner } = fixture(), { TextPreview } = await renderer();
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  project.assets.push({ id: 'bg', name: '背景', kind: 'image', path: 'bg.png' }, { id: 'video', name: '电影', kind: 'video', path: 'video.webm' });
  const movie = { ...createVisualObject('video', 'video'), loop: true, persistent: true };
  passage.lines = [{ id: 'spoken', text: '先显示台词', actions: [{ kind: 'background', assetId: 'bg', transition: 'none' }, movie] },
    { id: 'silent', text: '', silent: true, actions: [{ kind: 'pause', seconds: 1 }] }, { id: 'hidden', text: '隐藏界面', actions: [{ kind: 'hideInterface' }] }];
  project.ui.pages!.say!.stageViewport = { x: .125, y: .25, width: .5, height: .5, fit: 'contain' };
  const render = (lineId: string) => renderToStaticMarkup(createElement(TextPreview, { project, assetUrl, source: '', sourceMap: [], selection: { nodeId: passage.id, lineId } }));
  const spoken = render('spoken');
  assert.match(spoken, /data-stage-display-surface="target"/);
  assert.ok(spoken.indexOf('data-stage-display-surface="target"') < spoken.indexOf('class="text-stage-background"'));
  assert.equal((spoken.match(/class="preview-scene-layers"/g) ?? []).length, 1);
  assert.equal((spoken.match(/<video\b/g) ?? []).length, 1);
  assert.doesNotMatch(spoken, /left:12\.5%;top:25%;width:50%;height:50%/);
  for (const lineId of ['silent', 'hidden']) {
    const fallback = render(lineId);
    assert.doesNotMatch(fallback, /data-stage-display-surface|ui-dialogue-preview/);
    assert.equal((fallback.match(/class="preview-scene-layers"/g) ?? []).length, 1);
    assert.match(fallback, /left:12\.5%;top:25%;width:50%;height:50%/);
  }
  owner.controller!.routes = [];
  const old = render('spoken');
  assert.doesNotMatch(old, /data-stage-display-surface/);
  assert.match(old, /left:12\.5%;top:25%;width:50%;height:50%/);
  assert.equal((old.match(/<video\b/g) ?? []).length, 1);
});

test('an interactive node and a chapter title do not embed the dialogue receiver or recurse into their own preview', async () => {
  const { project } = fixture(), { TextPreview } = await renderer();
  project.nodes.push({ kind: 'interaction', id: 'hotspot', sceneId: project.scenes[0].id, x: 0, y: 0, name: '交互', prompt: '', showHints: true, timeoutSeconds: 0,
    hotspots: [{ id: 'area', name: '选择区域', x: .2, y: .2, width: .5, height: .5 }] },
  { kind: 'chapterTitle', id: 'chapter', name: '章节', x: 0, y: 0, sceneId: project.scenes[0].id, title: '标题', subtitle: '', effect: 'none', duration: 1 });
  for (const [nodeId, marker] of [['hotspot', 'preview-interaction-stage'], ['chapter', 'chapter-story-stage']]) {
    const markup = renderToStaticMarkup(createElement(TextPreview, { project, assetUrl, source: '', sourceMap: [], nodeSelection: nodeId, commit: () => assert.fail('preview must not modify a story') }));
    assert.ok(markup.includes(marker));
    assert.doesNotMatch(markup, /data-stage-display-surface|ui-dialogue-preview/);
  }
});
