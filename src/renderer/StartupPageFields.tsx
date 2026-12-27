import type { StartupMenu, StartupPageDraft } from '../core/game-flow';
import type { Project } from '../core/model';
import { flowPageOpening, startupPageOpening } from '../core/ui-page-opening';
import { BlueprintValueInput } from './BlueprintValueInput';
import { Field } from './components';
import { UiPageArgumentsEditor } from './UiPageArgumentsEditor';
import { UiPageOpeningFields } from './UiPageOpeningFields';

export type StartupPageOptions = Pick<StartupPageDraft, 'completion' | 'duration' | 'cancel' | 'allowSkip'>;

export const startupMenuHints: Record<StartupMenu, string> = {
  preferences: '使用游戏内建的设置面板',
  load: '开场只能读档，读档成功后直接恢复存档进度',
  gallery: '按作品配置显示画廊',
  flowchart: '在流程图中选择重玩，直接进入选中的剧情',
};

export function StartupMenuSummary({ menu }: { menu: StartupMenu }) {
  return <p className="muted">{startupMenuHints[menu]}。关闭菜单后沿完成连线继续。</p>;
}

type StartupPageFieldsProps = {
  project: Project;
  step: StartupPageDraft;
  label: string;
  onChange: (value: Partial<StartupPageOptions>) => void;
};

export function StartupPageCompletion({ project, step, label, onChange }: StartupPageFieldsProps) {
  const { autoClose } = flowPageOpening(project, step);
  const showTimeout = autoClose > 0 && (step.completion !== 'auto' || autoClose < step.duration);
  return <>
    <Field label="完成方式"><select aria-label={label + '完成方式'} value={step.completion} onChange={event => onChange({ completion: event.target.value as StartupPageDraft['completion'] })}>
      <option value="close">页面关闭后继续</option>
      <option value="auto">计时后自动继续</option>
      <option value="confirm">显示「继续」按钮</option>
    </select></Field>
    {step.completion === 'auto' && <Field label="停留时间（秒）"><BlueprintValueInput project={project} type="number" min={.05} max={3600} step={.1} label={label + '停留秒数'} value={step.duration} onChange={duration => {
      if (typeof duration === 'number' && duration >= .05 && duration <= 3600) onChange({ duration });
    }} /></Field>}
    {showTimeout && <p className="muted">页面会在 {autoClose} 秒后自动关闭。可在「显示和交互」中调整。</p>}
  </>;
}

export function StartupPageExit({ step, label, onChange }: Omit<StartupPageFieldsProps, 'project'>) {
  return <>
    <Field label="取消后"><select aria-label={label + '取消后'} value={step.cancel} onChange={event => onChange({ cancel: event.target.value as StartupPageDraft['cancel'] })}>
      <option value="continue">沿完成连线继续</option>
      <option value="title">进入标题菜单</option>
    </select></Field>
    <label className="game-flow-check"><input type="checkbox" checked={step.allowSkip} onChange={event => onChange({ allowSkip: event.target.checked })} />允许玩家按空格跳过这一页</label>
  </>;
}

export function StartupPageConnection({ project, step, onChange }: {
  project: Project; step: StartupPageDraft; onChange: (patch: Partial<StartupPageDraft>) => void;
}) {
  const argumentsFor = (group: 'required' | 'optional') => <UiPageArgumentsEditor group={group} project={project} pageId={step.pageId} values={step.inputs} onChange={inputs => onChange({ inputs })} />;
  return <>
    {argumentsFor('required')}
    <StartupPageCompletion project={project} step={step} label="页面接入" onChange={onChange} />
    <details className="page-call-extra">
      <summary>更多设置<small>{step.cancel === 'title' ? '取消回标题' : '取消后继续'}{step.allowSkip && ' · 允许跳过'}</small></summary>
      {argumentsFor('optional')}
      <StartupPageExit step={step} label="页面接入" onChange={onChange} />
      <UiPageOpeningFields project={project} pageId={step.pageId} label="页面接入" waitOnly value={step.opening} onChange={value => onChange({ opening: startupPageOpening(value) })} />
    </details>
  </>;
}
