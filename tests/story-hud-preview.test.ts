import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { gameRuntimeVisualPage } from '../src/core/game-runtime';
import { addGameRuntimeUiObject } from '../src/core/game-runtime-ui';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import { createLinePreviewReader } from '../src/core/line-preview-cache';
import { createProject, projectSchema, type Project } from '../src/core/model';
import { createParameterHud, createParameterProgress } from '../src/core/parameter-hud';
import { latestProjectFormat } from '../src/core/project-format';
import { prepareStoryHud, resolveStoryHudPreview, storyHudVisible } from '../src/core/story-hud';
import { uiImageAsset } from '../src/core/ui-image';
import { addUiObjectComponent, insertUiObject, uiObjectMembers } from '../src/core/ui-objects';
import { validateProject } from '../src/core/validate';

function fixture() {
  const project = createProject('常驻航标');
  project.schemaVersion = latestProjectFormat;
  project.variables.push(
    { id: 'shown', name: '显示航标', type: 'boolean', initial: true, persistent: false },
    { id: 'lit', name: '亮灯', type: 'boolean', initial: false, persistent: false },
    { id: 'credits', name: '金币', type: 'number', initial: 12, persistent: false, setting: { unit: '枚' } },
    { id: 'angle', name: '角度', type: 'number', initial: 90, persistent: false },
    { id: 'port', name: '目的地', type: 'string', initial: '月湾港', persistent: false },
  );
  project.assets.push(
    { id: 'unlit', name: '灯灭', kind: 'image', path: 'assets/unlit.png' },
    { id: 'beacon', name: '灯亮', kind: 'image', path: 'assets/beacon.png' },
  );
  const { root, object } = addGameRuntimeUiObject(project, '航标面板');
  const page = gameRuntimeVisualPage(project)!;
  Object.assign(root, { x: .5, y: .2, width: .5, height: .5, active: false });
  root.layout = { version: 1, scaleX: .5, clip: true };
  root.style = { opacity: .5 };
  root.propertyControls = { active: { mode: 'follow', parameterId: 'shown' }, layoutRotation: { mode: 'follow', parameterId: 'angle' } };
  const holder = insertUiObject(project, page.id, 'button', {
    parentId: root.id, x: .25, y: .1, width: .5, height: .25, action: 'preferences', text: '航标设置',
    visibleWhen: { kind: 'compare', variableId: 'credits', operator: 'gt', value: 0 },
    enabledWhen: { kind: 'compare', variableId: 'credits', operator: 'gte', value: 10 },
    selectedWhen: { kind: 'compare', variableId: 'lit', operator: 'eq', value: true },
    skin: { hideText: true }, style: { selectedBackground: '#196841', disabledBackground: '#634130' },
  });
  const [button] = uiObjectMembers(page.components, holder.id);
  const image = addUiObjectComponent(project, page.id, holder.id, 'image', {
    assetId: 'unlit', skin: { selected: 'beacon' }, imageMode: 'image',
    region: { mode: 'custom', x: .1, y: .2, width: .25, height: .6 },
  });
  const caption = addUiObjectComponent(project, page.id, holder.id, 'text', {
    propertyControls: { text: { mode: 'follow', parameterId: 'port' } },
    style: { selectedTextColor: '#ffbb55', disabledTextColor: '#c9c9c9' },
  });
  return { project, root, object, holder, button, image, caption };
}

test('按剧情参数合成父级变换和局部图文区域，按钮与装饰共用状态和绘制顺序', () => {
  const { project, button, image, caption } = fixture();
  const saved = projectSchema.parse(project);
  assert.deepEqual(validateProject(saved).filter(issue => issue.severity === 'error'), []);
  const before = structuredClone(saved);
  const scene = resolveStoryHudPreview(saved, { lit: true, port: '旧船坞' })!;
  assert.deepEqual(scene.rows.map(row => row.component.id), [button.id, caption.id, image.id]);
  assert.ok(scene.rows.every(row => row.state === 'selected' && row.component.style?.opacity === .5));
  const [control, label, icon] = scene.rows;
  assert.equal(label.component.text, '旧船坞');
  assert.equal(uiImageAsset(icon.component, icon.state), 'beacon');
  assert.ok(icon.geometry.clipPolygons.length);
  const rounded = (matrix: readonly number[]) => matrix.map(value => Number(value.toFixed(6)));
  assert.deepEqual(rounded(control.geometry.renderMatrix), [0, .5, -1, 0, 604, 224]);
  assert.deepEqual(rounded(icon.geometry.renderMatrix), [0, .5, -1, 0, 586, 240]);
  assert.deepEqual([icon.geometry.width, icon.geometry.height], [80, 54]);
  const first = resolveStoryHudPreview(saved, { angle: 0 })!.rows;
  assert.deepEqual(first[0].geometry.renderMatrix.slice(4), [720, 180]);
  assert.ok(first.every(row => row.state === 'idle'));
  assert.equal(first[1].component.text, '月湾港');
  const disabled = resolveStoryHudPreview(saved, { credits: 7, lit: true })!.rows;
  assert.deepEqual(disabled.map(row => row.state), ['disabled', 'disabled', 'disabled']);
  assert.deepEqual(saved, before);
});

