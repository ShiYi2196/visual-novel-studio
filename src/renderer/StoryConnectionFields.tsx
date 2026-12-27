import { ExternalLink } from 'lucide-react';
import { targets, type Project, type StoryNode } from '../core/model';
import { setStoryConnectionTarget, storyConnectionTargets } from '../core/story-connection-edit';
import { storyNodeLocation, storyPortLabel } from '../core/story-graph';
import type { Commit } from './editor';
import { Field } from './components';

export function StoryConnectionFields({ project, source, port, commit, onLocateStory, onInspectSource, report }: {
  project: Project; source: StoryNode; port: string; commit: Commit;
  onLocateStory: (id: string) => void; onInspectSource: () => void; report: (error: string) => void;
}) {
  const output = targets(source).find(item => item.port === port);
  const options = storyConnectionTargets(project);
  const target = options.find(option => option.id === output?.target);
  const sourceLocation = storyNodeLocation(project, source.id);
  const option = source.kind === 'choice' ? source.choices.find(item => item.id === port) : undefined;
  const hotspot = source.kind === 'interaction' ? source.hotspots.find(item => item.id === port) : undefined;
  const exit = source.kind === 'exploration' ? source.exits.find(item => item.id === port) : undefined;
  const trigger = exit && project.scenes.find(scene => scene.id === source.sceneId)?.objects?.find(object => object.id === exit.objectId);
  const guide = source.kind === 'condition'
    ? { text: `此线在条件${port === 'yes' ? '满足' : '不满足'}时执行；判断参数在来源节点设置。`, label: '编辑来源条件' }
    : option ? { text: `选项“${option.text || '未命名选项'}”的文字和出现条件在来源节点设置。`, label: '编辑来源选项' }
    : hotspot ? { text: '互动区域的名称、范围和触发条件在来源节点设置。', label: '编辑来源条件' }
    : exit ? { text: trigger ? '玩家进入「' + trigger.name + '」后沿此线前往后续剧情。' : '请在来源节点重新选择本场景的触发区。', label: '编辑探索出口' }
    : source.kind === 'set' && source.when ? { text: '修改状态的执行条件在来源节点设置。', label: '编辑来源条件' } : undefined;
  const changeTarget = (targetId?: string) => {
    try {
      commit(targetId ? '改接剧情连线' : '断开剧情连线', draft => { setStoryConnectionTarget(draft, source.id, port, targetId); }, { separate: true });
      report('');
    } catch (error) { report(error instanceof Error ? error.message : String(error)); }
  };
  return <section data-story-connection-fields data-story-connection-source={source.id} data-story-connection-port={port}>
    <dl className="flow-transition-route">
      <dt>从</dt><dd><button type="button" title={sourceLocation ? `${sourceLocation} / ${source.name}` : '定位来源剧情节点'} onClick={() => onLocateStory(source.id)}>{source.name}<ExternalLink size={12} /></button>{sourceLocation && <small className="flow-transition-note">{sourceLocation}</small>}</dd>
      <dt>出口</dt><dd>{storyPortLabel(source, port)}</dd>
      <dt>到</dt><dd>{target ? <button type="button" title="定位目标剧情节点" onClick={() => onLocateStory(target.id)}>{target.label}<ExternalLink size={12} /></button>
        : <span className="flow-transition-warning">{output?.target ? '目标已不存在或不可用' : '尚未连接'}</span>}</dd>
    </dl>
    <Field label="跳转目标" layout="stacked"><select aria-label="跳转目标" data-story-connection-target value={output?.target ?? ''} onChange={event => changeTarget(event.target.value || undefined)}>
      <option value="">断开连接</option>
      {output?.target && !target && <option value={output.target} disabled>目标已不存在或不可用 · {output.target}</option>}
      {options.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
    </select></Field>
    <p className="flow-transition-note">可选择跨章节点；改接保留当前出口与过渡。修改来源请拖动连线的源端点。</p>
    {guide && <div className="flow-transition-original" data-story-connection-source-guide><small>{guide.text}</small><button type="button" className="small-button" onClick={onInspectSource}><ExternalLink size={14} />{guide.label}</button></div>}
  </section>;
}
