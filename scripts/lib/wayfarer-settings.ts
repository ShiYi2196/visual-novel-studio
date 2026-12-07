import { behaviorScriptPins, compileBehaviorScript, defaultBehaviorScript, defaultUiBehaviorScript } from '../../src/core/behavior-script';
import { blueprintNodeDefaults, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import type { BlueprintGraph, Project, UiComponent } from '../../src/core/model';
import { createSamplePrefab, placeSamplePrefab } from './sample-prefab';

export const wayfarerSettingsIds = {
  prefab: 'wayfarer_volume_row', format: 'wayfarer_volume_format', changed: 'wayfarer_volume_changed', show: 'wayfarer_volume_show',
  settingShow: 'wayfarer_setting_show', settingChanged: 'wayfarer_setting_changed',
  music: 'wayfarer_music_row', sound: 'wayfarer_sound_row', musicEvent: 'wayfarer_music_changed', refresh: 'wayfarer_settings_refresh',
};

function textFunction(id: string, name: string, source: string): BlueprintGraph {
  return { id, kind: 'function', name, description: '受限文本行为。只使用明确传入的值和组件，不读写文件、网络或任意宿主代码。', nodes: [], links: [],
    script: { language: 'vns-ts', version: 1, source }, ...behaviorScriptPins(compileBehaviorScript(source)) };
}

export interface BundledSettingsScript {
  graph: BlueprintGraph;
  componentName: string;
  targets: NonNullable<NonNullable<BlueprintGraph['componentDefinition']>['targets']>;
  prefabCopy?: { prefabId: string; graphId: string };
}

export function wayfarerSettingsScripts(): BundledSettingsScript[] {
  const ids = wayfarerSettingsIds;
  const formatted = 'value === 0 && zero_text !== "" ? zero_text : String(round(value * 100) / 100) + unit';
  return [
    { graph: textFunction(ids.changed, '音量文字 · 直接事件', defaultUiBehaviorScript), componentName: '音量读数 · 数值变化', targets: { target: 'text' }, prefabCopy: { prefabId: ids.prefab, graphId: 'wayfarer_volume_row_part_7' } },
    { graph: textFunction(ids.show, '音量文字 · 页面初始显示', 'function show_volume(slider: component, target: component): void {\n  const value = getNumber(slider);\n  const text = value === 0 ? "静音" : String(round(clamp(value, 0, 1) * 100)) + "%";\n  setText(target, text);\n}'), componentName: '音量读数 · 页面显示', targets: { slider: 'preference', target: 'text' }, prefabCopy: { prefabId: ids.prefab, graphId: 'wayfarer_volume_row_part_6' } },
    { graph: textFunction(ids.settingChanged, '设置读数 · 数值变化', `function setting_changed(value: number, target: component, unit: string, zero_text: string): void {\n  setText(target, ${formatted});\n}`), componentName: '设置读数 · 数值变化', targets: { target: 'text' } },
    { graph: textFunction(ids.settingShow, '设置读数 · 页面显示', `function setting_show(slider: component, target: component, unit: string, zero_text: string): void {\n  const value = getNumber(slider);\n  setText(target, ${formatted});\n}`), componentName: '设置读数 · 页面显示', targets: { slider: 'preference', target: 'text' } },
  ];
}

export function addWayfarerSettingsPrefab(project: Project, palette: { panel: string; text: string; accent: string; paper: string }) {
  const ids = wayfarerSettingsIds, scripts = wayfarerSettingsScripts();
  for (const script of scripts) {
    script.graph.name = script.componentName;
    script.graph.componentDefinition = { version: 2, fields: Object.fromEntries(Object.entries(script.targets).map(([fieldId, targetKind]) => [fieldId, { type: 'component', targetKind }])), capabilities: { objects: Object.keys(script.targets).map(fieldId => ({ fieldId, access: fieldId === 'target' ? 'write' : 'read' })) } };
    script.graph.script!.version = 2;
  }
  project.blueprints.push(textFunction(ids.format, '音量文字 · 供蓝图调用', defaultBehaviorScript),
    ...scripts.filter(script => script.prefabCopy).map(script => script.graph));
  const root: UiComponent = { id: 'wayfarer_row_source', page: 'preferences', kind: 'panel', name: '音量设置行', text: '',
    x: .275, y: .135, width: .66, height: .105, style: { background: palette.panel, radius: 4 } };
  const label: UiComponent = { id: 'wayfarer_row_label', page: 'preferences', kind: 'text', parentId: root.id, name: '设置名称', text: '音乐',
    x: .04, y: .26, width: .22, height: .5, style: { fontSize: 24, textColor: palette.text } };
  const slider: UiComponent = { id: 'wayfarer_row_slider', page: 'preferences', kind: 'preference', parentId: root.id, name: '设置滑条', text: '', preference: 'musicVolume',
    x: .31, y: .25, width: .48, height: .52, slider: { showLabel: false, showPercentage: false,
      trackColor: '#455A50', fillColor: palette.accent, thumbColor: palette.paper, trackHeight: 6, thumbWidth: 18, thumbHeight: 28 } };
  const readout: UiComponent = { id: 'wayfarer_row_readout', page: 'preferences', kind: 'text', parentId: root.id, name: '音量读数', text: '100%',
    x: .83, y: .26, width: .15, height: .5, style: { fontSize: 21, textColor: palette.accent, align: 'center' } };
  slider.scriptBehaviors = [{ id: 'volume_initial', version: 2, definition: true, event: 'show', graphId: ids.show,
    inputs: { slider: { source: 'self' }, target: { source: 'component', componentId: readout.id } } },
    { id: 'volume_changed', version: 2, definition: true, event: 'valueChanged', graphId: ids.changed,
      inputs: { value: { source: 'value' }, target: { source: 'component', componentId: readout.id } } }];
  project.ui.components = project.ui.components.filter(component => !['wayfarer_preferences_title_0', 'wayfarer_preferences_slider_0', 'wayfarer_preferences_title_1', 'wayfarer_preferences_slider_1'].includes(component.id));
  project.ui.components.push(root, label, slider, readout);
  const prefab = createSamplePrefab(project, 'ui:preferences', root.id, '行旅 · 音量设置行', ids.prefab);
  const sourceSlider = prefab.components.find(component => component.kind === 'preference')!;
  const sourceLabel = prefab.components.find(component => component.name === label.name)!;
  const sourceReadout = prefab.components.find(component => component.name === readout.name)!;
  prefab.exposed = [{ id: 'label', name: '设置名称', componentId: sourceLabel.id, path: 'text' },
    { id: 'channel', name: '音量通道', componentId: sourceSlider.id, path: 'preference' },
    { id: 'background', name: '底板颜色', componentId: prefab.rootId, path: 'style.background' }];
  project.ui.components = project.ui.components.filter(component => ![root.id, label.id, slider.id, readout.id].includes(component.id));
  for (const [index, [instanceId, title, preference]] of [[ids.music, '音乐', 'musicVolume'], [ids.sound, '音效', 'soundVolume']].entries()) {
    const instance = placeSamplePrefab(project, ids.prefab, 'ui:preferences', {}, instanceId);
    const placedRoot = project.ui.components.find(component => component.id === instance.rootId)!;
    placedRoot.x = .275; placedRoot.y = .135 + index * .135; placedRoot.name = `${title}设置行`;
    project.ui.components.find(component => component.id === instance.ids[sourceLabel.id])!.text = title;
    const placedSlider = project.ui.components.find(component => component.id === instance.ids[sourceSlider.id])!;
    placedSlider.preference = preference as 'musicVolume' | 'soundVolume'; placedSlider.name = `${title}音量`;
    const readoutId = instance.ids[sourceReadout.id];
    project.ui.components.find(component => component.id === readoutId)!.name = `${title}读数`;
    if (index === 0) {
      placedSlider.scriptBehaviors = placedSlider.scriptBehaviors!.filter(behavior => behavior.event !== 'valueChanged');
      const graph: BlueprintGraph = { id: ids.musicEvent, name: '音乐滑条 · 调用文本函数', kind: 'ui', uiPageId: 'ui:preferences', uiInstanceId: 'base', nodes: [], links: [], exposedInputs: [], exposedOutputs: [] };
      const event = blueprintNodeDefaults('eventValueChanged'); event.id = 'wayfarer_music_event'; event.properties = { componentId: placedSlider.id, uiInstanceId: 'base' };
      const call = blueprintNodeDefaults('callFunction'); call.id = 'wayfarer_music_call'; call.properties = { graphId: ids.format };
      const apply = blueprintNodeDefaults('setUiProperty'); apply.id = 'wayfarer_music_apply'; apply.properties = { componentId: readoutId, property: 'text', value: '', writeMode: 'override' };
      graph.nodes = [event, call, apply];
      graph.links = [
        { id: 'wayfarer_music_exec', fromNodeId: event.id, fromPinId: 'exec', toNodeId: call.id, toPinId: 'exec_in' },
        { id: 'wayfarer_music_value', fromNodeId: event.id, fromPinId: 'value', toNodeId: call.id, toPinId: 'arg_value' },
        { id: 'wayfarer_music_result_exec', fromNodeId: call.id, fromPinId: 'exec_out', toNodeId: apply.id, toPinId: 'exec_in' },
        { id: 'wayfarer_music_result_value', fromNodeId: call.id, fromPinId: 'out_result', toNodeId: apply.id, toPinId: 'value' },
      ];
      project.blueprints.push(graph);
    }
  }
  project.blueprints.push(...scripts.filter(script => !script.prefabCopy).map(script => script.graph));
  for (const [index, preference, title, unit, zeroText, initial] of [
    [3, 'textSpeed', '文字速度', ' 字/秒', '立即显示', '35 字/秒'],
    [4, 'autoForwardTime', '自动等待', ' 秒', '', '15 秒'],
  ] as const) {
    const slider = project.ui.components.find(component => component.preference === preference)!;
    const target = 'wayfarer_setting_readout_' + index;
    project.ui.components.push({ id: target, page: 'preferences', kind: 'text', name: title + '读数', text: initial,
      x: .82, y: .16 + index * .135, width: .115, height: .055, style: { fontSize: 19, textColor: palette.text, align: 'right' } });
    const inputs = { target: { source: 'component' as const, componentId: target }, unit: { source: 'constant' as const, value: unit }, zero_text: { source: 'constant' as const, value: zeroText } };
    slider.scriptBehaviors = [
      { id: 'wayfarer_setting_show_' + index, version: 2, definition: true, event: 'show', graphId: ids.settingShow, inputs: { ...inputs, slider: { source: 'self' } } },
      { id: 'wayfarer_setting_changed_' + index, version: 2, definition: true, event: 'valueChanged', graphId: ids.settingChanged, inputs: { ...inputs, value: { source: 'value' } } },
    ];
  }
  const refresh: BlueprintGraph = { id: ids.refresh, name: '设置页重新获得焦点 · 刷新实际读数', kind: 'ui', uiPageId: 'ui:preferences', uiInstanceId: 'base', nodes: [], links: [], exposedInputs: [], exposedOutputs: [] };
  const focused = blueprintNodeDefaults('eventPage'); focused.id = 'wayfarer_settings_focused'; focused.properties = { pageId: 'ui:preferences', phase: 'focusGained', uiInstanceId: 'base' };
  refresh.nodes.push(focused);
  let previous = focused;
  for (const slider of project.ui.components.filter(component => component.page === 'preferences' && component.scriptBehaviors?.some(behavior => behavior.event === 'show'))) {
    const behavior = slider.scriptBehaviors!.find(behavior => behavior.event === 'show')!;
    const callableId = behavior.graphId + '_refresh';
    if (!project.blueprints.some(graph => graph.id === callableId)) {
      const definition = project.blueprints.find(graph => graph.id === behavior.graphId)!;
      project.blueprints.push(textFunction(callableId, definition.name + ' · 刷新', definition.script!.source));
    }
    const call = blueprintNodeDefaults('callFunction'); call.id = 'wayfarer_settings_refresh_' + refresh.nodes.length;
    call.properties = { graphId: callableId, arg_slider: slider.id, ...Object.fromEntries(Object.entries(behavior.inputs).filter(([key]) => key !== 'slider').map(([key, source]) => ['arg_' + key, source.source === 'component' ? source.componentId : source.source === 'constant' ? source.value : undefined])) };
    refresh.nodes.push(call);
    refresh.links.push({ id: call.id + '_link', fromNodeId: previous.id, fromPinId: previous === focused ? 'exec' : 'exec_out', toNodeId: call.id, toPinId: 'exec_in' });
    previous = call;
  }
  project.blueprints.push(refresh);
  synchronizeBlueprintSignatures(project);
}
