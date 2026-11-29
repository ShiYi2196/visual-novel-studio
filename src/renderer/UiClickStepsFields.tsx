import { useState, type ReactNode } from 'react';
import { componentFieldForPin } from '../core/component-v2-contract';
import { effectiveUiTheme, variableAssetKind, type Asset, type Project, type UiComponent } from '../core/model';
import { playerPreferenceKeys, preferenceInfo } from '../core/preferences';
import { uiActionGroups, uiActionInfo } from '../core/ui-action-authoring';
import { uiActionModuleOptions } from '../core/ui-action-module';
import { findUiAnimationPreset, uiAnimationPresets } from '../core/ui-animation-presets';
import { uiClickDialogActions, uiClickDialogPassAction, uiClickStepBranches, uiClickStepInputPorts, uiClickStepOutputPorts, uiClickStepOutputsBefore, type UiClickPort } from '../core/ui-click-steps';
import type { UiClickPlan, UiClickStep } from '../core/ui-interaction-stack-schema';
import { uiPageComponents } from '../core/ui-logic';
import { uiPageInterface } from '../core/ui-page-interface';
import { uiRepeatRow } from '../core/ui-repeat';
import { componentName } from '../core/ui-names';
import type { UiStackInputs, UiValueStack, UiValueType } from '../core/ui-value-stack-schema';
import { UiValueSourceEditor, uiValueTypeLabels, type UiValueSourceOption } from './UiValueSourceEditor';
import { clickStepBlueprints, clickStepDialogPages, clickStepPlans, stepForAction, stepForDialog, stepLiteral } from './UiClickStepsChoices';

type GraphOpener = (graphId: string, nodeId?: string) => void;
type ValueChoice = { id: string; label: string };
type Choice = { id: string; name: string; disabled?: boolean };

export function UiClickStepSelect({ label, value, options, onChange, empty }: { label: string; value: string; options: readonly Choice[]; onChange: (value: string) => void; empty?: string }) {
  return <label className="ui-click-steps-field">{label}<select aria-label={label} value={value} onChange={event => onChange(event.currentTarget.value)}>
    {empty && <option value="">{empty}</option>}
    {value && !options.some(option => option.id === value) && <option value={value} disabled>{value}（原引用不可用）</option>}
    {options.map(option => <option key={option.id} value={option.id} disabled={option.disabled}>{option.name}</option>)}
  </select></label>;
}

export function clickStepValueOptions(project: Project, plan: UiClickPlan, stepId?: string): UiValueSourceOption[] {
  const positions = new Map<string, string>();
  let outputCutoff = stepId;
  plan.steps.forEach((step, index) => {
    const name = `第 ${index + 1} 步`;
    positions.set(step.id, name);
    uiClickStepBranches(step).forEach(branch => branch.steps.forEach((child, position) => {
      positions.set(child.id, `${name}分支 · 第 ${position + 1} 步`);
      if (step.enabled === false && child.id === stepId) outputCutoff = step.id;
    }));
  });
  return [
    ...(plan.inputs ?? []).map((input): UiValueSourceOption => ({ atom: { kind: 'planInput', inputId: input.id }, label: input.name, type: input.type, itemType: input.itemType, defaultValue: input.defaultValue })),
    ...uiClickStepOutputsBefore(project, plan, outputCutoff).flatMap(({ stepId, label, output }): UiValueSourceOption[] => output.type === 'any' ? [] : [{
      atom: { kind: 'stepOutput', stepId, outputId: output.id }, label: `${positions.get(stepId) ?? '前序步骤'} ${label} → ${output.name}`, type: output.type, itemType: output.itemType,
    }]),
  ];
}

