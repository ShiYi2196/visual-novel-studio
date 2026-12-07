import assert from 'node:assert/strict';
import type { CustomUiPage, Project, UiComponent, UiTransform } from '../../src/core/model';
import { findUiAnimationPreset, sampleUiAnimationPreset } from '../../src/core/ui-animation-presets';
import { confirmationMessageParameter } from '../../src/core/ui-confirmation';
import { buildUiConfirmationLayout } from '../../src/core/ui-confirmation-layout';
import { resolveUiLayout, uiGeometryContains, uiTransformPoint, type UiPoint } from '../../src/core/ui-layout';
import { createUiEventGraph, ensureUiClickEvent, ensureUiPageEvent } from '../../src/core/ui-logic';
import { uiPageOpeningPresets } from '../../src/core/ui-page-opening';
import { readUiTransformInput, uiTransformDesignValue } from '../../src/core/ui-transform-input';
import { pythonLiteral as py } from '../../src/runtime/literals';
import { closeNumbers, link, mint, node, startStory, stationButton, trace, variable } from './ux26-native-shared';

type Owner = ['page' | 'native', string, number];
type HostTrace = { owner: Owner; inputs: { message: string; placement: UiTransform }; fields: number[]; stampMatrix: number[]; yesBounds: number[]; opacity: number; elapsed: number | null };
type PairTrace = { lower: HostTrace; upper: HostTrace | null; count: number; source: string; closed: string; yes: number; no: number; held: Owner | null };

