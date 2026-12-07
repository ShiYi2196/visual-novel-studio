export const audioAuditionRuntime = `
    def vn_audio_snapshot(channel):
        vn_audio_sample()
        context = vn_audio_context(channel)
        state = vn_audio_state(context)
        if not state:
            path = renpy.music.get_playing(channel=channel)
            state = dict(path=path, owner=None, serial=context.last_changed, loop=bool(renpy.music.get_loop(channel=channel)), volume=context.last_relative_volume,
                position=max(0., renpy.music.get_pos(channel=channel) or 0.), elapsed=0., fadeIn=0., fadeOut=0., ended=not path)
        return dict(state, paused=context.pause, pauseRevision=getattr(context, "vn_audio_pause_revision", None), trackVolume=context.secondary_volume,
            volumeRevision=context.secondary_volume_time, pan=context.pan, panRevision=context.pan_time)

    def vn_audio_audition(channel, path, owner, loop=False, previous=None):
        vn_audio_validate(path, loop, 1., 0., 0., True, 0.)
        before = previous["before"] if previous and vn_audio_owns(channel, previous["claim"]) else vn_audio_snapshot(channel)
        parents = []
        native = renpy.audio.audio.get_channel(channel)
        for execution in renpy.game.contexts[:-1]:
            context = execution.music.get(native.name)
            if context is not None: parents.append(dict(owner=execution.info, serial=context.last_changed, volume=context.secondary_volume_time, pause=getattr(context, "vn_audio_pause_revision", None), pan=context.pan_time))
        claim = vn_audio_play(channel, path, loop=loop, owner=owner, restart=True)
        context = vn_audio_context(channel)
        return dict(before=before, claim=claim, channel=channel, pauseRevision=getattr(context, "vn_audio_pause_revision", None), parents=parents)

    def vn_audio_end_audition(record):
        channel, claim, before = record["channel"], record["claim"], record["before"]
        if not vn_audio_owns(channel, claim): return False
        previous = vn_audio_context(channel)
        paused, pause_revision = previous.pause, getattr(previous, "vn_audio_pause_revision", None)
        alive = before["owner"] is None or "vn_audio_source_owner_alive" not in globals() or vn_audio_source_owner_alive(before["owner"])
        if before["path"] and not before["ended"] and alive:
            restored = vn_audio_play(channel, before["path"], before["loop"], before["volume"], owner=before["owner"], restart=True, position=before["position"], resume=before, playlist=before.get("playlist"))
            vn_audio_rebased(channel, before["serial"], restored)
        else: vn_audio_stop(channel, claim=claim)
        renpy.music.set_pause(before["paused"] if pause_revision == record["pauseRevision"] else paused, channel=channel)
        current = vn_audio_context(channel)
        current.vn_audio_pause_revision = before["pauseRevision"] if pause_revision == record["pauseRevision"] else pause_revision
        native = renpy.audio.audio.get_channel(channel)
        for parent in record.get("parents", ()):
            execution = next((entry for entry in renpy.game.contexts if entry.info is parent["owner"]), None)
            if execution is None: continue
            context = execution.music.get(native.name)
            if context is None: continue
            updated = current.copy() if context.last_changed in (parent["serial"], claim["serial"]) else context.copy()
            for fields, owned in ((("secondary_volume", "secondary_volume_time", "vn_audio_track_fade"), context.secondary_volume_time == parent["volume"]), (("pause", "vn_audio_pause_revision"), getattr(context, "vn_audio_pause_revision", None) == parent["pause"]), (("pan", "pan_time"), context.pan_time == parent["pan"])):
                source = current if owned else context
                for field in fields: setattr(updated, field, getattr(source, field, None))
            execution.music = {**execution.music, native.name: updated}
        vn_audio_retain(channel)
        return True

    def vn_audio_hold_music():
        held = []
        for channel in ["music"] + vn_bgm_extra_channels:
            context = vn_audio_context(channel)
            before, serial = context.pause, context.last_changed
            vn_audio_pause(channel, True)
            held.append(dict(channel=channel, before=before, serial=serial, pauseRevision=getattr(vn_audio_context(channel), "vn_audio_pause_revision", None)))
        return held

    def vn_audio_release_music(held):
        for item in held:
            channel = item["channel"]
            context = vn_audio_context(channel)
            if context.last_changed == item["serial"] and getattr(context, "vn_audio_pause_revision", None) == item["pauseRevision"]: vn_audio_pause(channel, item["before"])

`;
