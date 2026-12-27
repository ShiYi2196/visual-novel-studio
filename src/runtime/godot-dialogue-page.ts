import type { Diagnostic, Project, VariableValue } from '../core/model';
import { dialogueIndicatorSetting } from '../core/ui-page-media';
import { presentedUiPageId, uiPage } from '../core/ui-pages';
import { godotUiImageParameters } from './godot-ui-bindings';
import { buttonMayUseAction } from './godot-ui-click-plan';
import { prepareGodotFlowchart } from './godot-flowchart';
import { projectGodotPage, type GodotUiAction } from './godot-ui-page';
import type { GodotUiEvents } from './godot-ui-events';
import type { GodotMediaRequest } from './godot-visuals';

export function prepareGodotDialoguePage(project: Project, requireMedia: GodotMediaRequest, warnings: Diagnostic[], values: Record<string, VariableValue>,
  hasFlowchart = () => !!prepareGodotFlowchart(project), events?: GodotUiEvents, pageId = presentedUiPageId(project, 'ui:say')) {
  const page = uiPage(project, pageId);
  if (!page || page.disabled) return;
  const projection = projectGodotPage(project, pageId, 'dialogue', requireMedia, warnings, values, events);
  const { components, problems, rows, theme } = projection;
  const bodies = components.filter(item => item.kind === 'text' && item.binding === 'dialogue' && !item.objectRoot);
  if (!bodies.length && page.template && theme.pages?.[page.kind]?.layout !== 'custom') return;
  const body = rows.find(row => row.component.id === bodies[0]?.id);
  if (problems.length || bodies.length !== 1 || !body || body.component.repeat || !projection.placement(body)) {
    const reason = problems[0]?.message ?? '需要一个可见且位置明确的正文控件';
    projection.warn(body?.component, `${reason}，Godot 将使用默认对话框`);
    return;
  }
  const commands = new Set<GodotUiAction>(['auto', 'skip', 'history', 'rollback', 'hideInterface', 'save', 'load', 'voiceSettings', 'staff', 'chapterSelect', 'pause']);
  if (!uiPage(project, presentedUiPageId(project, 'ui:preferences'))?.disabled) commands.add('preferences');
  if (rows.some(row => buttonMayUseAction(project, row.component, 'flowchart')) && hasFlowchart()) commands.add('flowchart');
  const layers = projection.layers(rows, commands);
  const target = layers.find(item => item.id === body.component.id && item.binding === 'dialogue');
  if (!target) {
    projection.warn(body.component, '无法承载对白，Godot 将使用默认对话框');
    return;
  }
  const { assetId, width, parameterId } = dialogueIndicatorSetting(project, target.id, undefined, pageId, values);
  const candidates = parameterId ? godotUiImageParameters(project, values).get(parameterId) : undefined;
  if (parameterId && !candidates) projection.warn(body.component, '的继续提示需要可读取的图片参数，已停用提示');
  if (candidates) {
    const images = new Set(project.assets.filter(asset => asset.kind === 'image').map(asset => asset.id));
    for (const image of candidates) {
      if (images.has(image)) requireMedia(image, 'image');
      else projection.warn(body.component, `的继续提示图片「${image}」不可用`);
    }
  } else if (assetId) requireMedia(assetId, 'image');
  const indicator = assetId || candidates ? { assetId: assetId ?? '', width, parameterId } : undefined;
  return { ...projection.fields(), layout: projection.layout, width: project.width, height: project.height, layers, body: target.style, indicator, onShow: projection.onShow() };
}
