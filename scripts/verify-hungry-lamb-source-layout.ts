import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { galleryLayout } from '../src/core/gallery-layout';
import { effectiveUiTheme, type Project, type UiComponent } from '../src/core/model';
import { saveSlotLayout } from '../src/core/ui-collection-layout';
import { resolveUiLayout, uiPolygonBounds, uiRectPolygon, uiTransformPoint, type UiPixelRect } from '../src/core/ui-layout';
import { uiPageControllerProjection } from '../src/core/ui-logic';
import type { BuiltinUiPage } from '../src/core/ui-page-catalog';
import { parseProject, PROJECT_FILENAME } from '../src/desktop/project-store';

type UnityDoc = { id: string; type: number; body: string };
type Frame = UiPixelRect & { scaleX: number; scaleY: number };
const design = { width: 1920, height: 1080 };
const fields = ['x', 'y', 'width', 'height'] as const;
const root = fileURLToPath(new URL('../', import.meta.url));
const evidence = path.join(root, 'artifacts/hungry-lamb-kit-2026-11-27');
const output = path.join(evidence, 'source-layout.json');
const sceneRelative = 'Assets/Scenes/level0.unity';
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

function one<Item>(items: Item[], what: string): Item {
  assert.equal(items.length, 1, `${what} 应唯一，实际找到 ${items.length} 个。`);
  return items[0];
}

function field(doc: UnityDoc, key: string, indent = 2) {
  const value = new RegExp(`^ {${indent}}${key}: (.*)$`, 'm').exec(doc.body)?.[1];
  assert.notEqual(value, undefined, `Unity &${doc.id} 缺少字段 ${key}。`);
  return value!;
}

function reference(doc: UnityDoc, key: string) {
  const match = /^\{fileID: (-?\d+)\}$/.exec(field(doc, key));
  assert.ok(match, `Unity &${doc.id} 的 ${key} 不是本场景引用。`);
  return match[1];
}

function number(doc: UnityDoc, key: string, indent = 2) {
  const value = Number(field(doc, key, indent));
  assert.ok(Number.isFinite(value), `Unity &${doc.id} 的 ${key} 不是有限数值。`);
  return value;
}

function vector(doc: UnityDoc, key: string) {
  const raw = field(doc, key), values: Record<string, number> = {};
  for (const match of raw.matchAll(/([xyzw]):\s*([^,}\s]+)/g)) values[match[1]] = Number(match[2]);
  assert.ok(Number.isFinite(values.x) && Number.isFinite(values.y) && Object.values(values).every(Number.isFinite), `Unity &${doc.id} 的 ${key} 不是有效坐标。`);
  return values;
}

