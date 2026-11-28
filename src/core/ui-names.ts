import type { UiComponent, UiTheme } from './model';
import { playerPreferenceKeys, playerPreferences } from './preferences';
import { builtinUiPages } from './ui-page-catalog';
import { uiComponentCatalog, uiComponentKinds, uiContentBindings } from './ui-component-catalog';

export const uiPageNames = { ...Object.fromEntries(Object.entries(builtinUiPages).map(([id, definition]) => [id, definition.name])), custom: '自定义页面' } as Record<UiComponent['page'], string>;
export function availableUiPages(theme: UiTheme) {
  return Object.entries(uiPageNames).filter(([page]) => !theme.disabledPages?.includes(page as UiComponent['page']));
}
export const componentNames = Object.fromEntries(uiComponentKinds.map(kind => [kind, uiComponentCatalog[kind].name])) as Record<UiComponent['kind'], string>;
export const uiStageDisplayName = '演出显示';
export const preferenceNames = Object.fromEntries(playerPreferenceKeys.map(key => [key, playerPreferences[key].name])) as Record<NonNullable<UiComponent['preference']>, string>;
export const bindingNames = Object.fromEntries(Object.entries(uiContentBindings).map(([binding, entry]) => [binding, entry.name])) as Record<NonNullable<UiComponent['binding']>, string>;
export function componentKindName(component: UiComponent) { return component.pageAudio ? '页面音乐' : component.dialogueIndicator ? '对白继续提示' : component.pageSound ? '页面交互音效' : component.stageDisplay ? uiStageDisplayName : componentNames[component.kind]; }
export function uiInstalledComponentType(component: UiComponent) { return component.objectId && component.kind === 'button' ? '点击交互' : componentKindName(component); }
export function componentName(component: UiComponent) { return component.name || (component.objectRoot ? '空对象' : component.stageDisplay ? uiStageDisplayName : component.binding ? bindingNames[component.binding] : component.kind === 'preference' && component.preference ? component.text || preferenceNames[component.preference] : component.text || componentKindName(component)); }

export function uiButtonAccessibleName(button: UiComponent, attachedTitle?: string, ownerName?: string) {
  const name = button.name?.trim();
  return (!button.skin?.hideText && button.text.trim()) || attachedTitle?.trim() || (button.objectId && ownerName?.trim()) || (name !== '点击交互' && name) || button.text.trim() || (button.action && actionName(button.action)) || componentNames.button;
}

export function actionName(action: NonNullable<UiComponent['action']>) { return { start: '开始游戏', load: '读取存档', preferences: '设置', gallery: '画廊', music: '音乐', quit: '退出游戏', save: '保存', history: '历史记录', advanceDialogue: '继续当前对白', auto: '自动播放', skip: '跳过', return: '返回', mainMenu: '返回标题', rollback: '回退', window: '窗口', fullscreen: '全屏', mute: '全部静音', skipSeen: '已读文本', skipAll: '全部文本', transitions: '跳过转场', pause: '暂停菜单', chapterSelect: '章节选择', voiceCollection: '语音收藏', flowchart: '剧情流程图', staff: '制作人员', blueprint: '执行蓝图', hideInterface: '隐藏界面', musicPrevious: '播放上一首', musicNext: '播放下一首', musicPlayPause: '音乐播放/暂停', musicStop: '停止播放', musicLoop: '循环播放', musicShuffle: '随机播放', setPlayerPreference: '设置玩家选项', resetPreferences: '恢复初始设置', voiceSettings: '角色音量', confirmYes: '确定', confirmNo: '取消', minigameSuccess: '结束小游戏：成功', minigameFailure: '结束小游戏：失败', minigameCancel: '结束小游戏：取消' }[action]; }
