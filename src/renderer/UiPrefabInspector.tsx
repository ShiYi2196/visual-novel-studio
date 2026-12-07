import { Fragment, useEffect, useId, useState, type ReactNode } from 'react';
import { Box } from 'lucide-react';
import type { Project, UiComponent } from '../core/model';
import { bindingNames } from '../core/ui-names';
import { detachUiPrefabInstance, uiPrefabInstanceFor } from '../core/ui-prefab';
import { planUiPrefabUpdate, restoreUiPrefabField, setUiPrefabExposedField, setUiPrefabInstanceField, uiPrefabOverrides, updateUiPrefabFromInstance, updateUiPrefabInstance, uiPrefabExposedFieldProblem, uiPrefabFieldTarget, uiPrefabFieldValue, uiPrefabRestoreProblem, type UiPrefabOverride } from '../core/ui-prefab-update';
import { templatePage } from '../core/ui-component-templates';
import type { Commit } from './editor';
import { UiPropertyGroup } from './UiPropertyGroup';
import { Field } from './components';
import { UiPrefabBindings } from './UiPrefabLibrary';
import { NumberInput } from './NumberInput';
import { uiBuiltinPrefabPublicField, uiBuiltinPrefabPublicFields } from '../core/ui-builtin-components';
import { parameterSuits } from '../core/game-data';
import { SharedColorInput } from './SharedColorPicker';

const fieldChoices = [['text', '文字'], ['assetId', '图片或媒体'], ['width', '宽度'], ['height', '高度'], ['style.fontSize', '字号'], ['style.textColor', '文字颜色'], ['style.background', '背景颜色'], ['style.opacity', '不透明度'], ['tooltip', '提示文字']] as const;

