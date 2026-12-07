import { useState } from 'react';
import { GitBranch } from 'lucide-react';
import { makeId, type Project } from '../core/model';
import { cloneData } from '../core/project-mutation';
import { createUiActionModule } from '../core/ui-action-module';
import { editScenePointOperations, scenePointOperations } from '../core/scene-point-operations';
import { uiClickStepList } from '../core/ui-click-steps-authoring';
import { uiClickPlanRows } from '../core/ui-click-steps';
import { uiClickStepValues, type UiClickPlan } from '../core/ui-interaction-stack-schema';
import { uiValueSourceAtoms } from '../core/ui-value-stack-schema';
import { UiClickStepsRows } from './UiClickStepsRows';
import type { Commit } from './editor';
import './ui-click-steps.css';

export function ScenePointOperations({ project, presetId, pointId, commit, onOpenEvents, onOpenDefinition }: { project: Project; presetId: string; pointId: string; commit: Commit; onOpenEvents: () => void; onOpenDefinition?: (id: string) => void }) {
  const [expanded, setExpanded] = useState<string>(), [error, setError] = useState('');
  const { preset, button, plan } = scenePointOperations(project, presetId, pointId);
  if (!preset || !button) return null;
  const change = (edit: (plan: UiClickPlan) => void, separate = true, prepare?: (draft: Project) => void) => {
    try { const result = commit('编辑互动点操作', draft => { prepare?.(draft); editScenePointOperations(draft, presetId, pointId, edit); }, { separate }); if (result === false) return false; setError(''); return true; }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); return false; }
  };
  return <section className="ui-click-steps scene-point-operations" aria-label="互动点点击操作">
    <header className="ui-click-steps-heading"><strong>点击操作</strong><button type="button" className="text-button" onClick={onOpenEvents}><GitBranch size={14} />事件图</button></header>
    <UiClickStepsRows project={project} pageId={preset.pageId} component={button} plan={plan ?? { version: 1, id: 'empty', name: '点击操作', steps: [] }} expanded={expanded} onExpand={setExpanded} change={change} onOpenDefinition={onOpenDefinition}
      add={(create, branch, first) => { const id = makeId('step'); const applied = change(draft => { const steps = uiClickStepList(draft, branch); if (first) steps.unshift(create(id)); else steps.push(create(id)); }); if (applied) setExpanded(id); return applied; }}
      createModule={(implementation, branch) => { const id = makeId('step'); let graphId = ''; const applied = change(draft => uiClickStepList(draft, branch).push({ id, kind: 'module', graphId }), true, draft => { graphId = createUiActionModule(draft, implementation); }); if (applied) setExpanded(id); return applied; }}
      duplicate={(id, branch) => { let copyId: string | undefined; if (!change(draft => { const rows = uiClickStepList(draft, branch), index = rows.findIndex(row => row.id === id); if (index < 0) throw new Error('原操作已不存在。'); const copy = cloneData(rows[index]); const remap = new Map([...uiClickPlanRows({ steps: [copy] })].map(row => [row.id, makeId('step')])); for (const row of uiClickPlanRows({ steps: [copy] })) { row.id = remap.get(row.id)!; for (const [, stack] of uiClickStepValues(row)) for (const atom of uiValueSourceAtoms(stack.base)) if (atom.kind === 'stepOutput' && remap.has(atom.stepId)) atom.stepId = remap.get(atom.stepId)!; } rows.splice(index + 1, 0, copy); copyId = copy.id; })) return; setExpanded(copyId); return copyId; }}
      remove={(id, branch) => change(draft => { const rows = uiClickStepList(draft, branch), index = rows.findIndex(row => row.id === id); if (index >= 0) rows.splice(index, 1); })} />
    {error && <p role="alert">{error}</p>}
  </section>;
}
