import type { Project, UiComponent } from '../../src/core/model';
import { lambBounds, replaceLambPage } from './hungry-lamb-layout';
import type { HungryLambAssetLoader } from './hungry-lamb-source';

const cardWidth = 432, cardHeight = 896, gridScale = .8;
const columns = 4, gridTop = 174;
const desktopSaveMax = 31, pageCount = (desktopSaveMax - 1) / (columns - 1);

function cardPart(left: number, top: number, width: number, height: number) {
  return { x: left / cardWidth, y: top / cardHeight, width: width / cardWidth, height: height / cardHeight };
}

export async function applyHungryLambSaves(project: Project, load: HungryLambAssetLoader): Promise<void> {
  const sprite = (name: string) => load('sprites', `${name}.png`, 'ui');
  const background = await sprite('SaveLoad/sl_bg');
  const saveTitle = await sprite('SaveLoad/sl_title_save_1');
  const loadTitle = await sprite('SaveLoad/sl_title_load_1');
  const card = await sprite('SaveLoad/sl_data_bg');
  const empty = await sprite('SaveLoad/sl_data_sub_nodata');
  const number = await sprite('SaveLoad/sl_data_sub_number_bg');
  const readAction = await sprite('SaveLoad/sl_data_sub_load_1');
  const pageIdle = await sprite('Gallery/extra_button_allbg_normal');
  const pageHover = await sprite('Gallery/extra_button_allbg_click');
  const pageSelected = await sprite('Gallery/extra_button_allbg_confirm');
  const backIdle = await sprite('Settings/sys_button_back_normal_1');
  const backHover = await sprite('Settings/sys_button_back_click_1');
  const regular = await load('project', 'Assets/Font/SourceHanSerifCN-Regular.otf', 'font');
  const bold = await load('project', 'Assets/Font/SourceHanSerifCN-Bold.otf', 'font');
  const cardClick = await load('project', 'Assets/AudioClip/点击1.ogg', 'sound');
  const backClick = await load('project', 'Assets/AudioClip/点击2.ogg', 'sound');
  const hover = await load('project', 'Assets/AudioClip/鼠标滑动.ogg', 'sound');

  const areaWidth = columns * Math.round(cardWidth * gridScale), areaHeight = 1080 - gridTop;
  const navWidth = pageCount * 36 + (pageCount - 1) * 2;
  const controls: UiComponent[] = [{
    id: 'hl_save_background', page: 'save', kind: 'image', name: '存读档底纹', text: '',
    ...lambBounds(0, 0, 1920, 1080), assetId: background.id, style: { imageFit: 'stretch' },
  }, {
    id: 'hl_save_slots', page: 'save', kind: 'saveSlots', name: '存读档书签与页码', text: '存档书签',
    ...lambBounds((1920 - areaWidth) / 2, gridTop, areaWidth, areaHeight),
    style: { fontAssetId: regular.id, fontSize: 18, textColor: '#141210' },
    skin: { idle: card.id, fit: 'stretch', brightness: { idle: 1, hover: .88, pressed: .58, disabled: .5 } },
    list: {
      columns, rows: 1, gapX: 0, gapY: 0, itemHeight: Math.round(cardHeight * gridScale),
      fixedAutoSlot: true, pageCount, navigation: 'bottom',
      navigationRect: { x: (areaWidth - navWidth) / 2 / areaWidth, y: (1010 - gridTop) / areaHeight, width: navWidth / areaWidth, height: 32 / areaHeight },
      pageSkin: { idle: pageIdle.id, hover: pageHover.id, pressed: pageHover.id, selected: pageSelected.id, fit: 'stretch' },
      pageTextColor: '#ffffff', pageSelectedTextColor: '#ffffff',
      showDelete: false, showLabels: true, emptyAssetId: empty.id, captionMode: 'story',
      date: cardPart(128.92, 11.5, 200, 22),
      thumbnail: cardPart(78.2323, 76.999, 228.1884, 128.47),
      chapter: cardPart(78.232, 205.465, 178.96, 46.93), caption: cardPart(78.232, 252.4, 301.37, 548.93),
      number: cardPart(54.3, 36.5, 81, 39), numberSkin: { idle: number.id, fit: 'stretch' },
      slotAction: cardPart(211.485, 806.535, 171, 53),
      slotActionSkin: { idle: readAction.id, fit: 'stretch', hideText: !!readAction.path },
      slotSaveSkin: { hideText: false },
      textStyles: {
        date: { fontSize: 14, textColor: '#e5dcc8', align: 'left' },
        chapter: { fontAssetId: bold.id, fontSize: 19, align: 'left' }, caption: { fontSize: 18, align: 'left' },
        number: { fontSize: 17, textColor: '#e5dcc8', align: 'center' }, navigation: { fontSize: 17, align: 'center' },
      },
    },
  }];
  for (const [mode, text, title] of [['save', '存档', saveTitle], ['load', '读档', loadTitle]] as const) controls.push({
    id: `hl_${mode}_title`, page: 'save', kind: 'image', name: `${text}页题字`, text, saveMode: mode,
    ...lambBounds(0, 0, 261, 287), assetId: title.id, style: { imageFit: 'stretch' },
  });
  controls.push({
    id: 'hl_save_back', page: 'save', kind: 'button', name: '返回上一页', text: '返回', action: 'return',
    ...lambBounds(1676, 925, 202, 82),
    skin: { idle: backIdle.id, hover: backHover.id, pressed: backHover.id, selected: backHover.id, fit: 'stretch', hideText: true },
    hoverSoundId: hover.id, clickSoundId: backClick.id,
  });
  replaceLambPage(project, 'save', { background: '#302e2d', backgroundOpacity: 1,
    appearance: { fontAssetId: regular.id, clickSoundId: cardClick.id, hoverSoundId: hover.id } }, controls);
}
