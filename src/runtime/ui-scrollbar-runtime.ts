import type { Project, UiComponent } from '../core/model';
import { uiScrollbarAppearance, uiScrollbarMount } from '../core/ui-scrollbar';
import { pythonLiteral } from './literals';
import { uiSkinData } from './ui-runtime';

export function renderUiScrollbar(project: Project, component: UiComponent, width: string, height: string): string[] {
  const mount = uiScrollbarMount(component), fields = mount?.builtin?.fields;
  if (!mount || !fields) return [];
  const { colors, skin, trackId, trackThickness } = uiScrollbarAppearance(fields);
  const trackPath = project.assets.find(asset => asset.id === trackId && asset.kind === 'image')?.path.replaceAll('\\', '/');
  const look = { colors, skin: uiSkinData(project, skin), track_path: trackPath, track_thickness: trackThickness };
  const vertical = fields.orientation !== 'horizontal';
  const target = typeof fields.target === 'string' ? fields.target : undefined;
  return [`        use vn_ui_linked_scrollbar(${width}, ${height}, ${pythonLiteral(vertical)}, ${pythonLiteral(target)}, ${pythonLiteral('vn_builtin_' + mount.id)}, ${pythonLiteral(look)})`];
}

export function createUiScrollbarRuntime(): string {
  return `
init python:
    import math

    class VnUiLinkedScrollValue(BarValue):
        def __init__(self, target, vertical):
            self.target, self.vertical, self.screen = target, vertical, renpy.current_screen()
            self.empty = ui.adjustment(range=0, page=1, adjustable=False)
            self.measurement = None
            self.settle = True

        def resolve_adjustment(self):
            if self.target and self.screen is not None:
                widgets = self.screen.base_widgets
                viewport = widgets.get("vn_repeat_" + self.target) or widgets.get("vn_component_" + self.target + "_viewport")
                if isinstance(viewport, renpy.display.viewport.Viewport):
                    return viewport.yadjustment if self.vertical else viewport.xadjustment
            return self.empty

        def get_adjustment(self):
            self.settle = True
            return self.resolve_adjustment()

        def periodic(self, st):
            adjustment = self.resolve_adjustment()
            measurement = (adjustment.page, adjustment.range)
            if self.settle or measurement != self.measurement:
                self.settle = False
                self.measurement = measurement
                return 0
            return None

    class VnUiScrollbarThumb(renpy.Displayable):
        def __init__(self, skin, state, length, thickness, vertical, fallback):
            super(VnUiScrollbarThumb, self).__init__()
            self.skin, self.state, self.length, self.thickness, self.vertical, self.fallback = skin, state, length, thickness, vertical, fallback
            self.child, self.child_size = None, None

        def render(self, width, height, st, at):
            borders = self.skin.get("borders") or {}
            start, end = ("top", "bottom") if self.vertical else ("left", "right")
            minimum = 16
            if self.skin.get("fit") == "nineSlice":
                minimum = int(math.ceil(borders.get(start, 12) + borders.get(end, 12) + 1))
            along = min(self.length, max(minimum, int(height if self.vertical else width)))
            size = (self.thickness, along) if self.vertical else (along, self.thickness)
            if self.child_size != size:
                self.child = vn_ui_surface(self.skin, self.state, size[0], size[1], self.fallback)
                self.child_size = size
            return renpy.render(self.child, size[0], size[1], st, at)

        def visit(self):
            return [self.child] if self.child is not None else []

screen vn_ui_linked_scrollbar(width, height, vertical, target, scrollbar_id, look):
    default binding = VnUiLinkedScrollValue(target, vertical)
    $ rail = min(width if vertical else height, max(1, int(look["track_thickness"])))
    $ track_size = (rail, height) if vertical else (width, rail)
    $ colors, skin, path = look["colors"], look["skin"], look.get("track_path")
    $ length, thickness = (height, width) if vertical else (width, height)
    fixed:
        xysize (width, height)
        add (Transform(path, xysize=track_size) if path else Solid(colors["track"], xysize=track_size)) align (0.5, 0.5)
        bar:
            id scrollbar_id
            xysize (width, height)
            value binding
            bar_vertical vertical
            bar_invert vertical
            bar_resizing False
            base_bar Solid("#00000000")
            thumb_offset 0
            thumb_shadow None
            left_gutter 0
            right_gutter 0
            top_gutter 0
            bottom_gutter 0
            thumb VnUiScrollbarThumb(skin, "idle", length, thickness, vertical, colors["idle"])
            hover_thumb VnUiScrollbarThumb(skin, "hover", length, thickness, vertical, colors["hover"])
            selected_idle_thumb VnUiScrollbarThumb(skin, "pressed", length, thickness, vertical, colors["pressed"])
            selected_hover_thumb VnUiScrollbarThumb(skin, "pressed", length, thickness, vertical, colors["pressed"])
            insensitive_thumb VnUiScrollbarThumb(skin, "disabled", length, thickness, vertical, colors["disabled"])
            selected_insensitive_thumb VnUiScrollbarThumb(skin, "disabled", length, thickness, vertical, colors["disabled"])
            unscrollable "insensitive"
`;
}