function unityScene(source: string) {
  const docs = new Map<string, UnityDoc>(), attached = new Map<string, UnityDoc[]>();
  const blocks = source.replaceAll('\r\n', '\n').split(/^--- !u!(\d+) &(-?\d+)\n/gm);
  for (let offset = 1; offset < blocks.length; offset += 3) {
    const doc = { type: Number(blocks[offset]), id: blocks[offset + 1], body: blocks[offset + 2] };
    if (![1, 4, 20, 114, 223, 224].includes(doc.type)) continue;
    assert.ok(!docs.has(doc.id), `Unity 文件编号重复：&${doc.id}`);
    docs.set(doc.id, doc);
    if (doc.type === 1) continue;
    const object = reference(doc, 'm_GameObject');
    if (!attached.has(object)) attached.set(object, []);
    attached.get(object)!.push(doc);
  }
  const related = (doc: UnityDoc) => attached.get(reference(doc, 'm_GameObject')) ?? [];
  const names = new Map<string, string>();
  function hierarchy(doc: UnityDoc, parents = new Set<string>()): string {
    if (names.has(doc.id)) return names.get(doc.id)!;
    assert.ok(!parents.has(doc.id), `Unity Transform 父级成环：&${doc.id}`);
    const object = docs.get(reference(doc, 'm_GameObject')), father = reference(doc, 'm_Father');
    assert.equal(object?.type, 1, `找不到 Unity &${doc.id} 的 GameObject。`);
    const parent = docs.get(father);
    assert.ok(father === '0' || parent && [4, 224].includes(parent.type), `找不到 Unity &${doc.id} 的 Transform 父级。`);
    const name = (parent ? hierarchy(parent, parents.add(doc.id)) + '/' : '') + field(object!, 'm_Name');
    names.set(doc.id, name);
    return name;
  }
  const transforms = [...docs.values()].filter(doc => doc.type === 224);
  const named = (fullPath: string) => one(transforms.filter(doc => hierarchy(doc) === fullPath), `原场景 ${fullPath}`);
  const cameras = new Map<string, { canvas: string; canvasId: string; cameraId: string; settingsId: string; width: number; height: number; pixelsToUnits: number; orthographicSize: number }>();
  function frame(doc: UnityDoc): Frame {
    const canvas = related(doc).find(part => part.type === 223);
    if (canvas) {
      const camera = docs.get(reference(canvas, 'm_Camera'));
      assert.ok(camera?.type === 20 && number(canvas, 'm_RenderMode') === 2 && number(camera, 'orthographic') === 1, `不支持 ${hierarchy(doc)} 的画布或相机投影。`);
      const settings = one(related(camera).filter(part => part.type === 114 && /^  pixelsToUnits:/m.test(part.body)), '原场景 UI 相机尺寸设置');
      const width = number(settings, 'width'), height = number(settings, 'height'), pixelsToUnits = number(settings, 'pixelsToUnits'), orthographicSize = number(camera, 'orthographic size');
      assert.deepEqual({ width, height }, design, '原作 UI 相机的设计分辨率已变化。');
      assert.ok(number(settings, 'isFlexible') === 0 && number(settings, 'zoom2D') === 1 && Math.abs(orthographicSize * 2 * pixelsToUnits - height) < .001, '原作相机的画幅或缩放不再对应设计像素。');
      const delta = vector(doc, 'm_SizeDelta'), scale = vector(doc, 'm_LocalScale'), position = vector(doc, 'm_AnchoredPosition'), pivot = vector(doc, 'm_Pivot');
      const unresolvedRoot = delta.x === 0 && delta.y === 0 && scale.x === 0 && scale.y === 0;
      const fixedRoot = delta.x === width && delta.y === height && Math.abs(scale.x * pixelsToUnits - 1) < .00001 && Math.abs(scale.y * pixelsToUnits - 1) < .00001;
      assert.ok((fixedRoot || unresolvedRoot) && position.x === 0 && position.y === 0 && pivot.x === .5 && pivot.y === .5, `${hierarchy(doc)} 不是已知的居中相机画布，不能按满屏处理。`);
      cameras.set(doc.id, { canvas: hierarchy(doc), canvasId: doc.id, cameraId: camera.id, settingsId: settings.id, width, height, pixelsToUnits, orthographicSize });
      return { x: 0, y: 0, width, height, scaleX: 1, scaleY: 1 };
    }
    const parent = docs.get(reference(doc, 'm_Father'));
    assert.ok(parent?.type === 224, `无法将 ${hierarchy(doc)} 定位到已知画布。`);
    const base = frame(parent), low = vector(doc, 'm_AnchorMin'), high = vector(doc, 'm_AnchorMax');
    const pivot = vector(doc, 'm_Pivot'), pos = vector(doc, 'm_AnchoredPosition'), delta = vector(doc, 'm_SizeDelta');
    const scale = vector(doc, 'm_LocalScale'), rotation = vector(doc, 'm_LocalRotation');
    assert.ok(scale.x > 0 && scale.y > 0 && rotation.x === 0 && rotation.y === 0 && rotation.z === 0 && Math.abs(rotation.w) === 1, `${hierarchy(doc)} 含镜像、塌陷或旋转，不静默按无旋转矩形比较。`);
    const scaleX = base.scaleX * scale.x, scaleY = base.scaleY * scale.y;
    const width = (base.width / base.scaleX * (high.x - low.x) + delta.x) * scaleX;
    const height = (base.height / base.scaleY * (high.y - low.y) + delta.y) * scaleY;
    const anchorX = low.x + (high.x - low.x) * pivot.x, anchorY = low.y + (high.y - low.y) * pivot.y;
    return { x: base.x + base.width * anchorX + pos.x * base.scaleX - width * pivot.x,
      y: base.y + base.height * (1 - anchorY) - pos.y * base.scaleY - height * (1 - pivot.y), width, height, scaleX, scaleY };
  }
  function grid(doc: UnityDoc, mode: 'fixed' | 'fit') {
    const layout = one(related(doc).filter(part => part.type === 114 && /^  m_CellSize:/m.test(part.body)), `${hierarchy(doc)} GridLayoutGroup`);
    const rect = frame(doc), cell = vector(layout, 'm_CellSize'), gap = vector(layout, 'm_Spacing');
    const padding = { left: number(layout, 'm_Left', 4), right: number(layout, 'm_Right', 4), top: number(layout, 'm_Top', 4), bottom: number(layout, 'm_Bottom', 4) };
    const fixed = mode === 'fixed', alignment = number(layout, 'm_ChildAlignment');
    assert.deepEqual([number(layout, 'm_Enabled'), number(layout, 'm_Constraint'), number(layout, 'm_StartCorner'), number(layout, 'm_StartAxis')], [1, fixed ? 1 : 0, 0, fixed ? 1 : 0], '原场景网格约束或布局方向已经变化。');
    assert.ok(Number.isInteger(alignment) && alignment >= 0 && alignment <= 8 && cell.x > 0 && cell.y > 0, '网格单元或对齐值无效。');
    const availableWidth = rect.width / rect.scaleX - padding.left - padding.right, availableHeight = rect.height / rect.scaleY - padding.top - padding.bottom;
    const columns = fixed ? number(layout, 'm_ConstraintCount') : Math.floor((availableWidth + gap.x + .001) / (cell.x + gap.x));
    const rows = Math.floor((availableHeight + gap.y + .001) / (cell.y + gap.y));
    assert.deepEqual([columns, rows], [4, 1], `${hierarchy(doc)} 的有效容量不再是单排四列。`);
    const leadingX = padding.left + (availableWidth - columns * cell.x - (columns - 1) * gap.x) * ((alignment % 3) / 2);
    const leadingY = padding.top + (availableHeight - cell.y) * (Math.floor(alignment / 3) / 2);
    const cells = Array.from({ length: columns }, (_, column) => ({ x: rect.x + rect.scaleX * (leadingX + column * (cell.x + gap.x)), y: rect.y + rect.scaleY * leadingY,
      width: rect.scaleX * cell.x, height: rect.scaleY * cell.y }));
    return { path: hierarchy(doc), layoutId: layout.id, frame: rect, columns, rows, cell, gap, padding, alignment, cells };
  }
  function galleryRows(doc: UnityDoc) {
    const room = docs.get(reference(doc, 'm_Father'))!;
    const selector = one(related(room).filter(part => /^  layeredGridPage:/m.test(part.body)), '原作画廊的排列模式');
    const layered = one(related(doc).filter(part => /^  gridUp:/m.test(part.body) && /^  gridDown:/m.test(part.body)), '原作画廊上下排控制器');
    assert.ok(number(selector, 'isLayered') === 1 && reference(selector, 'layeredGridPage') === layered.id, '原作画廊已不使用当前上下交错的网格。');
    return ['gridUp', 'gridDown'].map(key => {
      const layout = docs.get(reference(layered, key));
      assert.ok(layout?.type === 114, `${key} 未连接到场景网格组件。`);
      const transform = one(related(layout).filter(part => part.type === 224), `${key} RectTransform`);
      const row = grid(transform, 'fit');
      assert.equal(row.layoutId, layout.id);
      return row;
    });
  }
  return { named, frame, grid, galleryRows, cameras };
}

