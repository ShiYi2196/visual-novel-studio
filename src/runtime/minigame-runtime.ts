import type { BlueprintGraph, MinigameDefinition, Project } from '../core/model';
import type { UiScriptBehavior } from '../core/behavior-script-schema';
import { componentDefinitionV2 } from '../core/component-v2-contract';
import { projectStageObjects } from '../core/stage-object-projection';
import { projectGraphs } from '../core/project-resources';
import { stageObjectId } from '../core/stage-object-schema';
import { hasStageViewport, stageViewportMapping } from '../core/stage-viewport';
import { pythonBlockLiteral } from './literals';

function graphDefinition(project: Project, id: string): BlueprintGraph | undefined {
  return projectGraphs(project).find(graph => graph.id === id);
}

function componentRow(project: Project, behavior: UiScriptBehavior) {
  const graph = graphDefinition(project, behavior.graphId);
  const definition = componentDefinitionV2(graph);
  if (!definition || graph?.actionModule || behavior.version !== 2 || behavior.definition !== true || behavior.builtin) return undefined;
  return {
    id: behavior.id, graphId: behavior.graphId, version: 2, enabled: behavior.enabled !== false,
    inputs: behavior.inputs,
  };
}

export function stageObjectMinigameData(project: Project) {
  const targets = Object.fromEntries(projectStageObjects(project).map(item => {
    const asset = project.assets.find(candidate => candidate.id === item.assetId);
    const width = item.target.kind === 'visual' && item.width ? item.width * project.width : asset?.width ?? item.width;
    const height = item.target.kind === 'visual' && item.height ? item.height * project.height : asset?.height ?? item.height;
    return [item.id, { id: item.id, target: item.target, name: item.label, subtitle: item.subtitle, width, height }];
  }));
  const minigames = Object.fromEntries((project.minigames ?? []).filter(game => game.stageObjects?.length).map(game => {
    return [game.id, (game.stageObjects ?? []).flatMap(mount => {
      const id = stageObjectId(mount.target), target = targets[id];
      if (!target) return [];
      return [{ ...target, hotspot: mount.hotspot, components: mount.components.map(behavior => componentRow(project, behavior)).filter(behavior => !!behavior) }];
    })];
  }));
  return { targets, minigames };
}

