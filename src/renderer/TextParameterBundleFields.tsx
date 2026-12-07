import { useRef, useState } from 'react';
import { Check, RotateCcw, X } from 'lucide-react';
import { argumentName, argumentText } from '../core/text-arguments';
import { textParameterBundleEdit, type TextParameterBundle } from '../core/text-parameter-bundles';
import type { TextCompletion } from '../core/text-completion';
import { NumberInput } from './NumberInput';
import { NumericEditContext } from './NumericEditContext';

export function TextParameterBundleFields({ bundle, onSelect, onCancel }: { bundle: TextParameterBundle; onSelect: (item: TextCompletion) => void; onCancel?: () => void }) {
  const [values, setValues] = useState(() => Object.fromEntries(bundle.fields.map(field => [field.parameter.name, field.value])));
  const current = useRef(values), baseline = useRef<Record<string, string> | undefined>(undefined);
  const update = (name: string, value: string) => {
    const next = { ...current.current, [name]: value };
    if (name === bundle.animation && (!value || argumentText(value) === '无')) for (const field of bundle.fields) if (field.parameter.name !== name && field.parameter.name.startsWith(name)) next[field.parameter.name] = '';
    current.current = next; setValues(next);
  };
  let completion: TextCompletion | undefined, problem = bundle.problem;
  try { completion = textParameterBundleEdit(bundle, values); } catch (error) { problem = error instanceof Error ? error.message : String(error); }
  const confirm = () => { if (!problem) onSelect(textParameterBundleEdit(bundle, current.current)); };
  const animationSelected = bundle.animation && values[bundle.animation] && argumentText(values[bundle.animation]) !== '无';
  const label = (name: string) => name === bundle.animation ? '角色动画' : name.endsWith('动画关系') ? '播放方式' : name.endsWith('动画秒数') ? '动画时长' : name.endsWith('动画幅度') ? '幅度' : name.endsWith('过渡') || name === '转场' ? '过渡' : name.endsWith('秒数') || name === '时长' ? '时长（秒）' : name === bundle.name ? '方式' : name.slice(bundle.name.length);
  return <NumericEditContext.Provider value={{ begin: () => { baseline.current ??= current.current; }, finish: cancel => { const before = baseline.current; baseline.current = undefined; if (cancel && before) { current.current = before; setValues(before); } } }}><div className="text-parameter-bundle-editor" role="group" aria-label={`${bundle.name}参数`} onKeyDown={event => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) { event.preventDefault(); event.stopPropagation(); confirm(); }
  }}><div className="text-parameter-bundle-fields">{bundle.fields.filter(field => !bundle.animation || field.parameter.name === bundle.animation || !field.parameter.name.startsWith(bundle.animation) || animationSelected).map(field => {
    const { name, kind } = field.parameter, raw = values[name] ?? '';
    const selected = field.choices.find(choice => argumentText(choice.insertText) === argumentText(raw));
    const options = kind !== 'number' && field.choices.length > 0;
    return <label key={name} className={name === bundle.animation || name.endsWith('动画关系') ? 'text-parameter-bundle-wide' : undefined}><span className="field-label">{label(name)}</span>{options ? <select aria-label={`${bundle.name}：${label(name)}`} title={field.parameter.detail} value={selected?.insertText ?? raw} onChange={event => update(name, event.target.value)}>
      <option value="">默认</option>
      {raw && !selected && <option value={raw}>{argumentName(argumentText(raw))}</option>}
      {field.choices.map(choice => <option key={choice.id} value={choice.insertText}>{name.endsWith('动画关系') ? ({ 只播动画: '跳过过渡', 先过渡后动画: '过渡后播放', 同时播放: '同时播放' }[choice.label] ?? choice.label) : choice.label}</option>)}
    </select> : <NumberInput type={kind === 'number' ? 'number' : 'text'} step={.1} aria-label={`${bundle.name}：${label(name)}`} title={field.parameter.detail} placeholder="默认" value={raw} onInput={event => { if (kind === 'number') update(name, event.currentTarget.validity.badInput ? '未完成数值' : event.currentTarget.value); }} onChange={event => update(name, event.target.value)} />}</label>;
  })}</div>{problem && <small role="alert">{problem}</small>}<div className="text-parameter-bundle-actions"><button type="button" title="清空本组，确认后恢复默认" aria-label={`清空${bundle.name}设置`} disabled={!Object.values(values).some(value => value.trim())} onClick={() => { const next = Object.fromEntries(bundle.fields.map(field => [field.parameter.name, ''])); current.current = next; setValues(next); }}><RotateCcw size={13}/></button><button type="button" disabled={!!problem || !completion} aria-label={`确认${bundle.name}`} onClick={confirm}><Check size={13}/>确认</button><button type="button" aria-label="取消参数编辑" onClick={onCancel}><X size={13}/>取消</button></div></div></NumericEditContext.Provider>;
}
