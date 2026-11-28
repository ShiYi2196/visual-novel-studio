import path from 'node:path';
import type { Project } from '../../src/core/model';
import { pythonLiteral } from '../../src/runtime/literals';

export function addStageInteractionCase(project: Project): void {
  const fork = project.nodes.find(node => node.kind === 'choice' && node.id === 'fork');
  if (fork?.kind !== 'choice') throw new Error('演出区域验收缺少测试分支。');
  fork.choices.push({ id: 'inspect_bag_option', text: '检查岸边的行李', target: 'inspect_stage' });
  const base = { sceneId: fork.sceneId, x: 0, y: 0 };
  project.nodes.push(
    { ...base, id: 'inspect_stage', name: '岸边行李', kind: 'interaction', prompt: '查看露出的行李。', showHints: true, timeoutSeconds: 0,
      hotspots: [
        { id: 'hidden_bag', name: '已裁出', x: .025, y: .5, width: .05, height: .2, target: 'wrong_bag' },
        { id: 'partial_bag', name: '半遮挡', x: .125, y: .5, width: .25, height: .2, target: 'visible_bag' },
      ], transitions: { partial_bag: { mode: 'color', color: '#21d2fb', outDuration: .25, hold: .5, inDuration: .25 } } },
    { ...base, id: 'wrong_bag', kind: 'passage', name: '不可见行李', lines: [{ id: 'wrong_bag_line', text: '不应该打开这个行李。', actions: [] }], next: 'end' },
    { ...base, id: 'visible_bag', kind: 'passage', name: '露出的行李', lines: [{ id: 'visible_bag_line', text: '露出的行李已经打开。', actions: [] }], next: 'end' },
  );
}

export function stageViewportInteractionCase(evidence: string): string {
  return `init 20 python:
    import time as qa_stage_time

    def qa_stage_pixels():
        surface = renpy.display.draw.screenshot(renpy.game.interface.surftree)
        width, height = surface.get_size()
        def pixel(x, y):
            return list(surface.get_at((int(x * width / 1280), int(y * height / 720)))[:3])
        return dict(inside=[pixel(x, 210) for x in (170, 320, 480, 630)], outside=[pixel(152, 210), pixel(648, 210), pixel(390, 82), pixel(390, 548)], hud=pixel(865, 138))

    def qa_stage_near(first, second, tolerance=10):
        return all(abs(left - right) <= tolerance for left, right in zip(first, second))

    def qa_stage_matches(first, second, tolerance=10):
        return all(qa_stage_near(left, right, tolerance) for left, right in zip(first, second))

    def qa_stage_draw(self, *args, **kwargs):
        result = qa_stage_draw.original(self, *args, **kwargs)
        if qa_stage_draw.active and qa_stage_time.monotonic() - qa_stage_draw.sample >= .045:
            transition = self.instantiated_transition.get("master")
            if transition is not None:
                qa_stage_draw.sample = qa_stage_time.monotonic()
                frame = qa_stage_pixels()
                frame.update(delay=getattr(transition, "delay", None), elapsed=qa_stage_draw.sample - qa_stage_draw.started)
                qa_stage_draw.frames.append(frame)
                if not qa_stage_draw.saved and qa_stage_matches(frame["inside"], [[33, 210, 251]] * 4):
                    renpy.screenshot(${pythonLiteral(path.join(evidence, 'transition-solid-hold.png').replaceAll('\\', '/'))})
                    qa_stage_draw.saved = True
        return result

    def qa_stage_timed(transition, duration):
        if not qa_stage_draw.watching or transition is None:
            return qa_stage_timed.original(transition, duration)
        qa_stage_draw.started = qa_stage_time.monotonic()
        qa_stage_draw.active = True
        try:
            return qa_stage_timed.original(transition, duration)
        finally:
            qa_stage_draw.active = False
            qa_stage_draw.calls.append(dict(duration=duration, elapsed=qa_stage_time.monotonic() - qa_stage_draw.started))
            qa_trace("edge-transition", baseline=qa_stage_draw.baseline, calls=qa_stage_draw.calls, frames=qa_stage_draw.frames)

    qa_stage_draw.watching = qa_stage_draw.active = qa_stage_draw.saved = False
    qa_stage_draw.sample = -1.0
    qa_stage_draw.frames, qa_stage_draw.calls = [], []
    qa_stage_draw.original = renpy.display.core.Interface.draw_screen
    renpy.display.core.Interface.draw_screen = qa_stage_draw
    qa_stage_timed.original, vn_stage_transition = vn_stage_transition, qa_stage_timed

screen qa_stage_hud():
    zorder 999
    add Solid("#f0cf22") xpos 840 ypos 120 xysize (50, 36)

testcase viewport_clipped_interaction:
    $ preferences.transitions = 2
    $ _test.transition_timeout = 10.0
    pause until screen "main_menu"
    click id "vn_main_start" pos (0.5, 0.5)
    advance until screen "choice"
    click id "vn_native_choice_2" pos (0.5, 0.5)
    pause until screen "vn_interaction"
    assert eval vn_current_node == "inspect_stage" and vn_interaction_result is None
    assert eval renpy.get_widget("vn_interaction", "vn_hotspot_hidden_bag") is None and renpy.get_widget("vn_interaction", "vn_hotspot_partial_bag") is not None
    click pos (40, 345)
    pause .1
    assert eval vn_current_node == "inspect_stage" and renpy.get_screen("vn_interaction") is not None
    click pos (140, 345)
    pause .1
    assert eval vn_current_node == "inspect_stage" and vn_interaction_result is None
    click pos (335, 480)
    pause .1
    assert eval vn_current_node == "inspect_stage" and vn_interaction_result is None
    run Show("qa_stage_hud")
    pause .2
    screenshot "partial-hotspot.png"
    $ qa_stage_draw.baseline = qa_stage_pixels()
    assert eval qa_stage_matches(qa_stage_draw.baseline["inside"], [[34, 96, 192], [87, 150, 43], [168, 61, 112], [194, 105, 39]]) and qa_stage_near(qa_stage_draw.baseline["hud"], [240, 207, 34])
    $ qa_stage_draw.watching = True
    click pos (210, 345)
    pause until "露出的行李已经打开。"
    $ qa_stage_draw.watching = False
    assert eval vn_current_node == "visible_bag" and vn_interaction_result == "partial_bag"
    assert eval len(qa_stage_draw.calls) == 1 and abs(qa_stage_draw.calls[0]["duration"] - 1.0) < .001 and qa_stage_draw.calls[0]["elapsed"] >= .85
    assert eval len(qa_stage_draw.frames) >= 3 and all(frame["delay"] is not None and abs(frame["delay"] - 1.0) < .001 for frame in qa_stage_draw.frames)
    assert eval any(qa_stage_matches(frame["inside"], [[33, 210, 251]] * 4) for frame in qa_stage_draw.frames)
    assert eval any(qa_stage_matches(frame["inside"], qa_stage_draw.baseline["inside"], 80) for frame in qa_stage_draw.frames)
    assert eval all(qa_stage_matches(frame["outside"], qa_stage_draw.baseline["outside"]) and qa_stage_near(frame["hud"], [240, 207, 34]) for frame in qa_stage_draw.frames)
    assert eval qa_stage_matches(qa_stage_pixels()["inside"], qa_stage_draw.baseline["inside"]) and not vn_flow_transition_pending()
    screenshot "visible-bag-open.png"
    run Hide("qa_stage_hud")
    advance until screen "main_menu"
`;
}
