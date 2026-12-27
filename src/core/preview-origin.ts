import type { PreviewEngine, PreviewMode, PreviewOptions, RuntimeEvent } from './bridge';
import type { Project, UiComponent } from './model';
import { interactionEntry } from './interaction-entrances';
import { uiPageNames } from './ui-names';
import { defaultPreviewEngine, previewFlowNames, previewModeFor } from './preview-engines';

export type PreviewStart = Pick<PreviewOptions, 'entryId' | 'lineId' | 'interactionId' | 'variables' | 'flowStart'>;

export function previewInteractionStart(project: Project, nodeId?: string) {
  const node = nodeId && project.nodes.find(item => item.id === nodeId);
  if (!node || node.kind !== 'interaction') return;
  const previous = interactionEntry(project, node);
  const start: PreviewStart = { entryId: previous?.id ?? node.id, interactionId: node.id, variables: {} };
  const detail = previous ? `先还原「${previous.name}」的演出和变量，跳过对白。` : '直接进入互动，使用初始状态和场景入口演出。';
  return { start, label: node.name, detail };
}

export function previewInteractionProblem(project: Project, options: PreviewOptions) {
  if (!options.interactionId) return;
  const shortcut = previewInteractionStart(project, options.interactionId);
  if (options.lineId || !shortcut || shortcut.start.entryId !== options.entryId) return '互动或前一段的连线已改变，请重新选择要试玩的点击互动。';
}

export function previewRunOptions(settings: PreviewOptions, start?: PreviewStart): PreviewOptions & { engine: PreviewEngine; mode: PreviewMode } {
  const origin = start ?? settings;
  return {
    engine: defaultPreviewEngine, mode: previewModeFor(settings.mode),
    blueprintDebug: settings.blueprintDebug, blueprintBreakpoints: settings.blueprintBreakpoints,
    entryId: origin.entryId, variables: origin.variables, flowStart: origin.entryId ? undefined : origin.flowStart,
    ...(origin.lineId ? { lineId: origin.lineId } : {}),
    ...(origin.interactionId ? { interactionId: origin.interactionId } : {}),
  };
}

export function gamePreviewOrigin(project: Project, options: PreviewOptions = {}) {
  const entry = project.nodes.find(node => node.id === (options.entryId ?? project.entryId));
  const interaction = previewInteractionStart(project, options.interactionId);
  if (interaction) return { kind: 'story' as const, label: '从点击互动开始', detail: interaction.detail, storyEntry: interaction.label };
  if (options.entryId) {
    const { lineId } = options;
    return {
      kind: 'story' as const, label: lineId ? '从本句开始' : '从指定剧情开始',
      detail: (lineId ? '先还原同段前文的演出和变量。' : '') + '跳过启动流程、标题和结束页。',
      storyEntry: previewLocation(project, { nodeId: entry?.id, lineId })?.label ?? '剧情起点已不存在',
    };
  }
  const kind = options.flowStart ?? 'launch';
  const details = {
    launch: '先执行启动流程，再显示标题。可开始游戏或读取本机试玩存档。',
    title: '本次直接显示标题，可开始游戏或读取本机试玩存档。',
    newGame: '跳过片头和标题，从「新游戏」沿连线进入剧情。本起点的试玩存档单独保存。',
  };
  return {
    kind,
    label: `从${previewFlowNames[kind]}预览`,
    detail: details[kind],
    storyEntry: entry?.name ?? '剧情起点已不存在',
  };
}

export function previewLocation(project: Project, position?: Pick<RuntimeEvent, 'nodeId' | 'lineId'>) {
  const node = project.nodes.find(item => item.id === position?.nodeId);
  if (!node) return;
  const index = node.kind === 'passage' && position?.lineId ? node.lines.findIndex(line => line.id === position.lineId) : -1;
  const line = node.kind === 'passage' && index >= 0 ? node.lines[index] : undefined;
  const speaker = line?.speakerId ? project.characters.find(character => character.id === line.speakerId)?.name : undefined;
  return {
    node, line, index,
    label: index < 0 ? node.name : `${node.name} · 第 ${index + 1} 行`,
    speaker: line ? line.silent ? '无对白演出' : speaker ?? (line.speakerId ? '未找到角色' : '旁白') : undefined,
    text: line && !line.silent ? line.text : node.kind === 'choice' || node.kind === 'interaction' ? node.prompt : undefined,
  };
}

export function pagePreviewOrigin(project: Project, pageId: string) {
  const pageName = project.ui.customPages.find(page => page.id === pageId)?.name
    ?? (pageId.startsWith('ui:') ? uiPageNames[pageId.slice(3) as UiComponent['page']] : undefined)
    ?? '页面已不存在';
  return {
    kind: 'page' as const,
    pageName,
    label: `从当前页面预览：${pageName}`,
    detail: '仅验证页面及其调用逻辑，不执行完整的启动、新游戏和剧情流程。',
  };
}