export function UiClickValueField({ project, pageId, port, value, options, onChange, assetKind, choices, description }: {
  project: Project; pageId: string; port: UiClickPort; value?: UiValueStack; options: readonly UiValueSourceOption[];
  onChange: (next: UiValueStack | undefined) => boolean; assetKind?: Asset['kind']; choices?: readonly ValueChoice[]; description?: string;
}) {
  const [anyType, setAnyType] = useState<UiValueType>('string');
  const type = port.type === 'any' ? value?.type ?? anyType : port.type;
  const relevant = value?.type === type ? value : undefined;
  const defaultLabel = port.defaultValue === undefined ? port.required ? '必填' : '留空沿用默认' : '沿用默认';
  return <div className="ui-click-steps-value" data-ui-click-input={port.id}>
    <span className="ui-click-steps-field-label">{port.name}{!value && <small>{defaultLabel}</small>}</span>
    {description && <small className="muted">{description}</small>}
    {port.type === 'any' && <UiClickStepSelect label={`${port.name}的数据类型`} value={type} options={Object.entries(uiValueTypeLabels).map(([id, name]) => ({ id, name }))} onChange={next => {
      const selected = next as UiValueType;
      if (!value || onChange(stepLiteral(selected))) setAnyType(selected);
    }} />}
    <UiValueSourceEditor key={type} {...{ project, pageId, options, value: relevant, type, onChange, assetKind, choices }} label={port.name} itemType={port.itemType} staticValue={port.defaultValue} />
    {value && <button type="button" className="text-button ui-click-steps-clear-value" onClick={() => onChange(undefined)}>清除{port.name}的实参</button>}
    {value && !relevant && <small role="status">原来源类型与此端口不符，请重新配置或清除。</small>}
  </div>;
}

function UiClickArgumentList({ project, pageId, ports, values, onChange, options, graphId, dialogPageId, output = false }: {
  project: Project; pageId: string; ports: readonly UiClickPort[]; values?: UiStackInputs; onChange: (next: UiStackInputs | undefined) => boolean;
  options: readonly UiValueSourceOption[]; graphId?: string; dialogPageId?: string; output?: boolean;
}) {
  const graph = graphId ? project.blueprints.find(graph => graph.id === graphId) : undefined;
  const pageDefinition = dialogPageId ? uiPageInterface(project, dialogPageId) : undefined;
  const peers = uiPageComponents(project, pageId);
  const stale = Object.keys(values ?? {}).filter(id => !ports.some(port => port.id === id));
  const set = (id: string, value?: UiValueStack) => {
    const next = { ...values };
    if (value) next[id] = value; else delete next[id];
    return onChange(Object.keys(next).length ? next : undefined);
  };
  if (!ports.length && !stale.length) return null;
  const groups = new Map<string, ReactNode[]>();
  for (const port of ports) {
    const pin = graph?.exposedInputs.find(pin => pin.id === port.id);
    const field = graph && pin ? componentFieldForPin(graph, pin) : undefined;
    const controller = field?.visibleWhen && ports.find(input => input.id === field.visibleWhen!.fieldId);
    const configuredController = controller && values?.[controller.id];
    const hasStaticController = !configuredController || configuredController.base.kind === 'literal' && !configuredController.modifiers?.some(modifier => modifier.enabled !== false);
    const controlValue = configuredController?.base.kind === 'literal' ? configuredController.base.value : controller?.defaultValue;
    if (field?.visibleWhen && controller && hasStaticController && controlValue !== undefined && controlValue !== field.visibleWhen.equals && !values?.[port.id]) continue;
    const group = field?.group ?? '', groupItems = groups.get(group) ?? [];
    const choices = field?.options?.map(option => ({ id: option.value, label: option.label })) ?? (port.type === 'component' || port.type === 'object'
      ? peers.filter(component => (port.type === 'object' ? !!component.objectRoot : !component.objectRoot) && !uiRepeatRow(peers, component) && (!field?.targetKind || component.kind === field.targetKind)).map(component => ({ id: component.id, label: componentName(component) }))
      : port.type === 'variable' && field?.variableType ? project.variables.filter(variable => variable.type === field.variableType && (field.access !== 'readWrite' || !variable.source)).map(variable => ({ id: variable.id, label: variable.name })) : undefined);
    const pagePort = pageDefinition?.[output ? 'outputs' : 'inputs'].find(input => input.id === port.id);
    const range = field?.min !== undefined || field?.max !== undefined ? `范围：${field.min ?? '不限'} 至 ${field.max ?? '不限'}` : '';
    groupItems.push(<UiClickValueField key={port.id} {...{ project, pageId, port, options, choices }} assetKind={field?.assetKind} value={values?.[port.id]} onChange={value => set(port.id, value)} description={[field?.description ?? pin?.description ?? pagePort?.description, range].filter(Boolean).join(' · ')} />);
    groups.set(group, groupItems);
  }
  return <div className="ui-click-steps-arguments" role="group" aria-label={output ? '弹窗返回实参' : '步骤输入'}>
    {[...groups].map(([name, fields]) => <div className="ui-click-steps-argument-group" key={name}>{name && <strong>{name}</strong>}{fields}</div>)}
    {stale.length > 0 && <div className="ui-click-steps-notice" role="status">{stale.length} 项旧实参未声明。
      <button type="button" className="text-button" onClick={() => {
        const next = Object.fromEntries(Object.entries(values ?? {}).filter(([id]) => !stale.includes(id)));
        onChange(Object.keys(next).length ? next : undefined);
      }}>清除失效实参</button></div>}
  </div>;
}

