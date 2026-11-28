import type { Project } from '../core/model';
import { hasStageViewport, stageViewportMapping } from '../core/stage-viewport';

export function createStageViewportRuntime(project: Project, registerMaster = true): string {
  if (!hasStageViewport(project)) return '';
  const { viewport, content, scale, offsetX, offsetY } = stageViewportMapping(project);
  const { width, height } = project;
  if (viewport.x === 0 && viewport.y === 0 && viewport.width === width && viewport.height === height) return '';
  const left = Math.min(width, Math.max(0, Math.round(Math.max(viewport.x, content.x))));
  const top = Math.min(height, Math.max(0, Math.round(Math.max(viewport.y, content.y))));
  const right = Math.min(width, Math.round(Math.min(viewport.x + viewport.width, content.x + content.width)));
  const bottom = Math.min(height, Math.round(Math.min(viewport.y + viewport.height, content.y + content.height)));
  const clipWidth = Math.max(0, right - left), clipHeight = Math.max(0, bottom - top);
  return `init python:
    import functools as vn_stage_viewport_functools

    def vn_stage_viewport_active():
        return getattr(renpy.store, "vn_current_node", None) is not None and not getattr(renpy.store, "main_menu", False) and not getattr(renpy.store, "vn_flow_phase", None)

    def vn_stage_viewport_master(child):
        if not vn_stage_viewport_active():
            return child
        source = Fixed(child, xysize=(${width}, ${height}), clipping=True)
        placed = Transform(source, zoom=${scale}, pos=(absolute(${offsetX - left}), absolute(${offsetY - top})), anchor=(0, 0), subpixel=True)
        return Fixed(placed, pos=(${left}, ${top}), xysize=(${clipWidth}, ${clipHeight}), clipping=True)

    def vn_stage_viewport_hotspots(hotspots):
        if not vn_stage_viewport_active():
            return [(item, None) for item in hotspots]
        visible = []
        for item in hotspots:
            x, y = int(item["x"] * ${width}), int(item["y"] * ${height})
            width, height = max(1, int(item["width"] * ${width})), max(1, int(item["height"] * ${height}))
            left, top = max(0, ${(left - offsetX) / scale} - x), max(0, ${(top - offsetY) / scale} - y)
            right, bottom = min(width, ${(left + clipWidth - offsetX) / scale} - x), min(height, ${(top + clipHeight - offsetY) / scale} - y)
            if left < right and top < bottom:
                rect = None if (left, top, right, bottom) == (0, 0, width, height) else (left, top, right - left, bottom - top)
                visible.append((item, rect))
        return visible

    def vn_stage_viewport_clip_transition(transition, old_widget, new_widget):
        effect = transition(old_widget=old_widget, new_widget=new_widget)
        surface = Fixed(effect, xysize=(${width}, ${height}), pos=(${-left}, ${-top}))
        clipped = Fixed(surface, pos=(${left}, ${top}), xysize=(${clipWidth}, ${clipHeight}), clipping=True)
        clipped.delay = getattr(effect, "delay", 0.0)
        return clipped

    def vn_stage_viewport_transition(transition):
        if transition is None or not vn_stage_viewport_active():
            return transition
        return vn_stage_viewport_functools.partial(vn_stage_viewport_clip_transition, transition)${registerMaster ? '\n\n    config.layer_transforms["master"] = list(config.layer_transforms.get("master", [])) + [vn_stage_viewport_master]' : ''}`;
}
