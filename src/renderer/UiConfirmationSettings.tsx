import { MessagesSquare, Sparkles } from 'lucide-react';
import { effectiveUiTheme, type Project, type UiComponent } from '../core/model';
import { requireProjectFormat, uiConfirmationProjectFormat } from '../core/project-format';
import { editableUiPages } from '../core/ui';
import { confirmationPageOptions, confirmationPageProblem, defaultConfirmationPageId, systemConfirmationKeys, systemConfirmationNames, updateSystemConfirmationRoute, type SystemConfirmationKey, type UiConfirmation, type UiDialogMotion } from '../core/ui-confirmation';
import { uiComponentTargetLabels } from '../core/ui-component-targets';
import { Field } from './components';
import type { Commit } from './editor';
import { NumberInput } from './NumberInput';
import { UiPropertyGroup } from './UiPropertyGroup';
import './ui-confirmation-settings.css';

type Route = NonNullable<NonNullable<UiConfirmation['routes']>[SystemConfirmationKey]>;
const motionNames: Record<UiDialogMotion['preset'], string> = { none: '无', fade: '淡入淡出', scale: '中心缩放弹出', slide: '上浮滑入' };

function writeConfirmation(draft: Project, settings: UiConfirmation) {
  if (Object.keys(settings).length) {
    draft.ui.confirmation = settings;
    requireProjectFormat(draft, uiConfirmationProjectFormat);
  } else delete draft.ui.confirmation;
}

function writeRoute(draft: Project, key: SystemConfirmationKey, patch?: Partial<Route>) {
  writeConfirmation(draft, updateSystemConfirmationRoute(draft.ui.confirmation, key, patch));
}

export function UiSystemConfirmationSettings({ project, commit }: { project: Project; commit: Commit }) {
  const settings = project.ui.confirmation;
  const options = confirmationPageOptions(project).map(option => ({ ...option, problem: confirmationPageProblem(project, option.id, true) }));
  const switchCancel = (key: 'cancelOnEscape' | 'cancelOnBackdrop', enabled: boolean) => commit('弹窗取消方式', draft => {
    const next = { ...draft.ui.confirmation };
    if (enabled === (key === 'cancelOnEscape')) delete next[key]; else next[key] = enabled;
    writeConfirmation(draft, next);
  }, { separate: true });
  const configuredCount = systemConfirmationKeys.filter(key => settings?.routes?.[key] !== undefined).length;
  return <UiPropertyGroup title="系统确认项与提示语" icon={<MessagesSquare size={15} />} summary={configuredCount ? `${configuredCount} 项已设置` : '沿用系统规则'} searchKeywords={[...Object.values(systemConfirmationNames), 'ESC 右键取消', '点击遮罩取消']}>
    <div className="ui-confirmation-settings" data-ui-system-confirmation>
      {systemConfirmationKeys.map(key => {
        const route = settings?.routes?.[key], name = systemConfirmationNames[key], enabled = route?.enabled !== false;
        const target = route?.pageId ?? defaultConfirmationPageId, selected = options.find(option => option.id === target);
        const problem = selected ? selected.problem : '原确认框页面已删除或不再是叠加弹窗，请重新选择。';
        const update = (patch?: Partial<Route>, separate = true) => commit(name + '确认设置', draft => writeRoute(draft, key, patch), { separate });
        return <details className="ui-confirmation-route" data-confirm-route={key} key={key}>
          <summary><span>{name}</span><small title={enabled ? selected?.name ?? problem : undefined}>{!route ? '沿用系统' : enabled ? !selected || selected.problem ? '待修复' : target === defaultConfirmationPageId ? '系统默认' : selected.name : '不询问'}</small></summary>
          <div className="ui-confirmation-route-fields">
            <label className="ui-page-check" title={!enabled && problem || undefined}><input type="checkbox" aria-label={`${name}前询问`} ref={element => { if (element) element.indeterminate = !route; }} checked={!!route && enabled} disabled={!enabled && !!problem} onChange={event => update({ enabled: event.target.checked })} />执行前询问</label>
            {!route && <p className="ui-page-help">目前沿用系统原有规则{key === 'loadSave' ? '：标题读档直接进入，游戏中读档会询问' : ''}；明确开启后，相关场景都会询问。</p>}
            {(enabled || problem) && <>
              <Field label="确认框页面" layout="stacked"><select aria-label={`${name}确认框页面`} value={target} onChange={event => update({ pageId: event.target.value })}>
                {!selected && <option value={target} disabled>原确认框页面不可用</option>}
                {options.map(option => <option key={option.id} value={option.id} disabled={!!option.problem} title={option.problem}>{option.name}{option.problem && `（${option.problem}）`}</option>)}
              </select></Field>
              {problem && <p role="alert" className="blueprint-member-error">{problem}</p>}
              {enabled && <Field label="提示文字" layout="stacked"><textarea aria-label={`${name}提示文字`} rows={2} maxLength={4096} placeholder="留空使用系统提示" value={route?.message ?? ''} onChange={event => update({ message: event.target.value }, false)} /></Field>}
            </>}
            {route && <button type="button" className="text-button" onClick={() => update()}>恢复系统默认</button>}
          </div>
        </details>;
      })}
      <fieldset className="ui-confirmation-cancel"><legend>所有确认框的取消方式</legend>
        <label className="ui-page-check"><input aria-label="ESC / 右键取消" type="checkbox" checked={settings?.cancelOnEscape ?? true} onChange={event => switchCancel('cancelOnEscape', event.target.checked)} />ESC / 右键取消</label>
        <label className="ui-page-check" title="仅在遮罩没有自己的点击交互时生效"><input aria-label="点击遮罩取消" type="checkbox" checked={settings?.cancelOnBackdrop ?? false} onChange={event => switchCancel('cancelOnBackdrop', event.target.checked)} />点击遮罩取消</label>
      </fieldset>
    </div>
  </UiPropertyGroup>;
}

