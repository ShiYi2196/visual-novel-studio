import { addGameDataParameter } from '../../src/core/game-data';
import { createProject, type Project, type UiComponent } from '../../src/core/model';
import { addUiRepeatContent } from '../../src/core/ui-repeat-authoring';
import { uiImageFixturePng } from './ui-image-fixture';

/** A line long enough to need several lines of text in the list. */
export const gameDataLongLine = '这一路上的事，说来话长。先是在城外歇了一夜，又在渡口等了半日的船，等到真正上路，天已经快黑了，谁也没有再提回头的话，只听见车轮压过石子路的声音。';

/** What the story says, in order: (speaker's name, words). */
export const gameDataLines: readonly (readonly [string, string])[] = [
  ['满穗', '我们走吧。'], ['', '天色将明。'], ['良', gameDataLongLine], ['满穗', '嗯。'],
];

const text = (id: string, name: string, more: Partial<UiComponent>): UiComponent => ({ id, name, kind: 'text', page: 'say', text: name, x: 0, y: 0, width: .3, height: .06, ...more });

/**
 * One small work for both checks of this batch:
 * - controls on the dialogue page that follow what the game offers (说话人、台词、章节…);
 * - two pages with a panel repeated for every 台词记录: one laid out freely, one stacked.
 */
export function createGameDataFixture(): Project {
  const project = createProject('游戏数据验收');
  project.id = 'game_data_fixture';
  project.characters.push({ id: 'hero', name: '满穗', color: '#ffd9a0', expressions: [] }, { id: 'liang', name: '良', color: '#a0c8ff', expressions: [] });
  project.assets.push({ id: 'qa_icon', name: '记录图标', kind: 'image', path: 'assets/qa-icon.png', width: 64, height: 32 });
  const passage = project.nodes.find(node => node.kind === 'passage');
  if (passage?.kind !== 'passage') throw new Error('The new project has no passage.');
  passage.lines = gameDataLines.map(([speaker, words], index) => ({ id: 'line_' + (index + 1), speakerId: speaker === '满穗' ? 'hero' : speaker === '良' ? 'liang' : undefined, text: words, actions: [] }));

  // Anything can show what the game is saying.
  const speaker = addGameDataParameter(project, 'speaker'), spoken = addGameDataParameter(project, 'hasSpeaker'), words = addGameDataParameter(project, 'dialogue');
  const chapter = addGameDataParameter(project, 'chapter'), scene = addGameDataParameter(project, 'scene');
  const follow = (parameterId: string) => ({ text: { mode: 'follow' as const, parameterId } });
  project.ui.components.push(
    text('qa_speaker', '说话人读数', { x: .03, y: .03, propertyControls: follow(speaker), visibleWhen: { kind: 'compare', variableId: spoken, operator: 'eq', value: true }, style: { background: '#203040', textColor: '#ffe7a8' } }),
    text('qa_words', '台词读数', { x: .03, y: .10, width: .94, propertyControls: follow(words), style: { background: '#203040', fontSize: 18 } }),
    text('qa_chapter', '章节读数', { x: .65, y: .03, width: .15, propertyControls: follow(chapter), style: { background: '#203040' } }),
    text('qa_scene', '小章节读数', { x: .82, y: .03, width: .15, propertyControls: follow(scene), style: { background: '#203040' } }),
  );

  // A list laid out freely: a picture, the name to the left, the words taking the rest.
  const free: UiComponent[] = [
    { id: 'log_title', name: '标题', kind: 'text', page: 'custom', text: '台词记录（自由排列）', x: .08, y: .03, width: .6, height: .07 },
    { id: 'log_area', name: '记录区域', kind: 'panel', page: 'custom', text: '', x: .08, y: .12, width: .84, height: .76, style: { background: '#1a262c' }, layout: { version: 1, paddingLeft: 14, paddingTop: 12, paddingRight: 14, paddingBottom: 12 } },
    { id: 'log_row', name: '一条记录', kind: 'panel', page: 'custom', parentId: 'log_area', childLayer: 'foreground', text: '', x: 0, y: 0, width: 1, height: .15, style: { background: '#33464f' },
      layout: { version: 1, paddingLeft: 10, paddingTop: 8, paddingRight: 10, paddingBottom: 8 }, repeat: { source: 'history', gap: 10 } },
  ];
  project.ui.customPages.push({ id: 'log_page', name: '台词记录（自由排列）', modal: true, background: '#0f1518', components: free });
  const [nameId, wordsId] = addUiRepeatContent(project, 'log_row');
  const name = free.find(component => component.id === nameId)!, line = free.find(component => component.id === wordsId)!;
  Object.assign(free.find(part => part.id === name.objectId)!, { x: .06, width: .15, visibleWhen: { kind: 'compare', variableId: addGameDataParameter(project, 'historyHasSpeaker'), operator: 'eq', value: true } });
  Object.assign(free.find(part => part.id === line.objectId)!, { x: .24, width: .76 });
  Object.assign(name, { id: 'log_name', style: { ...name.style, textColor: '#ffe7a8' } });
  line.id = 'log_words';
  free.push({ id: 'log_icon', name: '图标', kind: 'image', page: 'custom', parentId: 'log_row', childLayer: 'foreground', text: '', assetId: 'qa_icon', x: 0, y: 0, width: .05, height: .5 });

  // The same records stacked: name, words, then a bar that has to move down under long words.
  const history = (key: 'historySpeaker' | 'historyDialogue') => follow(addGameDataParameter(project, key));
  project.ui.customPages.push({ id: 'stack_page', name: '台词记录（纵向排列）', modal: true, background: '#0f1518', components: [
    { id: 'stack_area', name: '记录区域', kind: 'panel', page: 'custom', text: '', x: .2, y: .1, width: .6, height: .8, style: { background: '#1a262c' } },
    { id: 'stack_row', name: '一条记录', kind: 'panel', page: 'custom', parentId: 'stack_area', childLayer: 'foreground', text: '', x: 0, y: 0, width: 1, height: .2, style: { background: '#2c3a2c' },
      layout: { version: 1, flow: 'vertical', gap: 4, paddingLeft: 12, paddingTop: 6, paddingRight: 12, paddingBottom: 6 }, repeat: { source: 'history', gap: 6, limit: 6, scrollbar: true } },
    { id: 'stack_name', name: '名字', kind: 'text', page: 'custom', parentId: 'stack_row', childLayer: 'foreground', text: '说话人', x: 0, y: 0, width: 1, height: .3, style: { textColor: '#ffe7a8', fontSize: 20 }, propertyControls: history('historySpeaker') },
    { id: 'stack_words', name: '台词', kind: 'text', page: 'custom', parentId: 'stack_row', childLayer: 'foreground', text: '台词', x: 0, y: 0, width: 1, height: .4, propertyControls: history('historyDialogue') },
    { id: 'stack_bar', name: '分隔条', kind: 'progress', page: 'custom', parentId: 'stack_row', childLayer: 'foreground', text: '', value: 1, x: 0, y: 0, width: 1, height: .06 },
  ] });
  return project;
}

export { uiImageFixturePng as gameDataIconPng };
