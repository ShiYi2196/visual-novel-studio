/** Saved logical clocks reconstruct clipped audio after load/rollback; media channels are reused. */
export function createAudioClipRuntime(): string {
  return `default vn_audio_clips = {}

init python:
    for _vn_bus, _vn_mixer in (("music", "music"), ("sound", "sfx"), ("voice", "voice")):
        for _vn_clip_index in range(32): vn_audio_register("vn_clip_" + _vn_bus + " " + str(_vn_clip_index), _vn_mixer)

    def vn_audio_clip_channel(channel, bus):
        if channel not in vn_audio_channels: raise Exception("演出音频通道不存在。")

    def vn_audio_clip_inputs(template, values):
        data = dict(template)
        for key, value in values.items():
            if key == "assetId":
                if value:
                    data[key] = value
            elif key == "bus":
                if value not in ("music", "sound", "voice"):
                    raise ValueError("音量分类必须是音乐、音效或语音。")
                data[key] = value
            else:
                data[key] = vn_bp_number(value, 0, 1 if key == "volume" else None, key)
        if data["assetId"] != template["assetId"]:
            data.pop("sourceDuration", None)
        if "sourceDuration" in data:
            data["duration"] = min(data["duration"], max(0.0, data["sourceDuration"] - data["offset"]))
        return data

    def vn_audio_clip_gain(state):
        elapsed, duration = state["elapsed"], state["duration"]
        if elapsed >= duration:
            return 0.0
        enter = min(duration, state["fadeIn"])
        leave = min(duration, state["fadeOut"])
        return state["volume"] * (min(1.0, elapsed / enter) if enter else 1.0) * (min(1.0, (duration - elapsed) / leave) if leave else 1.0)

    def vn_audio_clip_resume(channel, state):
        vn_audio_clip_channel(channel, state["bus"])
        filename = "<from %.9f to %.9f>%s" % (state["offset"] + state["elapsed"], state["offset"] + state["duration"], state["path"])
        state["claim"] = vn_audio_play(channel, filename, owner=("clip", channel), restart=True)
        vn_audio_set_volume(channel, vn_audio_clip_gain(state))

    def vn_audio_clip_tick():
        now = renpy.display.core.get_time()
        cached = getattr(vn_audio_clip_tick, "samples", {})
        samples = {}
        for channel in cached:
            if channel not in vn_audio_clips:
                vn_audio_stop(channel)
        for channel, current in list(vn_audio_clips.items()):
            if not vn_bp_task_alive(current.get("task")):
                vn_audio_stop(channel, claim=current.get("claim"))
                vn_audio_clips.pop(channel, None)
                continue
            if current.get("_vn_flow_hold"):
                # This clip belongs to the target's first frame. Its authored
                # duration and fades begin after the connection has revealed it.
                samples[channel] = (current, now)
                continue
            sample = cached.get(channel)
            restored = not sample or sample[0] is not current
            elapsed = current["elapsed"] + (0.0 if restored else max(0.0, now - sample[1]))
            state = dict(current, elapsed=min(current["duration"], elapsed))
            vn_audio_clip_channel(channel, state["bus"])
            if elapsed >= state["duration"]:
                vn_audio_stop(channel, claim=state.get("claim"))
                vn_audio_clips.pop(channel, None)
            else:
                if restored and not vn_audio_owns(channel, state.get("claim")):
                    vn_audio_clip_resume(channel, state)
                vn_audio_set_volume(channel, vn_audio_clip_gain(state))
                vn_audio_clips[channel] = state
                samples[channel] = (state, now)
        vn_audio_clip_tick.samples = samples
        if cached or samples:
            # Timers update between script checkpoints; save the heard position,
            # rather than rolling back to the start of the current pause on load.
            renpy.retain_after_load()

    def vn_audio_clip_play(data):
        global vn_performance_audio_channels
        data = vn_audio_clip_inputs(data, {})
        vn_audio_clip_tick()
        if data["duration"] <= 0:
            return
        prefix = "vn_clip_" + data["bus"] + " "
        index = 0
        while prefix + str(index) in vn_audio_clips:
            index += 1
        if index >= 32: raise Exception("同一混音分组最多同时播放32段演出音频。")
        channel = prefix + str(index)
        state = dict(data, task=vn_bp_task, path=vn_bp_asset(data["assetId"], "audio"), elapsed=0.0)
        if vn_flow_transition_holding():
            state["_vn_flow_hold"] = True
        if not state.get("_vn_flow_hold"):
            vn_audio_clip_resume(channel, state)
        else:
            vn_audio_validate(state["path"], False, state["volume"], 0., 0., True, state["offset"])
            vn_audio_check_decoder(state["path"])
        vn_audio_clips[channel] = state
        if vn_performance_active:
            vn_performance_audio_channels = vn_performance_audio_channels + [channel]
            vn_performance_extend(data["duration"])
        samples = getattr(vn_audio_clip_tick, "samples", {})
        samples[channel] = (state, renpy.display.core.get_time())
        vn_audio_clip_tick.samples = samples
        renpy.retain_after_load()

    def vn_audio_clip_release_flow_targets():
        now = renpy.display.core.get_time()
        samples = getattr(vn_audio_clip_tick, "samples", {}).copy()
        for channel, current in list(vn_audio_clips.items()):
            if not current.get("_vn_flow_hold"):
                continue
            state = {key: value for key, value in current.items() if key != "_vn_flow_hold"}
            if not vn_bp_task_alive(state.get("task")):
                vn_audio_clips.pop(channel, None)
                samples.pop(channel, None)
                continue
            vn_audio_clips[channel] = state
            vn_audio_clip_resume(channel, state)
            samples[channel] = (state, now)
        vn_audio_clip_tick.samples = samples

    def vn_audio_clip_restore():
        vn_audio_clip_tick.samples = {}

    config.after_load_callbacks.append(vn_audio_clip_restore)

screen vn_audio_clip_clock():
    timer 0.016 repeat True action Function(vn_audio_clip_tick, _update_screens=False)

init python:
    config.always_shown_screens.append("vn_audio_clip_clock")
`;
}