type Case = { page: BuiltinUiPage; control: string; source: string; kind: UiComponent['kind']; mode?: 'save' | 'load'; action?: UiComponent['action']; grid?: true };
const cases: Record<string, Case[]> = {
  '存读档底图': [{ page: 'save', control: 'hl_save_background', source: 'Canvas-AdvUI/SaveLoad', kind: 'image' }],
  '存档与读档题字': [
    { page: 'save', control: 'hl_save_title', source: 'Canvas-AdvUI/SaveLoad/Save/Image', kind: 'image', mode: 'save' },
    { page: 'save', control: 'hl_load_title', source: 'Canvas-AdvUI/SaveLoad/Load/Image', kind: 'image', mode: 'load' },
  ],
  '存读档返回': [{ page: 'save', control: 'hl_save_back', source: 'Canvas-AdvUI/SaveLoad/ButtonBack', kind: 'button', action: 'return' }],
  '存读档四列': [{ page: 'save', control: 'hl_save_slots', source: 'Canvas-AdvUI/SaveLoad/GridPage/Grid', kind: 'saveSlots', grid: true }],
  '设置题字': [{ page: 'preferences', control: 'hl_settings_title', source: 'Canvas-AdvUI/Config/BG/Title', kind: 'image' }],
  '历史题字': [{ page: 'history', control: 'hl_history_title', source: 'AdvEngine/UI/BackLog/Title', kind: 'image' }],
  '画廊题字': [{ page: 'gallery', control: 'hl_gallery_title', source: 'Canvas-AdvUI/Gallery/CgGallery/Title', kind: 'image' }],
  '画廊交错八格': [{ page: 'gallery', control: 'hl_gallery_items', source: 'Canvas-AdvUI/Gallery/CgGallery/GridPage_Layered', kind: 'galleryGrid', grid: true }],
  '思绪整理返回': [{ page: 'flowchart', control: 'hl_flow_back', source: 'Canvas-AdvUI/UI_PlotMap/BtnBack', kind: 'button', action: 'return' }],
};

