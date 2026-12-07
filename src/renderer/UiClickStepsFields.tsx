import { useState, type ReactNode } from 'react';
import { RotateCcw } from 'lucide-react';
import { UiReferenceSelect } from './UiReferenceSelect';
import { componentFieldForPin } from '../core/component-v2-contract';
import { effectiveUiTheme, variableAssetKind, type Asset, type Project, type UiComponent } from '../core/model';
import { playerPreferenceKeys, preferenceInfo } from '../core/preferences';
import { uiActionGroups, uiActionInfo } from '../core/ui-action-authoring';
import { uiActionModuleOptions } from '../core/ui-action-module';
import { findUiAnimationPreset, uiAnimationPresets } from '../core/ui-animation-presets';
import { findUiClickPlan, uiClickDialogActions, uiClickDialogPassAction, uiClickStepBranches, uiClickStepInputPorts, uiClickStepOutputPorts, uiClickStepOutputsBefore, type UiClickPort } from '../core/ui-click-steps';
import type { UiClickPlan, UiClickStep } from '../core/ui-interaction-stack-schema';
import { uiPageComponents } from '../core/ui-logic';
import { uiPageInterface } from '../core/ui-page-interface';
import { uiRepeatRow } from '../core/ui-repeat';
import { componentName } from '../core/ui-names';
import type { UiStackInputs, UiValueStack, UiValueType } from '../core/ui-value-stack-schema';
import { UiValueSourceEditor, uiValueTypeLabels, type UiValueSourceOption } from './UiValueSourceEditor';
import { clickStepBlueprints, clickStepDialogPages, stepForAction, stepForDialog, stepLiteral } from './UiClickStepsChoices';
import { StoryPlaybackFields } from './StoryPlaybackFields';
import { NewGameFields } from './NewGameFields';
import { UiPageBlueprintLink } from './UiPageNavigation';

type GraphOpener = (graphId: string, nodeId?: string) => void;
type ValueChoice = { id: string; label: string };
type Choice = { id: string; name: string; disabled?: boolean };
type EditValue = (value: UiValueStack | undefined, separate?: boolean) => boolean;

export function UiClickStepSelect({ label, value, options, onChange, empty }: { label: string; value: string; options: readonly Choice[]; onChange: (value: string) => void; empty?: string }) {
  return <label className="ui-click-steps-field"><span>{label}</span><select aria-label={label} value={value} onChange={event => onChange(event.currentTarget.value)}>
    {empty && <option value="">{empty}</option>}
    {value && !options.some(option => option.id === value) && <option value={value} disabled>{value}（原引用不可用）</option>}
    {options.map(option => <option key={option.id} value={option.id} disabled={option.disabled}>{option.name}</option>)}
  </select></label>;
}

export function clickStepValueOptions(project: Project, plan: UiClickPlan, stepId?: string): UiValueSourceOption[] {
  const positions = new Map<string, string>();
  let outputCutoff = stepId;
  const visit = (steps: UiClickStep[], prefix = '', disabledId?: string) => steps.forEach((step, index) => {
    const name = `${prefix}第 ${index + 1} 步`, inactive = disabledId ?? (step.enabled === false ? step.id : undefined);
    positions.set(step.id, name);
    if (step.id === stepId && inactive) outputCutoff = inactive;
    if (step.kind === 'sequence') visit(step.steps, name + ' / ', inactive);
    uiClickStepBranches(step).forEach(branch => visit(branch.steps, `${name}分支 · `, inactive));
  });
  visit(plan.steps);
  return [
    ...(plan.inputs ?? []).map((input): UiValueSourceOption => ({ atom: { kind: 'planInput', inputId: input.id }, label: input.name, type: input.type, itemType: input.itemType, defaultValue: input.defaultValue })),
    ...uiClickStepOutputsBefore(project, plan, outputCutoff).flatMap(({ stepId, label, output }): UiValueSourceOption[] => output.type === 'any' ? [] : [{
      atom: { kind: 'stepOutput', stepId, outputId: output.id }, label: `${positions.get(stepId) ?? '前序步骤'} ${label} → ${output.name}`, type: output.type, itemType: output.itemType,
    }]),
  ];
}

