import { actorMotionCompositionRuntime } from './actor-motion-composition-runtime';

export function createActorTransitionsRuntime(): string {
  return `default vn_actor_pending_exit = {}
default vn_actor_departures = {}
default vn_actor_wait_until = 0.0
default vn_actor_waiting = []
default vn_actor_transition_overrides = []
default vn_actor_last_modern = False

init python:
    def vn_actor_rules(character_id, rules=None, mode="dissolve", duration=0.5, lifetime="", has_motion=False):
        if isinstance(rules, str):
            rules = __import__("json").loads(rules) if rules else None
        defaults = vn_bp_characters.get(character_id, {}).get("transitions")
        if defaults is None and rules is None and not vn_actor_transition_overrides and lifetime != "line" and not has_motion:
            return None
        result = dict(enter=dict(mode=mode, duration=duration), expression=dict(mode=mode, duration=duration), exit=dict(mode="dissolve", duration=0.5))
        for source in (defaults, rules) + tuple(vn_actor_transition_overrides):
            if isinstance(source, str):
                source = __import__("json").loads(source) if source else None
            if source:
                result.update(source)
        for rule in result.values():
            if rule["mode"] not in ("none", "dissolve", "fade", "move"):
                raise Exception("角色过渡方式无效。")
            vn_bp_number(rule["duration"], 0, 60, "角色过渡时长")
        return result

    def vn_actor_motion_resolve(character_id, phase, call=None):
        if isinstance(call, str):
            call = __import__("json").loads(call) if call else None
        character = vn_bp_characters.get(character_id, {})
        explicit = call is not None
        if call is None:
            call = (character.get("default_motions") or {}).get(phase)
        if not call:
            return None
        motion = next((item for item in (character.get("motions") or []) if item["id"] == call["id"]), None)
        if motion is None:
            raise Exception("角色“" + character.get("name", character_id) + "”的" + ("入场" if phase == "enter" else "离场") + "动画不存在或类型不符，请重新选择。")
        amount = vn_bp_position(motion["amount"] if call.get("amount") is None else call["amount"], "角色动画幅度")
        duration = vn_bp_number(motion["duration"] if call.get("duration") is None else call["duration"], 0, None, "角色动画时长")
        for frames in motion["curves"].values():
            for frame in frames:
                vn_bp_position(frame["value"] * amount, "角色动画偏移")
        return vn_actor_prepare_program(motion, dict(duration=duration, amount=amount, curves=motion["curves"], blend=call.get("blend", "skip"), replay=explicit and (motion["phase"] != phase or bool(call.get("blend")))))

    def vn_actor_named_seconds(motion):
        return motion["duration"] if motion and preferences.transitions and not renpy.is_skipping() else 0.0

    def vn_actor_combined_seconds(motion, seconds):
        duration = vn_actor_named_seconds(motion)
        return duration + seconds if motion.get("blend") == "after" else max(duration, seconds) if motion.get("blend") == "parallel" else duration

    def vn_actor_show_signature(character_id, expression_id, pose, layer, offsets, after):
        return None if offsets or after else (character_id, expression_id, float(pose[0]), float(pose[1]), float(pose[2]), int(layer), float(pose[3]))

    def vn_actor_same_show(previous, actor, signature):
        if signature is None or not actor or previous is None:
            return False
        prior = actor.get("signature")
        return prior == signature or prior == signature[:-1] and signature[-1] == 0.0

    def vn_actor_show_phase(previous, actor, character_id):
        return "expression" if previous is not None and actor and actor.get("characterId") == character_id else "enter"

    def vn_actor_show_timing(character_id, instance_id, expression_id, x, y, scale, layer, default_framing, preset_id, lifetime, mode, duration, transitions, call, exit_call, offsets, after, after_seconds, rotation=None):
        character_id = character_id or vn_current_speaker
        character = vn_bp_characters.get(character_id)
        if not character or not character["expressions"]:
            return 0.0
        tag = vn_actor_tag(character_id, instance_id)
        actor = vn_actor_instances.get(tag, {})
        previous = renpy.display.core.displayable_by_tag("master", tag)
        entrance = vn_actor_motion_resolve(character_id, "enter", call)
        departure = vn_actor_motion_resolve(character_id, "exit", exit_call)
        rules = vn_actor_rules(character_id, transitions, mode, duration, lifetime or actor.get("lifetime", ""), bool(entrance or departure))
        if rules is None:
            return (0.0 if mode == "none" else duration) + after_seconds
        expression_id = character["names"].get(expression_id, expression_id) if expression_id else character["default"]
        if expression_id not in character["expressions"]:
            raise Exception("蓝图收到的表情不属于当前角色，请检查角色与表情参数。")
        angle = 0.0 if rotation is None else vn_bp_position(rotation, "角色旋转")
        pose = (*vn_actor_show_placement(character_id, expression_id, x, y, scale, default_framing, preset_id), angle)
        signature = vn_actor_show_signature(character_id, expression_id, pose, layer, offsets, after)
        if vn_actor_same_show(previous, actor, signature) and not (entrance and entrance.get("replay")):
            return 0.0
        phase = vn_actor_show_phase(previous, actor, character_id)
        if entrance and (phase == "enter" or entrance.get("replay")):
            return vn_actor_combined_seconds(entrance, vn_actor_blend_seconds(rules[phase])) + after_seconds
        rule = rules[phase]
        return (rule["duration"] if (offsets or after) and rule["mode"] != "none" else vn_actor_blend_seconds(rule)) + after_seconds

    def vn_actor_hide_timing(character_id, instance_id, call, fallback):
        if character_id not in vn_bp_characters:
            return fallback
        tag = vn_actor_tag(character_id, instance_id)
        motion = vn_actor_motion_resolve(character_id, "exit", call)
        if motion:
            return vn_actor_combined_seconds(motion, fallback) if tag in vn_actor_instances and renpy.display.core.displayable_by_tag("master", tag) is not None else 0.0
        return fallback

    class VNActorNamedMotion(object):
        def __init__(self, pose, motion, offsets=None, after=None, rule=None, leaving=False):
            self.pose = pose
            self.motion = motion
            self.motion_seconds = vn_actor_named_seconds(motion)
            self.rule = rule or dict(mode="none", duration=0.0)
            self.transition_seconds = vn_actor_blend_seconds(self.rule) if motion.get("blend") in ("after", "parallel") else 0.0
            self.leaving = leaving
            self.duration = vn_actor_combined_seconds(motion, self.transition_seconds)
            self.offsets = offsets or {}
            self.after = after or {}
            self.after_duration = max([0.0] + [frame["at"] for frames in self.after.values() for frame in frames])
            self.started = vn_bp_clock()
            self.stage_started = vn_stage_clock()
            origin = getattr(vn_actor_composition_tick, 'origin', None)
            if origin is not None: self.stage_started = origin
            self.held = vn_flow_transition_holding()
            self.finished = False

        def elapsed(self, render=False):
            if self.held and vn_flow_transition_render_holding():
                return self.duration if self.finished else 0.0
            elapsed = max(0.0, vn_stage_clock() - self.stage_started + (vn_stage_render_delta() if render else 0.0))
            return max(self.duration, elapsed) if self.finished or renpy.is_skipping() else elapsed

        def complete(self):
            return self.elapsed() >= self.duration

        def value(self, elapsed):
            progress = min(1.0, elapsed / self.duration) if self.duration > 0 else 1.0
            transition_seconds = getattr(self, "transition_seconds", 0.0)
            local = elapsed - (transition_seconds if self.motion.get("blend") == "after" else 0.0)
            motion_seconds = getattr(self, "motion_seconds", self.duration)
            t = min(1.0, max(0.0, local / motion_seconds)) if motion_seconds > 0 else 1.0
            elapsed_after = elapsed - self.duration
            out = []
            for index, key in enumerate(("x", "y", "scale", "rotation", "opacity")):
                offset = vn_visual_curve({"curves": self.offsets}, key, progress, 0.0)
                base = self.pose[index] + offset
                if key == "opacity":
                    base = max(0.0, min(1.0, base))
                if transition_seconds:
                    fraction = min(1.0, max(0.0, elapsed / transition_seconds))
                    if key == "opacity":
                        base *= 1.0 - fraction if self.leaving else fraction
                    if key == "x" and self.rule["mode"] == "move":
                        base += 0.15 * (fraction if self.leaving else fraction - 1.0)
                frames = self.motion["curves"].get(key) or []
                if local < 0:
                    val = base
                elif 'ownerClips' in self.motion:
                    val = vn_actor_composition_component(base, self.motion, key, t)
                elif any(frame.get("mode") == "fixed" for frame in frames):
                    targets = [dict(frame, value=frame["value"] if frame.get("mode") == "fixed" else base + frame["value"] * self.motion["amount"]) for frame in frames]
                    val = vn_visual_curve({"curves": {key: targets}}, key, t, base)
                else:
                    val = base + vn_visual_curve(self.motion, key, t, 0.0) * self.motion["amount"]
                if key == "opacity":
                    if transition_seconds and self.leaving and self.motion.get("blend") == "after" and local >= 0:
                        val = 0.0
                    val = max(0.0, min(1.0, val))
                if elapsed_after >= 0:
                    val += vn_visual_curve({"curves": self.after}, key, elapsed_after, 0.0)
                out.append(max(0.0, min(1.0, val)) if key == "opacity" else val)
            return tuple(out)

        def __call__(self, trans, st, at):
            elapsed = self.elapsed(True)
            for field, val in zip(("xpos", "ypos", "zoom", "rotate", "alpha"), self.value(elapsed)):
                setattr(trans, field, float(val))
            return 0 if elapsed < self.duration + self.after_duration else None

    def vn_actor_named_transform(motion):
        xpos, ypos, zoom, rotate, alpha = motion.value(motion.elapsed())
        return Transform(function=motion, xpos=float(xpos), ypos=float(ypos), zoom=float(zoom), rotate=float(rotate), alpha=float(alpha), xanchor=.5, yanchor=1.0, subpixel=True, rotate_pad=False, transform_anchor=True)

    def vn_actor_clip_seconds(character_id, instance_id, clip):
        tag = vn_actor_tag(character_id, instance_id)
        if vn_actor_instances.get(tag, {}).get("characterId") != character_id or renpy.display.core.displayable_by_tag("master", tag) is None:
            return 0.0
        return vn_actor_named_seconds(vn_actor_motion_resolve(character_id, "enter", clip) if clip["source"] == "preset" else clip)

    def vn_play_actor_motion(character_id, instance_id, clip, wait=False):
        tag = vn_actor_tag(character_id, instance_id)
        actor = vn_actor_instances.get(tag)
        current = renpy.display.core.displayable_by_tag("master", tag)
        if not actor or current is None or actor["characterId"] != character_id:
            return 0.0
        data = vn_actor_motion_resolve(character_id, "enter", clip) if clip["source"] == "preset" else dict(clip, amount=clip.get("amount", 1.0))
        vn_actor_composition_cancel(tag)
        motion = VNActorNamedMotion(vn_actor_departure_pose(current, actor), data)
        actor["signature"] = None
        actor["pose"] = motion.value(motion.duration)
        actor["running_named_motion"] = motion
        vn_actor_show_named_image(tag, actor, motion)
        vn_actor_named_track(motion, wait, tag)
        return motion.duration

    def vn_actor_show_named_image(tag, actor, motion):
        name = "vn_actor_" + actor["characterId"] + " " + actor["expressionId"]
        tint, opacity = actor.get("tint"), actor.get("actorOpacity", 1.0)
        child = vn_actor_live_image(tag, actor["characterId"], actor["expressionId"]) if "vn_actor_live_image" in globals() else None
        child = child or (Transform(renpy.easy.displayable(name), matrixcolor=TintMatrix(tint or "#ffffff"), alpha=opacity) if tint or opacity != 1.0 else None)
        renpy.show(name, tag=tag, what=child, at_list=[vn_actor_named_transform(motion)], zorder=int(actor["layer"]))

    def vn_actor_named_track(motion, wait, tag=None):
        global vn_actor_wait_until
        vn_performance_extend(motion.duration + motion.after_duration)
        vn_actor_composition_track(motion, tag)
        if wait and motion.duration > 0:
            vn_actor_wait_until = max(vn_actor_wait_until, motion.started + motion.duration)
            vn_actor_waiting.append(motion)

    class VNActorNamedDeparture(renpy.Displayable):
        def __init__(self, image_name, motion, appearance_image=None):
            super(VNActorNamedDeparture, self).__init__()
            self.motion = motion
            self.child = Fixed(vn_actor_named_transform(motion)(appearance_image if appearance_image is not None else renpy.easy.displayable(image_name)), xysize=(config.screen_width, config.screen_height))

        def complete(self):
            return self.motion.complete()

        def visit(self):
            return [self.child]

        def render(self, width, height, st, at):
            if self.motion.elapsed(True) >= self.motion.duration:
                return renpy.Render(width, height)
            child = renpy.render(self.child, width, height, st, at)
            renpy.redraw(self, 0)
            return child

    def vn_actor_departure_pose(current, actor):
        origin = getattr(vn_actor_composition_tick, 'origin', None)
        named = actor.get("running_named_motion")
        if named is not None:
            return named.value(max(0.0, origin - named.stage_started) if origin is not None and not named.finished else named.elapsed())
        blend = getattr(current, "child", None)
        if isinstance(blend, VNActorBlend) and blend.current is not None:
            current = blend.current.children[0]
        state = getattr(current, "state", None)
        if state is None:
            return actor.get("pose", (0.5, 1.0, 1.0, 0.0, 1.0))
        fn = getattr(current, "function", None)
        if isinstance(fn, VNActorNamedMotion):
            return fn.value(max(0.0, origin - fn.stage_started) if origin is not None and not fn.finished else fn.elapsed())
        def relative(value, extent, fallback):
            if value is None:
                return fallback
            if hasattr(value, "relative"):
                return value.relative + value.absolute / float(extent)
            return value / float(extent) if isinstance(value, int) else float(value)
        base = actor.get("pose", (0.5, 1.0, 1.0, 0.0, 1.0))
        return (relative(state.xpos, config.screen_width, base[0]), relative(state.ypos, config.screen_height, base[1]), state.zoom, state.rotate or 0.0, state.alpha)

    class VNActorBlend(renpy.Displayable):
        def __init__(self, previous, current, rule):
            super(VNActorBlend, self).__init__()
            self.previous, self.current = previous, current
            self.mode = rule["mode"]
            self.duration = rule["duration"]
            self.started = vn_bp_clock()
            self.finished = False
            old = previous or Null(width=config.screen_width, height=config.screen_height)
            new = current or Null(width=config.screen_width, height=config.screen_height)
            self.dissolve = renpy.display.transition.Dissolve(self.duration, old_widget=old, new_widget=new, alpha=True)

        def complete(self):
            return self.finished or vn_bp_clock() - self.started >= self.duration

        def visit(self):
            return [item for item in (self.previous, self.current) if item is not None]

        def render(self, width, height, st, at):
            elapsed = max(0.0, vn_bp_clock() - self.started + vn_stage_render_delta())
            progress = 1.0 if self.finished or self.duration <= 0 else min(1.0, elapsed / self.duration)
            old = self.previous or Null(width=config.screen_width, height=config.screen_height)
            new = self.current or Null(width=config.screen_width, height=config.screen_height)
            if progress >= 1:
                child = new
            elif self.current is None and self.mode != "move":
                child = Transform(old, alpha=1 - progress)
            elif self.previous is None and self.mode != "move":
                child = Transform(new, alpha=progress)
            elif self.mode == "dissolve":
                child = self.dissolve
            elif self.mode == "fade" and self.previous is not None and self.current is not None:
                child = Transform(old, alpha=1 - progress * 2) if progress < .5 else Transform(new, alpha=progress * 2 - 1)
            elif self.mode == "move":
                child = Fixed(Transform(old, alpha=1 - progress, xoffset=int(progress * config.screen_width * .15)), Transform(new, alpha=progress, xoffset=int((progress - 1) * config.screen_width * .15)))
            else:
                child = Fixed(Transform(old, alpha=1 - progress), Transform(new, alpha=progress))
            result = renpy.render(child, width, height, elapsed, elapsed)
            if progress < 1:
                renpy.redraw(self, 0)
            return result

    def vn_actor_frame(displayable):
        # Ren'Py applies character placement inside this full-stage frame. The
        # transition wrapper itself always uses the stage origin.
        if isinstance(getattr(displayable, "child", None), VNActorBlend):
            displayable = displayable.child
        if isinstance(displayable, VNActorBlend):
            return displayable.current if displayable.complete() else displayable
        return Fixed(displayable, xysize=(config.screen_width, config.screen_height)) if displayable is not None else None

    def vn_actor_blend_seconds(rule):
        return rule["duration"] if rule["mode"] != "none" and preferences.transitions and not renpy.is_skipping() and vn_pending_scene_transition is None and vn_performance_transition is None and not vn_flow_transition_pending() else 0.0

    def vn_actor_blend(tag, previous, current, rule, layer, wait):
        global vn_actor_wait_until
        seconds = vn_actor_blend_seconds(rule)
        if seconds <= 0:
            if current is None:
                renpy.hide(tag)
            return None
        blend = VNActorBlend(previous, current, rule)
        renpy.show(tag, what=blend, at_list=[Transform(pos=(0, 0), anchor=(0, 0), zoom=1.0, alpha=1.0, rotate=0, rotate_pad=False)], zorder=int(layer))
        vn_performance_extend(seconds)
        if wait:
            vn_actor_wait_until = max(vn_actor_wait_until, blend.started + seconds)
            vn_actor_waiting.append(blend)
        return blend

    def vn_actor_depart(tag, actor, rule=None, wait=None, named_motion=False):
        vn_actor_composition_cancel(tag)
        vn_actor_pending_exit.pop(tag, None)
        current = renpy.display.core.displayable_by_tag("master", tag)
        vn_actor_instances.pop(tag, None)
        renpy.hide(tag)
        if current is None:
            return
        ghost = "vn_departure_" + tag
        if named_motion is False:
            named_motion = actor.get("exit_motion")
        if named_motion is not None:
            motion = VNActorNamedMotion(vn_actor_departure_pose(current, actor), named_motion, rule=rule or (actor.get("transitions") or {}).get("exit"), leaving=True)
            if motion.duration > 0:
                character_id, expression_id = actor["characterId"], actor["expressionId"]
                look = vn_actor_render_appearance(tag, character_id, expression_id)
                appearance_image = vn_actor_appearance_image(character_id, *look) if look != (expression_id, None, 1.0) else None
                departure = VNActorNamedDeparture("vn_actor_" + character_id + " " + expression_id, motion, appearance_image)
                renpy.show(ghost, what=departure, at_list=[Transform(pos=(0, 0), anchor=(0, 0), zoom=1.0, alpha=1.0, rotate=0, rotate_pad=False)], zorder=int(actor["layer"]))
                vn_actor_departures[ghost] = departure
                vn_actor_named_track(motion, actor.get("wait", True) if wait is None else wait, tag)
            elif named_motion.get('stageCues'):
                vn_actor_named_track(motion, False, tag)
            return
        rule = rule or actor["transitions"]["exit"]
        blend = vn_actor_blend(ghost, vn_actor_frame(current), None, rule, actor["layer"], actor.get("wait", True) if wait is None else wait)
        if blend is not None:
            vn_actor_departures[ghost] = blend

    def vn_actor_retire_pending():
        for tag, actor in list(vn_actor_pending_exit.items()):
            vn_actor_depart(tag, actor)

    def vn_actor_legacy_transition(transition, duration):
        # A blocking legacy transition is an interaction boundary. Start the
        # uncontinued actors' exits alongside it; flush only their remaining
        # wait later so the two transitions do not become sequential.
        if transition is not None and duration > 0:
            vn_actor_retire_pending()
        return vn_stage_transition(transition, duration)

    def vn_actor_show(tag, image_name, motion, signature, actor, rules, wait, named_motion=None):
        # Consecutive shows form one group. Renew only this actor; another
        # pending actor may be renewed by the next show before the first wait.
        vn_actor_pending_exit.pop(tag, None)
        previous = renpy.display.core.displayable_by_tag("master", tag)
        old = vn_actor_instances.get(tag)
        actor.update(transitions=rules, wait=wait, signature=signature)
        vn_actor_instances[tag] = actor
        renpy.hide("vn_departure_" + tag)
        vn_actor_departures.pop("vn_departure_" + tag, None)
        if vn_actor_same_show(previous, old, signature) and not (named_motion and named_motion.motion.get("replay")):
            if old.get("running_named_motion") is not None:
                actor["running_named_motion"] = old["running_named_motion"]
            return
        rule = rules[vn_actor_show_phase(previous, old, actor["characterId"])]
        vn_actor_composition_cancel(tag)
        if named_motion is not None:
            actor["running_named_motion"] = named_motion
            if 'ownerClips' in named_motion.motion: actor['pose'] = named_motion.value(named_motion.duration)
            vn_actor_show_named_image(tag, actor, named_motion)
            vn_actor_named_track(named_motion, wait, tag)
            return
        child = vn_actor_live_image(tag, actor["characterId"], actor["expressionId"]) if "vn_actor_live_image" in globals() else None
        renpy.show(image_name, tag=tag, what=child, at_list=[motion], zorder=int(actor["layer"]))
        current = renpy.display.core.displayable_by_tag("master", tag)
        vn_actor_blend(tag, vn_actor_frame(previous), vn_actor_frame(current), rule, actor["layer"], wait)

    def vn_actor_flush():
        global vn_actor_wait_until, vn_actor_waiting
        vn_actor_composition_tick()
        # Every show in this group has now had a chance to retain its old pose.
        vn_actor_retire_pending()
        waiting = vn_actor_waiting
        named = [motion for motion in waiting if isinstance(motion, VNActorNamedMotion)]
        if named and vn_flow_transition_render_holding():
            return
        remaining = max(0.0, vn_actor_wait_until - vn_bp_clock(), *[motion.duration - motion.elapsed() for motion in named])
        vn_actor_wait_until = 0.0
        vn_actor_waiting = []
        if vn_flow_transition_pending():
            for blend in waiting:
                blend.finished = True
        elif remaining and not renpy.is_skipping() and preferences.transitions:
            if renpy.pause(remaining, hard=not _dismiss_pause):
                for blend in waiting:
                    blend.finished = True
        vn_actor_composition_tick()
        for tag, blend in list(vn_actor_departures.items()):
            if blend.complete():
                renpy.hide(tag)
                vn_actor_departures.pop(tag, None)

    def vn_actor_reset_transitions(keep_overrides=False):
        global vn_actor_wait_until, vn_actor_waiting
        for tag in vn_actor_departures:
            renpy.hide(tag)
        vn_actor_pending_exit.clear()
        if not keep_overrides or not vn_actor_instances:
            vn_actor_composition_runs[:] = []
        else:
            vn_actor_composition_runs[:] = [run for run in vn_actor_composition_runs if vn_actor_instances.get(run['tag'], {}).get('lifetime') == 'persistent']
        vn_actor_departures.clear()
        if not keep_overrides:
            vn_actor_transition_overrides[:] = []
        vn_actor_wait_until = 0.0
        vn_actor_waiting = []
${actorMotionCompositionRuntime}`;
}
