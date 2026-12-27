import { galleryLayout, type CollectionRect } from '../core/gallery-layout';
import type { Project, UiComponent, UiSkin } from '../core/model';
import { uiComponentFontSize, uiStateColor } from '../core/ui';
import { collectionComponentAtSize, collectionLayoutValues, collectionPixelRect, saveSlotLayout } from '../core/ui-collection-layout';
import { collectionTextStyle, type CollectionTextPart } from '../core/ui-collection-text';
import { systemRowPageSizeLimit } from '../core/ui-system-list-schema';
import { godotDeleteConfirmation } from './godot-confirmation-delete';
import type { Frame } from './godot-ui-frame';
import { godotUiSkin, type GodotUiLayer, type projectGodotPage } from './godot-ui-page';
import type { GodotMediaRequest } from './godot-visuals';

type RecordLayer = GodotUiLayer & {
  fitCaption?: boolean;
  when?: 'empty' | 'content' | 'thumbnail' | 'placeholder' | 'action' | 'locked' | 'unlocked';
  field?: 'number' | 'label' | 'chapter' | 'caption' | 'date' | 'title';
  overlay?: boolean;
};

function localFrame(rect: CollectionRect): Frame {
  const { width, height } = rect;
  return { width, height, matrix: [1, 0, 0, 1, rect.x, rect.y], clip: { x: 0, y: 0, width, height } };
}

