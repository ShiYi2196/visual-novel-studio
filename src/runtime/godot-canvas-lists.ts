import type { GodotCanvasPageRequest } from '../core/godot-canvas';
import type { Project, UiComponent, VariableValue } from '../core/model';
import { galleryEntries } from '../core/gallery';
import { gameListData } from '../core/game-data';
import { uiChoicePreviewRecords, uiCollectionSampleRecords, uiHistoryRepeatRecords, uiSystemRepeatPreviewRecords, type UiRepeatPreviewRecord } from '../core/ui-repeat-preview';
import { prepareAudioList } from './godot-audio-collection';
import { chapterEntries, chapterList } from './godot-chapter-select';
import { godotChoiceList } from './godot-choice';
import { prepareRecordList } from './godot-record-list';
import type { projectGodotPage } from './godot-ui-page';
import type { GodotMediaRequest } from './godot-visuals';

type Preview = NonNullable<GodotCanvasPageRequest['preview']>;

export function sampleRecords(project: Project, row: UiComponent, variables: Record<string, VariableValue>, preview: Preview): UiRepeatPreviewRecord[] {
  const { source, limit } = row.repeat!;
  const records = source === 'history' ? uiHistoryRepeatRecords(project, {}).slice(limit ? -limit : 0)
    : source === 'choices' ? uiChoicePreviewRecords(project, variables)
    : uiSystemRepeatPreviewRecords(project, row, 0, { saveMode: preview.saveMode ?? 'save', filled: preview.filled ?? false, values: variables });
  if (records.length) return records;
  // 作品还没有选项或画廊素材时，保留一行可编辑的设计示例。
  return [{ key: 'sample', enabled: true, values: Object.fromEntries(gameListData(source).map(item => [item.key, item.sample])) }];
}

export function canvasCollection(project: Project, view: ReturnType<typeof projectGodotPage>, component: UiComponent,
  position: NonNullable<ReturnType<typeof view.placement>>, variables: Record<string, VariableValue>, preview: Preview, requireMedia: GodotMediaRequest) {
  const { id, kind } = component;
  if (kind === 'choiceList') {
    const choices = uiChoicePreviewRecords(project, variables);
    const labels = choices.length ? choices.map(record => record.values.choiceText) : ['一起继续前行', '留在这里'];
    const appearance = godotChoiceList(project, component, position.frame, view, requireMedia);
    return { list: { id, ...position, ...appearance }, labels };
  }
  const list = { id, ...position, style: { opacity: component.style?.opacity ?? 1 } };
  if (kind === 'musicTrackList' || kind === 'voiceCollection') {
    const { row, pageSize } = prepareAudioList(project, component, position.frame, view, requireMedia);
    const favoritesOnly = !!component.list?.favoritesOnly;
    // 试听记录只保留资源本身，玩家已经收藏的历史语音快照不属于设计样例。
    const entries = row.collection.entries.filter(entry => entry.id === entry.assetId);
    const count = pageSize ? Math.max(1, Math.ceil(entries.length / pageSize)) : 1;
    const records = entries.slice(0, pageSize).map(({ id, caption }) => ({ id, values: {}, enabled: true, selected: false,
      name: component.list?.voiceSingleLine ? caption.replace(/[\r\n]/g, ' ').trim() : caption,
      favorite: favoritesOnly, canFavorite: true, removing: favoritesOnly }));
    return { list, row, records, count, favoritesOnly };
  }
  if (kind === 'chapterList') {
    const { row, pageSize, bindings } = chapterList(project, component, position.frame, view, requireMedia);
    return { list: { ...list, bindings }, row, chapters: { pageSize, entries: chapterEntries(project), entryId: project.entryId,
      lockUnread: !!component.list?.lockUnread, showProgress: !!component.list?.showProgress } };
  }
  const saveMode = kind === 'saveSlots' ? preview.saveMode ?? 'save' : undefined;
  const { row, pageSize, slotPageCount, fixedAutoSlot } = prepareRecordList(project, component, position.frame, view, requireMedia, saveMode);
  const records = kind === 'historyList' ? uiHistoryRepeatRecords(project, {})
    : uiCollectionSampleRecords(project, component, saveMode ? 'saveSlots' : 'galleryEntries', pageSize!, 0,
      { saveMode, filled: preview.filled ?? false, values: variables });
  for (const record of records) if (record.thumbnailAssetId) requireMedia(record.thumbnailAssetId, 'image');
  const samples = fixedAutoSlot ? [{ ...records[0], automatic: true, enabled: !!records[0]?.saveSample }, ...records] : records;
  const count = kind === 'galleryGrid' ? Math.max(1, Math.ceil(galleryEntries(project, component).length / pageSize!)) : slotPageCount ?? 1;
  return { list, row, records: samples, count };
}