test('按钮皮肤沿用普通图回退，关联图片跟随素材参数，切换时保留设计值', () => {
  const { project, button, image } = fixture();
  project.variables.push({ id: 'flag', name: '旗帜', type: 'asset', assetKind: 'image', initial: 'unlit', persistent: false });
  button.assetId = 'unlit';
  button.skin = { selected: 'beacon', fit: 'nineSlice' };
  button.propertyControls = { text: { mode: 'follow', parameterId: 'port' } };
  image.assetParameterId = 'flag';
  const before = structuredClone(project);
  const { items } = prepareStoryHud(project);
  const item = items.find(entry => entry.id === button.id)!;
  assert.equal(item.assetId, 'unlit');
  assert.equal(item.style.imageFit, 'nineSlice');
  const scene = resolveStoryHudPreview(project, { port: '码头', flag: 'beacon' })!;
  const control = scene.rows.find(row => row.component.id === button.id)!.component;
  assert.equal(control.text, '码头');
  assert.deepEqual(control.skin, { idle: 'unlit', selected: 'beacon', fit: 'nineSlice' });
  assert.equal(scene.rows.find(row => row.component.id === image.id)?.component.assetId, 'beacon');
  const restored = resolveStoryHudPreview(project, { flag: '' })!;
  assert.equal(restored.rows.find(row => row.component.id === image.id)?.component.assetId, 'unlit');
  assert.deepEqual(project, before);
});

test('显示条件与参数显隐同时成立才绘制，停用运行对象时屏蔽整个子树', () => {
  const { project, holder, button, image, caption, object } = fixture();
  const { items, warnings } = prepareStoryHud(project);
  assert.deepEqual(warnings, []);
  assert.equal(items.find(item => item.id === button.id)?.kind, 'button');
  assert.ok(items.every(item => !storyHudVisible(item, { shown: false, credits: 12 })));
  assert.ok(items.every(item => !storyHudVisible(item, { shown: true, credits: 0 })));
  assert.deepEqual(resolveStoryHudPreview(project, { shown: false })!.rows, []);
  assert.deepEqual(resolveStoryHudPreview(project, { credits: 0 })!.rows, []);
  holder.visible = false;
  holder.propertyControls = { visible: { mode: 'follow', parameterId: 'lit' } };
  button.disabled = true;
  button.propertyControls = { enabled: { mode: 'follow', parameterId: 'shown' }, selected: { mode: 'follow', parameterId: 'lit' } };
  const gatedItems = prepareStoryHud(project).items;
  const members = [button.id, caption.id, image.id];
  assert.deepEqual(gatedItems.map(item => item.id), members);
  for (const [lit, credits, visible] of [[false, 0, false], [false, 7, false], [true, 0, false], [true, 7, true]] as const) {
    const values = { shown: true, lit, credits };
    const expected = visible ? members : [];
    assert.deepEqual(gatedItems.filter(item => storyHudVisible(item, values)).map(item => item.id), expected);
    assert.deepEqual(resolveStoryHudPreview(project, values)!.rows.map(row => row.component.id), expected);
  }
  const restored = resolveStoryHudPreview(project, { lit: true, credits: 7 })!.rows;
  assert.ok(restored.every(row => row.state === 'selected'));
  const other = createParameterHud(project, 'credits');
  object.enabled = false;
  assert.deepEqual(prepareStoryHud(project).items.map(item => item.id), [other.memberId]);
  assert.deepEqual(resolveStoryHudPreview(project, { lit: true, shown: true })!.rows.map(row => row.component.id), [other.memberId]);
  object.enabled = true;
  assert.equal(resolveStoryHudPreview(project, { lit: true })!.rows.length, 4);
});

