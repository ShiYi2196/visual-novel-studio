import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { createProject, type UiComponent } from '../src/core/model';
import { duplicateUiSubtree, reparentUiComponent, resolveUiHierarchy, uiAncestors, uiHierarchyProblems, uiPaintOrder, uiSubtreeIds } from '../src/core/ui-hierarchy';
import { resolveUiLayout, uiGeometryContains, type UiLayoutGeometry } from '../src/core/ui-layout';
import { projectUiObjectComponents } from '../src/core/ui-object-projection';
import { uiPropertyDefaults } from '../src/core/ui-properties';
import { uiRepeatExtent, uiRepeatRow } from '../src/core/ui-repeat';
import { createScreens } from '../src/runtime/screens';
import { createUiLayoutRuntime } from '../src/runtime/ui-layout-runtime';

const viewport = { width: 1000, height: 500 };
const component = (id: string, patch: Partial<UiComponent> = {}): UiComponent => ({ id, page: 'main', kind: 'panel', text: '', x: 0, y: 0, width: 1, height: 1, ...patch });
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-7 * Math.max(1, Math.abs(expected)), `${actual} != ${expected}`);

function objectComponents(): UiComponent[] {
  return [
    component('host', { objectRoot: true, x: .1, y: .2, width: .4, height: .4, style: { opacity: .5 }, layout: { version: 1, flow: 'vertical', gap: 7, paddingLeft: 20, paddingTop: 10, paddingRight: 30, paddingBottom: 20, scroll: 'vertical', scrollY: 40, clip: true } }),
    component('click', { objectId: 'host', kind: 'button', text: '', skin: { hideText: true }, style: { opacity: .8 }, action: 'start' }),
    component('picture', { objectId: 'host', kind: 'image', style: { opacity: .6 } }),
    component('caption', { objectId: 'host', kind: 'text', text: '开始' }),
    component('child', { parentId: 'host', width: .5, height: 2 }),
  ];
}

function projectFor(components: UiComponent[]) {
  const project = createProject('对象组件布局');
  project.width = viewport.width;
  project.height = viewport.height;
  project.ui.components = components;
  project.ui.instances = [];
  project.ui.customPages = [];
  return project;
}

test('object projection is pure and idempotent and retains every authored identity', () => {
  const source = objectComponents(), old = component('legacy', { style: { background: '#123456' } });
  source.push(old);
  source[0].text = '不可绘制的对象名称';
  source[0].style = { ...source[0].style, background: '#ff0000', borderWidth: 18 };
  const before = structuredClone(source), projected = projectUiObjectComponents(source);
  assert.deepEqual(source, before);
  assert.deepEqual(projectUiObjectComponents(projected), projected);
  assert.deepEqual(projected.map(item => item.id), source.map(item => item.id));
  assert.equal(projected.at(-1), old);
  assert.equal(projected[0].text, '');
  assert.equal(projected[0].style?.background, '#00000000');
  assert.equal(projected[0].style?.borderWidth, 0);
  assert.equal(projected[0].style?.opacity, .5);
  assert.equal(projected[1].parentId, 'host');
  assert.equal(projected[2].parentId, 'click');
  assert.equal(projected[3].parentId, 'click');
  assert.equal(projected[4].parentId, 'host');
  assert.equal(projected[3].objectId, 'host');
});

test('attachments share the object rectangle while real children use padding flow and scrolling', () => {
  const source = objectComponents(), rows = resolveUiLayout(source, viewport), host = rows.get('host')!;
  for (const id of ['click', 'picture', 'caption']) {
    const attached = rows.get(id)!;
    assert.deepEqual(attached.matrix, host.matrix);
    near(attached.width, host.width);
    near(attached.height, host.height);
    assert.deepEqual(attached.slot, { x: 0, y: 0 });
    assert.equal(uiGeometryContains(attached, { x: 105, y: 105 }), true);
  }
  near(host.scrollMaximumY, 170);
  near(host.scrollY, 40);
  const child = rows.get('child')!;
  near(child.matrix[4], 120);
  near(child.matrix[5], 70);
  near(child.width, 175);
  near(child.height, 340);
  assert.equal(uiGeometryContains(child, { x: 125, y: 105 }), false);
  const withoutAttachments = resolveUiLayout(source.filter(item => !item.objectId), viewport);
  assert.deepEqual(rows.get('child'), withoutAttachments.get('child'));
});