export function ux26OverlayCase(project: Project) {
  const pageId = 'station_receipt', layout = buildUiConfirmationLayout({ pageId, makeId: role => 'receipt_' + role, colors: { background: '#274354', accent: mint } });
  const page: CustomUiPage = { id: pageId, name: '观测回执', modal: true, opening: { ...uiPageOpeningPresets.dialog.value }, cancellation: { escape: true, backdrop: false }, components: layout.components };
  project.ui.customPages.push(page);
  const window = page.components.find(component => component.id === layout.windowRootId)!;
  page.components.find(component => component.objectId === layout.maskRootId && component.kind === 'image')!.style = { background: '#00000055' };
  const stamp = stationButton(page, 'receipt_stamp', '盖章', .31, .435, '#9c6541');
  Object.assign(stamp.root, { parentId: window.id, width: .38, height: .215 });
  const body = page.components.find(component => component.id === layout.objectId)!;
  Object.assign(body, { y: .06, height: .36 });
  (project.ui.pageInterfaces ??= {})[pageId] = { version: 1, inputs: [confirmationMessageParameter(), { id: 'placement', direction: 'input', name: '窗口位置', dataType: 'uiTransform', required: false, defaultValue: {} }], outputs: [] };
  window.transformInput = { stack: { version: 1, type: 'uiTransform', base: { kind: 'pageInput', pageId, parameterId: 'placement' }, modifiers: [
    { kind: 'transform', id: 'shift', operation: 'offset', value: { x: .015, rotation: 2 } }, { kind: 'transform', id: 'stretch', operation: 'scale', value: { scaleX: 1.04 } },
  ] } };
  const lower = { message: '潮汐观测单', placement: { x: -.265, y: -.07, width: .34, rotation: -6, opacity: .9 } };
  const upper = { message: '交班复核单', placement: { x: .22, y: .055, width: .38, rotation: 4, scaleX: .95 } };
  variable(project, 'stamp_source', ''); variable(project, 'stamp_count', 0); variable(project, 'closed_input', '');
  const graph = createUiEventGraph(project, pageId, '观测回执');
  const read = node(graph, 'getPageInput', { pageId, parameterId: 'message' }), write = node(graph, 'setVariable', { variableId: 'stamp_source' });
  const count = node(graph, 'setVariable', { variableId: 'stamp_count' }), plus = node(graph, 'math', { operation: 'add', b: 1 });
  link(project, graph, ensureUiClickEvent(project, graph, stamp.receiver.id, pageId), 'exec', write); link(project, graph, read, 'value', write, 'value');
  link(project, graph, write, 'exec_out', count); link(project, graph, node(graph, 'getVariable', { variableId: 'stamp_count' }), 'value', plus, 'a'); link(project, graph, plus, 'result', count, 'value');
  const close = ensureUiPageEvent(project, pageId, page.name, 'closeRequested'), duration = 3.5, presetId = 'builtin_fade_out';
  const fade = node(close.graph, 'playUiAnimationPreset', { componentId: window.id, presetId, duration, wait: true });
  const remember = node(close.graph, 'setVariable', { variableId: 'closed_input' });
  link(project, close.graph, close.node, 'exec', fade); link(project, close.graph, fade, 'exec_out', remember);
  link(project, close.graph, node(close.graph, 'getPageInput', { pageId, parameterId: 'message' }), 'value', remember, 'value');

  const fields = ['x', 'y', 'width', 'height', 'scaleX', 'scaleY', 'rotation', 'opacity'] as const;
  const geometry = (inputs: typeof lower | typeof upper, instance: number, confirmation: boolean) => {
    const values = { ...uiTransformDesignValue(project, window), ...readUiTransformInput(project, pageId, window, { page: { id: pageId, inputs, instance, variables: {}, confirmation } }) };
    const projected: UiComponent = { ...window, x: values.x!, y: values.y!, width: values.width!, height: values.height!, layout: { ...window.layout!, rotation: values.rotation, scaleX: values.scaleX, scaleY: values.scaleY } };
    const rows = resolveUiLayout(page.components.map(component => component === window ? projected : component), project);
    const button = rows.get(stamp.receiver.id)!, yes = rows.get(layout.buttonIds.confirmYes!)!, no = rows.get(layout.buttonIds.confirmNo!)!;
    const center = (row: typeof button) => uiTransformPoint(row.renderMatrix, { x: row.width / 2, y: row.height / 2 });
    return { fields: fields.map(field => values[field]!), stamp: center(button), yes: center(yes), no: center(no), button, stampMatrix: [...button.renderMatrix], yesBounds: Object.values(yes.bounds) };
  };
  const left = geometry(lower, 1, false), right = geometry(upper, 2, true);
  closeNumbers(left.fields, [-.25, -.07, .34, .4, 1.04, 1, -4, .9], lower.message);
  closeNumbers(right.fields, [.235, .055, .38, .4, .95 * 1.04, 1, 6, 1], upper.message);
  assert.ok(!uiGeometryContains(left.button, right.stamp) && !uiGeometryContains(right.button, left.stamp));
  const pos = (point: UiPoint) => `(${Math.round(point.x)}, ${Math.round(point.y)})`;
  const lowerPos = pos(left.stamp), upperPos = pos(right.stamp), target = py(stamp.receiver.id), pageRef = py(pageId), windowRef = py(window.id);
  const upperReady = `qa_receipt_hit("native", ${target}, ${upperPos})`, lowerReady = `qa_receipt_hit("page", ${target}, ${lowerPos})`;
  const command: [string, string[]] = ['same_template_pointer_and_wait_scoped_to_each_transform', [
    ...startStory, `$ vn_ui_open_page(${pageRef}, False, ${py(lower)}, {"presentation":"overlay", "input":"controls", "wait":False, "closeOnEscape":False})`, `pause until eval ${lowerReady}`,
    `click pos ${lowerPos}`, `pause until eval (vn_var_stamp_count, vn_var_stamp_source) == (1, ${py(lower.message)})`, `move pos ${lowerPos}`, 'run Function(renpy.test.testmouse.press_mouse, 1)',
    'pause until eval qa_receipt_gesture() == qa_receipt_key("page")', '$ qa_receipt_trace("stack-lower-held")',
    `$ layout.yesno_screen(${py(upper.message)}, yes=Function(qa_receipt_answer, True), no=Function(qa_receipt_answer, False), page_id=${pageRef}, inputs=${py(upper)})`,
    'pause until screen "confirm"', `pause until eval ${upperReady}`, 'assert eval qa_receipt_gesture() is None',
    `move pos ${upperPos}`, 'run Function(renpy.test.testmouse.release_mouse, 1)', `click pos ${lowerPos}`, `assert eval not ${lowerReady} and (vn_var_stamp_count, vn_var_stamp_source) == (1, ${py(lower.message)})`,
    `assert eval ${py(upper.message)} in vns_test_rendered_texts("confirm") and ${py(lower.message)} in vns_test_rendered_texts("vn_blueprint_pages")`, `move pos ${upperPos}`, 'run Function(renpy.test.testmouse.press_mouse, 1)',
    'pause until eval qa_receipt_gesture() == qa_receipt_key("native")', '$ qa_receipt_trace("stack-upper-held")', 'run Function(renpy.test.testmouse.release_mouse, 1)',
    `pause until eval (vn_var_stamp_count, vn_var_stamp_source) == (2, ${py(upper.message)})`, 'move pos (8,8)', 'screenshot "stack-two-hosts"',
    `click pos ${pos(right.yes)}`, 'pause until eval qa_receipt_closing() and .15 < qa_receipt_elapsed() < 1.8',
    `assert eval not ${lowerReady} and not ${upperReady} and qa_receipt_gesture() is None`,
    '$ qa_receipt_trace("stack-exit-locked")', 'screenshot "stack-exit-locked"', `click pos ${upperPos}`, `click pos ${pos(right.no)}`, `click pos ${lowerPos}`, 'keysym "K_ESCAPE"',
    'assert eval qa_receipt_closing() and (vn_var_stamp_count, vn_var_closed_input, qa_receipt_yes, qa_receipt_no) == (2, "", 0, 0)',
    'pause until eval renpy.get_screen("confirm") is None', `assert eval (vn_var_closed_input, qa_receipt_yes, qa_receipt_no) == (${py(upper.message)}, 1, 0)`,
    `pause until eval ${lowerReady}`, `click pos ${lowerPos}`, `pause until eval (vn_var_stamp_count, vn_var_stamp_source) == (3, ${py(lower.message)})`,
    '$ qa_receipt_trace("stack-lower-returned")', 'move pos (8,8)', 'screenshot "stack-lower-returned"', `$ vn_ui_close_page(${pageRef}, "", "navigated", force=True)`, `assert eval ${pageRef} not in vn_ui_open_pages`,
  ]];
  const helpers = `    def qa_receipt_key(kind):
        if kind == "page": token = vn_ui_page_token(${pageRef})
        else: token = (vn_ui_confirmation_current(${pageRef}) or {}).get("token")
        return (kind, ${pageRef}, token) if token is not None else None
    def qa_receipt_hit(kind, identity, point):
        hit = qa_engine.display.render.focus_at_point(*point)
        screen = renpy.get_screen("confirm" if kind == "native" else "vn_blueprint_pages")
        return bool(hit and screen and screen.base_widgets.get("vn_component_" + identity) is hit.widget and getattr(hit.widget, "vn_value_owner", None) == qa_receipt_key(kind) and hit.widget.vn_available())
    def qa_receipt_gesture():
        button = qa_engine.display.focus.get_grab()
        task = getattr(button, "vn_gesture_task", None)
        return vn_ui_interface_key(task) if task and getattr(button, "vn_held", False) else None
    def qa_receipt_elapsed():
        return vn_ui_preset_playbacks.get((qa_receipt_key("native"), ${windowRef}), {}).get("elapsed", 0)
    def qa_receipt_closing():
        key = qa_receipt_key("native")
        return bool(key and vn_ui_preset_close_blocked(key))
    def qa_receipt_answer(accepted):
        global qa_receipt_yes, qa_receipt_no
        if accepted: qa_receipt_yes += 1
        else: qa_receipt_no += 1
    def qa_receipt_observe(kind):
        owner = qa_receipt_key(kind)
        if not owner: return None
        get = __import__("functools").partial(vn_ui_preset_display, owner=owner)
        stamp = vn_ui_layout_row(${target}, get)
        yes = vn_ui_layout_row(${py(layout.buttonIds.confirmYes)}, get)
        state = vn_ui_preset_playbacks.get((owner, ${windowRef}), {})
        return dict(owner=owner, inputs=vn_ui_interface_records[owner]["inputs"], stampMatrix=list(stamp["renderMatrix"]), yesBounds=list(yes["bounds"]), fields=[vn_ui_get(${windowRef}, prop, owner=owner) for prop in ${py(fields.map(field => field === 'rotation' ? 'layoutRotation' : field))}], opacity=get(${windowRef}, "opacity"), elapsed=state.get("elapsed"))
    def qa_receipt_trace(name):
        qa_trace(name, lower=qa_receipt_observe("page"), upper=qa_receipt_observe("native"), count=vn_var_stamp_count, source=vn_var_stamp_source, closed=vn_var_closed_input, yes=qa_receipt_yes, no=qa_receipt_no, held=qa_receipt_gesture())
default qa_receipt_yes = 0
default qa_receipt_no = 0
`;
  return { command, helpers, compare: async (directory: string) => {
    const comparisons: unknown[] = [], preset = findUiAnimationPreset(project.ui, presetId)!;
    let lowerOwner: Owner | undefined, upperOwner: Owner | undefined;
    for (const [index, name] of ['stack-lower-held', 'stack-upper-held', 'stack-exit-locked', 'stack-lower-returned'].entries()) {
      const observed = await trace<PairTrace>(directory, name), hasUpper = index === 1 || index === 2;
      const checkHost = (host: HostTrace, expected: typeof left, inputs: typeof lower | typeof upper, kind: Owner[0]) => {
        assert.equal(host.owner[0], kind); assert.equal(host.owner[1], pageId); assert.ok(Number.isSafeInteger(host.owner[2]));
        assert.deepEqual(host.inputs, inputs);
        const fading = kind === 'native' && index === 2;
        let opacity = expected.fields.at(-1)!;
        if (fading) { assert.ok(host.elapsed !== null && host.elapsed > 0 && host.elapsed < duration); opacity *= sampleUiAnimationPreset(preset, host.elapsed / duration * preset.duration).opacity!; }
        else assert.equal(host.elapsed, null);
        return Math.max(closeNumbers(host.fields, expected.fields, name), closeNumbers(host.stampMatrix, expected.stampMatrix, name), closeNumbers(host.yesBounds, expected.yesBounds, name), closeNumbers([host.opacity], [opacity], name));
      };
      const errors = [checkHost(observed.lower, left, lower, 'page')];
      lowerOwner ??= observed.lower.owner; assert.deepEqual(observed.lower.owner, lowerOwner);
      assert.equal(!!observed.upper, hasUpper);
      if (observed.upper) { upperOwner ??= observed.upper.owner; assert.deepEqual(observed.upper.owner, upperOwner); assert.notDeepEqual(lowerOwner, upperOwner); errors.push(checkHost(observed.upper, right, upper, 'native')); }
      assert.deepEqual(observed.held, index === 0 ? lowerOwner : index === 1 ? upperOwner : null);
      assert.deepEqual([observed.count, observed.source, observed.closed, observed.yes, observed.no], [[1, lower.message, '', 0, 0], [1, lower.message, '', 0, 0], [2, upper.message, '', 0, 0], [3, lower.message, upper.message, 1, 0]][index]);
      comparisons.push({ name, observed, expected: { lower: left.fields, upper: hasUpper ? right.fields : null }, maximumErrors: errors });
    }
    return comparisons;
  } };
}
