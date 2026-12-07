import type { BlueprintNode, Project } from '../core/model';
import { newGameInitializers } from '../core/new-game';
import { resolveStoryEntry, storyEntryTarget } from '../core/story-entry';
import { pythonBlockLiteral, pythonLiteral } from './literals';

export function storyEntryExpression(node: BlueprintNode, expression: (pin: string, fallback?: string) => string): string {
  const target = storyEntryTarget(node.properties);
  return node.properties.targetKind === undefined ? expression('nodeId', '') : node.properties.targetKind === 'passage'
    ? `vn_story_entry_node("passage", ${expression('nodeId', '')})`
    : `vn_story_entry_node(${pythonLiteral(target?.kind)}, ${pythonLiteral(target?.id)})`;
}

export function createNewGameRuntime(project: Project): string {
  const graphs = newGameInitializers(project);
  const entries = Object.fromEntries([
    ...project.chapters.map(chapter => ({ kind: 'chapter' as const, id: chapter.id })),
    ...project.scenes.map(scene => ({ kind: 'scene' as const, id: scene.id })),
    ...project.nodes.filter(node => node.kind === 'passage').map(node => ({ kind: 'passage' as const, id: node.id })),
  ].map(target => [target.kind + ':' + target.id, resolveStoryEntry(project, target).node?.id ?? null]));
  const metadata = Object.fromEntries(graphs.map(graph => [graph.id, Object.fromEntries(graph.exposedInputs.map(pin => [pin.id, { type: pin.dataType, required: pin.required, hasDefault: pin.defaultValue !== undefined, value: pin.defaultValue }]))]));
  const invoke = graphs.map(graph => `    ${graph === graphs[0] ? 'if' : 'elif'} _vn_new_game_request.get("graphId") == ${pythonLiteral(graph.id)}:
        call vn_blueprint_${graph.id}(${graph.exposedInputs.map(pin => `vn_bp_in_${graph.id}_${pin.id}=_vn_new_game_request["inputs"].get(${pythonLiteral(pin.id)})`).join(', ')}) from vn_new_game_initialize_${graph.id}`).join('\n');
  return `default vn_new_game_initializing = False

init python:
    vn_story_entries = ${pythonBlockLiteral(entries, 1)}
    vn_new_game_initializers = ${pythonBlockLiteral(metadata, 1)}
    vn_new_game_nodes = frozenset(${pythonLiteral(project.nodes.map(node => node.id))})
    vn_new_game_key = ${pythonLiteral('vn_new_game:' + project.id)}

    def vn_new_game_copy(value, depth=0):
        import builtins
        if depth > 16: raise ValueError("新游戏实参嵌套过深。")
        if value is None or isinstance(value, (bool, str)): return value
        if isinstance(value, (int, float)) and not isinstance(value, bool) and __import__("math").isfinite(value): return value
        if isinstance(value, (builtins.list, builtins.tuple)) and len(value) <= 1024: return [vn_new_game_copy(item, depth + 1) for item in value]
        if isinstance(value, builtins.dict) and len(value) <= 1024 and all(isinstance(key, str) for key in value): return {key: vn_new_game_copy(item, depth + 1) for key, item in value.items()}
        raise ValueError("新游戏只接受可保存的纯数据实参。")

    def vn_story_entry_node(kind, identity):
        target = vn_story_entries.get(str(kind) + ":" + str(identity))
        if target is None: raise ValueError("剧情目录或段落入口无效，请在编辑器中重新选择。")
        return target

    def vn_new_game_prepare(options=None):
        options = vn_new_game_copy(options or {})
        if not isinstance(options, dict) or set(options) - {"graphId", "inputs", "target", "nodeId", "dialoguePageId", "transition", "resetParameters"}: raise ValueError("新游戏配置无效。")
        reset = options.get("resetParameters", True)
        if not isinstance(reset, bool): raise ValueError("重置本局参数必须是开关。")
        target = options.get("target")
        node_id = vn_story_entry_node(target.get("kind"), target.get("id")) if isinstance(target, dict) else options.get("nodeId", ${pythonLiteral(project.entryId)})
        if node_id not in vn_new_game_nodes: raise ValueError("新游戏剧情入口已不存在。")
        graph_id = options.get("graphId")
        supplied = options.get("inputs") or {}
        if not isinstance(supplied, dict): raise ValueError("初始化实参必须是参数表。")
        if graph_id is not None and graph_id not in vn_new_game_initializers: raise ValueError("初始化蓝图不可用。")
        ports = vn_new_game_initializers.get(graph_id, {})
        if set(supplied) - set(ports): raise ValueError("初始化蓝图的实参已失效。")
        inputs = {}
        for identity, port in ports.items():
            kind = port["type"]
            if kind in ("uiObject", "stageObject", "exec", "list"): raise ValueError("初始化输入不能跨新游戏保留对象实例或此类型：" + identity)
            if identity not in supplied and port["required"] and not port["hasDefault"]: raise ValueError("缺少初始化输入：" + identity)
            value = supplied.get(identity, port.get("value"))
            valid = value is None and not port["required"] or (isinstance(value, (bool, str)) or vn_ui_interface_finite(value) or vn_ui_transform_valid(value)) and (kind == "any" or vn_ui_interface_valid(kind, value))
            if not valid: raise ValueError("初始化输入类型不符：" + identity)
            inputs[identity] = vn_new_game_copy(value)
        page = options.get("dialoguePageId")
        if page is not None: page = vn_story_dialogue_target(page)
        transition = options.get("transition")
        if transition is not None and (not isinstance(transition, dict) or set(transition) - {"mode", "duration", "color"} or transition.get("mode") not in ("none", "dissolve", "fade") or not vn_ui_interface_finite(transition.get("duration")) or not 0 <= transition["duration"] <= 3600 or not isinstance(transition.get("color"), str) or not __import__("re").fullmatch(r"#[0-9a-fA-F]{6}", transition["color"])): raise ValueError("剧情入口转场无效。")
        return dict(graphId=graph_id, inputs=inputs, nodeId=node_id, dialoguePageId=page, transition=transition, resetParameters=reset)

    def vn_story_entry_transition(transition):
        global vn_pending_scene_transition, vn_current_scene
        if transition is not None:
            if vn_pending_scene_transition is None and not vn_flow_transition_source_preserved(): renpy.with_statement(None)
            vn_pending_scene_transition = dict(transition)
            vn_current_scene = None

    def vn_start_new_game(options=None):
        if renpy.session.get(vn_new_game_key) is not None or vn_new_game_initializing: return False
        try:
            request = vn_new_game_prepare(options)
            carried = {identity: vn_new_game_copy(vn_parameter_get(identity)) for identity in ${pythonLiteral(project.variables.filter(variable => !variable.persistent && !variable.source).map(variable => variable.id))}} if not request["resetParameters"] else {}
            if any(not vn_parameter_value_valid(vn_parameter_info[identity], value) for identity, value in carried.items()): raise ValueError("要带入的本局参数类型无效。")
        except (ValueError, TypeError, KeyError) as error:
            renpy.notify(str(error))
            renpy.log("VNS 开始新游戏：" + str(error))
            return False
        renpy.session[vn_new_game_key] = dict(options=request, carried=carried)
        renpy.full_restart(transition=None, label="start", target="start")

    def vn_new_game_take_request():
        request = renpy.session.pop(vn_new_game_key, None)
        if request is None: return None
        if "options" not in request: return vn_new_game_prepare(request)
        result = vn_new_game_prepare(request["options"])
        carried = vn_new_game_copy(request.get("carried", {}))
        permitted = set(${pythonLiteral(project.variables.filter(variable => !variable.persistent && !variable.source).map(variable => variable.id))})
        if set(carried) - permitted or any(not vn_parameter_value_valid(vn_parameter_info[identity], value) for identity, value in carried.items()): raise ValueError("新游戏带入参数无效。")
        result["carried"] = carried if not result["resetParameters"] else {}
        return result

    class VnStartGame(Action, DictEquality):
        def __init__(self, options=None):
            self.options = options
        def get_sensitive(self):
            return not vn_new_game_initializing and renpy.session.get(vn_new_game_key) is None
        def __call__(self):
            return vn_start_new_game(self.options)

label vn_new_game_initialize(_vn_new_game_request):
${invoke || '    pass'}
    return
`;
}
