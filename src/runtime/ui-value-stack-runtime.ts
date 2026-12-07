import { gameData, gameDataEntry } from '../core/game-data';
import { uiValueSystemTypes } from '../core/ui-value-source-data';
import { declaredUiComponents, type Project, type UiComponent } from '../core/model';
import { projectGraphs } from '../core/project-resources';
import { uiPages } from '../core/ui-pages';
import { uiValueResourceTypes, uiValueRowFields, uiValueSourceAtoms, type UiValueStack } from '../core/ui-value-stack-schema';
import { uiTransformFields } from '../core/ui-transform-value';
import { isConfirmationPage } from '../core/ui-confirmation';
import { pythonBlockLiteral, pythonLiteral } from './literals';
import { usesAuthoredDialogInterface } from '../core/ui-dialog-contract';
import { globalGameDataKeys } from '../core/game-data-keys';

export function usesUiValueStackRuntime(project: Project): boolean {
  return !!project.ui.clickPlans?.length || Object.values(project.ui.pageInterfaces ?? {}).some(definition => definition.dialogActions?.length || usesAuthoredDialogInterface(definition))
    || Object.values(project.ui.confirmation?.routes ?? {}).some(route => route?.inputs && Object.keys(route.inputs).length || route?.when)
    || uiPageUsesValueStacks(declaredUiComponents(project))
    || projectGraphs(project).some(graph => graph.nodes.some(node => node.type === 'openDataDialog'));
}

export function uiPageUsesValueStacks(components: readonly UiComponent[]): boolean {
  return components.some(component => uiComponentUsesTransformStack(component) || Object.values(component.propertyControls ?? {}).some(control => control.stack));
}

export const uiComponentUsesTransformStack = (component: UiComponent): boolean => !!(component.objectRoot && component.transformInput?.stack);

export function uiValueStackDependencies(project: Project, stack: UiValueStack) {
  const atoms = uiValueSourceAtoms(stack.base);
  const parameters = [...new Set(atoms.flatMap(atom => atom.kind === 'variable' ? [atom.variableId] : []))];
  const preferences = atoms.flatMap(atom => atom.kind === 'preference' ? [[atom.key, atom.key === 'characterVolume' ? atom.characterId ?? '' : null]] : []);
  const rowScoped = atoms.some(atom => atom.kind === 'row') || project.variables.some(variable => parameters.includes(variable.id) && variable.source && gameDataEntry(variable.source).list);
  const ownerScoped = atoms.some(atom => atom.kind === 'pageInput' || atom.kind === 'pageState' || atom.kind === 'content' && atom.binding === 'confirmation');
  return { parameters, preferences, rowScoped, ownerScoped };
}

