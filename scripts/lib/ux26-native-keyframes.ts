import assert from 'node:assert/strict';
import { sampleActorAnimation, type ActorAnimation } from '../../src/core/actor-animation';
import { sampleCamera, type CameraAction } from '../../src/core/camera-animation';
import { initialPreviewStage } from '../../src/core/line-preview';
import type { UiAnimationKey } from '../../src/core/model';
import { addUiAnimationTrack, createUiAnimationClip, sampleUiAnimationTrack } from '../../src/core/ui-animation-clips';
import { sampleUiAnimationPreset, type UiAnimationPreset } from '../../src/core/ui-animation-presets';
import { createUiEventGraph, ensureUiClickEvent } from '../../src/core/ui-logic';
import { createVisualObject, visualPose } from '../../src/core/visual-object';
import { pythonLiteral as py } from '../../src/runtime/literals';
import { uiImageFixturePng } from './ui-image-fixture';
import { nativeHeader, nativeSuite, nativeWidget } from './ui-preset-native-cases';
import { checkPixel, closeNumbers, link, mint, node, openPage, paper, readShot, startStory, stationButton, stationPage, stationProject, trace, type Ux26NativeSuite } from './ux26-native-shared';

const boundary = 1.5, times = [0, .5, boundary - .000001, boundary, boundary + .000001, 2.1, 3];
const key = (id: string, time: number, value: number, easing: UiAnimationKey['easing']): UiAnimationKey => ({ id, time, value, easing });