export function createStageObjectRuntime(project: Project): string {
  const { targets, minigames } = stageObjectMinigameData(project);
  const viewport = stageViewportMapping(project);
  const viewportEnabled = hasStageViewport(project);
  const { width, height } = project;
  const viewportClip = [
    Math.min(width, Math.max(0, Math.round(Math.max(viewport.viewport.x, viewport.content.x)))),
    Math.min(height, Math.max(0, Math.round(Math.max(viewport.viewport.y, viewport.content.y)))),
    Math.min(width, Math.round(Math.min(viewport.viewport.x + viewport.viewport.width, viewport.content.x + viewport.content.width))),
    Math.min(height, Math.round(Math.min(viewport.viewport.y + viewport.viewport.height, viewport.content.y + viewport.content.height))),
  ];
  const runtime = `default vn_stage_object_view_changes = None

init python:
    vn_minigame_stage_object_targets = ${pythonBlockLiteral(targets, 1)}
    vn_minigame_stage_object_mounts = ${pythonBlockLiteral(minigames, 1)}
    vn_minigame_stage_viewport = ${pythonBlockLiteral({
      x: viewport.viewport.x, y: viewport.viewport.y, width: viewport.viewport.width, height: viewport.viewport.height,
      offsetX: viewport.offsetX, offsetY: viewport.offsetY, scale: viewport.scale,
      clip: viewportClip,
    }, 1)}
    vn_minigame_stage_viewport_enabled = ${viewportEnabled ? 'True' : 'False'}
    vn_minigame_stage_size = (${width}, ${height})
    vn_minigame_stage_numeric_keys = {"x": (-4.0, 4.0), "y": (-4.0, 4.0), "scale": (0.001, 4.0), "rotation": (-3600.0, 3600.0), "opacity": (0.0, 1.0)}

    def vn_stage_object_context(task=None):
        context = vn_minigame_context if isinstance(vn_minigame_context, dict) else None
        if not context or vn_minigame_finished is not None: return None
        game_id = context.get("minigameId")
        if game_id not in vn_minigame_stage_object_mounts: return None
        task = vn_bp_task if task is None else task
        if task is not None:
            definition = vn_minigames.get(game_id, {})
            token = (game_id, context.get("runKey"), context.get("token"))
            if task.get("page") != definition.get("uiPageId") or task.get("minigame") != token: return None
        return context, game_id, task

    def vn_stage_object_view_clone(value):
        if isinstance(value, renpy.display.transform.Transform):
            import copy
            result = value.copy()
            result.set_child(vn_stage_object_view_clone(value.child) if isinstance(value.child, renpy.display.transform.Transform) else Null())
            result.child_st_base = getattr(value, "child_st_base", 0)
            if hasattr(value, "atl_state"): result.atl_state = copy.deepcopy(value.atl_state)
            return result
        if isinstance(value, (list, tuple)): return tuple(vn_stage_object_view_clone(item) for item in value)
        return value

    def vn_stage_object_view_snapshot():
        scene = renpy.game.context().scene_lists
        return {field: vn_stage_object_view_clone(getattr(scene, field).get("master")) for field in ("layer_at_list", "camera_list", "layer_transform", "camera_transform")}

    def vn_stage_object_view_apply(snapshot, sampled_at=None):
        scene = renpy.game.context().scene_lists
        delta = renpy.display.core.get_time() - sampled_at if sampled_at is not None else 0.0
        for field, value in snapshot.items():
            fields = dict(getattr(scene, field))
            if value is None: fields.pop("master", None)
            else:
                copied = vn_stage_object_view_clone(value)
                if field in ("layer_at_list", "camera_list") and copied[0] is not None: copied = (copied[0] + delta, copied[1])
                fields["master"] = copied
            setattr(scene, field, fields)

    def vn_stage_object_view_begin():
        global vn_minigame_context
        scope = vn_stage_object_context()
        if not scope or not vn_bp_task_alive(scope[2]): return
        context = scope[0]
        token = (scope[1], context.get("runKey"), context.get("token"))
        snapshot = vn_stage_object_view_snapshot()
        if "stageViewBase" not in context:
            vn_minigame_context = dict(context, stageViewBase=snapshot, stageViewBaseAt=renpy.display.core.get_time())
        changes = vn_stage_object_view_changes
        if changes is not None and "token" not in changes:
            changes.update(token=token, before=context.get("stageViewCurrent"), beforeAt=context.get("stageViewCurrentAt"))
        renpy.context().vn_stage_object_view_owner = (token, renpy.context_nesting_level())

    def vn_stage_object_view_update():
        global vn_minigame_context
        scope = vn_stage_object_context()
        if not scope or not vn_bp_task_alive(scope[2]): return
        context = scope[0]
        token = (scope[1], context.get("runKey"), context.get("token"))
        if getattr(renpy.context(), "vn_stage_object_view_owner", None) != (token, renpy.context_nesting_level()): return
        snapshot = vn_stage_object_view_snapshot()
        vn_minigame_context = dict(context, stageViewCurrent=snapshot, stageViewCurrentAt=renpy.display.core.get_time())
        if vn_stage_object_view_changes is not None: vn_stage_object_view_changes["current"] = snapshot
        renpy.retain_after_load()

    def vn_stage_object_view_return(changes, task):
        scope = vn_stage_object_context(task)
        if not scope or not vn_bp_task_alive(task):
            vn_stage_object_view_discard(changes)
            return
        context = scope[0]
        if changes.get("token") != (scope[1], context.get("runKey"), context.get("token")): return
        snapshot = context.get("stageViewCurrent")
        if snapshot is not None:
            vn_stage_object_view_apply(snapshot)
            renpy.context().vn_stage_object_view_owner = (changes["token"], renpy.context_nesting_level())
            renpy.retain_after_load()

    def vn_stage_object_view_discard(changes):
        global vn_minigame_context
        context = vn_minigame_context if isinstance(vn_minigame_context, dict) else {}
        if not changes.get("current") or context.get("stageViewCurrent") is not changes["current"]: return
        context = dict(context)
        if changes.get("before") is None:
            context.pop("stageViewCurrent", None)
            context.pop("stageViewCurrentAt", None)
        else:
            context["stageViewCurrent"] = changes["before"]
            context["stageViewCurrentAt"] = changes["beforeAt"]
        vn_minigame_context = context


    def vn_stage_object_id(target):
        if not isinstance(target, dict): return None
        if target.get("kind") == "visual" and isinstance(target.get("instanceId"), str):
            return "stage:visual:" + target["instanceId"]
        if target.get("kind") == "actor" and isinstance(target.get("characterId"), str):
            instance = target.get("instanceId") or "1"
            if isinstance(instance, str) and instance.isdigit():
                number = int(instance)
                if number == 1: return "stage:actor:" + target["characterId"]
                return "stage:actor:actor-number:" + target["characterId"] + ":" + str(number)
            return "stage:actor:instance:" + str(instance)
        return None

    def vn_stage_object_definition(object_id, task=None):
        scope = vn_stage_object_context(task)
        if not scope: return None
        context, game_id, task = scope
        return next((item for item in vn_minigame_stage_object_mounts.get(game_id, ()) if item["id"] == object_id), None)

    def vn_stage_object_present(item):
        if not item: return False
        if item["target"].get("kind") == "actor":
            target = item["target"]
            return renpy.showing(vn_actor_tag(target["characterId"], target.get("instanceId") or ""))
        return renpy.showing("vn_visual_" + item["target"].get("instanceId", ""))

    def vn_stage_object_displayable(item):
        if not item or not vn_stage_object_present(item): return None
        if item["target"].get("kind") == "actor":
            return renpy.display.core.displayable_by_tag("master", vn_actor_tag(item["target"]["characterId"], item["target"].get("instanceId") or ""))
        return renpy.display.core.displayable_by_tag("master", "vn_visual_" + item["target"].get("instanceId", ""))

    def vn_stage_object_transform(displayable, depth=0):
        if displayable is None or depth > 8: return None
        state = getattr(displayable, "state", None)
        if state is not None: return state
        current = getattr(displayable, "current", None)
        found = vn_stage_object_transform(current, depth + 1) if current is not None else None
        if found is not None: return found
        child = getattr(displayable, "child", None)
        found = vn_stage_object_transform(child, depth + 1) if child is not None else None
        if found is not None: return found
        for child in getattr(displayable, "children", ()) or ():
            nested = child[-1] if isinstance(child, (tuple, list)) else child
            found = vn_stage_object_transform(nested, depth + 1)
            if found is not None: return found
        return None

    def vn_stage_object_live_values(item):
        target = item["target"]
        if target.get("kind") == "actor":
            tag = vn_actor_tag(target["characterId"], target.get("instanceId") or "")
            actor = vn_actor_instances.get(tag, {})
            pose = actor.get("pose")
            displayable = vn_stage_object_displayable(item)
            state = vn_stage_object_transform(displayable)
            x = vn_stage_object_position(getattr(state, "xpos", None), config.screen_width, pose[0] if pose else .5)
            y = vn_stage_object_position(getattr(state, "ypos", None), config.screen_height, pose[1] if pose else 1.0)
            scale, rotation, opacity = (getattr(state, key, None) for key in ("zoom", "rotate", "alpha"))
            return dict(x=float(x), y=float(y), scale=float(scale if scale is not None else pose[2] if pose else 1.0), rotation=float(rotation if rotation is not None else pose[3] if pose else 0.0), opacity=float(opacity if opacity is not None else pose[4] if pose else 1.0), visible=True)
        entry = vn_visual_instances.get("vn_visual_" + target.get("instanceId", ""), {})
        data = entry.get("data", {})
        return dict(x=float(data.get("x", .5)), y=float(data.get("y", .5)), scale=float(data.get("scale", 1.0)), rotation=float(data.get("rotation", 0.0)), opacity=float(data.get("opacity", 1.0)), visible=not entry.get("exiting", False), curves=dict(data.get("curves") or {}))

    def vn_stage_object_position(value, extent, fallback):
        if value is None: return fallback
        if hasattr(value, "relative"): return float(value.relative) + float(getattr(value, "absolute", 0.0)) / float(extent)
        if isinstance(value, int): return float(value) / float(extent)
        return float(value)

    def vn_stage_object_visual_pose(data, pose):
        context = vn_minigame_context if isinstance(vn_minigame_context, dict) else {}
        if vn_minigame_finished is not None: return pose
        object_id = "stage:visual:" + str(data.get("instanceId", ""))
        state = context.get("stageObjects", {}).get(object_id, {})
        values = state.get("values", {})
        result = dict(pose, **{key: values[key] for key in state.get("overridden", ()) if key != "visible" and key in values})
        if not values.get("visible", True): result["opacity"] = 0.0
        return result

    def vn_stage_object_state(context, item):
        global vn_minigame_context
        context = vn_minigame_context if isinstance(vn_minigame_context, dict) else context
        stage = dict(context.get("stageObjects") or {})
        state = dict(stage.get(item["id"]) or {})
        base = state.get("base")
        if not state.get("present") or not isinstance(base, dict) or not all(name in base for name in ("x", "y", "scale", "rotation", "opacity", "visible")):
            live = vn_stage_object_live_values(item)
            overrides = set(state.get("overridden") or ())
            previous_values = state.get("values", {})
            base = {name: live[name] for name in ("x", "y", "scale", "rotation", "opacity", "visible")}
            state["base"] = dict(base)
            state["values"] = dict(base, **{name: previous_values[name] for name in overrides if name in previous_values})
            state["present"] = True
            state["animations"] = {}
            stage[item["id"]] = state
            vn_minigame_context = dict(context, stageObjects=stage)
        return state

    def vn_stage_object_save(item, state):
        global vn_minigame_context
        context = vn_minigame_context if isinstance(vn_minigame_context, dict) else {}
        stage = dict(context.get("stageObjects") or {})
        saved = dict(state, base=dict(state.get("base") or {}), values=dict(state.get("values") or {}), animations=dict(state.get("animations") or {}), overridden=list(state.get("overridden") or ()))
        stage[item["id"]] = saved
        vn_minigame_context = dict(context, stageObjects=stage)
        return saved

    def vn_stage_object_prop(item, name, state=None):
        if name in (state or {}).get("overridden", ()): return state["values"].get(name)
        return vn_stage_object_live_values(item).get(name)

    def vn_stage_object_get(object_id, task=None):
        item = vn_stage_object_definition(str(object_id), task)
        return item["id"] if item else None

    def vn_stage_object_current(task=None):
        task = vn_bp_task if task is None else task
        object_id = task.get("stageObject") if isinstance(task, dict) else None
        return vn_stage_object_get(object_id, task) if object_id else None

    def vn_stage_object_read(object_id, name, task=None):
        item = vn_stage_object_definition(str(object_id), task)
        if not item or not vn_stage_object_present(item): return None
        scope = vn_stage_object_context(task)
        state = vn_stage_object_state(scope[0], item)
        return vn_stage_object_prop(item, str(name), state)

    def vn_stage_object_apply(item, state):
        global vn_actor_instances
        if not item or not vn_stage_object_present(item): return False
        displayable = vn_stage_object_displayable(item)
        if displayable is None: return False
        values = dict(state.get("values", state.get("base", {})))
        values["opacity"] = float(values.get("opacity", 1.0)) * (1.0 if values.get("visible", True) else 0.0)
        target = item["target"]
        if target.get("kind") == "actor":
            tag = vn_actor_tag(target["characterId"], target.get("instanceId") or "")
            state_object = vn_stage_object_transform(displayable)
            if state_object is None: return False
            overridden = set(state.get("overridden") or ())
            for name, property_name in (("x", "xpos"), ("y", "ypos"), ("scale", "zoom"), ("rotation", "rotate"), ("opacity", "alpha")):
                if name in overridden or name == "opacity" and "visible" in overridden:
                    setattr(state_object, property_name, float(values[name]))
            actor = dict(vn_actor_instances.get(tag, {}))
            names = ("x", "y", "scale", "rotation", "opacity")
            pose = list(actor.get("pose") or [values[name] for name in names])
            actor["pose"] = [values[name] if name in overridden or name == "opacity" and "visible" in overridden else pose[index] for index, name in enumerate(names)]
            vn_actor_instances = dict(vn_actor_instances)
            vn_actor_instances[tag] = actor
        renpy.redraw(displayable, 0)
        renpy.restart_interaction()
        return True

    def vn_stage_object_write(object_id, name, value, task=None):
        import math
        name = str(name)
        item = vn_stage_object_definition(str(object_id), task)
        scope = vn_stage_object_context(task)
        if not item or not scope or not vn_stage_object_present(item) or not vn_bp_task_alive(scope[2]) or name not in ("x", "y", "scale", "rotation", "opacity", "visible"): return None
        if name == "visible":
            if not isinstance(value, bool): raise Exception("舞台对象可见属性必须为开关。")
        else:
            limits = vn_minigame_stage_numeric_keys[name]
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value < limits[0] or value > limits[1]:
                raise Exception("舞台对象变换数值无效：" + name)
        state = vn_stage_object_state(scope[0], item)
        state["animations"] = dict(state.get("animations") or {})
        state["animations"].pop(name, None)
        state["values"] = dict(state.get("values", state["base"]))
        state["values"][name] = value
        state["overridden"] = sorted(set(state.get("overridden") or ()) | {name})
        state = vn_stage_object_save(item, state)
        vn_stage_object_apply(item, state)
        renpy.retain_after_load()
        return value

    def vn_stage_object_animate(object_id, name, value, duration, easing="linear", task=None):
        import math
        name = str(name)
        item = vn_stage_object_definition(str(object_id), task)
        scope = vn_stage_object_context(task)
        if not item or not scope or not vn_stage_object_present(item) or not vn_bp_task_alive(scope[2]) or name not in vn_minigame_stage_numeric_keys: return None
        limits = vn_minigame_stage_numeric_keys[name]
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value < limits[0] or value > limits[1]: raise Exception("舞台对象动画目标无效：" + name)
        if isinstance(duration, bool) or not isinstance(duration, (int, float)) or not math.isfinite(duration) or duration < 0 or duration > 3600: raise Exception("舞台对象动画时长必须为 0～3600 秒。")
        if easing not in ("linear", "ease", "easeIn", "easeOut", "step"): raise Exception("舞台对象缓动模式无效。")
        state = vn_stage_object_state(scope[0], item)
        start = float(vn_stage_object_prop(item, name, state))
        if duration == 0:
            return vn_stage_object_write(object_id, name, value, task)
        animations = dict(state.get("animations") or {})
        animations[name] = dict(start=start, end=float(value), duration=float(duration), started=vn_bp_clock(), easing=easing, task=dict(scope[2]) if scope[2] is not None else None)
        state["animations"] = animations
        vn_stage_object_save(item, state)
        renpy.retain_after_load()
        return value

    def vn_stage_object_hide(object_id, hidden=True, task=None):
        if not isinstance(hidden, bool): raise Exception("舞台对象隐藏值必须为开关。")
        return vn_stage_object_write(object_id, "visible", not hidden, task)

    def vn_stage_object_tick(minigame_id):
        scope = vn_stage_object_context()
        if not scope or scope[1] != minigame_id: return
        mounts = vn_minigame_stage_object_mounts.get(minigame_id, ())
        changed = False
        for item in mounts:
            context = vn_minigame_context
            previous = context.get("stageObjects", {}).get(item["id"], {})
            present = vn_stage_object_present(item)
            if not present:
                if previous.get("present"):
                    vn_stage_object_save(item, dict(previous, present=False, animations={}))
                    if "vn_component_set_active" in globals():
                        page = vn_minigames.get(minigame_id, {}).get("uiPageId")
                        task = vn_bp_task_create(page) if page else None
                        if task and task.get("minigame"):
                            for mount in item.get("components", ()): vn_component_set_active(vn_component_key(task, item["id"], mount["id"]), False)
                    changed = True
                continue
            state = vn_stage_object_state(context, item)
            animations = dict(state.get("animations") or {})
            values = dict(state.get("values", state["base"]))
            overridden = set(state.get("overridden") or ())
            animated, cancelled = False, False
            for name, animation in list(animations.items()):
                if not vn_bp_task_alive(animation.get("task")):
                    animations.pop(name, None)
                    cancelled = True
                    continue
                duration = animation["duration"] if animation["easing"] == "step" else max(.001, animation["duration"])
                progress = min(1.0, max(0.0, (vn_bp_clock() - animation["started"]) / duration))
                if animation["easing"] == "step": progress = 1.0 if progress >= 1.0 else 0.0
                elif animation["easing"] == "ease": progress = progress * progress * (3 - 2 * progress)
                elif animation["easing"] == "easeIn": progress *= progress
                elif animation["easing"] == "easeOut": progress = 1 - (1 - progress) * (1 - progress)
                values[name] = animation["start"] if progress == 0 else animation["end"] if progress == 1 else animation["start"] + (animation["end"] - animation["start"]) * progress
                overridden.add(name)
                if progress >= 1: animations.pop(name, None)
                animated = True
            if animated or cancelled:
                state = vn_stage_object_save(item, dict(state, values=values, animations=animations, overridden=sorted(overridden)))
                changed = True
            replaced = not previous.get("present")
            if animated or replaced and overridden:
                vn_stage_object_apply(item, state)
        if changed: renpy.retain_after_load()

    def vn_stage_object_capture(minigame_id):
        scope = vn_stage_object_context()
        if not scope or scope[1] != minigame_id: return
        context = scope[0]
        for item in vn_minigame_stage_object_mounts.get(minigame_id, ()):
            if vn_stage_object_present(item): vn_stage_object_state(context, item)
        renpy.retain_after_load()

    def vn_stage_object_after_load():
        global vn_minigame_context
        scope = vn_stage_object_context()
        if not scope: return
        context, game_id, task = scope
        if context.get("stageViewCurrent") is not None:
            vn_stage_object_view_apply(context["stageViewCurrent"], context.get("stageViewCurrentAt"))
            vn_minigame_context = dict(context, stageViewCurrent=vn_stage_object_view_snapshot(), stageViewCurrentAt=renpy.display.core.get_time())
            renpy.context().vn_stage_object_view_owner = ((game_id, context.get("runKey"), context.get("token")), renpy.context_nesting_level())
        if not context.get("stageObjectsPrepared"): return
        for item in vn_minigame_stage_object_mounts.get(game_id, ()):
            if vn_stage_object_present(item): vn_stage_object_apply(item, vn_stage_object_state(context, item))

    def vn_stage_object_restore():
        context = vn_minigame_context if isinstance(vn_minigame_context, dict) else {}
        game_id = context.get("minigameId")
        if game_id not in vn_minigame_stage_object_mounts: return
        if context.get("stageViewBase") is not None: vn_stage_object_view_apply(context["stageViewBase"], context.get("stageViewBaseAt"))
        stage = context.get("stageObjects", {})
        for item in vn_minigame_stage_object_mounts.get(game_id, ()):
            state = stage.get(item["id"])
            if state and state.get("overridden") and vn_stage_object_present(item):
                vn_stage_object_apply(item, dict(state, values=dict(state.get("base", {})), animations={}))

    def vn_stage_object_component_events(item, event):
        if "vn_component_stage_event" not in globals(): return
        context = vn_minigame_context if isinstance(vn_minigame_context, dict) else {}
        page = vn_minigames.get(context.get("minigameId"), {}).get("uiPageId")
        task = vn_bp_task_create(page) if page else None
        if not task or not vn_bp_task_alive(task) or not task.get("minigame"): return
        vn_component_stage_event(task, item["id"], event, {"stageObject": item["id"]})

    def vn_stage_object_prepare(minigame_id):
        global vn_minigame_context
        scope = vn_stage_object_context()
        if not scope or scope[1] != minigame_id: return
        context = scope[0]
        if context.get("stageObjectsPrepared"): return
        context = dict(context, stageObjectsPrepared=True)
        vn_minigame_context = context
        vn_stage_object_capture(minigame_id)
        page = vn_minigames.get(minigame_id, {}).get("uiPageId")
        task = vn_bp_task_create(page) if page else None
        if task and task.get("minigame"):
            if vn_ui_interface_key(task) not in vn_ui_interface_records:
                vn_ui_interface_prepare(page, system=True, task=task)
            vn_component_page_mount(page, task)
        for item in vn_minigame_stage_object_mounts.get(minigame_id, ()):
            if vn_minigame_finished is not None: break
            if vn_stage_object_present(item): vn_stage_object_component_events(item, "show")
        renpy.retain_after_load()

    def vn_stage_object_click(object_id):
        scope = vn_stage_object_context()
        if not scope: return
        vn_stage_object_prepare(scope[1])
        scope = vn_stage_object_context()
        if not scope: return
        item = vn_stage_object_definition(object_id)
        if not item or not item.get("hotspot") or not vn_stage_object_present(item): return
        state = vn_stage_object_state(scope[0], item)
        if not vn_stage_object_prop(item, "visible", state) or vn_stage_object_prop(item, "opacity", state) <= 0: return
        vn_stage_object_component_events(item, "click")
        renpy.restart_interaction()

    def vn_stage_object_clip_polygon(points, bounds):
        left, top, right, bottom = bounds
        result = list(points)
        edges = (
            (lambda point: point[0] >= left, lambda first, second: (left, first[1] + (second[1] - first[1]) * ((left - first[0]) / (second[0] - first[0]))) if second[0] != first[0] else (left, first[1])),
            (lambda point: point[0] <= right, lambda first, second: (right, first[1] + (second[1] - first[1]) * ((right - first[0]) / (second[0] - first[0]))) if second[0] != first[0] else (right, first[1])),
            (lambda point: point[1] >= top, lambda first, second: (first[0] + (second[0] - first[0]) * ((top - first[1]) / (second[1] - first[1])), top) if second[1] != first[1] else (first[0], top)),
            (lambda point: point[1] <= bottom, lambda first, second: (first[0] + (second[0] - first[0]) * ((bottom - first[1]) / (second[1] - first[1])), bottom) if second[1] != first[1] else (first[0], bottom)),
        )
        for inside, intersect in edges:
            if not result: break
            source, result = result, []
            previous = source[-1]
            for current in source:
                previous_inside, current_inside = inside(previous), inside(current)
                if current_inside:
                    if not previous_inside: result.append(intersect(previous, current))
                    result.append(current)
                elif previous_inside:
                    result.append(intersect(previous, current))
                previous = current
        return result

    def vn_stage_object_layer_polygon(points, transform):
        import math
        chain = []
        while isinstance(transform, renpy.display.transform.Transform):
            if len(chain) >= 32: return []
            chain.append(transform)
            transform = transform.child
        for current in reversed(chain):
            placement = current.get_placement()
            state = current.state
            if getattr(state, "alpha", 1.0) <= 0 or not getattr(state, "events", True): return []
            reverse, offsets = current.reverse, current.offsets
            render_width, render_height = current.render_size
            available_width = getattr(state, "available_width", 0) or vn_minigame_stage_size[0]
            available_height = getattr(state, "available_height", 0) or vn_minigame_stage_size[1]
            if reverse is not None and offsets and render_width > 0 and render_height > 0:
                placed_x, placed_y = renpy.display.displayable.place(available_width, available_height, render_width, render_height, placement)
                offset_x, offset_y = offsets[0]
                points = [(mapped[0] + offset_x + placed_x, mapped[1] + offset_y + placed_y) for mapped in (reverse.transform(*point) for point in points)]
            else:
                if getattr(state, "perspective", None) is not None or getattr(state, "matrixtransform", None) is not None: return []
                width, height = vn_minigame_stage_size
                position_x, position_y, anchor_x, anchor_y, offset_x, offset_y, subpixel = placement
                raw = renpy.display.core.absolute.compute_raw
                anchor_x, anchor_y = raw(anchor_x or 0, width), raw(anchor_y or 0, height)
                position_x = raw(position_x or 0, available_width) + (offset_x or 0)
                position_y = raw(position_y or 0, available_height) + (offset_y or 0)
                angle = math.radians(getattr(state, "rotate", 0) or 0)
                scale_x = getattr(state, "zoom", 1.0) * getattr(state, "xzoom", 1.0)
                scale_y = getattr(state, "zoom", 1.0) * getattr(state, "yzoom", 1.0)
                cosine, sine = math.cos(angle), math.sin(angle)
                points = [(position_x + (point[0] - anchor_x) * cosine * scale_x - (point[1] - anchor_y) * sine * scale_y, position_y + (point[0] - anchor_x) * sine * scale_x + (point[1] - anchor_y) * cosine * scale_y) for point in points]
            if not all(math.isfinite(value) for point in points for value in point): return []
        return points

    def vn_stage_object_hotspot_space():
        width, height = vn_minigame_stage_size
        scene = renpy.game.context().scene_lists
        fields = {name: getattr(scene, name, {}).get("master") for name in ("layer_transform", "camera_transform")}
        matrix = (1, 0, 0, 1, 0, 0)
        frame = vn_ui_rect_polygon((0, 0, width, height))
        target = globals().get("vn_stage_display_owner", lambda: (None, None))()[1]
        if target:
            identity = target["id"]
            if not vn_stage_display_receiving(identity): return None
            rows = vn_ui_layout_for_components([identity])
            row = rows.get(identity)
            if not row or not row["visible"] or row["clippedOut"]: return None
            parent = identity
            while parent:
                if vn_ui_get(parent, "opacity") <= 0: return None
                parent = vn_ui_parents.get(parent)
            scale, left, top = vn_stage_display_fit(vn_ui_layout_size(identity, "width", rows), vn_ui_layout_size(identity, "height", rows), target["fit"])
            matrix = vn_ui_matrix_multiply(row["renderMatrix"], (scale, 0, 0, scale, left, top))
            frame = vn_ui_polygon_clip(row["visiblePolygon"], frame)
            if not vn_stage_display_story():
                page = vn_stage_display_pages[identity]
                session = vn_stage_display_page_session(page)
                if not session: return None
                if getattr(renpy.context(), "vn_stage_display_lease", None) != (page, session["token"]):
                    contents = session.get("stageDisplayContents") or {}
                    if not contents.get("view"): return None
                    fields = contents.get("fields", {})
        else:
            if "vn_stage_display_owner" in globals() and getattr(renpy.context(), "vn_stage_display_lease", None) is not None: return None
            if vn_minigame_stage_viewport_enabled and getattr(renpy.store, "vn_current_node", None) is not None and not getattr(renpy.store, "main_menu", False) and not getattr(renpy.store, "vn_flow_phase", None):
                viewport = vn_minigame_stage_viewport
                matrix = (viewport["scale"], 0, 0, viewport["scale"], viewport["offsetX"], viewport["offsetY"])
                frame = vn_stage_object_clip_polygon(frame, viewport["clip"])
        return dict(fields=fields, matrix=matrix, frame=frame)

    def vn_stage_object_project_hotspot(points, space):
        for field in ("layer_transform", "camera_transform"):
            points = vn_stage_object_layer_polygon(points, space["fields"].get(field))
            if not points: return []
        points = vn_stage_object_clip_polygon(points, (0, 0) + vn_minigame_stage_size)
        return vn_ui_polygon_clip([vn_ui_matrix_point(space["matrix"], point) for point in points], space["frame"])

    def vn_stage_object_hotspots(minigame_id):
        import math
        context = vn_minigame_context if isinstance(vn_minigame_context, dict) else {}
        if context.get("minigameId") != minigame_id or vn_minigame_finished is not None: return []
        space = vn_stage_object_hotspot_space()
        if space is None: return []
        rows = []
        width, height = vn_minigame_stage_size
        for item in vn_minigame_stage_object_mounts.get(minigame_id, ()):
            hotspot = item.get("hotspot")
            if not hotspot or not vn_stage_object_present(item): continue
            state = context.get("stageObjects", {}).get(item["id"], {})
            pose = vn_stage_object_live_values(item)
            pose.update({key: state["values"][key] for key in state.get("overridden", ())})
            if not pose.get("visible", True) or pose.get("opacity", 1.0) <= 0: continue
            target = item["target"]
            center_x, center_y = float(pose.get("x", .5)) * width, float(pose.get("y", 1.0 if target.get("kind") == "actor" else .5)) * height
            object_width = width * float(pose.get("scale", 1.0))
            object_height = height * float(pose.get("scale", 1.0))
            left = center_x + float(hotspot["x"]) * object_width
            top = center_y + float(hotspot["y"]) * object_height
            rect_width = max(1, float(hotspot["width"]) * object_width)
            rect_height = max(1, float(hotspot["height"]) * object_height)
            angle = math.radians(float(pose.get("rotation", 0.0)))
            points = []
            for px, py in ((left, top), (left + rect_width, top), (left + rect_width, top + rect_height), (left, top + rect_height)):
                dx, dy = px-center_x, py-center_y
                points.append((center_x + dx*math.cos(angle) - dy*math.sin(angle), center_y + dx*math.sin(angle) + dy*math.cos(angle)))
            points = vn_stage_object_project_hotspot(points, space)
            if len(points) < 3 or abs(vn_ui_polygon_area(points)) < 0.01: continue
            x0, y0 = min(point[0] for point in points), min(point[1] for point in points)
            x1, y1 = max(point[0] for point in points), max(point[1] for point in points)
            if x0 >= x1 or y0 >= y1: continue
            left, top = math.floor(x0), math.floor(y0)
            rows.append(dict(id=item["id"], name=item["name"], x=left, y=top, width=max(1, math.ceil(x1) - left), height=max(1, math.ceil(y1) - top), polygon=[(point[0] - left, point[1] - top) for point in points]))
        return rows

    config.after_load_callbacks.append(vn_stage_object_after_load)
    config.interact_callbacks.append(vn_stage_object_view_update)
`;
  return runtime;
}

