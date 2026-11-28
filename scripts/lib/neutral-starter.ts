import { createProject, type Project, type StoryLine, type UiComponent, type UiPageSettings } from '../../src/core/model';
import type { ExtensionMetadata, ExtensionSelection } from '../../src/core/extension-authoring';
import { extensionPageSlots } from '../../src/core/extension-state';
import { builtinUiPages, uiQuickButtons } from '../../src/core/ui-page-catalog';
import { bundledUiEditions } from './bundled-ui-editions';
import { migrateBundledUiObjects } from './bundled-ui-objects';

export const neutralPackageMetadata: ExtensionMetadata = {
  id: 'studio.neutral', name: '中性基础界面', version: bundledUiEditions['studio.neutral'].version, author: '叙事工坊',
  description: '深灰底、浅色正文的标题、对白和选项页面。各页可分别采用、编辑和恢复，台词、选项及系统操作使用作品原有内容。',
  license: '本包的原创布局和入门示例可在作品中使用、修改和分享。不含第三方图片、音频或字体文件；显示文字使用编辑器运行时已有的字体。',
};

export const neutralPackageSelection: ExtensionSelection = { pages: ['main', 'say', 'choice'], blueprints: [] };

const palette = { background: '#1D2229', panel: '#29313B', accent: '#849EB6', text: '#EDF0F4', muted: '#BBC5D0', hover: '#435568' };
type SystemAction = NonNullable<UiComponent['action']>;

function pageSettings(page: UiComponent['page']): UiPageSettings {
  return {
    layout: page === 'main' || page === 'say' || page === 'choice' ? 'custom' : 'native',
    appearance: { accent: palette.accent, textColor: palette.text, fontSize: 28, fontAssetId: '', hoverSoundId: '', clickSoundId: '' },
    ...(page === 'say' || page === 'choice' ? {} : { background: palette.background, backgroundOpacity: 1 }),
    ...(page === 'say' ? { showQuickMenu: false } : {}),
  };
}

function button(page: UiComponent['page'], action: SystemAction, text: string, x: number, y: number, width: number, height: number, fontSize = 22): UiComponent {
  return {
    id: `neutral_${page.toLowerCase()}_${action.toLowerCase()}`, page, kind: 'button', name: text, text, action,
    x, y, width, height, hoverSoundId: null, clickSoundId: null,
    style: {
      fontSize, textColor: palette.text, hoverTextColor: '#FFFFFF', selectedTextColor: '#FFFFFF', disabledTextColor: '#7F8996',
      background: palette.panel, hoverBackground: palette.hover, pressedBackground: '#344352', selectedBackground: palette.hover,
      disabledBackground: '#252B33', align: 'center',
    },
  };
}

function components(): UiComponent[] {
  const titleButtons: readonly [SystemAction, string][] = [['start', '开始游戏'], ['load', '读取存档'], ['preferences', '设置']];
  const titleLinks: readonly [SystemAction, string][] = [
    ['chapterSelect', '章节选择'], ['flowchart', '剧情图'], ['gallery', '画廊'], ['music', '音乐室'],
    ['voiceCollection', '语音收藏'], ['staff', '制作人员'], ['quit', '退出游戏'],
  ];
  return [
    { id: 'neutral_main_title', page: 'main', kind: 'text', name: '作品标题', text: '', binding: 'title',
      x: .12, y: .17, width: .76, height: .13, style: { fontSize: 46, textColor: palette.text, align: 'center' } },
    { id: 'neutral_main_caption', page: 'main', kind: 'text', name: '标题副文案', text: '故事从这里开始。',
      x: .2, y: .31, width: .6, height: .06, style: { fontSize: 22, textColor: palette.muted, align: 'center' } },
    ...titleButtons.map(([action, text], index) => button('main', action, text, .36, .43 + index * .09, .28, .073)),
    ...titleLinks.map(([action, text], index) => button('main', action, text, .10 + index * .116, .82, .104, .058, 18)),
    { id: 'neutral_say_panel', page: 'say', kind: 'image', name: '对白背景', text: '', layer: 0,
      x: .055, y: .655, width: .89, height: .27, style: { background: palette.background, opacity: .96, playerOpacity: true } },
    { id: 'neutral_say_speaker', page: 'say', kind: 'text', name: '说话人', text: '', binding: 'speaker', layer: 1,
      x: .085, y: .677, width: .83, height: .058, style: { fontSize: 24, textColor: palette.accent } },
    { id: 'neutral_say_dialogue', page: 'say', kind: 'text', name: '对白正文', text: '', binding: 'dialogue', layer: 2,
      x: .085, y: .747, width: .83, height: .145, style: { fontSize: 28, textColor: palette.text } },
    ...uiQuickButtons.map(([action, text], index) => button('say', action, text, .205 + index * .086, .945, .078, .037, 16)),
    { id: 'neutral_choice_panel', page: 'choice', kind: 'image', name: '选项背景', text: '', layer: 0,
      x: .225, y: .31, width: .55, height: .4, style: { background: palette.background, opacity: .96 } },
    { id: 'neutral_choice_items', page: 'choice', kind: 'choiceList', name: '剧情选项', text: '', layer: 1,
      x: .25, y: .35, width: .5, height: .32, hoverSoundId: null, clickSoundId: null,
      list: { itemHeight: 54, gapY: 12 },
      style: { fontSize: 24, textColor: palette.text, hoverTextColor: '#FFFFFF', background: palette.panel,
        hoverBackground: palette.hover, pressedBackground: '#344352', disabledBackground: '#252B33', disabledTextColor: '#7F8996', align: 'center' } },
  ];
}

