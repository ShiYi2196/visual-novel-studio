import { effectiveUiComponents, type Project } from '../core/model';
import { pythonBlockLiteral, pythonLiteral } from './literals';

export const uiAudioSourceDefaults = 'default vn_audio_source_requests = {}\ndefault vn_audio_source_autoplayed = {}\ndefault vn_audio_source_channels = {}\n';

export function createUiAudioSourceRuntime(project: Project) {
  const pages = new Map(project.ui.customPages.flatMap(page => page.components.map(component => [component.id, page.id] as const)));
  const components = [...effectiveUiComponents(project.ui), ...project.ui.customPages.flatMap(page => page.components)];
  const definitions = Object.fromEntries(components.filter(component => component.audioSource).map(component => [component.id,
    { ...component.audioSource, page: pages.get(component.id) ?? 'ui:' + component.page }]));
  return `
    vn_audio_source_definitions = ${pythonBlockLiteral(definitions, 1)}
    vn_audio_source_game_page = ${pythonLiteral(project.gameRuntime?.pageId)}

    def vn_audio_source_target(component_id, task=None):
        definition = vn_audio_source_definitions.get(component_id)
        if not definition: raise Exception("请选择音频播放组件。")
        task = task or globals().get("vn_bp_task")
        if definition["page"] == vn_audio_source_game_page:
            task = vn_game_ui_task()
        elif not task or task.get("page") != definition["page"]:
            raise Exception("音频操作只能使用当前页面实例或游戏常驻音源。")
        if not vn_bp_task_alive(task): raise Exception("音频所在实例已经结束。")
        task = vn_bp_page_event_task(definition["page"], task)
        key = vn_ui_interface_key(task)
        get = vn_ui_control_owner_get(key) or vn_ui_get
        if not vn_ui_component_active(component_id, get): raise Exception("音频组件或所属对象已停用。")
        return definition, key + (component_id,), vn_ui_component_bind_task(task, component_id), get

    def vn_audio_source_channel(definition, key):
        if definition.get("background"): return "music"
        allocation = vn_audio_source_channels.get(key)
        if allocation is None:
            occupied = {record["channel"] for record in vn_audio_source_channels.values()}
            channel = next(("vn_source_%s_%d" % (definition["mixer"], index) for index in range(32) if "vn_source_%s_%d" % (definition["mixer"], index) not in occupied), None)
            if channel is None: raise Exception("同一混音分组最多同时使用32个音频实例。请关闭不再使用的音源。")
            return channel
        return allocation["channel"]

    def vn_audio_source_control(component_id, operation, value=None, asset_id=None, task=None):
        if (globals().get("vn_bp_task") or {}).get("componentLease"): vn_component_guard_object(component_id, "write")
        definition, key, task, get = vn_audio_source_target(component_id, task)
        existing = vn_audio_source_requests.get(key)
        if operation == "play":
            source = asset_id or get(component_id, "audioAsset")
            path = vn_bp_asset(source, "audio") if source else None
            loop, volume, fadein, fadeout = get(component_id, "audioLoop"), get(component_id, "audioVolume"), get(component_id, "audioFadeIn"), get(component_id, "audioFadeOut")
            vn_audio_validate(path, loop, volume, fadein, fadeout, value, 0.)
            channel = vn_audio_source_channel(definition, key)
            claim = vn_audio_play(channel, path, loop, volume, fadein, fadeout, owner=key, restart=value)
            if not definition.get("background"): vn_audio_source_channels[key] = dict(channel=channel, task=task)
            vn_audio_source_requests[key] = dict(component=component_id, channel=channel, claim=claim, task=task, fade=get(component_id, "audioFadeOut"))
        elif operation == "pause":
            if existing: vn_audio_pause(existing["channel"], value, existing["claim"])
        elif operation == "stop":
            if existing:
                vn_audio_stop(existing["channel"], get(component_id, "audioFadeOut"), existing["claim"])
        else: raise Exception("音频操作无效。")
        renpy.retain_after_load()

    def vn_audio_source_rebased(channel, previous, claim):
        for key, record in tuple(vn_audio_source_requests.items()):
            if record["channel"] == channel and record["claim"]["serial"] == previous:
                vn_audio_source_requests[key] = dict(record, claim=claim)

    def vn_audio_source_prune():
        for key, record in tuple(vn_audio_source_requests.items()):
            task = record["task"]
            if vn_bp_task_alive(task) and vn_ui_component_task_alive(task): continue
            state = vn_audio_state(vn_audio_context(record["channel"]))
            if vn_audio_owns(record["channel"], record["claim"]) and state and not state["ended"]:
                if not state.get("stopping"): vn_audio_stop(record["channel"], record["fade"], record["claim"])
                state = vn_audio_state(vn_audio_context(record["channel"]))
                if state and not state["ended"]: continue
            vn_audio_source_requests.pop(key, None)
            vn_audio_source_channels.pop(key, None)
        for key, allocation in tuple(vn_audio_source_channels.items()):
            if key not in vn_audio_source_requests and (not vn_bp_task_alive(allocation["task"]) or not vn_ui_component_task_alive(allocation["task"])): vn_audio_source_channels.pop(key, None)
        for key, attempt in tuple(vn_audio_source_autoplayed.items()):
            if not vn_bp_task_alive(attempt["task"]):
                vn_audio_source_autoplayed.pop(key, None)
        if renpy.game.after_rollback: return
        for interface in tuple(vn_ui_interface_records.values()):
            task = interface["task"]
            if not interface.get("created") or interface.get("closing") or not vn_bp_task_alive(task): continue
            for component_id, definition in vn_audio_source_definitions.items():
                if definition["page"] != task.get("page") or not definition["autoplay"]: continue
                key = vn_ui_interface_key(task) + (component_id,)
                get = vn_ui_control_owner_get(vn_ui_interface_key(task)) or vn_ui_get
                if not vn_ui_component_active(component_id, get): continue
                if not get(component_id, "audioAsset"): continue
                previous = vn_audio_source_autoplayed.get(key)
                asset = get(component_id, "audioAsset")
                if previous and previous["asset"] == asset and vn_ui_component_task_alive(previous["task"], get): continue
                bound = vn_ui_component_bind_task(task, component_id)
                vn_audio_source_autoplayed[key] = dict(task=bound, asset=asset)
                try:
                    vn_audio_source_control(component_id, "play", False, task=bound)
                except Exception as error:
                    failure = repr((key, get(component_id, "audioAsset"), bound.get("componentLeases"), str(error)))
                    failures = getattr(vn_audio_source_prune, "failures", set())
                    if failure not in failures:
                        renpy.log("音频自动播放失败：" + str(error))
                        vn_audio_source_prune.failures = (failures | {failure}) if len(failures) < 256 else {failure}

    def vn_audio_source_reset():
        global vn_audio_retained, vn_audio_active
        for record in tuple(vn_audio_source_requests.values()): vn_audio_stop(record["channel"], 0, record["claim"])
        for channel in vn_audio_active: vn_audio_stop(channel, 0)
        vn_audio_source_requests.clear()
        vn_audio_source_autoplayed.clear()
        vn_audio_source_channels.clear()
        vn_audio_retained = {}
        vn_audio_active = ()
        vn_audio_sample.samples = {}

    def vn_audio_source_owner_alive(owner):
        if not isinstance(owner, tuple) or not owner or owner[-1] not in vn_audio_source_definitions: return True
        record = vn_audio_source_requests.get(owner)
        return bool(record and vn_bp_task_alive(record["task"]) and vn_ui_component_task_alive(record["task"]))

    def vn_audio_story_play(channel, path, loop=True, fade=0.):
        definition_id = next((identity for identity, definition in vn_audio_source_definitions.items() if definition.get("background")), None) if channel == "music" else None
        if definition_id:
            definition, key, task, get = vn_audio_source_target(definition_id)
            claim = vn_audio_play(channel, path, loop, get(definition_id, "audioVolume"), fade, owner=key)
            vn_audio_source_requests[key] = dict(component=definition_id, channel=channel, claim=claim, task=task, fade=get(definition_id, "audioFadeOut"))
        else: vn_audio_play(channel, path, loop, fadein=fade, owner=("story", channel))

    config.interact_callbacks.append(vn_audio_source_prune)
    config.periodic_callbacks.append(vn_audio_source_prune)
`;
}
