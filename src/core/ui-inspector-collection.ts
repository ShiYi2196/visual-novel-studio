import type { Project, UiComponent } from './model';
import { collectionInspectorPartKeywords, collectionInspectorPartName, collectionInspectorParts } from './ui-collection-inspector';
import { collectionComponentAtSize, collectionLayoutValues, collectionSupports, type CollectionLayoutField, type CollectionPart } from './ui-collection-layout';
import { uiInspectorChildQuery, uiInspectorSearchMatches } from './ui-inspector-session';
import { galleryEntries } from './gallery';
import { musicRoomEntries } from './music-preview';
import { storyVoiceEntries } from './story-menu';
import type { UiHierarchyRow } from './ui-hierarchy';
import { resolveUiLayout } from './ui-layout';
import { managedCollectionMount } from './ui-managed-collection-data';
import { uiHasInteractionSounds } from './ui-sound';
import { uiComponentCatalog } from './ui-component-catalog';

type List = NonNullable<UiComponent['list']>;
type ListField<Key extends keyof List> = {
  label: string;
  initial: NonNullable<List[Key]>;
  options?: Record<Extract<List[Key], string>, string>;
};

export const uiInspectorListFields = {
  showLabels: { label: '显示条目文字', initial: true },
  captionMode: { label: '存档文字内容', initial: 'time', options: { time: '保存时间', story: '章节和对白摘要' } },
  fixedAutoSlot: { label: '固定显示自动存档', initial: false },
  voiceCaptionMode: { label: '收藏文字内容', initial: 'speaker', options: { speaker: '姓名和对白摘要', text: '仅对白' } },
  voiceSingleLine: { label: '单行显示并省略长文本', initial: false },
  voiceOrder: { label: '收藏排列顺序', initial: 'source', options: { source: '资源顺序', favorites: '收藏先后顺序' } },
  showProgress: { label: '显示已读和当前位置', initial: true },
  showDelete: { label: '显示删除存档', initial: true },
  lockUnread: { label: '锁定未到达的剧情', initial: false },
  confirmJump: { label: '游戏中跳转前确认', initial: true },
  favoritesOnly: { label: '默认只看收藏', initial: false },
  showVoiceControls: { label: '显示筛选和停止按钮', initial: true },
  voiceRemoveConfirm: { label: '删除收藏前确认', initial: false },
  galleryFit: { label: '详情图片缩放', initial: 'contain', options: { contain: '完整显示', cover: '裁切铺满', stretch: '拉伸铺满' } },
  galleryEndAction: { label: '最后一张再点击', initial: 'close', options: { close: '返回图鉴', loop: '从第一张循环' } },
  galleryShowControls: { label: '详情显示翻页和关闭按钮', initial: true },
} satisfies { [Key in keyof List]?: ListField<Key> };

export type UiInspectorListField = keyof typeof uiInspectorListFields;

interface ListDefinition {
  source: string;
  detail?: string;
  content?: UiInspectorListField[];
  interaction?: UiInspectorListField[];
  manager?: { label: string; help: string; keywords: string[] };
  browsing?: string;
}

const definitions: Partial<Record<UiComponent['kind'], ListDefinition>> = {
  choiceList: { source: '当前剧情的选择分支', detail: '选项文字来自当前剧情的选择分支。' },
  saveSlots: { source: '玩家存档', detail: '由玩家保存的进度自动生成。', content: ['showLabels', 'captionMode', 'fixedAutoSlot'], interaction: ['showDelete'] },
  historyList: { source: '当前周目的对白历史', detail: '记录玩家当前周目已经显示的对白和语音。' },
  chapterList: { source: '章节目录', detail: '按工程中的章节生成可重玩的章节目录。', browsing: '章节列表浏览方式', content: ['showProgress'], interaction: ['lockUnread', 'confirmJump'] },
  galleryGrid: {
    source: '图鉴内容', content: ['showLabels'], interaction: ['galleryFit', 'galleryEndAction', 'galleryShowControls'],
    manager: { label: '管理图鉴内容', help: '选择图片、分组、分镜和解锁条件。缩略图与未解锁图片的外观在条目部件中设置。', keywords: ['图鉴内容来源', '图鉴分组', '手动选择图片'] },
  },
  musicTrackList: {
    source: '自动收集剧情配乐', browsing: '音乐列表浏览方式',
    manager: { label: '管理音乐曲目', help: '选择自动收集或手动曲目，并调整播放列表顺序。', keywords: ['自动收集剧情配乐', '手动选择曲目'] },
  },
  voiceCollection: {
    source: '全部剧情语音', browsing: '语音列表浏览方式', content: ['voiceCaptionMode', 'voiceSingleLine', 'voiceOrder'],
    interaction: ['favoritesOnly', 'showVoiceControls', 'voiceRemoveConfirm'],
    manager: { label: '管理语音范围', help: '选择允许出现在收藏列表中的剧情语音。', keywords: ['全部剧情语音', '限定语音素材'] },
  },
};

