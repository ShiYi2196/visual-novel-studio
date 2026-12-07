import type { Project } from '../core/model';
import { storyCallMembers } from '../core/story-call-scope';
import { pythonBlockLiteral } from './literals';

export function createStoryCallRuntime(project: Pick<Project, 'nodes' | 'scenes' | 'chapters'>): string {
  if (!project.nodes.some(node => node.kind === 'call' && node.callScope)) return '';
  const calls = Object.fromEntries(project.nodes.filter(node => node.kind === 'call').map(node => [node.id, node.callScope ? [...storyCallMembers(project, node.callScope)] : null]));
  return `default vn_scoped_story_frames = ()

init python:
    vn_scoped_story_calls = ${pythonBlockLiteral(calls, 1)}

    def vn_scoped_story_current():
        global vn_scoped_story_frames
        returns = renpy.get_return_stack()
        vn_scoped_story_frames = tuple(frame for frame in vn_scoped_story_frames if frame["depth"] <= len(returns) and returns[frame["depth"] - 1] == frame["return"])
        if vn_scoped_story_frames and vn_scoped_story_frames[-1]["depth"] == len(returns):
            return vn_scoped_story_frames[-1]
        return None

    def vn_scoped_story_enter(call_id):
        global vn_scoped_story_frames
        vn_scoped_story_current()
        if len(vn_scoped_story_frames) >= 32:
            raise ValueError("剧本调用超过32层。")
        frame = {"call": call_id, "depth": len(renpy.get_return_stack()) + 1, "return": "vn_return_" + call_id}
        vn_scoped_story_frames = vn_scoped_story_frames + (frame,)

    def vn_scoped_story_boundary(target):
        frame = vn_scoped_story_current()
        members = vn_scoped_story_calls.get(frame["call"]) if frame else None
        return members is not None and target not in members

    def vn_scoped_story_return():
        global vn_scoped_story_frames
        if vn_scoped_story_current():
            vn_scoped_story_frames = vn_scoped_story_frames[:-1]
`;
}