export function prepareRecordList(project: Project, original: UiComponent, frame: Frame, view: ReturnType<typeof projectGodotPage>,
  collect: GodotMediaRequest, mode?: 'save' | 'load') {
  const component = collectionComponentAtSize(project, original, frame);
  const { id, kind, list = {}, style = {} } = component;
  const { theme } = view;
  const fontSize = uiComponentFontSize(component, theme, project.width, project.height);
  const fontAssetId = style.fontAssetId ?? theme.fontAssetId;
  const textColor = style.textColor ?? theme.textColor;
  const textStyle = { fontAssetId, fontSize, textColor, align: 'center' as const };
  const skin = (value?: UiSkin) => value && { ...value, ...godotUiSkin(value, collect, {}) };
  const text = (part: CollectionTextPart) => {
    const appearance = collectionTextStyle(project, component, part);
    if (appearance.fontAssetId) collect(appearance.fontAssetId, 'font');
    return appearance;
  };
  const layers: RecordLayer[] = [];
  const base = { id, frame, layers, growth: [] as string[], growing: undefined, startsAtEnd: kind === 'historyList' };
  const itemSkin = skin(component.skin);
  if (kind === 'historyList') {
    const layout = collectionLayoutValues(project, component);
    const bar = list.historyScrollbar;
    if (bar?.trackId) collect(bar.trackId, 'image');
    const collection = { kind, skin: itemSkin, background: style.background, columns: list.historyLayout === 'columns',
      name: text('historyName'), dialogue: text('historyText'), padding: list.historyPaddingY ?? 12,
      nameWidth: list.historyNameWidth ?? 165, gap: layout.gapX, minHeight: list.historyRowHeight ?? list.voiceButtonSize ?? 49,
      bold: list.historyBold, letterSpacing: list.historyLetterSpacing, voiceSize: list.voiceButtonSize ?? 49,
      voiceSkin: skin(list.voiceReplaySkin), favoriteSkin: skin(list.voiceFavoriteSkin), sounds: view.sounds(component),
      rail: bar && { ...bar, thumb: skin(bar.thumb), rect: { x: bar.rect.x * frame.width, y: bar.rect.y * frame.height,
        width: bar.rect.width * frame.width, height: bar.rect.height * frame.height } } };
    return { row: { ...base, collection, width: frame.width, height: Math.max(1, collection.minHeight), gap: layout.gapY,
      scrollbar: !bar, buttonId: undefined }, pageSize: undefined, slotPageCount: undefined, fixedAutoSlot: undefined };
  }

  const saving = kind === 'saveSlots';
  const count = (list.columns ?? 3) * (list.rows ?? 2);
  const fixedAutoSlot = saving && !!list.fixedAutoSlot && count > 1;
  const pageSize = count - Number(fixedAutoSlot);
  if (saving && pageSize > systemRowPageSizeLimit) throw new Error('每页最多支持 ' + systemRowPageSizeLimit + ' 个手动槽位');
  if (!saving && count > 2048) throw new Error('画廊每页最多支持 2048 个格位');
  if (saving && (list.pageCount ?? 1) > 10000) throw new Error('存档页数超过 10000 页');
  if (saving && list.fixedAutoSlot && !fixedAutoSlot) view.warn(original, '只有一个格位，无法固定自动槽，将显示手动槽');
  const slotPageCount = saving ? list.pageCount ?? 6 : undefined;
  const save = saving ? saveSlotLayout(project, component) : undefined;
  const gallery = save ? undefined : galleryLayout(project, component, frame);
  const pixels = (rect: CollectionRect) => ({ x: rect.x * frame.width, y: rect.y * frame.height,
    width: rect.width * frame.width, height: rect.height * frame.height });
  const cells = save ? Array.from({ length: count }, (_, index) => ({
    x: save.gridLeft + index % save.columns * (save.cellWidth + save.gapX),
    y: save.gridTop + Math.floor(index / save.columns) * (save.cellHeight + save.gapY),
    width: save.cellWidth, height: save.cellHeight,
  })) : gallery!.cells.map(pixels);
  const { width, height } = cells[0];
  if (cells.some(cell => cell.x >= frame.width || cell.y >= frame.height || cell.x + cell.width <= 0 || cell.y + cell.height <= 0)) {
    throw new Error('网格存在完全超出显示区域的格位，请检查行列数、间距和分页位置');
  }
  const body = { x: 0, y: 0, width, height: save?.bodyHeight ?? height };
  const part = (rect: CollectionRect) => collectionPixelRect(rect, body.width, body.height);
  const navigation = { rect: save?.navigation ?? pixels(gallery!.navigation), skin: skin(list.pageSkin),
    text: text('navigation'), selectedColor: list.pageSelectedTextColor, bold: list.pageBold,
    gap: save?.navGap ?? list.pageGap ?? 8, width: save?.navWidth ?? list.pageButtonWidth,
    height: save?.navigation.height ?? list.pageButtonHeight, limit: saving ? slotPageCount : list.galleryPageButtonLimit ?? 9,
    arrows: saving && !fixedAutoSlot, background: style.background };
  if (navigation.rect.x >= frame.width || navigation.rect.y >= frame.height || navigation.rect.x + navigation.rect.width <= 0
    || navigation.rect.y + navigation.rect.height <= 0) view.warn(original, '的页码超出显示区域，可用 PageUp 和 PageDown 翻页');
  function deleteControl(layout: ReturnType<typeof saveSlotLayout>) {
    if (list.showDelete === false) return;
    const buttonWidth = Math.min(60, width);
    const buttonHeight = Math.min(layout.captionHeight, height - layout.bodyHeight);
    if (buttonHeight < 1) {
      view.warn(original, '的格位过矮，无法显示删除按钮');
      return;
    }
    try {
      const deleteConfirmation = godotDeleteConfirmation(project, collect);
      const deleteButton = { id: id + '/delete', kind: 'button', text: '删除', fitCaption: true, opacity: [],
        frame: localFrame({ x: width - buttonWidth, y: layout.bodyHeight, width: buttonWidth, height: buttonHeight }),
        style: { ...textStyle, fontSize: Math.min(18, fontSize), textColor: '#ffffff', background: '#77343e',
          hoverBackground: '#a83442', pressedBackground: '#612532', radius: 4 },
        button: { action: 'recordDelete', ...view.sounds(component) } };
      return { deleteButton, deleteConfirmation };
    } catch (error) {
      view.warn(original, `无法确认删除存档，已停用删除按钮：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const deletion = save && deleteControl(save);
  const collection = { kind, cells, navigation, fixedAutoSlot, ...(save && { showDelete: !!deletion, ...deletion }),
    automaticSkin: fixedAutoSlot ? skin(list.autoSlotSkin) : undefined,
    automaticAction: fixedAutoSlot ? skin(list.slotActionSkin) : undefined, story: list.captionMode === 'story',
    chapter: !!list.chapter, emptyImage: !!list.emptyAssetId, mode };
  const buttonId = id + '/activate';
  function layer(key: string, rect: CollectionRect, value: Partial<RecordLayer>) {
    layers.push({ id: id + '/' + key, kind: 'image', frame: localFrame(rect), opacity: [], owner: buttonId,
      style: { ...textStyle, imageFit: 'stretch' }, ...value });
  }
  function image(key: string, rect: CollectionRect, assetId: string, when?: RecordLayer['when']) {
    collect(assetId, 'image');
    layer(key, rect, { assetId, when });
  }
  const locked = () => {
    if (list.lockedAssetId) layer('locked', part(gallery!.locked), { assetId: list.lockedAssetId, when: 'locked',
      style: { ...textStyle, imageFit: list.lockedRect ? 'stretch' : 'contain' } });
    else layer('locked', part(gallery!.locked), { kind: 'text', text: '未解锁', when: 'locked', style: textStyle });
  };
  if (gallery && list.lockedRect && list.lockedAssetId) locked();
  const color = (state: 'idle' | 'hover' | 'pressed' | 'disabled') => {
    if (itemSkin?.idle || (gallery && state === 'disabled' && list.lockedRect && list.lockedAssetId)) return;
    return uiStateColor(component, state, theme.accent);
  };
  layer('activate', body, { kind: 'button', owner: undefined, states: itemSkin, borders: itemSkin?.borders, brightness: itemSkin?.brightness,
    style: { ...style, ...textStyle, opacity: 1, background: color('idle'), hoverBackground: color('hover'),
      pressedBackground: color('pressed'), disabledBackground: color('disabled'), imageFit: itemSkin?.fit ?? 'stretch' },
    button: { action: 'recordRow', disabled: false, tooltip: '', hideText: true, ...view.sounds(component) } });
  if (list.thumbnailFrame) image('frame', part(list.thumbnailFrame), list.thumbnailFrame.assetId, save ? 'content' : undefined);
  const thumbnailFit = list.thumbnailFit ?? (save ? 'stretch' : 'contain');
  const thumbnail = part(save?.thumbnail ?? gallery!.thumbnail);
  layer('thumbnail', thumbnail, { thumbnail: true, when: 'thumbnail', brightness: list.thumbnailBrightness,
    style: { ...textStyle, imageFit: thumbnailFit } });
  if (save) {
    if (!fixedAutoSlot) view.warn(original, '的自动和快速分组暂不支持分页，页码显示手动存档');
    if (list.emptyAssetId) image('empty', body, list.emptyAssetId, 'empty');
    layer('placeholder', thumbnail, { kind: 'text', field: 'label', when: 'placeholder',
      style: { ...textStyle, fontSize: 18, background: '#182227', textColor: '#ffffff' } });
    if (list.showLabels !== false) {
      for (const field of ['chapter', 'caption', 'date'] as const) {
        const rect = list[field];
        if (rect) layer(field, part(rect), { kind: 'text', field, when: 'content', style: text(field) });
      }
      const captionWidth = width - (deletion?.deleteButton.frame.width ?? 0);
      if (!list.caption && save.captionHeight > 0 && captionWidth > 0) {
        layer('footer', { x: 0, y: save.bodyHeight, width: captionWidth, height: save.captionHeight },
          { kind: 'text', field: 'caption', style: text('caption') });
      }
    }
    if (list.number) {
      const number = skin(list.numberSkin);
      layer('number', part(list.number), { kind: 'text', states: number, borders: number?.borders, brightness: number?.brightness,
        field: 'number', fitCaption: true, style: { ...text('number'), imageFit: number?.fit ?? 'stretch' } });
    }
    if (list.slotAction) {
      const action = skin(mode === 'save' ? list.slotSaveSkin ?? list.slotActionSkin : list.slotActionSkin);
      const rect = part(list.slotAction);
      layer('action', rect, { kind: 'text', when: 'action', states: action, borders: action?.borders, brightness: action?.brightness,
        text: action?.hideText ? '' : mode === 'save' ? '保存存档' : '读取存档', style: { ...textStyle, textColor: '#ffffff',
          fontSize: Math.max(1, Math.min(fontSize, rect.height - 8)), imageFit: action?.fit ?? 'stretch', background: action?.idle ? undefined : '#11121b' } });
    }
  } else {
    if (!list.lockedRect || !list.lockedAssetId) locked();
    layer('missing', thumbnail, { kind: 'text', text: '图片不可用', when: 'placeholder', style: textStyle });
    if (list.showLabels !== false) {
      const labelHeight = Math.min(height, fontSize + 12);
      layer('title', { x: 0, y: height - labelHeight, width, height: labelHeight },
        { kind: 'text', field: 'title', when: 'unlocked', style: textStyle });
    }
  }
  if (list.hoverOverlayId) {
    collect(list.hoverOverlayId, 'image');
    layer('overlay', body, { overlay: true, assetId: list.hoverOverlayId });
  }
  if (fontAssetId && layers.some(item => item.kind === 'text' && item.style.fontAssetId === fontAssetId)) collect(fontAssetId, 'font');
  return { row: { ...base, width, height, collection, buttonId, gap: 0, scrollbar: false, thumbnailFit },
    pageSize, slotPageCount, fixedAutoSlot };
}
