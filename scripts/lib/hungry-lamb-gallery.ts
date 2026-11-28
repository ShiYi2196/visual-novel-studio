import type { Project, UiComponent, UiSkin } from '../../src/core/model';
import { lambBounds, replaceLambPage } from './hungry-lamb-layout';
import type { HungryLambAssetLoader } from './hungry-lamb-source';

const bottomButtons = [
  { key: 'gallery', name: '画像鉴赏', action: 'gallery', left: 1317 },
  { key: 'music', name: '乐曲鉴赏', action: 'music', left: 1518 },
  { key: 'back', name: '返回', action: 'return', left: 1719 },
] as const;

function localRect(left: number, top: number, width: number, height: number, parentWidth: number, parentHeight: number) {
  return { x: left / parentWidth, y: top / parentHeight, width: width / parentWidth, height: height / parentHeight };
}

export async function applyHungryLambGallery(project: Project, load: HungryLambAssetLoader): Promise<void> {
  const sprite = async (name: string) => (await load('sprites', `Gallery/${name}.png`, 'ui')).id;
  const background = await sprite('extra_bg');
  const galleryTitle = await sprite('extra_title_gallery_1'), musicTitle = await sprite('extra_title_music_1');
  const clickSoundId = (await load('project', 'Assets/AudioClip/点击1.ogg', 'sound')).id;
  const hoverSoundId = (await load('project', 'Assets/AudioClip/鼠标滑动.ogg', 'sound')).id;
  const sounds = { clickSoundId, hoverSoundId };
  const darkText = '#000000', lightText = '#ffffff';
  const pageFont = (await load('project', 'Assets/Font/SourceHanSerifCN-Regular.otf', 'font')).id;
  const trackFont = (await load('project', 'Assets/Font/SourceHanSerifCN-Bold.otf', 'font')).id;
  const staffFont = (await load('project', 'Assets/Font/SourceHanSerifSC-SemiBold_1.otf', 'font')).id;
  const staffIdle = (await load('sprites', 'PlotAndDialogue/dialog_menu_explaintext_bg.png', 'ui')).id;
  const staffHover = (await load('sprites', 'PlotAndDialogue/dialog_menu_explaintext_highlight.png', 'ui')).id;
  const navButtons: (typeof bottomButtons[number] & { skin: UiSkin })[] = [];
  for (const button of bottomButtons) {
    const idle = await sprite(`extra_button_${button.key}_normal_1`), hover = await sprite(`extra_button_${button.key}_click_1`);
    navButtons.push({ ...button, skin: { idle, hover, pressed: hover, selected: hover, disabled: hover, fit: 'stretch', hideText: true } });
  }
  const pageHover = await sprite('extra_button_allbg_click');
  const pageSkin: UiSkin = { idle: await sprite('extra_button_allbg_normal'), hover: pageHover, pressed: pageHover, selected: await sprite('extra_button_allbg_confirm'), fit: 'stretch' };
  const pageAppearance = { pageButtonWidth: 84, pageButtonHeight: 67, pageGap: 0, pageTextColor: lightText, pageSelectedTextColor: lightText,
    pageFontAssetId: pageFont, pageFontSize: 40, pageBold: true };
  const galleryWidth = 4 * 401 + 3 * 42 + 155.41, galleryHeight = 998 - 322;
  const gallery: UiComponent = {
    id: 'hl_gallery_items', kind: 'galleryGrid', page: 'gallery', name: '本作品画像', text: '',
    ...lambBounds(24.99, 322, galleryWidth, galleryHeight), ...sounds,
    skin: { idle: await sprite('extra_data_gallery_bg'), fit: 'stretch' }, style: { background: '#00000000', textColor: darkText, fontAssetId: pageFont },
    list: { layout: 'staggered', columns: 4, rows: 2, itemWidth: 401, itemHeight: 226, gapX: 42, gapY: 52.66, staggerX: 155.41,
      assetIds: [], showLabels: false, thumbnailFit: 'stretch', thumbnail: localRect((401 - 376) / 2 - 4.1055, (226 - 184) / 2 + .9743, 376, 184, 401, 226),
      thumbnailBrightness: { idle: 128 / 255 * 1.5, hover: 1, pressed: 88 / 255 * 1.5, selected: 1, disabled: 1 },
      lockedAssetId: await sprite('extra_data_gallery_nodata_1'), galleryFit: 'contain', galleryEndAction: 'close', galleryShowControls: false,
      navigationRect: localRect(0, 895.56 - 322, 834.23, 102.44, galleryWidth, galleryHeight), ...pageAppearance, pageSkin: { ...pageSkin } },
  };
  const musicWidth = 1439.24, musicHeight = 1000 - 167.105;
  const trackSelected = await sprite('extra_data_music_button_confirm');
  const music: UiComponent = {
    id: 'hl_music_items', kind: 'musicTrackList', page: 'musicRoom', name: '本作品乐曲', text: '',
    ...lambBounds(341.86, 167.105, musicWidth, musicHeight), ...sounds,
    skin: { idle: await sprite('extra_data_music_button_normal'), hover: await sprite('extra_data_music_button_click'), pressed: trackSelected, selected: trackSelected,
      disabled: await sprite('extra_data_music_button_nodata'), fit: 'stretch' },
    style: { fontAssetId: trackFont, fontSize: 36, textColor: darkText, align: 'center', background: '#00000000' },
    list: { columns: 2, rows: 6, gapX: 106.1, gapY: 13.4, itemWidth: 632, itemHeight: 108.77,
      navigationRect: localRect(528.895 - 32 - 341.86, 966 - 33.5 - 167.105, 480, 67, musicWidth, musicHeight), ...pageAppearance, pageSkin: { ...pageSkin } },
  };
  for (const [page, prefix, title, tab, collection] of [
    ['gallery', 'hl_gallery', galleryTitle, 'gallery', gallery], ['musicRoom', 'hl_music', musicTitle, 'music', music],
  ] as const) {
    const titleText = tab === 'gallery' ? '画像鉴赏' : '乐曲鉴赏';
    replaceLambPage(project, page, { background: '#211f20', backgroundOpacity: 1 }, [
      { id: `${prefix}_background`, page, kind: 'image', name: '驻足回想背景', text: '', assetId: background, ...lambBounds(0, 0, 1920, 1080), style: { imageFit: 'stretch' } },
      { id: `${prefix}_title`, page, kind: 'image', name: `${titleText}题字`, text: titleText, assetId: title, ...lambBounds(0, 56, 475, 141), style: { imageFit: 'stretch' } },
      collection,
      { id: `${prefix}_staff`, page, kind: 'button', action: 'staff', name: '制作名单', text: '制作名单', ...lambBounds(1539, 119, 266, 46), layer: 1, ...sounds,
        style: { fontAssetId: staffFont, fontSize: 26, align: 'center', textColor: lightText }, skin: { idle: staffIdle, hover: staffHover, pressed: staffHover, selected: staffHover, fit: 'stretch' } },
      ...navButtons.map(({ key, name, action, left, skin }): UiComponent => ({ id: `${prefix}_${key}`, page, kind: 'button', name, text: name, action,
        ...lambBounds(left, 923, 201, 73), layer: 1, skin: { ...skin }, ...(key === tab ? { disabled: true } : {}), ...sounds })),
    ]);
  }
}
