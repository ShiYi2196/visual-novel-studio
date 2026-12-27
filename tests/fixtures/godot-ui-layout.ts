import assert from 'node:assert/strict';
import { createProject, type Diagnostic, type UiComponent } from '../../src/core/model';
import { resolveUiHierarchy } from '../../src/core/ui-hierarchy';
import { uiGeometryContains, uiTransformPoint } from '../../src/core/ui-layout';
import { insertUiObject } from '../../src/core/ui-objects';
import { projectGodotPage } from '../../src/runtime/godot-ui-page';

export function godotLayoutFixture() {
  const project = createProject('画布对照');
  project.width = 1200;
  project.height = 675;
  const states = [
    { travel: 1.2, slide: .1, lift: .24, strip: .1 },
    { travel: -.18, slide: .1, lift: .24, strip: -.25 },
    { travel: .33, slide: -.12, lift: .35, strip: .68 },
    { travel: .33, slide: -.12, lift: 1.4, strip: 1.3 },
    { travel: -.18, slide: .1, lift: .24, strip: -.25 },
  ];
  project.variables = Object.entries(states[0]).map(([id, initial]) => ({ id, name: id, initial, persistent: false, type: 'number' }));
  const follow = (parameterId: string) => ({ mode: 'follow' as const, parameterId });
  project.ui.components = [];
  const colors: Record<string, string> = {};
  const region = (fields: Partial<UiComponent>) => insertUiObject(project, 'ui:main', 'image', {
    imageMode: 'color', style: { background: '#313d50' }, ...fields,
  });
  const button = (background: string, fields: Partial<UiComponent>) => {
    const root = insertUiObject(project, 'ui:main', 'button', { text: '', action: 'start', skin: { hideText: true },
      style: { background, hoverBackground: background, pressedBackground: background }, ...fields });
    const member = project.ui.components.find(component => component.objectId === root.id)!;
    colors[member.id] = background;
  };
  insertUiObject(project, 'ui:main', 'text', { x: .045, y: .045, width: .91, height: .09,
    text: '画布对照     /     嵌套移动                            旋转裁剪', style: { align: 'left', fontSize: 28, textColor: '#eeeef2' } });
  const outer = region({ x: .437, y: .24, width: .38, height: .45, layout: { version: 1, scaleX: -1, rotation: -9, clip: true, paddingLeft: 15 },
    propertyControls: { y: follow('lift') } });
  const inner = region({ parentId: outer.id, x: .1, y: -.1, width: .99, height: .96, style: { background: '#455469' },
    layout: { version: 1, rotation: 12, clip: true, paddingTop: 16, paddingBottom: 9 }, propertyControls: { x: follow('slide') } });
  button('#42d4b0', { parentId: inner.id, x: 1.2, y: .29, width: .891, height: .823, layout: { version: 1, rotation: -24 },
    propertyControls: { x: follow('travel') }, shortcut: 'K_j' });
  const right = region({ x: .605, y: .21, width: .333, height: .49, layout: { version: 1, rotation: 11, clip: true, paddingRight: 13 } });
  button('#f5ae56', { parentId: right.id, x: -.19, y: .31, width: 1.55, height: .68, layout: { version: 1, rotation: -18 } });
  const rail = region({ x: .06, y: .89, width: .88, height: .05, layout: { version: 1, clip: true, paddingLeft: 12, paddingRight: 12 } });
  button('#7fa7ff', { parentId: rail.id, x: .1, y: 0, width: .56, height: 1, propertyControls: { x: follow('strip') } });
  const ids = Object.keys(colors);
  const components = project.ui.components;
  const warnings: Diagnostic[] = [];
  const page = projectGodotPage(project, 'ui:main', 'title', () => {}, warnings);
  const items = page.layers(page.rows, new Set(['start']));
  assert.deepEqual(warnings, []);
  assert.equal(items.length, components.filter(component => component.objectId).length);
  const frames = states.map(variables => {
    const design = components.map(component => {
      const current = { ...component };
      for (const axis of ['x', 'y'] as const) {
        const parameter = current.propertyControls?.[axis]?.parameterId;
        if (parameter) current[axis] = variables[parameter as keyof typeof variables];
      }
      return current;
    });
    const rows = resolveUiHierarchy(design, { viewport: project });
    const targets = ids.map(id => rows.find(row => row.component.id === id)!.geometry!);
    const samples: number[][] = [];
    const clicks = new Map<string, number[]>();
    for (let top = 14; top < project.height; top += 17) for (let left = 13; left < project.width; left += 19) {
      const at = (horizontal: number, vertical: number) => targets.findIndex(target => uiGeometryContains(target, { x: left + horizontal, y: top + vertical }));
      const hit = at(0, 0);
      if ([-6, 6].some(horizontal => [-6, 6].some(vertical => at(horizontal, vertical) !== hit))) continue;
      const sample = [left, top, hit];
      samples.push(sample);
      for (const [index, target] of targets.entries()) {
        const point = uiTransformPoint(target.inverse!, { x: left, y: top });
        if (point.x < 10 || point.y < 10 || point.x > target.width - 10 || point.y > target.height - 10) continue;
        if (hit === index || hit === -1) clicks.set(`${index}:${hit}`, sample);
      }
    }
    assert.ok(clicks.has('1:1') && clicks.has('1:-1'));
    const drags = ids.flatMap((_, index) => {
      const start = clicks.get(`${index}:${index}`), end = clicks.get(`${index}:-1`);
      return start && end ? [{ start, end }] : [];
    });
    return { variables, samples, clicks: [...clicks.values()], drags, visible: ids.map((_, index) => samples.some(sample => sample[2] === index)) };
  });
  assert.deepEqual(frames.map(frame => frame.visible[0]), [false, true, true, false, true]);
  return { width: project.width, height: project.height, title: { items, layout: page.layout, background: '#172030' }, variables: states[0], frames, ids, colors };
}
