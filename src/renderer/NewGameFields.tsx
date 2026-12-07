import type { Project } from '../core/model';
import type { NewGameOptions } from '../core/new-game-schema';
import { newGameInitializers, newGameProblems } from '../core/new-game';
import { BlueprintValueInput } from './BlueprintValueInput';
import { StoryEntryFields, StoryEntryTransitionFields } from './StoryPlaybackFields';

export function NewGameFields({ project, value, onChange, hideInputs = false }: { project: Project; value?: NewGameOptions; onChange: (options: NewGameOptions | undefined) => void; hideInputs?: boolean }) {
  const graphs = newGameInitializers(project), graph = graphs.find(graph => graph.id === value?.graphId);
  const change = (next: NewGameOptions) => onChange(next.graphId || next.target || next.transition || next.resetParameters === false ? next : undefined);
  return <div className="story-playback-fields" data-new-game-fields>
    <label className="story-playback-check"><input type="checkbox" checked={value?.resetParameters !== false} onChange={event => change({ ...value, resetParameters: event.currentTarget.checked ? undefined : false })} /><span>重置本局参数</span></label>
    <label>初始化蓝图<select aria-label="新游戏初始化蓝图" value={value?.graphId ?? ''} onChange={event => change({ ...value, graphId: event.currentTarget.value || undefined, inputs: undefined })}>
      <option value="">沿用作品「新游戏前流程」</option>{value?.graphId && !graph && <option value={value.graphId} disabled>原初始化蓝图不可用</option>}{graphs.map(graph => <option value={graph.id} key={graph.id}>{graph.name}</option>)}
    </select></label>
    {!hideInputs && graph?.exposedInputs.filter(pin => !['exec', 'uiObject', 'stageObject', 'list'].includes(pin.dataType)).map(pin => <label key={pin.id}>{pin.name}<BlueprintValueInput project={project} label={`初始化输入 ${pin.name}`} type={pin.dataType} value={value?.inputs?.[pin.id] ?? pin.defaultValue} onChange={input => {
      const inputs = { ...value?.inputs };
      if (input === undefined) delete inputs[pin.id]; else inputs[pin.id] = input;
      change({ ...value, inputs: Object.keys(inputs).length ? inputs : undefined });
    }} /></label>)}
    <StoryEntryFields project={project} allowDefault value={value?.target} onChange={target => change({ ...value, target })} />
    <details open={value?.transition ? true : undefined}><summary>更多设置</summary><StoryEntryTransitionFields value={value?.transition} onChange={transition => change({ ...value, transition })} /></details>
    <small>{value?.resetParameters === false ? '带入随存档参数的当前值，再执行初始化。' : '恢复随存档参数的设计初始值，再执行初始化。'}指定蓝图替代作品的新游戏前流程；本机数据与已有存档保留。</small>
    {!hideInputs && newGameProblems(project, value ?? {}).map(issue => <small role="status" key={issue}>{issue}</small>)}
  </div>;
}
