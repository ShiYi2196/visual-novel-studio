import type { Project } from '../core/model';
import { gameCallTargets, type StoryNodeCreation } from '../core/story-node-creation';
import { nodeNames } from './editor';
import { useExtensionCapabilities } from './useExtensionCapabilities';

const common = ['choice', 'condition', 'set', 'call', 'return', 'interaction', 'exploration', 'end'] as const;
const flow = ['passage', ...common, 'jump', 'chapterTitle'] as const;

export function AddStoryNode({ project, addNode, canvas = false }: {
  project: Project; addNode: (choice: StoryNodeCreation) => void; canvas?: boolean;
}) {
  const capabilities = useExtensionCapabilities(project);
  const targets = gameCallTargets({ ...project, minigames: project.minigames.filter(game => game.mode === 'blueprint') }, capabilities);
  const options = canvas ? flow : common;
  return <select aria-label="添加剧情节点" value="" onChange={event => {
    const value = event.currentTarget.value;
    const choice = flow.find(kind => kind === value) ?? targets.find(item => `${item.template}:${item.id}` === value);
    if (choice) addNode(choice);
  }}>
    <option value="">{canvas ? '添加剧情节点…' : '更多情节…'}</option>
    {options.map(kind => <option key={kind} value={kind}>{kind === 'interaction' ? '点击互动（剧情热区）' : nodeNames[kind]}</option>)}
    {!canvas && <optgroup label="更多流程"><option value="jump">独立跳转</option></optgroup>}
    {(['preset', 'custom'] as const).map(template => {
      const items = targets.filter(item => item.template === template);
      return items.length > 0 && <optgroup key={template} label={template === 'preset' ? '调用玩法预设' : '调用已有小游戏'}>
        {items.map(item => {
          const source = template === 'preset' && capabilities.byProjectId.get(item.id)?.source;
          return <option key={item.id} value={`${template}:${item.id}`}>{item.name}{source && ` · ${source.name}`}</option>;
        })}
      </optgroup>;
    })}
  </select>;
}
