import type { BlueprintGraph, BlueprintNode, Project } from '../core/model';
import { setStageObjectBlueprintProperty, stageObjectPropertyForNode } from '../core/stage-object-blueprint';
import { stageObjectOptions } from '../core/stage-object-options';
import { stageObjectProperties } from '../core/stage-object-schema';
import { Field } from './components';

export function StageObjectNodeFields({ project, graph, node, edit }: { project: Project; graph: BlueprintGraph; node: BlueprintNode; edit: (update: (node: BlueprintNode) => void) => void }) {
  if (node.type === 'getStageObject') {
    const choices = stageObjectOptions(project, graph), selected = String(node.properties.stageObjectId ?? '');
    return <Field label="目标舞台对象"><select aria-label="选择目标舞台对象" value={selected} onChange={event => edit(target => { target.properties.stageObjectId = event.target.value; })}>
      <option value="">请选择此小游戏已配置的舞台对象</option>
      {selected && !choices.some(object => object.id === selected) && <option value={selected}>舞台对象已失效 · {selected}</option>}
      {choices.map(object => <option key={object.id} value={object.id}>{object.label} · {object.subtitle}</option>)}
    </select></Field>;
  }
  if (node.type === 'getCurrentStageObject') return <small>从当前舞台组件事件取得；普通页面事件请用「获取舞台对象」。</small>;
  if (node.type === 'hideStageObject') return null;
  const property = stageObjectPropertyForNode(node);
  return <Field label="舞台属性"><select aria-label="选择舞台对象属性" value={property} onChange={event => {
    const next = event.target.value as keyof typeof stageObjectProperties;
    edit(target => setStageObjectBlueprintProperty(target, next));
  }}>{Object.entries(stageObjectProperties).filter(([key]) => node.type !== 'animateStageObject' || key !== 'visible').map(([key, info]) => <option key={key} value={key}>{info.label}</option>)}</select></Field>;
}