export function UiPrefabInspector({ project, component, pageId, commit, onSelect }: { project: Project; component: UiComponent; pageId: string; commit: Commit; onSelect?: (id: string) => void }) {
  const instance = uiPrefabInstanceFor(project, component.id, pageId), prefab = project.ui.prefabs?.find(prefab => prefab.id === instance?.prefabId);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [preview, setPreview] = useState(false), [bindings, setBindings] = useState<Record<string, string>>({});
  const [fieldPath, setFieldPath] = useState('text'), [fieldName, setFieldName] = useState(''), [fieldComponentId, setFieldComponentId] = useState('');
  const fieldNoteId = useId();
  useEffect(() => { setBindings({ ...instance?.bindings }); setError(''); setNotice(''); setPreview(false); }, [instance?.id, instance?.baseline, prefab?.revision]);
  if (!instance) return null;
  let overrides: UiPrefabOverride[] = [], problem = '';
  try { overrides = uiPrefabOverrides(project, instance.id); } catch (error) { problem = error instanceof Error ? error.message : String(error); }
  const plan = preview ? planUiPrefabUpdate(project, instance.id, bindings) : undefined;
  const page = templatePage(project, pageId);
  const perform = (label: string, action: (draft: Project) => void, message: string) => {
    try { setError(''); if (commit(label, action, { separate: true }) === false) return; setNotice(message); setPreview(false); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
  };
  const valueText = (value: unknown) => value === undefined ? '未设置' : typeof value === 'string' && value === '' ? '空值' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  const currentSource = instance.baseline.components.find(item => instance.ids[item.id] === component.id);
  const currentPrefab = prefab?.components.find(item => item.id === currentSource?.id);
  const sourceComponents = prefab?.components.filter(item => item.id === currentPrefab?.id || uiBuiltinPrefabPublicFields(item).length) ?? [];
  const original = sourceComponents.find(item => item.id === fieldComponentId) ?? currentPrefab ?? sourceComponents[0];
  const choices = original ? [
    ...fieldChoices.filter(([path]) => !uiPrefabExposedFieldProblem(original, path)),
    ...uiBuiltinPrefabPublicFields(original).map(field => [field.path, field.name] as const),
  ] : [];
  const exposedPath = choices.some(([path]) => path === fieldPath) ? fieldPath : choices[0]?.[0] ?? 'text';
  return <UiPropertyGroup id="prefab" title="可复用模板" icon={<Box size={15} />} summary={`${prefab?.name ?? instance.baseline.name}${overrides.length ? ` · ${overrides.length} 项修改` : ''}`} searchKeywords="预制体 预制体实例 可复用模板 实例 公开 字段 更新 覆盖 绑定 恢复 来源" defaultOpen>
    <p className="ui-object-help">来自可复用模板「{prefab?.name ?? '模板已删除'}」 · 版本 {instance.baseline.revision}{prefab && prefab.revision !== instance.baseline.revision ? ` → ${prefab.revision}` : ''}</p>
    {instance.rootId !== component.id && <button type="button" className="small-button" onClick={() => onSelect?.(instance.rootId)}>选择实例根对象</button>}
    {prefab && <UiPrefabBindings project={project} prefab={prefab} value={bindings} onChange={value => { setBindings(value); setPreview(false); }} />}
    {!!instance.baseline.exposed.length && <div className="ui-prefab-exposed"><h4>公开字段</h4>{instance.baseline.exposed.map(field => {
      const { component: target, problem: targetProblem } = uiPrefabFieldTarget(page, instance.ids[field.componentId]);
      if (!target) return <Field key={field.id} label={field.name}><span>目标控件已不存在</span></Field>;
      const fieldProblem = uiPrefabExposedFieldProblem(target, field.path);
      if (fieldProblem && field.path.split('.')[0] === 'binding') return <Field key={field.id} label={field.name} layout="stacked">
        <span>{target.binding ? bindingNames[target.binding] : '未设置'} · 只读</span>
        <small>{fieldProblem}</small>
        {onSelect && <button type="button" className="text-button" onClick={() => onSelect(target.id)}>定位文字组件</button>}
      </Field>;
      if (fieldProblem) return <Field key={field.id} label={field.name}><button type="button" className="text-button" title={fieldProblem} disabled={!onSelect} onClick={() => onSelect?.(target.objectId ?? target.id)}>在所属对象中编辑布局</button></Field>;
      const source = instance.baseline.components.find(item => instance.ids[item.id] === target.id);
      const builtinField = source && uiBuiltinPrefabPublicField(source, field.path);
      const value = uiPrefabFieldValue(target, field.path);
      const write = (value: string | number | boolean) => perform('修改预制体公开字段', draft => setUiPrefabInstanceField(draft, instance.id, field.id, value), '此字段的修改只影响当前实例。');
      const noteId = `${fieldNoteId}-${field.id}`;
      const input = { 'aria-label': `公开字段 ${field.name}`, 'aria-describedby': targetProblem ? noteId : undefined, disabled: !!targetProblem };
      const show = (control: ReactNode) => <Fragment key={field.id}><Field label={field.name}>{control}</Field>{targetProblem && <small id={noteId} className="ui-inspector-source">只读 · {targetProblem}</small>}</Fragment>;
      if (builtinField?.field.type === 'asset') {
        const assets = project.assets.filter(asset => !builtinField.field.assetKind || asset.kind === builtinField.field.assetKind);
        return show(<select {...input} value={typeof value === 'string' ? value : ''} onChange={event => write(event.currentTarget.value)}><option value="">不使用素材</option>{assets.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}</select>);
      }
      if (builtinField?.field.type === 'enum') return show(<select {...input} value={typeof value === 'string' ? value : String(builtinField.field.defaultValue ?? '')} onChange={event => write(event.currentTarget.value)}>{(builtinField.field.options ?? []).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>);
      if (builtinField?.field.type === 'variable') {
        const variables = project.variables.filter(variable => parameterSuits(variable) && (!builtinField.field.variableType || variable.type === builtinField.field.variableType));
        return show(<select {...input} value={typeof value === 'string' ? value : ''} onChange={event => write(event.currentTarget.value)}><option value="">请选择变量…</option>{variables.map(variable => <option key={variable.id} value={variable.id}>{variable.name}</option>)}</select>);
      }
      if (builtinField?.field.type === 'component' || builtinField?.field.type === 'object') {
        const targets = page?.components.filter(item => (builtinField.field.type === 'object' ? item.objectRoot : !item.objectRoot) && (!builtinField.field.targetKind || (builtinField.field.targetKind === 'stageDisplay' ? !!item.stageDisplay : item.kind === builtinField.field.targetKind))) ?? [];
        return show(<select {...input} value={typeof value === 'string' ? value : ''} onChange={event => write(event.currentTarget.value)}><option value="">请选择同页目标…</option>{targets.map(item => <option key={item.id} value={item.id}>{item.name || item.text || item.id}</option>)}</select>);
      }
      if (builtinField?.field.type === 'color') return show(<SharedColorInput label={input['aria-label']} hexLabel={input['aria-label']} disabled={input.disabled} value={typeof value === 'string' ? value : String(builtinField.field.defaultValue ?? '#ffffff')} revision={`${project.id}/${instance.id}/${field.id}/${target.id}`} onChange={write} />);
      const numeric = builtinField?.field.type === 'number' || typeof value === 'number' || ['width', 'height', 'style.fontSize', 'style.opacity'].includes(field.path);
      return show(numeric ? <NumberInput {...input} value={typeof value === 'number' ? value : ''} min={builtinField?.field.min} max={builtinField?.field.max} step={builtinField?.field.step ?? 'any'} onChange={event => { if (Number.isFinite(event.currentTarget.valueAsNumber)) write(event.currentTarget.valueAsNumber); }} /> : typeof value === 'boolean' ? <input {...input} type="checkbox" checked={value} onChange={event => write(event.target.checked)} /> : typeof value === 'string' || value === undefined ? <input {...input} value={String(value ?? '')} maxLength={builtinField?.field.maxLength} onChange={event => write(event.target.value)} /> : <button type="button" className="text-button" onClick={() => onSelect?.(target.id)}>在控件属性中编辑</button>);
    })}</div>}
    <div className="ui-prefab-actions"><button type="button" className="small-button" disabled={!prefab} onClick={() => { setPreview(true); setNotice(''); setError(''); }}>检查预制体更新</button><button type="button" className="small-button" disabled={!prefab} onClick={() => {
      const message = prefab?.controllerOnly ? '只把当前控制器的槽位来源写回预制体？不会写入外观、对象或接线目标，其他实例需检查更新后应用。' : '把当前实例的控件、行为和动画写回来源？其他实例会保留覆盖，并在检查更新后应用。';
      if (window.confirm(message)) perform('实例写回预制体', draft => updateUiPrefabFromInstance(draft, instance.id), '已写回来源，其他实例可检查更新。');
    }}>写回来源</button></div>
    {plan && <div className="ui-prefab-update-preview" role="status">{plan.problems.length ? <p>{plan.problems.join('\n')}</p> : <><p>更新 {plan.changes} 个对象，保留 {plan.overrides} 项实例覆盖。</p><button type="button" className="primary" onClick={() => perform('更新预制体实例', draft => updateUiPrefabInstance(draft, instance.id, bindings), '实例已更新，个人修改已保留。')}>应用预制体更新</button></>}</div>}
    {!!overrides.length && <details><summary>本地覆盖（{overrides.length}）</summary>{overrides.map(override => {
      const reason = uiPrefabRestoreProblem(instance, override.path) ?? uiPrefabFieldTarget(page, override.componentId).problem;
      return <div className="ui-prefab-override" key={`${override.componentId}:${override.path}`}><span>{override.componentName} · {override.path}<small>{valueText(override.baseline)} → {valueText(override.current)}</small></span><button type="button" className="small-button" disabled={!!reason} title={reason} onClick={() => perform('恢复预制体字段', draft => restoreUiPrefabField(draft, instance.id, override.componentId, override.path), '已恢复此字段。')}>恢复此字段</button></div>;
    })}</details>}
    {prefab && !prefab.controllerOnly && original && <details><summary>公开当前控件字段</summary>
      {sourceComponents.length > 1 && <Field label="公开来源控件"><select aria-label="公开来源控件" value={original.id} onChange={event => { setFieldComponentId(event.currentTarget.value); setFieldPath(''); }}>{sourceComponents.map(item => <option key={item.id} value={item.id}>{item.name || item.text || item.id}</option>)}</select></Field>}
      <Field label="字段"><select aria-label="公开的控件字段" value={exposedPath} onChange={event => setFieldPath(event.target.value)}>{choices.map(([path, name]) => <option key={path} value={path}>{name}</option>)}</select></Field><Field label="公开名称"><input aria-label="公开字段名称" value={fieldName} maxLength={120} onChange={event => setFieldName(event.target.value)} /></Field><button type="button" className="small-button" disabled={!choices.length || !fieldName.trim()} onClick={() => perform('公开预制体字段', draft => setUiPrefabExposedField(draft, prefab.id, original.id, exposedPath, fieldName), '字段已公开；检查更新后显示在实例快捷字段中。')}>添加公开字段</button></details>}
    <div className="ui-prefab-actions"><button type="button" className="small-button" disabled={!prefab} onClick={() => {
      const message = prefab?.controllerOnly ? '恢复为来源的未接槽位？当前实例的位置保持，当前接线和其他本地修改将被清除。' : '恢复来源的所有字段、行为和动画？当前实例的位置保持，其他本地修改将被替换。';
      if (window.confirm(message)) perform('恢复预制体实例', draft => updateUiPrefabInstance(draft, instance.id, bindings, true), '实例已恢复到来源内容。');
    }}>恢复整个实例</button><button type="button" className="small-button" onClick={() => {
      if (window.confirm('解除与预制体的关联？控件、变量绑定、行为和动画会保留，之后作为普通对象编辑。')) perform('解除预制体关联', draft => detachUiPrefabInstance(draft, instance.id), '已解除预制体关联。');
    }}>解除预制体关联</button></div>
    {(error || problem) && <p className="error" role="alert">{error || problem}</p>}{notice && <p role="status">{notice}</p>}
  </UiPropertyGroup>;
}