function compare(expected: UiPixelRect, actual: UiPixelRect, tolerance: UiPixelRect) {
  const source = Object.fromEntries(fields.map(key => [key, expected[key]]));
  const delta = Object.fromEntries(fields.map(key => [key, actual[key] - expected[key]]));
  const passed = fields.every(key => Number.isFinite(delta[key]) && Math.abs(delta[key]) <= tolerance[key] + 1e-7);
  return { source, project: actual, delta, passed };
}

function observe(scene: ReturnType<typeof unityScene>, project: Project, spec: Case) {
  const { page, control, source } = spec, node = scene.named(source);
  const theme = effectiveUiTheme(project.ui);
  assert.ok(theme.pages?.[page]?.layout === 'custom' && !theme.disabledPages?.includes(page), `样品未启用自定义页面：${page}`);
  const { components, problems } = uiPageControllerProjection(project, `ui:${page}`);
  assert.equal(problems.length, 0, `样品 ${page} 页的组件接线无效。`);
  const part = one(components.filter(value => value.id === control), `${page}/${control}`);
  assert.equal(part.kind, spec.kind, '控件不再提供所测的外观或输入。');
  if (spec.kind === 'image') assert.ok(part.assetId && project.assets.some(asset => asset.id === part.assetId && asset.kind === 'image'), '应测量本机样品的实际图片组件，而非结构包占位。');
  if (spec.action) assert.equal(part.action, spec.action, '所测按钮不是实际返回操作。');
  if (spec.mode) assert.equal(components.find(value => value.id === part.objectId)?.saveMode ?? part.saveMode, spec.mode, '题字未区分存档和读档模式。');
  const geometry = resolveUiLayout(components, { width: project.width, height: project.height }).get(control);
  assert.ok(geometry && !geometry.clippedOut && geometry.width > 0 && geometry.height > 0, `设计图上无可量测矩形：${page}/${control}`);
  const tolerance = { x: spec.kind === 'saveSlots' ? 1 : .5, y: .5, width: .5, height: .5 };
  const info = { transformId: node.id, ownerId: part.objectId, tolerance, units: '设计像素' };
  if (!spec.grid) {
    const measurement = compare(scene.frame(node), geometry.bounds, tolerance);
    return { ...info, passed: measurement.passed, measurements: [measurement], deviationPolicy: '最多半个设计像素，允许小数原坐标取至最近整数；不按百分比放宽。' };
  }
  const worldRect = (local: UiPixelRect) => uiPolygonBounds(uiRectPolygon(local).map(point => uiTransformPoint(geometry.matrix, point)));
  if (spec.kind === 'galleryGrid') {
    const sourceRows = scene.galleryRows(node), sourceCells = sourceRows.flatMap(row => row.cells);
    const actual = galleryLayout(project, part, geometry).cells.map(cell => worldRect({ x: cell.x * geometry.width, y: cell.y * geometry.height, width: cell.width * geometry.width, height: cell.height * geometry.height }));
    const measurements = sourceCells.map((rect, index) => actual[index] ? compare(rect, actual[index], tolerance) : { source: rect, project: null, delta: null, passed: false });
    return { ...info, passed: actual.length === sourceCells.length && measurements.every(item => item.passed), measurements, sourceRows, sampleCellCount: actual.length,
      deviationPolicy: '按照原作正在使用的双排控制器分别计算上下排的容量、首格及后续步距，不将未使用的单网格当作参照。半像素容差仅用于小数坐标取整。比较八个设计槽位，不要求作品有八幅可解锁图像。' };
  }
  const sourceGrid = scene.grid(node, 'fixed'), actual = saveSlotLayout(project, part, geometry);
  const countsMatch = sourceGrid.columns === actual.columns && sourceGrid.rows === actual.rows;
  const cells = Array.from({ length: actual.columns * actual.rows }, (_, index) => {
    const local = { x: actual.gridLeft + index % actual.columns * (actual.cellWidth + actual.gapX), y: actual.gridTop + Math.floor(index / actual.columns) * (actual.cellHeight + actual.gapY), width: actual.cellWidth, height: actual.cellHeight };
    return worldRect(local);
  });
  const measurements = sourceGrid.cells.map((rect, index) => cells[index] ? compare(rect, cells[index], tolerance) : { source: rect, project: null, delta: null, passed: false });
  return { ...info, passed: countsMatch && measurements.every(item => item.passed), measurements,
    sourceGrid, sampleGrid: { rows: actual.rows, columns: actual.columns, cellWidth: actual.cellWidth, cellHeight: actual.cellHeight, gapX: actual.gapX, gapY: actual.gapY },
    deviationPolicy: '四张满页卡片按 GridLayoutGroup 的缩放、padding、排列和对齐推算，不使用场景中单个模板的临时位置。卡宽高取整各最多半像素，整排居中使最外列 X 可相差至 1 像素。列、行数量必须完全一致。' };
}

