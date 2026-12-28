import type { BlueprintValue, Project, UiComponent } from '../core/model';
import { gameRuntimeSlotId } from '../core/game-runtime';
import type { MusicControl } from '../core/music-preview';
import { validPlayerPreference } from '../core/preferences';
import { uiButtonShortcut } from '../core/ui-button-behavior-state';
import { isUiClickStepsMount } from '../core/ui-click-plan-structure';
import { uiClickHandlers } from '../core/ui-logic';
import { godotClickPlan, type GodotClickPlanRuntime } from './godot-ui-click-plan';
import { godotPageKey, type GodotUiEvents } from './godot-ui-events';
import { godotNewGame, type GodotNewGame } from './godot-new-game';
import type { GodotUiWarning } from './godot-ui-bindings';
import type { ClickOutputs, GodotClickValue } from './godot-ui-value';
import type { GodotPageStory } from './godot-page-story';
import type { GodotMediaRequest } from './godot-visuals';

export type GodotUiAction = 'start' | 'load' | 'gallery' | 'quit' | 'return' | 'close' | 'mainMenu' | 'auto' | 'skip' | 'history' | 'rollback'
  | 'hideInterface' | 'save' | 'preferences' | 'flowchart' | 'blueprint' | 'confirmYes' | 'confirmNo' | 'choiceRow' | 'recordRow'
  | 'music' | 'voiceCollection' | 'voiceSettings' | 'staff' | 'pause' | 'chapterSelect' | 'voiceSample' | 'voiceSampleStop' | MusicControl
  | 'previousPage' | 'nextPage' | 'tableControl' | 'resetPreferences' | 'setPlayerPreference' | 'unsupported' | `dialogResult:${string}`;

export type GodotConfirmation = { page: number; message: string; inputs: Record<string, BlueprintValue>; messageInputId?: string;
  resultOutputs?: ClickOutputs; resultSources?: Record<string, Record<string, GodotClickValue>> };
export type GodotUiHandlers = GodotUiEvents & {
  playStory?: GodotPageStory['click'];
  clickInputs?: Record<string, BlueprintValue>;
  confirm?: (call: NonNullable<UiComponent['confirmBeforeClick']>, sources?: Record<string, GodotClickValue>,
    answers?: ReadonlyMap<string, ClickOutputs[string][]>, dataDialog?: boolean) => GodotConfirmation;
};
export type GodotButtonAction = { action: GodotUiAction; beforeConfirmation?: number[]; events?: number[]; confirmation?: GodotConfirmation; clickPlan?: GodotClickPlanRuntime;
  newGame?: number;
  preferenceWrite?: { identity: string; value: string | boolean | number };
  triggers?: ReturnType<GodotUiEvents['buttonTriggers']> };

export function godotButtonShortcut(component: UiComponent, warn: GodotUiWarning) {
  const key = uiButtonShortcut(component);
  if (!key) return;
  const mapped = godotPageKey(key);
  if (mapped) return mapped;
  warn(component, '的快捷键无效或与播放器快捷键冲突');
}

export function godotButtonAction(project: Project, pageId: string, components: UiComponent[], warn: GodotUiWarning, requireMedia: GodotMediaRequest,
  events?: GodotUiHandlers, newGames?: GodotNewGame[], ending = false) {
  return (component: UiComponent, actions: ReadonlySet<GodotUiAction>, control?: GodotUiAction): GodotButtonAction => {
    const unsupported = (reason: string): GodotButtonAction => {
      warn(component, reason);
      return { action: 'unsupported' };
    };
    if (component.scriptBehaviors?.some(behavior => behavior.event === 'click' && behavior.enabled !== false && !isUiClickStepsMount(behavior))) {
      return unsupported('的点击脚本暂不执行');
    }
    try {
      const pending: GodotNewGame[] = [];
      const startGame = (options: NonNullable<UiComponent['newGame']>) => {
        if (!newGames || !actions.has('start')) throw new Error('请在标题或结束页使用新游戏选项');
        return newGames.length + pending.push(godotNewGame(project, options, ending)) - 1;
      };
      const plan = godotClickPlan(project, pageId, component, events, startGame);
      const source = plan ? plan.actions.find(item => item.action === 'start') ?? plan.actions[0] : component;
      const declared = (!plan && control || source?.action) as GodotUiAction | 'none' | undefined;
      const primary = declared === 'none' ? undefined : declared;
      if (plan?.actions.some(item => !actions.has(item.action as GodotUiAction))) return unsupported('的点击步骤包含当前页面不支持的操作');
      const handlers = uiClickHandlers(project, pageId, component.id, components).filter(handler => !plan || handler.source !== 'action');
      const prefix = plan?.confirmation ? handlers.length : 0;
      for (const graphId of plan?.graphs ?? []) handlers.push({ graphId, source: 'action' });
      const triggers = events?.buttonTriggers(pageId, component.id, reason => warn(component, reason));
      if (primary ? primary !== 'tableControl' && !actions.has(primary) && !(primary === 'blueprint' && component.blueprintId && handlers.length) : !handlers.length && !plan && !triggers) {
        return unsupported(primary ? '的按钮操作暂不支持' : '缺少点击事件或按钮操作');
      }
      const result: GodotButtonAction = { action: primary ?? 'blueprint' };
      if (!plan?.runtime && source?.newGame !== undefined) {
        if (source.action !== 'start') return unsupported('的新游戏选项只能用于开始游戏操作');
        result.newGame = startGame(source.newGame);
      }
      if (plan?.runtime && plan.actions.some(item => item.action === 'setPlayerPreference')) return unsupported('的设置操作需要单独使用固定值');
      if (primary === 'setPlayerPreference' && source) {
        const key = source.preference;
        const stack = source.kind === 'builtin' ? source.value : undefined;
        if (stack && (stack.base.kind !== 'literal' || stack.modifiers?.length)) return unsupported('的设置操作需要固定值');
        const value = stack?.base.kind === 'literal' ? stack.base.value : component.preferenceValue;
        if (!key || typeof value !== 'string' && typeof value !== 'boolean' && typeof value !== 'number' || !validPlayerPreference(key, value)) {
          return unsupported('需要有效的玩家设置和固定值');
        }
        const characterId = source.kind === 'builtin' ? source.characterId : component.preferenceCharacterId;
        result.preferenceWrite = { identity: gameRuntimeSlotId(key, characterId), value };
      }
      if (triggers) result.triggers = triggers;
      if (plan?.runtime) result.clickPlan = plan.runtime;
      if (plan?.confirmation && !plan.runtime) result.confirmation = plan.confirmation;
      const guard = component.confirmBeforeClick;
      if (guard) {
        if (!events?.confirm) return unsupported('的点击前确认无法执行，已停用操作');
        result.confirmation = events.confirm(guard);
      }
      if (handlers.length) {
        if (!events) return unsupported('的点击事件暂不执行');
        const indices = events.bind(pageId, handlers, 'click');
        if (prefix) result.beforeConfirmation = indices.slice(0, prefix);
        if (indices.length > prefix) result.events = indices.slice(prefix);
      }
      for (const id of plan?.sounds ?? []) requireMedia(id, 'audio');
      newGames?.push(...pending);
      return result;
    } catch (error) {
      return unsupported(`的点击操作已停用，${error instanceof Error ? error.message : String(error)}`);
    }
  };
}
