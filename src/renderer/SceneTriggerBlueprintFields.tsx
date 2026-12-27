import { useMemo } from 'react';
import type { Project, SceneTraits } from '../core/model';
import { projectGraphs } from '../core/project-resources';
import { bindSceneTrigger, sceneEventChecker, sceneTriggerEvents, type SceneTriggerEvent } from '../core/scene-trigger-blueprints';
import { GraphResourceOptions } from './GraphResourceOptions';
import type { SceneWorldEdit } from './SceneWorldDialog';
import { useExtensionCapabilities } from './useExtensionCapabilities';

type Props = {
  project: Project; traits: SceneTraits; sceneId: string; objectId?: string; prefabId?: string;
  apply: SceneWorldEdit; openBlueprint?: (graphId: string) => void;
};

export function SceneTriggerBlueprintFields({ project, traits, sceneId, objectId, prefabId, apply, openBlueprint }: Props) {
  const capabilities = useExtensionCapabilities(project);
  const { graphs, options, check } = useMemo(() => {
    const graphs = projectGraphs(project);
    const check = sceneEventChecker(project);
    return { graphs, check, options: graphs.filter(graph => capabilities.canAddNode(graph.id) && !check(graph.id)) };
  }, [project, capabilities]);
  const object = objectId && project.scenes.find(scene => scene.id === sceneId)?.objects?.find(item => item.id === objectId);
  const target = { sceneId, objectId, prefabId };
  return <div className="scene-world-behavior" role="group" aria-label="触发区蓝图">
    {(Object.keys(sceneTriggerEvents) as SceneTriggerEvent[]).map(event => {
      const name = sceneTriggerEvents[event];
      const id = traits[event];
      const graph = id && graphs.find(item => item.id === id);
      const issue = id && check(id);
      const override = object && object.prefabId && object.overrides[event] !== undefined;
      return <div className="scene-world-field" key={event}>
        <span>{name}时执行{object && object.prefabId && id && !override ? ' · 沿用预制体' : ''}</span>
        <select aria-label={name + '时执行'} value={id ?? ''} onChange={change => {
          const graphId = change.currentTarget.value;
          apply('设置' + name + '触发区的蓝图', current => bindSceneTrigger(current, target, event, id, { graphId }));
        }}>
          <option value="">不执行蓝图</option>
          {issue && <option value={id} disabled>{graph ? graph.name + '（需调整）' : '蓝图已缺失'}</option>}
          {!issue && graph && !capabilities.canAddNode(graph.id) && <option value={graph.id} disabled>{graph.name}（已绑定）</option>}
          <GraphResourceOptions project={project} graphs={options} paths />
        </select>
        {issue && <p role="alert">{issue}</p>}
        <div className="scene-trigger-actions">
          {!id && <button className="small-button" type="button" title={'自动新建故事参数和蓝图，每次' + name + '时加 1。'}
            onClick={() => apply('创建' + name + '计数蓝图', current => bindSceneTrigger(current, target, event, id, { counter: true }))}>
            记录{name}次数
          </button>}
          {graph && openBlueprint && <button className="small-button" type="button" onClick={() => openBlueprint(graph.id)}>编辑{name}蓝图</button>}
          {override && <button className="small-button" type="button" onClick={() => apply('还原' + name + '事件', current => bindSceneTrigger(current, target, event, id, { inherit: true }))}>沿用预制体</button>}
        </div>
      </div>;
    })}
    <p>仅显示能立即完成的蓝图。可做判断、改参数或播放音效。</p>
  </div>;
}
