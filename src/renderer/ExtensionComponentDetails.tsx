import { blueprintTypeNames } from '../core/blueprint';
import { componentBlueprintEventNames } from '../core/component-v2-blueprint';
import { extensionComponentFields, type ExtensionCapability } from '../core/extension-capabilities';
import { componentCapabilityLabels } from '../core/extensions';
import type { BlueprintGraph, BlueprintPin } from '../core/model';

const fieldTypes = { ...blueprintTypeNames, enum: '选项', color: '颜色', variable: '作品变量', object: '对象引用', component: '组件引用' };
const assetKinds = { image: '图片', audio: '音频', video: '视频', font: '字体', spine: '骨骼动画' };

function defaultText(value: unknown) {
  if (value === undefined) return;
  if (Array.isArray(value)) return `默认 ${value.length} 项`;
  if (typeof value === 'boolean') return value ? '默认开启' : '默认关闭';
  if (value === '') return '默认留空';
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return `默认 ${text.length > 80 ? text.slice(0, 80) + '…' : text}`;
}

function PinDetails({ pins }: { pins: readonly BlueprintPin[] }) {
  return <dl>{pins.map(pin => <div key={pin.direction + pin.id}>
    <dt>{pin.direction === 'input' ? '输入' : '输出'} · {pin.name}</dt>
    <dd>{[blueprintTypeNames[pin.dataType], pin.required && '必填', pin.direction === 'input' && defaultText(pin.defaultValue), pin.description].filter(Boolean).join(' · ')}</dd>
  </div>)}</dl>;
}

export function ExtensionCapabilityDetails({ entry }: { entry: ExtensionCapability }) {
  if (entry.kind === 'component') return null;
  const name = entry.name;
  if (entry.kind === 'editorPage') return <div className="extension-resource-preview extension-contract-body">
    <p>起步模板 · {entry.templates.map(preset => preset.name).join('、')}</p>
    {entry.visible && <p>在编辑器顶部点击「添加页面」，选择「{name}」。</p>}
  </div>;
  const node = entry.kind === 'node';
  const pins = node ? entry.pins.filter(pin => pin.dataType !== 'exec') : [...entry.inputs, ...entry.outputs];
  const kind = node ? entry.nodeType === 'callMacro' ? '用户节点' : '调用蓝图' : entry.preset.scene ? '场景交互' : '玩法预设';
  const description = node ? entry.graph.description : entry.preset.description;
  return <div className="extension-resource-preview extension-contract-body">
    {entry.visible && <p>{node ? `在蓝图中点击「添加节点」，搜索「${name}」。` : `在「添加剧情节点」的「调用玩法预设」中选择「${name}」。`}</p>}
    {description && <p>{description}</p>}
    {!!pins.length && <details className="extension-page-contract">
      <summary>{kind} · {pins.filter(pin => pin.direction === 'input').length} 个输入、{pins.filter(pin => pin.direction === 'output').length} 个输出</summary>
      <PinDetails pins={pins} />
    </details>}
  </div>;
}

type ComponentFields = ReturnType<typeof extensionComponentFields>;

function fieldSummary({ pin, field, defaultValue }: ComponentFields[number]) {
  if (!field) return blueprintTypeNames[pin.dataType];
  const value = field.options?.find(option => option.value === defaultValue)?.label ?? defaultValue;
  return [field.group, fieldTypes[field.type], field.itemType && fieldTypes[field.itemType],
    field.assetKind && assetKinds[field.assetKind], field.variableType && fieldTypes[field.variableType],
    field.access && (field.access === 'readWrite' ? '可读写' : '只读'), pin.required && '必填',
    field.min !== undefined && `最小 ${field.min}`, field.max !== undefined && `最大 ${field.max}`,
    field.step !== undefined && `步长 ${field.step}`, field.maxItems !== undefined && `最多 ${field.maxItems} 项`,
    field.options?.map(option => option.label).join('、'), defaultText(value), field.description ?? pin.description,
  ].filter(Boolean).join(' · ');
}

export function ComponentResourceDetails({ graph, graphs, legacy = false, fields = extensionComponentFields(graph) }: {
  graph: BlueprintGraph; graphs: readonly BlueprintGraph[]; legacy?: boolean; fields?: ComponentFields;
}) {
  const definition = graph.componentDefinition;
  if (!definition) return null;
  const rights = componentCapabilityLabels(graph, graphs);
  return <div className="extension-contract-body" aria-label={`组件：${graph.name}`} data-extension-component-preview={graph.id}>
    <p><strong>{graph.name}</strong> · {graph.script ? '脚本实现' : '蓝图实现'} · {fields.length} 个字段 · {definition.version === 2 ? `${definition.events?.length ?? 0} 个事件、${definition.state?.length ?? 0} 项私有状态` : '旧版组件'}</p>
    {definition.version === 2 && !!definition.events?.length && <p>事件 · {definition.events.map(event => componentBlueprintEventNames[event.event]).join('、')}</p>}
    {!!fields.length && <details className="extension-page-contract"><summary>组件参数与属性</summary>
      <dl>{fields.map(item => <div key={item.pin.id}><dt>{item.pin.name}</dt><dd>{fieldSummary(item)}</dd></div>)}</dl>
    </details>}
    {legacy && <p>此旧包将蓝图条目按其中的组件定义识别；保留原清单，不会重生成包文件。</p>}
    {graph.actionModule && <p>按钮动作模块 · {graph.exposedOutputs.length} 项输出{graph.actionModule.passOutputId && ` · 放行条件：${graph.exposedOutputs.find(pin => pin.id === graph.actionModule?.passOutputId)?.name ?? graph.actionModule.passOutputId}`}</p>}
    <p>{rights.length ? `声明能力：${rights.join('、')}。安装或更新前请检查相关字段绑定。` : '未声明额外变量、对象、消息或蓝图调用能力。'}</p>
  </div>;
}
