import { projectGraphs } from '../core/project-resources';
import { declaredUiComponents, type Project, type UiComponent } from '../core/model';
import { uiActionAvailable } from '../core/ui-availability';
import { uiValueRowFields } from '../core/ui-value-stack-schema';
import { uiActions } from '../core/ui-controller-schema';
import { uiClickMountPlanId, uiClickStepsMount } from '../core/ui-click-steps';
import { uiActionModuleEntry } from '../core/ui-action-module';
import { pythonBlockLiteral, pythonLiteral } from './literals';
import { componentActions } from './ui-actions';
import { createUiDataDialogRuntime } from './ui-data-dialog-runtime';
import { usesAuthoredDialogInterface } from '../core/ui-dialog-contract';

export function mountedUiClickPlan(component: UiComponent) {
  const mount = uiClickStepsMount(component), id = uiClickMountPlanId(mount);
  return mount && id ? { id, enabled: mount.enabled !== false } : undefined;
}

export function usesUiInteractionRuntime(project: Project) {
  return !!project.ui.clickPlans?.length || Object.values(project.ui.pageInterfaces ?? {}).some(page => page.dialogActions?.length || usesAuthoredDialogInterface(page))
    || Object.values(project.ui.confirmation?.routes ?? {}).some(route => route && (route.when || route.acceptActionId || Object.keys(route.inputs ?? {}).length))
    || projectGraphs(project).some(graph => graph.nodes.some(node => ['openDataDialog', 'finishDataDialog', 'runClickPlan'].includes(node.type)));
}

