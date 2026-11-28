export const uiPointerFocusEarly = String.raw`
    def vn_ui_pointer_unfocus(button, default=False):
        if default or button.vn_held or not button.vn_pointer_inside or renpy.display.focus.pending_focus_type != "mouse":
            return
        state = getattr(button, "vn_pointer_state", None)
        if state is None:
            button.vn_pointer_state = state = dict(pointer=button.vn_pointer_inside, inside=button.vn_inside)
        if any(entry[0] is state for entry in VnPointerFocusMonitor.pending):
            return
        page = vn_ui_component_pages.get(button.vn_component_id)
        task = vn_bp_task_create(page, create_native=False)
        VnPointerFocusMonitor.pending.append((state, button.vn_component_id, button.vn_events.get("unhover"), task))

    class VnPointerFocusMonitor(renpy.Displayable):
        pending = []

        def render(self, width, height, st, at):
            return renpy.Render(width, height)

        def per_interact(self):
            if renpy.game.after_rollback:
                VnPointerFocusMonitor.pending = []

        def vn_flush(self, horizontal, vertical):
            pending, VnPointerFocusMonitor.pending = VnPointerFocusMonitor.pending, []
            if not pending:
                return None
            focus = renpy.display.focus
            if focus.pending_focus_type != "mouse" or not renpy.display.interface.mouse_focused or renpy.display.interface.ignore_touch:
                return None
            try:
                target = renpy.display.render.focus_at_point(horizontal, vertical)
            except renpy.display.layout.IgnoreLayers:
                target = None
            state_at_pointer = getattr(target.widget, "vn_pointer_state", None) if target else None
            result = None
            for state, component_id, actions, task in pending:
                if state is state_at_pointer or not state["pointer"] or not vn_bp_task_alive(task) or component_id is not None and not vn_ui_component_available(component_id):
                    continue
                state["pointer"] = state["inside"] = False
                if not actions:
                    continue
                before = vn_input_page_state()
                result = renpy.display.behavior.run(actions)
                if before != vn_input_page_state():
                    raise renpy.IgnoreEvent()
                if result is not None:
                    return result
                if focus.get_focused() is None:
                    focus.mouse_handler(None, horizontal, vertical, default=False)
            return result

        def event(self, ev, horizontal, vertical, elapsed):
            result = self.vn_flush(horizontal, vertical)
            if result is not None:
                return result
            confirm = renpy.display.behavior.map_event(ev, "button_select") or renpy.display.behavior.map_event(ev, "K_SPACE") or renpy.display.behavior.map_event(ev, "dismiss")
            if ev.type in (vn_ui_pygame.MOUSEBUTTONDOWN, vn_ui_pygame.MOUSEBUTTONUP, vn_ui_pygame.MOUSEMOTION):
                return None
            if not confirm and ev.type != renpy.display.core.TIMEEVENT:
                return None
            focus = renpy.display.focus
            button = focus.get_focused()
            if not isinstance(button, VnSkinButton) or focus.get_grab() is not None or button.vn_held:
                return None
            if focus.pending_focus_type != "mouse" or not renpy.display.interface.mouse_focused or renpy.display.interface.ignore_touch:
                return None
            input_value, input_active = renpy.get_editable_input_value()
            if renpy.display.interface.text_editing or input_value is not None and input_active:
                return None
            before = vn_input_page_state()
            result = focus.mouse_handler(None, horizontal, vertical, default=False)
            if focus.get_focused() is not button and button.vn_pointer_inside:
                vn_ui_pointer_unfocus(button)
            emitted = self.vn_flush(horizontal, vertical)
            if before != vn_input_page_state():
                raise renpy.IgnoreEvent()
            return result if result is not None else emitted
`;
