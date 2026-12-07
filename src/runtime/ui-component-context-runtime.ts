export const uiComponentContextRuntime = `    def vn_ui_component_context(page_id, role=None, session=None, request=None):
        screen = renpy.current_screen()
        owner = session if session is not None else vn_ui_native_page_scope(page_id, create=False)
        current = vn_ui_native_page_sessions.get(owner.get("token")) if owner else None
        native = bool(current and owner.get("page") == page_id and current.get("page") == page_id and current.get("owner") is owner.get("owner") and vn_ui_native_page_alive(owner))
        native = native and vn_ui_native_page_screen(owner) is screen and vn_system_screen_page(screen) == page_id
        actual = vn_system_host_roles.get(screen.screen_name[0]) if screen is not None else None
        if not native or actual != role:
            role, request = None, None
        values = request or {}
        return {"role": role, "owner": owner, "saveMode": screen.screen_name[0] if role == "save" else None,
            "who": values.get("who") if role == "say" else None,
            "what": values.get("what", "") if role == "say" else "",
            "items": values.get("items", ()) if role == "choice" else (),
            "chapter": values.get("chapter", ("", "", "none", 2.5, None)) if role == "chapterTitle" else ("", "", "none", 2.5, None),
            "message": owner.get("message", "") if native and owner.get("confirmation") else "",
            "minigame": bool(vn_minigame_owns_page(page_id))}

    class VnUiContextAction(Action, DictEquality):
        def __init__(self, page_id, action, context):
            self.page_id, self.action = page_id, action
            self.owner = context.get("owner")
            self.role = context.get("role")

        def current(self):
            captured = self.owner
            owner = vn_ui_native_page_sessions.get(captured.get("token")) if captured else None
            if not owner or captured.get("page") != self.page_id or owner.get("page") != self.page_id or owner.get("owner") is not captured.get("owner") or not vn_ui_native_page_alive(owner):
                return None
            screen = vn_ui_native_page_screen(owner)
            if screen is not renpy.current_screen() or vn_system_screen_page(screen) != self.page_id:
                return None
            if self.action == "advanceDialogue":
                return VnAdvanceDialogue() if self.role == "say" else None
            if self.action in ("confirmYes", "confirmNo") and owner.get("confirmation") and vn_ui_confirmation_current(self.page_id) is owner:
                return VnUiConfirmationAnswer(owner["token"], self.action == "confirmYes")
            return None

        def get_sensitive(self):
            action = self.current()
            return action is not None and renpy.is_sensitive(action)

        def __call__(self):
            action = self.current()
            if action is not None and renpy.is_sensitive(action):
                return renpy.run(action)

`;
