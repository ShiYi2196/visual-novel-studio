import type { Project, UiComponent } from './model';
import type { DataTable } from './data-table';
import { tableControlNames } from './ui-table-repeat';
import { uiClickComponentHasOwnAppearance } from './ui-click-component';
import { uiComponentCatalog } from './ui-component-catalog';
import { uiComponentHasRegion } from './ui-component-region';
import { uiControllerPageOutput } from './ui-controller-page-ports';
import { uiInspectorStyleSection } from './ui-inspector-appearance';
import { uiInspectorCollection } from './ui-inspector-collection';
import { uiInspectorContentFields, uiInspectorContentSummary, uiInspectorContentTitle, uiInspectorIsInput, uiInspectorSourceSummary, uiInspectorUsesTextSection } from './ui-inspector-content';
import { uiInspectorControlEvents, uiInspectorInteractionSummary } from './ui-inspector-interaction';
import type { UiInspectorSearchChildren } from './ui-inspector-session';
import { uiInstalledComponentType } from './ui-names';
import { uiPropertyApplies, type UiProperty } from './ui-properties';
import { uiHasInteractionSounds } from './ui-sound';
import { isUiStageDisplayActive } from './ui-stage-display';

export type UiInspectorEditor = 'region' | 'content' | 'text-style' | 'image-icons' | 'appearance' | 'input-appearance'
  | 'collection-content' | 'collection-layout' | 'collection-parts' | 'collection-interaction'
  | 'interaction' | 'visibility' | 'opacity' | 'audio' | 'stage' | 'indicator' | 'flow' | 'container';

export interface UiInspectorSection {
  id: string;
  group: 'region' | 'content' | 'appearance' | 'interaction' | 'collection-layout' | 'visibility';
  title: string;
  summary?: string;
  inline?: boolean;
  defaultOpen?: boolean;
  searchChildren?: UiInspectorSearchChildren;
  editors: UiInspectorEditor[];
  keywords?: readonly string[];
}

interface UiInspectorMemberContext {
  table?: DataTable;
  pageId?: string;
  peers?: readonly UiComponent[];
  display?: UiComponent;
  source?: string;
  driven?: readonly UiProperty[];
  visibilitySource?: string;
}

function memberSummary(project: Project, component: UiComponent, context: UiInspectorMemberContext) {
  const display = context.display ?? component;
  if (component.tableControl) return tableControlNames[component.tableControl.role];
  if (component.tableFieldId) {
    const column = context.table?.structure.columns.find(item => item.id === component.tableFieldId);
    return column ? context.table?.name + ' · ' + column.name : '重复行字段已失效';
  }
  const { stageDisplay, audioSource, dialogueIndicator } = component;
  if (stageDisplay) {
    const source = stageDisplay.source === 'story' ? '当前剧情' : isUiStageDisplayActive(display) ? '原接线' : '尚未关联';
    return source + ' · ' + (stageDisplay.fit === 'contain' ? '完整显示' : '填充裁切');
  }
  if (audioSource) return audioSource.assetId ? project.assets.find(item => item.id === audioSource.assetId)?.name ?? '已选音频' : '未选音频';
  if (dialogueIndicator) {
    if (dialogueIndicator.parameterId) return project.variables.find(parameter => parameter.id === dialogueIndicator.parameterId)?.name ?? '图片参数已丢失';
    return dialogueIndicator.assetId ? project.assets.find(item => item.id === dialogueIndicator.assetId)?.name ?? '已选图标' : '未设图标';
  }
  if (uiInspectorIsInput(component) && !display.parameterId && !display.preference && !uiControllerPageOutput(display)) return '尚未关联';
  if (component.kind === 'button') {
    const action = context.source ?? uiInspectorInteractionSummary(project, display, context.pageId, false);
    return component.confirmBeforeClick ? action + ' · 二次确认' : action;
  }
  if (component.kind === 'panel') return '不绘制外观';
  return context.source ?? uiInspectorContentSummary(project, display);
}

function visibilitySection(project: Project, component: UiComponent, source?: string): UiInspectorSection | undefined {
  if (component.objectRoot) return;
  const editors: UiInspectorEditor[] = [];
  const opacity = uiPropertyApplies(component, 'opacity', project);
  if (opacity) editors.push('opacity');
  if (!source && uiPropertyApplies(component, 'visible', project)) editors.push('visibility');
  if (!editors.length) return;
  const visible = source ?? uiInspectorSourceSummary(project, component, 'visible')
    ?? (component.visible === false ? '默认隐藏' : component.visibleWhen ? '按条件显示' : '始终显示');
  const alpha = uiInspectorSourceSummary(project, component, 'opacity') ?? Math.round((component.style?.opacity ?? 1) * 100) + '%';
  return {
    id: 'visibility', group: 'visibility', title: opacity ? '显示与透明度' : '显示',
    summary: opacity ? visible + ' · ' + alpha : visible, editors,
  };
}

