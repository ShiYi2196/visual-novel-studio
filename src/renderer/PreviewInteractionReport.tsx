import { LocateFixed } from 'lucide-react';
import type { RuntimeEvent } from '../core/bridge';
import { conditionDescription, conditionParameterIds } from '../core/condition-description';
import { interactionObjectLabel } from '../core/interaction-object-preview';
import type { Condition, Project, StoryNode } from '../core/model';
import { parameterValueText } from '../core/parameter-sets';
import { previewVariableSample } from '../core/preview-variable-watch';

function ConditionReport({ project, condition, samples }: { project: Project; condition: Condition; samples: RuntimeEvent['variables'] }) {
  const current = conditionParameterIds(condition).map(id => {
    const variable = project.variables.find(item => item.id === id);
    if (!variable) return '参数已删除';
    const sample = previewVariableSample(variable, samples);
    const text = sample === undefined ? '未上报' : typeof sample === 'string' ? `“${sample}”` : parameterValueText(sample);
    return `${variable.name} ${text}`;
  });
  return <div className="play-hotspot-detail">
    <div>需要 {conditionDescription(project, condition)}</div>
    {!!current.length && <div>当前值 {current.join('，')}</div>}
  </div>;
}

export type LocateInteraction = (hotspotId: string) => void;

export function PreviewInteractionReport({ project, interaction, position, onLocate }: {
  project: Project; interaction: Extract<StoryNode, { kind: 'interaction' }>; position: RuntimeEvent;
  onLocate?: LocateInteraction;
}) {
  const { hotspots } = position;
  if (!hotspots || position.nodeId !== interaction.id) return null;
  return <div className="play-hotspots" role="region" aria-label="互动区域状态">
    <strong>可点击 {hotspots.filter(item => item.status === 'available').length} / {hotspots.length}</strong>
    <span>{interaction.timeoutSeconds > 0 ? `限时 ${interaction.timeoutSeconds} 秒` : '不限时'} · Esc 取消互动</span>
    <ul>{hotspots.map(item => {
      const region = interaction.hotspots.find(entry => entry.id === item.id);
      const character = region?.characterId && project.characters.find(actor => actor.id === region.characterId)?.name;
      const target = project.nodes.find(entry => entry.id === region?.target);
      return <li key={item.id} data-available={item.status === 'available'}>
        {region && onLocate ? <button type="button" className="play-hotspot-location" aria-label={`定位互动区域 ${region.name}`} title="暂停试玩，在舞台中检查这个区域" onClick={() => onLocate(item.id)}>
          <LocateFixed size={13} /><span>{region.name}</span>
        </button> : <span>{region?.name ?? '未知区域'}</span>}
        <span>{item.status === 'object' ? '跟随的对象不可见' : item.status === 'character' ? `${character || '角色'}未在场` : item.status === 'condition' ? '条件未满足' : `前往 ${target?.name ?? '未连接'}`}</span>
        {item.status === 'condition' && region?.condition && <ConditionReport project={project} condition={region.condition} samples={position.variables} />}
        {item.status === 'object' && region?.objectTarget && <div className="play-hotspot-detail">
          请检查「{interactionObjectLabel(project, region.objectTarget)}」{region.objectTarget.kind === 'scene' ? '是否位于当前画面内' : '的出场和离场时间'}。
        </div>}
      </li>;
    })}</ul>
  </div>;
}
