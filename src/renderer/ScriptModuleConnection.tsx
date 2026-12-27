import { useState } from 'react';
import { flushSync } from 'react-dom';
import { ArrowRight, ChevronDown, Settings2 } from 'lucide-react';
import { targets, type Project, type StoryNode } from '../core/model';
import { flowTransitionSummary, storyTransition } from '../core/flow-transitions';
import { setScriptModuleExitTarget, type ScriptModuleExit } from '../core/script-module-exits';
import type { StoryConnectionTarget } from '../core/story-connection-edit';
import { FlowTransitionInspector, originalStoryTransition } from './FlowTransitionInspector';
import type { Commit } from './editor';
import type { StudioEdge } from './SelectableEdge';
import type { AssetUrl } from './StageEditor';

function transitionEdge(source: StoryNode, port: string): StudioEdge {
  const target = targets(source).find(output => output.port === port)?.target;
  return { id: `module:${source.id}:${port}`, source: source.id, sourceHandle: port, target: target ?? '', type: 'studio', data: { label: '段落衔接', storySource: source.id, storyPort: port, storyTarget: target } };
}

export function ScriptModuleConnection({ project, source, passage, target, exit, active, options, activate, assetUrl, commit, select, inspect }: {
  project: Project; source: StoryNode; passage?: StoryNode; target?: StoryNode; exit: ScriptModuleExit;
  active: boolean; options: readonly StoryConnectionTarget[]; activate: () => void;
  assetUrl: AssetUrl; commit: Commit; select: (id: string) => void; inspect: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [originalExpanded, setOriginalExpanded] = useState(false);
  const [error, setError] = useState('');
  const targetId = targets(source).find(output => output.port === exit.port)?.target;
  const validTarget = target?.kind !== 'start' ? target : undefined;
  const folded = !!passage && passage.id !== source.id;
  const transition = storyTransition(source, exit.port);
  const original = originalStoryTransition(project, source, exit.port);
  const previousTransition = folded && passage ? storyTransition(passage, 'next') ?? originalStoryTransition(project, passage, 'next')?.transition : undefined;
  const displayTransition = transition ?? original?.transition ?? previousTransition;
  const targetLabel = validTarget?.name || (targetId ? '目标已不存在或不可用' : '未连接');
  const scene = validTarget && project.scenes.find(item => item.id === validTarget.sceneId);
  const currentLabel = scene ? `${scene.name} / ${targetLabel}` : targetLabel;
  const loadOptions = () => { if (!active) flushSync(activate); };
  const changeTarget = (next?: string) => {
    try {
      commit(next ? '修改模块后续目标' : '断开模块后续连接', draft => { setScriptModuleExitTarget(draft, exit, next); }, { separate: true });
      setError('');
    } catch (problem) { setError(problem instanceof Error ? problem.message : String(problem)); }
  };
  return <div className="script-module-connection" id={folded ? `node-${source.id}` : undefined}
    data-module-continuation data-module-continuation-owner={passage?.id ?? source.id}
    data-module-continuation-source={source.id} data-module-continuation-port={exit.port}
    data-module-inline-jump={folded ? source.id : undefined}
    onContextMenu={event => event.stopPropagation()}>
    <div className="script-module-connection-row">
      <span className="script-module-connection-label"><ArrowRight size={14} />{passage ? '说完后' : '前往'}</span>
      <select aria-label={passage ? '说完后前往' : '跳转目标'} data-module-continuation-target
        title={currentLabel} value={targetId ?? ''} onFocus={activate} onPointerDown={loadOptions} onMouseDown={loadOptions}
        onChange={event => changeTarget(event.target.value || undefined)}>
        <option value="">未连接</option>
        {targetId && (!active || !validTarget) && <option value={targetId} disabled={!validTarget}>{currentLabel}</option>}
        {active && options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select>
      <button type="button" className="script-module-transition-toggle" aria-label="过渡设置" aria-expanded={expanded}
        title="调整这次衔接的画面过渡" onClick={() => setExpanded(value => !value)}>
        <span>{flowTransitionSummary(displayTransition)}</span><ChevronDown size={13} style={{ transform: expanded ? 'rotate(180deg)' : undefined }} />
      </button>
      {source.kind === 'jump' && <button type="button" className="script-module-more" aria-label="跳转模块设置" title={folded ? `编辑原跳转模块：${source.name}` : '编辑跳转模块的参数与其他设置'} onClick={inspect}><Settings2 size={14} /></button>}
    </div>
    {error && <p className="danger-text" role="alert">{error}</p>}
    {expanded && <div className="script-module-transition-content">
      <FlowTransitionInspector project={project} edge={transitionEdge(source, exit.port)} showConnection={false} assetUrl={assetUrl} commit={commit}
        onLocateStory={select} onLocateGameFlow={() => {}} onInspectSource={inspect} report={setError} />
      {folded && passage && previousTransition && <div className="script-module-original-transition">
        <button type="button" className="text-button" aria-expanded={originalExpanded} onClick={() => setOriginalExpanded(value => !value)}>
          <ChevronDown size={13} style={{ transform: originalExpanded ? 'rotate(180deg)' : undefined }} />段落原有出口过渡 · {flowTransitionSummary(previousTransition)}
        </button>
        {originalExpanded && <FlowTransitionInspector project={project} edge={transitionEdge(passage, 'next')} showConnection={false} assetUrl={assetUrl} commit={commit}
          onLocateStory={select} onLocateGameFlow={() => {}} onInspectSource={() => {}} report={setError} />}
      </div>}
    </div>}
  </div>;
}
