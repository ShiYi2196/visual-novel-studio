import assert from 'node:assert/strict';
import { blueprintPin, createBlueprintGraph } from '../../src/core/blueprint';
import { createUiEventGraph, ensureUiClickEvent } from '../../src/core/ui-logic';
import { previewUiLogic, type UiPreviewEvent } from '../../src/core/ui-logic-preview';
import { pythonLiteral as py } from '../../src/runtime/literals';
import { nativeHeader, nativeSuite, nativeWidget } from './ui-preset-native-cases';
import { checkPixel, link, mint, node, observationHelpers, openPage, paper, startStory, stationButton, stationPage, stationProject, trace, variable, type Ux26NativeSuite } from './ux26-native-shared';

export function ux26ObjectCases(directory: string): Ux26NativeSuite {
  const { project } = stationProject('objects');
  const page = stationPage(project, 'station_page', '观测标记');
  const north = stationButton(page, 'north_marker', '北侧未登记', .13, .29), south = stationButton(page, 'south_marker', '南侧未登记', .62, .29, '#aa673c');
  const dispatch = stationButton(page, 'send_mark', '延迟标记', .13, .66, '#455e80'), pulse = stationButton(page, 'reset_mark', '重启北侧浮标', .62, .66, '#455e80');
  north.root.name = south.root.name = '同名浮标';
  variable(project, 'readback', ''); variable(project, 'landed', 0);
  const graph = createUiEventGraph(project, page.id, '按浮标标识登记');
  const object = node(graph, 'getUiObject', { pageId: page.id, objectId: north.root.id });
  const member = (target: typeof north.caption) => {
    const found = node(graph, 'getUiObjectComponent', { pageId: page.id, memberId: target.id, memberKind: target.kind });
    link(project, graph, object, 'object', found, 'object'); return found;
  };
  const caption = member(north.caption), image = member(north.image);
  const tap = ensureUiClickEvent(project, graph, north.receiver.id, page.id);
  const change = node(graph, 'setUiProperty', { property: 'text', value: '北侧已登记' }), read = node(graph, 'getUiProperty', { property: 'text' });
  const capture = node(graph, 'setVariable', { variableId: 'readback' });
  const animate = node(graph, 'animateUiProperty', { property: 'opacity', value: 0, duration: 1.3, easing: 'linear', wait: false });
  link(project, graph, caption, 'component', change, 'componentId'); link(project, graph, caption, 'component', read, 'componentId');
  link(project, graph, image, 'component', animate, 'componentId'); link(project, graph, read, 'value', capture, 'value');
  link(project, graph, tap, 'exec', change); link(project, graph, change, 'exec_out', capture); link(project, graph, capture, 'exec_out', animate);

  const worker = createBlueprintGraph('function', '延迟写回原组件'); project.blueprints.push(worker);
  const field = 'original_caption'; worker.exposedInputs = [blueprintPin(field, '原文字组件', 'input', 'component')];
  const delay = node(worker, 'delay', { seconds: 1.4 }), writeLater = node(worker, 'setUiProperty', { property: 'text', value: '延迟标记完成' });
  const delivered = node(worker, 'setVariable', { variableId: 'landed', value: 1 });
  link(project, worker, worker.nodes[0], 'exec', delay); link(project, worker, delay, 'exec_out', writeLater);
  link(project, worker, node(worker, 'getInput', { inputId: field }), 'value', writeLater, 'componentId'); link(project, worker, writeLater, 'exec_out', delivered);
  const launch = node(graph, 'startTask', { graphId: worker.id, scope: 'page', pageId: page.id });
  link(project, graph, caption, 'component', launch, 'arg_' + field);
  link(project, graph, ensureUiClickEvent(project, graph, dispatch.receiver.id, page.id), 'exec', launch);
  const off = node(graph, 'setUiProperty', { property: 'active', value: false }), on = node(graph, 'setUiProperty', { componentId: north.root.id, property: 'active', value: true });
  link(project, graph, object, 'object', off, 'componentId'); link(project, graph, ensureUiClickEvent(project, graph, pulse.receiver.id, page.id), 'exec', off); link(project, graph, off, 'exec_out', on);
  const helpers = observationHelpers + `    def qa_current_job():
        return max((job for job in vn_bp_async_tasks.values() if job["graph"] == ${py(worker.id)}), key=lambda item:item["serial"], default={})
    def qa_object_state(name):
        qa_trace(name, caption=vn_ui_get(${py(north.caption.id)}, "text"), sibling=vn_ui_get(${py(south.caption.id)}, "text"), opacity=vn_ui_get(${py(north.image.id)}, "opacity"), readback=vn_var_readback, landed=vn_var_landed)
    def qa_object_reference(operation):
        global vn_bp_task
        page, graph, root, member = ${py(page.id)}, ${py(graph.id)}, ${py(north.root.id)}, ${py(north.caption.id)}
        previous = vn_bp_task
        try:
            vn_bp_task = vn_ui_interface_records[("page", page, vn_ui_page_token(page))]["task"]
            owner = vn_bp_ui_object(graph, page, root)
            if operation == "capture":
                renpy.session["ux26_old_component"] = vn_bp_ui_object_component(graph, page, owner, member, "text")
                return True
            try:
                if operation == "sibling": ref = vn_bp_ui_object_component(graph, page, owner, ${py(south.caption.id)}, "text")
                elif operation == "kind": ref = vn_bp_ui_object_component(graph, page, owner, member, "image")
                elif operation == "raw": ref = vn_bp_ui_object_component(graph, page, root, member, "text")
                elif operation == "old": ref = renpy.session["ux26_old_component"]
                else: raise AssertionError(operation)
                vn_ui_set(vn_bp_ui_object_target(ref), "text", "错误写入")
            except ValueError as problem:
                qa_trace("denied-" + operation, reason=str(problem), token=vn_ui_page_token(page), sibling=vn_ui_get(${py(south.caption.id)}, "text"))
                return True
            return False
        finally: vn_bp_task = previous
`;
  const before = [...startStory, ...openPage(page.id), 'pause until eval qa_painted("北侧未登记") and qa_painted("南侧未登记")'];
  const waiting = 'pause until eval qa_current_job().get("status") == "waiting"';
  const cases: [string, string[]][] = [
    ['real_click_member_read_write_and_animation', [...before, 'screenshot "objects-before"', nativeWidget(north.receiver.id), 'pause until eval qa_painted("北侧已登记") and vn_var_readback == "北侧已登记"',
      `pause until eval .18 < vn_ui_get(${py(north.image.id)}, "opacity") < .9`, `assert eval qa_painted("南侧未登记") and vn_ui_get(${py(south.image.id)}, "opacity") == 1`,
      `pause until eval vn_ui_get(${py(north.image.id)}, "opacity") == 0`, 'move pos (8,8)', 'screenshot "objects-after"', '$ qa_object_state("object-foreground")', 'assert eval qa_painted("北侧已登记") and qa_painted("南侧未登记")']],
    ['member_passed_to_page_task_and_restored_from_save', [...before, nativeWidget(dispatch.receiver.id), waiting, 'assert eval vn_var_landed == 0', 'run FileSave("ux26_reference", confirm=False, slot=True)', 'assert eval renpy.can_load("ux26_reference")',
      'pause until eval qa_painted("延迟标记完成") and vn_var_landed == 1', 'run FileLoad("ux26_reference", confirm=False, slot=True)', waiting, 'assert eval vn_var_landed == 0 and qa_painted("北侧未登记")',
      'pause until eval qa_painted("延迟标记完成") and qa_current_job().get("status") == "completed"', 'assert eval qa_painted("南侧未登记") and vn_var_landed == 1', '$ qa_object_state("object-task")', 'screenshot "objects-loaded-task"']],
    ['expired_component_and_wrong_direct_member_cannot_write', [...before,
      'assert eval qa_object_reference("sibling") and qa_object_reference("kind") and qa_object_reference("raw")', nativeWidget(dispatch.receiver.id), waiting,
      nativeWidget(pulse.receiver.id), 'pause until eval qa_current_job().get("status") in ("failed", "cancelled")', 'assert eval vn_var_landed == 0 and qa_painted("北侧未登记") and qa_painted("南侧未登记")', '$ qa_object_state("object-epoch")',
      'assert eval qa_object_reference("capture")', nativeWidget(dispatch.receiver.id), waiting, '$ renpy.session["ux26_old_job"] = qa_current_job()["serial"]', `$ vn_ui_close_page(${py(page.id)}, "", "navigated", force=True)`, `pause until eval ${py(page.id)} not in vn_ui_open_pages`,
      ...openPage(page.id), 'pause until eval qa_painted("北侧未登记")', 'assert eval qa_object_reference("old")', 'pause 1.5', 'assert eval vn_var_landed == 0 and qa_painted("南侧未登记") and qa_painted("北侧未登记")', '$ qa_object_state("object-reopened")', 'screenshot "objects-reopened"']],
  ];
  return { project, minimumFormat: 26, ...nativeSuite(cases, nativeHeader(directory, helpers)), compare: async output => {
    const comparisons: unknown[] = [];
    const press = (id: string): UiPreviewEvent => ({ kind: 'click', componentId: id });
    const clock = (seconds: number): UiPreviewEvent => ({ kind: 'advance', seconds });
    const sequences: [string, UiPreviewEvent[]][] = [['object-foreground', [press(north.receiver.id), clock(2)]], ['object-task', [press(dispatch.receiver.id), clock(.2), clock(2)]],
      ['object-epoch', [press(dispatch.receiver.id), clock(.2), press(pulse.receiver.id), clock(2)]], ['object-reopened', []]];
    for (const [name, events] of sequences) {
      const preview = previewUiLogic(project, page.components, page.id, {}, events, { host: 'story', timed: true, trace: true });
      const snapshot = (id: string) => { const found = preview.components.find(item => item.component.id === id); assert.ok(found, id); return found.component; };
      const editor = { caption: snapshot(north.caption.id).text, sibling: snapshot(south.caption.id).text, opacity: snapshot(north.image.id).style?.opacity ?? 1, readback: preview.variables.readback, landed: preview.variables.landed };
      const native = await trace(output, name); assert.deepEqual(native, editor, name); comparisons.push({ name, native, editor });
    }
    for (const name of ['sibling', 'kind', 'raw', 'old']) {
      const result = await trace<{ reason: string; sibling: string }>(output, 'denied-' + name); assert.ok(result.reason.trim()); assert.equal(result.sibling, '南侧未登记'); comparisons.push({ invalidReference: name, ...result });
    }
    const point = (horizontal: number) => ({ x: project.width * (horizontal + .025), y: project.height * .31 });
    comparisons.push({ pixels: [await checkPixel(output, 'objects-before', point(.13), mint, project), await checkPixel(output, 'objects-after', point(.13), paper, project), await checkPixel(output, 'objects-after', point(.62), '#aa673c', project)] });
    return comparisons;
  } };
}
