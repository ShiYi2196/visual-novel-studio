import { useState } from 'react';
import type { BlueprintGraph, Project } from '../core/model';
import { parameterKindNames } from '../core/parameter-sets';
import { isStoryResult, setStartupBlueprintOutput, setStoryBlueprintOutput, storyResultParameters, type StoryCallSelection } from '../core/blueprint-results';
import { projectGraphs } from '../core/project-resources';
import { Field } from './components';
import type { Commit } from './editor';

export function StoryBlueprintResults({ project, call, commit }: { project: Project; call: StoryCallSelection; commit: Commit }) {
  const graph = projectGraphs(project).find(item => item.id === call.expected.blueprintId);
  if (!graph || graph.native || graph.uiPageId) return null;
  return <BlueprintCallResults key={graph.id} project={project} graph={graph} nodeId={call.nodeId} call={call} outputs={call.expected.outputs} commit={commit} />;
}

export function BlueprintCallResults({ project, graph, nodeId, outputs, beforeTitle, commit, call }: {
  project: Project; graph: BlueprintGraph; nodeId: string; outputs?: Record<string, string>; beforeTitle?: boolean; commit: Commit; call?: StoryCallSelection;
}) {
  const [error, setError] = useState('');
  const pins = graph.exposedOutputs.filter(isStoryResult);
  const stale = Object.keys(outputs ?? {}).filter(id => !pins.some(pin => pin.id === id));
  if (!pins.length && !stale.length) return null;
  const variables = storyResultParameters(project);
  const receivers = new Set(Object.values(outputs ?? {}));
  const resets = beforeTitle && variables.some(variable => receivers.has(variable.id) && !variable.persistent);
  const change = (outputId: string, receiver?: string) => {
    const expectedType = graph.exposedOutputs.find(pin => pin.id === outputId)?.dataType;
    const previousId = outputs && Object.hasOwn(outputs, outputId) ? outputs[outputId] : undefined;
    try {
      setError('');
      const selection = { graphId: graph.id, outputId, previousId, expectedType };
      commit(receiver ? '接收蓝图结果' : '取消接收蓝图结果', draft => {
        if (call) setStoryBlueprintOutput(draft, { ...call, ...selection }, receiver);
        else setStartupBlueprintOutput(draft, { nodeId, ...selection }, receiver);
      }, { separate: true });
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : '未能修改接收参数。');
    }
  };
  return <section className="blueprint-call-results" aria-label="接收结果">
    <h4>接收结果</h4>
    {pins.map(pin => {
      const current = outputs && Object.hasOwn(outputs, pin.id) ? outputs[pin.id] : '';
      const options = variables.filter(variable => variable.type === pin.dataType && (variable.id === current || !receivers.has(variable.id)));
      return <Field key={pin.id} label={pin.name} layout="stacked" labelContent={<>{pin.name} <span className="muted">{parameterKindNames[pin.dataType]}</span></>}>
        <select aria-label={'接收结果 ' + pin.name} value={current} onChange={event => change(pin.id, event.target.value || undefined)}>
          <option value="">不接收</option>
          {current && !options.some(variable => variable.id === current) && <option value={current} disabled>原参数不可用，请重新选择</option>}
          <option value="__create__">＋ 新建本局参数 · {pin.name}</option>
          {options.map(variable => <option key={variable.id} value={variable.id}>{variable.name}{variable.persistent ? '（本机保留）' : ''}</option>)}
        </select>
      </Field>;
    })}
    {stale.map(id => <button key={id} className="text-button" onClick={() => change(id)}>解除失效的接收 · {graph.exposedOutputs.find(pin => pin.id === id)?.name ?? id}</button>)}
    <p className="muted">蓝图结束后写入。未设置结果且没有默认值时，保留参数原值。</p>
    {resets && <p className="muted">开始新游戏会重置本局参数。要用于开局，请在「新游戏前」接收。</p>}
    {error && <p className="game-flow-error" role="alert">{error}</p>}
  </section>;
}
