import { effectiveUiTheme, type Project } from '../core/model';
import { requireProjectFormat, uiAnimationPresetProjectFormat } from '../core/project-format';
import { editableUiPages } from '../core/ui';
import { defaultConfirmationPageId, isConfirmationPage } from '../core/ui-confirmation';
import { resolveUiPageCancellation, type UiPageCancellation } from '../core/ui-page-cancellation';
import { Field } from './components';
import type { Commit } from './editor';

export function UiPageCancellationSettings({ project, pageId, commit }: { project: Project; pageId: string; commit: Commit }) {
  const { ui } = project;
  const builtin = pageId === defaultConfirmationPageId;
  const active = ui.instances?.find(instance => instance.id === ui.activeInstanceId);
  const invalidScheme = builtin && !!ui.activeInstanceId && !active;
  const ownPages = ui.activeInstanceId ? active?.pages : ui.pages;
  const custom = ui.customPages.find(page => page.id === pageId);
  const local = builtin ? ownPages?.messageBox?.cancellation : custom?.cancellation;
  const parent = builtin ? active ? { ...ui, activeInstanceId: active.baseUiId }
    : { ...ui, pages: { ...ui.pages, messageBox: { ...ui.pages?.messageBox, cancellation: undefined } } }
    : { ...ui, customPages: ui.customPages.map(page => page === custom ? { ...page, cancellation: undefined } : page) };
  const confirmation = isConfirmationPage(project, pageId);
  const defaultOpening = resolveUiPageCancellation(parent, pageId, { confirmation: false });
  const defaultConfirmation = confirmation ? resolveUiPageCancellation(parent, pageId, { confirmation: true }) : defaultOpening;
  const inherited = builtin && active ? effectiveUiTheme(parent).pages?.messageBox?.cancellation : undefined;
  const stateName = (enabled: boolean) => enabled ? '开启' : '关闭';
  const change = (key: keyof UiPageCancellation, value: string) => commit('页面取消方式', draft => {
    if (builtin && draft.ui.activeInstanceId && !draft.ui.instances?.some(instance => instance.id === draft.ui.activeInstanceId)) return;
    const pages = builtin ? editableUiPages(draft.ui) : undefined;
    const target = pages ? pages.messageBox ?? (value ? (pages.messageBox = {}) : undefined) : draft.ui.customPages.find(page => page.id === pageId);
    if (!target) return;
    const next = { ...target.cancellation };
    if (value) next[key] = value === 'on'; else delete next[key];
    if (Object.keys(next).length) {
      target.cancellation = next;
      requireProjectFormat(draft, uiAnimationPresetProjectFormat);
    } else {
      delete target.cancellation;
      if (pages && !Object.keys(target).length) delete pages.messageBox;
    }
  }, { separate: true });
  const field = (key: keyof UiPageCancellation, label: string, note?: string) => {
    const legacyGlobal = key === 'escape' ? ui.confirmation?.cancelOnEscape !== undefined && custom?.opening?.closeOnEscape !== false : ui.confirmation?.cancelOnBackdrop !== undefined;
    const source = inherited?.[key] !== undefined ? '上级方案' : confirmation && legacyGlobal ? '旧全局设置' : key === 'escape' && custom ? '默认打开方式' : '系统默认';
    const mixed = !!custom && defaultOpening[key] !== defaultConfirmation[key];
    const help = mixed ? `普通打开：${stateName(defaultOpening[key])}；作为确认框：${stateName(defaultConfirmation[key])}（${source}）。` : `沿用${source}：${stateName(defaultConfirmation[key])}。`;
    return <Field label={label} layout="stacked" hint={help + (note ?? '')}>
      <select aria-label={label} disabled={invalidScheme} title={help} value={local?.[key] === undefined ? '' : local[key] ? 'on' : 'off'} onChange={event => change(key, event.target.value)}>
        <option value="">沿用默认 · {mixed ? '因调用而异' : stateName(defaultConfirmation[key])}</option><option value="on">开启</option><option value="off">关闭</option>
      </select>
    </Field>;
  };
  return <div className="compact-parameter-grid" data-ui-page-cancellation>
    {field('escape', 'ESC / 右键取消')}
    {field('backdrop', '点击遮罩取消', '仅在遮罩没有自己的点击交互时生效。')}
  </div>;
}
