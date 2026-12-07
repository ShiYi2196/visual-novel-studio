import { effectiveUiComponents, type Project } from '../core/model';
import { dialogueIndicatorSourceSize } from '../core/ui-page-media';
import { pythonBlockLiteral } from './literals';

export function createUiPageMediaRuntime(project: Project): string {
  const components = [...effectiveUiComponents(project.ui), ...project.ui.customPages.flatMap(page => page.components)];
  const indicatorSizes = components.some(component => component.dialogueIndicator?.parameterId)
    ? Object.fromEntries(project.assets.filter(asset => asset.kind === 'image').map(asset => [asset.id, dialogueIndicatorSourceSize(asset)])) : undefined;
  return `
${indicatorSizes ? `
    vn_ui_dialogue_indicator_sizes = ${pythonBlockLiteral(indicatorSizes, 1)}

    def vn_ui_dialogue_indicator(parameter_id, width=None):
        info = vn_parameter_info.get(parameter_id)
        if not info or info.get("source") or info["type"] != "asset" or info.get("assetKind", "image") != "image": return None
        value = vn_parameter_get(parameter_id)
        sizes = vn_ui_dialogue_indicator_sizes.get(value) if isinstance(value, str) else None
        if sizes is None: return None
        source_width, source_height = sizes["width"], sizes["height"]
        draw_width = max(1, int((source_width if width is None else width) + 0.5))
        draw_height = max(1, int(draw_width * source_height / source_width + 0.5))
        return Transform(vn_bp_optional_asset(value, "image"), xysize=(draw_width, draw_height), fit="contain")
` : ''}

    class VnUiFeedbackPath(str):
        def __new__(cls, path, owners=()):
            result = str.__new__(cls, path)
            result.owners = tuple(owners)
            return result

    def vn_ui_feedback_file(path, *owners):
        return VnUiFeedbackPath(path, [owner for owner in owners if owner]) if path and any(owners) else path

    def vn_ui_feedback_play(path, component_id, property):
        if not path: return
        page = vn_ui_component_pages.get(component_id)
        task = vn_audio_ui_task(page, component_id)
        if page and task is None: return
        owner = (vn_ui_interface_key(task), component_id) if task else ("game", "feedback")
        claim = vn_audio_play("vn_ui_feedback", str(path), owner=owner, restart=True)
        vn_audio_context("vn_ui_feedback").vn_ui_feedback_owner = dict(claim=claim, task=task, components=(component_id,))
        vn_audio_retain("vn_ui_feedback")

    def vn_ui_feedback_disable(identities):
        context = vn_audio_context("vn_ui_feedback")
        record = getattr(context, "vn_ui_feedback_owner", None)
        if record and any(owner in identities for owner in record["components"]): vn_audio_stop("vn_ui_feedback", claim=record["claim"])

    def vn_ui_feedback_prune():
        record = getattr(vn_audio_context("vn_ui_feedback"), "vn_ui_feedback_owner", None)
        if record and (not vn_bp_task_alive(record["task"]) or not vn_ui_component_task_alive(record["task"])):
            vn_audio_stop("vn_ui_feedback", claim=record["claim"])
            renpy.audio.audio.get_channel("vn_ui_feedback").copy_context().vn_ui_feedback_owner = None
            vn_audio_retain("vn_ui_feedback")

    config.interact_callbacks.append(vn_ui_feedback_prune)

    vn_audio_original_feedback_play = getattr(renpy.exports, "_vn_feedback_original_play", renpy.exports.play)
    renpy.exports._vn_feedback_original_play = vn_audio_original_feedback_play

    def vn_audio_feedback_play(filename, channel=None, **kwargs):
        if (channel is None or channel == "vn_ui_feedback") and not kwargs: return vn_ui_feedback_play(filename, None, "clickSound")
        return vn_audio_original_feedback_play(filename, channel=channel, **kwargs)

    renpy.exports.play = vn_audio_feedback_play
`;
}