export function UiConfirmationMotionSettings({ project, pageId, components, motion, commit }: {
  project: Project; pageId: string; components: readonly UiComponent[]; motion?: UiDialogMotion; commit: Commit;
}) {
  const builtin = pageId === defaultConfirmationPageId;
  const inherited = builtin && project.ui.activeInstanceId ? effectiveUiTheme({ ...project.ui, activeInstanceId: project.ui.instances?.find(instance => instance.id === project.ui.activeInstanceId)?.baseUiId }).pages?.messageBox?.dialogMotion : undefined;
  const local = builtin ? (project.ui.activeInstanceId ? project.ui.instances?.find(instance => instance.id === project.ui.activeInstanceId)?.pages : project.ui.pages)?.messageBox?.dialogMotion : motion;
  const preset = motion?.preset ?? 'none', duration = motion?.duration ?? .2;
  const set = (next?: UiDialogMotion) => commit('弹窗进出场动效', draft => {
    const custom = draft.ui.customPages.find(page => page.id === pageId);
    if (!builtin && !custom) return;
    const target = custom ?? (editableUiPages(draft.ui).messageBox ??= {});
    if (next && (next.preset !== 'none' || inherited?.preset && inherited.preset !== 'none')) {
      target.dialogMotion = next;
      requireProjectFormat(draft, uiConfirmationProjectFormat);
    } else delete target.dialogMotion;
  });
  const objects = uiComponentTargetLabels(components.filter(component => component.objectRoot), { showKind: false });
  return <UiPropertyGroup title="弹窗进出场动效" icon={<Sparkles size={15} />} summary={motionNames[preset]} searchKeywords={['弹窗窗口', '动画', '动效预设', '动画时长', ...Object.values(motionNames)]}>
    <div className="ui-confirmation-settings" data-ui-dialog-motion>
      <Field label="动效预设"><select aria-label="弹窗动效预设" value={preset} onChange={event => set({ ...motion, preset: event.target.value as UiDialogMotion['preset'], duration })}>
        {Object.entries(motionNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select></Field>
      {preset !== 'none' && <>
        <Field label="时长（秒）" hint="进入和退出各使用此时长；确认或取消后，退出动画结束才执行后续操作。"><NumberInput aria-label="弹窗动效时长" value={duration} min={0} max={10} step={.05} onChange={event => set({ ...motion, preset, duration: event.target.valueAsNumber })} /></Field>
        <Field label="弹窗窗口" layout="stacked" hint="选择一起运动的窗口对象及其子对象；独立的全屏遮罩不随窗口移动。"><select aria-label="动效窗口对象" value={motion?.windowId ?? ''} onChange={event => set({ preset, duration, ...(event.target.value ? { windowId: event.target.value } : {}) })}>
          <option value="">自动选择窗口</option>
          {motion?.windowId && !objects.some(item => item.component.id === motion.windowId) && <option value={motion.windowId} disabled>原窗口不在本页</option>}
          {objects.map(({ component, label }) => <option key={component.id} value={component.id}>{label}</option>)}
        </select></Field>
        <p className="ui-page-help">页面「显示时」的自定义动画仍会播放。</p>
      </>}
      {builtin && project.ui.activeInstanceId && local && <button type="button" className="text-button" onClick={() => set(undefined)}>恢复上级动效</button>}
    </div>
  </UiPropertyGroup>;
}
