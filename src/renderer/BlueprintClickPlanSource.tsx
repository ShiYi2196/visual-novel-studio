import { useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Copy, Save, X } from 'lucide-react';
import { blueprintClickPlanInstalled, editBlueprintClickPlanSource } from '../core/blueprint-click-plan-source';
import { interactionBlueprintProject } from '../core/blueprint-interaction';
import type { BlueprintGraph, BlueprintNode, Project } from '../core/model';
import { sameProjectValue } from '../core/project-history';
import { cloneData } from '../core/project-mutation';
import { uiClickStepBranches, uiClickStepLabel } from '../core/ui-click-steps';
import { uiClickPlanUsageCount } from '../core/ui-click-steps-authoring';
import type { UiClickPlan, UiClickStep } from '../core/ui-interaction-stack-schema';
import { componentName } from '../core/ui-names';
import { uiPage } from '../core/ui-pages';
import { uiRepeatRow } from '../core/ui-repeat';
import { immutableAuthoringIndex } from './authoring-index';
import { IconButton } from './components';
import { clickStepValueOptions, UiClickStepFields } from './UiClickStepsFields';
import { UiValueSourceEditor } from './UiValueSourceEditor';
import { WorkbenchDialog } from './WorkbenchDialog';
import './ui-click-steps.css';
import './blueprint-click-plan-source.css';

export interface ClickPlanSourceProps {
  project: Project; graph: BlueprintGraph; node: BlueprintNode; source: UiClickPlan;
  commit: (label: string, change: (draft: Project) => void, options: { separate: true }) => boolean;
  commitProblem: () => string | undefined; openGraph: (id: string) => void; onClose: () => void;
}

