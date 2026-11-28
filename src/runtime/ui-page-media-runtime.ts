import { effectiveUiComponents, type Project } from '../core/model';
import { pageSoundDefinition } from '../core/ui-page-media';
import { uiButtonPropertyRemoved } from '../core/ui-button-behavior-state';
import { pythonBlockLiteral, pythonLiteral } from './literals';

export const uiPageMediaDefaults = `default vn_ui_page_audio_records = []
default vn_ui_page_audio_retained = None
default vn_ui_page_audio_requests = {}
`;

export function createUiPageMediaRuntime(project: Project): string {
  const components = [...effectiveUiComponents(project.ui), ...project.ui.customPages.flatMap(page => page.components)];
  const definitions = Object.fromEntries(components.filter(component => component.pageAudio).map(component => {
    const pageId = component.page === 'custom' ? project.ui.customPages.find(page => page.components.some(item => item.id === component.id))!.id : 'ui:' + component.page;
    const path = project.assets.find(asset => asset.id === component.pageAudio!.assetId && asset.kind === 'audio')?.path.replaceAll('\\', '/') ?? null;
    return [pageId, { ...component.pageAudio, path, componentId: component.id }];
  }));
  const pages = new Map(project.ui.customPages.flatMap(page => page.components.map(component => [component.id, page.id] as const)));
  const pageId = (component: typeof components[number]) => component.page === 'custom' ? pages.get(component.id)! : 'ui:' + component.page;
  const soundIds = new Set(project.assets.filter(asset => asset.kind === 'audio').map(asset => asset.id));
  const soundFields = ['hoverSound', 'clickSound'] as const;
  const sounds = Object.fromEntries(components.filter(component => component.pageSound).map(component => {
    const id = pageId(component), definition = pageSoundDefinition(project, id);
    const values = (mode: 'enabled' | 'fallback') => Object.fromEntries(soundFields.map(field => {
      const asset = definition[mode][`${field}Id`];
      return [field, asset && soundIds.has(asset) ? asset : ''];
    }));
    return [id, { componentId: component.id, enabled: values('enabled'), fallback: values('fallback'), owned: soundFields.filter(field => component.pageSound![`${field}Id`] !== undefined) }];
  }));
  const inherited = Object.fromEntries(components.filter(component => sounds[pageId(component)]).map(component => [component.id,
    soundFields.filter(field => component[`${field}Id`] === undefined && !uiButtonPropertyRemoved(component, field))]));
  return `
    vn_ui_page_audio_definitions = ${pythonLiteral(definitions)}
    vn_ui_page_sounds = ${pythonBlockLiteral(sounds, 1)}
    vn_ui_inherited_sounds = ${pythonBlockLiteral(inherited, 1)}

    class VnUiFeedbackPath(str):
        def __new__(cls, path, owners=()):
            result = str.__new__(cls, path)
            result.owners = tuple(owners)
            return result

    def vn_ui_feedback_file(path, *owners):
        return VnUiFeedbackPath(path, [owner for owner in owners if owner]) if path and any(owners) else path

    def vn_ui_install_feedback_channel():
        channel = renpy.audio.audio.get_channel("vn_ui_feedback")
        enqueue = channel.enqueue
        if getattr(enqueue, "vn_feedback", False): return
        def enqueue_feedback(filenames, *args, **kwargs):
            result = enqueue(filenames, *args, **kwargs)
            owners = getattr(filenames[-1], "owners", ()) if filenames else ()
            channel.vn_component_request = (channel.get_context(), owners) if owners else None
            return result
        enqueue_feedback.vn_feedback = True
        channel.enqueue = enqueue_feedback

    if vn_ui_page_sounds: vn_ui_install_feedback_channel()

    def vn_ui_page_sound_id(page_id, property, component_id=None):
        sound = vn_ui_page_sounds.get(page_id)
        if not sound or component_id is not None and property not in vn_ui_inherited_sounds.get(component_id, ()): return None
        return sound["enabled" if vn_ui_component_active(sound["componentId"]) else "fallback"][property]

    def vn_ui_page_sound_path(page_id, property, fallback=None, component_id=None):
        identity = vn_ui_page_sound_id(page_id, property, component_id)
        if identity is None: return vn_ui_feedback_file(fallback, component_id)
        sound = vn_ui_page_sounds[page_id]
        owner = sound["componentId"] if property in sound["owned"] and vn_ui_component_active(sound["componentId"]) else None
        return vn_ui_feedback_file(vn_bp_optional_asset(identity, "audio"), component_id, owner)

    def vn_ui_page_sound_options(options, page_id, component_id=None):
        if page_id not in vn_ui_page_sounds: return options
        result = dict(options)
        for field in ("hoverSound", "clickSound"):
            key = field + "Path"
            result[key] = vn_ui_page_sound_path(page_id, field, result.get(key), component_id)
        return result

    def vn_ui_feedback_play(path, component_id, property):
        if not path: return
        renpy.play(path, channel="vn_ui_feedback")
        if not component_id: return
        context = renpy.audio.audio.get_channel("vn_ui_feedback").get_context()
        owners = [component_id]
        sound = vn_ui_page_sounds.get(vn_ui_component_pages.get(component_id))
        if sound and property in sound["owned"] and property in vn_ui_inherited_sounds.get(component_id, ()) and vn_ui_component_active(sound["componentId"]) and property not in vn_ui_overrides.get(component_id, {}) and vn_ui_property_control(component_id, property) is None:
            owners.append(sound["componentId"])
        context.vn_ui_component_feedback = (context.last_changed, tuple(owners))

    def vn_ui_feedback_disable(identities):
        channel = renpy.audio.audio.get_channel("vn_ui_feedback")
        context = channel.get_context()
        request = getattr(context, "vn_ui_component_feedback", None)
        native = getattr(channel, "vn_component_request", None)
        if request and request[0] == context.last_changed and any(owner in identities for owner in request[1]) or native and native[0].last_changed == context.last_changed and any(owner in identities for owner in native[1]):
            renpy.music.stop(channel="vn_ui_feedback", fadeout=0)

    def vn_ui_page_audio_serial():
        return renpy.audio.audio.get_channel("music").get_context().last_changed

    def vn_ui_page_audio_state(context):
        state = getattr(context, "vn_page_audio", None)
        return state if state and state.get("serial") == context.last_changed else None

    def vn_ui_page_audio_retain():
        global vn_ui_page_audio_retained
        if renpy.game.after_rollback:
            return
        execution = renpy.game.contexts[0]
        channel_name = renpy.audio.audio.get_channel("music").name
        context = execution.music.get(channel_name)
        if context is None:
            return
        if not vn_ui_page_audio_state(context) and not any(record.get("owner") is execution.info for record in vn_ui_page_audio_records):
            vn_ui_page_audio_retained = None
            return
        if vn_ui_page_audio_retained and vn_ui_page_audio_retained["owner"] is execution.info and vn_ui_page_audio_retained["context"] is context:
            return
        vn_ui_page_audio_retained = dict(owner=execution.info, channel=channel_name, context=context)
        renpy.retain_after_load()

    def vn_ui_page_audio_after_load():
        global vn_ui_page_audio_retained
        execution = renpy.game.contexts[0]
        channel_name = renpy.audio.audio.get_channel("music").name
        retained = vn_ui_page_audio_retained
        if retained and retained["owner"] is execution.info and retained["channel"] == channel_name:
            execution.music = {**execution.music, channel_name: retained["context"]}
        for record in vn_ui_page_audio_records:
            page = record.get("page")
            identity = vn_ui_page_audio_definitions.get(page, {}).get("componentId")
            if identity and record["key"] not in vn_ui_page_audio_requests:
                vn_ui_page_audio_requests[record["key"]] = dict(component=identity, owner=record["owner"], title=page == "ui:main", serial=record["serial"])
        if vn_ui_page_audio_requests:
            vn_ui_page_audio_components_changed({request["component"] for request in vn_ui_page_audio_requests.values()})
            vn_ui_page_audio_sync.recheck = renpy.game.after_rollback
        vn_ui_page_audio_sync()
        if retained and retained["owner"] is execution.info and retained["channel"] == channel_name:
            vn_ui_page_audio_retained = dict(retained, context=execution.music[channel_name])
            renpy.retain_after_load()

    def vn_ui_page_audio_sample():
        if renpy.game.after_rollback:
            return
        vn_ui_page_audio_retain()
        audio = renpy.audio.audio
        with audio.lock:
            channel = audio.get_channel("music")
            context = channel.get_context()
            state = vn_ui_page_audio_state(context)
            if not state or channel.last_changed != context.last_changed or not audio.pcm_ok or channel._number is None:
                return
            filename = audio.renpysound.playing_name(channel._number)
            if filename in state.get("playbackNames", ()):
                position = channel.get_pos()
                if position is None or position < 0 or audio.renpysound.playing_name(channel._number) != filename:
                    return
                state = dict(state, position=max(0, position), started=True)
            elif not filename and not channel.queue and state.get("path") and not state.get("loop") and audio.renpysound.queue_depth(channel._number) == 0:
                state = dict(state, path=None, ended=True)
            else:
                return
        context.vn_page_audio = state
        for record in vn_ui_page_audio_records:
            if record["serial"] == context.last_changed:
                record["current"] = dict(state, volume=context.secondary_volume, volumeSerial=context.secondary_volume_time, paused=renpy.music.get_pause(channel="music"))
        renpy.retain_after_load()

    def vn_ui_page_audio_snapshot():
        vn_ui_page_audio_sample()
        context = renpy.audio.audio.get_channel("music").get_context()
        state = vn_ui_page_audio_state(context)
        playback = dict(state) if state else dict(path=renpy.music.get_playing(channel="music"), position=renpy.music.get_pos(channel="music"),
            loop=list(renpy.music.get_loop(channel="music") or []), relative=context.last_relative_volume, started=True)
        return dict(playback, serial=context.last_changed, volume=context.secondary_volume, volumeSerial=context.secondary_volume_time, paused=renpy.music.get_pause(channel="music"))

    def vn_ui_page_audio_seek(filename, position):
        if not isinstance(filename, str) or not position:
            return filename
        clauses, name = filename[1:].split(">", 1) if filename.startswith("<") and ">" in filename else ("", filename)
        words = clauses.split()
        for index in range(len(words) - 2, -1, -1):
            if words[index] == "from":
                del words[index:index + 2]
        return "<" + " ".join(words + ["from", str(max(0, position))]) + ">" + name

    def vn_ui_page_audio_playback_name(filename, outgoing):
        if not isinstance(filename, str) or filename != outgoing:
            return filename
        clauses, name = filename[1:].split(">", 1) if filename.startswith("<") and ">" in filename else ("", filename)
        words = clauses.split()
        if "from" in words:
            index = words.index("from") + 1
            words[index] = words[index][1:] if words[index].startswith("+") else "+" + words[index]
        else:
            words.extend(["from", "0"])
        return "<" + " ".join(words) + ">" + name

    def vn_ui_page_audio_play(snapshot, fade=0, volume=True, fade_out=None):
        context = renpy.audio.audio.get_channel("music").copy_context()
        if volume:
            renpy.music.set_volume(snapshot.get("volume", 1), delay=0, channel="music")
        filename = snapshot.get("path")
        loops = snapshot.get("loop") or []
        relative = snapshot.get("relative", 1)
        fade_out = fade if fade_out is None else fade_out
        audio = renpy.audio.audio
        with audio.lock:
            channel = audio.get_channel("music")
            outgoing = audio.renpysound.playing_name(channel._number) if audio.pcm_ok and channel._number is not None else None
        first = vn_ui_page_audio_playback_name(vn_ui_page_audio_seek(filename, snapshot.get("position")), outgoing)
        queued = [vn_ui_page_audio_playback_name(item, outgoing) for item in loops]
        if not filename or snapshot.get("ended"):
            renpy.music.stop(channel="music", fadeout=fade_out)
        elif snapshot.get("position"):
            renpy.music.play(first, channel="music", loop=False, fadeout=fade_out, fadein=fade, relative_volume=relative)
            if loops:
                renpy.music.queue(queued, channel="music", loop=True, clear_queue=True, relative_volume=relative)
        else:
            renpy.music.play(queued or first, channel="music", loop=bool(loops), fadeout=fade_out, fadein=fade, relative_volume=relative)
        renpy.music.set_pause(snapshot.get("paused", False), channel="music")
        context = renpy.audio.audio.get_channel("music").get_context()
        context.vn_page_audio = dict(snapshot, serial=context.last_changed, relative=relative, playbackNames=[first] + queued if filename else [], started=False)
        return context

    def vn_ui_page_audio_promote(record, source):
        channel_name = renpy.audio.audio.get_channel("music").name
        for parent in record.get("parents", []):
            execution = next((context for context in renpy.game.contexts if context.info is parent["owner"]), None)
            if execution is None or execution is renpy.game.context():
                continue
            previous = execution.music.get(channel_name)
            if previous is None:
                continue
            track_owned = previous.last_changed in (parent["serial"], record["serial"])
            volume_owned = previous.secondary_volume_time in (parent["volumeSerial"], record["volumeSerial"])
            updated = source.copy() if track_owned else previous.copy()
            if not volume_owned:
                updated.secondary_volume = previous.secondary_volume
                updated.secondary_volume_time = previous.secondary_volume_time
            elif not track_owned:
                updated.secondary_volume = source.secondary_volume
                updated.secondary_volume_time = source.secondary_volume_time
            updated.pause = source.pause if previous.pause == parent.get("paused", False) else previous.pause
            if previous.pan_time != parent.get("panSerial"):
                updated.pan = previous.pan
                updated.pan_time = previous.pan_time
            elif not track_owned:
                updated.pan = source.pan
                updated.pan_time = source.pan_time
            execution.music = {**execution.music, channel_name: updated}

    def vn_ui_page_audio_rebase_serial(previous, current):
        for key, request in tuple(vn_ui_page_audio_requests.items()):
            if request.get("serial") == previous:
                vn_ui_page_audio_requests[key] = dict(request, serial=current.last_changed)
        for record in vn_ui_page_audio_records:
            if record["serial"] == previous:
                record["serial"] = current.last_changed
            for parent in record.get("parents", []):
                if parent["serial"] == previous:
                    parent["serial"] = current.last_changed

    def vn_ui_page_audio_sync():
        channel = renpy.audio.audio.get_channel("music")
        context = channel.get_context()
        state = vn_ui_page_audio_state(context)
        checkpoint = renpy.game.log.current
        rolled = renpy.game.after_rollback and getattr(vn_ui_page_audio_sync, "checkpoint", None) is not checkpoint
        if state and (rolled or channel.last_changed != context.last_changed):
            previous = context.last_changed
            snapshot = dict(state, volume=context.secondary_volume, volumeSerial=context.secondary_volume_time, paused=context.pause)
            parents = [execution for execution in renpy.game.contexts if execution.music.get(channel.name) is context]
            current = vn_ui_page_audio_play(snapshot, volume=False)
            for execution in parents:
                execution.music = {**execution.music, channel.name: current}
            vn_ui_page_audio_rebase_serial(previous, current)
        if renpy.game.after_rollback:
            vn_ui_page_audio_sync.checkpoint = checkpoint
        else:
            vn_ui_page_audio_sample()
            if getattr(vn_ui_page_audio_sync, "recheck", False):
                vn_ui_page_audio_sync.recheck = False
                vn_ui_page_audio_components_changed({request["component"] for request in vn_ui_page_audio_requests.values()})

    def vn_ui_page_audio_show(page_id, token=None, title=False):
        definition = vn_ui_page_audio_definitions.get(page_id)
        if not definition or page_id == "ui:main" and not title or renpy.game.after_rollback:
            return
        if page_id == "ui:say":
            token = "dialogue"
        key = (page_id, token)
        component_id = definition.get("componentId")
        if component_id:
            if key not in vn_ui_page_audio_requests:
                vn_ui_page_audio_requests[key] = dict(component=component_id, title=title, owner=renpy.context(), serial=vn_ui_page_audio_serial())
            if not vn_ui_component_active(component_id): return
        if any(record["key"] == key for record in vn_ui_page_audio_records):
            return
        if component_id and vn_ui_page_audio_requests[key]["serial"] != vn_ui_page_audio_serial(): return
        before = vn_ui_page_audio_snapshot()
        previous = next((record for record in reversed(vn_ui_page_audio_records) if record["serial"] == before["serial"]), None)
        channel_name = renpy.audio.audio.get_channel("music").name
        parents = []
        for execution in renpy.game.contexts[:-1]:
            context = execution.music.get(channel_name)
            if context is not None:
                parents.append(dict(owner=execution.info, serial=context.last_changed, volumeSerial=context.secondary_volume_time, paused=context.pause, panSerial=context.pan_time))
        record = dict(key=key, page=page_id, token=token, before=before, owner=renpy.context(), parents=parents,
            previous=previous["key"] if previous else None, close="stop" if title else definition["onClose"], fade=definition["fadeOut"])
        filename = (("<volume %s>" % definition["volume"]) if definition["volume"] != 1 else "") + definition["path"] if definition["path"] else None
        snapshot = dict(path=filename, loop=[filename] if filename and definition["loop"] else [], position=0, relative=1, volume=1, paused=False, started=False, ended=False)
        context = vn_ui_page_audio_play(snapshot, definition["fadeIn"], fade_out=definition["fadeOut"])
        record.update(serial=context.last_changed, volumeSerial=context.secondary_volume_time, paused=context.pause, current=dict(snapshot))
        vn_ui_page_audio_records.append(record)
        vn_ui_page_audio_retain()
        renpy.retain_after_load()

    def vn_ui_page_audio_end(page_id, token=None, title=False, disabled=False):
        if page_id in ("ui:main", "ui:say") and not title:
            return
        if not disabled and (vn_ui_page_audio_definitions.get(page_id) or {}).get("componentId"):
            for key in tuple(vn_ui_page_audio_requests):
                if key[0] == page_id and (token is None or key[1] == token): vn_ui_page_audio_requests.pop(key, None)
        closing = [record for record in reversed(vn_ui_page_audio_records) if record["page"] == page_id and (token is None or record["token"] == token)]
        for record in closing:
            if record not in vn_ui_page_audio_records:
                continue
            current = vn_ui_page_audio_snapshot()
            vn_ui_page_audio_records.remove(record)
            mode = "restore" if disabled else record["close"]
            replacement = record["before"] if mode == "restore" else dict(path=None, loop=[], volume=record["before"].get("volume", 1), paused=False)
            nested = [item for item in vn_ui_page_audio_records if item.get("previous") == record["key"]]
            pending = [(key, request) for key, request in vn_ui_page_audio_requests.items() if request.get("behind") == record["key"]]
            for item in nested:
                item["previous"] = record.get("previous") if mode == "restore" else None
                if mode != "keep":
                    item["before"] = replacement
            if pending and nested:
                for key, request in pending: vn_ui_page_audio_requests[key] = dict(request, behind=nested[0]["key"])
            if any(item["serial"] == current["serial"] for item in vn_ui_page_audio_records):
                continue
            track_owned = current["serial"] == record["serial"]
            volume_owned = current["volumeSerial"] == record["volumeSerial"]
            if mode != "keep" and track_owned:
                source = vn_ui_page_audio_play(replacement, 0 if disabled else record["fade"], volume=volume_owned)
                if current["paused"] != record.get("paused", False):
                    renpy.music.set_pause(current["paused"], channel="music")
                    source = renpy.audio.audio.get_channel("music").get_context()
            else:
                source = renpy.audio.audio.get_channel("music").get_context()
                if mode != "keep" and volume_owned:
                    source = renpy.audio.audio.get_channel("music").copy_context()
                    renpy.music.set_volume(replacement.get("volume", 1), delay=0, channel="music")
            vn_ui_page_audio_promote(record, source)
            if mode == "restore" and track_owned:
                previous = next((item for item in vn_ui_page_audio_records if item["key"] == record.get("previous")), None)
                if previous is not None:
                    previous["serial"] = source.last_changed
                    if volume_owned and previous["volumeSerial"] == record["before"]["volumeSerial"]:
                        previous["volumeSerial"] = source.secondary_volume_time
            if pending and not nested:
                for key, request in pending:
                    vn_ui_page_audio_requests[key] = dict(request, behind=None, serial=source.last_changed if mode == "restore" and track_owned else None)
                if mode == "restore" and track_owned:
                    vn_ui_page_audio_components_changed({request["component"] for key, request in pending})
            vn_ui_page_audio_retain()
            renpy.retain_after_load()

    def vn_ui_page_audio_components_changed(affected):
        for key, request in list(vn_ui_page_audio_requests.items()):
            if request["component"] not in affected: continue
            page_id, token = key
            record = next((item for item in vn_ui_page_audio_records if item["key"] == key), None)
            if not vn_ui_component_active(request["component"]):
                if record is not None:
                    owned = vn_ui_page_audio_serial() == record["serial"]
                    nested = next((item["key"] for item in vn_ui_page_audio_records if item.get("previous") == record["key"]), None)
                    vn_ui_page_audio_end(page_id, token, title=True, disabled=True)
                    vn_ui_page_audio_requests[key] = dict(request, serial=vn_ui_page_audio_serial() if owned else None, behind=nested)
                continue
            if record is None and request["serial"] == vn_ui_page_audio_serial() and any(context.info is request["owner"] for context in renpy.game.contexts):
                vn_ui_page_audio_show(page_id, token, title=request["title"])

    def vn_ui_page_audio_clear():
        for record in list(reversed(vn_ui_page_audio_records)):
            vn_ui_page_audio_end(record["page"], record["token"], title=True)
        vn_ui_page_audio_requests.clear()

    if vn_ui_page_audio_definitions:
        config.interact_callbacks.insert(0, vn_ui_page_audio_sync)
        config.periodic_callbacks.append(vn_ui_page_audio_sample)
        config.after_load_callbacks.insert(0, vn_ui_page_audio_after_load)
`;
}