export const createMinigameRuntime = createStageObjectRuntime;

export function createStageObjectScreens(): string {
  return `init python:
    class VnStageObjectSource(renpy.Displayable):
        def __init__(self):
            super(VnStageObjectSource, self).__init__()
            target = globals().get("vn_stage_display_owner", lambda: (None, None))()[1]
            self.source = vn_stage_display_source(target["id"]) if target else Layer("master")

        def visit(self):
            return [self.source]

        def find_focusable(self, callback, focus_name):
            return

        def render(self, width, height, st, at):
            renpy.render(self.source, *vn_minigame_stage_size, st, at)
            renpy.redraw(self, 0)
            return renpy.Render(0, 0)

    class VnStageObjectButton(renpy.display.behavior.Button):
        def __init__(self, minigame_id, object_id, source, **properties):
            super(VnStageObjectButton, self).__init__(**properties)
            self.vn_minigame_id, self.vn_object_id, self.vn_source = minigame_id, object_id, source
            self.vn_row = None

        def visit(self):
            return super(VnStageObjectButton, self).visit() + [self.vn_source]

        def get_placement(self):
            row = self.vn_row
            return (row["x"], row["y"], 0, 0, 0, 0, False) if row else (0, 0, 0, 0, 0, 0, False)

        def render(self, width, height, st, at):
            if not self.locked:
                renpy.render(self.vn_source, *vn_minigame_stage_size, st, at)
                self.vn_row = next((row for row in vn_stage_object_hotspots(self.vn_minigame_id) if row["id"] == self.vn_object_id), None)
                renpy.redraw(self, 0)
            row = self.vn_row
            self.window_size = (row["width"], row["height"]) if row else (0, 0)
            result = renpy.Render(*self.window_size)
            if not row: return result
            if self.is_focused(): result.canvas().polygon("#ffffff42", row["polygon"])
            if self.clicked is not None and not self.locked:
                mask = renpy.Render(*self.window_size)
                mask.canvas().polygon("#ffffffff", row["polygon"])
                result.add_focus(self, None, 0, 0, *self.window_size, 0, 0, mask)
            return result

        def event(self, ev, x, y, st):
            if self.vn_row is None: return None
            return super(VnStageObjectButton, self).event(ev, x, y, st)

screen vn_minigame_stage_objects(minigame_id):
    zorder 49
    timer 0.001 action Function(vn_stage_object_prepare, minigame_id)
    timer 0.05 repeat True action Function(vn_stage_object_tick, minigame_id)
    $ _vn_stage_source = VnStageObjectSource()
    for _vn_stage_item in vn_minigame_stage_object_mounts.get(minigame_id, ()):
        if _vn_stage_item.get("hotspot"):
            add VnStageObjectButton(minigame_id, _vn_stage_item["id"], _vn_stage_source, action=Function(vn_stage_object_click, _vn_stage_item["id"]), hover_sound=vn_ui_hover_sound, activate_sound=style.button.activate_sound) id ("vn_stage_object_" + _vn_stage_item["id"])
`;
}
