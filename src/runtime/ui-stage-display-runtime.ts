import { effectiveUiComponents, effectiveUiTheme, type Project } from '../core/model';
import { uiPageHostScreens } from '../core/ui-pages';
import { isUiStageDisplayActive } from '../core/ui-stage-display';
import { pythonLiteral } from './literals';

export function uiStageDisplayTargets(project: Project) {
  const theme = effectiveUiTheme(project.ui);
  const targets = new Map<string, { id: string; fit: 'contain' | 'cover' }>();
  for (const component of effectiveUiComponents(theme)) {
    if (isUiStageDisplayActive(component) && !theme.disabledPages?.includes(component.page)) targets.set('ui:' + component.page, { id: component.id, fit: component.stageDisplay!.fit });
  }
  for (const page of theme.customPages) for (const component of page.components) {
    if (isUiStageDisplayActive(component)) targets.set(page.id, { id: component.id, fit: component.stageDisplay!.fit });
  }
  return targets;
}

export function createUiStageDisplayRuntime(project: Project, targets: ReturnType<typeof uiStageDisplayTargets>, legacyViewport: boolean): string {
  if (!targets.size) return '';
  const nativePages = Object.fromEntries(Object.entries(uiPageHostScreens).filter(([page]) => targets.has('ui:' + page)).flatMap(([page, names]) => names.map(name => [name, 'ui:' + page])));
  const { width, height } = project;
  const pageTargets = [...targets].map(([page, target]) => [target.id, page]);
  return `init python:
    config.layers[config.layers.index("master")] = "vn_stage_backdrop"
    config.detached_layers.append("master")
    config.always_shown_screens.append("vn_stage_display_fallback")
    vn_stage_display_targets = ${pythonLiteral(Object.fromEntries(targets))}
    vn_stage_display_pages = ${pythonLiteral(Object.fromEntries(pageTargets))}
    vn_stage_display_native_pages = ${pythonLiteral(nativePages)}

    def vn_stage_display_argument(screen, name, index, default=None):
        scope = screen.scope
        if name in scope: return scope[name]
        args = scope.get("_args") or ()
        return scope.get("_kwargs", {}).get(name, args[index] if len(args) > index else default)

    def vn_stage_display_owner():
        for screen in reversed(vn_input_screens()):
            name = screen.screen_name[0]
            if name == "vn_blueprint_pages":
                for page in reversed(vn_ui_visible_page_order()):
                    if page in vn_stage_display_targets: return (screen, vn_stage_display_targets[page])
                continue
            if name == "vn_minigame_custom":
                page = vn_minigames.get(vn_stage_display_argument(screen, "minigame_id", 0), {}).get("uiPageId")
            elif name.startswith("vn_custom_page_"):
                if vn_stage_display_argument(screen, "_vn_waiting", 2, False): continue
                page = name[len("vn_custom_page_"):]
            else:
                page = vn_system_screen_page(screen) or vn_stage_display_native_pages.get(name)
                if name == "say" and (not vn_interface_visible or vn_performance_active or vn_line_text_place(vn_stage_display_argument(screen, "what", 1))): continue
            if page in vn_stage_display_targets: return (screen, vn_stage_display_targets[page])
        return (None, None)

    def vn_stage_display_target():
        target = vn_stage_display_owner()[1]
        return target["id"] if target else None

    def vn_stage_display_story():
        return vn_current_node is not None and not getattr(store, "main_menu", False) and not vn_flow_phase

    def vn_stage_display_page_session(page):
        if page in vn_ui_native_page_screens: return vn_ui_native_page_scope(page, create=False)
        if page in vn_system_presenter_hosts:
            native = vn_ui_native_page_scope(page, create=False)
            if native: return native
        if page in vn_ui_page_sessions: return vn_ui_page_sessions[page]
        game = vn_minigame_context or {}
        if (vn_minigames.get(game.get("minigameId")) or {}).get("uiPageId") == page and vn_minigame_finished is None:
            return game
        return None

    def vn_stage_display_lease(page):
        session = vn_stage_display_page_session(page)
        return (page, session["token"]) if session else None

    def vn_stage_display_has_source(identity):
        if vn_stage_display_story(): return True
        page = vn_stage_display_pages[identity]
        session = vn_stage_display_page_session(page)
        return bool(session and (getattr(renpy.context(), "vn_stage_display_lease", None) == (page, session["token"]) or session.get("stageDisplayContents")))

    def vn_stage_display_receiving(identity):
        host, target = vn_stage_display_owner()
        return target is not None and target["id"] == identity and renpy.current_screen() is host and vn_stage_display_has_source(identity)

    def vn_stage_display_page_write():
        task = vn_bp_task or {}
        page = task.get("page")
        if vn_stage_display_story() or page not in vn_stage_display_targets: return
        lease = vn_stage_display_lease(page)
        if lease is None or not vn_bp_task_alive(task): return
        context = renpy.context()
        if getattr(context, "vn_stage_display_lease", None) != lease:
            renpy.scene(layer="master")
            renpy.show_layer_at([], layer="master", camera=True)
            previous = vn_stage_display_page_session(page).get("stageDisplayContents")
            if previous: vn_stage_display_resume(previous)
        context.vn_stage_display_lease = lease
        if vn_stage_display_changes is not None: vn_stage_display_changes["lease"] = lease

    def vn_stage_display_page_continue():
        page = (vn_bp_task or {}).get("page")
        if page in vn_stage_display_targets and not vn_stage_display_story() and vn_stage_display_has_source(vn_stage_display_targets[page]["id"]):
            vn_stage_display_page_write()

    def vn_stage_display_capture(changes):
        if not changes or not changes.get("lease"): return
        scene = renpy.game.context().scene_lists
        changes["entries"] = list(scene.layers["master"])
        changes["tags"] = [(tag, scene.shown.get_attributes("master", tag)) for tag in scene.get_showing_tags("master")]
        changes["sticky"] = [tag for tag, layer in scene.sticky_tags.items() if layer == "master"]
        changes["view"] = scene.transform_layer("master", scene.make_layer("master", renpy.game.interface.layer_properties["master"]))
        changes["fields"] = {field: getattr(scene, field).get("master") for field in ("at_list", "layer_at_list", "camera_list", "layer_transform", "camera_transform")}

    def vn_stage_display_resume(contents):
        scene = renpy.game.context().scene_lists
        scene.layers["master"] = list(contents["entries"])
        for field, value in contents["fields"].items():
            getattr(scene, field)["master"] = dict(value) if field == "at_list" else value
        for tag, attrs in contents["tags"]: scene.shown.predict_show("master", (tag,) + tuple(attrs))
        scene.sticky_tags.update({tag: "master" for tag in contents["sticky"]})

    def vn_stage_display_restore(changes, task):
        if "entries" not in changes or not vn_bp_task_alive(task) or vn_stage_display_story(): return
        page = task.get("page")
        if changes["lease"] != vn_stage_display_lease(page): return
        session = vn_stage_display_page_session(page)
        if session is not None: session["stageDisplayContents"] = dict(changes)

    def vn_stage_display_source(identity):
        if vn_stage_display_story(): return Layer("master")
        page = vn_stage_display_pages[identity]
        session = vn_stage_display_page_session(page)
        if session and getattr(renpy.context(), "vn_stage_display_lease", None) == (page, session["token"]): return Layer("master")
        return ((session or {}).get("stageDisplayContents") or {}).get("view") or Null()

    def vn_stage_display_fit(width, height, fit):
        scale = (max if fit == "cover" else min)(width / ${width}.0, height / ${height}.0)
        return (scale, (width - ${width} * scale) / 2.0, (height - ${height} * scale) / 2.0)

    def vn_stage_display_surface(identity, width, height, fit):
        scale, left, top = vn_stage_display_fit(width, height, fit)
        source = Fixed(vn_stage_display_source(identity), xysize=(${width}, ${height}), clipping=True)
        placed = Transform(source, zoom=scale, pos=(absolute(left), absolute(top)), anchor=(0, 0), subpixel=True)
        return Fixed(placed, xysize=(width, height), clipping=True)

    class VnStageDisplayMask(renpy.Displayable):
        def __init__(self, width, height, polygon, color):
            super(VnStageDisplayMask, self).__init__()
            self.size, self.polygon, self.color = (width, height), polygon, color

        def render(self, width, height, st, at):
            surface = renpy.Render(*self.size)
            surface.canvas().polygon(self.color, self.polygon)
            return surface

    def vn_stage_display_hotspots(identity, hotspots):
        import math
        rows = vn_ui_layout_for_components([identity])
        row = rows.get(identity)
        if not row or not row["visible"] or row["clippedOut"] or not vn_stage_display_has_source(identity): return []
        parent = identity
        while parent:
            if vn_ui_get(parent, "opacity") <= 0: return []
            parent = vn_ui_parents.get(parent)
        target = vn_stage_display_owner()[1]
        if not target or target["id"] != identity: return []
        scale, left, top = vn_stage_display_fit(vn_ui_layout_size(identity, "width", rows), vn_ui_layout_size(identity, "height", rows), target["fit"])
        matrix = vn_ui_matrix_multiply(row["renderMatrix"], (scale, 0, 0, scale, left, top))
        frame = vn_ui_polygon_clip(row["visiblePolygon"], vn_ui_rect_polygon((0, 0, ${width}, ${height})))
        visible = []
        for item in hotspots:
            rect = (int(item["x"] * ${width}), int(item["y"] * ${height}), max(1, int(item["width"] * ${width})), max(1, int(item["height"] * ${height})))
            points = vn_ui_polygon_clip([vn_ui_matrix_point(matrix, point) for point in vn_ui_rect_polygon(rect)], frame)
            if len(points) < 3 or abs(vn_ui_polygon_area(points)) < 0.01: continue
            x, y, w, h = vn_ui_polygon_bounds(points)
            x0, y0 = int(math.floor(x)), int(math.floor(y))
            w, h = max(1, int(math.ceil(x+w)) - x0), max(1, int(math.ceil(y+h)) - y0)
            visible.append((item, x0, y0, w, h, [(px-x0, py-y0) for px, py in points]))
        return visible

default vn_stage_display_changes = None

screen vn_stage_display_fallback():
    layer "vn_stage_backdrop"
    if vn_stage_display_target() is None and getattr(renpy.context(), "vn_stage_display_lease", None) is None:
        add ${legacyViewport ? 'vn_stage_viewport_master(Layer("master"))' : 'Layer("master")'}
    else:
        add Solid("#000000")`;
}