function within(parent: string, child: string) {
  const relative = path.relative(parent, child);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

const checks: Record<string, unknown>[] = [];
const report: Record<string, unknown> = { status: 'running', design, sceneRelative, checks,
  scope: '静态设计外框，以左上为原点且 Y 向下；不是 Unity 或 Ren’Py 实机截图、精灵可见像素、字形或点击透明区域的证明。源场景两类世界空间 Canvas 以连接的正交 UI 相机为设计画幅；导出为零的根不作零尺寸画面。',
  notCompared: ['记录条数、行高、滚动位置、剧情图节点与连线由运行数据生成，不能拿场景中的示例项当对照。', '四列卡片只核对满页外框；页码及槽位内容随实际存档变化，保存、载入等行为另行实机验收。'],
};
try {
  const exportRoot = process.env.VNS_HUNGRY_LAMB_REFERENCE_EXPORT, input = process.env.VNS_HUNGRY_LAMB_PROJECT;
  assert.ok(exportRoot && input, '请同时指定 VNS_HUNGRY_LAMB_REFERENCE_EXPORT（Unity 导出根）与 VNS_HUNGRY_LAMB_PROJECT（新版样品 project.vns.json）。');
  const allowedInput = (file: string) => path.basename(file) === PROJECT_FILENAME && (!within(root, file) || within(evidence, file));
  assert.ok(allowedInput(path.resolve(input)), '样品必须是明确指定的工程；编辑器目录内只允许本轮证据根。');
  assert.ok(!within(root, path.resolve(exportRoot)), '原作导出必须在编辑器仓库外，不能读取旧验收目录。');
  const canonicalExport = await fs.realpath(exportRoot);
  assert.ok(!within(root, canonicalExport) && !within(canonicalExport, root), '只读原作导出与编辑器证据目录必须分开。');
  const sceneFile = await fs.realpath(path.join(canonicalExport, sceneRelative)), projectFile = await fs.realpath(input);
  assert.ok(path.relative(path.join(canonicalExport, sceneRelative), sceneFile) === '' && allowedInput(projectFile), '输入链接不能重定向到其他场景或证据目录。');
  const [sceneBytes, projectBytes] = await Promise.all([fs.readFile(sceneFile), fs.readFile(projectFile)]);
  Object.assign(report, { sceneFile, sceneSha256: hash(sceneBytes), projectFile, projectSha256: hash(projectBytes) });
  const scene = unityScene(sceneBytes.toString('utf8')), project = parseProject(JSON.parse(projectBytes.toString('utf8'))).project;
  assert.deepEqual({ width: project.width, height: project.height }, design, '样品必须使用原场景设计分辨率。');
  for (const [name, group] of Object.entries(cases)) {
    const results = group.map(spec => {
      try { return { ...spec, ...observe(scene, project, spec) }; }
      catch (error) { return { ...spec, passed: false, error: message(error) }; }
    });
    checks.push({ name, passed: results.every(result => result.passed), results });
  }
  report.cameras = [...scene.cameras.values()];
  const [sceneAfter, projectAfter] = await Promise.all([fs.readFile(sceneFile), fs.readFile(projectFile)]);
  Object.assign(report, { finalSceneSha256: hash(sceneAfter), finalProjectSha256: hash(projectAfter) });
  assert.ok(report.finalSceneSha256 === report.sceneSha256 && report.finalProjectSha256 === report.projectSha256, '验收期间输入发生了变化。');
  const failures = checks.filter(result => !result.passed);
  assert.equal(failures.length, 0, `设计外框未通过：${failures.map(result => result.name).join('、')}`);
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = message(error); console.error(report.error); process.exitCode = 1;
}
assert.equal(path.relative(await fs.realpath(root), await fs.realpath(path.dirname(evidence))), 'artifacts', '不得经链接在其他目录创建报告。');
await fs.mkdir(evidence, { recursive: true });
assert.equal(path.relative(await fs.realpath(root), await fs.realpath(evidence)), path.join('artifacts', 'hungry-lamb-kit-2026-11-27'), '报告目录不得经链接离开本轮证据根。');
const previous = await fs.lstat(output).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; });
assert.ok(!previous || previous.isFile() && previous.nlink === 1, '不覆盖链接或非普通报告文件。');
await fs.writeFile(output, JSON.stringify(report, null, 2) + '\n');
console.log(output);