export function createUiValueStackRuntime(project: Project): string {
  if (!usesUiValueStackRuntime(project)) return '';
  const authored = Object.values(project.ui.pageInterfaces ?? {}).some(usesAuthoredDialogInterface);
  const components = declaredUiComponents(project);
  const resources = {
    asset: project.assets.map(asset => asset.id), scene: project.scenes.map(scene => scene.id), character: project.characters.map(character => character.id),
    story: project.nodes.filter(node => node.kind === 'passage').map(node => node.id),
    ui: uiPages(project).map(page => page.id), component: components.map(component => component.id), object: components.filter(component => component.objectRoot).map(component => component.id), variable: project.variables.map(variable => variable.id),
  };
  const rowFields = gameData.filter(entry => (uiValueRowFields as readonly string[]).includes(entry.key));
  return `    vn_ui_value_resources = {kind: frozenset(ids) for kind, ids in ${pythonBlockLiteral(resources, 1)}.items()}
    vn_ui_value_resource_types = frozenset(${pythonLiteral(uiValueResourceTypes)})
    vn_ui_value_row_fields = ${pythonLiteral(Object.fromEntries(rowFields.map(entry => [entry.key, entry.type])))}
    vn_ui_value_system_fields = ${pythonLiteral(uiValueSystemTypes)}
    vn_ui_value_transform_fields = frozenset(${pythonLiteral(uiTransformFields)})
    vn_ui_value_content_title = ${pythonLiteral(project.name)}
    vn_ui_value_confirmation_pages = frozenset(${pythonLiteral(uiPages(project).filter(page => isConfirmationPage(project, page.id)).map(page => page.id))})

    class VnUiValueStackError(Exception):
        pass

    class VnUiValueStackUnavailable(VnUiValueStackError):
        pass

    def vn_ui_value_stack_number(value):
        import math
        if isinstance(value, bool) or not isinstance(value, (int, float)): return False
        try: return math.isfinite(value)
        except OverflowError: return False

    def vn_ui_value_stack_text_length(value):
        return len(value.encode("utf-16-le", "surrogatepass")) // 2

    def vn_ui_value_stack_identity(value, page=False):
        import re
        return isinstance(value, str) and (value not in ("constructor", "prototype") and re.fullmatch(r"[a-z][a-z0-9_]{0,63}", value) is not None or page and len(value) <= 80 and re.fullmatch(r"ui:[a-zA-Z]+", value) is not None)

    def vn_ui_value_stack_color(value):
        import re
        if not isinstance(value, str) or re.fullmatch(r"#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?", value) is None:
            raise VnUiValueStackError("颜色必须使用 #RRGGBB 或 #RRGGBBAA。")
        rgba = value[1:] + ("ff" if len(value) == 7 else "")
        return [int(rgba[index:index + 2], 16) for index in (0, 2, 4, 6)]

    def vn_ui_value_stack_transform(value, bounded=True):
        import builtins
        if not isinstance(value, builtins.dict) or not vn_ui_value_transform_fields.issuperset(value): return False
        for field, number in value.items():
            if not vn_ui_value_stack_number(number): return False
            if bounded and (field in ("width", "height") and number < 0 or field in ("anchorX", "anchorY", "pivotX", "pivotY", "opacity") and not 0 <= number <= 1): return False
        return True

    def vn_ui_value_stack_valid(kind, value, item_type=None):
        import builtins, re
        if kind == "number": return vn_ui_value_stack_number(value)
        if kind == "boolean": return isinstance(value, bool)
        if kind == "string": return isinstance(value, str) and vn_ui_value_stack_text_length(value) <= 32768
        if kind == "color": return isinstance(value, str) and re.fullmatch(r"#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?", value) is not None
        if kind in vn_ui_value_resource_types: return value == "" or vn_ui_value_stack_identity(value, kind == "ui")
        if kind == "uiTransform": return vn_ui_value_stack_transform(value)
        if kind == "list": return isinstance(value, builtins.list) and len(value) <= 1024 and all(vn_ui_value_stack_valid(item_type, item) for item in value)
        if kind is None: return any(vn_ui_value_stack_valid(candidate, value) for candidate in ("number", "boolean", "string", "uiTransform"))
        return False

    def vn_ui_value_stack_copy(value):
        import builtins
        if isinstance(value, builtins.dict): return dict(value)
        if isinstance(value, builtins.list): return [vn_ui_value_stack_copy(item) for item in value]
        return value

    def vn_ui_value_stack_read(table, key, message):
        import builtins
        if not isinstance(table, builtins.dict) or key not in table: raise VnUiValueStackUnavailable(message)
        value = table[key]
        if not vn_ui_value_stack_valid(None, value) and not vn_ui_value_stack_valid("list", value):
            raise VnUiValueStackError("来源值不是受支持的纯数据。")
        return value

    def vn_ui_value_stack_page_value(atom, context):
        owner, page = context.get("owner"), atom["pageId"]
        if not owner:
            raise VnUiValueStackUnavailable("当前页面实例尚不可用。")
        if owner[1] != page:
            raise VnUiValueStackUnavailable("页面来源只能读取本次打开的页面实例。")
        record = vn_ui_interface_records.get(owner)
        if record is None:
            raise VnUiValueStackUnavailable("当前页面实例尚不可用。")
        if type(record.get("version")) is not int or record["version"] != 1 or owner in vn_ui_interface_recovery:
            raise VnUiValueStackError("当前页面接口不可用。")
        if atom["kind"] == "pageInput":
            key = atom["parameterId"]
            definitions = vn_ui_confirmation_interfaces if record.get("confirmation") and not record.get("dataDialog") else vn_ui_interfaces
            definition = definitions.get(page, {}).get("inputs", {}).get(key)
            if not definition: raise VnUiValueStackError("当前页面没有所选输入。")
            inputs = record.get("inputs")
            if inputs is None or key not in inputs: raise VnUiValueStackError("当前页面实例缺少已声明的输入。")
            value = vn_ui_value_stack_read(inputs, key, "当前页面没有所选输入。")
        else:
            key = atom["variableId"]
            definition = vn_ui_state_definitions.get(page, {}).get(key)
            if not definition: raise VnUiValueStackError("当前页面没有所选页面状态。")
            value = vn_ui_state_records.get(owner, {}).get("values", {}).get(key, definition["initial"])
        if not vn_ui_value_stack_valid(definition["type"], value):
            raise VnUiValueStackError("当前页面来源的值与声明类型不符。")
        return value

    def vn_ui_value_stack_atom(atom, context):
        kind = atom.get("kind")
        if kind == "design": return vn_ui_value_stack_read(context, "design", "此处不能读取属性设计值。")
        if kind == "literal":
            value = atom["value"]
            if vn_ui_value_stack_valid(None, value) or vn_ui_value_stack_valid("list", value): return value
            raise VnUiValueStackError("固定值不是受支持的纯数据。")
        if kind == "content":
            binding = atom.get("binding")
            if binding == "title": return vn_ui_value_content_title
            if binding == "tooltip":
                content = context.get("content", {})
                value = content["tooltip"] if "tooltip" in content else GetTooltip()
                if value is None and "tooltip" not in content: value = ""
                if not vn_ui_value_stack_valid("string", value): raise VnUiValueStackError("当前悬停提示的值与声明类型不符。")
                return value
            if binding == "confirmation":
                owner = context.get("owner")
                record = vn_ui_interface_records.get(owner) if owner else None
                if not owner or not record or type(record.get("version")) is not int or record["version"] != 1 or owner in vn_ui_interface_recovery or not vn_ui_value_stack_owner_alive(owner):
                    return ""
                if not record.get("confirmation") and not record.get("dataDialog"):
                    return ""
                inputs = record.get("inputs", {})
                session = (record.get("task") or {}).get("native") or {}
${authored ? `                message_input = vn_ui_confirmation_message_input(record["page"])
                value = inputs.get(message_input) if message_input in inputs else session.get("message", "")` : `                value = inputs.get("message") if "message" in inputs else session.get("message", "")`}
                if not vn_ui_value_stack_valid("string", value): raise VnUiValueStackError("本次弹窗提示的值与声明类型不符。")
                return value
            raise VnUiValueStackError("不支持的动态文字来源。")
        if kind == "resource":
            identity = atom["id"]
            if identity not in vn_ui_value_resources.get(atom["resource"], ()):
                raise VnUiValueStackError("来源资源不存在。")
            return identity
        if kind == "variable":
            identity = atom["variableId"]
            info = vn_parameter_info.get(identity)
            if info is None: raise VnUiValueStackError("来源作品变量不存在。")
            candidates, row_field = context.get("parameter_values", {}), info.get("source")
            if row_field in vn_ui_value_row_fields: value = vn_ui_value_stack_row_read(context, row_field)
            elif identity in candidates: value = candidates[identity]
            else: value = vn_parameter_get(identity)
            if not vn_ui_value_stack_valid(info["type"], value): raise VnUiValueStackError("来源作品变量的值与声明类型不符。")
            return value
        if kind in ("pageInput", "pageState"): return vn_ui_value_stack_page_value(atom, context)
        if kind == "preference":
            key, character = atom["key"], atom.get("characterId")
            info = vn_preference_info.get(key)
            if info is None: raise VnUiValueStackError("来源玩家设置不存在。")
            candidate_key = (key, (character or "") if key == "characterVolume" else None)
            candidates = context.get("preference_values", {})
            try: value = candidates[candidate_key] if candidate_key in candidates else vn_preference_get(key, character)
            except Exception as problem: raise VnUiValueStackError(str(problem)) from None
            if not vn_ui_value_stack_valid(info["type"], value): raise VnUiValueStackError("来源玩家设置的值与声明类型不符。")
            return value
        if kind == "gameData":
            if atom.get("field") not in ${pythonLiteral(globalGameDataKeys)}: raise VnUiValueStackError("游戏数据字段不存在。")
            return vn_game_data(atom["field"])
        if kind == "row" and atom.get("field") in vn_ui_value_row_fields:
            field = atom["field"]
            value = vn_ui_value_stack_row_read(context, field)
            if not vn_ui_value_stack_valid(vn_ui_value_row_fields[field], value): raise VnUiValueStackError("列表行字段的值与声明类型不符。")
            return value
        if kind == "stepOutput": return vn_ui_value_stack_read(context.get("step_outputs", {}).get(atom["stepId"]), atom["outputId"], "这一步的结果不可用。")
        if kind == "planInput": return vn_ui_value_stack_read(context.get("plan_inputs"), atom["inputId"], "缺少本次计划输入。")
        if kind == "system" and atom.get("field") in vn_ui_value_system_fields:
            field = atom["field"]
            value = vn_ui_value_stack_read(context.get("system"), field, "当前系统操作没有这项信息。")
            if not vn_ui_value_stack_valid(vn_ui_value_system_fields[field], value): raise VnUiValueStackError("系统操作字段的值与声明类型不符。")
            return value
        raise VnUiValueStackError("不支持的属性来源。")

    def vn_ui_value_stack_source(source, context):
        kind = source.get("kind")
        if kind == "select":
            condition = vn_ui_value_stack_atom(source["condition"], context)
            if not isinstance(condition, bool): raise VnUiValueStackError("条件选择需要开关值。")
            return vn_ui_value_stack_atom(source["whenTrue"] if condition else source["whenFalse"], context)
        if kind == "template":
            words, length = [], 0
            for part in source["parts"]:
                value = part if isinstance(part, str) else vn_ui_value_stack_atom(part, context)
                if not any(vn_ui_value_stack_valid(candidate, value) for candidate in ("string", "number", "boolean")):
                    raise VnUiValueStackError("文字模板只能读取文字、数值或开关。")
                text = vn_ui_controller_page_text(value)
                length += vn_ui_value_stack_text_length(text)
                if length > 32768: raise VnUiValueStackError("文字模板的结果超过 32768 个字符。")
                words.append(text)
            return "".join(words)
        return vn_ui_value_stack_atom(source, context)

    def vn_ui_value_stack_modify(value, row):
        import math
        kind = row["kind"]
        if kind == "number":
            operand, operation = row["value"], row["operation"]
            if not vn_ui_value_stack_number(value) or not vn_ui_value_stack_number(operand): raise VnUiValueStackError("数值修改器需要有限数值。")
            left, right = float(value), float(operand)
            if operation == "add": result = left + right
            elif operation == "subtract": result = left - right
            elif operation == "multiply": result = left * right
            elif operation == "divide":
                if right == 0: raise VnUiValueStackError("除数不能为零。")
                result = left / right
            else: raise VnUiValueStackError("不支持的数值运算。")
            if not math.isfinite(result): raise VnUiValueStackError("数值修改结果超出有限数值范围。")
            return result
        if kind == "clamp":
            lower, upper = row["min"], row["max"]
            if not all(vn_ui_value_stack_number(item) for item in (value, lower, upper)) or lower > upper:
                raise VnUiValueStackError("数值限幅需要有效的上下限和有限数值。")
            return min(upper, max(lower, value))
        if kind == "transform":
            operation, delta = row["operation"], row["value"]
            if operation not in ("offset", "scale", "override") or not vn_ui_value_stack_transform(value, False) or not vn_ui_value_stack_transform(delta, operation == "override"):
                raise VnUiValueStackError("界面变换修改器需要有效的变换。")
            result = dict(value)
            for field, number in delta.items():
                if operation == "override": result[field] = number
                elif operation == "offset": result[field] = float(result.get(field, 0)) + float(number)
                else: result[field] = float(result.get(field, 1)) * float(number)
            if not vn_ui_value_stack_transform(result, False): raise VnUiValueStackError("界面变换修改结果不是有限数值。")
            return result
        if kind == "affix":
            if not isinstance(value, str): raise VnUiValueStackError("前后缀修改器需要文字。")
            return row.get("prefix", "") + value + row.get("suffix", "")
        if kind == "format":
            if not any(vn_ui_value_stack_valid(candidate, value) for candidate in ("string", "number", "boolean")):
                raise VnUiValueStackError("文字格式修改器需要文字、数值或开关。")
            return vn_ui_format_text(value, row["format"])
        if kind == "color":
            amount = row["amount"]
            if not vn_ui_value_stack_number(amount) or not 0 <= amount <= 1: raise VnUiValueStackError("混合比例必须在 0 到 1 之间。")
            left, right = vn_ui_value_stack_color(value), vn_ui_value_stack_color(row["color"])
            return "#" + "".join("%02x" % math.floor(start + (end - start) * amount + 0.5) for start, end in zip(left, right))
        if kind == "opacity":
            factor = row["factor"]
            if not vn_ui_value_stack_number(factor) or not 0 <= factor <= 1: raise VnUiValueStackError("透明系数必须在 0 到 1 之间。")
            if vn_ui_value_stack_number(value): return min(1, max(0, float(value) * float(factor)))
            channels = vn_ui_value_stack_color(value)
            channels[3] = math.floor(channels[3] * factor + 0.5)
            return "#" + "".join("%02x" % channel for channel in channels)
        raise VnUiValueStackError("不支持的属性修改器。")

    def vn_ui_value_stack(stack, context=None):
        try:
            if type(stack.get("version")) is not int or stack["version"] != 1: raise VnUiValueStackError("属性来源版本不受支持。")
            value = vn_ui_value_stack_source(stack["base"], context or {})
            for index, row in enumerate(stack.get("modifiers", ()), 1):
                if row.get("enabled") is False: continue
                try: value = vn_ui_value_stack_modify(value, row)
                except VnUiValueStackError as problem: raise VnUiValueStackError("第 {} 项修改器 ({})：{}".format(index, row["id"], problem)) from None
            if not vn_ui_value_stack_valid(stack["type"], value, stack.get("itemType")):
                raise VnUiValueStackError("计算结果与声明类型或范围不符：" + stack["type"] + "。")
            kind = stack["type"]
            if kind in vn_ui_value_resource_types and value and value not in vn_ui_value_resources[kind]:
                raise VnUiValueStackError("计算结果引用的资源不存在。")
            item_type = stack.get("itemType")
            if kind == "list" and item_type in vn_ui_value_resource_types and any(item and item not in vn_ui_value_resources[item_type] for item in value):
                raise VnUiValueStackError("列表中有不存在的资源引用。")
            return vn_ui_value_stack_copy(value)
        except (AttributeError, KeyError, TypeError, ValueError, OverflowError, ZeroDivisionError) as problem:
            raise VnUiValueStackError("属性来源无法计算：" + str(problem)) from None

    def vn_ui_value_stack_inputs(stacks, context=None):
        import builtins
        if stacks is None: return {}
        if not isinstance(stacks, builtins.dict) or len(stacks) > 128 or any(not vn_ui_value_stack_identity(key) for key in stacks):
            raise VnUiValueStackError("实参标识无效或超过 128 项。")
        result = {}
        for key, stack in stacks.items():
            try: result[key] = vn_ui_value_stack(stack, context)
            except VnUiValueStackError as problem: raise VnUiValueStackError("实参 " + key + "：" + str(problem)) from None
        return result

    def vn_ui_value_stack_task_context(task, **values):
        result = dict(values)
        result["owner"] = vn_ui_interface_key(task) if task and task.get("page") else None
        return result

    def vn_ui_value_stack_owner_alive(owner):
        record = vn_ui_interface_records.get(owner)
        task = record.get("task") if record else None
        if not task or vn_ui_interface_key(task) != owner: return False
        return vn_bp_task_alive({key: task.get(key) for key in ("page", "pageToken", "native", "minigame", "flow")})

    def vn_ui_value_stack_owner(page_id, include_task=True):
        task = vn_bp_task or {}
        if include_task and task.get("page") == page_id:
            return vn_ui_interface_key(task)
        if page_id is not None and page_id == globals().get("vn_game_ui_page"):
            return vn_game_ui_key if vn_bp_task_alive(vn_game_ui_task()) else False
        screen = renpy.current_screen()
        if screen is not None:
            name, scope = screen.screen_name[0], screen.scope
            if name == "confirm" or name in vn_ui_native_page_screens.get(page_id, ()) or name in globals().get("vn_system_presenter_hosts", {}).get(page_id, ()):
                token = scope.get("_vn_native_page_tokens", {}).get(page_id)
                if token is not None: return ("native", page_id, token)
                if name == "confirm": return False
            elif name in ("vn_blueprint_pages", "vn_ui_page_wait") or name == "vn_custom_page_" + page_id:
                session = scope.get("_vn_session") or vn_ui_page_sessions.get(page_id)
                if session and session.get("token") is not None: return ("page", page_id, session["token"])
                if not vn_minigame_owns_page(page_id): return False
        if include_task: return vn_ui_controller_page_key(page_id) or False
        task = vn_bp_task_create(page_id, create_native=False)
        return vn_ui_interface_key(task) if task and task.get("page") == page_id and vn_bp_task_alive(task) else False

    def vn_ui_value_stack_screen_get(page_id, session=None):
        import functools
        if session and session.get("token") is not None:
            owner = ("native" if session.get("confirmation") or session.get("systemRole") else "page", page_id, session["token"])
        else:
            owner = vn_ui_value_stack_owner(page_id, False)
        return functools.partial(vn_ui_get, owner=owner)

    def vn_ui_value_stack_explicit_get(owner):
        import functools
        return functools.partial(globals().get("vn_ui_preset_display", vn_ui_get), owner=owner)

    def vn_ui_value_stack_current_row(row_root=None):
        row = getattr(globals().get("vn_game_row"), "record", None)
        return row if row is None or row_root is None or row.get("_vn_value_root") == row_root else None

    def vn_ui_value_stack_row_read(context, field):
        row = context.get("row")
        if row is None: raise VnUiValueStackUnavailable("当前没有相应的列表行数据。")
        if field not in row: raise VnUiValueStackError("当前列表行没有这项数据。")
        return vn_ui_value_stack_read(row, field, "当前列表行没有这项数据。")

    def vn_ui_value_stack_capture_rows(owner, row_root, records):
        if not owner: return
        cache = getattr(vn_ui_value_stack_capture_rows, "records", {})
        for key in tuple(cache):
            if key[0] != owner and not vn_ui_value_stack_owner_alive(key[0]): del cache[key]
        cache[owner, row_root] = tuple(dict({key: value if vn_ui_value_stack_valid(vn_ui_value_row_fields[key], value) else None for key, value in record.items() if key in vn_ui_value_row_fields}, _vn_value_root=row_root) for record in records)
        vn_ui_value_stack_capture_rows.records = cache

    def vn_ui_value_stack_rows(row_root, owner):
        cache = getattr(vn_ui_value_stack_capture_rows, "records", {})
        if owner: return cache.get((owner, row_root), ()) if vn_ui_value_stack_owner_alive(owner) else ()
        return tuple(row for (key, root), records in cache.items() if root == row_root and vn_ui_value_stack_owner_alive(key) for row in records)

    def vn_ui_value_stack_clear_rows():
        vn_ui_value_stack_capture_rows.records = {}
        if "vn_game_row" in globals(): vn_game_row(None)

    def vn_ui_value_stack_with_row(row, callback):
        previous = vn_ui_value_stack_current_row()
        vn_game_row(row)
        try: return callback()
        finally: vn_game_row(previous)

    def vn_ui_value_stack_diagnostic(component_id, property, problem):
        message = "属性来源与叠加错误（" + component_id + " · " + property + "）：" + str(problem)
        reported = getattr(vn_ui_value_stack_diagnostic, "reported", None)
        if reported is None: reported = vn_ui_value_stack_diagnostic.reported = set()
        if message not in reported and len(reported) < 1024:
            reported.add(message)
            renpy.log(message)

`;
}