test('attachments do not create flow slots or scrolling extents in either layout direction', () => {
  for (const flow of ['horizontal', 'vertical'] as const) {
    const source = objectComponents();
    source[0].layout = { version: 1, flow, gap: 5, paddingLeft: 30, paddingTop: 20, scroll: 'both', scrollX: 999, scrollY: 999 };
    source[4].width = .25;
    source[4].height = .25;
    source.push(component('second', { parentId: 'host', width: .25, height: .25 }));
    const full = resolveUiLayout(source, viewport), bare = resolveUiLayout(source.filter(item => !item.objectId), viewport);
    for (const id of ['host', 'child', 'second']) assert.deepEqual(full.get(id), bare.get(id));
    near(full.get('host')!.scrollMaximumX, 0);
    near(full.get('host')!.scrollMaximumY, 0);
  }
});

test('button state and inherited opacity reach object drawing components without taking real children', () => {
  const rows = resolveUiHierarchy(objectComponents(), { viewport, state: item => item.id === 'click' ? 'pressed' : 'idle' });
  for (const id of ['picture', 'caption']) {
    const row = rows.find(item => item.component.id === id)!;
    assert.equal(row.state, 'pressed');
    assert.equal(row.component.parentId, 'click');
    assert.equal(row.component.objectId, 'host');
  }
  near(rows.find(item => item.component.id === 'picture')!.component.style!.opacity!, .24);
  assert.equal(rows.find(item => item.component.id === 'child')!.state, 'idle');
  const hidden = resolveUiHierarchy(objectComponents(), { viewport, visible: item => item.id !== 'host' });
  assert.ok(hidden.every(row => !row.visible));
});

test('objects with non-button input keep drawing components on the shared object frame', () => {
  const source = objectComponents();
  source[1] = component('slider', { objectId: 'host', kind: 'preference', preference: 'musicVolume' });
  const projected = projectUiObjectComponents(source);
  assert.equal(projected[2].parentId, 'host');
  assert.equal(projected[3].parentId, 'host');
  const rows = resolveUiLayout(source, viewport);
  assert.deepEqual(rows.get('slider')!.matrix, rows.get('picture')!.matrix);
  assert.deepEqual(uiHierarchyProblems(source), []);
});

test('hierarchy ancestry subtree copying and paint order retain complete object membership', () => {
  const source = objectComponents();
  source.push(component('nested', { objectRoot: true, parentId: 'child', width: .5, height: .5 }));
  source.push(component('nested_text', { objectId: 'nested', kind: 'text', text: '子对象' }));
  assert.deepEqual(uiAncestors(source, 'caption').map(item => item.id), ['host']);
  assert.deepEqual(uiAncestors(source, 'nested_text').map(item => item.id), ['nested', 'child', 'host']);
  assert.deepEqual(new Set(uiSubtreeIds(source, 'host')), new Set(source.map(item => item.id)));
  assert.deepEqual(uiPaintOrder(source).map(item => item.id), ['host', 'click', 'picture', 'caption', 'child', 'nested', 'nested_text']);
  let nextId = 0;
  const copies = duplicateUiSubtree(source, 'host', () => `copy_${++nextId}`);
  const copiedHost = copies.find(item => item.name === 'panel 副本' && !item.parentId)!;
  const copiedButton = copies.find(item => item.kind === 'button')!;
  assert.equal(copiedButton.objectId, copiedHost.id);
  assert.equal(copiedButton.parentId, undefined);
  assert.deepEqual([copiedButton.x, copiedButton.y, copiedButton.width, copiedButton.height], [0, 0, 1, 1]);
  assert.equal(copies.find(item => item.text === '子对象')!.objectId, copies.find(item => item.objectRoot && item.parentId)!.id);
  assert.deepEqual(uiHierarchyProblems(copies), []);
  assert.throws(() => duplicateUiSubtree(source, 'click', () => 'copy'), /整个对象/);
});

test('hierarchy rejects missing cross-page non-root and overlapping input owners', () => {
  const source = objectComponents();
  assert.deepEqual(uiHierarchyProblems(source), []);
  assert.match(uiHierarchyProblems(source.filter(item => item.id !== 'host'))[0].message, /不存在/);
  assert.ok(uiHierarchyProblems(source.map(item => item.id === 'caption' ? { ...item, page: 'say' as const } : item)).some(problem => /同一页面/.test(problem.message)));
  assert.ok(uiHierarchyProblems(source.map(item => item.id === 'host' ? { ...item, objectRoot: undefined } : item)).some(problem => /空对象/.test(problem.message)));
  assert.ok(uiHierarchyProblems([...source, component('second_input', { objectId: 'host', kind: 'preferenceChoice', preference: 'windowSize' })]).some(problem => /一个接收输入/.test(problem.message)));
  assert.ok(uiHierarchyProblems(source.map(item => item.id === 'host' ? { ...item, parentId: 'child' } : item)).some(problem => /循环/.test(problem.message)));
  assert.throws(() => reparentUiComponent(source, 'caption', 'child', viewport), /不能单独调整父级/);
  assert.throws(() => reparentUiComponent(source, 'child', 'click', viewport), /不能单独调整父级/);
});

