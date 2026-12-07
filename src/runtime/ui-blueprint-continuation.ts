import type { Project } from '../core/model';
import { behaviorScriptProblem } from '../core/behavior-script';
import { visitBlueprintOperationClosure } from '../core/blueprint-operation-closure';
import { blueprintTaskOperationSupported } from '../core/blueprint-tasks';
import { projectGraphs } from '../core/project-resources';
import { pythonBlockLiteral } from './literals';

export function uiBlueprintContinuationPlan(project: Project) {
  const entries: Record<string, Record<string, string>> = {}, boundaries: Record<string, Record<string, string>> = {};
  for (const graph of projectGraphs(project)) {
    if (graph.native || graph.script || graph.timeline) continue;
    for (const entry of graph.nodes.filter(node => ['event', 'eventClick', 'eventButton'].includes(node.type))) {
      let waiting = false;
      const problems = new Set<string>();
      const closure = visitBlueprintOperationClosure(project, graph, entry, (owner, node, executing) => {
        if (executing && ['confirmMessage', 'openDataDialog', 'runClickPlan'].includes(node.type)) waiting = true;
        if (owner.id === graph.id && node.id === entry.id) return;
        if (!blueprintTaskOperationSupported(node)) problems.add('“' + node.name + '”需要原生前台调用栈');
        if (owner.componentDefinition?.version === 2 && node.type === 'runClickPlan') problems.add('受限组件不能间接执行步骤预设');
      }, { followTasks: true, onGraph: owner => {
        if (owner.native || owner.timeline) problems.add('高级代码或演出时间轴需要原生前台调用栈');
        const problem = behaviorScriptProblem(owner);
        if (problem) problems.add(problem);
      } });
      if (!waiting) continue;
      for (const problem of closure) problems.add(problem.kind === 'recursion' ? '调用路线含递归' : problem.kind === 'limit' ? '调用路线超过可验证范围' : '调用模块或入口不存在');
      const key = entry.type === 'event' ? '' : entry.id;
      if (problems.size) (boundaries[graph.id] ??= {})[key] = '此按钮使用原生前台调用：' + [...problems].join('；') + '。其中等待弹窗的调用栈不能随存档恢复，请拆分为可保存的操作模块。';
      else (entries[graph.id] ??= {})[key] = entry.id;
    }
  }
  return { entries, boundaries };
}

export function createUiBlueprintContinuationRuntime(plan: ReturnType<typeof uiBlueprintContinuationPlan>): string {
  if (!Object.keys(plan.entries).length && !Object.keys(plan.boundaries).length) return '';
  return `default vn_ui_blueprint_callbacks = {}

init python:
    vn_ui_blueprint_entries = ${pythonBlockLiteral(plan.entries, 1)}
    vn_ui_blueprint_boundaries = ${pythonBlockLiteral(plan.boundaries, 1)}

    def vn_ui_blueprint_put(handle, record=None):
        global vn_ui_blueprint_callbacks
        records = dict(vn_ui_blueprint_callbacks)
        if record is None: records.pop(handle, None)
        else: records[handle] = dict(record)
        vn_ui_blueprint_callbacks = records
        renpy.retain_after_load()

    def vn_ui_blueprint_running():
        return {record["key"]: record["task"] for record in vn_ui_blueprint_callbacks.values() if vn_bp_task_alive(record["task"])}

    def vn_ui_blueprint_capture(handle):
        capture = getattr(vn_ui_blueprint_run_actions, "capture", None)
        if capture is not None: capture.append(handle)

    def vn_ui_blueprint_bound_task(page):
        task = getattr(vn_ui_blueprint_run_actions, "task", None)
        return task if task and task.get("page") == page else None

    def vn_ui_blueprint_start(graph, event, arguments, values, task, key):
        entry = vn_ui_blueprint_entries.get(graph, {}).get(event or "")
        if not entry: return False
        if not task.get("page"): return False
        owner = vn_ui_interaction_context_id()
        result = vn_bp_async_start("page", task["page"], graph, entry, graph, arguments or {}, ui_callback=dict(entry=entry, task=task, owner=owner, values=values or {}))
        handle = result["handle"]
        if handle:
            vn_ui_blueprint_put(handle, dict(key=key, task=task, owner=owner, tails=[]))
        vn_ui_blueprint_capture(handle or False)
        return True

    def vn_ui_blueprint_boundary(graph, event):
        problem = vn_ui_blueprint_boundaries.get(graph, {}).get(event or "")
        if problem:
            renpy.log(problem)
            renpy.notify(problem)

    def vn_ui_blueprint_run_actions(tails):
        global vn_bp_task
        result = None
        for segment_index, segment in enumerate(tails):
            task, actions = segment["task"], segment["actions"]
            for index, action in enumerate(actions):
                if not vn_bp_task_alive(task): return result
                previous = getattr(vn_ui_blueprint_run_actions, "capture", None)
                previous_bound = getattr(vn_ui_blueprint_run_actions, "task", None)
                previous_task = vn_bp_task
                capture = []
                vn_ui_blueprint_run_actions.capture = capture
                vn_ui_blueprint_run_actions.task = task
                vn_bp_task = task
                try:
                    value = renpy.run(action)
                finally:
                    vn_ui_blueprint_run_actions.capture = previous
                    vn_ui_blueprint_run_actions.task = previous_bound
                    vn_bp_task = previous_task
                if value is not None: result = value
                if capture:
                    handle = capture[-1]
                    record = vn_ui_blueprint_callbacks.get(handle)
                    if record:
                        remaining = ([dict(task=task, actions=actions[index + 1:])] if index + 1 < len(actions) else []) + tails[segment_index + 1:]
                        vn_ui_blueprint_put(handle, dict(record, tails=record["tails"] + remaining))
                    if previous is not None: previous.append(handle)
                    return result
        return result

    def vn_ui_blueprint_poll():
        for handle, record in list(vn_ui_blueprint_callbacks.items()):
            if not vn_ui_interaction_owner(record) or not vn_bp_task_alive(record["task"]):
                vn_ui_blueprint_put(handle)
                vn_bp_async_finish(handle, "cancelled", "ownerClosed")
                continue
            if record["owner"] != vn_ui_interaction_context_id(): continue
            result = vn_bp_async_result(handle)
            if result["status"] in ("queued", "running", "waiting"): continue
            vn_ui_blueprint_put(handle)
            if result["status"] == "completed":
                vn_ui_blueprint_run_actions(record["tails"])
            elif result["status"] == "failed":
                renpy.notify("按钮操作未完成：" + result.get("reason", ""))

    def vn_ui_blueprint_clear():
        global vn_ui_blueprint_callbacks
        vn_ui_blueprint_callbacks = {}
`;
}
