import type { Project, UiComponent, UiDialogMotion } from '../core/model';
import { defaultConfirmationPageId, isConfirmationPage } from '../core/ui-confirmation';
import { confirmationMessageReceiver, confirmationTextIsBound } from '../core/ui-native-confirmation';
import { uiBackdropParts, uiBackdropRoots, uiConfirmationWindow } from '../core/ui-page-backdrop';
import { resolveUiPageCancellation } from '../core/ui-page-cancellation';
import { pythonBlockLiteral } from './literals';
import { usesUiAnimationPresets } from './ui-animation-preset-runtime';
import { pageSupportsSystemRole, systemPageTarget } from '../core/ui-system-presenters';
import { usesAuthoredDialogInterface } from '../core/ui-dialog-contract';

export const confirmationBackdropRoots = uiBackdropRoots;
export const confirmationMessageComponent = confirmationMessageReceiver;

function confirmationPageData(project: Project, components: UiComponent[], pageId: string, motion?: UiDialogMotion) {
  const parts = uiBackdropParts(project, components, pageId);
  const window = uiConfirmationWindow(components, pageId, parts, motion, project.ui.pageInterfaces?.[pageId]);
  const cancelLabels = Object.fromEntries(components.filter(component => component.kind === 'button' && component.action === 'confirmNo').flatMap(button => {
    const label = components.find(component => component.kind === 'text' && (component.parentId === button.id || !!button.objectId && component.objectId === button.objectId) && confirmationTextIsBound(component));
    const bound = label ?? (confirmationTextIsBound(button) ? button : undefined);
    return bound ? [[button.id, bound.id]] : [];
  }));
  return { preset: motion?.preset ?? 'none', duration: motion?.duration ?? 0, window: window?.id, cancellation: resolveUiPageCancellation(project.ui, pageId, { confirmation: true }), backdropActions: parts.actionIds, backdropContent: parts.contentIds, cancelLabels };
}

