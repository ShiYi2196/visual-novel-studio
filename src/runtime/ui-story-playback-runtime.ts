import type { Project } from '../core/model';
import { projectGraphs } from '../core/project-resources';
import { uiClickPlanRows } from '../core/ui-click-steps';
import { pageSupportsSystemRole, systemPageTarget } from '../core/ui-system-presenters';
import { pythonLiteral } from './literals';

export function uiStoryPlaybackRuntime(project: Project) {
  const graphs = projectGraphs(project);
  if (!graphs.some(graph => graph.nodes.some(node => node.type === 'playStory')) && !project.ui.clickPlans?.some(plan => {
    for (const step of uiClickPlanRows(plan)) if (step.kind === 'playStory') return true;
    return false;
  })) return '';
  const foreground = new Set(graphs.filter(graph => graph.nodes.some(node => ['playStory', 'showUiPage', 'runClickPlan'].includes(node.type))).map(graph => graph.id));
  for (let previous = -1; previous !== foreground.size;) {
    previous = foreground.size;
    for (const graph of graphs) if (graph.nodes.some(node => ['callFunction', 'callMacro'].includes(node.type) && foreground.has(String(node.properties.graphId)))) foreground.add(graph.id);
  }
  const pages = ['ui:say', ...project.ui.customPages.map(page => page.id)].filter(id => id !== project.gameRuntime?.pageId && (!id.startsWith('ui:') || pageSupportsSystemRole(project, id, 'say')));
  return `default vn_story_dialogue_page = None
default vn_story_hidden_pages = ()
default vn_story_jobs = {}
default vn_story_call_depth = None

init python:
    vn_story_graphs = frozenset(${pythonLiteral([...foreground])})
    vn_story_targets = frozenset(${pythonLiteral(project.nodes.filter(node => node.kind === 'passage').map(node => node.id))})
    vn_story_dialogue_pages = frozenset(${pythonLiteral(pages)})

    def vn_story_dialogue_target(page):
        page = ${pythonLiteral(systemPageTarget(project, 'say'))} if page is None else page
        if page not in vn_story_dialogue_pages: raise ValueError("所选页面不能呈现剧情对白。")
        return page

    def vn_story_context_problem():
        if getattr(store, "main_menu", False) or renpy.context_nesting_level() != 0:
            return "请在开始游戏后的剧情页面播放剧情；标题或独立系统菜单没有可保存的剧情调用栈。"
        return None

    def vn_story_refuse(reason):
        renpy.log("VNS 播放剧情：" + reason)
        renpy.notify(reason)
        if vn_bp_task is not None: vn_bp_task["storyRefused"] = reason

    def vn_story_enqueue(job):
        global vn_story_jobs
        problem = vn_story_context_problem()
        if problem: raise ValueError(problem)
        if len(vn_story_jobs) >= 32: raise ValueError("同时等待的剧情调用过多。")
        handle = __import__("uuid").uuid4().hex
        vn_story_jobs = dict(vn_story_jobs, **{handle: dict(job, status="queued", sourceLine=(vn_current_node, vn_current_line))})
        renpy.restart_interaction()
        return handle

    def vn_story_step_begin(node_id, page, mode, task, unified=False, transition=None):
        problem = vn_story_target_problem(node_id, mode, unified)
        if problem: raise ValueError(problem)
        if unified and mode == "jump" and main_menu:
            vn_start_new_game(dict(nodeId=node_id, dialoguePageId=page, transition=transition))
            raise ValueError("未能开始新游戏。")
        return vn_story_enqueue(dict(node=node_id, page=vn_story_dialogue_target(page), mode=mode, task=task, unified=unified, transition=transition))

    def vn_story_target_problem(node_id, mode, unified=False):
        if not isinstance(node_id, str) or node_id not in (vn_new_game_nodes if unified else vn_story_targets) or mode not in ("call", "jump"):
            return "剧情目标段落或播放方式无效。"
        return None

    def vn_story_return_at_end():
        return vn_story_call_depth is not None and len(renpy.get_return_stack()) == vn_story_call_depth

    def vn_story_take(handle):
        global vn_story_jobs
        job = vn_story_jobs.get(handle)
        if job and job["status"] == "returned":
            vn_story_event_finished(handle)
            return True
        if not job: raise ValueError("剧情调用已结束。")
        return False

    def vn_story_native_page_held(session):
        if not session or session.get("closed") or session.get("navigation") is not None or vn_ui_native_page_context(session) is None: return False
        if session.get("page") != "ui:say" and session.get("systemRole") != "say": return False
        return any(job.get("status") in ("playing", "returned", "restoring") and job.get("sourceLine") is not None and not job.get("leaseRestored") and (job.get("task") or {}).get("native") is session for job in vn_story_jobs.values())

    def vn_story_restore_native_page(page_id, screen):
        global vn_story_jobs
        if screen is None: return None
        for handle, job in reversed(list(vn_story_jobs.items())):
            session = (job.get("task") or {}).get("native")
            if job.get("status") not in ("returned", "restoring") or not vn_story_native_page_held(session): continue
            if session["page"] != page_id or session["owner"] is not renpy.context() or job.get("sourceLine") != (vn_current_node, vn_current_line): continue
            if tuple(session["screen"]) != tuple(screen.screen_name) or session["layer"] != screen.layer: continue
            if vn_ui_native_page_sessions.get(session["token"]) is not session: continue
            screen.scope["_vn_native_page_tokens"] = dict(screen.scope.get("_vn_native_page_tokens", {}), **{page_id: session["token"]})
            vn_story_jobs = dict(vn_story_jobs, **{handle: dict(job, leaseRestored=True)}) if job["status"] == "returned" else {key: value for key, value in vn_story_jobs.items() if key != handle}
            return session
        return None

    def vn_story_event_finished(handle):
        global vn_story_jobs
        job = vn_story_jobs.get(handle)
        if not job: return
        if vn_story_native_page_held((job.get("task") or {}).get("native")):
            vn_story_jobs = dict(vn_story_jobs, **{handle: dict(job, status="restoring")})
        else:
            vn_story_jobs = {key: value for key, value in vn_story_jobs.items() if key != handle}

    def vn_story_dispatch():
        global vn_story_jobs
        if renpy.context_nesting_level() != 0: return
        for handle, job in list(vn_story_jobs.items()):
            if job["status"] != "queued": continue
            if not vn_bp_task_alive(job.get("task")):
                vn_story_jobs = {key: value for key, value in vn_story_jobs.items() if key != handle}
                continue
            vn_story_jobs = dict(vn_story_jobs, **{handle: dict(job, status="playing")})
            renpy.call("vn_story_foreground", handle, job, from_current=True)

    config.always_shown_screens.append("vn_story_dispatch_clock")

screen vn_story_dispatch_clock():
    zorder 220
    if renpy.context_nesting_level() == 0 and any(job["status"] == "queued" for job in vn_story_jobs.values()):
        timer .001 repeat True action Function(vn_story_dispatch, _update_screens=False)

label vn_story_foreground(_vn_story_handle, _vn_story_job):
    if "label" in _vn_story_job:
        call vn_ui_blueprint_call(_vn_story_job["label"], {}, _vn_story_job["values"], vn_ui_component_inputs=_vn_story_job["arguments"], vn_bp_task=_vn_story_job["task"], vn_ui_lifecycle_context=_vn_story_job["lifecycle"]) from vn_story_event_return
        $ vn_story_event_finished(_vn_story_handle)
    else:
        call vn_story_play(_vn_story_job["node"], _vn_story_job["page"], _vn_story_job["mode"], _vn_story_job.get("unified", False), _vn_story_job.get("transition")) from vn_story_steps_return
        $ vn_story_jobs = dict(vn_story_jobs, **{_vn_story_handle: dict(_vn_story_job, status="returned")})
    return

label vn_story_play(_vn_story_node, _vn_story_page=None, _vn_story_mode="call", _vn_story_unified=False, _vn_story_transition=None):
    if vn_story_target_problem(_vn_story_node, _vn_story_mode, _vn_story_unified):
        $ raise ValueError("剧情目标段落或播放方式无效。")
    $ vn_story_entry_transition(_vn_story_transition)
    if _vn_story_mode == "jump":
        $ vn_new_game_initializing = False
        $ _vn_story_page = vn_story_dialogue_target(_vn_story_page)
        $ vn_bp_async_clear()
        $ vn_ui_clear_pages()
        $ vn_story_jobs = {}
        $ vn_story_hidden_pages = ()
        $ vn_story_call_depth = None
        $ vn_bp_task = None
        $ vn_bp_wait = None
        $ vn_bp_frame = None
        $ vn_ui_lifecycle_context = None
        $ renpy.set_return_stack([])
        $ vn_story_dialogue_page = _vn_story_page
        jump expression "vn_node_" + _vn_story_node
    $ renpy.dynamic("vn_current_node", "vn_current_line", "vn_current_speaker", "vn_current_scene", "vn_scene_parameters", "vn_current_voice_log", "vn_line_dialogue", "vn_retained_dialogue", "vn_retained_look", "vn_showing_retained", "vn_game_line", vn_bp_task=None, vn_bp_wait=None, vn_bp_frame=None, vn_ui_lifecycle_context=None, vn_story_dialogue_page=vn_story_dialogue_target(_vn_story_page), vn_story_hidden_pages=tuple((page, vn_ui_page_token(page)) for page in vn_ui_page_order))
    $ renpy.dynamic(vn_story_call_depth=len(renpy.get_return_stack()) + 1 if _vn_story_unified else None)
    call expression "vn_node_" + _vn_story_node from vn_story_passage_return
    return
`;
}
