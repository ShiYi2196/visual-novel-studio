import { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { RuntimeEvent } from '../core/bridge';
import type { Project } from '../core/model';
import { previewSceneObjects } from '../core/scene-world-preview';
import { movementHint } from '../core/scene-movement';

export function PreviewSceneWatch({ project, position, world }: {
  project: Project; position: RuntimeEvent; world: NonNullable<RuntimeEvent['sceneWorld']>;
}) {
  const [expanded, setExpanded] = useState(false);
  const objects = useMemo(() => previewSceneObjects(project, world.sceneId), [project, world.sceneId]);
  const exploration = useMemo(() => project.nodes.some(node => node.sceneId === world.sceneId && node.kind === 'exploration'), [project.nodes, world.sceneId]);
  const movers = world.movers ?? (world.playerId && world.x !== undefined && world.y !== undefined
    ? [{ id: world.playerId, x: world.x, y: world.y }] : []);
  const triggers = objects.filter(object => object.collision === 'trigger' && object.triggerVariableId);
  if (!objects.length) return null;
  return <section className="component-watch" aria-label="场景对象监视器">
    <button type="button" className="component-watch-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      <ChevronRight size={14} aria-hidden="true" />场景对象<span>{objects.length} 个对象 · {triggers.length} 个触发区</span>
    </button>
    {expanded && <>
      {movers.map(mover => {
        const player = objects.find(object => object.id === mover.id);
        if (!player) return null;
        const control = player.control ?? 'scene';
        const keys = { arrows: '方向键', wasd: 'WASD', ijkl: 'IJKL', scene: '场景控制' }[control];
        return <p key={player.id}>{player.name} · 横向 {Math.round(mover.x)} px · 纵向 {Math.round(mover.y)} px{movers.length > 1 || control !== 'scene' ? ' · ' + keys : ''}</p>;
      })}
      {!!movers.length && <p>{exploration ? '仅自由探索时可移动。' : '手动阅读时可移动。'}{objects.some(object => object.speed && (!object.control || object.control === 'scene'))
        && movementHint(project.scenes.find(scene => scene.id === world.sceneId)?.movement)}</p>}
      <div className="component-watch-list">
        {triggers.map(object => <p key={object.id}>{object.name} · {project.variables.find(variable => variable.id === object.triggerVariableId)?.name}：
          {position.variables?.[object.triggerVariableId!] === true ? '是' : '否'}</p>)}
      </div>
    </>}
  </section>;
}
