import { useContext, useState, type DragEvent, type ReactNode } from 'react';
import { ExternalLink, Link2Off } from 'lucide-react';
import { BLUEPRINT_MEMBER_MIME, parseBlueprintMemberReference, type BlueprintMemberReference } from '../core/blueprint-member-access';
import type { Project, Variable } from '../core/model';
import { ParameterNavigation } from './ParameterNavigation';
import './parameter-reference-field.css';

export function dragProjectParameter(event: DragEvent, project: Project, variable: Variable) {
  const reference: BlueprintMemberReference = { version: 1, projectId: project.id, kind: 'variable', scope: variable.persistent ? 'player' : 'project', id: variable.id };
  event.dataTransfer.setData(BLUEPRINT_MEMBER_MIME, JSON.stringify(reference));
  event.dataTransfer.effectAllowed = 'copy';
}

export function ParameterReferenceField({ project, label, allowed, value, change, locate, children, footer }: {
  project: Project; label: string; allowed: readonly Variable[]; value?: string; change: (id?: string) => void;
  locate?: (id: string) => void; children: ReactNode; footer?: ReactNode;
}) {
  const navigation = useContext(ParameterNavigation), [problem, setProblem] = useState('');
  const variable = allowed.find(item => item.id === value), open = locate ?? navigation;
  const accepts = (event: DragEvent<HTMLDivElement>) => event.dataTransfer.types.includes(BLUEPRINT_MEMBER_MIME) && !event.currentTarget.closest('fieldset:disabled,[inert]');
  return <div className="parameter-reference-field" data-parameter-drop={label} onDragOver={event => {
    if (accepts(event)) { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'copy'; }
  }} onDrop={event => {
    if (!accepts(event)) return;
    event.preventDefault(); event.stopPropagation();
    try {
      const ref = parseBlueprintMemberReference(event.dataTransfer.getData(BLUEPRINT_MEMBER_MIME));
      if (ref.projectId !== project.id || ref.kind !== 'variable' || ref.scope !== 'project' && ref.scope !== 'player') throw new Error('请选择当前作品的参数。');
      const target = allowed.find(item => item.id === ref.id && (!!item.persistent === (ref.scope === 'player')));
      if (!target) throw new Error('参数类型、作用域或读写权限与此字段不符。');
      setProblem(''); if (value !== target.id) change(target.id);
    } catch (error) { setProblem(error instanceof Error ? error.message : String(error)); }
  }}>
    {children}
    {(footer || value) && <div className="parameter-reference-tools">{footer}{value && <>
      {variable && open && <button type="button" className="icon-button" aria-label={`查看${label}关联参数`} title={`定位或拖动参数：${variable.name}`} draggable onDragStart={event => dragProjectParameter(event, project, variable)} onClick={() => open(value)}><ExternalLink size={13} /></button>}
      <button type="button" className="icon-button" aria-label={`清除${label}关联参数`} title="清除关联，沿用默认值" onClick={() => { setProblem(''); change(); }}><Link2Off size={13} /></button>
    </>}</div>}
    {problem && <small role="status">{problem}</small>}
  </div>;
}
