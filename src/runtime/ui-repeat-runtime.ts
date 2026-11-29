import { declaredUiComponents, type Project, type UiComponent } from '../core/model';
import { uiRepeatExtent, uiRepeatGrowingText, uiRepeatGrowthChain, uiRepeatPageSize, uiRepeatParts } from '../core/ui-repeat';
import { gameDataEntry, gameListEntry } from '../core/game-data';
import { projectUiObjectComponents } from '../core/ui-object-projection';
import { galleryRuntimeEntries } from '../core/gallery';
import { uiValueSourceAtoms } from '../core/ui-value-stack-schema';
import { uiPageUsesValueStacks } from './ui-value-stack-runtime';

/** What the game needs to draw one repeated row (core/ui-repeat.ts) for each record. */
export function uiRepeatSpec(project: Project, components: readonly UiComponent[], row: UiComponent) {
  components = projectUiObjectComponents(components);
  const parts = uiRepeatParts(components, row), growing = uiRepeatGrowingText(project, components, row);
  const valueRows = parts.some(part => Object.values(part.propertyControls ?? {}).some(control => control.stack && uiValueSourceAtoms(control.stack.base).some(atom => atom.kind === 'row' || atom.kind === 'variable' && project.variables.some(variable => variable.id === atom.variableId && variable.source && gameDataEntry(variable.source).list))));
  const gallery = row.repeat?.source === 'galleryEntries' ? {
    entries: galleryRuntimeEntries(project, row), fit: row.list?.galleryFit ?? 'contain', endAction: row.list?.galleryEndAction ?? 'close',
    showControls: row.list?.galleryShowControls ?? true, thumbnailFit: row.list?.thumbnailFit ?? 'contain',
    lockedPath: project.assets.find(asset => asset.id === row.list?.lockedAssetId)?.path.replaceAll('\\', '/'),
  } : undefined;
  return {
    row: row.id, area: row.parentId, source: row.repeat!.source, limit: row.repeat!.limit ?? null, gap: row.repeat!.gap ?? 0,
    ...(uiRepeatPageSize(row) ? { pageSize: uiRepeatPageSize(row), ...(gallery ? { gallery } : {}) } : {}),
    scrollbar: row.repeat!.scrollbar ?? false, startsAtEnd: gameListEntry(row.repeat!.source).startsAtEnd ?? false,
    parts: parts.map(part => part.id),
    ...(valueRows ? { valueRows: true } : {}),
    // The row ends where these end.
    children: parts.filter(part => part.parentId === row.id && part.childLayer !== 'background').map(part => part.id),
    grow: growing?.id ?? null,
    growButton: growing?.kind === 'button' && !growing.skin?.hideText,
    // The growing text, then every container between it and the row: they grow together.
    growChain: growing ? uiRepeatGrowthChain(components, row, growing).map(component => component.id) : [],
    extent: uiRepeatExtent(components, row, { width: project.width, height: project.height }),
  };
}

export function usesUiRepeat(project: Project): boolean {
  return declaredUiComponents(project).some(component => component.repeat);
}

/**
 * Drawing a repeated row. Each row is the same controls laid out again by the
 * ordinary layout, with the record of that row answering for the list's
 * values. Two things differ from the design: the growing text is as tall as
 * its words need, and the row ends where its visible contents end.
 *
 * Every record's row is laid out, which is cheap, so the list knows how long
 * it is. Only the rows around the part in view are built into controls, which
 * is not: a long list costs what the screen shows, not what the game remembers.
 * A work without a repeated panel gets none of this.
 */