export function createUiClickStepsRuntime(project: Project) {
  if (!usesUiInteractionRuntime(project)) return '';
  const plans = Object.fromEntries((project.ui.clickPlans ?? []).map(plan => [plan.id, plan]));
  const modules = Object.fromEntries(projectGraphs(project).flatMap(graph => {
    if (!graph.actionModule || graph.componentDefinition?.version !== 2) return [];
    const entry = uiActionModuleEntry(graph);
    return [[graph.id, { ...graph.actionModule, event: entry?.id, scriptFunction: entry?.scriptFunction, scriptOutput: graph.script ? graph.exposedOutputs[0]?.id : undefined }]];
  }));
  const roots = Object.fromEntries(declaredUiComponents(project).map(component => [component.id, component.objectId || component.id]));
  const basic = uiActions.flatMap(action => {
    const expression = componentActions[action];
    return expression && uiActionAvailable(project.ui, action) && action !== 'confirmYes' && action !== 'confirmNo' ? [`        if action == ${pythonLiteral(action)}: return ${expression}`] : [];
  }).join('\n');
  return createUiDataDialogRuntime(project) + `
init python:
    vn_ui_click_plans = ${pythonBlockLiteral(plans, 1)}
    vn_ui_click_modules = ${pythonBlockLiteral(modules, 1)}
    vn_ui_click_roots = ${pythonBlockLiteral(roots, 1)}
    vn_ui_click_row_fields = frozenset(${pythonLiteral(uiValueRowFields)})
    vn_ui_click_versions = {name: __import__("hashlib").sha256(__import__("json").dumps(plan, ensure_ascii=True, sort_keys=True, separators=(",", ":")).encode("ascii")).hexdigest() for name, plan in vn_ui_click_plans.items()}

    def vn_ui_click_builtin(action, page_id, step, value=None, confirmed=False):
        if confirmed:
            if action == "quit": return Quit(confirm=False)
            if action == "mainMenu": return MainMenu(confirm=False)
            if action == "resetPreferences": return Function(vn_reset_preferences)
        if action == "start" and step.get("newGame") is not None: return VnStartGame(step["newGame"])
        if action in ("advanceDialogue", "confirmYes", "confirmNo"):
            owner = (vn_bp_task or {}).get("native")
            screen = vn_ui_native_page_screen(owner) if owner else None
            role = vn_system_host_roles.get(screen.screen_name[0]) if screen is not None else None
            return VnUiContextAction(page_id, action, {"owner": owner, "role": role})
        if action == "setPlayerPreference": return VnSetPreference(step.get("preference"), value, step.get("characterId"))
        if action == "return" and page_id in vn_custom_pages: return Function(vn_ui_close_page, page_id, "", page_task=vn_bp_task)
        if action in ("minigameSuccess", "minigameFailure", "minigameCancel") and vn_minigame_owns_page(page_id): return Function(vn_finish_minigame, {"minigameSuccess":"success", "minigameFailure":"failure", "minigameCancel":"cancel"}[action])
${basic}
        raise ValueError("内置动作不存在或目标页面已停用：" + str(action))

    def vn_ui_click_save(handle, record):
        global vn_ui_click_runs
        vn_ui_click_runs = dict(vn_ui_click_runs, **{handle: record})
        renpy.retain_after_load()

    def vn_ui_click_apply_builtin(handle, run, task, step, value=None, confirmed=False):
        action = vn_ui_click_builtin(step["action"], task.get("page"), step, value, confirmed)
        if not renpy.is_sensitive(action): raise VnUiClickStop("unavailable")
        vn_ui_click_save(handle, vn_ui_interaction_copy(run))
        result = renpy.run(action)
        if step["action"] in ("start", "quit", "mainMenu"): raise VnUiClickStop("ended")
        if result is not None: renpy.end_interaction(result)

    def vn_ui_click_restore_modules():
        table = globals().get("vn_script_instance_graphs")
        if table is None: return
        entries = {identity[1:2] + identity[-2:]: item["graph"] for identity, item in globals().get("vn_component_instances", {}).items() if isinstance(identity[-1], str) and identity[-1].startswith("@vn_click/")}
        for key in list(table):
            if key[-1].startswith("@vn_click/") and key not in entries: del table[key]
        table.update(entries)

    def vn_ui_click_end(handle, record, status, reason, outputs=None):
        global vn_ui_click_runs
        wait = record.get("wait") or {}
        if status != "completed" and wait.get("kind") in ("dialog", "systemConfirm"): vn_ui_dialog_abandon(wait["handle"])
        if status != "completed" and wait.get("kind") in ("blueprint", "module"): vn_bp_async_cancel(wait["handle"])
        for key in record.get("moduleRecords", ()):
            identity = vn_ui_interaction_key_tuple(key)
            if identity in globals().get("vn_component_instances", {}): vn_component_instances.pop(identity, None)
            if "vn_script_instance_graphs" in globals(): vn_script_instance_graphs.pop(identity[1:2] + identity[-2:], None)
        if record.get("detached"):
            vn_ui_click_runs = {key: value for key, value in vn_ui_click_runs.items() if key != handle}
            renpy.retain_after_load()
        else: vn_ui_click_save(handle, dict(version=1, owner=record["owner"], lease=record["lease"], result=dict(status=status, reason=reason, outputs=vn_ui_interaction_copy(outputs or {}))))
        renpy.restart_interaction()

    def vn_ui_click_plan_result(handle, consume=False):
        global vn_ui_click_runs
        record = vn_ui_click_runs.get(handle)
        if record is None: return dict(status="aborted", reason="missing", outputs={})
        if record.get("version") != 1 or vn_ui_interaction_owner(record) is None or vn_ui_interaction_task(record.get("lease")) is None:
            if "result" not in record: vn_ui_click_end(handle, record, "aborted", "ownerClosed")
            result = dict(status="aborted", reason="ownerClosed", outputs={})
        else: result = record.get("result")
        if result is not None and consume:
            vn_ui_click_runs = {key: value for key, value in vn_ui_click_runs.items() if key != handle}
            renpy.retain_after_load()
        return vn_ui_interaction_copy(result) if result is not None else None

    def vn_ui_click_inputs(plan, supplied):
        values = vn_ui_interaction_copy(supplied or {})
        ports = {port["id"]: port for port in plan.get("inputs", ())}
        if any(key not in ports for key in values): raise ValueError("步骤预设的输入已不存在。")
        for key, port in ports.items():
            value = values.get(key, port.get("defaultValue"))
            if not vn_ui_value_stack_valid(port["type"], value, port.get("itemType")): raise ValueError("步骤预设缺少输入或类型不匹配：" + port["name"])
            values[key] = vn_ui_interaction_copy(value)
        return values

    def vn_ui_click_frame(plan, supplied, caller=None):
        return dict(plan=plan["id"], fingerprint=vn_ui_click_versions[plan["id"]], inputs=vn_ui_click_inputs(plan, supplied), cursor=0, values={}, branch=None, caller=caller)

    def vn_ui_click_plan_begin(plan_id, inputs=None, task=None, component_id=None, row=None):
        plan = vn_ui_click_plans.get(plan_id)
        if plan is None: raise ValueError("按钮步骤资源已删除。")
        task = vn_bp_task if task is None else task
        task = vn_ui_component_bind_task(task or {}, component_id)
        lease = vn_ui_interaction_lease(task)
        caller = component_id or (task or {}).get("buttonId")
        handle = "vn_click_" + __import__("uuid").uuid4().hex
        active = [entry for entry in vn_ui_click_runs.values() if "result" not in entry]
        reason = "ownerClosed" if not vn_bp_task_alive(task) or vn_ui_interaction_task(lease) is None else "busy" if component_id and any(entry.get("button") == component_id and entry["lease"].get("key") == lease.get("key") for entry in active) else "budget" if len(active) >= 128 else None
        record = dict(version=1, owner=vn_ui_interaction_context_id(), lease=lease, button=caller, row=vn_ui_interaction_copy({key: value for key, value in (row or {}).items() if key in vn_ui_click_row_fields}), moduleRecords=[], frames=[], wait=None, count=0)
        if reason: vn_ui_click_end(handle, record, "aborted", reason)
        else:
            record["frames"] = [vn_ui_click_frame(plan, inputs)]
            vn_ui_click_save(handle, record)
            vn_ui_click_tick(handle)
            renpy.restart_interaction()
        return handle

    def vn_ui_click_graph(step, values, task, run, handle):
        global vn_bp_async_serial
        identity = step["graphId"]
        definition = vn_bp_async_graphs.get(identity)
        module = vn_ui_click_modules.get(identity) if step["kind"] == "module" else None
        if not definition or definition.get("problem") or (step["kind"] == "module") != bool(module) or step["kind"] == "blueprint" and identity in globals().get("vn_component_definitions", {}): raise ValueError((definition or {}).get("problem") or "步骤图没有可执行的受限入口。")
        if sum(1 for record in vn_bp_async_tasks.values() if vn_bp_async_active(record)) >= 256: raise ValueError("后台任务数已达上限。")
        if any(key not in definition["inputs"] for key in values): raise ValueError("步骤图的输入已经改变。")
        args = vn_bp_async_inputs(identity, values)
        entry = definition["entry"]
        if module:
            host = run["button"] or (task.get("componentInstance") or (None,))[0]
            if not host or not task.get("page"): raise ValueError("此动作模块需要页面中的按钮或组件所有者。")
            vn_component_inputs_require(identity, args, task)
            mount = "@vn_click/" + handle + "/" + str(run["count"])
            instance = vn_component_mount(task, host, mount, identity)
            instance = vn_component_put(instance["key"], dict(instance, clickInvocation=handle, timers={}))
            run["moduleRecords"].append(list(instance["key"]))
            vn_script_instance_graphs[(task["page"], host, mount)] = identity
            task = dict(task, componentParent=task, componentLease=vn_component_lease(instance), componentInstance=(host, mount), componentGraph=identity, componentInputs=args, componentEvent={"self":host, "source":host}, componentEventId=module.get("event"), componentFunction=module.get("scriptFunction"))
            vn_component_track_variables(instance, vn_component_variable_capabilities(identity, args))
        if (identity, entry) not in vn_bp_async_steps: raise ValueError("步骤图的事件入口不存在。")
        vn_bp_async_serial += 1
        child = "task:" + str(vn_bp_async_serial) + ":" + __import__("uuid").uuid4().hex
        frame = dict(vn_bp_enter_frame(identity, definition["defaults"], async_handle=child), arguments=args, todo=[(entry, "exec_in")], returnNode=None)
        vn_bp_async_put(child, dict(version=1, handle=child, serial=vn_bp_async_serial, graph=identity, arguments=args, task=task, ownerFrame=None, status="running", reason="", due=0.0, stack=[frame], steps=0))
        return child

    def vn_ui_click_branch(frame, step, value):
        choices = step.get("branches") or ()
        if not choices: return False
        index = next((index for index, choice in enumerate(choices) if choice["value"] == value), None)
        if index is None: raise VnUiClickStop("unmatched")
        vn_ui_click_enter_block(frame, ["branches", index, "steps"])
        return True

    def vn_ui_click_scope(frame):
        plan = vn_ui_click_plans[frame["plan"]]
        blocks = frame.get("blocks") or []
        scope = blocks[-1] if blocks else frame
        rows = plan["steps"]
        for part in scope.get("path", ()): rows = rows[part]
        return scope, rows

    def vn_ui_click_enter_block(frame, suffix):
        scope, rows = vn_ui_click_scope(frame)
        blocks = frame.setdefault("blocks", [])
        if len(blocks) >= 16: raise ValueError("动作嵌套最多 16 层。")
        blocks.append(dict(path=list(scope.get("path", ())) + [scope["cursor"] - 1] + suffix, cursor=0, values=dict(scope["values"])))

    class VnUiClickStop(Exception):
        pass

    def vn_ui_click_require_module(record):
        run = vn_ui_click_runs.get(record.get("clickInvocation")) or {}
        wait = run.get("wait") or {}
        task = vn_bp_task or {}
        if "result" in run or wait.get("kind") != "module" or wait.get("graph") != record["graph"] or not task.get("async") or wait.get("handle") != task["async"] or not any(vn_ui_interaction_key_tuple(key) == record["key"] for key in run.get("moduleRecords", ())):
            raise ValueError("动作模块只能在所属按钮步骤的当前调用中运行。")
        if vn_ui_interaction_owner(run) is not renpy.context() or vn_ui_interaction_task(run["lease"]) is None or not vn_bp_task_alive(task):
            raise ValueError("原按钮所在页面已关闭，动作写入已取消。")

    def vn_ui_click_module_outputs(graph, returned):
        definition = vn_bp_async_graphs.get(graph) or {}
        module = vn_ui_click_modules.get(graph)
        if not module or not definition or definition.get("problem"): raise ValueError(definition.get("problem") or "动作模块输出契约不存在。")
        ports, gate = definition["outputs"], module.get("passOutputId")
        if gate and (ports.get(gate, {}).get("type") != "boolean" or ports[gate].get("default") is not None): raise ValueError("动作模块放行结果必须是没有默认值的开关输出。")
        if any(key not in ports for key in returned): raise ValueError("动作模块返回了未声明的结果。")
        outputs = {}
        for key, port in ports.items():
            if key not in returned and key != gate and not port.get("required") and port.get("default") is None: continue
            value = returned.get(key, port.get("default"))
            if not vn_ui_value_stack_valid(port["type"], value): raise ValueError("动作模块结果缺失或类型不符：" + port["name"])
            outputs[key] = vn_ui_interaction_copy(value)
        return outputs

    def vn_ui_click_wait_result(wait):
        if wait["kind"] == "playStory": return {} if vn_story_take(wait["handle"]) else None
        if wait["kind"] in ("dialog", "systemConfirm"): return vn_ui_dialog_result(wait["handle"], True)
        if wait["kind"] == "animation": return None if vn_ui_preset_running(wait["handle"]) else {}
        outcome = vn_bp_async_result(wait["handle"], wait["graph"])
        if outcome["status"] in ("queued", "waiting", "running"): return None
        if outcome["status"] != "completed": raise VnUiClickStop(outcome["reason"] or "moduleFailed")
        output = outcome["outputs"]
        if wait["kind"] == "module":
            output = vn_ui_click_module_outputs(wait["graph"], {key: value for key, value in output.items() if value is not None})
            gate = vn_ui_click_modules[wait["graph"]].get("passOutputId")
            if gate and output[gate] is False: raise VnUiClickStop("moduleStopped")
        return output

    def vn_ui_click_work(handle, run, task):
        global vn_bp_task
        frames = run["frames"]
        frame = frames[-1]
        plan = vn_ui_click_plans.get(frame["plan"])
        if not plan or frame.get("fingerprint") != vn_ui_click_versions.get(frame["plan"]): raise VnUiClickStop("planChanged")
        scope, steps = vn_ui_click_scope(frame)
        ctx = vn_ui_value_stack_task_context(task, row=run["row"], step_outputs=scope["values"], plan_inputs=frame["inputs"])
        wait = run.get("wait")
        if wait:
            result = vn_ui_click_wait_result(wait)
            if result is None: return False
            run["wait"] = None
            step = steps[scope["cursor"] - 1]
            if wait["kind"] == "systemConfirm":
                if result["reason"] != "completed" or result["actionId"] != wait["accepted"]: raise VnUiClickStop("confirmationCancelled")
                vn_ui_click_apply_builtin(handle, run, task, step, confirmed=True)
            elif step["kind"] == "dialog":
                if result["reason"] not in ("completed", "cancelled"): raise VnUiClickStop(result["reason"])
                scope["values"][step["id"]] = dict(result["outputs"], actionId=result["actionId"], reason=result["reason"])
                if step.get("confirms") and result["reason"] == "completed" and result["actionId"] == vn_ui_dialog_role(step["pageId"], "accept"):
                    run.setdefault("confirmations", {})[step["confirms"]] = True
                if not vn_ui_click_branch(frame, step, result["actionId"]) and (result["reason"] != "completed" or result["actionId"] != (step.get("passActionId") or vn_ui_dialog_role(step["pageId"], "accept"))): raise VnUiClickStop("dialogStopped")
            elif step["kind"] in ("module", "blueprint"): scope["values"][step["id"]] = vn_ui_interaction_copy(result)
        elif scope["cursor"] >= len(steps):
            if frame.get("blocks"): frame["blocks"].pop()
            else:
                outputs = {port["id"]: vn_ui_value_stack(port["value"], ctx) for port in plan.get("outputs", ())}
                frames.pop()
                if not frames:
                    vn_ui_click_end(handle, run, "completed", "completed", outputs)
                    return False
                parent = frames[-1]
                vn_ui_click_scope(parent)[0]["values"][frame["caller"]] = outputs
        else:
            step = steps[scope["cursor"]]
            scope["cursor"] += 1
            if step.get("enabled", True):
                run["count"] += 1
                if run["count"] > 4096: raise ValueError("一次点击最多执行 4096 个启用的步骤。")
                kind = step["kind"]
                if kind == "stop": raise VnUiClickStop("stopped")
                if kind == "noop": pass
                elif kind == "sequence": vn_ui_click_enter_block(frame, ["steps"])
                elif kind == "condition":
                    value = vn_ui_value_stack(step["condition"], ctx)
                    if not isinstance(value, bool): raise ValueError("步骤条件不是开关。")
                    scope["values"][step["id"]] = dict(value=value)
                    if not vn_ui_click_branch(frame, step, value) and not value: raise VnUiClickStop("condition")
                elif kind == "setVariable":
                    value = vn_ui_value_stack(step["value"], ctx)
                    vn_parameter_set(step["variableId"], value, False)
                    scope["values"][step["id"]] = dict(value=value)
                elif kind == "playStory":
                    entry = step.get("entry")
                    target = vn_story_entry_node(entry["kind"], entry["id"]) if entry else vn_ui_value_stack(step["target"], ctx) if "target" in step else step.get("nodeId")
                    run["wait"] = dict(kind=kind, handle=vn_story_step_begin(target, step.get("dialoguePageId"), step.get("mode", "call"), task, entry is not None, step.get("transition")))
                elif kind == "sound":
                    asset = vn_ui_value_stack(step["asset"], ctx)
                    path = vn_bp_optional_asset(asset, "audio")
                    if not path: raise ValueError("音效步骤需要有效的声音素材。")
                    renpy.music.play(path, channel="sound")
                elif kind == "animation":
                    target = step.get("targetId") or vn_ui_click_roots.get(run["button"])
                    if not target or vn_ui_component_pages.get(target) != task.get("page"): raise ValueError("界面动画步骤需要当前页面的目标对象。")
                    token = vn_ui_play_animation_preset(target, step["presetId"], vn_ui_value_stack(step["duration"], ctx) if step.get("duration") else -1, vn_ui_value_stack(step["speed"], ctx) if step.get("speed") else 1)
                    if step.get("wait", True) and token: run["wait"] = dict(kind=kind, handle=token)
                elif kind == "builtin":
                    confirmed = run.get("confirmations", {}).pop(step["action"], False)
                    if not confirmed and step["action"] in ("quit", "mainMenu", "resetPreferences"):
                        message = {"quit": layout.QUIT, "mainMenu": layout.MAIN_MENU, "resetPreferences": "恢复全部初始设置吗？"}[step["action"]]
                        route = vn_ui_confirmation_options.get("routes", {}).get(step["action"], {})
                        request = vn_ui_system_dialog_request(step["action"], route, message, None, task) if config.confirm_screen and renpy.has_screen("confirm") else None
                        if request:
                            run["wait"] = dict(request, kind="systemConfirm")
                            vn_ui_click_save(handle, run)
                            return False
                        confirmed = True
                    vn_ui_click_apply_builtin(handle, run, task, step, vn_ui_value_stack(step["value"], ctx) if step.get("value") else None, confirmed)
                elif kind == "finishDialog":
                    vn_ui_click_save(handle, vn_ui_interaction_copy(run))
                    vn_ui_dialog_finish(task.get("page"), step["actionId"], vn_ui_value_stack_inputs(step.get("outputs"), ctx), task)
                elif kind in ("dialog", "module", "blueprint", "plan"):
                    args = vn_ui_value_stack_inputs(step.get("inputs"), ctx)
                    if kind == "plan":
                        child = vn_ui_click_plans.get(step["planId"])
                        if not child or not child.get("reusable") or len(frames) >= 32 or any(item["plan"] == child["id"] for item in frames): raise ValueError("步骤预设不可用或调用形成循环。")
                        frames.append(vn_ui_click_frame(child, args, step["id"]))
                    elif kind == "dialog": run["wait"] = dict(kind=kind, handle=vn_ui_dialog_begin(step["pageId"], args, task))
                    else: run["wait"] = dict(kind=kind, graph=step["graphId"], handle=vn_ui_click_graph(step, args, task, run, handle))
                else: raise ValueError("不认识的点击步骤。")
        vn_ui_click_save(handle, run)
        return True

    def vn_ui_click_tick(only=None):
        global vn_bp_task
        busy = getattr(vn_ui_click_tick, "busy", set())
        for handle in ([only] if only else list(vn_ui_click_runs)):
            if handle in busy: continue
            busy.add(handle)
            vn_ui_click_tick.busy = busy
            previous = vn_bp_task
            working = None
            try:
                for unused in range(64):
                    record = vn_ui_click_runs.get(handle)
                    if not record or "result" in record: break
                    if vn_ui_click_plan_result(handle) is not None or vn_ui_interaction_owner(record) is not renpy.context(): break
                    task = vn_ui_interaction_task(record["lease"])
                    if record.get("button") and not vn_ui_component_visual(record["button"], vn_ui_value_stack_explicit_get(vn_ui_interface_key(task))):
                        raise VnUiClickStop("ownerHidden")
                    native = task.get("native")
                    origin = vn_ui_native_page_screen(native) if native else None
                    vn_bp_task = task
                    if origin: renpy.display.screen.push_current_screen(origin)
                    try:
                        working = dict(record, frames=vn_ui_interaction_copy(record["frames"]), moduleRecords=list(record.get("moduleRecords", ())), confirmations=dict(record.get("confirmations", {})))
                        if not vn_ui_click_work(handle, working, task): break
                    finally:
                        if origin: renpy.display.screen.pop_current_screen()
            except VnUiClickStop as error:
                vn_ui_click_end(handle, working or record, "aborted", str(error))
            except renpy.game.FullRestartException:
                raise
            except Exception as error:
                vn_ui_click_end(handle, working or record, "aborted", str(error))
                renpy.log("VNS 按钮步骤中止：" + str(error))
                renpy.notify("按钮步骤中止：" + str(error))
            finally:
                vn_bp_task = previous
                busy.discard(handle)

    class VnUiClickPlan(Action, DictEquality):
        def __init__(self, plan, page, button, session=None, row=None):
            self.plan, self.page, self.button = plan, page, button
            self.session = vn_ui_preset_page_key(page, session) if session and "vn_ui_preset_page_key" in globals() else (("native" if session.get("confirmation") or session.get("systemRole") else "page"), page, session["token"]) if session else None
            self.row = {key: value for key, value in (row or {}).items() if key in vn_ui_click_row_fields}

        def __call__(self):
            record = vn_ui_interface_records.get(self.session) if self.session else None
            if self.session and not record: return
            task = record["task"] if record else vn_bp_task_create(self.page)
            if not self.get_sensitive() or not vn_bp_task_alive(task): return
            handle = vn_ui_click_plan_begin(self.plan, task=task, component_id=self.button, row=self.row)
            record = vn_ui_click_runs.get(handle)
            if record:
                if "result" in record: vn_ui_click_plan_result(handle, True)
                else: vn_ui_click_save(handle, dict(record, detached=True))

        def get_sensitive(self):
            if self.plan not in vn_ui_click_plans: return False
            key = list(self.session) if self.session else None
            return not any(item.get("button") == self.button and "result" not in item and (key is None or item["lease"].get("key") == key) for item in vn_ui_click_runs.values())

    def vn_ui_click_active():
        return any("result" not in record for record in vn_ui_click_runs.values())

    config.after_load_callbacks.insert(0, vn_ui_click_restore_modules)
    config.start_interact_callbacks.append(lambda: vn_ui_click_restore_modules() if renpy.game.after_rollback else None)
    config.always_shown_screens.append("vn_ui_click_clock")

screen vn_ui_click_clock():
    zorder 210
    if vn_ui_click_active():
        timer .02 repeat True action Function(vn_ui_click_tick, _update_screens=False)
`;
}
