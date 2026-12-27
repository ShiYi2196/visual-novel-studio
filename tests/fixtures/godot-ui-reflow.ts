import assert from 'node:assert/strict';
import { createProject, projectSchema, type Project, type UiComponent } from '../../src/core/model';
import { resolveUiHierarchy, type UiHierarchyRow } from '../../src/core/ui-hierarchy';
import { uiGeometryContains, uiTransformPoint, type UiPoint } from '../../src/core/ui-layout';
import { insertUiObject } from '../../src/core/ui-objects';
import { setUiPropertyControl } from '../../src/core/ui-property-control';
import { uiPropertyControlSnapshot } from '../../src/core/ui-property-control-snapshot';
import { validateProject } from '../../src/core/validate';

const initial = {
  board_width: .53, board_height: .6, lead_width: .21, top_height: .32, offset_x: -.08, offset_y: .02,
  show_lead: true, enable_top: true, overflow_width: .5, overflow_height: .5,
};
const follow = (parameterId: keyof typeof initial) => ({ mode: 'follow' as const, parameterId });
const commands = { start: 'start', load: 'slots', preferences: 'preferences', quit: 'stop' } as const;
const markerColor = '#4cb9ff';
const windows = [{ width: 960, height: 540 }, { width: 800, height: 600 }];

function createTitle() {
  const project = createProject('动态布局对照');
  project.width = 1280;
  project.height = 720;
  project.ui.pages = { main: { layout: 'custom' } };
  project.ui.background = '#152030';
  project.variables = Object.entries(initial).map(([id, value]) => ({
    id, name: id, type: typeof value === 'boolean' ? 'boolean' : 'number', initial: value, persistent: false,
  }));
  const panel = (name: string, background: string, fields: Partial<UiComponent>) => insertUiObject(project, 'ui:main', 'image', {
    name, imageMode: 'color', style: { background }, ...fields,
  });
  const button = (name: string, background: string, action: keyof typeof commands, fields: Partial<UiComponent>) =>
    insertUiObject(project, 'ui:main', 'button', {
      name, text: '', action, skin: { hideText: true }, x: 0, y: 0,
      style: { background, hoverBackground: background, pressedBackground: background }, ...fields,
    });
  for (const heading of [{ x: .05, width: .54, text: '横纵排布与镜像裁剪' }, { x: .65, width: .3, text: '双向滚动' }]) {
    insertUiObject(project, 'ui:main', 'text', {
      ...heading, y: .04, height: .09, style: { align: 'left', textColor: '#eef4ff', fontSize: 30 },
    });
  }
  const board = panel('横向容器', '#30435f', {
    x: .31, y: .54, width: .49, height: .55, propertyControls: { width: follow('board_width'), height: follow('board_height') },
    layout: { version: 1, flow: 'horizontal', gap: 18, paddingLeft: 28, paddingRight: 20, paddingTop: 22, paddingBottom: 26,
      pivotX: .5, pivotY: .5, scaleX: -1, rotation: -7, clip: true },
  });
  const column = panel('纵向容器', '#495c79', {
    parentId: board.id, x: 0, y: 0, width: .5, height: 1,
    layout: { version: 1, flow: 'vertical', gap: 16, paddingLeft: 16, paddingRight: 20, paddingTop: 20, paddingBottom: 16, clip: true },
  });
  button('横排首项', '#30c8a4', 'load', {
    parentId: board.id, width: .24, height: .9, layout: { version: 1, order: -1 },
    propertyControls: { width: follow('lead_width'), visible: follow('show_lead') },
  });
  button('横排末项', '#a68afa', 'quit', { parentId: board.id, width: .27, height: 1 });
  const top = button('纵排首项', '#ffbc57', 'preferences', {
    parentId: column.id, width: .91, height: .4, propertyControls: { height: follow('top_height') },
  });
  setUiPropertyControl(project, top.id, 'ui:main', 'active', follow('enable_top'));
  button('纵排末项', '#ed7284', 'start', {
    parentId: column.id, width: 1.16, height: .6, layout: { version: 1, rotation: 10 },
    propertyControls: { x: follow('offset_x'), y: follow('offset_y') },
  });

  const viewport = panel('双向滚动容器', '#354a63', {
    x: .65, y: .25, width: .3, height: .5,
    layout: { version: 1, scroll: 'both', paddingLeft: 32, paddingRight: 32, paddingTop: 20, paddingBottom: 20 },
  });
  button('滚动起点', '#86d879', 'preferences', { parentId: viewport.id, x: .05, y: .05, width: .2, height: .2 });
  const marker = button('滚动标记', markerColor, 'start', { parentId: viewport.id, x: .375, y: .375, width: .25, height: .25 });
  button('滚动末端', '#f5864b', 'load', {
    parentId: viewport.id, x: .875, y: .875, width: .5, height: .5,
    propertyControls: { width: follow('overflow_width'), height: follow('overflow_height') },
  });
  const parsed = projectSchema.parse(project);
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  return { project: parsed, viewportId: viewport.id, markerId: marker.id };
}

interface Step {
  name: string;
  changes?: Partial<typeof initial>;
  restore?: boolean;
  wheel?: UiPoint & { up: boolean; shift: boolean };
  scroll?: [number, number];
  shot?: string;
}

