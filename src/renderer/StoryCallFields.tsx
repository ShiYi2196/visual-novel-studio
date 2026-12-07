import type { Project, StoryNode } from '../core/model';
import { storyCallMembers } from '../core/story-call-scope';
import { Field, TargetSelect } from './components';

type StoryCall = Extract<StoryNode, { kind: 'call' }>;

export function StoryCallFields({ project, node, onChange }: { project: Project; node: StoryCall; onChange: (edit: (node: StoryCall) => void) => void }) {
  const mode = node.callScope?.kind ?? 'manual';
  const target = project.nodes.find(item => item.id === node.target);
  const scopeId = node.callScope?.id ?? '';
  const chooseScope = (kind: 'scene' | 'chapter', id: string, changed: StoryCall) => {
    changed.callScope = { kind, id };
    const members = storyCallMembers(project, changed.callScope);
    const firstScene = project.scenes.find(scene => kind === 'scene' ? scene.id === id : scene.chapterId === id && project.nodes.some(item => item.sceneId === scene.id));
    const candidates = project.nodes.filter(item => members.has(item.id) && item.sceneId === firstScene?.id);
    changed.target = candidates.find(item => item.kind === 'start')?.id ?? candidates[0]?.id;
  };
  return <>
    <Field label="调用范围"><select aria-label="调用范围" value={mode} onChange={event => onChange(changed => {
      const kind = event.target.value as typeof mode;
      if (kind === 'manual') { delete changed.callScope; return; }
      if (kind === 'passage') { changed.callScope = { kind, id: target?.storyOwnerId ?? target?.id ?? node.id }; return; }
      const scene = project.scenes.find(item => item.id === target?.sceneId) ?? project.scenes[0];
      if (scene) chooseScope(kind, kind === 'scene' ? scene.id : scene.chapterId, changed);
    })}><option value="passage">段落 · 结束自动返回</option><option value="scene">小章节 · 结束自动返回</option><option value="chapter">章节 · 结束自动返回</option><option value="manual">手动返回（旧行为）</option></select></Field>
    {mode === 'scene' || mode === 'chapter' ? <Field label="调用目标"><select aria-label="剧本调用目标" value={scopeId} onChange={event => onChange(changed => chooseScope(mode, event.target.value, changed))}>
      <option value="" disabled>选择{mode === 'scene' ? '小章节' : '章节'}</option>
      {(mode === 'scene' ? project.scenes : project.chapters).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></Field> : <Field label="调用目标"><TargetSelect project={project} value={node.target} label="剧本调用目标" onChange={value => onChange(changed => {
      changed.target = value;
      if (mode === 'passage') changed.callScope = { kind: 'passage', id: project.nodes.find(item => item.id === value)?.storyOwnerId ?? value ?? node.id };
    })} /></Field>}
  </>;
}