test('失效的显隐来源和取反条件不会显示按钮，失效的启用来源只停用按钮', () => {
  const { project, holder, button } = fixture();
  const rows = () => resolveStoryHudPreview(project, { deleted: true, credits: 10 })!.rows;
  holder.visibleWhen = { kind: 'not', condition: { kind: 'compare', variableId: 'deleted', operator: 'eq', value: false } };
  assert.deepEqual(rows(), []);
  holder.visibleWhen = { kind: 'compare', variableId: 'credits', operator: 'ne', value: '10' };
  assert.deepEqual(rows(), []);
  delete holder.visibleWhen;
  for (const property of ['visible', 'active'] as const) {
    holder.propertyControls = { [property]: { mode: 'follow', parameterId: 'deleted' } };
    assert.deepEqual(rows(), []);
  }
  delete holder.propertyControls;
  button.propertyControls = { enabled: { mode: 'follow', parameterId: 'deleted' } };
  assert.equal(rows().find(row => row.component.id === button.id)?.state, 'disabled');
});

test('常驻控件清单按本句状态解释每个成员的显隐，继承条件与关联开关分别生效', () => {
  const { project, holder, button, image, caption, object } = fixture();
  holder.propertyControls = { visible: { mode: 'follow', parameterId: 'lit' } };
  const before = structuredClone(project);
  const members = [button.id, image.id, caption.id];
  for (const lit of [false, true]) {
    for (const credits of [0, 12]) {
      const scene = resolveStoryHudPreview(project, { lit, credits })!;
      const entries = scene.inspect();
      assert.deepEqual(entries.map(item => item.id), members);
      assert.deepEqual(new Set(entries.filter(item => item.visible).map(item => item.id)), new Set(scene.rows.map(row => row.component.id)));
      assert.ok(entries.every(item => item.visible === (lit && credits > 0)));
      for (const item of entries) {
        const details = item.details.join('；');
        if (!lit) assert.match(details, /显示开关「亮灯」已关闭/);
        if (!credits) assert.match(details, /需要金币大于0，当前0/);
        if (item.visible) assert.match(details, /需要金币大于0，当前12/);
      }
    }
  }
  const stopped = resolveStoryHudPreview(project, { shown: false, lit: true })!.inspect();
  assert.ok(stopped.every(item => !item.visible && item.details[0].includes('「航标面板」激活开关「显示航标」已关闭')));
  const disabled = resolveStoryHudPreview(project, { credits: 5, lit: true })!.inspect();
  assert.ok(disabled.every(item => item.visible));
  assert.ok(disabled[0].details.includes('按钮不可用'));
  assert.deepEqual(project, before);
  object.enabled = false;
  assert.ok(resolveStoryHudPreview(project, { lit: true })!.inspect().every(item => !item.visible && item.details[0].includes('常驻对象已停用')));
});

test('清单区分来源失效、手动隐藏、完全透明、裁切和屏幕外，不能只凭参数猜测可见性', () => {
  const { project, root, holder, button } = fixture();
  const entry = () => resolveStoryHudPreview(project, { angle: 0 })!.inspect().find(item => item.id === button.id)!;
  const hidden = (reason: RegExp) => {
    const item = entry();
    assert.equal(item.visible, false);
    assert.match(item.details.join('；'), reason);
  };
  holder.propertyControls = { visible: { mode: 'follow', parameterId: 'missing' } };
  hidden(/失效的显隐来源/);
  delete holder.propertyControls;
  holder.visibleWhen = { kind: 'not', condition: { kind: 'compare', variableId: 'missing', operator: 'eq', value: true } };
  hidden(/无法读取的显示条件/);
  delete holder.visibleWhen;
  holder.visible = false;
  hidden(/已关闭显示/);
  holder.visible = true;
  root.style = { opacity: 0 };
  hidden(/航标面板.*不透明度为 0/);
  root.style = { opacity: 1 };
  holder.x = 2;
  hidden(/裁切/);
  holder.x = .25;
  root.x = 2;
  hidden(/画布范围外/);
  root.x = .5;
  assert.equal(entry().visible, true);
});