function SourceStep({ title, initiallyOpen = false, children }: { title: string; initiallyOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(initiallyOpen);
  return <details open={open} onToggle={event => { if (event.currentTarget === event.target) setOpen(event.currentTarget.open); }}><summary>{title}</summary>{open && children}</details>;
}

export function BlueprintClickPlanSource({ project: original, graph, node, source, commit, commitProblem, openGraph, onClose }: ClickPlanSourceProps) {
  const [before] = useState(() => cloneData(source));
  const [draft, setDraft] = useState(before);
  const [usages] = useState(() => uiClickPlanUsageCount(original, source.id));
  const [error, setError] = useState(''), [confirmShared, setConfirmShared] = useState(false);
  const project = useMemo(() => interactionBlueprintProject(original, { uiInstanceId: graph.uiInstanceId }), [original, graph.uiInstanceId]);
  const choices = useMemo(() => Array.from(immutableAuthoringIndex.ui(project).byPage).flatMap(([pageId, peers]) => graph.uiPageId && graph.uiPageId !== pageId ? [] : peers.flatMap(component => component.kind === 'button' && !uiRepeatRow(peers, component) ? [{ id: JSON.stringify([pageId, component.id]), pageId, component }] : [])), [project, graph.uiPageId]);
  const [choice, setChoice] = useState(() => (choices.find(item => item.component.blueprintId === graph.id) ?? choices[0])?.id);
  const context = choices.find(item => item.id === choice), pageId = graph.uiPageId ?? context?.pageId ?? '';
  const dirty = !sameProjectValue(draft, before), installed = blueprintClickPlanInstalled(project, before.id);
  const change = (edit: (next: UiClickPlan) => void) => {
    const next = cloneData(draft); edit(next); setDraft(next); setError(''); setConfirmShared(false); return true;
  };
  const save = (scope: 'node' | 'shared') => {
    const accepted = commit(scope === 'node' ? '为蓝图节点另存步骤预设' : '更新共享步骤预设', work => {
      editBlueprintClickPlanSource(work, graph.id, node.id, before, draft, scope, { usages, pageId: pageId || undefined });
    }, { separate: true });
    if (accepted) onClose(); else setError(commitProblem() || '修改未应用，请核对预设后重试。');
  };
  const openDefinition = (id: string) => { if (dirty) setError('有尚未保存的修改。请先保存或放弃修改再打开蓝图。'); else { onClose(); openGraph(id); } };
  const fields = (step: UiClickStep, parent?: { id: string; value: string | boolean }) => context && <UiClickStepFields project={project} pageId={pageId} component={context.component} plan={draft} step={step} inBranch={!!parent} onOpenDefinition={openDefinition} onChange={next => change(plan => {
    const top = parent && plan.steps.find(item => item.id === parent.id);
    const rows = !parent ? plan.steps : top && uiClickStepBranches(top).find(branch => branch.value === parent.value)?.steps;
    const index = rows?.findIndex(row => row.id === step.id) ?? -1;
    if (rows && index >= 0) rows[index] = next;
  })} />;
  const options = useMemo(() => clickStepValueOptions(project, draft), [project, draft]);
  return createPortal(<WorkbenchDialog label="编辑步骤预设内容" onCancel={onClose}>
    <section className="blueprint-click-plan-source" data-blueprint-click-plan-source={source.id}>
      <header><h2>{before.name}</h2><IconButton title="关闭预设编辑" onClick={onClose}><X size={16} /></IconButton></header>
      <div className="ui-click-steps blueprint-click-plan-source-body">
        {choices.length > 0 && <label className="ui-click-steps-field">页面预览上下文<select aria-label="页面预览上下文" value={choice ?? ''} onChange={event => { setChoice(event.currentTarget.value); setConfirmShared(false); }}>
          {choices.map(item => <option key={item.id} value={item.id}>{uiPage(project, item.pageId)?.name ?? item.pageId} · {componentName(item.component)}</option>)}
        </select></label>}
        {!context && draft.steps.length > 0 && <p role="status">没有可预览的普通按钮，步骤参数暂不可编辑。</p>}
        {draft.steps.map((step, index) => <SourceStep key={step.id} initiallyOpen={draft.steps.length === 1} title={`${index + 1}. ${uiClickStepLabel(project, step)}${step.enabled === false ? '（已停用）' : ''}`}>
          {fields(step)}{uiClickStepBranches(step).map(branch => <section className="ui-click-steps-branch" key={String(branch.value)}><strong>分支：{String(branch.value)}</strong>
            {branch.steps.map(child => <SourceStep key={child.id} title={uiClickStepLabel(project, child)}>{fields(child, { id: step.id, value: branch.value })}</SourceStep>)}
          </section>)}
        </SourceStep>)}
        {draft.outputs?.map(port => <section key={port.id} className="ui-click-steps-value"><strong>输出：{port.name}</strong>
          <UiValueSourceEditor project={project} pageId={pageId || undefined} options={options} label={port.name} type={port.type} itemType={port.itemType} value={port.value} staticValue={port.defaultValue} onChange={value => {
            if (!value) { setError('输出必须保留一个来源。'); return false; }
            return change(plan => { plan.outputs!.find(item => item.id === port.id)!.value = value; });
          }} />
        </section>)}
        {!draft.steps.length && !draft.outputs?.length && <p className="muted">该预设没有步骤或输出。</p>}
        {installed && <p className="muted">此预设来自扩展，只能为当前节点另存副本。</p>}
        {error && <p role="alert">{error}</p>}
      </div>
      <footer><button type="button" className="text-button" data-dialog-initial onClick={onClose}>{dirty ? '放弃修改' : '关闭'}</button>
        <button type="button" className="small-button" onClick={() => save('node')}><Copy size={13} />仅为此节点另存副本</button>
        {!installed && <button type="button" className="small-button" disabled={!dirty} onClick={() => usages > 1 && !confirmShared ? setConfirmShared(true) : save('shared')}><Save size={13} />{confirmShared ? '确认更新全部调用' : `更新预设（${usages} 处调用）`}</button>}
      </footer>
    </section>
  </WorkbenchDialog>, document.body);
}
