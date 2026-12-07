import assert from 'node:assert/strict';
import { createBlueprintGraph } from '../../src/core/blueprint';
import type { BlueprintGraph, BlueprintNode, UiComponent, UiTransform } from '../../src/core/model';
import { resolveUiLayout, uiGeometryContains, uiTransformPoint, type UiPoint } from '../../src/core/ui-layout';
import { createUiEventGraph, ensureUiClickEvent } from '../../src/core/ui-logic';
import { readUiTransformInput, uiTransformDesignValue } from '../../src/core/ui-transform-input';
import { pythonLiteral as py } from '../../src/runtime/literals';
import { nativeHeader, nativeSuite, nativeWidget } from './ui-preset-native-cases';
import { ux26OverlayCase } from './ux26-native-overlay';
import { checkPixel, closeNumbers, link, mint, node, observationHelpers, openPage, paper, startStory, stationButton, stationPage, stationProject, trace, variable, type Ux26NativeSuite } from './ux26-native-shared';

const position = (point: UiPoint) => `(${Math.round(point.x)}, ${Math.round(point.y)})`;

export function ux26LayoutCases(directory: string, legacy: boolean): Ux26NativeSuite {
  const { project } = stationProject(legacy ? 'direct' : 'stack');
  const page = stationPage(project, 'survey_page', legacy ? '旧版测量台' : '测量台的位置与角度');
  const buoy = stationButton(page, 'survey_buoy', '观测浮标', .13, .83);
  buoy.root.layout = { version: 1, pivotX: .5, pivotY: .5 };
  variable(project, 'surveys', 0); variable(project, 'orders', '');
  const definition = { pageId: page.id, parameterId: 'location' };
  const first: UiTransform = { x: .23, y: .42, width: .22, rotation: 5 }, second: UiTransform = { x: .41, y: .52, width: .18, scaleX: .93, rotation: -18 };
  project.ui.pageInterfaces = { [page.id]: { version: 1, inputs: [{ id: 'location', name: '浮标位置', direction: 'input', dataType: 'uiTransform', required: false, defaultValue: first }], outputs: [] } };
  buoy.root.transformInput = legacy ? definition : { stack: { version: 1, type: 'uiTransform', base: { kind: 'pageInput', ...definition }, modifiers: [
    { kind: 'transform', id: 'offset', operation: 'offset', value: { x: .13, rotation: 22 } },
    { kind: 'transform', id: 'widen', operation: 'scale', value: { x: 1.25, scaleX: 1.32, scaleY: .8 } },
    { kind: 'transform', id: 'disabled', operation: 'override', value: { x: 10, rotation: 180 }, enabled: false },
    { kind: 'transform', id: 'height', operation: 'override', value: { height: .165 } },
  ] } };
  const graph = createUiEventGraph(project, page.id, '按下浮标');
  const press = ensureUiClickEvent(project, graph, buoy.receiver.id, page.id), increment = node(graph, 'math', { operation: 'add', b: 1 });
  const set = node(graph, 'setVariable', { variableId: 'surveys' });
  link(project, graph, node(graph, 'getVariable', { variableId: 'surveys' }), 'value', increment, 'a');
  link(project, graph, increment, 'result', set, 'value'); link(project, graph, press, 'exec', set);

  const geometry = (input: UiTransform) => {
    const sparse = readUiTransformInput(project, page.id, buoy.root, { page: { id: page.id, instance: 1, inputs: { location: input }, variables: {} } });
    const pose = { ...uiTransformDesignValue(project, buoy.root), ...sparse };
    const projected: UiComponent = { ...buoy.root, x: pose.x!, y: pose.y!, width: pose.width!, height: pose.height!, layout: { ...buoy.root.layout!, rotation: pose.rotation, scaleX: pose.scaleX, scaleY: pose.scaleY } };
    const rows = resolveUiLayout(page.components.map(item => item === buoy.root ? projected : item), project);
    const area = rows.get(buoy.receiver.id); assert.ok(area);
    const inside = uiTransformPoint(area.renderMatrix, { x: area.width * .13, y: area.height * .27 });
    const old = { x: project.width * buoy.root.x, y: project.height * buoy.root.y };
    assert.ok(uiGeometryContains(area, inside) && !uiGeometryContains(area, old));
    const corner = { x: area.bounds.x + 2, y: (pose.rotation ?? 0) < 0 ? area.bounds.y + 2 : area.bounds.y + area.bounds.height - 2 };
    assert.ok(!uiGeometryContains(area, corner), '包围框的空角需要落在旋转的按钮外');
    return { inside, old, corner, bounds: Object.values(area.bounds), matrix: [...area.renderMatrix], fields: [pose.x!, pose.y!, pose.width!, pose.height!, pose.scaleX!, pose.scaleY!, pose.rotation!] };
  };
  const poses = [geometry(first), geometry(second)];
  closeNumbers(poses[0].fields, legacy ? [.23, .42, .22, .13, 1, 1, 5] : [.45, .42, .22, .165, 1.32, .8, 27], '第一组变换的作者预期');
  closeNumbers(poses[1].fields, legacy ? [.41, .52, .18, .13, .93, 1, -18] : [.675, .52, .18, .165, .93 * 1.32, .8, 4], '第二组变换的作者预期');
  const prefix = legacy ? 'direct' : 'stack';
  const geometryCases = (index: number, count: number) => {
    const { inside, old, corner } = poses[index];
    const id = py(buoy.receiver.id), name = `${prefix}-${index + 1}`;
    return [`pause until eval qa_hit(${id}, ${position(inside)})`, `assert eval not qa_hit(${id}, ${position(old)}) and not qa_hit(${id}, ${position(corner)})`,
      `$ qa_geometry(${py(name)}, ${position(inside)}, ${position(old)}, ${position(corner)})`, 'move pos (8,8)', `screenshot ${py(name)}`,
      `click pos ${position(old)}`, `click pos ${position(corner)}`, `assert eval vn_var_surveys == ${count}`, `click pos ${position(inside)}`, `pause until eval vn_var_surveys == ${count + 1}`];
  };
  const cases: [string, string[]][] = [[prefix + '_poses_real_pixels_and_clicks', [
    ...startStory, ...openPage(page.id), ...geometryCases(0, 0), `$ renpy.session["ux26_prior_page"] = vn_ui_page_token(${py(page.id)})`,
    `$ vn_ui_close_page(${py(page.id)}, "", "navigated", force=True)`, `pause until eval ${py(page.id)} not in vn_ui_open_pages`, ...openPage(page.id, { location: second }),
    `assert eval renpy.session["ux26_prior_page"] != vn_ui_page_token(${py(page.id)})`, ...geometryCases(1, 1), 'assert eval vn_var_surveys == 2',
  ]]];
  if (legacy) {
    function appendMark(owner: BlueprintGraph, entry: BlueprintNode, mark: string) {
      const word = node(owner, 'formatText', { format: '{value}' + mark }), change = node(owner, 'setVariable', { variableId: 'orders' });
      link(project, owner, node(owner, 'getVariable', { variableId: 'orders' }), 'value', word, 'value'); link(project, owner, word, 'text', change, 'value'); link(project, owner, entry, 'exec', change);
    }
    const step = (mark: string) => { const owner = createBlueprintGraph('function', '记录' + mark); project.blueprints.push(owner); appendMark(owner, owner.nodes[0], mark); return owner.id; };
    const button: UiComponent = { id: 'legacy_submit', page: 'custom', kind: 'button', text: '提交旧式记录', x: .64, y: .73, width: .27, height: .1,
      events: { beforeClick: step('前'), onClick: step('回') }, action: 'blueprint', blueprintId: step('主'), confirmBeforeClick: { inputs: { message: '要提交这份旧式记录吗？' } } };
    page.components.push(button); appendMark(graph, ensureUiClickEvent(project, graph, button.id, page.id), '事');
    cases.push(['legacy_guard_cancels_and_preserves_click_order', [...startStory, ...openPage(page.id), nativeWidget(button.id), 'pause until screen "confirm"', 'assert eval vn_var_orders == ""', 'screenshot "direct-confirm"',
      'click id "vn_confirm_no" pos (.5,.5)', 'pause until eval renpy.get_screen("confirm") is None', 'assert eval vn_var_orders == ""', nativeWidget(button.id), 'pause until screen "confirm"', 'click id "vn_confirm_yes" pos (.5,.5)', 'pause until eval vn_var_orders == "前事回主"', 'pause .12', 'assert eval vn_var_orders == "前事回主"', '$ qa_trace("direct-order", value=vn_var_orders)']]);
  }
  const overlay = legacy ? undefined : ux26OverlayCase(project);
  if (overlay) cases.push(overlay.command);
  const helpers = observationHelpers + `    def qa_geometry(name, inside, old, corner):
        root, target = ${py(buoy.root.id)}, ${py(buoy.receiver.id)}
        row = vn_ui_layout_row(target)
        qa_trace(name, token=vn_ui_page_token(${py(page.id)}), fields=[vn_ui_get(root, field) for field in ("x","y","width","height","scaleX","scaleY","layoutRotation")], matrix=list(row["renderMatrix"]), bounds=list(row["bounds"]), hits=[qa_hit(target, point) for point in (inside, old, corner)])
` + (overlay?.helpers ?? '');
  return { project, minimumFormat: legacy ? 22 : 26, ...nativeSuite(cases, nativeHeader(directory, helpers)), compare: async output => {
    const comparisons: unknown[] = [], tokens = new Set<number>();
    for (const [index, editor] of poses.entries()) {
      const name = `${prefix}-${index + 1}`, native = await trace<{ token: number; fields: number[]; bounds: number[]; matrix: number[]; hits: boolean[] }>(output, name);
      const errors = [closeNumbers(native.fields, editor.fields, name), closeNumbers(native.bounds, editor.bounds, name), closeNumbers(native.matrix, editor.matrix, name)];
      assert.deepEqual(native.hits, [true, false, false]); tokens.add(native.token);
      comparisons.push({ name, native, editor, errors, pixels: [await checkPixel(output, name, editor.inside, mint, project), await checkPixel(output, name, editor.old, paper, project)] });
    }
    assert.equal(tokens.size, poses.length);
    if (overlay) comparisons.push(...await overlay.compare(output));
    if (legacy) { const observed = await trace(output, 'direct-order'); assert.deepEqual(observed, { value: '前事回主' }); comparisons.push({ name: '旧式确认和点击顺序', observed }); }
    return comparisons;
  } };
}