export function createUiConfirmationRuntime(project: Project, components: readonly UiComponent[]): string {
  const presets = usesUiAnimationPresets(project);
  const contracts = Object.fromEntries(Object.entries(project.ui.pageInterfaces ?? {}).filter(([, definition]) => usesAuthoredDialogInterface(definition)).map(([pageId, definition]) => [pageId, definition.confirmationAdapter]));
  const authored = Object.keys(contracts).length > 0;
  const fileRows = !!project.ui.confirmation?.routes?.loadSave && (components.some(component => component.repeat?.source === 'saveSlots') || project.ui.customPages.some(page => page.components.some(component => component.repeat?.source === 'saveSlots')));
  const pages = {
    [defaultConfirmationPageId]: confirmationPageData(project, components.filter(component => component.page === 'messageBox'), defaultConfirmationPageId, project.ui.pages?.messageBox?.dialogMotion),
    ...Object.fromEntries(project.ui.customPages.filter(page => isConfirmationPage(project, page.id) || pageSupportsSystemRole(project, page.id, 'messageBox')).map(page => [page.id, confirmationPageData(project, page.components, page.id, page.dialogMotion)])),
  };
  const overlays = Object.fromEntries(project.ui.customPages.flatMap(page => {
    const cancellation = page.cancellation;
    if (cancellation?.escape === undefined && cancellation?.backdrop !== true) return [];
    const backdrop = cancellation.backdrop === true ? uiBackdropParts(project, page.components, page.id) : undefined;
    return [[page.id, { escape: cancellation.escape, backdrop: !!backdrop && !backdrop.actionIds.length, content: backdrop?.contentIds }]];
  }));
  return `init python:
    vn_ui_confirmation_default = "ui:messageBox"
    vn_ui_confirmation_pages = ${pythonBlockLiteral(pages, 1)}
    vn_ui_confirmation_options = ${pythonBlockLiteral(project.ui.confirmation ?? {}, 1)}
    vn_ui_overlay_cancellations = ${pythonBlockLiteral(overlays, 1)}
${authored ? `    vn_ui_confirmation_contracts = ${pythonBlockLiteral(contracts, 1)}

    def vn_ui_confirmation_message_input(page_id):
        contract = vn_ui_confirmation_contracts.get(page_id)
        return contract.get("messageInputId") if contract is not None else "message"

    def vn_ui_confirmation_result_output(page_id, data_dialog=False):
        contract = vn_ui_confirmation_contracts.get(page_id)
        if contract is not None: return None if data_dialog else contract.get("confirmedOutputId")
        return "confirmed" if not data_dialog or page_id == vn_ui_confirmation_default else None

    def vn_ui_confirmation_supplied(page_id, message, inputs=None):
        identity = vn_ui_confirmation_message_input(page_id)
        supplied = {identity: str(message)} if identity else {}
        supplied.update(inputs or {})
        return supplied
` : ''}

    def vn_ui_confirmation_target(page_id):
        if page_id is None or page_id == ""${systemPageTarget(project, 'messageBox') !== defaultConfirmationPageId ? ' or page_id == vn_ui_confirmation_default' : ''}:
            return ${systemPageTarget(project, 'messageBox') !== defaultConfirmationPageId ? 'vn_system_page_target("messageBox")' : 'vn_ui_confirmation_default'}
        if not isinstance(page_id, str) or page_id not in vn_ui_confirmation_pages:
            raise Exception("确认框页面已删除或不是叠加弹窗，请在编辑器中重新选择。")
        return page_id

    def vn_ui_confirmation_screen(page_id=None):
        if globals().get("vn_ui_dialog_requests"):
            drawing = renpy.current_screen()
            if drawing is not None and drawing.screen_name[0] == "confirm" and drawing.scope.get("_vn_confirmation_page") in ((page_id,) if page_id else vn_ui_confirmation_pages) and renpy.get_screen(drawing.tag, layer=drawing.layer, tag_only=True) is drawing:
                return drawing
            for item in sorted(vn_ui_dialog_requests.values(), key=lambda entry: entry.get("depth", 0), reverse=True):
                if item.get("completion") is None and (not page_id or item.get("page") == page_id):
                    active = vn_ui_dialog_screen(item)
                    if active is not None and active.scope.get("_vn_confirmation_page") == item["page"]: return active
        screen = renpy.get_screen("confirm")
        if screen is None or screen.screen_name[0] != "confirm":
            return None
        active_page = screen.scope.get("_vn_confirmation_page")
        return screen if active_page is not None and (page_id is None or active_page == page_id) else None

    def vn_ui_confirmation_current(page_id=None):
        screen = vn_ui_confirmation_screen(page_id)
        if screen is None:
            return None
        active_page = screen.scope["_vn_confirmation_page"]
        session = vn_ui_native_page_sessions.get(screen.scope.get("_vn_native_page_tokens", {}).get(active_page))
        return session if session and not session.get("closed") and vn_ui_native_page_screen(session) is screen else None

    def vn_ui_confirmation_display(message, literal=False):
        return vn_ui_literal(message).replace("[", "[[") if literal else _(message)

    def vn_ui_confirmation_component_message(page_id, message):
        session = vn_ui_confirmation_current(page_id)
        return vn_ui_confirmation_display(message, session is None or session.get("literal", False))

    def vn_ui_confirmation_prepare(message, yes_action, no_action, page_id, inputs):
        global vn_ui_native_page_serial
        screen = renpy.current_screen()
        if screen is None or screen.screen_name[0] != "confirm" or renpy.get_screen(getattr(screen, "tag", "confirm")) is not screen:
            return None
        page_id = vn_ui_confirmation_target(page_id)
        tokens = screen.scope.get("_vn_native_page_tokens", {})
        session = vn_ui_native_page_sessions.get(tokens.get(page_id))
        if session and not session.get("closed") and vn_ui_native_page_screen(session) is screen:
            return session
        if renpy.game.after_rollback and not session:
            restored = [item for item in vn_ui_native_page_sessions.values() if item.get("confirmation") and item.get("page") == page_id and not item.get("closed") and vn_ui_native_page_screen(item) is screen]
            if restored:
                session = max(restored, key=lambda item: item["token"])
                screen.scope["_vn_confirmation_page"] = page_id
                screen.scope["_vn_native_page_tokens"] = dict(tokens, **{page_id: session["token"]})
                return session
        request = vn_ui_native_open_request or {}
        parent = request.get("parentTask") if request.get("owner") is renpy.context() else None
${presets ? `        if isinstance(yes_action, VnUiSavedGuard): parent = yes_action.task
` : ''}        ticket = getattr(screen, "tag", None)
        data = globals().get("vn_ui_dialog_requests", {}).get(ticket)
        if data: parent = vn_ui_interaction_task(data["lease"])
        supplied = {} if data else ${authored ? 'vn_ui_confirmation_supplied(page_id, message)' : 'dict(message=str(message))'}
        supplied.update(inputs or {})
        vn_ui_native_page_serial += 1
        token = vn_ui_native_page_serial
        session = dict(token=token, page=page_id, owner=renpy.context(), screen=screen.screen_name, layer=screen.layer, didShow=False,
            confirmation=True, parentTask=parent, motion=vn_ui_confirmation_pages[page_id], literal=inputs is not None,
            yes=yes_action, no=no_action, started=renpy.display.core.get_time())
        task = dict(page=page_id, pageToken=token, native=session, minigame=None, flow=vn_flow_active_step)
        if data: session["dialogTicket"] = ticket
        if data:
            record = vn_ui_interface_prepare(page_id, supplied, task=task, confirmation=True, data_dialog=not data.get("confirmation", False))
        else:
            record = vn_ui_interface_prepare(page_id, supplied, system=inputs is None, task=task, confirmation=True)
        session["message"] = ${authored ? 'record["inputs"].get(vn_ui_confirmation_message_input(page_id), str(message))' : 'str(message) if data else record["inputs"].get("message", str(message))'}
        screen.scope["_vn_confirmation_page"] = page_id
        screen.scope["_vn_native_page_tokens"] = dict(tokens, **{page_id: token})
        vn_ui_native_page_sessions[token] = session
        if data: vn_ui_dialog_attached(ticket, token)
        return session

    def vn_ui_confirmation_interactive(session):
        if session and "vn_ui_preset_close_events" in globals() and vn_ui_preset_close_blocked(("native", session["page"], session["token"])): return False
        if session and session.get("dialogTicket") and not vn_ui_dialog_source_alive(session["dialogTicket"]): return False
        return bool(session and not session.get("confirmationPending") and not session.get("confirmationRequest") and vn_ui_native_page_alive(session) and vn_bp_task_alive(session.get("parentTask")))

    def vn_ui_confirmation_cancel_enabled(session, method):
        if not session or session.get("no") is None and not session.get("dialogTicket"):
            return False
        settings = vn_ui_confirmation_pages.get(session["page"], {})
        return settings.get("cancellation", {}).get(method, False) and (method != "backdrop" or not settings.get("backdropActions"))

    def vn_ui_confirmation_progress(session, now):
        motion = session["motion"]
        duration = motion["duration"] if motion["preset"] != "none" else 0.0
        if not duration:
            return 1.0, False
        closing = session.get("confirmationPending")
        if closing:
            fraction = max(0.0, min(1.0, (now - closing["started"]) / duration))
            return closing["progress"] * (1.0 - fraction * fraction), fraction < 1.0
        fraction = max(0.0, min(1.0, (now - session["started"]) / duration))
        return 1.0 - (1.0 - fraction) ** 2, fraction < 1.0

    class VnUiConfirmationMotion:
        def __init__(self, session, alpha=1.0, row=None):
            self.session, self.alpha, self.row = session, alpha, row

        def __call__(self, transform, st, at):
            progress, running = vn_ui_confirmation_progress(self.session, renpy.display.core.get_time())
            preset, row = self.session["motion"]["preset"], self.row
            transform.alpha = self.alpha * progress
            if preset == "slide":
                transform.yoffset = int(round((1.0 - progress) * min(56.0, config.screen_height * .075)))
            elif preset == "scale":
                scale = .86 + .14 * progress
                if row is None:
                    transform.zoom = scale
                else:
                    layout, matrix = row["layout"], row["localRenderMatrix"]
                    transform.xzoom, transform.yzoom = layout["scaleX"] * scale, layout["scaleY"] * scale
                    center_x, center_y = (.5 - layout["pivotX"]) * row["width"], (.5 - layout["pivotY"]) * row["height"]
                    transform.xoffset = int(round((1.0 - scale) * (matrix[0] * center_x + matrix[2] * center_y)))
                    transform.yoffset = int(round((1.0 - scale) * (matrix[1] * center_x + matrix[3] * center_y)))
            return 0.0 if running else None

    def vn_ui_confirmation_transform(component_id, rows, alpha, session):
        transform = vn_ui_layout_transform(component_id, rows, alpha=alpha)
        if session and session["motion"]["window"] == component_id and vn_ui_confirmation_motion_enabled(session):
            transform.function = VnUiConfirmationMotion(session, alpha, rows[component_id])
        return transform

    def vn_ui_confirmation_motion_enabled(session):
        return bool(preferences.transitions and session["motion"]["preset"] != "none" and session["motion"]["duration"] > 0)

    def vn_ui_confirmation_fallback_motion(session):
        return Transform(align=(.5, .5), subpixel=True, function=VnUiConfirmationMotion(session) if vn_ui_confirmation_motion_enabled(session) else None)

    def vn_ui_backdrop_rows(page_id, session):
        identities = globals().get("vn_ui_layout_pages", {}).get(page_id, ())
        if not identities:
            return {}
        screen_get = globals().get("vn_ui_preset_screen_get") or globals().get("vn_ui_value_stack_screen_get")
        return vn_ui_layout_resolve(identities, screen_get(page_id, session) if screen_get else None)

    def vn_ui_backdrop_contains(row, horizontal, vertical):
        if not row or not row["visible"] or row["inverse"] is None or row.get("clippedOut"):
            return False
        point = (horizontal, vertical)
        local_x, local_y = vn_ui_matrix_point(row["inverse"], point)
        if not (0 <= local_x < row["width"] and 0 <= local_y < row["height"]):
            return False
        for clip in row.get("clipPolygons", ()):
            area = vn_ui_polygon_area(clip)
            direction = 1 if area >= 0 else -1
            if abs(area) < 1e-10 or any(direction * vn_ui_polygon_cross(start, clip[(index + 1) % len(clip)], point) < -1e-8 for index, start in enumerate(clip)):
                return False
        return True

    def vn_ui_confirmation_window_point(session, row, horizontal, vertical):
        if vn_ui_confirmation_motion_enabled(session):
            progress, _ = vn_ui_confirmation_progress(session, renpy.display.core.get_time())
            if session["motion"]["preset"] == "slide":
                vertical -= int(round((1.0 - progress) * min(56.0, config.screen_height * .075)))
            elif session["motion"]["preset"] == "scale":
                center_x, center_y = vn_ui_matrix_point(row["renderMatrix"], (row["width"] * .5, row["height"] * .5))
                scale = .86 + .14 * progress
                horizontal = center_x + (horizontal - center_x) / scale
                vertical = center_y + (vertical - center_y) / scale
        return horizontal, vertical

    def vn_ui_confirmation_pointer_in_window(session, horizontal, vertical, fallback_width, fallback_height, rows=None):
        window = session["motion"]["window"]
        if window is not None:
            row = rows.get(window) if rows else vn_ui_layout_row(window)
            if row and row["inverse"] is not None:
                return vn_ui_backdrop_contains(row, *vn_ui_confirmation_window_point(session, row, horizontal, vertical))
        frame = renpy.get_displayable(session.get("dialogTicket", "confirm"), "vn_standard_confirm_window")
        if frame is not None:
            fallback_width, fallback_height = renpy.render(frame, config.screen_width, config.screen_height, 0, 0).get_size()
        elif session["page"] != vn_ui_confirmation_default:
            return False
        return abs(horizontal - config.screen_width / 2) < fallback_width / 2 and abs(vertical - config.screen_height / 2) < fallback_height / 2

    def vn_ui_confirmation_pointer_in_content(session, rows, horizontal, vertical):
        window = session["motion"]["window"]
        row = rows.get(window)
        window_point = vn_ui_confirmation_window_point(session, row, horizontal, vertical) if row else (horizontal, vertical)
        parents = globals().get("vn_ui_parents", {})
        for identity in session["motion"].get("backdropContent", ()):
            ancestor = identity
            seen = set()
            while ancestor and ancestor != window and ancestor not in seen:
                seen.add(ancestor)
                ancestor = parents.get(ancestor)
            point = window_point if window is not None and ancestor == window else (horizontal, vertical)
            if vn_ui_backdrop_contains(rows.get(identity), *point):
                return True
        return False

    def vn_ui_confirmation_finish(session):
        current = vn_ui_confirmation_current()
        pending = session.get("confirmationPending")
        if current is not session or not pending or session["owner"] is not renpy.context():
            return
        if pending["completion"]["reason"] in ("completed", "cancelled") and (not vn_bp_task_alive(session.get("parentTask")) or session.get("dialogTicket") and not vn_ui_dialog_source_alive(session["dialogTicket"])):
            return vn_ui_confirmation_request_close(session, "", "parentClosed", force=True)
        if renpy.display.core.get_time() < pending["deadline"]:
            return
        completion = pending["completion"]
        record = vn_ui_interface_records.get(("native", session["page"], session["token"]))
        if record is not None and "vn_component_end_page" in globals():
            updated = vn_component_end_page(record, completion)
            if "actionId" in completion: updated["actionId"] = completion["actionId"]
            completion = updated
${authored ? `        result_output = vn_ui_confirmation_result_output(session["page"], (record or {}).get("dataDialog", False))
        if result_output and result_output in completion.get("outputs", {}):
            completion["outputs"][result_output] = completion["confirmed"]` : `        if (not (record or {}).get("dataDialog") or session["page"] == vn_ui_confirmation_default) and "confirmed" in completion.get("outputs", {}):
            completion["outputs"]["confirmed"] = completion["confirmed"]`}
        action = session["yes"] if completion["confirmed"] else session["no"]
        session["closed"] = True
        renpy.hide_screen(session.get("dialogTicket", "confirm"), layer=session["layer"])
        if record is not None:
            vn_ui_interface_end(record, completion)
        store.vn_ui_last_page_completion = dict(completion)
        vn_bp_prune_task_resources()
        renpy.restart_interaction()
        if session.get("dialogTicket"): return None
        if isinstance(action, VnUiConfirmationReturn):
            return completion
        return renpy.run(action) if completion["reason"] in ("completed", "cancelled") else None

    def vn_ui_confirmation_request_close(session, result, reason, outputs=None, force=False):
        global vn_bp_task
        if not session or session.get("closed") or session.get("confirmationRequest") or vn_ui_confirmation_current() is not session:
            return
        force = force or reason not in ("completed", "cancelled")
        if not force and (session.get("confirmationPending") or not vn_ui_confirmation_interactive(session)):
            return
        page_id = session["page"]
        record = vn_ui_interface_records.get(("native", page_id, session["token"]))
        if not record:
            return
        accepted = reason == "completed"
        proposed = record.get("dialogProposed") or (record.get("presetClose") or {}).get("completion") or {}
        if proposed.get("actionId"):
            chosen = proposed.get("actionId") or vn_ui_dialog_role(page_id, "accept" if accepted else "cancel")
            accepted = accepted and chosen == vn_ui_dialog_role(page_id, "accept")
        supplied = dict(outputs or {})
${authored ? `        result_output = vn_ui_confirmation_result_output(page_id, record.get("dataDialog", False))
        if result_output and vn_ui_interface_definition(page_id, confirmation=True)["outputs"].get(result_output, {}).get("type") == "boolean":
            supplied[result_output] = accepted` : `        binary_output = not record.get("dataDialog") or page_id == vn_ui_confirmation_default
        if binary_output and vn_ui_interface_definition(page_id, confirmation=True)["outputs"].get("confirmed", {}).get("type") == "boolean":
            supplied["confirmed"] = accepted`}
        previous_task = vn_bp_task
        session["confirmationRequest"] = True
        try:
            vn_bp_task = record["task"]
            completion = vn_ui_interface_request_close(page_id, result, reason, supplied, force, record=record)
            if completion is None:
                return
            if not force:
                vn_ui_interface_blur_for_close(record)
            completion["confirmed"] = accepted and completion["reason"] == "completed"
${authored ? `            if page_id in vn_ui_confirmation_contracts: completion["confirmationOutput"] = result_output
            if result_output and result_output in supplied and result_output in completion["outputs"]:
                completion["outputs"][result_output] = completion["confirmed"]` : `            if binary_output and "confirmed" in supplied and "confirmed" in completion["outputs"]:
                completion["outputs"]["confirmed"] = completion["confirmed"]`}
        finally:
            session.pop("confirmationRequest", None)
            vn_bp_task = previous_task
        now = renpy.display.core.get_time()
        duration = session["motion"]["duration"] if not force and vn_ui_confirmation_motion_enabled(session) else 0.0
        session["confirmationPending"] = dict(completion=completion, started=now, deadline=now + duration, progress=vn_ui_confirmation_progress(session, now)[0])
        vn_ui_cancel_pointer()
        renpy.restart_interaction()
        if duration == 0.0:
            return vn_ui_confirmation_finish(session)

    def vn_ui_confirmation_poll(session):
        if session["owner"] is not renpy.context() or vn_ui_confirmation_current() is not session:
            return
        parent = session.get("parentTask")
        if (parent and not vn_bp_task_alive(parent) or session.get("dialogTicket") and not vn_ui_dialog_source_alive(session["dialogTicket"])) and not session.get("confirmationOrphaned"):
            session["confirmationOrphaned"] = True
            return vn_ui_confirmation_request_close(session, "", "parentClosed", force=True)
        if session.get("confirmationPending"):
            return vn_ui_confirmation_finish(session)

    class VnUiConfirmationReturn(Action, DictEquality):
        def __call__(self):
            return None

    class VnUiConfirmationAnswer(Action, DictEquality):
        def __init__(self, token, accepted):
            self.token, self.accepted = token, accepted

        def get_sensitive(self):
            session = vn_ui_native_page_sessions.get(self.token)
            if not vn_ui_confirmation_interactive(session):
                return False
            if session.get("dialogTicket"): return True
            action = session["yes"] if self.accepted else session["no"]
            return action is not None and renpy.is_sensitive(action)

        def __call__(self):
            session = vn_ui_native_page_sessions.get(self.token)
            if not self.get_sensitive():
                return
            return vn_ui_confirmation_request_close(session, "确定" if self.accepted else "取消", "completed" if self.accepted else "cancelled")

    class VnUiConfirmationBackdrop(renpy.Displayable):
        def __init__(self, token, fallback_width, fallback_height, **properties):
            super(VnUiConfirmationBackdrop, self).__init__(**properties)
            self.token, self.fallback_width, self.fallback_height = token, fallback_width, fallback_height

        def render(self, width, height, st, at):
            return renpy.Render(width, height)

        def event(self, ev, horizontal, vertical, elapsed):
            if not renpy.display.behavior.map_event(ev, "mouseup_1"):
                return None
            action = VnUiConfirmationAnswer(self.token, False)
            session = vn_ui_native_page_sessions.get(self.token)
            if not action.get_sensitive() or not vn_ui_confirmation_cancel_enabled(session, "backdrop"):
                return None
            rows = vn_ui_backdrop_rows(session["page"], session)
            if vn_ui_confirmation_pointer_in_window(session, horizontal, vertical, self.fallback_width, self.fallback_height, rows) or vn_ui_confirmation_pointer_in_content(session, rows, horizontal, vertical):
                return None
            result = action()
            if result is not None:
                return result
            raise renpy.IgnoreEvent()

    class VnUiOverlayBackdrop(renpy.Displayable):
        def __init__(self, page_id, token, **properties):
            super(VnUiOverlayBackdrop, self).__init__(**properties)
            self.page_id, self.token = page_id, token

        def render(self, width, height, st, at):
            return renpy.Render(width, height)

        def event(self, ev, horizontal, vertical, elapsed):
            if not renpy.display.behavior.map_event(ev, "mouseup_1"):
                return None
            session = vn_ui_page_sessions.get(self.page_id)
            if not session or session["token"] != self.token or not vn_ui_page_interactive(self.page_id) or not vn_ui_overlay_backdrop_enabled(self.page_id, session):
                return None
            rows = vn_ui_backdrop_rows(self.page_id, session)
            if any(vn_ui_backdrop_contains(rows.get(identity), horizontal, vertical) for identity in vn_ui_overlay_cancellations[self.page_id]["content"]):
                return None
            vn_ui_cancel_page(self.page_id, self.token, "backdrop")
            raise renpy.IgnoreEvent()

    class VnUiPanelAnswer(Action, DictEquality):
        def __init__(self, page_id, accepted):
            self.page_id, self.accepted = page_id, accepted

        def get_sensitive(self):
            session = vn_ui_confirmation_current(self.page_id)
            return VnUiConfirmationAnswer(session["token"], self.accepted).get_sensitive() if session else self.page_id in vn_ui_open_pages

        def __call__(self):
            session = vn_ui_confirmation_current(self.page_id)
            if session:
                return VnUiConfirmationAnswer(session["token"], self.accepted)()
            vn_ui_close_page(self.page_id, "确定" if self.accepted else "取消", "completed" if self.accepted else "cancelled")

    def vn_ui_confirmation_button_visible(page_id, accepted, component_id):
        session = vn_ui_confirmation_current(page_id)
        if session is None:
            return True
        label = None if accepted else session["motion"]["cancelLabels"].get(component_id)
        return (bool(session.get("dialogTicket")) or session["yes" if accepted else "no"] is not None) and (not label or not vn_ui_route_active(label, "pageInput", "text") or bool(vn_ui_get(label, "text").strip()))

    def vn_ui_confirmation_call(message, page_id, inputs, parent):
        global vn_ui_native_open_request
        previous = vn_ui_native_open_request
        vn_ui_native_open_request = dict(owner=renpy.context(), parentTask=parent)
        try:
            return renpy.call_screen("confirm", message, VnUiConfirmationReturn(), VnUiConfirmationReturn(), page_id=page_id, inputs=inputs)
        finally:
            vn_ui_native_open_request = previous

    class VnUiRoutedAction(Action, DictEquality):
        def __init__(self, owner, action, fallback):
            self.owner, self.action, self.fallback = owner, action, fallback

        def current(self):
            return self.action if vn_ui_component_active(self.owner) else self.fallback

        def __call__(self):
            return renpy.run(self.current())

        def get_sensitive(self):
            return renpy.is_sensitive(self.current())

        def get_selected(self):
            return renpy.is_selected(self.current())

        def predict(self):
            renpy.display.behavior.predict_action(self.current())

        def periodic(self, st):
            return renpy.display.behavior.run_periodic(self.current(), st)

        def unhovered(self):
            renpy.display.behavior.run_unhovered(self.current())

${presets ? `    class VnUiSavedGuard(Action, DictEquality):
        def __init__(self, guard, task, accepted):
            self.guard, self.task, self.accepted = guard, task, accepted

        def __call__(self):
            if not vn_bp_task_alive(self.task): return
            if self.accepted and self.guard.get_sensitive(): return renpy.run(self.guard.action)

` : ''}    class VnUiGuardedAction(Action, DictEquality):
        def __init__(self, component_id, source_page, page_id, inputs, action, repeated=False, route_owner=None):
            self.component_id, self.source_page, self.page_id = component_id, source_page, page_id
            self.inputs, self.action, self.repeated = inputs or {}, action, repeated
            self.route_owner = route_owner

        def __call__(self):
            if not self.get_sensitive():
                return
            task = vn_ui_component_bind_task(vn_bp_task_create(self.source_page), self.component_id)
            owner = getattr(self, "route_owner", None)
            if owner and vn_ui_component_active(owner):
                task = vn_ui_component_bind_task(task, owner)
            if not vn_bp_task_alive(task):
                return
            focus = vn_ui_focus_snapshot()
            vn_ui_cancel_pointer()
            page_id = vn_ui_confirmation_target(self.page_id)
            message = self.inputs.get(${authored ? 'vn_ui_confirmation_message_input(page_id)' : '"message"'}, "确认继续吗？")
${presets ? `            if renpy.get_screen("confirm") is None and any((item["graphId"], item["nodeId"]) in globals().get("vn_ui_preset_close_events", ()) for item in vn_ui_lifecycle_handlers.get(page_id, {}).get("closeRequested", ())):
                if config.enter_yesno_transition: renpy.transition(config.enter_yesno_transition)
                renpy.show_screen("confirm", message=message, yes_action=VnUiSavedGuard(self, task, True), no_action=VnUiSavedGuard(self, task, False), page_id=page_id, inputs=self.inputs)
                renpy.restart_interaction()
                return
` : ''}            completion = renpy.invoke_in_new_context(vn_ui_confirmation_call, message, page_id, self.inputs, task, _clear_layers=False)
            if vn_bp_task_alive(task):
                vn_ui_restore_focus(focus)
                if isinstance(completion, dict) and completion.get("confirmed") and self.get_sensitive():
                    return renpy.run(self.action)

        def get_sensitive(self):
            return (vn_ui_component_visual(self.component_id) if self.repeated else vn_ui_component_available(self.component_id)) and renpy.is_sensitive(self.action)

        def get_selected(self):
            return renpy.is_selected(self.action)

        def predict(self):
            renpy.display.behavior.predict_action(self.action)

        def periodic(self, st):
            return renpy.display.behavior.run_periodic(self.action, st)

        def unhovered(self):
            renpy.display.behavior.run_unhovered(self.action)

    def vn_ui_system_confirmation_key(message, yes):
        for key, prompt, action in (("quit", layout.QUIT, Quit), ("mainMenu", layout.MAIN_MENU, MainMenu),
                ("overwriteSave", layout.OVERWRITE_SAVE, FileSave), ("deleteSave", layout.DELETE_SAVE, FileDelete), ("loadSave", layout.LOADING, FileLoad),
                ("resetPreferences", "恢复全部初始设置吗？", Function)):
            if message == prompt and isinstance(yes, action):
                if key != "resetPreferences" or yes.callable is vn_reset_preferences:
                    return key
        return None

    def vn_ui_system_confirmation_page(page_id):
        page_id = vn_ui_confirmation_target(page_id)
        vn_ui_interface_inputs(page_id, ${authored ? 'vn_ui_confirmation_supplied(page_id, "")' : '{"message": ""}'}, system=True, confirmation=True)
        return page_id

    vn_ui_native_yesno_screen = layout.yesno_screen

    def vn_ui_routed_yesno_screen(message, yes=None, no=None, **kwargs):
        key = vn_ui_system_confirmation_key(message, yes) if "page_id" not in kwargs else None
        route = vn_ui_confirmation_options.get("routes", {}).get(key, {})
        if route.get("enabled") is False:
            return renpy.run(yes)
        if config.confirm_screen and renpy.has_screen("confirm"):
            current = vn_ui_confirmation_current()
            if current and current["owner"] is renpy.context():
                return
            if ${authored ? '(key in vn_ui_confirmation_options.get("routes", {}) or key is not None and vn_ui_confirmation_target(route.get("pageId")) in vn_ui_confirmation_contracts)' : 'key in vn_ui_confirmation_options.get("routes", {})'} and "vn_ui_system_dialog" in globals() and (route.get("when") or route.get("inputs") or route.get("acceptActionId") or (route.get("pageId") or vn_ui_confirmation_default) in vn_ui_dialog_actions${authored ? ' or vn_ui_confirmation_target(route.get("pageId")) in vn_ui_confirmation_contracts' : ''}):
                return vn_ui_system_dialog(key, route, message, yes, no)
            if key is None and no is None and ("page_id" in kwargs or "inputs" in kwargs):
                if config.enter_yesno_transition:
                    renpy.transition(config.enter_yesno_transition)
                renpy.show_screen("confirm", message=message, yes_action=[Hide("confirm", config.exit_yesno_transition), yes], no_action=None, **kwargs)
                renpy.restart_interaction()
                return
            if route:
                kwargs["page_id"] = vn_ui_system_confirmation_page(route.get("pageId"))
                if (route.get("message") or "").strip():
                    message = route["message"]
                    kwargs.setdefault("inputs", {})
        return vn_ui_native_yesno_screen(message, yes, no, **kwargs)

    layout.yesno_screen = vn_ui_routed_yesno_screen

    class VnUiFileLoad(FileLoad):
        def __call__(self):
            route = vn_ui_confirmation_options.get("routes", {}).get("loadSave")
            if route is not None and route.get("enabled", True) and main_menu and self.confirm and self.get_sensitive():
                return layout.yesno_screen(layout.LOADING, FileLoad(self.name, confirm=False, page=self.page, slot=self.slot))
            return super(VnUiFileLoad, self).__call__()

    def vn_ui_file_action(name, page=None):
        return VnUiFileLoad(name, page=page) if renpy.current_screen().screen_name[0] == "load" else FileSave(name, page=page)

init 1 python:
    if "quit" in vn_ui_confirmation_options.get("routes", {}) and vn_ui_confirmation_options["routes"]["quit"].get("enabled", True) and isinstance(config.quit_action, Quit) and config.quit_action.confirm is None:
        config.quit_action = Quit(confirm=True)
${fileRows ? `
    class VnUiFileRecordAction(VnUiRecordAction):
        def resolve(self):
            action, record = super(VnUiFileRecordAction, self).resolve()
            if isinstance(action, FileLoad):
                action = VnUiFileLoad(action.name, confirm=action.confirm, page=action.page, newest=action.newest, slot=action.slot)
            return action, record
` : ''}
`;
}