export function uiInspectorViewComponent(project: Project, component: UiComponent, peers: UiComponent[], rows?: readonly UiHierarchyRow[]) {
  if (!collectionSupports(component)) return component;
  const size = rows?.find(row => row.component.id === component.id)?.geometry ?? resolveUiLayout(peers, project).get(component.id);
  return collectionComponentAtSize(project, component, size);
}

function listFieldLabels(fields: readonly UiInspectorListField[]) {
  return fields.flatMap(key => {
    const field = uiInspectorListFields[key];
    return [key, field.label, ...('options' in field ? Object.values(field.options) : [])];
  });
}

function sourceSummary(project: Project, component: UiComponent, source: string) {
  const list = component.list;
  if (component.kind === 'chapterList') return project.chapters.length + ' 个章节';
  if (component.kind === 'musicTrackList' && list?.assetIds) return '手动选择 ' + list.assetIds.length + ' 首曲目';
  if (component.kind === 'voiceCollection' && list?.assetIds) return '限定 ' + list.assetIds.length + ' 个语音素材';
  if (component.kind === 'galleryGrid' && list?.galleryGroups) return list.galleryGroups.length + ' 组图鉴';
  if (component.kind === 'saveSlots') {
    const caption = uiInspectorListFields.captionMode;
    return list?.showLabels === false ? '隐藏条目文字' : caption.options[list?.captionMode ?? caption.initial];
  }
  return source;
}

function interactionSummary(component: UiComponent) {
  const list = component.list;
  switch (component.kind) {
    case 'saveSlots': return list?.showDelete === false ? '隐藏删除按钮' : '显示删除按钮';
    case 'galleryGrid': return uiInspectorListFields.galleryEndAction.options[list?.galleryEndAction ?? uiInspectorListFields.galleryEndAction.initial];
    case 'chapterList': return [list?.lockUnread ? '锁定未读' : '全部可选', list?.confirmJump === false ? '直接跳转' : '跳转前确认'].join(' · ');
    case 'voiceCollection': return list?.favoritesOnly ? '默认只看收藏' : '默认显示全部';
    default: return uiHasInteractionSounds(component) ? '声音反馈' : undefined;
  }
}

function listLayoutSummary(component: UiComponent, layout: ReturnType<typeof collectionLayoutValues>) {
  if (component.kind === 'historyList') return component.list?.historyLayout === 'columns' ? '姓名与对白分列' : '姓名在对白上方';
  if (layout.pagination === 'none') return '纵向间距 ' + Number(layout.gapY.toFixed(2)) + ' px';
  if (layout.pagination === 'optional' && !component.list?.rows) return layout.columns + ' 列 · 滚动列表';
  return '每页 ' + layout.columns + ' 列 × ' + layout.rows + ' 行';
}

