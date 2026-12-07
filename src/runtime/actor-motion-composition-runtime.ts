export const actorMotionCompositionRuntime = `
default vn_actor_composition_runs = []
default vn_actor_composition_serial = 0

init python:
    def vn_actor_scaled_stage_cue(template, ratio, amount):
        action = __import__('copy').deepcopy(template)
        kind = action['kind']
        if kind == 'visual' and ratio != 1:
            vn_visual_retime(action, action['duration'] * ratio)
        elif kind == 'playActorMotion':
            clip = action['motion']
            clip['duration'] *= ratio
            clip['amount'] = vn_bp_position(clip.get('amount', 1) * amount, '角色动画幅度')
        elif kind == 'hideVisual' and action.get('exitTransition'):
            action['exitTransition']['duration'] *= ratio
        elif kind in ('show', 'hide'):
            action['duration'] = action.get('duration', 1 if action['transition'] == 'fade' else .5) * ratio
            for field in ('actorMotion', 'actorExitMotion'):
                call = action.get(field)
                if call:
                    call['duration'] *= ratio
                    call['amount'] = vn_bp_position(call['amount'] * amount, '角色动画幅度')
            for rule in (action.get('actorTransitions') or {}).values():
                rule['duration'] *= ratio
            for frames in (action.get('afterOffsets') or {}).values():
                for frame in frames:
                    frame['at'] *= ratio
        return action

    def vn_actor_prepare_program(motion, data):
        if 'program' not in motion:
            return data
        basis = motion['programBasis']
        ratio = data['duration'] / basis if basis else 1.0
        data['ownerClips'] = {}
        data['stageCues'] = []
        for row in motion['program']:
            at = row['at'] * ratio
            action = vn_actor_scaled_stage_cue(row['action'], ratio, data['amount'])
            if row['owner']:
                clip = action['motion']
                for key, frames in clip['curves'].items():
                    for frame in frames:
                        if frame.get('mode') != 'fixed': vn_bp_position(frame['value'] * clip['amount'], '角色动画偏移')
                    data['ownerClips'].setdefault(key, []).append((at, clip))
            else:
                data['stageCues'].append((at, action))
        return data

    def vn_actor_clip_component(base, clip, key, progress):
        frames = clip['curves'].get(key) or []
        if any(frame.get('mode') == 'fixed' for frame in frames):
            targets = [dict(frame, value=frame['value'] if frame.get('mode') == 'fixed' else base + frame['value'] * clip['amount']) for frame in frames]
            value = vn_visual_curve({'curves': {key: targets}}, key, progress, base)
        else:
            value = base + vn_visual_curve(clip, key, progress, 0.0) * clip['amount']
        return max(0.0, min(1.0, value)) if key == 'opacity' else value

    def vn_actor_composition_component(base, motion, key, progress):
        time = progress * motion['duration']
        previous = None
        def sample(initial, until):
            if previous is None: return initial
            at, clip = previous
            fraction = min(1.0, max(0.0, (until - at) / clip['duration'])) if clip['duration'] else 1.0
            return vn_actor_clip_component(initial, clip, key, fraction)
        for segment in motion['ownerClips'].get(key, ()):
            if segment[0] > time + 1e-9: break
            base = sample(base, segment[0])
            previous = segment
        return sample(base, time)

    def vn_actor_composition_dispatch(action):
        kind = action['kind']
        if kind == 'show':
            mode, seconds = action['transition'], action.get('duration', 1 if action['transition'] == 'fade' else .5)
            rules = action.get('actorTransitions') or {}
            vn_bp_show(action['characterId'], action['expressionId'], action['x'], action['y'], action['scale'], action['layer'], instance_id=action.get('instanceId'), lifetime=action.get('lifetime', ''), move_duration=seconds if mode == 'move' else None, offset_duration=0 if mode == 'none' else seconds, move_offsets=action.get('moveOffsets'), after_offsets=action.get('afterOffsets'), transitions=rules, wait=False, transition_mode=mode, transition_duration=seconds, actor_motion=action.get('actorMotion'), exit_motion=action.get('actorExitMotion'), rotation=action.get('rotation'))
        elif kind == 'hide':
            vn_bp_hide(action['characterId'], action.get('instanceId'), dict(mode=action['transition'], duration=action.get('duration', 1 if action['transition'] == 'fade' else .5)), False, action.get('actorMotion'))
        elif kind == 'playActorMotion':
            vn_play_actor_motion(action['characterId'], action.get('instanceId'), action['motion'], False)
        elif kind == 'visual': vn_show_visual(action)
        elif kind == 'hideVisual': vn_hide_visual(action['instanceId'], action.get('exitTransition'))
        elif kind == 'sound': renpy.sound.play(vn_bp_asset(action['assetId'], 'audio'))
        elif kind == 'audioClip': vn_audio_clip_play(action)

    def vn_actor_composition_cancel(tag):
        if vn_actor_composition_runs:
            vn_actor_composition_runs[:] = [run for run in vn_actor_composition_runs if run['tag'] != tag]

    def vn_actor_composition_retain_scene(action):
        kind = action['kind']
        if kind in ('visual', 'hideVisual'):
            tags = ('vn_visual_' + action['instanceId'],)
        elif kind in ('show', 'hide', 'playActorMotion'):
            actor = vn_actor_tag(action['characterId'], action.get('instanceId'))
            tags = (actor, 'vn_departure_' + actor)
        else: return
        owner, context = renpy.context(), renpy.game.context()
        saved = getattr(owner, 'vn_motion_scene_delta', None)
        if not saved or saved['owner'] is not owner or saved['statement'] != context.current:
            saved = dict(owner=owner, statement=context.current, tags={})
            owner.vn_motion_scene_delta = saved
        scenes = context.scene_lists
        for tag in tags:
            entry = next((entry for entry in scenes.layers['master'] if entry.tag == tag), None)
            saved['tags'][tag] = (entry, scenes.at_list['master'].get(tag, []), vn_visual_instances.get(tag))

    def vn_actor_composition_release_scene():
        owner, context = renpy.context(), renpy.game.context()
        saved = getattr(owner, 'vn_motion_scene_delta', None)
        if saved and saved['owner'] is owner and saved['statement'] != context.current and not renpy.game.after_rollback:
            owner.vn_motion_scene_delta = None

    def vn_actor_composition_restore_scene():
        owner, context = renpy.context(), renpy.game.context()
        saved = getattr(owner, 'vn_motion_scene_delta', None)
        if not saved or saved['owner'] is not owner or saved['statement'] not in [context.current] + renpy.get_return_stack(): return
        scenes = context.scene_lists
        for tag, (entry, transforms, visual) in saved['tags'].items():
            if visual:
                data, blend = visual['data'], visual.get('blend')
                expired = blend.age() >= blend.rule['duration'] if visual.get('exiting') else not data.get('persistent') and not data.get('_vn_flow_hold') and not vn_visual_holds_final(data) and (data.get('_vn_expired') or vn_visual_age(data) >= data['duration'])
                if expired or not vn_bp_task_alive(data.get('_vn_task')):
                    entry = None
                    vn_visual_instances.pop(tag, None)
                else:
                    data.pop('_vn_media_stopped', None)
                    vn_visual_instances[tag] = visual
            current = scenes.get_displayable_by_tag('master', tag)
            if current is (entry.displayable if entry else None): continue
            if current is not None: scenes.remove('master', tag, prefix=None)
            if entry is not None: scenes.add('master', entry.displayable, key=tag, zorder=entry.zorder, name=entry.name, at_list=transforms)

    def vn_actor_composition_track(motion, tag):
        global vn_actor_composition_serial
        if 'stageCues' not in motion.motion: return
        vn_actor_composition_serial += 1
        vn_actor_composition_runs.append(dict(motion=motion, tag=tag, serial=vn_actor_composition_serial, media={}, owner=renpy.context(), depth=renpy.context_nesting_level(), task=vn_bp_task, index=0))
        if not getattr(vn_actor_composition_tick, 'busy', False): vn_actor_composition_tick()

    def vn_actor_composition_tick(render=False):
        if not vn_actor_composition_runs or getattr(vn_actor_composition_tick, 'busy', False): return
        vn_actor_composition_tick.busy = True
        previous_task, previous_modern = vn_bp_task, vn_actor_last_modern
        retained = False
        try:
            budget = 4096
            while budget > 0:
                next_run, next_clock = None, None
                for run in list(vn_actor_composition_runs):
                    if run['owner'] is not renpy.context() or run['depth'] != renpy.context_nesting_level(): continue
                    motion = run['motion']
                    if not vn_bp_task_alive(run['task']):
                        vn_actor_composition_runs.remove(run)
                        continue
                    if motion.held and vn_flow_transition_render_holding(): continue
                    cues = motion.motion['stageCues']
                    if run['index'] >= len(cues):
                        if motion.elapsed(render) >= motion.duration: vn_actor_composition_runs.remove(run)
                        continue
                    start = motion.transition_seconds if motion.motion.get('blend') == 'after' else 0.0
                    offset = start + (cues[run['index']][0] if motion.motion_seconds else 0.0)
                    clock = motion.stage_started + offset
                    if (motion.finished or renpy.is_skipping() or motion.elapsed(render) + 1e-8 >= offset) and (next_clock is None or clock < next_clock):
                        next_run, next_clock = run, clock
                if next_run is None: break
                motion = next_run['motion']
                cues = motion.motion['stageCues']
                action = cues[next_run['index']][1]
                if action['kind'] in ('audioClip', 'visual', 'hideVisual'):
                    key = ('audio:' if action['kind'] == 'audioClip' else 'visual:') + action['instanceId']
                    ids = next_run['media']
                    if key not in ids: ids[key] = 'vn_motion_%d_%d' % (next_run['serial'], len(ids))
                    action = dict(action, instanceId=ids[key])
                next_run['index'] += 1
                store.vn_bp_task = next_run['task']
                vn_actor_composition_tick.origin = next_clock
                vn_actor_composition_dispatch(action)
                if render: vn_actor_composition_retain_scene(action)
                budget -= 1
                retained = True
        finally:
            store.vn_bp_task, store.vn_actor_last_modern = previous_task, previous_modern
            vn_actor_composition_tick.busy = False
            vn_actor_composition_tick.origin = None
        if render and retained:
            renpy.retain_after_load()
            renpy.restart_interaction()

    def vn_actor_composition_pulse():
        vn_actor_composition_tick(True)
        owner = renpy.context()
        if any(run['owner'] is owner for run in vn_actor_composition_runs):
            owner.vn_actor_motion_save_clock = (owner, renpy.context_nesting_level(), vn_bp_clock() + vn_stage_render_delta())
            renpy.retain_after_load()

    def vn_actor_composition_restore():
        owner = renpy.context()
        saved = getattr(owner, 'vn_actor_motion_save_clock', None)
        if saved and saved[0] is owner and saved[1] == renpy.context_nesting_level() and any(run['owner'] is owner for run in vn_actor_composition_runs):
            owner.vn_stage_clock_offset = max(getattr(owner, 'vn_stage_clock_offset', 0.0), saved[2] - renpy.game.context().runtime)
        vn_actor_composition_restore_scene()

screen vn_actor_composition_clock():
    if vn_actor_composition_runs:
        timer .016 repeat True action Function(vn_actor_composition_pulse, _update_screens=False)

init 10 python:
    if any('program' in motion for character in vn_bp_characters.values() for motion in character.get('motions') or ()):
        config.always_shown_screens.append('vn_actor_composition_clock')
        config.interact_callbacks.append(vn_actor_composition_release_scene)
        config.after_load_callbacks.append(vn_actor_composition_restore)
`;
