import { pythonLiteral as py } from '../../src/runtime/literals';
import { nativeHeader, nativeSuite } from './ui-preset-native-cases';

export const motionPage = 'qa_motion_designer_page';
export const motionSubjects = ['qa_motion_beacon', 'qa_motion_vessel'] as const;
export const motionParts = motionSubjects.flatMap(root => [root, root + '_image', root + '_child', root + '_text']);
export const beforeKey = .8 - .00001;
export const motionScreenshots = ['design', 'clip-before', 'clip-at', 'preset-beacon', 'preset-vessel'] as const;

export function motionNativeCases(output: string, clipId: string, presetId: string) {
  const [beacon, vessel] = motionSubjects;
  const helpers = `    qa_motion_page = ${py(motionPage)}
    qa_motion_clip = ${py(clipId)}
    qa_motion_preset = ${py(presetId)}
    qa_motion_beacon = ${py(beacon)}
    qa_motion_roots = ${py(motionSubjects)}
    qa_motion_parts = ${py(motionParts)}

    def qa_motion_owner():
        key = vn_ui_controller_page_key(qa_motion_page)
        if key != ("page", qa_motion_page, vn_ui_page_token(qa_motion_page)) or key not in vn_ui_interface_records:
            raise AssertionError(("missing displayed page instance", key))
        return key

    def qa_motion_texts_visible():
        texts = vns_test_rendered_texts("vn_blueprint_pages")
        return all(any(label in text for text in texts) for label in ("灯塔信号", "补给就绪"))

    def qa_motion_pose(name, **extra):
        owner = qa_motion_owner()
        get = vn_ui_preset_screen_get(qa_motion_page, vn_ui_page_sessions[qa_motion_page])
        rows = vn_ui_layout_resolve(vn_ui_layout_pages[qa_motion_page], get)
        properties = ("x", "y", "scaleX", "scaleY", "opacity")
        qa_trace(name, owner=list(owner), bounds={identity:list(rows[identity]["bounds"]) for identity in qa_motion_parts},
            paintable=all(vn_ui_layout_paintable(identity, rows) and not rows[identity]["clippedOut"] for identity in qa_motion_parts),
            base={identity:{prop:vn_ui_get(identity, prop, owner=owner) for prop in properties} for identity in qa_motion_roots},
            display={identity:{prop:get(identity, prop) for prop in properties} for identity in qa_motion_roots}, **extra)

    def qa_motion_tracks(token):
        tracks = {key:state for key, state in vn_ui_animations.items() if state.get("token") == token and state.get("clip") == qa_motion_clip}
        if set(tracks) != {(qa_motion_beacon, "x"), (qa_motion_beacon, "y")}:
            raise AssertionError(("clip not playing on both authored tracks", token, list(tracks)))
        return tracks

    def qa_motion_clip_pose(name, token, position=None, hold=False):
        if position is not None:
            for key, state in qa_motion_tracks(token).items():
                vn_ui_animations[key] = dict(state, elapsed=position / state["speed"])
            vn_ui_animation_tick(False)
        times = {key[1]:vn_ui_clip_time(state) for key, state in qa_motion_tracks(token).items()}
        qa_motion_pose(name, clip=qa_motion_clip, token=token, times=times)
        if hold:
            for key in qa_motion_tracks(token):
                vn_ui_animation_tick.samples.pop((token, key), None)
            vn_ui_stop_playback(qa_motion_clip, False)

    def qa_motion_preset_pose(name, target):
        key = (qa_motion_owner(), target)
        token = vn_ui_play_animation_preset(target, qa_motion_preset)
        state = vn_ui_preset_playbacks[key]
        if not token or state["done"] or state["token"] != token or state["preset"] != qa_motion_preset:
            raise AssertionError(("preset not playing on displayed instance", key, token))
        vn_ui_preset_playbacks[key] = dict(state, elapsed=.17)
        vn_ui_animation_tick(False)
        sampled = vn_ui_preset_playbacks[key]
        qa_motion_pose(name, preset=sampled["preset"], target=target, token=token, elapsed=sampled["elapsed"], relative=dict(sampled["values"]))
        vn_ui_preset_playbacks[key] = dict(sampled, done=True)
        renpy.restart_interaction()
`;
  const open = ['pause until screen "main_menu"', 'click id "vn_main_start" pos (.5, .5)', 'pause until screen "say"', '$ vn_ui_open_page(qa_motion_page)',
    'pause until eval vn_ui_page_sessions.get(qa_motion_page, {}).get("didShow") and qa_motion_texts_visible()', 'assert eval tuple(qa_engine.version_tuple[:3]) == (8, 5, 3)'];
  const snap = (name: string) => ['pause .12', 'assert eval qa_motion_texts_visible()', `screenshot ${py(name)}`];
  const start = '$ qa_motion_token = vn_ui_play_animation(qa_motion_clip, speed=.25)';
  const cases: [string, string[]][] = [
    ['authored_clip_live_clock_and_before_step', [...open, '$ qa_motion_pose("design")', ...snap('design'), start,
      'pause until eval .05 < vn_ui_clip_time(qa_motion_tracks(qa_motion_token)[(qa_motion_beacon, "y")]) < .56', '$ qa_motion_clip_pose("clip-natural", qa_motion_token)',
      '$ qa_motion_clip_pose("clip-linear", qa_motion_token, .62)', `$ qa_motion_clip_pose("clip-before", qa_motion_token, ${py(beforeKey)}, True)`, 'assert eval not vn_ui_animation_active(qa_motion_token)', ...snap('clip-before')]],
    ['authored_clip_exact_step_arrival', [...open, start, '$ qa_motion_clip_pose("clip-at", qa_motion_token, .8, True)', 'assert eval not vn_ui_animation_active(qa_motion_token)', ...snap('clip-at')]],
  ];
  for (const target of [beacon, vessel]) {
    const name = target === beacon ? 'preset-beacon' : 'preset-vessel';
    cases.push([name.replace('-', '_'), [...open, `$ qa_motion_preset_pose(${py(name)}, ${py(target)})`,
      `assert eval (qa_motion_owner(), ${py(target)}) in vn_ui_preset_playbacks and (qa_motion_owner(), ${py(target === beacon ? vessel : beacon)}) not in vn_ui_preset_playbacks`, ...snap(name)]]);
  }
  return nativeSuite(cases, nativeHeader(output, helpers));
}
