import type { Project, UiComponent } from './model';
import { uiActionAvailable, uiActionHostProblem } from './ui-availability';
import { storedUiPagesInUse } from './ui-page-authoring-visibility';
import { isOptionalUiPanel, optionalUiPanels } from './ui-page-catalog';
import { pageSystemRoles } from './ui-system-presenters';

type Action = NonNullable<UiComponent['action']>;
const groups = ['游戏与导航', '打开界面', '剧情播放', '显示与设置', '音乐播放', '自定义逻辑', '弹窗结果', '玩法结果'] as const;
type Group = typeof groups[number];
interface ActionInfo { name: string; group: Group; description: string }

/** Authoring labels describe the existing action; saved IDs and player behavior stay unchanged. */
export const uiActionInfo = {
  start: { name: '开始新游戏', group: '游戏与导航', description: '恢复本局参数，执行初始化蓝图，再进入选定剧情；可沿用作品默认流程。' },
  return: { name: '返回上一层', group: '游戏与导航', description: '返回当前菜单的上一层；在标题页会回到标题菜单。' },
  mainMenu: { name: '返回标题', group: '游戏与导航', description: '离开当前剧情，返回标题菜单。' },
  quit: { name: '退出游戏', group: '游戏与导航', description: '询问玩家是否退出，确认后关闭游戏。' },
  save: { name: '打开存档界面', group: '打开界面', description: '保存游戏进度：打开存档界面，由玩家选择位置；不会直接覆盖存档。' },
  load: { name: '打开读档界面', group: '打开界面', description: '打开读档界面，由玩家选择要读取的存档。' },
  preferences: { name: '打开设置界面', group: '打开界面', description: '打开游戏设置，供玩家调整音量、文字速度等选项。' },
  pause: { name: '打开暂停菜单', group: '打开界面', description: '暂停当前剧情，玩家选择「继续游戏」后从原处继续。' },
  history: { name: '打开对白历史', group: '打开界面', description: '查看当前周目的对白记录。' },
  gallery: { name: '打开画廊', group: '打开界面', description: '查看已解锁的图片和图鉴分组。' },
  music: { name: '打开音乐鉴赏', group: '打开界面', description: '打开音乐列表，由玩家选择曲目。' },
  voiceCollection: { name: '打开语音收藏', group: '打开界面', description: '查看和播放可用的剧情语音收藏。' },
  chapterSelect: { name: '打开章节选择', group: '打开界面', description: '显示章节列表，玩家选择章节后从该章的剧情入口开始。' },
  flowchart: { name: '打开剧情流程图', group: '打开界面', description: '打开玩家剧情图，查看路线和剧情进度。' },
  staff: { name: '打开制作人员名单', group: '打开界面', description: '显示作品的制作人员名单。' },
  voiceSettings: { name: '打开角色音量', group: '打开界面', description: '打开各角色的配音音量设置。' },
  advanceDialogue: { name: '继续当前对白', group: '剧情播放', description: '相当于玩家推进一次对白：逐字显示时先显示当前一段，再按一次才继续；不会开启自动播放。' },
  auto: { name: '切换自动播放', group: '剧情播放', description: '开启或关闭对白自动播放。' },
  skip: { name: '切换快进', group: '剧情播放', description: '按玩家设置的跳过范围开启或停止剧情快进。' },
  rollback: { name: '回退上一句', group: '剧情播放', description: '回到上一处允许回退的剧情位置。' },
  hideInterface: { name: '暂时隐藏界面', group: '剧情播放', description: '隐藏对白等界面，让玩家查看完整画面。' },
  window: { name: '切换到窗口模式', group: '显示与设置', description: '在桌面端将游戏切换为窗口显示。' },
  fullscreen: { name: '切换到全屏模式', group: '显示与设置', description: '在桌面端将游戏切换为全屏显示。' },
  mute: { name: '切换全部静音', group: '显示与设置', description: '在全部静音和恢复声音之间切换。' },
  skipSeen: { name: '快进只跳过已读', group: '显示与设置', description: '将快进范围设为已读文本；此动作本身不会开始快进。' },
  skipAll: { name: '快进可跳过未读', group: '显示与设置', description: '将快进范围设为全部文本；此动作本身不会开始快进。' },
  transitions: { name: '切换转场动画', group: '显示与设置', description: '在播放和跳过转场动画之间切换。' },
  resetPreferences: { name: '恢复玩家初始设置', group: '显示与设置', description: '询问玩家后，将游戏设置恢复到作品的初始值。' },
  musicPrevious: { name: '播放上一首', group: '音乐播放', description: '让音乐鉴赏播放器切换到上一首曲目。' },
  musicNext: { name: '播放下一首', group: '音乐播放', description: '让音乐鉴赏播放器切换到下一首曲目。' },
  musicPlayPause: { name: '音乐播放／暂停', group: '音乐播放', description: '切换音乐鉴赏播放器的播放和暂停状态。' },
  musicStop: { name: '停止音乐播放', group: '音乐播放', description: '停止音乐鉴赏播放器正在播放的曲目。' },
  musicLoop: { name: '切换循环播放', group: '音乐播放', description: '开启或关闭音乐鉴赏播放器的循环播放。' },
  musicShuffle: { name: '切换随机播放', group: '音乐播放', description: '开启或关闭音乐鉴赏播放器的随机播放。' },
  blueprint: { name: '执行蓝图', group: '自定义逻辑', description: '调用下方选定的蓝图。若要编写此控件自己的逻辑，可使用“点击时”事件。' },
  setPlayerPreference: { name: '设置玩家选项', group: '自定义逻辑', description: '将下方选定的音量、文字速度等玩家设置改为指定值。' },
  confirmYes: { name: '返回弹窗结果：确认', group: '弹窗结果', description: '等待关闭流程完成后返回确认结果，由调用方继续执行。' },
  confirmNo: { name: '返回弹窗结果：取消', group: '弹窗结果', description: '等待关闭流程完成后返回取消结果，由调用方处理取消。' },
  minigameSuccess: { name: '结束玩法：成功', group: '玩法结果', description: '结束当前玩法，并向剧情返回成功结果。' },
  minigameFailure: { name: '结束玩法：失败', group: '玩法结果', description: '结束当前玩法，并向剧情返回失败结果。' },
  minigameCancel: { name: '结束玩法：取消', group: '玩法结果', description: '结束当前玩法，并向剧情返回取消结果。' },
} satisfies Record<Action, ActionInfo>;

export function uiActionGroups(project: Project, component: UiComponent, pageId?: string) {
  const owner = pageId ?? (component.page === 'custom' ? project.ui.customPages.find(page => page.components.some(item => item.id === component.id))?.id : 'ui:' + component.page);
  const minigame = component.page === 'custom' && (project.minigames.some(game => game.uiPageId === owner) || component.action?.startsWith('minigame'));
  const panels = storedUiPagesInUse(project, optionalUiPanels.filter(role => uiActionAvailable(project.ui, role)));
  const roles = owner ? pageSystemRoles(project, owner) : [];
  const actions = (Object.keys(uiActionInfo) as Action[]).filter(action =>
    uiActionAvailable(project.ui, action)
    && (!isOptionalUiPanel(action) || component.action === action || panels.has(action))
    && (action !== 'pause' || roles.includes('say'))
    && (action !== 'chapterSelect' || roles.some(role => role === 'main' || role === 'say' || role === 'pause'))
    && (!action.startsWith('minigame') || minigame)
    && !uiActionHostProblem(action, component.page));
  return groups.map(name => ({ name, actions: actions.filter(action => uiActionInfo[action].group === name) })).filter(group => group.actions.length);
}
