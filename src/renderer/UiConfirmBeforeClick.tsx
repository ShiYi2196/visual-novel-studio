import { useRef, useState } from 'react';
import type { BlueprintValue, Project, UiComponent, UiPageParameter } from '../core/model';
import { requireProjectFormat, uiConfirmationProjectFormat } from '../core/project-format';
import { confirmationPageInterface, confirmationPageOptions, confirmationPageProblem, defaultConfirmationPageId } from '../core/ui-confirmation';
import { validUiPageParameterValue } from '../core/ui-page-interface';
import { isUiTransform } from '../core/ui-transform-value';
import { BlueprintValueInput } from './BlueprintValueInput';
import { Field } from './components';
import { NumberInput } from './NumberInput';
import { UiPropertyGroup } from './UiPropertyGroup';
import { UiTransformInput } from './UiTransformInput';
import type { EditUiComponent } from './editor';

function UiConfirmInput({ project, parameter, value, onChange, message = false }: {
  project: Project; parameter: UiPageParameter; value?: BlueprintValue; onChange: (value?: BlueprintValue) => void; message?: boolean;
}) {
  const { defaultValue, dataType, name } = parameter;
  const required = parameter.required && defaultValue === undefined;
  const invalid = value !== undefined && !validUiPageParameterValue(dataType, value);
  const missing = value === undefined && required;
  const text = typeof value === 'string' ? value : '';
  const placeholder = value === '' ? '已明确传入空文字' : typeof defaultValue === 'string' && defaultValue ? defaultValue : required ? '必填' : '留空使用默认值';
  const control = dataType === 'uiTransform'
    ? <UiTransformInput label={name} value={isUiTransform(value) ? value : undefined} fallback={isUiTransform(defaultValue) ? defaultValue : undefined} onChange={onChange} />
    : dataType === 'string'
      ? <Field label={name} layout={message ? 'stacked' : 'auto'}>{message
        ? <textarea aria-label={name} rows={2} placeholder={placeholder} value={text} onChange={event => onChange(event.target.value || undefined)} />
        : <input aria-label={name} placeholder={placeholder} value={text} onChange={event => onChange(event.target.value || undefined)} />}</Field>
      : dataType === 'number'
        ? <Field label={name}><NumberInput aria-label={name} placeholder={typeof defaultValue === 'number' ? String(defaultValue) : placeholder} value={typeof value === 'number' ? value : ''} onChange={event => {
          if (Number.isFinite(event.target.valueAsNumber)) onChange(event.target.valueAsNumber);
        }} /></Field>
        : dataType === 'boolean'
          ? <Field label={name}><select aria-label={name} value={typeof value === 'boolean' ? String(value) : ''} onChange={event => onChange(event.target.value === '' ? undefined : event.target.value === 'true')}>
            <option value="">{defaultValue === undefined ? required ? '请选择' : '使用默认值' : `默认：${defaultValue ? '是' : '否'}`}</option>
            <option value="true">是</option><option value="false">否</option>
          </select></Field>
          : <><span className="ui-confirm-input-label">{name}</span><BlueprintValueInput project={project} label={name} type={dataType} value={typeof value === 'string' ? value : undefined} onChange={onChange} compact /></>;
  return <div className="ui-confirm-input" data-ui-confirm-input={parameter.id}>
    {control}
    {invalid && <p role="alert">原值与此输入的类型不符。请重新填写或清除原值。</p>}
    {missing && <p role="status">打开这个确认框时必须填写「{name}」。</p>}
    {parameter.description && <p className="muted">{parameter.description}</p>}
    {value !== undefined && (invalid || dataType !== 'boolean' && dataType !== 'string' && dataType !== 'uiTransform') && <button type="button" className="text-button" onClick={() => onChange()}>清除{name}的实参</button>}
    {!message && dataType === 'string' && typeof defaultValue === 'string' && defaultValue !== '' && (value === ''
      ? <button type="button" className="text-button" onClick={() => onChange()}>改用默认{name}</button>
      : value === undefined && <button type="button" className="text-button" onClick={() => onChange('')}>明确传入空文字</button>)}
  </div>;
}

