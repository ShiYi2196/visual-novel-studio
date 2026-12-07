import { useMemo, useState, type ReactNode } from 'react';
import type { Project, UiValueStack } from '../core/model';
import { availableSystemConfirmationFields, confirmationMessageInputId, dataDialogActions, dataDialogInterface, dialogRoleActionId, systemConfirmationFields, systemConfirmationNames, type SystemConfirmationKey, type SystemConfirmationRoute } from '../core/ui-confirmation';
import { uiPageParameterDefault } from '../core/ui-page-interface';
import { previewUiValueStack } from '../core/ui-value-source';
import { Field } from './components';
import { UiValueSourceEditor, type UiValueSourceOption } from './UiValueSourceEditor';

interface Props { project: Project; operation: SystemConfirmationKey; pageId: string; route?: SystemConfirmationRoute; update(patch: Partial<SystemConfirmationRoute>): void }

function PopupArgumentRow({ name, state, parameterId, children }: { name: string; state: string; parameterId?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <details className="ui-popup-input" data-system-popup-input={parameterId} data-system-when={!parameterId || undefined} onToggle={event => { if (event.target === event.currentTarget) setOpen(event.currentTarget.open); }}>
    <summary><span>{name}</span><small>{state}</small></summary>{open && children}
  </details>;
}

export function UiConfirmationInputs({ project, operation, pageId, route, update }: Props) {
  const definition = dataDialogInterface(project, pageId), name = systemConfirmationNames[operation];
  const actions = dataDialogActions(project, pageId), implicit = dialogRoleActionId(project, pageId, 'accept');
  const accepted = actions.filter(action => action.id !== dialogRoleActionId(project, pageId, 'cancel')), fallback = accepted.find(action => action.id === implicit);
  const sample = useMemo(() => { const examples = { operation, message: '继续本次操作吗？', slot: '1-2', slotName: '2', slotPage: '1', slotIndex: 2, slotOccupied: true, slotTime: '12:30', slotTitle: '示例存档' }; return Object.fromEntries(availableSystemConfirmationFields(operation).map(key => [key, examples[key]])); }, [operation]);
  const options = useMemo(() => availableSystemConfirmationFields(operation).map((field): UiValueSourceOption => ({ atom: { kind: 'system', field }, label: systemConfirmationFields[field].name, type: systemConfirmationFields[field].type, defaultValue: sample[field] })), [operation, sample]);
  const preview = (stack: UiValueStack) => previewUiValueStack(project, stack, { system: sample });
  const setInput = (id: string, value?: UiValueStack) => {
    const inputs = { ...route?.inputs };
    if (value) inputs[id] = value; else delete inputs[id];
    update({ inputs: Object.keys(inputs).length ? inputs : undefined });
  };
  const stale = Object.keys(route?.inputs ?? {}).filter(id => !definition.inputs.some(parameter => parameter.id === id));
  return <details className="ui-confirmation-advanced" data-system-popup-arguments>
    <summary>放行结果与页面实参</summary>
    <div className="ui-confirmation-route-fields">
      <Field label="放行选项" layout="stacked"><select aria-label={`${name}放行选项`} value={route?.acceptActionId ?? ''} onChange={event => update({ acceptActionId: event.target.value || undefined })}>
        <option value="">{fallback ? `沿用确认角色 · ${fallback.label}` : '未指定确认角色，请选择'}</option>
        {route?.acceptActionId && !accepted.some(action => action.id === route.acceptActionId) && <option disabled value={route.acceptActionId}>原选项已移除或已改为取消</option>}
        {accepted.map(action => <option key={action.id} value={action.id}>{action.label}</option>)}
      </select></Field>
      <PopupArgumentRow name="询问条件" state={route?.when ? '已设置' : '始终询问'}>
        <UiValueSourceEditor project={project} options={options} label={`${name}询问条件`} type="boolean" staticValue={true} value={route?.when} inline preview={preview} onChange={when => update({ when })} />
      </PopupArgumentRow>
      {definition.inputs.map(parameter => {
        const mapped = route?.inputs?.[parameter.id], systemMessage = parameter.id === confirmationMessageInputId(project, pageId) && parameter.dataType === 'string';
        const state = mapped ? '已传入' : systemMessage ? '系统提示' : parameter.required && parameter.defaultValue === undefined ? '待填写' : '页面默认';
        return <PopupArgumentRow key={parameter.id} parameterId={parameter.id} name={parameter.name} state={state}>
          <UiValueSourceEditor project={project} options={options} type={parameter.dataType} label={`${name} · ${parameter.name}`} staticValue={systemMessage ? route?.message || '' : uiPageParameterDefault(parameter)} value={mapped} onChange={value => setInput(parameter.id, value)} inline preview={preview} />
        </PopupArgumentRow>;
      })}
      {stale.map(id => <div className="ui-popup-stale" key={id}><span>已失效的实参：{id}</span><button type="button" className="text-button" onClick={() => setInput(id)}>清除此实参</button></div>)}
    </div>
  </details>;
}
