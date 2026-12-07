/** Native screen objects are never saved in tasks. Their scope stores a small
 * rollback-aware token; renpy.context() supplies the saved owning context. */
export const uiNativePageDefaults = `default vn_ui_native_page_sessions = {}
default vn_ui_native_page_serial = 0
`;

export function createUiNativePageRuntime(detachedMaster = false): string {
  return `
    def vn_ui_input_key(text):
        # The required Input belongs to renpy.input, not a project/minigame
        # variable. Send through its normal filter/caret/length/IME handling.
        session = vn_ui_native_page_scope("ui:keyboard", create=False)
        if not vn_ui_native_page_alive(session):
            return
        widget = renpy.get_displayable("input", "input")
        if widget is None or not widget.editable:
            return
        # A focused virtual key also receives button_select on Return. Let the
        # Input handle that same event, including its action, IME and result.
        trigger = renpy.display.interface.last_event
        if trigger is not None and renpy.map_event(trigger, "input_enter"):
            return widget.event(trigger, 0, 0, widget.st)
        pygame = renpy.display.behavior.pygame
        if text is None:
            event = pygame.event.Event(pygame.KEYDOWN, key=pygame.K_BACKSPACE, unicode="", mod=0, repeat=False)
        else:
            event = pygame.event.Event(pygame.TEXTINPUT, text=str(text))
        try:
            return widget.event(event, 0, 0, 0)
        except renpy.display.core.IgnoreEvent:
            pass

    def vn_ui_native_page_context(session):
        return next((context for context in renpy.game.contexts if context.info is session.get("owner")), None)

    def vn_ui_native_page_screen(session):
        context = vn_ui_native_page_context(session)
        if context is None:
            return None
        if session.get("dialogTicket"):
            return context.scene_lists.get_displayable_by_tag(session["layer"], session["dialogTicket"])
        return context.scene_lists.get_displayable_by_name(session["layer"], tuple(session["screen"]))

    def vn_ui_native_page_alive(session):
        if not session:
            return False
        current = vn_ui_native_page_sessions.get(session.get("token"))
        if not current or current.get("closed") or current.get("navigation") is not None or current.get("owner") is not session.get("owner"):
            return False
        parent = session.get("parentTask")
        closing = ("native", session["page"], session["token"]) in getattr(globals().get("vn_component_end_page"), "closing", ())
        if parent and not current.get("confirmation") and not closing and not vn_bp_task_alive(parent):
            return False
        if globals().get("vn_story_native_page_held", lambda value: False)(session): return True
        screen = vn_ui_native_page_screen(session)
        if screen is not None and screen.scope.get("_vn_native_page_tokens", {}).get(session["page"]) == session["token"]:
            return True
        # Load keeps saved data but restores the base statement's earlier scene
        # list. Its say/choice screen is rebuilt before the next interaction.
        # Only that surviving owner gets this one reconstruction interval;
        # temporary menu contexts and explicitly closed pages still expire.
        return bool(renpy.game.after_rollback and current.get("didShow") and vn_ui_native_page_context(session) is not None)

    def vn_ui_native_page_displayable(page_id):
        if page_id == vn_ui_confirmation_default: return vn_ui_confirmation_screen(page_id)
        if page_id in vn_custom_pages:
            if page_id not in globals().get("vn_system_presenter_hosts", {}): return vn_ui_confirmation_screen(page_id)
            current = renpy.current_screen()
            if current is not None and vn_system_screen_page(current) == page_id and renpy.get_screen(current.tag, layer=current.layer, tag_only=True) is current: return current
            if current is not None and current.screen_name[0] in ("vn_blueprint_pages", "vn_minigame_custom", "vn_custom_page_" + page_id): return None
            confirmation = vn_ui_confirmation_screen(page_id)
            if confirmation is not None: return confirmation
            names = vn_system_presenter_hosts.get(page_id, ())
            if not names: return None
        else:
            names = vn_ui_native_page_screens.get(page_id, [])
        layers = ["screens"] + [layer for layer in config.layers${detachedMaster ? ' + ["master"]' : ''} if layer != "screens"]
        return next((item for name in names for layer in layers for item in [renpy.get_screen(name, layer=layer)] if item is not None and item.screen_name[0] in names and (page_id not in vn_custom_pages or vn_system_screen_page(item) == page_id)), None)

    def vn_ui_native_page_scope(page_id, create=True):
        global vn_ui_native_page_serial, vn_ui_native_open_request
        screen = vn_ui_native_page_displayable(page_id)
        if screen is None:
            return None
        if screen.screen_name[0] == "confirm": return vn_ui_confirmation_current(page_id)
        if create and "vn_story_restore_native_page" in globals():
            restored = vn_story_restore_native_page(page_id, screen)
            if restored is not None: return restored
        role = globals().get("vn_system_host_roles", {}).get(screen.screen_name[0])
        if role and page_id.startswith("ui:"): page_id = vn_system_screen_page(screen)
        if create and "vn_component_dialogue_restore" in globals():
            restored = vn_component_dialogue_restore(page_id, screen)
            if restored is not None: return restored
        tokens = screen.scope.get("_vn_native_page_tokens", {})
        if page_id in tokens and screen.scope.get("_vn_native_page_ended", {}).get(page_id) == tokens[page_id]:
            return None
        session = vn_ui_native_page_sessions.get(tokens.get(page_id))
        # A callback inherits the same displayable scope in its child context.
        # Preserve its original owner, including while a navigation is pending.
        if session and vn_ui_native_page_context(session) is not None:
            return session
        if not create: return None
        if renpy.game.after_rollback:
            restored = [record for record in vn_ui_native_page_sessions.values()
                if record.get("page") == page_id and tuple(record.get("screen", ())) == tuple(screen.screen_name)
                and record.get("layer") == screen.layer and vn_ui_native_page_screen(record) is screen
                and vn_ui_native_page_alive(record)]
            if restored:
                # Reattach the saved lease, not a fresh OnShow/page instance.
                # Earlier instances of the same screen may still await pruning.
                session = max(restored, key=lambda record: record["token"])
                screen.scope["_vn_native_page_tokens"] = dict(tokens, **{page_id: session["token"]})
                return session
        vn_ui_native_page_serial += 1
        token = vn_ui_native_page_serial
        screen.scope["_vn_native_page_tokens"] = dict(tokens, **{page_id: token})
        session = dict(token=token, page=page_id, owner=renpy.context(), screen=screen.screen_name, layer=screen.layer, didShow=False, flowToken=(vn_flow_active_step or {}).get("token"))
        if page_id in vn_custom_pages: session["systemRole"] = role
        session["retained"] = (role == "say" or page_id == "ui:say") and bool(globals().get("vn_showing_retained", False))
        vn_ui_native_page_sessions[token] = session
        request = vn_ui_native_open_request or {}
        if request.get("owner") is not renpy.context():
            request = {}
        session["parentTask"] = request.get("parentTask")
        supplied = request.get("inputs") if request.get("page") in (page_id, "ui:" + role if role else page_id) and not request.get("used") else None
        if supplied is not None:
            vn_ui_native_open_request = dict(request, used=True, key=("native", page_id, token))
        # Do not rediscover this very screen while creating its interface owner.
        task = dict(page=page_id, pageToken=token, native=session, minigame=None, flow=vn_flow_active_step)
        vn_ui_interface_prepare(page_id, supplied, system=supplied is None, task=task)
        return session

    def vn_ui_native_page_shown(page_id, blueprint_ids):
        session = vn_ui_native_page_scope(page_id)
        if not session or session.get("didShow") or not vn_ui_native_page_alive(session) or vn_game_flow_transition_page_held(session):
            return
        session["didShow"] = True
        task = vn_ui_interface_record(page_id, task=dict(page=page_id, pageToken=session["token"], native=session, minigame=None, flow=vn_flow_active_step))["task"]
        # Restoring a screen is not a second page-entry event.
        if renpy.game.after_rollback:
            record = vn_ui_interface_record(page_id, task=task)
            vn_ui_interface_store(record["key"], dict(record, created=True, createdDone=True))
            return
        if blueprint_ids:
            renpy.retain_after_load()
        vn_ui_interface_created(page_id, task)
        if vn_bp_task_alive(task): vn_script_page_show(page_id, task)
        for blueprint_id in blueprint_ids:
            if not vn_bp_task_alive(task):
                break
            vn_run_blueprint(blueprint_id, page_id=page_id, show=True, page_task=task)

    def vn_ui_native_page_events_ready(page_id):
        session = vn_ui_native_page_scope(page_id)
        return not vn_game_flow_transition_page_held(session)

    def vn_ui_native_page_needs_show(page_id):
        session = vn_ui_native_page_scope(page_id)
        return bool(session and not session.get("didShow") and not vn_game_flow_transition_page_held(session) and vn_ui_native_page_alive(session))

    def vn_ui_native_page_event_session(page_id):
        screen = renpy.display.screen.current_screen()
        if screen is None:
            return None
        token = screen.scope.get("_vn_native_page_tokens", {}).get(page_id)
        if token is not None:
            return vn_ui_native_page_sessions.get(token)
        if vn_ui_native_page_displayable(page_id) is screen:
            return vn_ui_native_page_scope(page_id)
        return None

    def vn_ui_native_page_removed(page_id, session):
        if not session or renpy.game.after_rollback:
            return
        unwinding = __import__("sys").exc_info()[1]
        if unwinding is not None and not isinstance(unwinding, Exception):
            return
        token = session.get("token")
        if vn_ui_native_page_sessions.get(token) is not session or session.get("page") != page_id or session.get("owner") is not renpy.context():
            return
        if session.get("closed") or session.get("confirmation") or not vn_ui_native_page_alive(session):
            return
        if globals().get("vn_story_native_page_held", lambda value: False)(session): return
        key = ("native", page_id, token)
        if key in getattr(globals().get("vn_component_end_page"), "closing", ()):
            return
        screen = vn_ui_native_page_screen(session)
        if screen is None or screen.scope.get("_vn_native_page_tokens", {}).get(page_id) != token:
            return
        if "vn_component_dialogue_capture" in globals(): vn_component_dialogue_capture(session)
        screen.scope["_vn_native_page_ended"] = dict(screen.scope.get("_vn_native_page_ended", {}), **{page_id: token})
        record = vn_ui_interface_records.get(key)
        if record:
            record = vn_ui_interface_store(key, dict(record, closing=True, focused=False))
        completion = vn_ui_interface_completion(page_id, "", "navigated", record=record)
        if record and "vn_component_end_page" in globals():
            completion = vn_component_end_page(record, completion)
        session["closed"] = True
        if record:
            vn_ui_interface_end(record, completion)
        vn_ui_native_pages_prune()
        renpy.retain_after_load()

    def vn_ui_native_current_menu():
        screen = renpy.get_screen("menu")
        if screen is None:
            return None
        page_id = vn_system_screen_page(screen)
        return vn_ui_native_page_scope(page_id, create=False) if page_id else None

    def vn_ui_defer_native_navigation(action):
        session = vn_ui_native_current_menu()
        if not session or session.get("owner") is renpy.context():
            return False
        # ShowMenu/Return in an event's copied context would only change that
        # copy, or merely dismiss its delay. Unwind cancelled callbacks first,
        # then perform the requested navigation in the actual menu context.
        if session.get("navigation") is None:
            session["navigation"] = action
        vn_bp_prune_task_resources()
        vn_bp_interrupt_wait()
        return True

    def vn_ui_native_dispatch_navigation():
        for session in list(vn_ui_native_page_sessions.values()):
            if session.get("owner") is renpy.context() and session.get("navigation") is not None:
                action = session.pop("navigation")
                result = action.vn_perform()
                # Display/value dispatchers do not necessarily return their
                # callback result to the interaction that owns this menu.
                if result is not None:
                    renpy.end_interaction(result)
                return result
        return None

    def vn_ui_native_page_is_open(page_id):
        return vn_ui_native_page_alive(vn_ui_native_page_scope(page_id, create=False))

    class VnUiClosePageNavigation(Action, DictEquality):
        def __init__(self, page_id, completion, key, force=False):
            self.page_id = page_id
            self.completion = completion
            self.key = key
            self.force = force

        def vn_perform(self):
            global vn_ui_native_page_close_result
            record = vn_ui_interface_records.get(self.key)
            completion = self.completion
            if record is not None:
                native = record["task"]["native"]
                if native.get("navigation") is self:
                    native.pop("navigation")
                if not getattr(self, "force", False):
                    vn_ui_interface_blur_for_close(record)
                if "vn_component_end_page" in globals():
                    completion = vn_component_end_page(record, completion)
                vn_game_flow_source_page_closing(self.page_id, native)
                native["closed"] = True
                vn_ui_interface_end(record, completion)
            vn_ui_native_page_close_result = dict(completion)
            vn_bp_prune_task_resources()
            return renpy.run(Jump("vn_bp_menu_return") if vn_bp_menu_active else VnUiMenu("main_menu") if main_menu else Return())

    def vn_ui_close_native_page(page_id, result, reason, outputs=None, force=False, session=None):
        # System content (dialogue, choices, confirmation, etc.) remains owned
        # by its adapter, while its inputs/results/events use the same records.
        if session is None: session = vn_ui_native_page_scope(page_id)
        if not session or not vn_ui_native_page_alive(session):
            return
        if page_id not in vn_bp_page_menus and "ui:" + (session.get("systemRole") or "") not in vn_bp_page_menus:
            raise Exception("这个模板的生命周期由系统操作管理，不能直接关闭。")
        force = force or reason in ("parentClosed", "navigated")
        record = vn_ui_interface_for_close(page_id, dict(page=page_id, pageToken=session["token"], native=session, minigame=None, flow=vn_flow_active_step))
        completion = vn_ui_interface_request_close(page_id, result, reason, outputs, force, record=record)
        if completion is None:
            return
        force = force or record["key"] in vn_ui_interface_recovery
        action = VnUiClosePageNavigation(page_id, completion, record["key"], force)
        if not force:
            vn_ui_interface_blur_for_close(record)
        if session.get("owner") is renpy.context():
            return action.vn_perform()
        if session.get("navigation") is None:
            session["navigation"] = action
        vn_bp_prune_task_resources()
        renpy.restart_interaction()

    def vn_ui_native_navigation_exit(reason="navigated"):
        session = vn_ui_native_current_menu()
        if session is None:
            return
        vn_game_flow_source_page_closing(session["page"], session)
        key = ("native", session["page"], session["token"])
        record = vn_ui_interface_records.get(key)
        if record and reason != "navigated":
            vn_ui_interface_blur(record)
        completion = vn_ui_interface_completion(session["page"], "", reason, record=record)
        if record and "vn_component_end_page" in globals():
            completion = vn_component_end_page(record, completion)
        session["closed"] = True
        if record:
            vn_ui_interface_end(record, completion)
        vn_bp_prune_task_resources()

    def vn_ui_native_finish_context(page_id):
        completion = vn_ui_native_page_close_result
        for record in list(vn_ui_interface_records.values()):
            native = record["task"].get("native")
            if native and native.get("owner") is renpy.context():
                native.pop("navigation", None)
                value = vn_ui_interface_completion(record["page"], "", "cancelled", record=record)
                if "vn_component_end_page" in globals():
                    value = vn_component_end_page(record, value)
                native["closed"] = True
                vn_ui_interface_end(record, value)
                if completion is None:
                    completion = value
        vn_bp_prune_task_resources()
        expected = (vn_ui_native_open_request or {}).get("key")
        if expected and expected[1] != page_id and completion and completion.get("instanceKey") == expected:
            completion = dict(completion, page=page_id, outputs={key: value for key, value in completion.get("outputs", {}).items() if key in vn_ui_interface_definition(page_id)["outputs"]})
        return vn_ui_interface_result(page_id, completion or vn_ui_interface_completion(page_id, "", "cancelled"), expected)

    def vn_ui_native_pages_prune():
        if getattr(vn_ui_native_pages_prune, "running", False):
            return
        vn_ui_native_pages_prune.running = True
        try:
            for session in list(vn_ui_native_page_sessions.values()):
                if session.get("confirmation"):
                    continue
                parent = session.get("parentTask")
                if parent and not vn_bp_task_alive(parent) and not session.get("closed") and session.get("navigation") is None:
                    key = ("native", session["page"], session["token"])
                    record = vn_ui_interface_records.get(key)
                    completion = vn_ui_interface_completion(session["page"], "", "parentClosed", record=record)
                    if record:
                        vn_ui_interface_store(key, dict(record, closing=True, focused=False))
                    # Unwind the owning menu context, not a callback copy.
                    session["navigation"] = VnUiClosePageNavigation(session["page"], completion, key, True)
            expired = [session for session in list(vn_ui_native_page_sessions.values()) if session.get("navigation") is None and not vn_ui_native_page_alive(session)]
            for session in expired:
                record = vn_ui_interface_records.get(("native", session["page"], session["token"]))
                if record:
                    vn_ui_interface_end(record, vn_ui_interface_completion(session["page"], "", "navigated", record=record))
            for page_id in {session["page"] for session in expired}:
                if page_id not in vn_ui_open_pages and not any(session["page"] == page_id and (session.get("navigation") is not None or vn_ui_native_page_alive(session)) for session in vn_ui_native_page_sessions.values()):
                    vn_ui_page_release(page_id)
            for session in expired:
                if session.get("navigation") is None:
                    vn_ui_native_page_sessions.pop(session["token"], None)
        finally:
            vn_ui_native_pages_prune.running = False

    def vn_ui_native_pages_clear():
        for record in list(vn_ui_interface_records.values()):
            if record["task"].get("native"):
                record["task"]["native"].pop("navigation", None)
                vn_ui_interface_end(record, vn_ui_interface_completion(record["page"], "", "navigated", record=record))
                record["task"]["native"]["closed"] = True
        for page_id in {session["page"] for session in vn_ui_native_page_sessions.values()}:
            vn_ui_page_release(page_id)
        vn_ui_native_page_sessions.clear()

    class VnUiMenu(ShowMenu):
        def get_sensitive(self):
            # Old authored actions can outlive an optional page being disabled.
            screen = self.screen or store._game_menu_screen
            if screen is None or not (renpy.has_screen(screen) or renpy.has_label(screen) or renpy.has_screen(screen + "_screen") or renpy.has_label(screen + "_screen")):
                return False
            return super(VnUiMenu, self).get_sensitive()

        def __call__(self):
            if self.get_sensitive() and not vn_ui_defer_native_navigation(self):
                return self.vn_perform()

        def vn_perform(self):
            # A settings sub-page remembers that the player came from its
            # parent, so Escape/right-click step back there instead of closing.
            current = renpy.get_screen("menu")
            parents = {"voice_settings": "preferences"}
            kwargs = dict(self.kwargs)
            if current is not None and parents.get(self.screen) == current.screen_name[0]:
                kwargs["vn_back"] = current.screen_name[0]
            vn_ui_native_navigation_exit()
            return ShowMenu(self.screen, *self.args, _transition=self.transition, **kwargs)()

    class VnUiNavigate(Action, DictEquality):
        def __init__(self, action):
            self.action = action

        def __call__(self):
            if not self.get_sensitive():
                return
            session = vn_ui_native_current_menu()
            if session and (session["page"] in vn_bp_page_menus or "ui:" + (session.get("systemRole") or "") in vn_bp_page_menus):
                return vn_ui_close_native_page(session["page"], "", "cancelled")
            if not vn_ui_defer_native_navigation(self):
                return self.vn_perform()

        def vn_perform(self):
            vn_ui_native_navigation_exit("cancelled")
            return renpy.run(self.action)

        def get_sensitive(self):
            return renpy.is_sensitive(self.action)

        def get_selected(self):
            return renpy.is_selected(self.action)

        def predict(self):
            renpy.display.behavior.predict_action(self.action)
`;
}

export const uiNativePageRuntime = createUiNativePageRuntime();
