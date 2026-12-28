import { useEffect } from 'react';
import { BookOpen, FastForward, Files, FolderOpen, MessagesSquare, Save, Scan, Undo2 } from 'lucide-react';
import type { PreviewReadingAction, PreviewReadingRequest, PreviewReadingState } from '../core/bridge';
import { readingActionVisible } from '../core/preview-reading';
import { canControlReading, previewReading, type PlaySessionState } from './PlaySession';

const tools = [
  { action: 'back', label: '回退', key: 'Backspace', icon: Undo2 },
  { action: 'history', label: '回顾', key: 'L', icon: MessagesSquare },
  { action: 'auto', label: '自动', key: 'A', icon: BookOpen },
  { action: 'skip', label: '快进', key: 'S', icon: FastForward },
  { action: 'save', label: '快存', key: 'F2', icon: Save },
  { action: 'load', label: '读快存', key: 'F3', icon: FolderOpen },
  { action: 'slots', label: '存读档', key: 'F4', icon: Files },
  { action: 'clean', label: '纯净模式', key: 'F8', icon: Scan },
] as const;

export const readingMenuNames = {
  startup: '启动流程', startupPage: '开场页面',
  title: '标题画面', ending: '游戏结束', gallery: '图片收藏', preferences: '游戏设置', voiceSettings: '角色音量', staff: '制作人员', pause: '暂停菜单', chapterSelect: '章节选择', flowchart: '剧情流程图', slots: '存读档', confirmation: '等待确认', uiWait: '按钮操作等待中',
} satisfies Record<NonNullable<PreviewReadingState['menu']>, string>;

function hint(action: PreviewReadingAction, reading: PreviewReadingState) {
  switch (action) {
    case 'back': return reading.canBack ? '回到上一个剧情位置' : '还没有可以回退的剧情';
    case 'history': return reading.reviewing ? '关闭对白回顾并继续剧情' : '暂停演出，查看本条路线已显示的对白';
    case 'auto': return !reading.canAuto ? '只能在对白时开启自动播放' : reading.mode === 'auto' ? '停止自动播放' : '文字与语音结束后自动翻页';
    case 'skip': return !reading.canSkip ? '只能快进已读对白' : reading.mode === 'skip' ? '停止快进' : '快进已读对白';
    case 'save': return !reading.canSave ? '可在对白、选择或点击互动时快存' : reading.canLoad ? '用当前进度覆盖快存' : '保存当前进度到本机';
    case 'load': return reading.canLoad ? '读取快存，替换当前进度' : '此起点没有可读取的快存';
    case 'slots': return reading.menu === 'slots' ? '关闭存读档' : reading.menu === 'title' ? '选择进度开始游戏' : '选择存档位置、读取进度或返回标题';
    case 'clean': return reading.clean ? '恢复画面内的操作提示' : '隐藏画面内的操作提示，保留对白';
  }
}

export function readingShortcut(event: Pick<KeyboardEvent, 'key' | 'repeat' | 'isComposing' | 'keyCode' | 'altKey' | 'ctrlKey' | 'shiftKey' | 'metaKey' | 'defaultPrevented'>, reviewing = false) {
  if (event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
  if (reviewing && event.key === 'Escape') return 'history';
  return tools.find(tool => tool.key.toUpperCase() === event.key.toUpperCase())?.action;
}

export function PreviewReadingControls({ state, onRequest }: {
  state: PlaySessionState; onRequest: (request: PreviewReadingRequest) => Promise<void>;
}) {
  const { sessionId } = state;
  const reading = previewReading(state);
  const embedded = state.options.mode === 'embedded';
  useEffect(() => {
    if (!embedded || !sessionId || !reading) return;
    const shortcut = (event: KeyboardEvent) => {
      const action = readingShortcut(event, reading.reviewing);
      if (!action || document.hidden || !readingActionVisible(reading, action)) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, [role="textbox"], [role="combobox"], [role="menu"], [role="dialog"], .play-debug-pane, .play-watch')
        || target !== document.body && target !== document.documentElement && !target.closest('.play-workspace'))) return;
      if (document.querySelector('dialog:modal, [aria-modal="true"]')) return;
      event.preventDefault();
      void onRequest({ sessionId, action });
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [embedded, reading, sessionId, onRequest]);
  if (!sessionId || !reading) return null;
  const paused = state.phase === 'paused' || state.debug?.phase === 'paused';
  const menu = reading.menu;
  return <div className="play-reading-controls" role="group" aria-label="阅读控制" data-menu={reading.menu}>
    {menu === 'confirmation' && <span>请在游戏画面中确认或取消</span>}
    {menu === 'uiWait' && <span>{paused ? '按钮操作已暂停' : readingMenuNames.uiWait} · 在游戏画面中按 Esc 取消</span>}
    {menu === 'startup' && <span>{paused ? '启动流程已暂停' : reading.canSkip ? '点击游戏画面或按空格跳过当前步骤' : '启动流程播放中'}</span>}
    {menu === 'startupPage' && <span>{paused ? '开场页面已暂停' : reading.canSkip ? '开场页面 · 按空格跳过当前页面' : readingMenuNames.startupPage}</span>}
    {menu && !['title', 'slots', 'confirmation', 'uiWait', 'startup', 'startupPage'].includes(menu) && <span>{readingMenuNames[menu]} · {menu === 'gallery' && '点击已解锁图片查看大图，'}按 Esc 返回{menu === 'ending' && '标题'}</span>}
    {tools.map(({ action, label, key, icon: Icon }) => {
      if (!readingActionVisible(reading, action)) return null;
      const caption = action === 'slots' && reading.menu === 'slots' ? '关闭存读档' : label;
      const pressed = action === 'slots' ? reading.menu === 'slots' : action === 'history' ? reading.reviewing : action === 'clean' ? reading.clean : action === 'auto' || action === 'skip' ? reading.mode === action : undefined;
      const detail = reading.reviewing ? action === 'history' ? hint(action, reading) : '请先关闭对白回顾'
        : paused && action !== 'clean' ? '试玩已暂停，按 F6 继续后可用' : hint(action, reading);
      const shortcut = key === 'Backspace' ? '退格' : key;
      return <button key={action} type="button" className="small-button" data-action={action} title={embedded ? `${detail}（${shortcut}）` : detail}
        aria-label={caption} aria-keyshortcuts={embedded ? key : undefined} aria-pressed={pressed} disabled={!canControlReading(state, action)}
        onClick={() => void onRequest({ sessionId, action })}>
        <Icon size={14} aria-hidden />{caption}{embedded && <kbd aria-hidden>{shortcut}</kbd>}
      </button>;
    })}
  </div>;
}
