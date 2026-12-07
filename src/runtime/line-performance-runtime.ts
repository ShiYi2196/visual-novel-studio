/** Runtime helpers for scheduled cues inside a single dialogue line. */
export const linePerformanceRuntime = `
default vn_line_performance_interrupted = False
default vn_line_performance_active = False
default vn_line_performance_started = 0.0
default vn_line_performance_stack = []
default vn_line_cue_queue = []
default vn_line_cue_hold = 0.0
default vn_line_cue_return_stack = None

init python:
    def vn_line_cue_reset():
        global vn_line_cue_queue, vn_line_cue_hold, vn_line_performance_interrupted, vn_line_cue_return_stack
        vn_line_cue_queue = []
        vn_line_cue_hold = 0.0
        vn_line_performance_interrupted = False
        vn_line_cue_return_stack = None

    def vn_line_cue_begin():
        vn_line_cue_reset()
        store.vn_line_cue_return_stack = renpy.get_return_stack()

    def vn_line_cue_leave():
        if vn_line_cue_return_stack is not None:
            renpy.set_return_stack(vn_line_cue_return_stack)
        vn_line_cue_reset()

    def vn_line_cue_register(cues, hold):
        global vn_line_cue_queue, vn_line_cue_hold
        start = vn_stage_clock()
        vn_line_cue_queue = sorted(vn_line_cue_queue + [(start + offset, order, label, blocking) for offset, order, label, blocking in cues])
        if hold is not None:
            vn_line_cue_hold = max(vn_line_cue_hold, start + hold)

    def vn_line_cue_ready():
        return bool(vn_line_cue_queue and (renpy.is_skipping() or vn_line_cue_queue[0][0] <= vn_stage_clock()))

    def vn_line_cue_deadline():
        return vn_line_cue_queue[0][0] if vn_line_cue_queue else vn_line_cue_hold

    def vn_line_cue_take():
        global vn_line_cue_queue
        cue, vn_line_cue_queue = vn_line_cue_queue[0], vn_line_cue_queue[1:]
        return cue[2]

    def vn_line_cue_wait(deadline, allow_advance):
        global vn_line_performance_interrupted
        hold = not allow_advance or vn_stage_clock() < vn_line_cue_hold or any(cue[3] for cue in vn_line_cue_queue)
        vn_line_performance_interrupted = vn_line_performance_wait_until(deadline, hold)

    def vn_line_performance_begin():
        global vn_line_performance_interrupted, vn_line_performance_active, vn_line_performance_started, vn_line_performance_stack
        # A blueprint may call another sheet. Keep the caller's clock and
        # interruption state so the nested sheet cannot release its caller.
        if vn_line_performance_active:
            vn_line_performance_stack.append((vn_line_performance_interrupted, vn_line_performance_started))
        vn_line_performance_interrupted = False
        vn_line_performance_active = True
        vn_line_performance_started = vn_stage_clock()

    def vn_line_performance_wait(offset, hold=False):
        return vn_line_performance_wait_until(vn_line_performance_started + max(0.0, float(offset)), hold)

    def vn_line_performance_wait_until(deadline, hold=False):
        global vn_line_performance_interrupted
        while not vn_line_performance_interrupted and not renpy.is_skipping():
            remaining = deadline - vn_stage_clock()
            if remaining <= 0.0:
                break
            data = vn_line_dialogue
            if data and data.get("started") is not None and vn_interface_visible and not renpy.get_screen("say"):
                renpy.show_screen("say", who=vn_line_character(data).name, what=data["text"], _transient=True)
            text = renpy.get_widget("say", "what") if data and data.get("started") is not None and not data.get("revealed") else None
            # Use the same wait path as stage actions so task ownership,
            # save/load and flow-transition clocks stay consistent.
            interrupted = renpy.pause(remaining, modal=False, with_none=False)
            if not interrupted:
                continue
            data = getattr(store, "vn_line_dialogue", None)
            # A click before the text cue is shown cannot leave this sheet.
            # The first click after a cue only reveals the text and continues
            # toward the original absolute deadline; a later click skips.
            if data and data.get("started") is not None and not data.get("revealed"):
                store.vn_line_dialogue = dict(data, revealed=True)
                if text is None or getattr(text, "slow", True):
                    continue
            if not data or data.get("started") is None:
                continue
            if hold:
                # waitForEnd owns the continuation. A later click may
                # reveal text, but must not cancel the remaining cues.
                continue
            vn_line_performance_interrupted = True
        return vn_line_performance_interrupted

    def vn_line_performance_end():
        global vn_line_performance_active, vn_line_performance_interrupted, vn_line_performance_started, vn_line_performance_stack
        if vn_line_performance_stack:
            vn_line_performance_interrupted, vn_line_performance_started = vn_line_performance_stack.pop()
            vn_line_performance_active = True
        else:
            vn_line_performance_active = False

    def vn_line_cue_record_advance():
        data = vn_line_dialogue
        if data and data.get("started") is not None:
            character = vn_line_character(data)
            character.do_done(character.name, data["text"])
            store.vn_retained_dialogue = (character.name, data["text"])
            store.vn_retained_look = data.get("presentation")
            vn_stop_type_sound()
            renpy.checkpoint(True)

label vn_line_cue_pump(vn_line_cue_until=None, vn_line_cue_finish=False):
    # Cues are driven from the story call stack rather than a screen timer.
    # This keeps blocking stage actions, rollback and flow transitions on the
    # same Ren'Py context as the authored line.
    while True:
        while vn_line_cue_ready():
            $ vn_line_cue_label = vn_line_cue_take()
            call expression vn_line_cue_label
            if vn_line_performance_interrupted:
                return
        if vn_line_performance_interrupted:
            return
        if renpy.is_skipping():
            return
        $ vn_line_cue_now = vn_stage_clock()
        if vn_line_cue_queue:
            $ vn_line_cue_target = vn_line_cue_deadline()
            if vn_line_cue_until is not None and vn_line_cue_target > vn_line_cue_until:
                $ vn_line_cue_target = vn_line_cue_until
        elif vn_line_cue_until is not None and vn_line_cue_until > vn_line_cue_now:
            $ vn_line_cue_target = vn_line_cue_until
        elif vn_line_cue_finish and vn_stage_clock() < vn_line_cue_hold and not renpy.is_skipping():
            $ vn_line_cue_target = vn_line_cue_hold
        else:
            return
        if vn_line_cue_target <= vn_line_cue_now:
            if vn_line_cue_until is not None and vn_line_cue_now >= vn_line_cue_until:
                return
            if not vn_line_cue_queue and vn_line_cue_target <= vn_line_cue_now:
                return
        $ vn_line_cue_wait(vn_line_cue_target, vn_line_cue_finish)
        if vn_line_performance_interrupted:
            return
        if vn_line_cue_until is not None and vn_stage_clock() >= vn_line_cue_until and (not vn_line_cue_queue or vn_line_cue_deadline() > vn_line_cue_until):
            return
`;