export function uiInspectorCollection(project: Project, component: UiComponent) {
  if (!collectionSupports(component)) return;
  const definition: ListDefinition = definitions[component.kind] ?? { source: uiComponentCatalog[component.kind].name };
  const list = component.list;
  const managed = managedCollectionMount(project, component);
  const manager = managed ? undefined : definition.manager;
  const source = managed?.builtin?.list
    ? managed.builtin.list.items.length + ' 项 · 名单组件' + (managed.enabled === false ? '（已停用）' : '')
    : sourceSummary(project, component, definition.source);
  const content = definition.content ?? [];
  const interaction = definition.interaction ?? [];
  const parts = collectionInspectorParts(component);
  const layout = collectionLayoutValues(project, component);
  const layoutNames: Record<CollectionLayoutField, string> = {
    columns: '每行数量', rows: '每页行数', gapX: component.kind === 'historyList' ? '姓名／按钮间距' : '横向间距',
    gapY: '纵向间距', itemWidth: '条目宽度', itemHeight: '条目高度',
  };
  const layoutFields = layout.fields.filter(key => key !== 'itemWidth' && key !== 'itemHeight'
    && (key !== 'rows' || layout.pagination === 'fixed' || !!list?.rows));
  const sourceDetail = () => {
    if (managed) return source;
    if (component.kind === 'musicTrackList' && !list?.assetIds) return source + ' · ' + musicRoomEntries(project).length + ' 首';
    if (component.kind === 'galleryGrid') return galleryEntries(project, component).length + (list?.galleryGroups ? ' 组图鉴' : ' 张图片');
    if (component.kind === 'voiceCollection' && !list?.assetIds) return source + ' · ' + storyVoiceEntries(project).length + ' 条';
    return definition.detail ?? source;
  };
  return {
    manager, source, sourceDetail, content, interaction, parts, layout, layoutFields, layoutNames, browsing: definition.browsing,
    layoutSummary: listLayoutSummary(component, layout), interactionSummary: interactionSummary(component),
    contentLabels: [managed ? '名单组件' : definition.source, ...listFieldLabels(content), ...(manager ? [manager.label, ...manager.keywords] : []),
      ...(component.kind === 'choiceList' ? ['选项文字', '剧情选择分支'] : []),
      ...(component.kind === 'historyList' ? ['剧情语音'] : [])],
    layoutLabels: ['条目排列', '编辑条目尺寸与留白', ...layoutFields.map(key => layoutNames[key]),
      ...(definition.browsing ? [definition.browsing, '浏览方式', '滚动列表', '按页切换'] : []),
      ...(component.kind === 'saveSlots' ? ['手动存档页数'] : []),
      ...(component.kind === 'galleryGrid' ? ['画廊排列', '等距网格', '上下错列'] : []),
      ...(component.kind === 'galleryGrid' && list?.layout === 'staggered' ? ['隔行横移'] : []),
      ...(component.kind === 'historyList' ? ['历史条目排列', '姓名在对白上方', '姓名、语音按钮与对白分列'] : [])],
    interactionLabels: [...listFieldLabels(interaction), ...(list?.voiceRemoveConfirm && interaction.includes('voiceRemoveConfirm') ? ['删除收藏提示'] : [])],
  };
}

export type UiInspectorCollection = NonNullable<ReturnType<typeof uiInspectorCollection>>;

const partNavigationLabels = new Set(['列表排列', '列表设置', '返回列表设置', '条目默认外观', '沿用条目默认外观']);

function partFields(component: UiComponent, part: CollectionPart) {
  const name = collectionInspectorPartName(component, part);
  const keywords = collectionInspectorPartKeywords(component, part);
  const fields = (value: string) => value.split(/\s+/).filter(label => label && !partNavigationLabels.has(label));
  const layout = fields(keywords.layout);
  const appearance = fields(keywords.appearance);
  if (component.kind === 'historyList' && part === 'item') layout.push('历史行最小高度');
  if (component.kind === 'choiceList' && part === 'caption') appearance.push('选项文字对齐');
  return { part, name, layout, appearance: [...appearance, name + '样式'] };
}

export function uiInspectorPartLabels(component: UiComponent, collection: UiInspectorCollection) {
  const labels = ['编辑列表部件', '编辑条目部件'];
  for (const part of collection.parts) {
    const fields = partFields(component, part);
    labels.push(fields.name, ...fields.layout, ...fields.appearance);
  }
  return labels;
}

export function uiInspectorPartMatch(component: UiComponent, collection: UiInspectorCollection, query: string) {
  if (!query.trim()) return;
  const matches = collection.parts.map(part => partFields(component, part))
    .filter(({ name, layout, appearance }) => uiInspectorSearchMatches(query, [name, ...layout, ...appearance]));
  const exact = matches.find(({ name }) => name === query.trim());
  if (exact) return { part: exact.part, reveal: undefined };
  if (matches.length !== 1) return;
  const { part, name, layout, appearance } = matches[0];
  const field = uiInspectorChildQuery(query, [name]);
  const location = uiInspectorSearchMatches(field, layout);
  const style = uiInspectorSearchMatches(field, appearance);
  const reveal: 'layout' | 'appearance' | undefined = location === style ? undefined : location ? 'layout' : 'appearance';
  return { part, reveal };
}
