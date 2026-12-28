import type { BlueprintValue, Project, UiComponent, VariableValue } from '../core/model';
import { uiControlBindingName } from '../core/ui-control-authoring';
import { uiControlDefinition, uiControlEffectiveValue, uiControlPrimaryProperty } from '../core/ui-control-properties';
import { uiDesignPageSnapshot } from '../core/ui-design-page-preview';
import { godotFlowDirectory, godotFlowLayout } from './godot-flow-layout';
import { pauseButtons } from './godot-pause-page';
import { godotSettingAppearance } from './godot-preferences-page';
import { staffText } from './godot-staff-page';
import type { GodotUiLayer } from './godot-ui-page';
import type { GodotMediaRequest } from './godot-visuals';

/** 展开组合控件，保留宿主的层级和布局。按最终可见图层收集素材和设计值。 */
export function canvasSystemWidgets(project: Project, source: UiComponent[], pageInputs: Record<string, BlueprintValue>, editingFlowId?: string) {
  const inputs: Record<string, VariableValue> = {};
  for (const [id, value] of Object.entries(pageInputs)) if (typeof value !== 'object') inputs[id] = value;
  const rolls = new Set<string>();
  const charts = new Map<string, UiComponent>();
  const settings = new Map<string, ReturnType<typeof uiDesignPageSnapshot>>();
  const components = source.flatMap((item): UiComponent | UiComponent[] => {
    if (item.objectRoot) return item;
    if (item.kind === 'pauseMenu') return pauseButtons(project, item);
    if (item.kind === 'staffRoll') {
      rolls.add(item.id);
      return staffText(item);
    }
    if (item.kind === 'flowchart') {
      charts.set(item.id, item);
      // 节点的皮肤和底色由剧情图绘制，宿主只负责变换、透明度和裁切。
      return { ...item, kind: 'panel', skin: undefined, style: { opacity: item.style?.opacity, playerOpacity: item.style?.playerOpacity } };
    }
    if (item.kind === 'preference' || item.kind === 'preferenceChoice') {
      const snapshot = uiDesignPageSnapshot(project, item, inputs);
      settings.set(item.id, snapshot);
      return snapshot.component;
    }
    return item;
  });

  function compile(layers: GodotUiLayer[], requireMedia: GodotMediaRequest) {
    const controls: Record<string, ReturnType<typeof godotSettingAppearance> & { value: VariableValue }> = Object.create(null);
    const flows = [];
    for (const layer of layers) {
      if (rolls.has(layer.id)) layer.kind = 'staffRoll';
      const host = charts.get(layer.id);
      if (host) {
        // 宿主的可见性、透明度和布局已单独编译，节点外观只交给当前绘制剧情图的一侧。
        delete layer.bindings;
        delete layer.states;
        if (layer.id === editingFlowId) continue;
        const chart = uiDesignPageSnapshot(project, host, inputs).component;
        const fitted = { ...chart, width: layer.frame.width / project.width, height: layer.frame.height / project.height };
        const graph = chart.list?.layout === 'flow' ? godotFlowLayout(project, fitted, requireMedia) : godotFlowDirectory(project, fitted, requireMedia);
        if (graph) flows.push({ id: layer.id, graph });
        else {
          layer.kind = 'text';
          layer.text = '暂无条目';
          layer.style.align = 'center';
        }
      }
      const snapshot = settings.get(layer.id);
      if (!snapshot) continue;
      const { component, values } = snapshot;
      const info = uiControlDefinition(project, component);
      const name = uiControlBindingName(project, component);
      const caption = component.text || name;
      const value = info && uiControlEffectiveValue(info, values[uiControlPrimaryProperty(info)] ?? info.initial);
      if (!info || value === undefined || info.textInput || info.choice && !info.options.length) {
        layer.kind = 'text';
        layer.text = [component.text, info ? String(value ?? '') || component.input?.placeholder || '输入内容…' : name].filter(Boolean).join('  ');
        continue;
      }
      controls[layer.id] = { ...godotSettingAppearance(component, info, caption, requireMedia), value };
    }
    return { controls, flows };
  }
  return { components, compile };
}