export function neutralInterfaceProject(name = neutralPackageMetadata.name): Project {
  const project = createProject(name);
  Object.assign(project, {
    id: 'studio_neutral_interface', entryId: 'neutral_start',
    chapters: [{ id: 'neutral_chapter', name: '第一章' }],
    scenes: [{ id: 'neutral_scene', chapterId: 'neutral_chapter', name: '开场' }],
    nodes: [
      { kind: 'start', id: 'neutral_start', sceneId: 'neutral_scene', name: '开始', x: 40, y: 120, next: 'neutral_passage' },
      { kind: 'passage', id: 'neutral_passage', sceneId: 'neutral_scene', name: '第一段', x: 300, y: 120,
        lines: [{ id: 'neutral_blank_line', text: '', actions: [] }], next: 'neutral_end' },
      { kind: 'end', id: 'neutral_end', sceneId: 'neutral_scene', name: '返回标题界面', x: 580, y: 120 },
    ],
  });
  project.ui = {
    accent: palette.accent, background: palette.background, textColor: palette.text, fontSize: 28,
    dialogueHeight: .28, dialogueOpacity: .96, components: components(), customPages: [],
    pages: Object.fromEntries(extensionPageSlots.map(page => [page, pageSettings(page)])),
  };
  return migrateBundledUiObjects(project);
}

export function neutralStarterProject(): Project {
  const project = neutralInterfaceProject('中性入门 · 一封未寄出的信');
  project.id = 'studio_neutral_starter';
  project.chapters[0].name = '一封未寄出的信';
  project.scenes[0].name = '傍晚的邮局';
  project.characters = [{ id: 'neutral_clerk', name: '邮局职员', color: palette.accent, expressions: [] }];
  const line = (id: string, text: string, speakerId?: string): StoryLine => ({ id, text, ...(speakerId ? { speakerId } : {}), actions: [] });
  project.nodes = [
    { kind: 'start', id: 'neutral_start', sceneId: 'neutral_scene', name: '开始', x: 40, y: 240, next: 'neutral_opening' },
    { kind: 'passage', id: 'neutral_opening', sceneId: 'neutral_scene', name: '邮局将要关门', x: 300, y: 240,
      lines: [line('neutral_line_arrive', '傍晚的邮局只亮着一盏灯。我把写了三遍的信放在柜台上。'),
        line('neutral_line_clerk', '最后一班邮车还有五分钟。现在寄出吗？', 'neutral_clerk')], next: 'neutral_choice' },
    { kind: 'choice', id: 'neutral_choice', sceneId: 'neutral_scene', name: '决定信的去向', x: 580, y: 240, prompt: '',
      choices: [{ id: 'neutral_option_send', text: '寄出这封信', target: 'neutral_send' },
        { id: 'neutral_option_keep', text: '把信带回家', target: 'neutral_keep' }] },
    { kind: 'passage', id: 'neutral_send', sceneId: 'neutral_scene', name: '寄出的信', x: 870, y: 100,
      lines: [line('neutral_line_send', '邮戳轻轻落下。信封上的地址，忽然变成了一个可以抵达的地方。'),
        line('neutral_line_send_reply', '我不再修改那句问候，只希望它能赶上明天的早晨。')], next: 'neutral_closing' },
    { kind: 'passage', id: 'neutral_keep', sceneId: 'neutral_scene', name: '留下的信', x: 870, y: 390,
      lines: [line('neutral_line_keep', '我把信收回口袋。纸页仍有余温，像一句还没说出口的话。'),
        line('neutral_line_keep_reply', '明天我会再来。这一次，不用重写开头。')], next: 'neutral_closing' },
    { kind: 'passage', id: 'neutral_closing', sceneId: 'neutral_scene', name: '走出邮局', x: 1160, y: 240,
      lines: [line('neutral_line_close', '走出邮局时，街灯刚刚亮起。晚风翻过衣角，故事留在下一步里。')], next: 'neutral_end' },
    { kind: 'end', id: 'neutral_end', sceneId: 'neutral_scene', name: '返回标题界面', x: 1440, y: 240 },
  ];
  return project;
}

export const neutralNativePageNames = extensionPageSlots.filter(page => !neutralPackageSelection.pages.includes(page)).map(page => builtinUiPages[page].name);