export function uiInspectorMemberDescription(project: Project, component: UiComponent, context: UiInspectorMemberContext = {}) {
  const sections: UiInspectorSection[] = [];
  const collection = uiInspectorCollection(project, component);
  const fields = uiInspectorContentFields(project, component, context.driven, context.peers);
  const summary = collection ? context.source ?? collection.layoutSummary : memberSummary(project, component, context);
  const click = component.kind === 'button';
  const visual = uiClickComponentHasOwnAppearance(component);
  const input = uiInspectorIsInput(component);
  const style = visual && uiInspectorStyleSection(project, component);
  const type = uiInstalledComponentType(component);
  if (uiComponentHasRegion(component)) sections.push({ id: 'region', group: 'region', title: '组件区域', inline: true, editors: ['region'] });
  const special = component.audioSource ? 'audio' : component.stageDisplay ? 'stage' : component.dialogueIndicator ? 'indicator'
    : component.kind === 'flowchart' ? 'flow' : component.kind === 'panel' ? 'container' : undefined;
  if (special) {
    sections.push({ id: special, group: 'content', title: type, summary, inline: true, editors: [special] });
    if (uiHasInteractionSounds(component)) sections.push({ id: 'interaction', group: 'interaction', title: '声音反馈', editors: ['interaction'] });
  } else if (collection) {
    sections.push(
      { id: 'collection-content', group: 'content', title: uiInspectorContentTitle(component) ?? type, summary: collection.source, defaultOpen: true, editors: ['collection-content'], keywords: collection.contentLabels },
      { id: 'collection-layout', group: 'collection-layout', title: '列表排列', summary: collection.layoutSummary, editors: ['collection-layout'], keywords: collection.layoutLabels },
      { id: 'collection-appearance', group: 'appearance', title: style ? style.title : '条目部件', summary: collection.parts.length + ' 个部件', editors: ['collection-parts'] },
      { id: 'collection-common', group: 'appearance', title: '条目默认外观', summary: '文字、底图与颜色', editors: ['appearance'], keywords: ['列表共用基础值', '整个控件外观', '条目背景颜色', '条目普通背景颜色'] },
    );
    const editors: UiInspectorEditor[] = [];
    if (collection.interaction.length) editors.push('collection-interaction');
    if (uiHasInteractionSounds(component)) editors.push('interaction');
    if (editors.length) sections.push({ id: 'collection-interaction', group: 'interaction', title: '列表交互', summary: collection.interactionSummary, editors, keywords: collection.interactionLabels });
  } else {
    if (!click) {
      const editors: UiInspectorEditor[] = ['content'];
      if (fields.imageMode === 'image') editors.push('image-icons');
      if (uiInspectorUsesTextSection(component)) editors.push('text-style');
      const tableField = component.tableFieldId || context.table && (component.kind === 'text' || fields.imageMode === 'image');
      sections.push({ id: 'content', group: 'content', title: uiInspectorContentTitle(component) ?? type, summary, inline: true, editors,
        keywords: tableField ? ['数据表', '重复行字段', '绑定字段', context.table?.name ?? ''] : undefined });
    }
    if (style) {
      sections.push({
        id: click ? 'legacy-appearance' : 'appearance', group: 'appearance', title: style.title,
        inline: input || style.owner === 'content', editors: [input ? 'input-appearance' : 'appearance'],
        searchChildren: click || input ? 'all' : 'title',
      });
    }
    if (click || input) {
      sections.push({ id: 'interaction', group: 'interaction', title: click ? '点击交互' : '交互', summary: click ? summary : undefined, inline: true, editors: ['interaction'] });
    } else if (uiComponentCatalog[component.kind].events.length && fields.imageMode !== 'color') {
      const events = uiInspectorControlEvents(project, component, context.pageId);
      if (events.length) sections.push({ id: 'interaction', group: 'interaction', title: '控件事件', summary: events.length + ' 种触发时机', editors: ['interaction'] });
    }
  }
  const visibility = visual && visibilitySection(project, component, context.visibilitySource);
  if (visibility) sections.push(visibility);
  return { summary, sections, fields, collection, click, visual };
}

export type UiInspectorMemberDescription = ReturnType<typeof uiInspectorMemberDescription>;