function withCompatibleInputs(project: Project, previous: UiClickStep, next: UiClickStep, inputs?: UiStackInputs): UiStackInputs | undefined {
  if (!inputs) return;
  const oldPorts = uiClickStepInputPorts(project, previous), newPorts = uiClickStepInputPorts(project, next);
  const intact = Object.fromEntries(Object.entries(inputs).filter(([id, value]) => {
    const prior = oldPorts.find(port => port.id === id), target = newPorts.find(port => port.id === id);
    return prior && target && prior.type === target.type && prior.itemType === target.itemType && (target.type === 'any' || target.type === value.type);
  }));
  return Object.keys(intact).length ? intact : undefined;
}

export function UiClickStepFields({ project, component, pageId, plan, step, inBranch, onChange, onOpenDefinition }: {
  project: Project; component: UiComponent; pageId: string; plan: UiClickPlan; step: UiClickStep; inBranch: boolean;
  onChange: (next: UiClickStep, separate?: boolean) => boolean; onOpenDefinition?: GraphOpener;
}) {
  const [switchTarget, setSwitchTarget] = useState<{ from: string; to: string }>();
  const options = clickStepValueOptions(project, plan, step.id);
  const field = (port: UiClickPort, value: UiValueStack | undefined, change: (value: UiValueStack | undefined) => boolean, assetKind?: Asset['kind'], choices?: readonly ValueChoice[]) => <UiClickValueField {...{ project, pageId, port, value, options, assetKind, choices }} onChange={change} />;
  const outputs = uiClickStepOutputPorts(project, step);
  let body: ReactNode;
  switch (step.kind) {
    case 'condition':
      body = <>{field({ id: 'condition', name: '继续条件', type: 'boolean', defaultValue: true }, step.condition, condition => onChange({ ...step, condition: condition ?? stepLiteral('boolean', true) }))}
        {!uiClickStepBranches(step).length && <p className="muted">成立就继续；不成立就停止。</p>}</>;
      break;
    case 'dialog': {
      const pages = clickStepDialogPages(project, pageId), ports = uiClickStepInputPorts(project, step);
      const actions = uiClickDialogActions(project, step.pageId).filter(action => action.role !== 'cancel');
      const effectiveAction = uiClickDialogPassAction(project, step.pageId, step.passActionId);
      const changePage = (nextPage: string) => {
        const model = { ...stepForDialog(project, nextPage, step.id), enabled: step.enabled };
        const inputs = withCompatibleInputs(project, step, model, step.inputs);
        if (onChange({ ...model, inputs }, true)) setSwitchTarget(undefined);
      };
      const pending = switchTarget?.from === step.pageId ? switchTarget.to : undefined;
      body = <>
        <UiClickStepSelect label="叠加弹窗页面" value={pending ?? step.pageId} options={pages} onChange={value => {
          if (value === step.pageId) setSwitchTarget(undefined);
          else if (step.branches?.length || step.passActionId || step.inputs && Object.keys(step.inputs).length) setSwitchTarget({ from: step.pageId, to: value });
          else changePage(value);
        }} />
        {pending && <div className="ui-click-steps-notice" role="alertdialog" aria-label="切换步骤弹窗" onKeyDown={event => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); event.stopPropagation(); setSwitchTarget(undefined); }
        }}>
          <p>切换后只保留标识和类型都相同的输入，重置结果分支和放行选择。若后续步骤引用了旧结果，请检查其来源。此操作可撤销。</p>
          <div className="ui-click-steps-tools"><button type="button" className="text-button" onClick={() => setSwitchTarget(undefined)}>保留原弹窗</button><button type="button" className="small-button" onClick={() => changePage(pending)}>切换并更新实参</button></div>
        </div>}
        {!step.branches?.length && <UiClickStepSelect label="继续执行的弹窗结果" value={effectiveAction} options={actions.map(action => ({ id: action.id, name: action.label }))} onChange={passActionId => onChange({ ...step, passActionId: passActionId === uiClickDialogPassAction(project, step.pageId) ? undefined : passActionId }, true)} />}
        <UiClickArgumentList {...{ project, pageId, options, ports }} dialogPageId={step.pageId} values={step.inputs} onChange={inputs => onChange({ ...step, inputs })} />
      </>;
      break;
    }
    case 'setVariable': {
      const variables = project.variables.filter(variable => !variable.source), variable = variables.find(variable => variable.id === step.variableId);
      body = <><UiClickStepSelect label="修改作品参数" value={step.variableId} options={variables} onChange={variableId => {
        const target = variables.find(variable => variable.id === variableId);
        if (target) onChange({ ...step, variableId, value: variable && target.type === variable.type && variableAssetKind(target) === variableAssetKind(variable) ? step.value : stepLiteral(target.type, target.initial) }, true);
      }} />
        {variable && field({ id: 'value', name: '写入的值', type: variable.type, defaultValue: variable.initial }, step.value, value => onChange({ ...step, value: value ?? stepLiteral(variable.type, variable.initial) }), variableAssetKind(variable))}
      </>;
      break;
    }
    case 'animation': {
      const theme = effectiveUiTheme(project.ui), preset = findUiAnimationPreset(theme, step.presetId), peers = uiPageComponents(project, pageId);
      body = <>
        <UiClickStepSelect label="界面动画预设" value={step.presetId} options={uiAnimationPresets(theme)} onChange={presetId => onChange({ ...step, presetId }, true)} />
        <UiClickStepSelect label="动画目标对象" empty="点击对象" value={step.targetId ?? ''} options={peers.filter(component => !component.objectId && !uiRepeatRow(peers, component)).map(component => ({ id: component.id, name: componentName(component) }))} onChange={targetId => onChange({ ...step, targetId: targetId || undefined }, true)} />
        {field({ id: 'duration', name: '时长（秒）', type: 'number', defaultValue: preset?.duration }, step.duration, duration => onChange({ ...step, duration }))}
        {field({ id: 'speed', name: '播放倍速', type: 'number', defaultValue: 1 }, step.speed, speed => onChange({ ...step, speed }))}
        <label className="ui-click-steps-check"><input type="checkbox" checked={step.wait ?? true} onChange={event => onChange({ ...step, wait: event.currentTarget.checked ? undefined : false }, true)} />等动画播完再继续</label>
      </>;
      break;
    }
    case 'sound':
      body = field({ id: 'asset', name: '音效素材', type: 'asset', required: true }, step.asset, asset => onChange({ ...step, asset: asset ?? stepLiteral('asset') }), 'audio');
      break;
    case 'builtin': {
      const actions = uiActionGroups(project, component, pageId).flatMap(group => group.actions).filter(action => action !== 'blueprint');
      const preference = step.preference && preferenceInfo(project, step.preference);
      body = <>
        <UiClickStepSelect label="系统操作" value={step.action} options={actions.map(action => ({ id: action, name: uiActionInfo[action].name }))} onChange={action => {
          const selected = actions.find(item => item === action);
          if (selected) onChange({ ...stepForAction(project, selected, step.id), enabled: step.enabled }, true);
        }} />
        <p className="muted">{uiActionInfo[step.action].description}</p>
        {step.action === 'setPlayerPreference' && preference && <>
          <UiClickStepSelect label="玩家设置" value={step.preference ?? ''} options={playerPreferenceKeys.map(key => ({ id: key, name: preferenceInfo(project, key).name }))} onChange={key => {
            const next = playerPreferenceKeys.find(preference => preference === key);
            if (!next) return;
            const info = preferenceInfo(project, next);
            onChange({ ...step, preference: next, characterId: next === 'characterVolume' ? step.characterId ?? project.characters[0]?.id : undefined, value: stepLiteral(info.type, info.initial) }, true);
          }} />
          {step.preference === 'characterVolume' && <UiClickStepSelect label="角色" empty="请选择角色" value={step.characterId ?? ''} options={project.characters} onChange={characterId => onChange({ ...step, characterId: characterId || undefined }, true)} />}
          {field({ id: 'value', name: '设置值', type: preference.type, defaultValue: preference.initial }, step.value, value => onChange({ ...step, value: value ?? stepLiteral(preference.type, preference.initial) }), undefined, preference.options?.map(value => ({ id: value, label: value.replace('x', ' × ') })))}
        </>}
      </>;
      break;
    }
    case 'blueprint': case 'module': case 'plan': {
      const target = step.kind === 'plan' ? step.planId : step.graphId;
      const choices = step.kind === 'plan' ? clickStepPlans(project, plan.id, inBranch) : step.kind === 'module' ? uiActionModuleOptions(project).map(module => ({ ...module, disabled: !!module.problem })) : clickStepBlueprints(project);
      const label = step.kind === 'plan' ? '步骤预设' : step.kind === 'module' ? '动作模块' : '蓝图';
      const ports = uiClickStepInputPorts(project, step);
      body = <>
        <UiClickStepSelect label={label} value={target} options={choices} onChange={id => {
          const next = step.kind === 'plan' ? { ...step, planId: id } : { ...step, graphId: id };
          onChange({ ...next, inputs: withCompatibleInputs(project, step, next, step.inputs) }, true);
        }} />
        {step.kind !== 'plan' && project.blueprints.some(graph => graph.id === target) && onOpenDefinition && <button type="button" className="text-button" onClick={() => onOpenDefinition(target)}>打开{label}</button>}
        <UiClickArgumentList {...{ project, pageId, ports, options }} graphId={step.kind !== 'plan' ? step.graphId : undefined} values={step.inputs} onChange={inputs => onChange({ ...step, inputs })} />
      </>;
      break;
    }
    case 'finishDialog': {
      const ports = (uiPageInterface(project, pageId)?.outputs ?? []).filter(port => port.id !== 'actionId' && port.id !== 'reason').map(port => ({ id: port.id, name: port.name, type: port.dataType, defaultValue: port.defaultValue }));
      body = <>
        <UiClickStepSelect label="返回的弹窗结果" value={step.actionId} options={uiClickDialogActions(project, pageId).map(action => ({ id: action.id, name: action.label }))} onChange={actionId => onChange({ ...step, actionId }, true)} />
        <UiClickArgumentList {...{ project, pageId, ports, options }} dialogPageId={pageId} output values={step.outputs} onChange={outputs => onChange({ ...step, outputs })} />
      </>;
      break;
    }
    case 'stop': body = <p className="muted">到此为止，不执行此按钮的后续步骤。</p>;
  }
  return <div className="ui-click-steps-fields">{body}
    {outputs.length > 0 && <p className="ui-click-steps-outputs" data-ui-click-outputs><strong>可供后续步骤读取：</strong>{outputs.map(output => `${output.name}（${output.type === 'any' ? '任意' : uiValueTypeLabels[output.type]}）`).join('、')}</p>}
  </div>;
}