export function createUiRepeatRuntime(project: Project): string {
  if (!usesUiRepeat(project)) return '';
  const valueStacks = uiPageUsesValueStacks(declaredUiComponents(project));
  return `
python early:
    class VnUiRepeatViewport(renpy.display.viewport.Viewport):
        def __init__(self, yadjustment=None, replaces=None, **properties):
            position = (yadjustment.range, yadjustment.page, yadjustment.value) if yadjustment is not None else None
            super(VnUiRepeatViewport, self).__init__(yadjustment=yadjustment, replaces=replaces, **properties)
            if position is not None:
                self.yadjustment.range, self.yadjustment.page, self.yadjustment.value = position

        def event(self, ev, x, y, st):
            inside = 0 <= x < self.width and 0 <= y < self.height
            page_key = renpy.display.behavior.map_event(ev, "viewport_pageup") or renpy.display.behavior.map_event(ev, "viewport_pagedown")
            if page_key and not inside and not self.is_focused():
                return None
            grabbed = renpy.display.focus.get_grab()
            try:
                result = super(VnUiRepeatViewport, self).event(ev, x, y, st)
            finally:
                if isinstance(grabbed, VnSkinButton) and isinstance(grabbed.action, VnUiRecordAction) and renpy.display.focus.get_grab() is self:
                    grabbed.vn_release()
                    grabbed.set_style_prefix(grabbed.role + "idle_", True)
            if result is not None:
                return result
            if inside and ev.type in (vn_ui_pygame.MOUSEBUTTONDOWN, vn_ui_pygame.MOUSEBUTTONUP) and ev.button == 1:
                raise renpy.IgnoreEvent()
            return None

    renpy.register_sl_displayable("vn_ui_repeat_viewport", VnUiRepeatViewport, "viewport", nchildren=1, replaces=True).copy_properties("viewport")

init python:
    # Measured text heights, by words and style. Not game state: never saved or rolled back.
    vn_ui_repeat_measured = python_dict()

    class VnUiRecordImageSurface(VnUiImageSurface):
        def per_interact(self):
            renpy.redraw(self, 0)

    def vn_ui_record_thumbnail(record, fallback, width, height):
        thumbnail = (record or {}).get("_thumbnail")
        if thumbnail:
            if record.get("_source") == "saveSlots":
                page, slot = thumbnail
                return Transform(FileScreenshot(slot, page=page), xysize=(width, height), fit="contain")
            if record.get("_source") == "galleryEntries":
                return vn_gallery_thumbnail(thumbnail, width, height, record.get("_fit", "contain"))
        return fallback

${valueStacks ? `    def vn_ui_record_getter(component_id, record):
        import functools
        page = vn_ui_component_pages.get(component_id)
        token = (record or {}).get("_token")
        owner = ("native", page, token) if page and token is not None else vn_ui_value_stack_owner(page)
        return functools.partial(globals().get("vn_ui_preset_display", vn_ui_get), owner=owner)

` : ''}    class VnUiRecordAction(Action):
        def __init__(self, component_id, record, layout_rows=None):
            self.component_id = component_id
            self.layout_rows = layout_rows
            self.source = (record or {}).get("_source")
            self.key = (record or {}).get("_key")
            self.token = (record or {}).get("_token")
            self.generation = (record or {}).get("_generation")
            self.version = (record or {}).get("_version")
            self.owner = (record or {}).get("_owner")
${valueStacks ? `            self.value_root = (record or {}).get("_vn_value_root")
` : ''}
        def __eq__(self, other):
            return isinstance(other, VnUiRecordAction) and (self.component_id, self.source, self.key, self.token, self.generation, self.version) == (other.component_id, other.source, other.key, other.token, other.generation, other.version)

        def resolve(self):
            if self.source in ("saveSlots", "galleryEntries"):
                if self.owner is None:
                    return None, None
                record = self.owner.record(self.key, self.token, self.generation)
                if record and record.get("_version") == self.version and record.get("_enabled"):
                    return record.get("_action"), record
                return None, None
            if self.source != "choices" or self.token is None:
                return None, None
            session = vn_ui_native_page_scope("ui:choice", create=False)
            screen = vn_ui_native_page_displayable("ui:choice")
            if session is None or session.get("token") != self.token or not vn_ui_native_page_alive(session) or screen is None:
                return None, None
            items = screen.scope.get("items", [])
            item = next((item for item in items if vn_game_choice_key(item) == self.key), None)
            record = next((record for record in vn_game_list(self.source, items) if record["_key"] == self.key), None)
${valueStacks ? `            root = getattr(self, "value_root", None)
            if record is not None and root is not None: record = dict(record, _vn_value_root=root)
` : ''}            return getattr(item, "action", None), record

        def get_sensitive(self):
            item, record = self.resolve()
            if item is None or not record or not record.get("choiceEnabled", record.get("_enabled")):
                return False
            previous = getattr(vn_game_row, "record", None)
            vn_game_row(record)
            try:
                return bool(vn_ui_component_available(self.component_id, self.layout_rows${valueStacks ? ', vn_ui_record_getter(self.component_id, record)' : ''}))
            finally:
                vn_game_row(previous)

        def get_selected(self):
            item, record = self.resolve()
            return bool(record and record.get("choiceSelected", record.get("_selected")))

        def __call__(self):
            if not self.get_sensitive():
                return None
            item, record = self.resolve()
            if item is None:
                return None
            previous = getattr(vn_game_row, "record", None)
            vn_game_row(record)
            try:
                vn_ui_play_click(self.component_id${valueStacks ? ', vn_ui_record_getter(self.component_id, record)' : ''})
                return renpy.display.behavior.run(item)
            finally:
                vn_game_row(previous)

    def vn_ui_repeat_probe(probe, width):
        # A text is drawn as tall as its layout at the game's own resolution,
        # which can be found without drawing a single glyph.
        try:
            probe.update()
            renders = dict((child, renpy.display.render.render(child, width, probe.style.size, 0, 0)) for child in probe.displayables)
            return renpy.text.text.Layout(probe, width, 32768, renders, drawable_res=False, size_only=True).size[1]
        except Exception:
            return renpy.render(probe, width, 32768, 0, 0).get_size()[1]

    class VnUiRepeatScroll(object):
        def __init__(self):
            self.placed = False
            self.span = None
            self.component_id = None
            self.owner = None
            self.task = None
            self.generation = 0
            self.page = 0
            self.manual_page = 0
            self.spec = None
            self.adjustment = ui.adjustment(changed=self.moved)

        def bind(self, component_id${valueStacks ? ', scoped_owner=None' : ''}):
            page = vn_ui_component_pages.get(component_id)
${valueStacks ? `            if scoped_owner is not None:
                task = vn_ui_interface_records.get(scoped_owner, {}).get("task") if scoped_owner else None
                if task and vn_ui_interface_key(task) != scoped_owner: task = None
            else:
                task = vn_bp_task_create(page, create_native=False)
` : '            task = vn_bp_task_create(page, create_native=False)\n'}            if not page or not task or not vn_bp_task_alive(task):
                self.task = None
                return False
            native, legacy = task.get("native"), task.get("minigame")
            owner = ("native", page, native["token"]) if native else ("legacy", page) + tuple(legacy) if legacy is not None else ("page", page, task.get("pageToken"))
            restored = self.owner != owner or renpy.game.after_rollback
            if restored:
                self.page = 0
                self.manual_page = 0
                self.generation += 1
                saved = vn_ui_state_records.get(owner, {}).get("repeatScroll", {}).get(component_id)
                self.adjustment.value = saved if saved is not None and self.spec is None else 0
                self.placed = saved is not None and self.spec is None
                self.span = None
            self.component_id, self.owner, self.task = component_id, owner, task
            return restored

        def live(self):
            if self.spec is None or self.task is None or not vn_bp_task_alive(self.task):
                return False
            session = self.task.get("native")
            screen = vn_ui_native_page_displayable(self.task["page"])
            return bool(session and screen is vn_ui_native_page_screen(session) and vn_ui_native_page_alive(session)
                and renpy.get_screen("menu") is screen and renpy.get_screen(["confirm", "vn_gallery_image"]) is None)

        def navigation(self):
            if self.spec["source"] == "saveSlots":
                result = [("上一页", max(0, self.manual_page - 1)), (str(self.manual_page + 1), self.manual_page), ("下一页", min(9999, self.manual_page + 1))]
                if config.has_autosave:
                    result.insert(0, ("自动", "auto"))
                if config.has_quicksave:
                    result.insert(0, ("快速", "quick"))
                return result
            count = max(1, (len(self.spec["gallery"]["entries"]) + self.spec["pageSize"] - 1) // self.spec["pageSize"])
            return [("上一页", max(0, self.page - 1)), ("%d / %d" % (self.page + 1, count), self.page), ("下一页", min(count - 1, self.page + 1))]

        def set_page(self, page, expected):
            if expected != self.generation or page == self.page or not self.live() or page not in [item[1] for item in self.navigation()]:
                return
            self.page = page
            if isinstance(page, int):
                self.manual_page = page
            self.generation += 1
            self.span = None
            self.adjustment.change(0)
            renpy.restart_interaction()

        def records(self, key=None):
            if self.spec is None:
                return []
            size, source = self.spec["pageSize"], self.spec["source"]
            token = self.task["native"]["token"] if self.task and self.task.get("native") else None
            if source == "saveSlots":
                page = str(self.page + 1) if isinstance(self.page, int) else self.page
                screen = vn_ui_native_page_displayable("ui:save")
                mode = screen.screen_name[0] if screen is not None else "load"
                rows = (vn_game_save_row(slot, page, mode, token, self.generation) for slot in range(1, size + 1) if key is None or key == repr((mode, page, slot)))
            else:
                options = self.spec["gallery"]
                start = self.page * size
                rows = (vn_game_gallery_row(entry, options, token, self.generation) for entry in options["entries"][start:start + size] if key is None or entry["id"] == key)
            result = list(rows)
            for record in result:
                record["_owner"] = self
                if source == "galleryEntries":
                    record["_fit"] = options["thumbnailFit"]
            return result

        def record(self, key, token, generation):
            if not self.live() or self.task["native"]["token"] != token or self.generation != generation:
                return None
            record = next(iter(self.records(key)), None)
${valueStacks ? `            if record and self.spec.get("valueRows"): record["_vn_value_root"] = self.spec["row"]
` : ''}            return record

        def moved(self, value):
            global vn_ui_state_records
            if self.owner is not None and self.component_id is not None and self.task is not None and vn_bp_task_alive(self.task):
                previous = vn_ui_state_records.get(self.owner, {})
                positions = dict(previous.get("repeatScroll", {}))
                positions[self.component_id] = value
                records = dict(vn_ui_state_records)
                records[self.owner] = dict(previous, task=self.task, page=self.task["page"], repeatScroll=positions)
                vn_ui_state_records = records
                renpy.retain_after_load()
            if self.span is not None and not (self.span[0] <= value <= self.span[1]):
                self.span = None
                renpy.restart_interaction()

        def __getitem__(self, key):
            return getattr(self, key)

        def __setitem__(self, key, value):
            setattr(self, key, value)

    def vn_ui_repeat_scroll():
        return VnUiRepeatScroll()

${valueStacks ? `    config.after_load_callbacks.append(vn_ui_value_stack_clear_rows)
    config.start_interact_callbacks.append(lambda: vn_ui_value_stack_clear_rows() if renpy.game.after_rollback else None)

` : ''}    def vn_ui_repeat_begin(spec, rows, scroll, items=None, get=None):
        # One drawing of the list, inside the content of the panel around the row.
        area, row = rows[spec["area"]], rows[spec["row"]]
        content, local = area["content"], row["local"]
        gutter = min(18, max(0, int(content[2]) - 1)) if spec.get("scrollbar") else 0
        navigation = min(36, max(1, int(content[3] * .25))) if spec.get("pageSize") else 0
${valueStacks ? `        scoped_owner = (getattr(get, "keywords", None) or {}).get("owner")
` : ''}        if navigation:
            vn_ui_native_page_scope("ui:save" if spec["source"] == "saveSlots" else "ui:gallery")
            scroll.spec = spec
            restored = scroll.bind(spec["row"]${valueStacks ? ', scoped_owner if scoped_owner else None' : ''})
        run = dict(spec=spec, left=int(content[0] + .5), top=int(content[1] + .5) + navigation, width=max(1, int(content[2] + .5) - gutter), height=max(1, int(content[3] + .5) - navigation), gutter=gutter,
            navigation=navigation, owner=scroll,
            x=local[4] - content[0], y=max(0, int(local[5] - content[1] + .5)), row_width=max(1, row["width"] - gutter * row["width"] / max(1, content[2])), row_height=row["height"], bases={}, layouts={}, style=None, items=items, get=get or vn_ui_get)
        # Where every record's row goes. A row hidden for its record takes no room,
        # and the space designed above the row stays above the first one only.
        root, gap, top, plan = spec["row"], spec["gap"], run["y"], []
        previous = getattr(vn_game_row, "record", None)
        records = vn_ui_repeat_records(run)
        try:
            for key, record in records:
                layout = vn_ui_repeat_row(run, record)
                if not run["get"](root, "visible"):
                    continue
                tall = vn_ui_layout_size(root, "height", layout)
                plan.append((key, record, top, layout, tall))
                top += tall + gap
        finally:
            vn_game_row(previous)
        total = max(1, top - gap) if plan else 1
        if not navigation:
            restored = scroll.bind(root${valueStacks ? ', scoped_owner' : ''})
${valueStacks ? `        if spec.get("valueRows") and not renpy.display.predict.predicting:
            owner = scroll.owner if scoped_owner is None else scoped_owner
            vn_ui_value_stack_capture_rows(owner, root, (record for key, record in records))
` : ''}        page, adjustment = run["height"], scroll["adjustment"]
        limit = max(0, total - page)
        # It opens at the newest record, and follows new ones while it is there.
        follow = spec.get("startsAtEnd", True) and (not scroll["placed"] or not restored and adjustment.value >= adjustment.range - 1)
        adjustment.range, adjustment.page, scroll["placed"] = limit, page, True
        if follow:
            adjustment.value = limit
        else:
            adjustment.value = max(0, min(adjustment.value, limit))
        # Build the rows in view and a page and a half either side of them;
        # ask again before the view comes within a quarter page of the others.
        value, reach = adjustment.value, page * 1.5
        first, last = value - reach, value + page + reach
        scroll["span"] = (-1 if first <= 0 else first + page * .25, limit + 1 if last >= total else last - page * 1.25)
        run.update(total=total, count=len(plan), scroll=adjustment,
            drawn=[(key, record, top, layout) for key, record, top, layout, tall in plan if top + tall >= first and top <= last])
        return run

    def vn_ui_repeat_records(run):
        # (a key that stays with its record while the list grows, the record)
        spec = run["spec"]
        records = run["owner"].records() if spec.get("pageSize") else vn_game_list(spec["source"], run.get("items"))
        first = max(0, len(records) - spec["limit"]) if spec.get("limit") else 0
${valueStacks ? `        if spec.get("valueRows"):
            return [(record.get("_key", first + index), dict(record, _vn_value_root=spec["row"])) for index, record in enumerate(records[first:])]
` : ''}        return [(record.get("_key", first + index), record) for index, record in enumerate(records[first:])]

    def vn_ui_repeat_resolve(run, base=None, px=None, content=None):
        # The row laid out as its own root. px: heights in pixels that differ
        # from the design; content: (designed, new) content height of each
        # container that grew, whose foreground children keep their own size.
        spec, px, content = run["spec"], px or {}, content or {}
        root = spec["row"]
        base_get = run.get("get", vn_ui_get)
        def get(identity, prop, fallback=None, raw_layout=False):
            if identity == root:
                if prop == "x": return run["x"] / ${project.width}.0
                if prop in ("y", "anchorX", "anchorY"): return 0
                if prop == "width": return run["row_width"] / ${project.width}.0
                if prop == "height": return px.get(root, run["row_height"]) / ${project.height}.0
                return base_get(identity, prop, fallback, raw_layout)
            value = base_get(identity, prop, fallback, raw_layout)
            if prop != "height" and prop != "y": return value
            parent, background = vn_ui_parents.get(identity), vn_ui_layout_meta[identity]["background"]
            grown = None if background else content.get(parent)
            if prop == "height":
                if identity in px:
                    basis = px[parent] if background and parent in px else grown[1] if grown else base[identity]["basis"][3]
                    return px[identity] / max(1e-6, basis)
                return value * grown[0] / max(1e-6, grown[1]) if grown else value
            if grown:
                anchor = base_get(identity, "anchorY", None, True)
                return (value + anchor) * grown[0] / max(1e-6, grown[1]) - anchor
            return value
        return vn_ui_layout_resolve(spec["parts"], get)

    def vn_ui_repeat_text_height(run, identity, width, height):
        # The height the text needs, drawn the way the control draws it.
        get = run.get("get", vn_ui_get)
        if run["style"] is None or run["spec"].get("valueRows"):
            font, outlines = (vn_ui_font(identity, get), vn_ui_outlines(identity, get)) if get is not vn_ui_get else (vn_ui_font(identity), vn_ui_outlines(identity))
            run["style"] = (font, outlines, repr((font, outlines)))
        font, outlines, style = run["style"]
        button = run["spec"].get("growButton", False)
        value, width = vn_ui_literal(get(identity, "text")), max(1, int(width + .5) - (16 if button else 0))
        font_size = (lambda height: vn_ui_font_size(identity, height, get)) if get is not vn_ui_get else (lambda height: vn_ui_font_size(identity, height))
        needed = tall = max(1, int(height + .5))
        for attempt in range(3):
            size = font_size(tall)
            key = (identity, value, width, size, style)
            needed = vn_ui_repeat_measured.get(key)
            if needed is None:
                if len(vn_ui_repeat_measured) >= 4096:
                    vn_ui_repeat_measured.clear()
                probe = Text(value, style="text", font=font, size=size, xsize=width, min_width=width, outlines=outlines, substitute=False, slow_cps=0)
                needed = vn_ui_repeat_measured[key] = int(vn_ui_repeat_probe(probe, width) + .999)
            # A taller box may lift the cap its height puts on the font size.
            if needed <= tall or font_size(needed) == size:
                break
            tall = needed
        return needed + (8 if button else 0)

    def vn_ui_repeat_fit(run, base, natural):
        spec, px, content, rows = run["spec"], {}, {}, base
        root, grow = spec["row"], spec.get("grow")
        def inner(identity, tall):
            layout = base[identity]["layout"]
            padding = layout["paddingTop"] + layout["paddingBottom"]
            return max(0, tall - padding * min(1, tall / (padding or 1)))
        if natural is not None and natural > base[grow]["height"] + .5:
            extra = natural - base[grow]["height"]
            for identity in spec["growChain"]:
                px[identity] = base[identity]["height"] + extra
                if identity != grow:
                    content[identity] = (base[identity]["content"][3], inner(identity, px[identity]))
            rows = vn_ui_repeat_resolve(run, base, px, content)
        # The row ends where its contents end, keeping the space designed below them.
        bottom = 0
        for identity in spec["children"]:
            child = rows[identity]
            if child["visible"]:
                box = vn_ui_matrix_bounds(child["local"], child["overflow"])
                bottom = max(bottom, box[1] + box[3])
        tall = max(1, bottom + run["row_height"] * (1 - spec["extent"]))
        if abs(tall - rows[root]["height"]) > .5:
            px[root] = tall
            content[root] = (base[root]["content"][3], inner(root, tall))
            rows = vn_ui_repeat_resolve(run, base, px, content)
        return rows

    def vn_ui_repeat_row(run, record):
        # From here until the next row, the list's values describe this record.
        vn_game_row(record)
        spec = run["spec"]
${valueStacks ? `        if spec.get("valueRows"):
            base = vn_ui_repeat_resolve(run)
            grow = spec.get("grow")
            natural = vn_ui_repeat_text_height(run, grow, base[grow]["width"], base[grow]["height"]) if grow and base[grow]["visible"] else None
            return vn_ui_repeat_fit(run, base, natural)
` : ''}        get = run.get("get", vn_ui_get)
        shown = tuple(vn_ui_layout_own_visible(identity, get) if get is not vn_ui_get else vn_ui_layout_own_visible(identity) for identity in spec["parts"])
        base = run["bases"].get(shown)
        if base is None:
            base = run["bases"][shown] = vn_ui_repeat_resolve(run)
        grow, natural = spec.get("grow"), None
        if grow and base[grow]["visible"]:
            natural = vn_ui_repeat_text_height(run, grow, base[grow]["width"], base[grow]["height"])
        # Rows that show the same controls and need the same height share one layout.
        key = (shown, natural)
        rows = run["layouts"].get(key)
        if rows is None:
            rows = run["layouts"][key] = vn_ui_repeat_fit(run, base, natural)
        return rows
`;
}
