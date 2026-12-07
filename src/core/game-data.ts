/**
 * 游戏数据: what the running game itself knows, offered to pages and blueprints
 * through direct property sources and blueprint reads. These sources never
 * create author parameters. Existing parameters with a `source` still resolve
 * the same engine value; their `initial` is only a design sample.
 *
 * To offer another value: add its key to game-data-keys.ts, describe
 * it here, and return it from `vn_game_data` in runtime/game-data-runtime.ts.
 *
 * 数据列表: what the game keeps many of. A panel repeated for a list
 * (core/ui-repeat.ts) is shown once per record, and the values marked with that
 * `list` then describe the record of the row being drawn. To offer another
 * list: add its key to `gameListKeys`, describe it and its values here, and
 * return its records from `vn_game_list`.
 */
import { gameDataKeys, gameListKeys, makeId, type GameDataKey, type GameListKey, type Project, type Variable, type VariableValue } from './model';
import { requireProjectFormat, uiControllerReuseProjectFormat } from './project-format';
import { systemRowData } from './ui-system-list-schema';
import { isGlobalGameDataKey } from './game-data-keys';
import type { UiValueStack } from './ui-value-stack-schema';

export interface GameDataEntry {
  key: GameDataKey;
  name: string;
  type: 'number' | 'boolean' | 'string';
  /** Shown on the design canvas, where no game is running. */
  sample: VariableValue;
  description: string;
  /** Describes one record of this list instead of the game as a whole. */
  list?: GameListKey;
}

const described: Record<GameDataKey, Omit<GameDataEntry, 'key'>> = {
  speaker: { name: '当前说话人', type: 'string', sample: '说话人', description: '最近一句台词的角色名。旁白、纯演出或还没有台词时为空。' },
  hasSpeaker: { name: '有说话人', type: 'boolean', sample: true, description: '最近一句台词由角色说出时为开；旁白、纯演出或还没有台词时为关。' },
  dialogue: { name: '当前台词', type: 'string', sample: '这里是当前台词。', description: '最近一句台词的文字，不带逐字显示和局部样式。纯演出或还没有台词时为空。' },
  chapter: { name: '当前章节', type: 'string', sample: '第一章', description: '剧情所在章节的名称。' },
  scene: { name: '当前场景', type: 'string', sample: '场景', description: '剧情所在场景的名称。' },
  skipping: { name: '正在快进', type: 'boolean', sample: false, description: '玩家正在快进时为开。' },
  autoForward: { name: '自动播放中', type: 'boolean', sample: false, description: '玩家开启自动播放时为开。' },
  historySpeaker: { list: 'history', name: '记录的说话人', type: 'string', sample: '说话人', description: '这一条台词记录的角色名，旁白为空。' },
  historyHasSpeaker: { list: 'history', name: '记录有说话人', type: 'boolean', sample: true, description: '这一条台词记录由角色说出时为开，旁白为关。' },
  historyDialogue: { list: 'history', name: '记录的台词', type: 'string', sample: '这里是一条台词记录。', description: '这一条台词记录的文字，不带局部样式。' },
  choiceText: { list: 'choices', name: '本行选项文字', type: 'string', sample: '选择这一项', description: '这一行当前剧情选项的文字。相同文字的不同选项仍是不同记录。' },
  choiceEnabled: { list: 'choices', name: '本行选项可选', type: 'boolean', sample: true, description: '引擎允许选择这一项时为开；受回退规则限制时可能为关。' },
  choiceSelected: { list: 'choices', name: '本行选项已选中', type: 'boolean', sample: false, description: '固定回退时这一项是之前选择的选项，为开。' },
  saveSlotLabel: { list: 'saveSlots', name: '存档槽编号', type: 'string', sample: '01', description: '当前存档页内的槽位编号。' },
  saveSlotTime: { list: 'saveSlots', name: '存档时间', type: 'string', sample: '2026-11-26 12:00', description: '该槽的实际保存时间，空槽显示“空存档”。' },
  saveSlotEmpty: { list: 'saveSlots', name: '该存档槽为空', type: 'boolean', sample: false, description: '没有可读存档时为开，可用来显示空槽提示。' },
  saveSlotEnabled: { list: 'saveSlots', name: '该存档槽可操作', type: 'boolean', sample: true, description: '由原生保存或读取动作判断；读档空槽不可用。' },
  galleryTitle: { list: 'galleryEntries', name: '画廊条目名称', type: 'string', sample: '回忆插图', description: '已解锁时显示条目名称；否则显示“未解锁”。' },
  galleryLocked: { list: 'galleryEntries', name: '该画廊条目未解锁', type: 'boolean', sample: false, description: '没有任何可浏览图片时为开。' },
  galleryVariantCount: { list: 'galleryEntries', name: '可浏览图片数', type: 'number', sample: 1, description: '条目中已解锁的图片数，锁定时为 0。' },
};
const typeNames = { number: '数值', boolean: '开关', string: '文字' } as const;

/** Every value the game offers, in the order authors see them. */
export const gameData: readonly GameDataEntry[] = gameDataKeys.map(key => ({ key, ...described[key] }));
export function gameDataEntry(key: GameDataKey): GameDataEntry { return { key, ...described[key] }; }

export function gameDataCategory(key: GameDataKey): string {
  const entry = gameDataEntry(key);
  if (entry.list) return gameListEntry(entry.list).name;
  if (key === 'chapter' || key === 'scene') return '剧情位置';
  if (key === 'skipping' || key === 'autoForward') return '播放状态';
  return '当前对白';
}