export function UiConfirmBeforeClick({ project, component, edit, clickSteps = false }: { project: Project; component: UiComponent; edit: EditUiComponent; clickSteps?: boolean }) {
  const [notice, setNotice] = useState<{ pageId: string; text: string }>();
  const [pending, setPending] = useState<{ from: string; to: string }>();
  const pagePicker = useRef<HTMLSelectElement>(null);
  const confirmation = component.confirmBeforeClick;
  const pageId = confirmation?.pageId ?? defaultConfirmationPageId;
  const options = confirmationPageOptions(project);
  const selected = options.find(option => option.id === pageId);
  const problem = confirmation && confirmationPageProblem(project, pageId);
  const parameters = confirmation && !problem ? confirmationPageInterface(project, pageId).inputs : [];
  const message = parameters.find(parameter => parameter.id === 'message');
  const extras = parameters.filter(parameter => parameter.id !== 'message');
  const stale = problem ? [] : Object.keys(confirmation?.inputs ?? {}).filter(id => !parameters.some(parameter => parameter.id === id));
  const authoredExtras = Object.keys(confirmation?.inputs ?? {}).filter(id => id !== 'message').length;
  const pendingPageId = pending?.from === pageId ? pending.to : undefined;
  const dismiss = () => {
    setPending(undefined);
    pagePicker.current?.focus({ preventScroll: true });
  };
  const setEnabled = (enabled: boolean) => {
    const result: unknown = edit((target, draft) => {
      if (enabled) { target.confirmBeforeClick ??= {}; requireProjectFormat(draft, uiConfirmationProjectFormat); }
      else delete target.confirmBeforeClick;
    }, { separate: true });
    if (result !== false) { setNotice(undefined); setPending(undefined); }
  };
  const switchPage = (next: string) => {
    if (next === pageId) return;
    const result: unknown = edit((target, draft) => {
      const previous = target.confirmBeforeClick;
      if (!previous || (previous.pageId ?? defaultConfirmationPageId) !== pageId) return;
      if (!confirmationPageOptions(draft).some(option => option.id === next)) throw new Error('所选页面已不再是叠加弹窗，请重新选择。');
      const oldMessage = previous.inputs?.message;
      target.confirmBeforeClick = { ...(next === defaultConfirmationPageId ? {} : { pageId: next }), ...(typeof oldMessage === 'string' ? { inputs: { message: oldMessage } } : {}) };
    }, { separate: true });
    if (result !== false) {
      dismiss();
      setNotice(authoredExtras ? { pageId: next, text: `已清除上个页面的 ${authoredExtras} 项其他实参，可撤销。` } : undefined);
    }
  };
  const setInput = (parameter: UiPageParameter, value?: BlueprintValue) => edit((target, draft) => {
    const current = target.confirmBeforeClick;
    if (!current || (current.pageId ?? defaultConfirmationPageId) !== pageId) return;
    const latest = confirmationPageInterface(draft, pageId).inputs.find(input => input.id === parameter.id);
    if (!latest || latest.dataType !== parameter.dataType || value !== undefined && !validUiPageParameterValue(latest.dataType, value)) throw new Error('此页面输入已变更，请重新填写。');
    const inputs = { ...current.inputs };
    if (value === undefined) delete inputs[parameter.id]; else inputs[parameter.id] = value;
    current.inputs = Object.keys(inputs).length ? inputs : undefined;
  });
  const removeStale = () => edit((target, draft) => {
    const current = target.confirmBeforeClick;
    if (!current || (current.pageId ?? defaultConfirmationPageId) !== pageId || !current.inputs || confirmationPageProblem(draft, pageId)) return;
    const known = new Set(confirmationPageInterface(draft, pageId).inputs.map(parameter => parameter.id));
    const remaining = Object.fromEntries(Object.entries(current.inputs).filter(([id]) => known.has(id)));
    current.inputs = Object.keys(remaining).length ? remaining : undefined;
  }, { separate: true });

  return <UiPropertyGroup id={`confirm-before-click-${component.id}`} title="执行前二次确认" summary={confirmation ? '已开启' : '已关闭'} className="ui-confirm-before-click-group"
    searchKeywords={['确认框 确定 取消 提示文字 界面变换 按钮点击', ...extras.map(parameter => parameter.name)]}>
    <div className="ui-confirm-before-click" data-ui-confirm-before-click>
      <Field label="先询问玩家"><input aria-label="启用执行前二次确认" type="checkbox" checked={!!confirmation} onChange={event => setEnabled(event.target.checked)} /></Field>
      <p className="muted">{clickSteps ? '旧确认先于整次点击，包括已有的点击事件和步骤。' : '确定后才会执行按钮原有的动作和点击蓝图；取消则跳过。'}</p>
      {confirmation && <>
        <Field label="确认框页面"><select ref={pagePicker} aria-label="确认框页面" value={pendingPageId ?? pageId} onChange={event => {
          const next = event.target.value;
          if (next === pageId) setPending(undefined);
          else if (authoredExtras) setPending({ from: pageId, to: next });
          else switchPage(next);
        }}>
          {!selected && <option value={pageId} disabled>原页面当前不可用</option>}
          {options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
        </select></Field>
        {problem && <p role="alert">{problem}</p>}
        {pendingPageId && <div className="ui-confirm-page-change" role="alertdialog" aria-label="切换确认框页面" onKeyDown={event => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); dismiss(); }
        }}>
          <p>切换会保留提示文字，并清除原页面的 {authoredExtras} 项其他实参。</p>
          <button type="button" className="text-button" autoFocus onClick={dismiss}>保留原确认框</button>
          <button type="button" className="small-button" onClick={() => switchPage(pendingPageId)}>清除并切换</button>
        </div>}
        {notice?.pageId === pageId && <p role="status">{notice.text}</p>}
        {message && <UiConfirmInput key={pageId + ':message'} project={project} parameter={message} value={confirmation.inputs?.message} onChange={value => setInput(message, value)} message />}
        {extras.length > 0 && <UiPropertyGroup id={`confirm-more-${component.id}`} title="其他确认框输入" className="ui-confirm-more-inputs" searchKeywords={extras.map(parameter => parameter.name)}
          summary={`${extras.filter(parameter => confirmation.inputs?.[parameter.id] !== undefined).length} / ${extras.length} 项已填写`} defaultOpen={extras.some(parameter => parameter.required && parameter.defaultValue === undefined && confirmation.inputs?.[parameter.id] === undefined)}>
          <div className="ui-confirm-before-click" key={pageId}>
            <p className="muted">未填写的参数使用页面接口默认值。</p>
            {extras.map(parameter => <UiConfirmInput key={parameter.id} project={project} parameter={parameter} value={confirmation.inputs?.[parameter.id]} onChange={value => setInput(parameter, value)} />)}
          </div>
        </UiPropertyGroup>}
        {stale.length > 0 && <p role="alert">{stale.length} 项实参的页面输入已删除。<button type="button" className="text-button" onClick={removeStale}>清除失效实参</button></p>}
      </>}
    </div>
  </UiPropertyGroup>;
}
