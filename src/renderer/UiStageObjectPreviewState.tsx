import { useMemo } from 'react';
import type { Project } from '../core/model';
import type { ComponentRuntimeSnapshot } from '../core/component-v2-state';
import { projectGraphs } from '../core/project-resources';
import { projectStageObjects } from '../core/stage-object-projection';

export function UiStageObjectPreviewState({ project, runtime }: { project: Project; runtime: ComponentRuntimeSnapshot }) {
  const graphs = useMemo(() => new Map(projectGraphs(project).map(graph => [graph.id, graph])), [project]);
  const objects = useMemo(() => new Map(projectStageObjects(project).map(object => [object.id, object.label])), [project]);
  const instances = Object.values(runtime.instances).filter(instance => instance.identity.hostId.startsWith('stage:'));
  return <details className="ui-stage-object-preview-state"><summary>舞台组件测试值 · {instances.length} 个实例</summary>
    {instances.length ? instances.map(instance => {
      const graph = graphs.get(instance.graphId);
      const definition = graph?.componentDefinition?.version === 2 ? graph.componentDefinition : undefined;
      return <section key={JSON.stringify(instance.identity)} data-stage-component-state={instance.identity.mountId}>
        <strong>{objects.get(instance.identity.hostId) ?? '舞台对象'} · {graph?.name ?? '组件'}</strong>
        {Object.keys(instance.state).length ? <dl>{Object.entries(instance.state).map(([id, value]) => <div key={id}>
          <dt>{definition?.state?.find(field => field.id === id)?.name ?? id}</dt>
          <dd><output data-component-state-field={id}>{typeof value === 'object' ? JSON.stringify(value) : String(value)}</output></dd>
        </div>)}</dl> : <p className="muted">此组件没有私有状态。</p>}
      </section>;
    }) : <p className="muted">此玩法尚无舞台组件实例。请检查挂载，并选择对象已上场的参考台词。</p>}
  </details>;
}
