import type { UiComponent } from '../core/model';

/** Shared by authored controls, default menus and collection widgets. */
export const componentActions: Partial<Record<NonNullable<UiComponent['action']>, string>> = {
  start: 'VnStartGame()', load: 'VnUiMenu("load")', preferences: 'VnUiMenu("preferences")',
  gallery: 'VnUiMenu("gallery")', music: 'VnUiMenu("music_room")', quit: 'Quit(confirm=True)',
  save: 'VnUiMenu("save")', history: 'VnUiMenu("history")',
  advanceDialogue: 'VnAdvanceDialogue()',
  auto: 'Preference("auto-forward", "toggle")', skip: 'VnSkip()',
  return: 'VnUiNavigate(Jump("vn_bp_menu_return") if vn_bp_menu_active else VnUiMenu("main_menu") if main_menu else Return())', mainMenu: 'MainMenu()', rollback: 'Rollback()',
  window: 'vn_bound_preference_action("fullscreen", False, Preference("display", "window"))', fullscreen: 'vn_bound_preference_action("fullscreen", True, Preference("display", "fullscreen"))',
  mute: 'Preference("all mute", "toggle")', skipSeen: 'vn_bound_preference_action("skipAll", False, Preference("skip", "seen"))',
  skipAll: 'vn_bound_preference_action("skipAll", True, Preference("skip", "all"))', transitions: 'Preference("transitions", "toggle")',
  pause: 'VnUiMenu("pause_menu")', chapterSelect: 'VnUiMenu("chapter_select")', voiceCollection: 'VnUiMenu("voice_collection")',
  flowchart: 'VnUiMenu("flowchart")', staff: 'VnUiMenu("staff_roll")',
  hideInterface: 'HideInterface()', musicPrevious: 'vn_music_room.Previous()', musicNext: 'vn_music_room.Next()',
  musicPlayPause: 'vn_music_room.TogglePause()', musicStop: 'vn_music_room.Stop()', musicLoop: 'vn_music_room.ToggleLoop()', musicShuffle: 'vn_music_room.ToggleShuffle()',
  voiceSettings: 'VnUiMenu("voice_settings")', resetPreferences: 'Confirm("恢复全部初始设置吗？", Function(vn_reset_preferences))',
  confirmYes: 'yes_action', confirmNo: 'no_action',
};

export const advanceDialogueRuntime = `    def vn_current_dialogue_entry():
        if renpy.current_interact_type() != "say" or store._menu or not vn_interface_visible or vn_performance_active or vn_showing_retained or vn_ui_pages_modal():
            return None
        say = renpy.get_screen("say")
        screens = vn_input_screens()
        if say is None or say not in screens or any(screen.modal for screen in screens[screens.index(say) + 1:]):
            return None
        entries = [entry for entry in renpy.game.context().scene_lists.layers.get("transient", ()) if isinstance(entry.displayable, renpy.display.behavior.SayBehavior)]
        return entries[0] if len(entries) == 1 else None

    class VnAdvanceDialogue(Action, DictEquality):
        def get_sensitive(self):
            return vn_current_dialogue_entry() is not None

        def __call__(self):
            entry = vn_current_dialogue_entry()
            if entry is None or renpy.current_screen() is not renpy.get_screen("say") or renpy.display.focus.get_grab() is not None:
                return None
            text = renpy.get_displayable("say", "what")
            if not isinstance(text, renpy.text.text.Text):
                return None
            event = vn_ui_pygame.event.Event(renpy.display.core.EVENTNAME, {"eventnames": ["dismiss", "dismiss_unfocused"], "up": False})
            now = renpy.game.interface.event_time
            elapsed = max(0.0, now - entry.show_time) if entry.show_time is not None else 0.0
            result = text.event(event, -1, -1, elapsed)
            if result is not None:
                return result
            return entry.displayable.event(event, -1, -1, elapsed)

`;