export function UiClickValueField({ project, pageId, port, value, options, onChange, assetKind, choices, description, readOnly }: {
  project: Project; pageId: string; port: UiClickPort; value?: UiValueStack; options: readonly UiValueSourceOption[];
  onChange: EditValue; assetKind?: Asset['kind']; choices?: readonly ValueChoice[]; description?: string; readOnly?: boolean;
}) {
  const [anyType, setAnyType] = useState<UiValueType>('string');
  const type = port.type === 'any' ? value?.type ?? anyType : port.type;
  const relevant = value?.type === type ? value : undefined;
  const defaultLabel = port.defaultValue === undefined ? port.required ? '必填' : '留空沿用默认' : '沿用默认';
  const clearLabel = `清除${port.name}的实参`;
  return <div className="ui-click-steps-value" data-ui-click-input={port.id}>
    <div className="ui-click-steps-field-label" title={[defaultLabel, description].filter(Boolean).join(' · ')}><span>{port.name}</span>{!value && <small>{defaultLabel}</small>}</div>
    {port.type === 'any' && !readOnly && <UiClickStepSelect label={`${port.name}的数据类型`} value={type} options={Object.entries(uiValueTypeLabels).map(([id, name]) => ({ id, name }))} onChange={next => {
      const selected = next as UiValueType;
      if (!value || onChange(stepLiteral(selected))) setAnyType(selected);
    }} />}
    <div className="ui-click-steps-value-control">
      <UiValueSourceEditor key={type} {...{ project, pageId, options, value: relevant, type, onChange, assetKind, choices }} label={port.name} itemType={port.itemType} staticValue={port.defaultValue} disabled={readOnly} />
      {value && !readOnly && <button type="button" className="icon-button ui-click-steps-clear-value" aria-label={clearLabel} title={clearLabel} onClick={event => {
        const field = event.currentTarget.closest<HTMLElement>('[data-ui-click-input]');
        if (onChange(undefined, true)) requestAnimationFrame(() => {
          if (document.activeElement === document.body) field?.querySelector<HTMLElement>('[data-ui-value-source] :is(input:not(:disabled), select:not(:disabled), button:not(:disabled), summary)')?.focus({ preventScroll: true });
        });
      }}><RotateCcw size={12} aria-hidden="true" /></button>}
    </div>
    {value && !relevant && <small role="status">原来源类型与此端口不符。</small>}
  </div>;
}

