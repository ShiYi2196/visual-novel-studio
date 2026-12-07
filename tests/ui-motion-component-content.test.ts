import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createProject, type UiComponent } from '../src/core/model';
import { prepareUiPageMotion } from '../src/core/ui-animation-page-sampler';
import { saveSlotLayout } from '../src/core/ui-collection-layout';

type Renderer = typeof import('../src/renderer/UiMotionComponentContent');
type Scene = ReturnType<Renderer['prepareUiMotionPageContent']>;
let loading: Promise<Renderer> | undefined;
function renderer() {
  return loading ??= build({ entryPoints: [fileURLToPath(new URL('../src/renderer/UiMotionComponentContent.tsx', import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react', 'react/*', 'react-dom', 'react-dom/*'], loader: { '.css': 'empty' }, logLevel: 'silent' }).then(result => {
    const module = { exports: {} as Renderer };
    new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
    return module.exports;
  });
}

function part(id: string, page: UiComponent['page'], kind: UiComponent['kind'], fields?: Partial<UiComponent>): UiComponent {
  return { id, page, kind, x: 0, y: 0, width: 1, height: .25, text: '', ...fields };
}

function content(api: Renderer, scene: Scene, id: string, tracks: Parameters<typeof prepareUiPageMotion>[1] = [], time = 0) {
  const row = prepareUiPageMotion(scene.components, tracks, scene.options).sample(time).find(row => row.component.id === id)!;
  const urls: string[] = [];
  const html = renderToStaticMarkup(createElement(api.UiMotionComponentContent, { project: scene.pageProject, component: row.component, geometry: row.geometry, state: row.state, scale: 1,
    bindings: scene.bindings, theme: scene.theme, assetUrl: id => { if (id) urls.push(id); return id ? `/media/${id}` : undefined; } }));
  return { row, html, urls };
}

test('动画内容按目标方案投影控制器、正文、素材与皮肤，不改变编辑中的方案', async () => {
  const api = await renderer(), project = createProject('画布示例');
  const line = project.nodes.find(node => node.kind === 'passage')!;
  line.lines[0].text = '河面泛起一道银光。';
  project.assets = [{ id: 'art', kind: 'image', name: '配图', path: 'art.png' }, { id: 'skin', kind: 'image', name: '底图', path: 'skin.png' }];
  project.variables = [{ id: 'art_param', name: '当前图', type: 'asset', assetKind: 'image', initial: 'art', persistent: false }];
  const text = part('body', 'say', 'text', { text: '原始占位' });
  project.ui.components = [text, part('picture', 'say', 'image'), part('button', 'say', 'button', { skin: { idle: 'skin' }, text: '继续' }),
    part('logic', 'say', 'panel', { objectRoot: true, controller: { version: 1, routes: [{ kind: 'text', targetId: text.id, binding: 'dialogue' }, { kind: 'display', property: 'asset', parameterId: 'art_param', targetId: 'picture' }] } })];
  project.ui.pages = { say: { appearance: { fontSize: 23 } } };
  project.ui.instances = [{ id: 'variant', name: '另一方案', pages: { say: { appearance: { fontSize: 41 } } }, components: [part('extra', 'say', 'text')] }];
  project.ui.activeInstanceId = 'variant';
  const before = structuredClone(project);
  const base = api.prepareUiMotionPageContent(project, 'ui:say', 'base'), variant = api.prepareUiMotionPageContent(project, 'ui:say', 'variant');
  assert.equal(base.theme.fontSize, 23); assert.equal(variant.theme.fontSize, 41);
  assert.equal(base.snapshots.has('extra'), false); assert.equal(variant.snapshots.has('extra'), true);
  assert.match(content(api, base, text.id).html, /河面泛起一道银光。/);
  assert.ok(content(api, base, 'picture').urls.includes('art'));
  assert.ok(content(api, base, 'button').urls.includes('skin'));
  assert.deepEqual(project, before);
});

test('动画选择和存档内容复用设计样例，列表用采样后的尺寸排版且不接收交互', async () => {
  const api = await renderer(), project = createProject();
  project.ui.components = [part('choices', 'choice', 'choiceList'), part('slots', 'save', 'saveSlots', { list: { columns: 2, rows: 1 } })];
  const choices = () => content(api, api.prepareUiMotionPageContent(project, 'ui:choice'), 'choices').html;
  assert.match(choices(), /一起继续前行/);
  project.nodes.push({ kind: 'choice', id: 'route', sceneId: project.scenes[0].id, name: '渡口', x: 10, y: 0, prompt: '', choices: [{ id: 'option', text: '搭乘末班船' }] });
  assert.match(choices(), /搭乘末班船/); assert.doesNotMatch(choices(), /一起继续前行/);
  const scene = api.prepareUiMotionPageContent(project, 'ui:save');
  const tracks = [{ id: 'size', componentId: 'slots', property: 'width' as const, keys: [{ id: 'a', time: 0, value: 1, easing: 'linear' as const }, { id: 'b', time: 1, value: .5, easing: 'linear' as const }] }];
  const initial = content(api, scene, 'slots', tracks), end = content(api, scene, 'slots', tracks, 1);
  for (const { row, html } of [initial, end]) {
    assert.match(html, /空存档/); assert.match(html, /\binert=""/); assert.doesNotMatch(html, /<button\b/);
    assert.ok(html.includes(`repeat(2, ${saveSlotLayout(project, row.component).cellWidth}px)`));
  }
  assert.notEqual(initial.html, end.html); assert.equal(scene.components[0].width, 1);
});

test('设置采用设计属性快照的值，进度组件采用当前帧的值', async () => {
  const api = await renderer(), project = createProject();
  project.variables = [{ id: 'level', name: '音量样例', type: 'number', initial: .25, persistent: false }];
  project.ui.components = [part('slider', 'preferences', 'preference', { preference: 'masterVolume', propertyControls: { numberValue: { mode: 'follow', parameterId: 'level' } } }),
    part('progress', 'preferences', 'progress', { value: .1 })];
  const scene = api.prepareUiMotionPageContent(project, 'ui:preferences');
  assert.equal(scene.bindings.snapshots?.get('slider')?.values.numberValue, .25);
  assert.match(content(api, scene, 'slider').html, /width:calc\(25%/);
  const end = content(api, scene, 'progress', [{ id: 'fill', componentId: 'progress', property: 'value', keys: [{ id: 'filled', time: 1, value: .75, easing: 'linear' }] }], 1);
  assert.match(end.html, /width:75%/); assert.equal(scene.snapshots.get('progress')?.component.value, .1);
});

test('确认框示例输入和演出显示仅投影到所接目标', async () => {
  const api = await renderer(), project = createProject();
  project.ui.components = [part('frame', 'messageBox', 'panel', { objectRoot: true, controller: { version: 1, routes: [
    { kind: 'pageInput', pageId: 'ui:messageBox', parameterId: 'message', property: 'text', targetId: 'message' }, { kind: 'stageDisplay', targetId: 'stage' },
  ] } }), part('message', 'messageBox', 'text', { objectId: 'frame', text: '原始提示' }), part('stage', 'messageBox', 'panel', { objectId: 'frame', stageDisplay: { version: 1, fit: 'contain' } }),
  part('unwired', 'messageBox', 'text', { text: '独立文字' })];
  const scene = api.prepareUiMotionPageContent(project, 'ui:messageBox', 'base', undefined, { confirmation: '现在过河吗？' });
  assert.equal(scene.snapshots.get('message')?.component.text, '现在过河吗？');
  assert.match(content(api, scene, 'message').html, /现在过河吗？/);
  assert.match(content(api, scene, 'unwired').html, /独立文字/);
  assert.match(content(api, scene, 'stage').html, /data-stage-display-surface="stage"/);
  assert.equal(project.ui.components[1].text, '原始提示');
});