export function gameDataGroups(entries: readonly GameDataEntry[] = gameData) {
  const groups = new Map<string, GameDataEntry[]>();
  for (const entry of entries) {
    const category = gameDataCategory(entry.key);
    const members = groups.get(category) ?? [];
    members.push(entry);
    groups.set(category, members);
  }
  return [...groups].map(([name, entries]) => ({ name, entries }));
}

export function gameDataStack(key: GameDataKey, text = false): UiValueStack {
  const entry = gameDataEntry(key);
  return { version: 1, type: text ? 'string' : entry.type, base: isGlobalGameDataKey(key) ? { kind: 'gameData', field: key } : { kind: 'row', field: key },
    ...(text && entry.type !== 'string' ? { modifiers: [{ id: 'game_data_text', kind: 'format', format: { version: 1 } }] } : {}) };
}

export interface GameListEntry {
  key: GameListKey;
  name: string;
  description: string;
  /** The row is made taller when the text showing this value needs more lines. */
  grows?: GameDataKey;
  action?: { id: 'activate'; name: string; description: string };
  startsAtEnd?: boolean;
  page?: 'choice' | 'save' | 'gallery';
  thumbnail?: boolean;
}
const lists: Record<GameListKey, Omit<GameListEntry, 'key'>> = {
  history: { name: '台词记录', description: '玩家这一周目已经看过的台词，从最早到最新，打开时停在最新一条。', grows: 'historyDialogue', startsAtEnd: true },
  choices: { name: '当前选项', page: 'choice', description: '系统选项页正在等待玩家选择的剧情选项，保持剧本顺序，打开时停在第一项。', grows: 'choiceText', action: { id: 'activate', name: '选择本行选项', description: '将这一行对应的真实选项交给剧情引擎，继续它的后续剧情。' } },
  saveSlots: { name: '存读档槽位', page: 'save', thumbnail: true, description: '逐槽组合编号、时间、游戏截图和空槽提示；保存及读取沿用游戏原生系统。', action: { id: 'activate', name: '保存或读取本行存档', description: '保存页写入当前手动或快速槽；读档页读取此槽。自动槽只读取。' } },
  galleryEntries: { name: '画廊条目', page: 'gallery', thumbnail: true, description: '逐项组合标题、图片和锁定提示；原生浏览器仅显示已解锁图片。', action: { id: 'activate', name: '打开本行画廊图片', description: '打开这条记录的已解锁图片；未解锁记录不可点击。' } },
};
/** Every list the game offers. */
export const gameLists: readonly GameListEntry[] = gameListKeys.map(key => ({ key, ...lists[key] }));
export function gameListEntry(key: GameListKey): GameListEntry { return { key, ...lists[key] }; }
/** What one record of the list offers to the controls of its row. */
export function gameListData(key: GameListKey): GameDataEntry[] { return gameData.filter(entry => entry.list === key); }

export function isGameData(variable: Pick<Variable, 'source'> | undefined): boolean { return !!variable?.source; }
/**
 * Whether a parameter suits a use anywhere that is not a row of a list: what
 * the game supplies cannot be written, and a record's value is only there for
 * the controls of its row. Pickers start from, and offer, parameters that suit.
 */
export function parameterSuits(variable: Pick<Variable, 'source'>, use: 'read' | 'write' = 'read'): boolean {
  return !variable.source || use === 'read' && !described[variable.source].list;
}
/** The work's parameter that reads this value, if it has one. */
export function gameDataParameter(project: Pick<Project, 'variables'>, key: GameDataKey): Variable | undefined {
  return project.variables.find(variable => variable.source === key);
}
/** The values this work reads; the game keeps track of nothing else. */
export function gameDataInUse(project: Pick<Project, 'variables'>): Set<GameDataKey> {
  return new Set(project.variables.flatMap(variable => variable.source ? [variable.source] : []));
}

/** One parameter per value: asking again returns the one the work already has. */
export function addGameDataParameter(project: Project, key: GameDataKey, setId?: string): string {
  if (systemRowData.some(source => source === key)) requireProjectFormat(project, uiControllerReuseProjectFormat);
  else if (gameDataEntry(key).list === 'choices') requireProjectFormat(project, 12);
  const existing = gameDataParameter(project, key);
  if (existing) return existing.id;
  const entry = gameDataEntry(key);
  let name = entry.name, suffix = 2;
  while (project.variables.some(variable => variable.name.trim() === name)) name = `${entry.name} ${suffix++}`;
  const variable: Variable = { id: makeId('var'), name, type: entry.type, initial: entry.sample, persistent: false, resetWithSettings: false, source: key, ...(setId ? { parameterSetId: setId } : {}) };
  project.variables.push(variable);
  return variable.id;
}

/** A game-data parameter the game could not serve as described. */
export function gameDataParameterProblem(variable: Variable): string | undefined {
  if (!variable.source) return;
  const entry = gameDataEntry(variable.source);
  if (variable.type !== entry.type) return `「${variable.name}」读取游戏数据「${entry.name}」，类型应为${typeNames[entry.type]}。请删除后重新添加这项游戏数据。`;
  if (typeof variable.initial !== entry.type) return `「${variable.name}」的示例值应为${typeNames[entry.type]}。`;
  if (variable.persistent) return `「${variable.name}」是游戏数据，由游戏提供，不能保存在本机。`;
}

/** Why a game-data parameter cannot be changed by what refers to it. */
export function gameDataWriteProblem(variable: Variable): string {
  return `「${variable.name}」是游戏数据，由游戏提供，只能读取，不能修改。`;
}