export function ux26KeyframeCases(directory: string): Ux26NativeSuite {
  const { project, passage } = stationProject('keyframes');
  const page = stationPage(project, 'signal_chart', '信号灯交接时刻');
  const upper = stationButton(page, 'upper_signal', '页面动画', .12, .29), lower = stationButton(page, 'lower_signal', '相对预设', .12, .55, '#527dab');
  const button = stationButton(page, 'play_signals', '发出信号', .38, .81, '#695878');
  const clip = createUiAnimationClip(project, page.id); clip.name = '旗标跳位'; clip.duration = 3;
  const horizontal = addUiAnimationTrack(clip, upper.root, 'x'), rotation = addUiAnimationTrack(clip, upper.root, 'layoutRotation');
  horizontal.keys = [key('upper_move', boundary, .56, 'step'), key('upper_hold', 3, .56, 'step')];
  rotation.keys = [key('upper_turn', boundary, 14, 'step'), key('upper_turn_end', 3, 14, 'linear')];
  const preset: UiAnimationPreset = { id: 'signal_jump', name: '信号跳位', duration: 3, tracks: [
    { property: 'x', keys: [{ time: boundary, value: .44, easing: 'step' }, { time: 3, value: .44, easing: 'step' }] },
    { property: 'scaleX', keys: [{ time: boundary, value: .9, easing: 'step' }, { time: 3, value: .9, easing: 'linear' }] },
  ] };
  project.ui.animationPresets = [preset];
  const graph = createUiEventGraph(project, page.id, '发送两次信号');
  const play = node(graph, 'playUiAnimation', { animationId: clip.id, wait: false });
  const overlay = node(graph, 'playUiAnimationPreset', { componentId: lower.root.id, presetId: preset.id, wait: false });
  link(project, graph, ensureUiClickEvent(project, graph, button.receiver.id, page.id), 'exec', play); link(project, graph, play, 'exec_out', overlay);

  project.assets.push({ id: 'station_flag', name: '验收色旗', kind: 'image', category: 'portrait', path: 'station-flag.png', width: 64, height: 32 });
  project.characters.push({ id: 'observer', name: '信号员', color: '#c5ebdd', defaultExpressionId: 'flag', expressions: [{ id: 'flag', name: '色旗', assetId: 'station_flag' }] });
  const original = { x: .18, y: .67, scale: 1, rotation: 0, opacity: 1 };
  const actor: ActorAnimation = { kind: 'animate', characterId: 'observer', instanceId: 'signal_flag', repeat: false, wait: false, keyframes: [
    { ...original, duration: 0, easing: 'linear' }, { ...original, x: .46, duration: boundary, easing: 'step' }, { ...original, x: .59, duration: 0, easing: 'step' },
  ], curves: { rotation: [{ at: 0, value: 0, easing: 'linear' }, { at: boundary, value: 20, easing: 'step' }] } };
  const camera: CameraAction = { kind: 'camera', x: .025, y: 0, zoom: 1, rotation: 0, duration: boundary, easing: 'step', wait: false,
    curves: { x: [{ at: 0, value: 0, easing: 'linear' }, { at: boundary, value: .025, easing: 'step' }] } };
  const signal = createVisualObject('solid'); signal.name = '海面信号灯'; signal.instanceId = 'sea_lamp'; signal.persistent = true; signal.duration = 3;
  signal.color = '#efc35a'; signal.width = .13; signal.height = .095;
  signal.keyframes = [{ ...original, x: .23, y: .31, duration: 0, easing: 'linear' }, { ...original, x: .48, y: .31, duration: boundary, easing: 'step' }, { ...original, x: .62, y: .31, duration: 0, easing: 'step' }];
  signal.curves = { rotation: [{ at: 0, value: 0, easing: 'linear' }, { at: boundary, value: 17, easing: 'step' }] };
  passage.lines.push({ id: 'signal_on_horizon', text: '注意海面的黄色信号。', actions: [
    { kind: 'show', characterId: actor.characterId, expressionId: 'flag', instanceId: actor.instanceId, x: original.x, y: original.y, scale: 1, layer: 10, transition: 'none', wait: false }, actor, camera, signal,
  ] });
  const fields = ['pageX', 'pageRotation', 'presetX', 'presetScale', 'actorX', 'actorRotation', 'cameraX', 'visualX', 'visualRotation'] as const;
  const editorAt = (time: number) => {
    const sampled = sampleUiAnimationPreset(preset, time), pose = visualPose(signal, time), flag = sampleActorAnimation(actor, time, original);
    return [sampleUiAnimationTrack(horizontal, time, upper.root.x), sampleUiAnimationTrack(rotation, time, 0), sampled.x!, sampled.scaleX!, flag.x, flag.rotation, sampleCamera(initialPreviewStage().camera, camera, time).x, pose.x, pose.rotation];
  };
  const native = `    def qa_ui_clocks():
        upper = vn_ui_animations.get((${py(upper.root.id)}, "x"))
        lower = next((value for (owner, identity), value in vn_ui_preset_playbacks.items() if identity == ${py(lower.root.id)}), None)
        return [state["elapsed"] for state in (upper, lower) if state]
    def qa_ui_live():
        return [vn_ui_get(${py(upper.root.id)}, "x"), vn_ui_get(${py(upper.root.id)}, "layoutRotation"), vn_ui_preset_display(${py(lower.root.id)}, "x"), vn_ui_preset_display(${py(lower.root.id)}, "scaleX")]
    def qa_near(values, expected):
        return len(values) == len(expected) and all(abs(left - right) < .000001 for left, right in zip(values, expected))
    def qa_atl(transform, time):
        instance = transform()
        instance.execute(instance, 0.0, 0.0)
        instance.execute(instance, time, time)
        return instance.state
    def qa_fraction(value):
        if hasattr(value, "relative"): return value.relative + value.absolute / float(config.screen_width)
        return value / float(config.screen_width) if isinstance(value, int) else float(value)
    def qa_boundaries():
        data = vn_visual_instances["vn_visual_sea_lamp"]["data"]
        tracks = {track["property"]:track["keys"] for track in vn_ui_animation_clips[${py(clip.id)}]["tracks"]}
        preset = vn_ui_preset_library[${py(preset.id)}]
        rows = []
        for time in ${py(times)}:
            relative = vn_ui_preset_sample(preset, time)
            visual = vn_visual_pose(data, time)
            actor, camera = qa_atl(ux26_actual_actor_atl, time), qa_atl(ux26_actual_camera_atl, time)
            values = [vn_ui_track_value(tracks["x"], time, ${upper.root.x}), vn_ui_track_value(tracks["layoutRotation"], time, 0), relative["x"], relative["scaleX"], qa_fraction(actor.xpos), actor.rotate or 0, (camera.xoffset or 0) / float(config.screen_width), visual["x"], visual["rotation"]]
            rows.append(dict(time=time, values=values))
        qa_trace("boundary-poses", fields=${py(fields)}, rows=rows)
        return rows
`;
  const cases: [string, string[]][] = [
    ['visible_widget_timeline_and_target_independent_preset_jump', [...startStory, ...openPage(page.id), nativeWidget(button.receiver.id), 'pause until eval len(qa_ui_clocks()) == 2 and .1 < min(qa_ui_clocks()) and max(qa_ui_clocks()) < 1.25',
      'assert eval qa_near(qa_ui_live(), [.12,0,.12,1])', '$ qa_trace("live-before", elapsed=qa_ui_clocks(), values=qa_ui_live())', 'screenshot "keys-ui-before"',
      'pause until eval len(qa_ui_clocks()) == 2 and 1.55 < min(qa_ui_clocks()) and max(qa_ui_clocks()) < 2.9', 'assert eval qa_near(qa_ui_live(), [.56,14,.56,.9])', '$ qa_trace("live-after", elapsed=qa_ui_clocks(), values=qa_ui_live())', 'screenshot "keys-ui-after"', `assert eval vn_ui_get(${py(lower.root.id)}, "x") == .12`]],
    ['compiled_actor_camera_and_visual_keyframe_boundary', [...startStory, 'click pos (130,430)', 'pause until "注意海面的黄色信号。"', 'pause until eval renpy.showing("vn_instance_signal_flag") and renpy.showing("vn_visual_sea_lamp")',
      'pause until eval .1 < vn_visual_age(vn_visual_instances["vn_visual_sea_lamp"]["data"], True) < 1.25', 'screenshot "keys-stage-before"', '$ qa_samples = qa_boundaries()',
      'assert eval qa_near(qa_samples[2]["values"], [.12,0,0,1,.18,0,0,.23,0])', 'assert eval qa_near(qa_samples[3]["values"], [.56,14,.44,.9,.59,20,.025,.62,17])', 'assert eval qa_near(qa_samples[3]["values"], qa_samples[4]["values"])',
      'pause until eval vn_visual_age(vn_visual_instances["vn_visual_sea_lamp"]["data"], True) > 1.75', 'screenshot "keys-stage-after"', 'assert eval renpy.showing("vn_instance_signal_flag") and renpy.showing("vn_visual_sea_lamp")']],
  ];
  return { project, minimumFormat: 26, assets: { 'station-flag.png': uiImageFixturePng() }, ...nativeSuite(cases, nativeHeader(directory, native)),
    bindStory: (source, story) => {
      const actorName = story.match(/vn_animate_instance\("observer", "signal_flag", (vn_animate_\w+)\)/)?.[1], cameraName = story.match(/^\s*camera master at (vn_camera_\w+)$/m)?.[1];
      assert.ok(actorName && cameraName, '找不到剧情实际调用的角色和镜头 ATL 变换');
      return source.replace('ux26_actual_actor_atl', actorName).replace('ux26_actual_camera_atl', cameraName);
    }, compare: async output => {
      const comparisons: unknown[] = [], checked = await trace<{ fields: string[]; rows: { time: number; values: number[] }[] }>(output, 'boundary-poses');
      assert.deepEqual(checked.fields, fields); assert.deepEqual(checked.rows.map(row => row.time), times);
      for (const { time, values } of checked.rows) {
        const editor = editorAt(time); closeNumbers(editor, time < boundary ? [.12, 0, 0, 1, .18, 0, 0, .23, 0] : [.56, 14, .44, .9, .59, 20, .025, .62, 17], '作者定义的瞬切端点');
        comparisons.push({ time, fields, editor, native: values, maximumError: closeNumbers(values, editor, '边界 ' + time) });
      }
      for (const name of ['before', 'after']) {
        const { elapsed, values } = await trace<{ elapsed: number[]; values: number[] }>(output, 'live-' + name); assert.equal(elapsed.length, 2);
        const upperPose = editorAt(elapsed[0]), lowerPose = editorAt(elapsed[1]), editor = [upperPose[0], upperPose[1], .12 + lowerPose[2], lowerPose[3]];
        const pixels = [];
        for (const [y, color] of [[.32, mint], [.58, '#527dab']] as const) {
          const moved = name === 'after', at = (horizontal: number) => ({ x: project.width * horizontal, y: project.height * y });
          pixels.push(await checkPixel(output, 'keys-ui-' + name, at(moved ? .575 : .145), color, project), await checkPixel(output, 'keys-ui-' + name, at(moved ? .145 : .575), paper, project));
        }
        comparisons.push({ name, elapsed, values, editor, maximumError: closeNumbers(values, editor, '真实播放 ' + name), pixels });
      }
      const centers = [];
      for (const name of ['before', 'after']) {
        const image = await readShot(output, 'keys-stage-' + name);
        let count = 0, total = 0;
        for (let offset = 0; offset < image.data.length; offset += 4) {
          if (Math.abs(image.data[offset] - 239) > 5 || Math.abs(image.data[offset + 1] - 195) > 5 || Math.abs(image.data[offset + 2] - 90) > 5) continue;
          count++; total += (offset / 4) % image.width;
        }
        assert.ok(count > 300, `实机未画出信号灯：${name}`); centers.push({ name, pixels: count, x: total / count / image.width });
      }
      assert.ok(centers[1].x - centers[0].x > .28, '演出截图中的信号灯没有跨越预期边界'); comparisons.push({ renderedStage: centers });
      return comparisons;
    } };
}
