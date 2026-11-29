import type { UiComponent } from '../core/model';
import { uiControllerPageInputs } from '../core/ui-controller-page-ports';
import { pythonLiteral } from './literals';

export function createUiControllerPagePortRuntime(components: readonly UiComponent[]): string {
  const inputs = Object.fromEntries(components.flatMap(component => {
    const bindings = uiControllerPageInputs(component);
    return bindings ? [[component.id, bindings]] : [];
  }));
  return `    vn_ui_controller_page_inputs = ${pythonLiteral(inputs)}

    def vn_ui_controller_page_task(page_id):
        if (vn_ui_lifecycle_context or {}).get("phase") == "closed" and vn_ui_lifecycle_context.get("page") == page_id:
            return None
        task = vn_bp_task if vn_bp_task and vn_bp_task.get("page") == page_id else vn_bp_task_create(page_id, create_native=False)
        return task if task and task.get("page") == page_id and vn_bp_task_alive(task) else None

    def vn_ui_controller_page_key(page_id):
        task = vn_ui_controller_page_task(page_id)
        return vn_ui_interface_key(task) if task else None

    def vn_ui_controller_page_read(binding, direction, owner=None):
        key = vn_ui_controller_page_key(binding["pageId"]) if owner is None else owner
        record = vn_ui_interface_records.get(key) if key and key[1] == binding["pageId"] else None
        value = record.get(direction, {}).get(binding["parameterId"]) if record and record.get("version") == 1 else None
        return value if vn_ui_interface_valid(binding["type"], value) else binding["initial"]

    def vn_ui_controller_page_text(value):
        if isinstance(value, str): return value
        if isinstance(value, bool): return "是" if value else "否"
        if not value: return "0"
        text = repr(float(value))
        if "e" not in text: return text.removesuffix(".0")
        mantissa, exponent = text.split("e")
        exponent = int(exponent)
        if -6 <= exponent < 21: return format(__import__("decimal").Decimal(text), "f")
        return "{}e{:+d}".format(mantissa, exponent)

    def vn_ui_controller_page_display(component_id, property, owner=None):
        binding = vn_ui_controller_page_inputs.get(component_id, {}).get(property)
        if binding is None:
            return None
        get = vn_ui_value_stack_explicit_get(owner) if owner is not None and "vn_ui_value_stack" in globals() else None
        if not (vn_ui_route_active(component_id, "pageInput", property) if get is None else vn_ui_route_active(component_id, "pageInput", property, get)):
            return None
        value = vn_ui_controller_page_read(binding, "inputs", owner)
        if property == "text":
            return vn_ui_controller_page_text(value)
        if property == "value":
            return max(0.0, min(1.0, value))
        if property in ("image", "video"):
            asset = vn_bp_assets.get(value) if value else None
            return value if asset and asset.get("kind") == property else ""
        return value
`;
}