function UiClickArgumentList({ project, pageId, ports, values, onChange, options, graphId, dialogPageId, output = false, readOnly = false }: {
  project: Project; pageId: string; ports: readonly UiClickPort[]; values?: UiStackInputs; onChange?: (next: UiStackInputs | undefined, separate?: boolean) => boolean;
  options: readonly UiValueSourceOption[]; graphId?: string; dialogPageId?: string; output?: boolean; readOnly?: boolean;
}) {
  const graph = graphId ? project.blueprints.find(graph => graph.id === graphId) : undefined;
  const pageDefinition = dialogPageId ? uiPageInterface(project, dialogPageId) : undefined;
  const peers = uiPageComponents(project, pageId);
  const stale = Object.keys(values ?? {}).filter(id => !ports.some(port => port.id === id));
  const set = (id: string, value?: UiValueStack, separate?: boolean) => {
    const next = { ...values };
    if (value) next[id] = value; else delete next[id];
    return onChange?.(Object.keys(next).length ? next : undefined, separate) ?? false;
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
    groupItems.push(<UiClickValueField key={port.id} {...{ project, pageId, port, options, choices, readOnly }} assetKind={field?.assetKind} value={values?.[port.id]} onChange={(value, separate) => set(port.id, value, separate)} description={[field?.description ?? pin?.description ?? pagePort?.description, range].filter(Boolean).join(' · ')} />);
    groups.set(group, groupItems);
  }
  return <div className="ui-click-steps-arguments" role="group" aria-label={output ? '弹窗返回实参' : '步骤输入'}>
    {[...groups].map(([name, fields]) => <div className="ui-click-steps-argument-group" key={name}>{name && <strong>{name}</strong>}{fields}</div>)}
    {stale.length > 0 && <div className="ui-click-steps-legacy-status" role="status"><span>{stale.length} 项旧实参未声明。</span>
      {!readOnly && onChange && <button type="button" className="icon-button" aria-label="清除失效实参" title="清除失效实参" onClick={() => {
        const next = Object.fromEntries(Object.entries(values ?? {}).filter(([id]) => !stale.includes(id)));
        onChange(Object.keys(next).length ? next : undefined, true);
      }}><RotateCcw size={12} aria-hidden="true" /></button>}</div>}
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

export function UiClickStepFields({ project, component, pageId, plan, step, onChange, onOpenDefinition, slot = false }: {
  project: Project; component: UiComponent; pageId: string; plan: UiClickPlan; step: UiClickStep; inBranch?: boolean; slot?: boolean;
  onChange: (next: UiClickStep, separate?: boolean) => boolean; onOpenDefinition?: GraphOpener;
}) {
  const [switchTarget, setSwitchTarget] = useState<{ from: string; to: string }>();
  const options = clickStepValueOptions(project, plan, step.id);
  const field = (port: UiClickPort, value: UiValueStack | undefined, change: EditValue, assetKind?: Asset['kind'], choices?: readonly ValueChoice[]) => <UiClickValueField {...{ project, pageId, port, value, options, assetKind, choices }} onChange={change} />;
  const outputs = uiClickStepOutputPorts(project, step);
  let body: ReactNode;
  switch (step.kind) {
    case 'playStory':
      body = <><label className="ui-click-steps-field"><span>剧情来源</span><select aria-label="剧情来源" value={step.target ? 'parameter' : 'fixed'} onChange={event => {
        if (event.target.value === 'fixed') onChange({ ...step, entry: undefined, target: undefined, nodeId: step.target?.base.kind === 'resource' ? step.target.base.id : project.nodes.find(node => node.kind === 'passage')?.id }, true);
        else { const parameter = uiPageInterface(project, pageId)?.inputs.find(input => input.dataType === 'story'); onChange({ ...step, nodeId: undefined, entry: undefined, target: parameter ? { version: 1, type: 'story', base: { kind: 'pageInput', pageId, parameterId: parameter.id } } : stepLiteral('story', '') }, true); }
      }}><option value="fixed">指定段落</option><option value="parameter">场景参数或其他来源</option></select></label>
        {step.target && field({ id: 'target', name: '剧情位置', type: 'story' }, step.target, (target, separate) => onChange({ ...step, target: target ?? stepLiteral('story', '') }, separate))}
        <StoryPlaybackFields project={project} value={step} hideTarget={!!step.target} onChange={fields => onChange({ ...step, ...fields }, true)} /></>;
      break;
    case 'condition':
      body = field({ id: 'condition', name: '继续条件', type: 'boolean', defaultValue: true }, step.condition, (condition, separate) => onChange({ ...step, condition: condition ?? stepLiteral('boolean', true) }, separate));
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
        <UiPageBlueprintLink project={project} pageId={step.pageId} />
        <UiClickStepSelect label="调用界面" value={pending ?? step.pageId} options={pages} onChange={value => {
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
        {!slot && !step.branches?.length && <UiClickStepSelect label="继续执行的弹窗结果" value={effectiveAction} options={actions.map(action => ({ id: action.id, name: action.label }))} onChange={passActionId => onChange({ ...step, passActionId: passActionId === uiClickDialogPassAction(project, step.pageId) ? undefined : passActionId }, true)} />}
        <UiClickArgumentList {...{ project, pageId, options, ports }} dialogPageId={step.pageId} values={step.inputs} onChange={(inputs, separate) => onChange({ ...step, inputs }, separate)} />
        <details className="ui-action-slot-confirmation" open={step.confirms ? true : undefined}><summary>操作确认{step.confirms ? ' · ' + uiActionInfo[step.confirms].name : ''}</summary>
          <UiClickStepSelect label="确认的操作" value={step.confirms ?? ''} empty="仅返回弹窗结果" options={(['quit', 'mainMenu', 'resetPreferences'] as const).map(action => ({ id: action, name: uiActionInfo[action].name }))} onChange={value => onChange({ ...step, confirms: value ? value as typeof step.confirms : undefined }, true)} />
          <small>确认后仅放行本次流程中的该操作一次。</small>
        </details>
      </>;
      break;
    }
    case 'setVariable': {
      const variables = project.variables.filter(variable => !variable.source), variable = variables.find(variable => variable.id === step.variableId);
      body = <><UiClickStepSelect label="修改作品参数" value={step.variableId} options={variables} onChange={variableId => {
        const target = variables.find(variable => variable.id === variableId);
        if (target) onChange({ ...step, variableId, value: variable && target.type === variable.type && variableAssetKind(target) === variableAssetKind(variable) ? step.value : stepLiteral(target.type, target.initial) }, true);
      }} />
        {variable && field({ id: 'value', name: '写入的值', type: variable.type, defaultValue: variable.initial }, step.value, (value, separate) => onChange({ ...step, value: value ?? stepLiteral(variable.type, variable.initial) }, separate), variableAssetKind(variable))}
      </>;
      break;
    }
    case 'animation': {
      const theme = effectiveUiTheme(project.ui), preset = findUiAnimationPreset(theme, step.presetId), peers = uiPageComponents(project, pageId);
      body = <>
        <UiClickStepSelect label="界面动画预设" value={step.presetId} options={uiAnimationPresets(theme)} onChange={presetId => onChange({ ...step, presetId }, true)} />
        <label className="ui-click-steps-field"><span>动画目标对象</span><UiReferenceSelect label="动画目标对象" empty="点击对象" value={step.targetId} options={peers.filter(component => !component.objectId && !uiRepeatRow(peers, component)).map(component => ({ id: component.id, name: componentName(component) }))} onChange={targetId => onChange({ ...step, targetId: targetId || undefined }, true)} /></label>
        {field({ id: 'duration', name: '时长（秒）', type: 'number', defaultValue: preset?.duration }, step.duration, (duration, separate) => onChange({ ...step, duration }, separate))}
        {field({ id: 'speed', name: '播放倍速', type: 'number', defaultValue: 1 }, step.speed, (speed, separate) => onChange({ ...step, speed }, separate))}
        <label className="ui-click-steps-check"><input type="checkbox" checked={step.wait ?? true} onChange={event => onChange({ ...step, wait: event.currentTarget.checked ? undefined : false }, true)} />等动画播完再继续</label>
      </>;
      break;
    }
    case 'sound':
      body = field({ id: 'asset', name: '音效素材', type: 'asset', required: true }, step.asset, (asset, separate) => onChange({ ...step, asset: asset ?? stepLiteral('asset') }, separate), 'audio');
      break;
    case 'builtin': {
      const actions = uiActionGroups(project, component, pageId).flatMap(group => group.actions).filter(action => action !== 'blueprint');
      const preference = step.preference && preferenceInfo(project, step.preference);
      body = <>
        {!slot && <UiClickStepSelect label="系统操作" value={step.action} options={actions.map(action => ({ id: action, name: uiActionInfo[action].name }))} onChange={action => {
          const selected = actions.find(item => item === action);
          if (selected) onChange({ ...stepForAction(project, selected, step.id), enabled: step.enabled }, true);
        }} />}
        {step.action === 'start' && <NewGameFields project={project} value={step.newGame} onChange={newGame => onChange({ ...step, newGame }, true)} />}
        {step.action === 'setPlayerPreference' && preference && <>
          <UiClickStepSelect label="玩家设置" value={step.preference ?? ''} options={playerPreferenceKeys.map(key => ({ id: key, name: preferenceInfo(project, key).name }))} onChange={key => {
            const next = playerPreferenceKeys.find(preference => preference === key);
            if (!next) return;
            const info = preferenceInfo(project, next);
            onChange({ ...step, preference: next, characterId: next === 'characterVolume' ? step.characterId ?? project.characters[0]?.id : undefined, value: stepLiteral(info.type, info.initial) }, true);
          }} />
          {step.preference === 'characterVolume' && <UiClickStepSelect label="角色" empty="请选择角色" value={step.characterId ?? ''} options={project.characters} onChange={characterId => onChange({ ...step, characterId: characterId || undefined }, true)} />}
          {field({ id: 'value', name: '设置值', type: preference.type, defaultValue: preference.initial }, step.value, (value, separate) => onChange({ ...step, value: value ?? stepLiteral(preference.type, preference.initial) }, separate), undefined, preference.options?.map(value => ({ id: value, label: value.replace('x', ' × ') })))}
        </>}
      </>;
      break;
    }
    case 'blueprint': case 'module': {
      const target = step.graphId;
      const choices = step.kind === 'module' ? uiActionModuleOptions(project).map(module => ({ ...module, disabled: !!module.problem })) : clickStepBlueprints(project);
      const label = step.kind === 'module' ? '动作模块' : '蓝图';
      const ports = uiClickStepInputPorts(project, step);
      body = <>
        <UiClickStepSelect label={label} value={target} options={choices} onChange={id => {
          const next = { ...step, graphId: id };
          onChange({ ...next, inputs: withCompatibleInputs(project, step, next, step.inputs) }, true);
        }} />
        {project.blueprints.some(graph => graph.id === target) && onOpenDefinition && <button type="button" className="text-button" onClick={() => onOpenDefinition(target)}>打开{label}</button>}
        <UiClickArgumentList {...{ project, pageId, ports, options }} graphId={step.graphId} values={step.inputs} onChange={(inputs, separate) => onChange({ ...step, inputs }, separate)} />
      </>;
      break;
    }
    case 'plan': {
      const source = findUiClickPlan(project.ui, step.planId);
      body = <><span data-ui-legacy-click-plan={step.planId}>{source?.name ?? '原步骤预设不可用'}</span>
        <UiClickArgumentList {...{ project, pageId, options }} ports={uiClickStepInputPorts(project, step)} values={step.inputs} readOnly />
      </>;
      break;
    }
    case 'finishDialog': {
      const ports = (uiPageInterface(project, pageId)?.outputs ?? []).filter(port => port.id !== 'actionId' && port.id !== 'reason').map(port => ({ id: port.id, name: port.name, type: port.dataType, defaultValue: port.defaultValue }));
      body = <>
        <UiClickStepSelect label="返回的弹窗结果" value={step.actionId} options={uiClickDialogActions(project, pageId).map(action => ({ id: action.id, name: action.label }))} onChange={actionId => onChange({ ...step, actionId }, true)} />
        <UiClickArgumentList {...{ project, pageId, ports, options }} dialogPageId={pageId} output values={step.outputs} onChange={(outputs, separate) => onChange({ ...step, outputs }, separate)} />
      </>;
      break;
    }
    case 'stop': case 'noop': case 'sequence': body = null;
  }
  return <div className="ui-click-steps-fields">{body}
    {outputs.length > 0 && <details className="ui-click-steps-outputs" data-ui-click-outputs><summary>返回值 · {outputs.length}</summary>{outputs.map(output => `${output.name}（${output.type === 'any' ? '任意' : uiValueTypeLabels[output.type]}）`).join('、')}</details>}
  </div>;
}