test('普通剧本预览在等待点灯触发后更新常驻按钮，回看前句恢复', () => {
  const { project, button, image } = fixture();
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage);
  const lighting = createLinePerformance('beacon_lighting');
  const track = addLineTrack(lighting, 'command');
  putLineCue(lighting, track.id, .1, { kind: 'storyCue', command: { operation: 'set', mode: 'set', variableId: 'lit', value: true } });
  passage.lines = [
    { id: 'before', text: '天色暗了。', actions: [] },
    { id: 'lighting', text: '我点亮航标。', actions: [lighting] },
    { id: 'after', text: '灯光照向海面。', actions: [] },
  ];
  const readPreview = createLinePreviewReader();
  function checkFrame(snapshot: Project, lineId: string, lit: boolean) {
    const { context: { variables } } = readPreview(snapshot, { nodeId: passage!.id, lineId });
    assert.equal(variables.lit, lit);
    const { rows } = resolveStoryHudPreview(snapshot, variables)!;
    assert.equal(rows.find(row => row.component.id === button.id)?.state, lit ? 'selected' : 'idle');
    const icon = rows.find(row => row.component.id === image.id);
    assert.ok(icon);
    assert.equal(uiImageAsset(icon.component, icon.state), lit ? 'beacon' : 'unlit');
  }
  checkFrame(projectSchema.parse(project), 'after', false);
  lighting.waitForEnd = true;
  const saved = projectSchema.parse(project);
  const before = structuredClone(saved);
  checkFrame(saved, 'before', false);
  checkFrame(saved, 'after', true);
  checkFrame(saved, 'before', false);
  assert.deepEqual(saved, before);
});

test('可见区域按条件重排，裁剪完全在父框外的子按钮', () => {
  const { project, root, holder } = fixture();
  const page = gameRuntimeVisualPage(project)!;
  root.layout = { version: 1, flow: 'horizontal', clip: true };
  holder.x = 0;
  const next = insertUiObject(project, page.id, 'button', { parentId: root.id, x: 0, y: 0, width: .5, height: .2, text: '日志' });
  const [member] = uiObjectMembers(page.components, next.id);
  const position = (credits: number) => resolveStoryHudPreview(project, { angle: 0, credits })!.rows
    .find(row => row.component.id === member.id)?.geometry.renderMatrix[4];
  assert.equal(position(12), 960);
  assert.equal(position(0), 640);
  next.x = 1.1;
  assert.equal(position(0), undefined);
});

test('剧情渲染只绘制按钮外观，保留参数格式、进度填充和稳定标记', async () => {
  const result = await build({
    entryPoints: [fileURLToPath(new URL('../src/renderer/StoryHudPreview.tsx', import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', loader: { '.css': 'empty' }, logLevel: 'silent',
  });
  const module = { exports: {} as typeof import('../src/renderer/StoryHudPreview') };
  new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
  const { project, button, caption } = fixture();
  const text = createParameterHud(project, 'credits');
  const bar = createParameterProgress(project, 'credits', { min: 0, max: 48 });
  const render = (credits: number) => renderToStaticMarkup(createElement(module.exports.StoryHudPreview, {
    project, scene: resolveStoryHudPreview(project, { credits, lit: true })!, assetUrl: id => id && '/fixture/' + id,
  }));
  const active = render(12);
  assert.match(active, /aria-label="常驻画布预览"[^>]*inert=""[^>]*pointer-events:none/);
  assert.doesNotMatch(active, /<button|role="button"|tabindex=|航标设置/i);
  assert.ok(active.includes('data-hud-id="' + button.id + '"'));
  assert.ok(active.includes('data-hud-id="' + caption.id + '"'));
  assert.match(active, /ui-component button[^>]*background-color:#196841/);
  assert.match(active, /color:#ffbb55[^>]*>.*月湾港/);
  assert.ok(active.includes('data-hud-id="' + text.memberId + '"'));
  assert.ok(active.includes('data-hud-id="' + bar.memberId + '"'));
  assert.match(active, /金币　12枚/);
  assert.match(active, /data-hud-fill=""[^>]*width:25%/);
  assert.match(render(6), /ui-component button[^>]*background-color:#634130/);
  assert.match(render(60), /data-hud-fill=""[^>]*width:100%/);
  const hidden = render(0);
  assert.doesNotMatch(hidden, /ui-component button|月湾港/);
  assert.match(hidden, /data-hud-fill=""[^>]*width:0%/);
});
