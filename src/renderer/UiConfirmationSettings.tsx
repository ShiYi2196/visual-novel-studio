import { MessagesSquare } from 'lucide-react';
import { useState } from 'react';
import type { Project } from '../core/model';
import { requireProjectFormat, uiConfirmationProjectFormat, uiInteractionProjectFormat } from '../core/project-format';
import { confirmationPageOptions, confirmationPageProblem, dataDialogPageProblem, defaultConfirmationPageId, dialogRoleActionId, systemConfirmationKeys, systemConfirmationNames, updateSystemConfirmationRoute, type SystemConfirmationKey, type UiConfirmation } from '../core/ui-confirmation';
import { systemConfirmationRouteProblem } from '../core/ui-confirmation-validation';
import { Field } from './components';
import type { Commit } from './editor';
import { UiPropertyGroup } from './UiPropertyGroup';
import { UiConfirmationInputs } from './UiConfirmationInputs';
import './ui-confirmation-settings.css';

type Route = NonNullable<NonNullable<UiConfirmation['routes']>[SystemConfirmationKey]>;
function writeConfirmation(draft: Project, settings: UiConfirmation) {
  if (Object.keys(settings).length) {
    draft.ui.confirmation = settings;
    requireProjectFormat(draft, Object.values(settings.routes ?? {}).some(route => route?.when || route?.acceptActionId || Object.keys(route?.inputs ?? {}).length) ? uiInteractionProjectFormat : uiConfirmationProjectFormat);
  } else delete draft.ui.confirmation;
}

function writeRoute(draft: Project, key: SystemConfirmationKey, patch?: Partial<Route>) {
  writeConfirmation(draft, updateSystemConfirmationRoute(draft.ui.confirmation, key, patch));
}

export function UiSystemConfirmationSettings({ project, commit }: { project: Project; commit: Commit }) {
  const [switching, setSwitching] = useState<{ projectId: string; key: SystemConfirmationKey; from: string; to: string; previous: string }>();
  const settings = project.ui.confirmation;
  const options = confirmationPageOptions(project).map(option => {
    const version = project.ui.pageInterfaces?.[option.id]?.version;
    return { ...option, unavailable: version !== undefined && version !== 1 ? dataDialogPageProblem(project, option.id) : undefined };
  });
  const configuredCount = systemConfirmationKeys.filter(key => settings?.routes?.[key] !== undefined).length;
  return <UiPropertyGroup title="系统确认项与提示语" icon={<MessagesSquare size={15} />} summary={configuredCount ? `${configuredCount} 项已设置` : '沿用系统规则'} searchKeywords={Object.values(systemConfirmationNames)}>
    <div className="ui-confirmation-settings" data-ui-system-confirmation>
      {systemConfirmationKeys.map(key => {
        const route = settings?.routes?.[key], name = systemConfirmationNames[key], enabled = route?.enabled !== false;
        const target = route?.pageId ?? defaultConfirmationPageId, selected = options.find(option => option.id === target);
        const problem = selected ? systemConfirmationRouteProblem(project, key, route) : '原确认框页面已删除或不再是叠加弹窗，请重新选择。';
        const update = (patch?: Partial<Route>, separate = true) => { setSwitching(undefined); commit(name + '确认设置', draft => writeRoute(draft, key, patch), { separate }); };
        const switchPage = (pageId: string) => update({ pageId, inputs: undefined, acceptActionId: confirmationPageProblem(project, pageId) ? dialogRoleActionId(project, pageId, 'accept') : undefined });
        const pending = switching?.projectId === project.id && switching.key === key && switching.from === target && switching.previous === JSON.stringify(route) ? switching : undefined;
        return <details className="ui-confirmation-route" data-confirm-route={key} key={key}>
          <summary><span>{name}</span><small title={enabled ? problem ?? selected?.name : undefined}>{!route ? '沿用系统' : enabled ? !selected || problem ? '待修复' : target === defaultConfirmationPageId ? '系统默认' : selected.name : '不询问'}</small></summary>
          <div className="ui-confirmation-route-fields">
            <label className="ui-page-check" title={!enabled && problem || undefined}><input type="checkbox" aria-label={`${name}前询问`} ref={element => { if (element) element.indeterminate = !route; }} checked={!!route && enabled} disabled={!enabled && !!problem} onChange={event => update({ enabled: event.target.checked })} />执行前询问</label>
            {!route && <p className="ui-page-help">目前沿用系统原有规则{key === 'loadSave' ? '：标题读档直接进入，游戏中读档会询问' : ''}；明确开启后，相关场景都会询问。</p>}
            {(enabled || problem) && <>
              <Field label="确认框页面" layout="stacked"><select aria-label={`${name}确认框页面`} value={target} onChange={event => {
                const pageId = event.target.value;
                if (route?.acceptActionId || Object.keys(route?.inputs ?? {}).length) setSwitching({ projectId: project.id, key, from: target, to: pageId, previous: JSON.stringify(route) });
                else switchPage(pageId);
              }}>
                {!selected && <option value={target} disabled>原确认框页面不可用</option>}
                {options.map(option => <option key={option.id} value={option.id} disabled={!!option.unavailable} title={option.unavailable}>{option.name}</option>)}
              </select></Field>
              {pending && <div className="ui-popup-stale" role="alertdialog" aria-label="更换系统弹窗"><p>更换页面会清除本项的页面实参和放行选项。提示文字与询问条件保留。</p><button type="button" className="small-button" onClick={() => switchPage(pending.to)}>更换并清除</button><button type="button" className="text-button" onClick={() => setSwitching(undefined)}>保留原设置</button></div>}
              {problem && <p role="alert" className="blueprint-member-error">{problem}</p>}
              {enabled && <Field label="提示文字" layout="stacked"><textarea aria-label={`${name}提示文字`} rows={2} maxLength={4096} placeholder="留空使用系统提示" value={route?.message ?? ''} onChange={event => update({ message: event.target.value }, false)} /></Field>}
              {selected && <UiConfirmationInputs key={project.id + '/' + target} project={project} pageId={target} route={route} operation={key} update={update} />}
            </>}
            {route && <button type="button" className="text-button" onClick={() => update()}>恢复系统默认</button>}
          </div>
        </details>;
      })}
    </div>
  </UiPropertyGroup>;
}
