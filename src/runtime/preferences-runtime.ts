import type { Project } from '../core/model';
import { playerPreferenceKeys, preferenceInfo } from '../core/preferences';
import { pythonLiteral } from './literals';

export const preferenceNativeFields = { textSpeed: 'text_cps', autoForwardTime: 'afm_time', fullscreen: 'fullscreen', skipAll: 'skip_unseen', voiceSustain: 'voice_sustain' };
export const preferenceNativeMixers = { masterVolume: 'main', musicVolume: 'music', soundVolume: 'sfx', ambientVolume: 'ambient', voiceVolume: 'voice' };

/** One player preference store for native menus, authored controls and blueprints. */
export function createPreferencesRuntime(project: Project): string {
  // Each setting as the author presents it: name, slider range and engine limits.
  const info = Object.fromEntries(playerPreferenceKeys.map(key => { const { help: _help, ...item } = preferenceInfo(project, key); return [key, item]; }));
  const defaults = Object.fromEntries(playerPreferenceKeys.map(key => [key, info[key].initial]));
  const fields = preferenceNativeFields, mixers = preferenceNativeMixers;
  const tags = Object.fromEntries([["", "vn_voice_other"], ...project.characters.map(c => [c.id, `vn_voice_${c.id}`])]);
  return `# Player options are persistent preferences, independent of story saves.
${Object.entries(fields).map(([key, field]) => `default preferences.${field} = ${pythonLiteral(defaults[key])}`).join('\n')}
${Object.entries(mixers).map(([key, mixer]) => `default preferences.volume.${mixer} = ${pythonLiteral(defaults[key])}`).join('\n')}
default preferences.physical_size = (${String(defaults.windowSize).split('x').join(', ')})
default persistent.vn_dialogue_opacity = ${pythonLiteral(defaults.dialogueOpacity)}

init python:
    renpy.music.register_channel("ambient", mixer="ambient", loop=True)
    vn_preference_defaults = ${pythonLiteral(defaults)}
    vn_preference_info = ${pythonLiteral(info)}
    vn_preference_fields = ${pythonLiteral(fields)}
    vn_preference_mixers = ${pythonLiteral(mixers)}
    vn_voice_tags = ${pythonLiteral(tags)}
    vn_voice_characters = ${pythonLiteral([...project.characters.map(c => [c.id, c.name]), ['', '旁白及其他']])}

    def vn_preference_tag(character_id):
        if character_id is None:
            character_id = ""
        if not isinstance(character_id, str) or character_id not in vn_voice_tags:
            raise Exception("角色音量引用的角色不存在，请重新选择。")
        return vn_voice_tags[character_id]

    def vn_preference_equal(actual, expected):
        if isinstance(actual, (int, float)) and not isinstance(actual, bool) and isinstance(expected, (int, float)) and not isinstance(expected, bool):
            return abs(actual - expected) < 0.0000001
        return type(actual) is type(expected) and actual == expected

    def vn_bound_preference_action(key, value, fallback):
        return ${project.gameRuntime ? 'VnSetPreference(key, value) if vn_game_active_binding((key, None)) else fallback' : 'fallback'}

    def vn_window_dimensions(value):
        width, height = (int(part) for part in value.split("x"))
        width = min(width, round(height * ${project.width / project.height}))
        return (width, round(width * ${project.height / project.width}))

    def vn_window_option_available(value):
        if _preferences.fullscreen or not renpy.get_renderer_info().get("resizable", False):
            return False
        width, height = vn_window_dimensions(value)
        # SDL reports usable desktop bounds, excluding the taskbar.
        try:
            display = renpy.display.core.pygame.display
            bounds = display.get_display_usable_bounds(display.get_window_display_index())
            available = (bounds[2], bounds[3])
        except Exception:
            bounds = renpy.display.core.pygame.display.get_display_bounds(0)
            available = (bounds[2], bounds[3])
        dpi = renpy.display.interface.dpi_scale
        return width * dpi <= available[0] - 32 and height * dpi <= available[1] - 112

    def vn_preference_option_selected(key, value, character_id=None):
        if key == "windowSize":
            actual = renpy.get_physical_size() if not _preferences.fullscreen else _preferences.physical_size
            return bool(actual) and all(abs(a - b) <= 1 for a, b in zip(actual, vn_window_dimensions(value)))
        return vn_preference_equal(vn_preference_get(key, character_id), value)

    def vn_preference_get(key, character_id=None):
${project.gameRuntime ? `        binding = vn_game_active_binding(vn_game_slot(key, character_id))
        return vn_game_setting_value(binding) if binding else vn_preference_native_get(key, character_id)

    def vn_game_blueprint_preference_get(key, character_id=None):
        if (globals().get('vn_bp_task') or {}).get('componentLease'):
            binding = vn_game_active_binding(vn_game_slot(key, character_id))
            if not binding or binding['source'] != 'parameter': raise ValueError('组件不能直接读取系统偏好；请关联已声明的参数。')
            vn_component_guard_variable(binding['parameterId'])
        return vn_preference_get(key, character_id)

    def vn_preference_native_get(key, character_id=None):
` : ''}        if key not in vn_preference_info:
            raise Exception("玩家设置不存在，请重新选择。")
        if key in vn_preference_fields:
            return getattr(_preferences, vn_preference_fields[key])
        if key in vn_preference_mixers:
            value = MixerValue(vn_preference_mixers[key]).get_mixer()
            return max(0.0, min(1.0, value / (1.0 if config.quadratic_volumes else config.volume_db_range)))
        if key == "characterVolume":
            return GetCharacterVolume(vn_preference_tag(character_id))
        if key == "dialogueOpacity":
            return persistent.vn_dialogue_opacity
        if key == "windowSize":
            size = _preferences.physical_size or (${project.width}, ${project.height})
            return "%dx%d" % (size[0], size[1])

    def vn_preference_validate(key, value, character_id=None, require_available=False):
        info = vn_preference_info.get(key)
        if not info:
            raise Exception("玩家设置不存在，请重新选择。")
        kind = info["type"]
        limit = info.get("limit") or {}
        valid = isinstance(value, bool) if kind == "boolean" else isinstance(value, str) if kind == "string" else not isinstance(value, bool) and isinstance(value, (int, float)) and __import__("math").isfinite(value) and limit.get("min", 0) <= value and (limit.get("max") is None or value <= limit["max"])
        if not valid or (info.get("options") and value not in info["options"]${project.gameRuntime ? ' and not (key == "windowSize" and (key, None) in vn_game_settings and vn_game_valid_size(value))' : ''}):
            raise Exception(info["name"] + "的值无效，请检查蓝图输入。")
        available = key != "fullscreen" or not value or renpy.can_fullscreen()
        if require_available and not available:
            raise Exception("当前环境无法应用全屏设置；本次设置不会写入任何一项。")
        target = vn_preference_tag(character_id) if key == "characterVolume" else vn_window_dimensions(value) if key == "windowSize" else None
        return key, value, target, available

    def vn_preference_commit(prepared):
        key, value, target, available = prepared
        if not available: return False
        if key in vn_preference_fields:
            setattr(_preferences, vn_preference_fields[key], value)
        elif key in vn_preference_mixers:
            MixerValue(vn_preference_mixers[key]).set_mixer(float(value) * (1.0 if config.quadratic_volumes else config.volume_db_range))
        elif key == "characterVolume":
            persistent._character_volume[target] = float(value)
            if 'vn_managed_list_voice_volume' in globals(): vn_managed_list_voice_volume(target, float(value))
        elif key == "dialogueOpacity":
            persistent.vn_dialogue_opacity = float(value)
        elif key == "windowSize":
            renpy.set_physical_size(target)
        return True

    def vn_preference_set(key, value, character_id=None, refresh=True):
${project.gameRuntime ? `        parameter = vn_game_setting_write_target(vn_game_slot(key, character_id))
        if parameter:
            if (globals().get('vn_bp_task') or {}).get('componentLease'): vn_component_guard_variable(parameter, 'write')
            return vn_parameter_set(parameter, value, refresh)
        if (globals().get('vn_bp_task') or {}).get('componentLease'): raise ValueError('组件不能直接写入系统偏好；请关联已声明的参数。')
` : ''}        prepared = vn_preference_validate(key, value, character_id)
        if not prepared[3]: return
        changes = None
        if "vn_ui_value_stack" in globals():
            candidate = (key, (character_id or "") if key == "characterVolume" else None)
            changes = vn_ui_property_validate_changes({}, preference_values={candidate: value})
        applied = vn_preference_commit(prepared)
        if changes: vn_ui_property_changes_applied(changes)
        if refresh and applied:
            renpy.restart_interaction()

    @renpy.pure
    class VnSetPreference(Action, DictEquality):
        def __init__(self, key, value, character_id=None, component_id=None):
            self.component_id = component_id
            self.key, self.value, self.character_id = key, value, character_id

        def __call__(self):
            if not self.get_sensitive():
                return
            if self.component_id:
                vn_ui_control_set(self.component_id, self.value)
            else:
                vn_preference_set(self.key, self.value, self.character_id)

        def get_selected(self):
            if self.component_id and (vn_ui_controls[self.component_id]["primary"] in vn_ui_overrides.get(self.component_id, {}) or vn_ui_property_control(self.component_id, vn_ui_controls[self.component_id]["primary"]) is not None):
                return vn_preference_equal(vn_ui_control_get(self.component_id), self.value)
            return vn_preference_option_selected(self.key, self.value, self.character_id)

        def get_sensitive(self, component_available=None, get=None):
            if self.component_id and not (vn_ui_control_available(self.component_id, get=get) if component_available is None else component_available):
                return False
            if self.component_id and vn_ui_property_control(self.component_id, vn_ui_controls[self.component_id]["primary"], get) is not None:
                return True
${project.gameRuntime ? `            if (vn_game_active_binding(vn_game_slot(self.key, self.character_id)) or {}).get('source') == 'constant': return False
` : ''}            if self.key == "windowSize":
                return vn_window_option_available(self.value)
            return self.key != "fullscreen" or not self.value or renpy.can_fullscreen()

    @renpy.pure
    class VnPreferenceValue(BarValue, DictEquality):
        def __init__(self, key, character_id=None, reverse=False, component_id=None, screen_available=None, page_key=None):
            self.component_id, self.screen_available = component_id, screen_available
            self.page_key = page_key
            self.key, self.character_id = key, character_id
            self.reverse = reverse
            info = vn_preference_info[key]
            self.range = {"min": float(info["min"]), "max": float(info["max"]), "step": float(info["step"])}
            self.alt = info["name"]

        def get_adjustment(self):
            if self.component_id: return vn_ui_control_bar_adjustment(self.component_id, self.changed, self.reverse, self.screen_available, getattr(self, "page_key", None))
            # The adjustment runs 0..1; native text-speed bars put instant text at the right-hand end.
            ratio = vn_preference_ratio(self.key, self.character_id)
            if self.reverse:
                ratio = 1.0 - ratio
            start, travel, instant = vn_ui_range_travel(self.range, self.key == "textSpeed")
            return ui.adjustment(adjustable=${project.gameRuntime ? "(vn_game_active_binding(vn_game_slot(self.key, self.character_id)) or {}).get('source') != 'constant'" : 'True'}, range=1.0, value=ratio, changed=self.changed, step=min(1.0, self.range["step"] / travel) if travel > 0 else 1.0)

        def changed(self, value):
            page_key = getattr(self, "page_key", None)
            if self.component_id and page_key is not None: return vn_ui_control_bar_changed(self.component_id, value, self.reverse, page_key)
            if self.component_id: return vn_ui_control_bar_changed(self.component_id, value, self.reverse)
            ratio = 1.0 - value if self.reverse else value
            vn_preference_set(self.key, vn_ui_range_user_value(self.range, ratio, self.key == "textSpeed"), self.character_id)

        def get_style(self):
            return "slider", "vslider"

    def vn_preference_caption(key, character_id, options):
        if key == "windowSize":
            size = _preferences.physical_size if _preferences.fullscreen else renpy.get_physical_size()
            return "%d × %d" % tuple(size or (${project.width}, ${project.height}))
        value = vn_preference_get(key, character_id)
        return next((entry["label"] for entry in options if vn_preference_equal(entry["value"], value)), str(value).replace("x", " × "))

    def vn_preference_ratio(key, character_id=None):
        value = vn_preference_get(key, character_id)
        info = vn_preference_info[key]
        span = {"min": info["min"], "max": info["max"], "step": info["step"]}
        start, travel, instant = vn_ui_range_travel(span, key == "textSpeed")
        if instant and value == 0:
            return 1.0
        return 0.0 if travel <= 0 else max(0.0, min(1.0, (value - start) / travel))

    def vn_preference_fit(key, value):
        # Keep a stored value inside the author's range; instant text stays when the range allows it.
        info = vn_preference_info[key]
        if info["type"] != "number" or isinstance(value, bool) or not isinstance(value, (int, float)):
            return value
        if key == "textSpeed" and value == 0 and info["min"] == 0:
            return value
        return max(info["min"], min(info["max"], value))

    def vn_fit_preferences():
        # A player's settings from an earlier build may lie outside a range the author has since changed.
        for key, info in vn_preference_info.items():
            if info["type"] != "number":
                continue
${project.gameRuntime ? `            if (key, None) in vn_game_settings: continue
` : ''}            if key == "characterVolume":
                for tag, value in list(persistent._character_volume.items()):
${project.gameRuntime ? `                    if any(vn_voice_tags.get(character) == tag for kind, character in vn_game_settings if kind == 'characterVolume'): continue
` : ''}                    persistent._character_volume[tag] = vn_preference_fit(key, value)
                continue
            value = vn_preference_get(key)
            fitted = vn_preference_fit(key, value)
            if not vn_preference_equal(fitted, value):
                vn_preference_set(key, fitted, refresh=False)

    config.start_callbacks.append(vn_fit_preferences)

    def vn_reset_preferences():
        if ${project.gameRuntime ? 'True' : '"vn_ui_value_stack" in globals()'}:
            order = ["windowSize"] + [key for key in vn_preference_defaults if key not in ("windowSize", "fullscreen", "characterVolume")] + ["fullscreen"]
            preferences = [((key, None), vn_preference_defaults[key]) for key in order]
            preferences.extend((("characterVolume", character_id), vn_preference_defaults["characterVolume"]) for character_id in vn_voice_tags)
${project.gameRuntime ? `            preferences = [(slot, value) for slot, value in preferences if slot not in vn_game_settings]
` : ''}            prepared_preferences = [(key, value, vn_preference_validate(key[0], value, key[1])) for key, value in preferences]
            candidates = {key: value for key, value, prepared in prepared_preferences if prepared[3]}
            parameter_reset = vn_parameter_prepare_settings_reset(candidates)
        else:
            parameter_reset = vn_parameter_prepare_settings_reset()
            prepared_preferences = None
        # Unmute first: Ren'Py can raise a zero volume when clearing mute.
        # Applying authored values afterwards preserves an intentional zero.
        for mixer in vn_preference_mixers.values():
            _preferences.set_mute(mixer, False)
        # Set window size before fullscreen because resizing exits fullscreen.
        if prepared_preferences is None:
            for key in ["windowSize"] + [key for key in vn_preference_defaults if key not in ("windowSize", "fullscreen", "characterVolume")]:
                vn_preference_set(key, vn_preference_defaults[key], refresh=False)
            vn_preference_set("fullscreen", vn_preference_defaults["fullscreen"], refresh=False)
            for character_id in vn_voice_tags:
                vn_preference_set("characterVolume", vn_preference_defaults["characterVolume"], character_id, refresh=False)
        else:
            for key, value, prepared in prepared_preferences: vn_preference_commit(prepared)
        vn_parameter_reset_settings(refresh=False, _prepared=parameter_reset)
${project.gameRuntime ? '        vn_game_restore_settings()\n' : ''}        renpy.save_persistent()
        renpy.restart_interaction()

init 1600 python:
    for vn_voice_tag in vn_voice_tags.values():
        persistent._character_volume.setdefault(vn_voice_tag, vn_preference_defaults["characterVolume"])
`;
}
