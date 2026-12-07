export const audioPlaybackDefaults = 'default vn_audio_retained = {}\ndefault vn_audio_active = ()\n';

export function createAudioPlaybackRuntime() {
  return `
    vn_audio_channels = set(("music", "sound", "ambient", "vn_ui_feedback"))

    def vn_audio_register(channel, mixer):
        if not renpy.music.channel_defined(channel):
            renpy.music.register_channel(channel, mixer=mixer, loop=False, stop_on_mute=False, synchro_start=False)
        vn_audio_channels.add(channel)
        return channel

    for _vn_source_mixer in ("music", "sound", "ambient", "voice"):
        for _vn_source_index in range(32):
            vn_audio_register("vn_source_%s_%d" % (_vn_source_mixer, _vn_source_index), "sfx" if _vn_source_mixer == "sound" else _vn_source_mixer)
    vn_audio_register("vn_audio_probe", "sfx")
    vn_audio_checked_files = set()

    def vn_audio_context(channel):
        return renpy.audio.audio.get_channel(channel).get_context()

    def vn_audio_ui_task(page_id=None, component_id=None):
        calling = globals().get("vn_bp_task")
        if calling and calling.get("page") and (page_id is None or page_id == calling["page"]):
            if not vn_bp_task_alive(calling): return None
            task = vn_bp_page_event_task(calling["page"], calling)
        else:
            page_id = page_id or vn_system_screen_page(renpy.current_screen())
            if not page_id: return None
            task = vn_bp_task_create(page_id, create_native=False)
        if not task or not vn_bp_task_alive(task): return None
        return vn_ui_component_bind_task(task, component_id) if component_id else task

    def vn_audio_state(context):
        state = getattr(context, "vn_audio_playback", None)
        return state if state and state["serial"] == context.last_changed else None

    def vn_audio_owns(channel, claim):
        context = vn_audio_context(channel)
        state = vn_audio_state(context)
        return bool(state and claim and state["owner"] == claim["owner"] and context.last_changed == claim["serial"])

    def vn_audio_retain(channel):
        global vn_audio_retained
        if renpy.game.after_rollback: return
        execution = renpy.game.contexts[0]
        context = execution.music.get(renpy.audio.audio.get_channel(channel).name)
        retained = dict(vn_audio_retained)
        if context is not None and (vn_audio_state(context) or getattr(context, "vn_audio_track_fade", None)): retained[channel] = dict(owner=execution.info, context=context)
        else: retained.pop(channel, None)
        vn_audio_retained = retained
        renpy.retain_after_load()

    def vn_audio_retain_all():
        for channel in set(vn_audio_active) | set(vn_audio_retained): vn_audio_retain(channel)

    def vn_audio_seek(filename, position):
        if not position: return filename
        clauses, name = filename[1:].split(">", 1) if filename.startswith("<") and ">" in filename else ("", filename)
        words = clauses.split()
        for index in range(len(words) - 2, -1, -1):
            if words[index] == "from": del words[index:index + 2]
        return "<" + " ".join(words + ["from", str(max(0, position))]) + ">" + name

    def vn_audio_playback_name(filename, outgoing):
        if filename != outgoing: return filename
        clauses, name = filename[1:].split(">", 1) if filename.startswith("<") and ">" in filename else ("", filename)
        words = clauses.split()
        if "from" in words:
            index = words.index("from") + 1
            words[index] = words[index][1:] if words[index].startswith("+") else "+" + words[index]
        else: words.extend(["from", "0"])
        return "<" + " ".join(words) + ">" + name

    def vn_audio_gain(state):
        entered = min(1., state["elapsed"] / state["fadeIn"]) if state["fadeIn"] else 1.
        stop = state.get("stopping")
        return stop["gain"] * max(0., 1. - stop["elapsed"] / stop["duration"]) if stop else entered

    def vn_audio_track_gain(context):
        fade = getattr(context, "vn_audio_track_fade", None)
        if not fade or fade["serial"] != context.secondary_volume_time: return context.secondary_volume
        progress = min(1., fade["elapsed"] / fade["duration"]) if fade["duration"] else 1.
        return fade["from"] + (fade["to"] - fade["from"]) * progress

    def vn_audio_set_volume(channel, volume, delay=0.):
        global vn_audio_active
        vn_audio_sample()
        before = vn_audio_track_gain(vn_audio_context(channel))
        renpy.audio.audio.get_channel(channel).copy_context()
        renpy.music.set_volume(volume, delay=delay, channel=channel)
        context = vn_audio_context(channel)
        context.vn_audio_track_fade = dict(serial=context.secondary_volume_time, elapsed=0., duration=delay, **{"from": before, "to": volume})
        vn_audio_sample.samples = {**getattr(vn_audio_sample, "samples", {}), channel: (vn_audio_state(context), renpy.display.core.get_time(), context.vn_audio_track_fade)}
        if channel not in vn_audio_active: vn_audio_active = vn_audio_active + (channel,)
        vn_audio_retain(channel)

    def vn_audio_apply_gain(channel, context, state):
        audio = renpy.audio.audio
        with audio.lock:
            native = audio.get_channel(channel)
            if audio.pcm_ok and native._number is not None:
                gain = ((1. if state.get("nativeEnvelope") else vn_audio_gain(state)) if state["started"] else state.get("pendingGain", 1.)) if state and not state["ended"] else 1.
                audio.renpysound.set_secondary_volume(native._number, vn_audio_track_gain(context) * gain, 0)
                native.secondary_volume_time = context.secondary_volume_time

    def vn_audio_validate(path, loop, volume, fadein, fadeout, restart, position):
        import math
        if not isinstance(path, str) or not path: raise Exception("音频文件不存在或不可读取，原播放保持不变。")
        filename = renpy.audio.audio.get_channel("vn_audio_probe").split_filename(path, False)[0]
        if not renpy.loadable(filename, directory="audio"): raise Exception("音频文件不存在或不可读取，原播放保持不变。")
        if type(loop) is not bool or type(restart) is not bool or any(type(value) not in (int, float) or not math.isfinite(value) or value < 0 for value in (volume, fadein, fadeout, position)) or volume > 1:
            raise Exception("音频播放参数无效。")

    def vn_audio_check_decoder(path):
        import time
        audio = renpy.audio.audio
        filename = audio.get_channel("vn_audio_probe").split_filename(path, False)[0]
        if filename in vn_audio_checked_files or not audio.pcm_ok: return
        with audio.lock:
            probe = audio.get_channel("vn_audio_probe")
            stream = audio.load(filename)
            if stream is audio.AudioNotReady: raise Exception("音频尚未就绪，原播放保持不变。")
            try:
                audio.renpysound.set_volume(probe.number, 0.)
                audio.renpysound.play(probe.number, stream, filename, end=-1., relative_volume=0.)
                deadline = time.monotonic() + .5
                while (audio.renpysound.get_duration(probe.number) or 0) <= 0 and (audio.renpysound.get_pos(probe.number) or 0) <= 0:
                    if not audio.renpysound.busy(probe.number) or time.monotonic() >= deadline: raise Exception("音频无法解码或尚未就绪。")
                    time.sleep(.001)
            except Exception as error:
                raise Exception("音频无法解码，原播放保持不变：" + str(error))
            finally:
                audio.renpysound.stop(probe.number)
                stream.close()
        vn_audio_checked_files.add(filename)

    def vn_audio_play(channel, path, loop=False, volume=1., fadein=0., fadeout=0., owner=None, restart=False, position=0., resume=None, playlist=None):
        global vn_audio_active
        vn_audio_validate(path, loop, volume, fadein, fadeout, restart, position)
        files = list(playlist or (path,))
        if path not in files: raise Exception("播放列表不包含当前音频。")
        for item in files:
            vn_audio_validate(item, loop, volume, fadein, fadeout, restart, position)
            vn_audio_check_decoder(item)
        vn_audio_sample()
        native = renpy.audio.audio.get_channel(channel)
        previous = native.get_context()
        state = vn_audio_state(previous)
        if not restart and state and state["owner"] == owner and state["path"] == path and state["playlist"] == files and state["loop"] == loop and state["volume"] == volume and state["fadeIn"] == fadein and state["fadeOut"] == fadeout and not state["ended"] and not state.get("stopping"):
            if previous.pause: vn_audio_pause(channel, False)
            vn_audio_retain(channel)
            return dict(owner=owner, serial=native.get_context().last_changed)
        audio = renpy.audio.audio
        with audio.lock:
            outgoing = audio.renpysound.playing_name(native._number) if audio.pcm_ok and native._number is not None else None
        first = vn_audio_playback_name(vn_audio_seek(path, position), outgoing)
        index = files.index(path)
        following = files[index + 1:] + (files[:index + 1] if loop else [])
        queued = [vn_audio_playback_name(item, outgoing) for item in following]
        renpy.music.play(first, channel=channel, loop=False, fadeout=fadeout, fadein=0. if resume else fadein, relative_volume=volume)
        if queued: renpy.music.queue(queued, channel=channel, loop=loop, clear_queue=True, relative_volume=volume)
        renpy.music.set_pause(False, channel=channel)
        current = native.get_context()
        current.vn_audio_pause_revision = renpy.audio.audio.get_serial()
        pending_gain = vn_audio_gain(resume) if resume else vn_audio_gain(state) if state and not state.get("nativeEnvelope") else 1.
        names = dict(zip(queued, following)); names[first] = path
        current.vn_audio_playback = dict(path=path, playlist=files, loop=loop, volume=volume, owner=owner, serial=current.last_changed, position=position, elapsed=0., waited=0., fadeIn=fadein, fadeOut=fadeout, started=False, ended=False, nativeEnvelope=resume is None, pendingGain=pending_gain, names=names)
        if resume: current.vn_audio_playback = dict(current.vn_audio_playback, elapsed=resume["elapsed"], fadeIn=resume["fadeIn"], fadeOut=resume["fadeOut"], stopping=resume.get("stopping"))
        vn_audio_channels.add(channel)
        if channel not in vn_audio_active: vn_audio_active = vn_audio_active + (channel,)
        vn_audio_apply_gain(channel, current, current.vn_audio_playback)
        vn_audio_retain(channel)
        return dict(owner=owner, serial=current.last_changed)

    def vn_audio_queue(channel, filenames, loop):
        for path in filenames:
            vn_audio_validate(path, loop, 1., 0., 0., False, 0.)
            vn_audio_check_decoder(path)
        previous = vn_audio_context(channel)
        before = vn_audio_state(previous)
        if not before or before["ended"]: return
        paused, pause_revision = previous.pause, getattr(previous, "vn_audio_pause_revision", None)
        renpy.music.queue(filenames, channel=channel, loop=loop, clear_queue=True, relative_volume=before["volume"])
        renpy.music.set_pause(paused, channel=channel)
        context = vn_audio_context(channel)
        context.vn_audio_pause_revision = pause_revision
        context.vn_audio_playback = dict(before, serial=context.last_changed, playlist=[before["path"]] + [path for path in filenames if path != before["path"]], loop=loop, names={**before["names"], **{path: path for path in filenames}})
        vn_audio_rebased(channel, before["serial"], dict(owner=before["owner"], serial=context.last_changed))
        vn_audio_retain(channel)

    def vn_audio_stop(channel, fadeout=0., claim=None):
        if claim is not None and not vn_audio_owns(channel, claim): return False
        vn_audio_sample()
        native = renpy.audio.audio.get_channel(channel)
        context = native.copy_context()
        state = vn_audio_state(context)
        if state and not state["ended"] and not context.pause and fadeout > 0:
            renpy.music.stop(channel=channel, fadeout=fadeout)
            context = native.get_context()
            context.vn_audio_playback = dict(state, nativeEnvelope=True, serial=context.last_changed, stopping=dict(gain=vn_audio_gain(state), duration=fadeout, elapsed=0.))
            vn_audio_rebased(channel, state["serial"], dict(owner=state["owner"], serial=context.last_changed))
        else:
            renpy.music.stop(channel=channel, fadeout=0)
            context = native.get_context()
            if state:
                context.vn_audio_playback = dict(state, ended=True, serial=context.last_changed)
                vn_audio_rebased(channel, state["serial"], dict(owner=state["owner"], serial=context.last_changed))
        vn_audio_retain(channel)
        return True

    def vn_audio_pause(channel, paused, claim=None):
        if type(paused) is not bool: raise Exception("暂停参数需要开关值。")
        if claim is not None and not vn_audio_owns(channel, claim): return False
        vn_audio_sample()
        renpy.music.set_pause(paused, channel=channel)
        vn_audio_context(channel).vn_audio_pause_revision = renpy.audio.audio.get_serial()
        vn_audio_retain(channel)
        return True

    def vn_audio_sample():
        if renpy.game.after_rollback: return
        now = renpy.display.core.get_time()
        cached = getattr(vn_audio_sample, "samples", {})
        samples = {}
        audio = renpy.audio.audio
        for name in vn_audio_active:
            with audio.lock:
                channel = audio.get_channel(name)
                context = channel.get_context()
                state = vn_audio_state(context)
                track_fade = getattr(context, "vn_audio_track_fade", None)
                if (not state or state["ended"]) and not (track_fade and track_fade["elapsed"] < track_fade["duration"]): continue
                old = cached.get(name)
                delta = max(0., now - old[1]) if old and old[0] is state and old[2] is track_fade else 0.
                parents = [execution for execution in renpy.game.contexts if execution.music.get(channel.name) is context]
                context = channel.copy_context()
                if track_fade and track_fade["serial"] == context.secondary_volume_time: context.vn_audio_track_fade = dict(track_fade, elapsed=min(track_fade["duration"], track_fade["elapsed"] + delta))
                if not state or state["ended"]:
                    for execution in parents: execution.music = {**execution.music, channel.name: context}
                    vn_audio_apply_gain(name, context, state)
                    samples[name] = (state, now, getattr(context, "vn_audio_track_fade", None))
                    continue
                elapsed = delta if not context.pause else 0.
                updated = dict(state, elapsed=state["elapsed"] + (elapsed if state["started"] else 0.), waited=state.get("waited", 0.) + elapsed)
                stop = state.get("stopping")
                if stop: updated["stopping"] = dict(stop, elapsed=stop["elapsed"] + elapsed)
                if channel.last_changed == context.last_changed and audio.pcm_ok and channel._number is not None:
                    filename = audio.renpysound.playing_name(channel._number)
                    if filename in state["names"]:
                        position = channel.get_pos()
                        if position is not None and position >= 0 and audio.renpysound.playing_name(channel._number) == filename: updated.update(path=state["names"][filename], position=position, started=True)
                    elif not filename and not channel.queue and not state["loop"] and audio.renpysound.queue_depth(channel._number) == 0 and (state["started"] or updated["waited"] > .25): updated["ended"] = True
                if stop and updated["stopping"]["elapsed"] >= stop["duration"]:
                    renpy.music.stop(channel=name, fadeout=0)
                    context = channel.get_context()
                    updated.update(ended=True, serial=context.last_changed)
                context.vn_audio_playback = updated
                for execution in parents: execution.music = {**execution.music, channel.name: context}
                vn_audio_apply_gain(name, context, updated)
                samples[name] = (updated, now, getattr(context, "vn_audio_track_fade", None))
        vn_audio_sample.samples = samples
        vn_audio_retain_all()

    def vn_audio_rebased(channel, previous, claim):
        if "vn_audio_source_rebased" in globals(): vn_audio_source_rebased(channel, previous, claim)
        if "vn_managed_list_audio_rebased" in globals(): vn_managed_list_audio_rebased(channel, previous, claim)
        clip = globals().get("vn_audio_clips", {}).get(channel)
        if clip and (clip.get("claim") or {}).get("serial") == previous:
            updated = dict(clip, claim=claim)
            vn_audio_clips[channel] = updated
            samples = getattr(vn_audio_clip_tick, "samples", {})
            sample = samples.get(channel)
            if sample and sample[0] is clip: vn_audio_clip_tick.samples = {**samples, channel: (updated, sample[1])}
        context = vn_audio_context(channel)
        for attribute in ("vn_music_room_owner", "vn_replay_owner", "vn_ui_feedback_owner"):
            record = getattr(context, attribute, None)
            if record and record["claim"]["serial"] == previous: setattr(context, attribute, dict(record, claim=claim))
        room = vn_audio_context("vn_musicroom") if "vn_musicroom" in vn_audio_channels else None
        record = getattr(room, "vn_music_room_owner", None)
        if record and record.get("hold"):
            held = [dict(item, serial=claim["serial"]) if item["channel"] == channel and item["serial"] == previous else item for item in record["hold"]]
            if any(before is not after for before, after in zip(record["hold"], held)):
                parents = [execution for execution in renpy.game.contexts if execution.music.get(renpy.audio.audio.get_channel("vn_musicroom").name) is room]
                current = renpy.audio.audio.get_channel("vn_musicroom").copy_context()
                current.vn_music_room_owner = dict(record, hold=held)
                for execution in parents: execution.music = {**execution.music, renpy.audio.audio.get_channel("vn_musicroom").name: current}
                vn_audio_retain("vn_musicroom")

    def vn_audio_after_load():
        execution = renpy.game.contexts[0]
        for name, retained in vn_audio_retained.items():
            if name in vn_audio_channels and retained["owner"] is execution.info and (vn_audio_state(retained["context"]) or getattr(retained["context"], "vn_audio_track_fade", None)):
                channel = renpy.audio.audio.get_channel(name)
                execution.music = {**execution.music, channel.name: retained["context"]}
        vn_audio_sample.samples = {}
        vn_audio_sync.pending = True

    def vn_audio_sync():
        checkpoint = renpy.game.log.current
        rolled = renpy.game.after_rollback and getattr(vn_audio_sync, "checkpoint", None) is not checkpoint
        loaded = getattr(vn_audio_sync, "pending", False)
        vn_audio_sync.pending = False
        for name in vn_audio_active:
            channel = renpy.audio.audio.get_channel(name)
            context = channel.get_context()
            state = vn_audio_state(context)
            if not state: continue
            if rolled or loaded or channel.last_changed != context.last_changed:
                parents = [execution for execution in renpy.game.contexts if execution.music.get(channel.name) is context]
                paused, pause_revision, old_serial = context.pause, getattr(context, "vn_audio_pause_revision", None), context.last_changed
                if state["ended"]:
                    renpy.music.stop(channel=name, fadeout=0)
                    channel.get_context().vn_audio_playback = dict(state, serial=channel.get_context().last_changed)
                    vn_audio_rebased(name, old_serial, dict(owner=state["owner"], serial=channel.get_context().last_changed))
                else:
                    claim = vn_audio_play(name, state["path"], state["loop"], state["volume"], owner=state["owner"], restart=True, position=state["position"], resume=state, playlist=state.get("playlist"))
                    renpy.music.set_pause(paused, channel=name)
                    channel.get_context().vn_audio_pause_revision = pause_revision
                    vn_audio_rebased(name, old_serial, claim)
                current = channel.get_context()
                for execution in parents: execution.music = {**execution.music, channel.name: current}
                vn_audio_retain(name)
        if renpy.game.after_rollback: vn_audio_sync.checkpoint = checkpoint

    config.periodic_callbacks.append(vn_audio_sample)
    config.interact_callbacks.append(vn_audio_sync)
    config.after_load_callbacks.insert(0, vn_audio_after_load)
`;
}