test('the transient button drawing parent does not consume authored hierarchy depth', () => {
  const source = Array.from({ length: 31 }, (_, index) => component(`root_${index}`, { objectRoot: true, parentId: index ? `root_${index - 1}` : undefined }));
  source.push(component('click', { objectId: 'root_30', kind: 'button' }), component('caption', { objectId: 'root_30', kind: 'text', text: '文字' }));
  assert.deepEqual(uiHierarchyProblems(source), []);
  const rows = resolveUiHierarchy(source, { viewport, state: item => item.id === 'click' ? 'pressed' : 'idle' });
  const caption = rows.find(row => row.component.id === 'caption')!;
  assert.equal(caption.visible, true);
  assert.equal(caption.state, 'pressed');
  assert.ok(caption.geometry);
  assert.equal(caption.geometry.width, viewport.width);
});

test('raw repeated-object attachments resolve their row without becoming additional top-level controls', () => {
  const source = objectComponents();
  source[0].parentId = 'area';
  source[0].repeat = { source: 'history' };
  source[0].layout = undefined;
  source.push(component('area'));
  assert.equal(uiRepeatRow(source, source[3]), source[0]);
  assert.equal(uiRepeatExtent(source, source[0], viewport), 1);
  const projected = projectUiObjectComponents(source);
  assert.deepEqual(projected.filter(item => !item.parentId).map(item => item.id), ['area']);
});

test('native screens draw an empty root and put attachment graphics inside the input surface', () => {
  const source = createScreens(projectFor(objectComponents()));
  const screens = new Map([...source.matchAll(/^screen ([^(]+)\([^\n]*\):\n([\s\S]*?)(?=^screen |$(?![\s\S]))/gm)].map(match => [match[1], match[2]]));
  const host = screens.get('vn_components_main_component_host')!, button = screens.get('vn_components_main_component_click')!;
  assert.ok(host && button);
  assert.match(host, /background None/);
  assert.doesNotMatch(host, /background vn_ui_box/);
  assert.match(host, /vn_object_content True/);
  assert.ok(host.includes('in ["click"]:'));
  assert.ok(button.includes('in ["picture", "caption"]:'));
  assert.match(button, /alt vn_ui_literal\(vn_ui_get\("caption", "text"\) or "开始游戏"\)/);
  assert.match(screens.get('vn_components_main_component_picture')!, /vn_inherit_state True/);
  assert.match(screens.get('vn_components_main_component_caption')!, /vn_inherit_state True/);
  assert.doesNotMatch(source, /vn_ui_layer_order\(\["picture", "caption"\]\)/);
});

test('generated Python layout matches core geometry without reading attachment layout properties', () => {
  const source = objectComponents();
  source[0].layout = { ...source[0].layout!, rotation: 27, scaleX: 1.2, scaleY: .7, pivotX: .3, pivotY: .6 };
  const project = projectFor(source), defaults = uiPropertyDefaults(project, source);
  const runtime = createUiLayoutRuntime(project).split('\n').map(line => line.startsWith('    ') ? line.slice(4) : line).join('\n');
  const code = `import json\n${runtime}\nvalues = json.loads(${JSON.stringify(JSON.stringify(defaults))})\ndef read(identity, prop, fallback=None, raw_layout=False):\n    return values[identity][prop]\nrows = vn_ui_layout_resolve(get=read)\nfields = ["width", "height", "matrix", "renderMatrix", "localRenderMatrix", "content", "bounds", "scrollX", "scrollY", "scrollMaximumX", "scrollMaximumY", "contentWidth", "contentHeight", "visible", "clippedOut"]\nprint(json.dumps({identity: {field: row[field] for field in fields} for identity, row in rows.items()}))\n`;
  const executable = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(executable, ['-I', '-B', '-'], { input: code, encoding: 'utf8', windowsHide: true, timeout: 15000 });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  const actual = JSON.parse(result.stdout) as Record<string, Record<string, number | boolean | number[]>>;
  const expected = resolveUiLayout(source, viewport);
  for (const [id, fields] of Object.entries(actual)) {
    const geometry = expected.get(id)!;
    for (const [key, value] of Object.entries(fields)) {
      if (key === 'content' || key === 'bounds') {
        const rectangle = geometry[key];
        (value as number[]).forEach((number, index) => near(number, [rectangle.x, rectangle.y, rectangle.width, rectangle.height][index]));
      } else if (Array.isArray(value)) value.forEach((number, index) => near(number, (geometry[key as keyof UiLayoutGeometry] as readonly number[])[index]));
      else if (typeof value === 'number') near(value, geometry[key as keyof UiLayoutGeometry] as number);
      else assert.equal(value, geometry[key as keyof UiLayoutGeometry]);
    }
  }
  assert.deepEqual(Object.keys(actual).sort(), source.map(item => item.id).sort());
});