const down = { x: 1000, y: 336, up: false, shift: false };
const right = { ...down, shift: true };
const steps: Step[] = [
  { name: '首次读取参数', shot: 'initial' },
  { name: '父级宽高缩小', changes: { board_width: .46, board_height: .52 } },
  { name: '横排首项加宽', changes: { lead_width: .33 } },
  { name: '纵排首项增高', changes: { top_height: .5 } },
  { name: '旋转子项偏移', changes: { offset_x: .07, offset_y: -.02 }, shot: 'resized' },
  { name: '隐藏横排首项后补位', changes: { show_lead: false }, shot: 'hidden' },
  { name: '停用纵排首项后补位', changes: { enable_top: false }, shot: 'inactive' },
  { name: '恢复变量与嵌套排布', restore: true, shot: 'restored' },
  { name: '容器外滚轮', wheel: { ...down, x: 800 }, scroll: [0, 0] },
  { name: '下滚 40 像素', wheel: down, scroll: [0, 40], shot: 'down' },
  { name: 'Shift 右滚 40 像素', wheel: right, scroll: [40, 40], shot: 'both' },
  { name: '纵向滚回', wheel: { ...down, up: true }, scroll: [40, 0] },
  { name: 'Shift 横向滚回', wheel: { ...right, up: true }, scroll: [0, 0], shot: 'back' },
  { name: '再次下滚', wheel: down },
  { name: '累计下滚 80 像素', wheel: down },
  { name: '再次右滚', wheel: right },
  { name: '双向累计 80 像素', wheel: right, scroll: [80, 80], shot: 'far' },
  { name: '内容缩小后双轴夹紧', changes: { overflow_width: .175, overflow_height: .2 }, scroll: [16, 24], shot: 'clamped' },
  { name: '夹紧后向左滚回', wheel: { ...right, up: true }, scroll: [0, 24] },
  { name: '夹紧后向上滚回', wheel: { ...down, up: true }, scroll: [0, 0] },
  { name: '恢复内容尺寸', restore: true, scroll: [0, 0], shot: 'final' },
];

type Sample = [number, number, string];

function samplePage(rows: UiHierarchyRow[], project: Project, previous: Map<number, string>) {
  const faces = rows.filter(row => row.component.objectId && row.component.style?.background).reverse();
  const buttons = faces.filter(row => row.component.kind === 'button');
  const at = (x: number, y: number) => faces.find(row => uiGeometryContains(row.geometry!, { x, y }))?.component;
  const samples: Sample[] = [];
  const clicks = new Map<string, Sample>();
  const hits = new Map<number, string>();
  for (let top = 112; top < project.height; top += 13) {
    for (let left = 10; left < project.width; left += 13) {
      const face = at(left, top);
      if ([-5, 5].some(dx => [-5, 5].some(dy => at(left + dx, top + dy) !== face))) continue;
      samples.push([left, top, face?.style?.background ?? project.ui.background]);
      const key = top * project.width + left;
      const command = face?.kind === 'button' ? commands[face.action as keyof typeof commands] : '';
      const click: Sample = [left, top, command];
      if (face && command) {
        hits.set(key, face.id);
        clicks.set(face.id, click);
      }
      const old = previous.get(key);
      if (old && old !== face?.id) clicks.set(`原位-${old}`, click);
      if (command) continue;
      for (const button of buttons) {
        const geometry = button.geometry!;
        if (!geometry.visible || !geometry.inverse) continue;
        const local = uiTransformPoint(geometry.inverse, { x: left, y: top });
        if (local.x >= 6 && local.y >= 6 && local.x <= geometry.width - 6 && local.y <= geometry.height - 6) {
          clicks.set(`裁剪-${button.component.id}`, click);
        }
      }
    }
  }
  for (const button of buttons) {
    if (button.visible && !button.geometry!.clippedOut) assert.ok(clicks.has(button.component.id), `缺少点击采样：${button.component.name}`);
  }
  assert.ok([...clicks.keys()].some(key => key.startsWith('裁剪-')), '缺少裁剪区外点击');
  return { samples, clicks: [...clicks.values()], hits };
}

export function godotReflowFixture() {
  const { project, viewportId, markerId } = createTitle();
  let variables = initial;
  let previous = new Map<number, string>();
  let viewport: UiHierarchyRow['geometry'];
  const frames = steps.map(({ scroll, ...step }) => {
    variables = step.restore ? initial : { ...variables, ...step.changes };
    let scrollX = viewport?.scrollX ?? 0;
    let scrollY = viewport?.scrollY ?? 0;
    if (step.wheel && viewport && uiGeometryContains(viewport, step.wheel)) {
      const distance = step.wheel.up ? -40 : 40;
      if (step.wheel.shift) scrollX += distance;
      else scrollY += distance;
    }
    const components = project.ui.components.map(authored => {
      const { component } = uiPropertyControlSnapshot(project, authored, variables);
      if (component.id !== viewportId) return component;
      return { ...component, layout: { ...component.layout, version: 1, scrollX, scrollY } };
    });
    const rows = resolveUiHierarchy(components, { viewport: project });
    viewport = rows.find(row => row.component.id === viewportId)?.geometry;
    assert.ok(viewport, '缺少滚动容器的编辑器布局');
    if (scroll) assert.deepEqual([viewport.scrollX, viewport.scrollY], scroll, step.name);
    const marker = rows.find(row => row.component.id === markerId)!.geometry!.bounds;
    const { samples, clicks, hits } = samplePage(rows, project, previous);
    previous = hits;
    return { ...step, samples, clicks, marker };
  });
  return { project, plan: { width: project.width, height: project.height, windows, markerColor, frames } };
}
