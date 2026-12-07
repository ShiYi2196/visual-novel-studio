import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { SharedColorInput } from './SharedColorPicker';
import type { UiPageParameter } from '../core/model';
import { gamePresetAssetKinds, gamePresetFieldWidgets, gamePresetTableColumnTypes, type GamePresetCanvas, type GamePresetCanvasHotspot, type GamePresetLayout, type GamePresetLayoutField, type GamePresetTableColumn } from '../core/game-preset-layout';
import { gamePresetScalarDefault, gamePresetWidgetCompatible } from '../core/game-presets';
import { NumberInput } from './NumberInput';

const widgetNames = { text: '单行文字／默认输入', multiline: '多行文字', select: '下拉选择', slider: '滑条', color: '颜色', asset: '素材', character: '角色', variable: '作品参数', table: '结构化表格' } as const;
const columnNames = { text: '文字', multiline: '多行文字', number: '数值', boolean: '开关', select: '下拉选择', asset: '素材', character: '角色' } as const;
const assetKindNames = { image: '图片', audio: '音频', video: '视频', font: '字体' } as const;

function OptionsDesigner({ options = [], numeric = false, onChange }: { options?: GamePresetLayoutField['options']; numeric?: boolean; onChange: (options: NonNullable<GamePresetLayoutField['options']>) => void }) {
  return <div className="game-preset-options-designer" aria-label="下拉选项设置">{options.map((option, index) => <div className="game-preset-option-row" key={index}>
    <label>选项名称<input maxLength={120} value={option.label} onChange={event => onChange(options.map((item, position) => position === index ? { ...item, label: event.target.value } : item))} /></label>
    <label>选项值<input type={numeric ? 'number' : 'text'} step={numeric ? 'any' : undefined} maxLength={512} value={option.value} onChange={event => onChange(options.map((item, position) => position === index ? { ...item, value: event.target.value } : item))} /></label>
    <button type="button" disabled={options.length < 2} aria-label={`删除第 ${index + 1} 个选项`} onClick={() => onChange(options.filter((_, position) => position !== index))}>删除</button>
  </div>)}<button type="button" disabled={options.length >= 64} onClick={() => onChange([...options, { label: `选项 ${options.length + 1}`, value: String(options.length + 1) }])}>添加选项</button></div>;
}

function AssetKindDesigner({ value, onChange }: { value?: GamePresetLayoutField['assetKind']; onChange: (value?: GamePresetLayoutField['assetKind']) => void }) {
  return <label>素材类别<select value={value ?? ''} onChange={event => onChange(event.target.value as GamePresetLayoutField['assetKind'] || undefined)}><option value="">全部类别</option>{gamePresetAssetKinds.map(kind => <option value={kind} key={kind}>{assetKindNames[kind]}</option>)}</select></label>;
}

function ColumnsDesigner({ columns = [], onChange }: { columns?: GamePresetTableColumn[]; onChange: (columns: GamePresetTableColumn[]) => void }) {
  const update = (index: number, patch: Partial<GamePresetTableColumn>) => onChange(columns.map((column, position) => position === index ? { ...column, ...patch } : column));
  return <div className="game-preset-columns-designer">{columns.map((column, index) => <details key={index} className="game-preset-designer-field"><summary>第 {index + 1} 列 · {column.label}</summary>
    <label>列编号<input required pattern="[a-z][a-z0-9_]{0,63}" maxLength={64} value={column.key} onChange={event => update(index, { key: event.target.value })} /></label>
    <label>列名称<input required maxLength={120} value={column.label} onChange={event => update(index, { label: event.target.value })} /></label>
    <label>列类型<select value={column.type} onChange={event => { const type = event.target.value as GamePresetTableColumn['type']; update(index, { type, options: type === 'select' ? column.options ?? [{ label: '选项一', value: 'first' }] : undefined, assetKind: type === 'asset' ? column.assetKind : undefined }); }}>{gamePresetTableColumnTypes.map(type => <option value={type} key={type}>{columnNames[type]}</option>)}</select></label>
    {column.type === 'select' && <OptionsDesigner options={column.options} onChange={options => update(index, { options })} />}
    {column.type === 'asset' && <AssetKindDesigner value={column.assetKind} onChange={assetKind => update(index, { assetKind })} />}
    <button type="button" disabled={columns.length < 2} onClick={() => onChange(columns.filter((_, position) => position !== index))}>删除此列</button>
  </details>)}<button type="button" disabled={columns.length >= 16} onClick={() => { let position = columns.length + 1; while (columns.some(column => column.key === `column_${position}`)) position++; onChange([...columns, { key: `column_${position}`, label: `列 ${position}`, type: 'text' }]); }}>添加表格列</button></div>;
}

function PortSelect({ label, ports, value, optional = false, onChange }: { label: string; ports: UiPageParameter[]; value?: string; optional?: boolean; onChange: (value: string) => void }) {
  return <label>{label}<select value={value ?? ''} onChange={event => onChange(event.target.value)}><option value="" disabled={!optional}>{optional ? '不绑定' : '选择页面输入'}</option>{value && !ports.some(port => port.id === value) && <option value={value}>原输入不兼容 · {value}</option>}{ports.map(port => <option key={port.id} value={port.id}>{port.name}</option>)}</select></label>;
}

function CanvasDesigner({ canvas, ports, onChange }: { canvas?: GamePresetCanvas; ports: UiPageParameter[]; onChange: (canvas?: GamePresetCanvas) => void }) {
  const numbers = ports.filter(port => port.dataType === 'number'), strings = ports.filter(port => port.dataType === 'string');
  const makeHotspot = (): GamePresetCanvasHotspot => {
    let index = (canvas?.hotspots.length ?? 0) + 1;
    while (canvas?.hotspots.some(hotspot => hotspot.id === `hotspot_${index}`)) index++;
    return { id: `hotspot_${index}`, label: `互动点 ${index}`, xInputId: numbers[0]?.id ?? '', yInputId: numbers[1]?.id ?? numbers[0]?.id ?? '', ...(canvas?.mode === 'rect' ? { widthInputId: numbers[2]?.id ?? numbers[0]?.id ?? '', heightInputId: numbers[3]?.id ?? numbers[1]?.id ?? '' } : {}) };
  };
  const update = (patch: Partial<GamePresetCanvas>) => { if (canvas) onChange({ ...canvas, ...patch }); };
  const updateHotspot = (index: number, patch: Partial<GamePresetCanvasHotspot>) => { if (canvas) update({ hotspots: canvas.hotspots.map((hotspot, position) => position === index ? { ...hotspot, ...patch } : hotspot) }); };
  return <div className="game-preset-canvas-designer"><label><input type="checkbox" checked={!!canvas} disabled={!canvas && numbers.length < 2} onChange={event => onChange(event.target.checked ? { title: '场景底图与互动点', mode: 'point', hotspots: [makeHotspot()] } : undefined)} />可视化底图标点画布</label>
    {!canvas && numbers.length < 2 && <small>先为页面声明至少两个数值输入，用于横纵坐标。</small>}
    {canvas && <>
      <label>画布标题<input maxLength={120} value={canvas.title ?? ''} onChange={event => update({ title: event.target.value || undefined })} /></label>
      <label>画布说明<textarea rows={2} maxLength={1000} value={canvas.description ?? ''} onChange={event => update({ description: event.target.value || undefined })} /></label>
      <PortSelect label="场景底图输入" ports={ports.filter(port => port.dataType === 'asset')} value={canvas.backgroundInputId} optional onChange={value => update({ backgroundInputId: value || undefined })} />
      <label>画布模式<select value={canvas.mode ?? 'point'} onChange={event => { const mode = event.target.value as 'point' | 'rect'; update({ mode, hotspots: canvas.hotspots.map(hotspot => ({ ...hotspot, ...(mode === 'rect' ? { widthInputId: hotspot.widthInputId ?? numbers[2]?.id ?? numbers[0]?.id, heightInputId: hotspot.heightInputId ?? numbers[3]?.id ?? numbers[1]?.id } : {}) })) }); }}><option value="point">标点</option><option value="rect" disabled={numbers.length < 4}>框选区域</option></select></label>
      <label>宽高比<NumberInput type="number" min={.25} max={4} step="any" placeholder="沿用工程宽高比" value={canvas.aspectRatio ?? ''} onChange={event => { if (Number.isFinite(event.target.valueAsNumber)) update({ aspectRatio: event.target.valueAsNumber }); }} /></label>
      {canvas.aspectRatio !== undefined && <button type="button" className="text-button" onClick={() => update({ aspectRatio: undefined })}>沿用工程宽高比</button>}
      {canvas.hotspots.map((hotspot, index) => <details key={index} className="game-preset-designer-field"><summary>标点 {index + 1} · {hotspot.label}</summary>
        <label>标点编号<input required maxLength={64} pattern="[a-z][a-z0-9_]{0,63}" value={hotspot.id} onChange={event => updateHotspot(index, { id: event.target.value })} /></label>
        <label>标点名称<input required maxLength={120} value={hotspot.label} onChange={event => updateHotspot(index, { label: event.target.value })} /></label>
        <PortSelect label="实时名称输入" ports={strings} value={hotspot.labelInputId} optional onChange={value => updateHotspot(index, { labelInputId: value || undefined })} />
        <PortSelect label="横坐标输入" ports={numbers} value={hotspot.xInputId} onChange={value => updateHotspot(index, { xInputId: value })} />
        <PortSelect label="纵坐标输入" ports={numbers} value={hotspot.yInputId} onChange={value => updateHotspot(index, { yInputId: value })} />
        {canvas.mode === 'rect' && <><PortSelect label="宽度输入" ports={numbers} value={hotspot.widthInputId} onChange={value => updateHotspot(index, { widthInputId: value })} /><PortSelect label="高度输入" ports={numbers} value={hotspot.heightInputId} onChange={value => updateHotspot(index, { heightInputId: value })} /></>}
        <label>标点颜色<SharedColorInput label="标点颜色" hexLabel="标点颜色" value={hotspot.color ?? '#64d6bd'} allowAlpha={false} revision={`${index}/${hotspot.id}`} onChange={color => updateHotspot(index, { color })} /></label>
        <button type="button" disabled={canvas.hotspots.length < 2} onClick={() => update({ hotspots: canvas.hotspots.filter((_, position) => position !== index) })}>删除标点</button>
      </details>)}
      <button type="button" disabled={canvas.hotspots.length >= 32} onClick={() => update({ hotspots: [...canvas.hotspots, makeHotspot()] })}>添加标点</button>
    </>}
  </div>;
}

function RichFieldDesigner({ field, port, ports, onChange }: { field: GamePresetLayoutField; port?: UiPageParameter; ports: UiPageParameter[]; onChange: (patch: Partial<GamePresetLayoutField>) => void }) {
  const conditionPorts = ports.filter(item => item.dataType !== 'uiTransform');
  const conditionPort = conditionPorts.find(item => item.id === field.visibleWhen?.inputId);
  return <div className="game-preset-rich-designer">
    <label>输入控件<select value={field.widget ?? ''} onChange={event => { const widget = event.target.value as GamePresetLayoutField['widget'] || undefined; onChange({ widget, multiline: undefined, options: widget === 'select' ? field.options ?? [{ label: '选项一', value: port?.dataType === 'number' ? '1' : 'first' }] : undefined, columns: widget === 'table' ? field.columns ?? [{ key: 'note', label: '记录', type: 'text' }] : undefined, min: widget === 'slider' ? field.min : undefined, max: widget === 'slider' ? field.max : undefined, step: widget === 'slider' ? field.step : undefined, unit: widget === 'slider' ? field.unit : undefined }); }}><option value="">按页面类型自动选择</option>{gamePresetFieldWidgets.map(widget => <option key={widget} value={widget} disabled={!!port && !gamePresetWidgetCompatible(port.dataType, widget)}>{widgetNames[widget]}</option>)}</select></label>
    <label>字段宽度<select value={field.width ?? 'full'} onChange={event => onChange({ width: event.target.value as GamePresetLayoutField['width'] })}><option value="full">整行</option><option value="half">半行</option><option value="third">三分之一</option></select></label>
    {field.widget === 'select' && <OptionsDesigner options={field.options} numeric={port?.dataType === 'number'} onChange={options => onChange({ options })} />}
    {field.widget === 'slider' && <div className="game-preset-designer-grid">{(['min', 'max', 'step'] as const).map(key => <label key={key}>{{ min: '下限', max: '上限', step: '步长' }[key]}<NumberInput type="number" step="any" value={field[key] ?? ''} onChange={event => { if (!event.target.value) onChange({ [key]: undefined }); else if (Number.isFinite(event.target.valueAsNumber)) onChange({ [key]: event.target.valueAsNumber }); }} /></label>)}<label>单位<input maxLength={24} value={field.unit ?? ''} onChange={event => onChange({ unit: event.target.value || undefined })} /></label></div>}
    {field.widget === 'slider' && <button type="button" className="text-button" onClick={() => onChange({ min: undefined, max: undefined, step: undefined, unit: undefined })}>恢复默认滑条范围</button>}
    {(field.widget === 'asset' || port?.dataType === 'asset') && <AssetKindDesigner value={field.assetKind} onChange={assetKind => onChange({ assetKind })} />}
    {field.widget === 'table' && <ColumnsDesigner columns={field.columns} onChange={columns => onChange({ columns })} />}
    <PortSelect label="显示条件字段" ports={conditionPorts} optional value={field.visibleWhen?.inputId} onChange={inputId => { const target = conditionPorts.find(item => item.id === inputId); const equals = target && gamePresetScalarDefault(target); onChange({ visibleWhen: equals === undefined ? undefined : { inputId, equals } }); }} />
    {field.visibleWhen && !conditionPort && <small role="alert">原条件字段已移除或不支持比较，请重新选择。</small>}
    {field.visibleWhen && conditionPort && <label>等于此值时显示{conditionPort.dataType === 'boolean' ? <select value={String(field.visibleWhen.equals)} onChange={event => onChange({ visibleWhen: { inputId: field.visibleWhen!.inputId, equals: event.target.value === 'true' } })}><option value="true">是</option><option value="false">否</option></select> : <NumberInput type={conditionPort.dataType === 'number' ? 'number' : 'text'} step={conditionPort.dataType === 'number' ? 'any' : undefined} maxLength={512} value={String(field.visibleWhen.equals)} onChange={event => { const equals = conditionPort.dataType === 'number' ? event.target.valueAsNumber : event.target.value; if (typeof equals !== 'number' || Number.isFinite(equals)) onChange({ visibleWhen: { inputId: field.visibleWhen!.inputId, equals } }); }} />}</label>}
  </div>;
}

function moved<Item,>(items: Item[], index: number, offset: number) { const next = [...items]; [next[index], next[index + offset]] = [next[index + offset], next[index]]; return next; }

export function GamePresetLayoutDesigner({ ports, layout, onChange }: { ports: UiPageParameter[]; layout?: GamePresetLayout; onChange: (next?: GamePresetLayout) => void }) {
  const unplaced = ports.filter(port => !layout?.sections.some(section => section.fields.some(field => field.inputId === port.id)));
  const edit = (action: (value: GamePresetLayout) => void) => { if (layout) { const next = structuredClone(layout); action(next); onChange(next); } };
  const updateField = (section: number, index: number, patch: Partial<GamePresetLayoutField>) => edit(next => Object.assign(next.sections[section].fields[index], patch));
  return <details className="game-preset-designer"><summary>设计填写页</summary>{!layout ? <button type="button" className="small-button" onClick={() => onChange({ title: '玩法填写页', sections: [{ title: '基本信息', fields: ports.map(port => ({ inputId: port.id })) }] })}><Plus size={14} />自定义填写页</button> : <>
    <label>填写页标题<input required maxLength={120} value={layout.title} onChange={event => edit(next => { next.title = event.target.value; })} /></label>
    <label>填写页说明<textarea rows={2} maxLength={1000} value={layout.description ?? ''} onChange={event => edit(next => { next.description = event.target.value; })} /></label>
    {layout.sections.map((section, index) => <section key={index} aria-label={`编排分区 ${index + 1}`}><div className="game-preset-actions"><strong>分区 {index + 1}</strong>
      <button type="button" aria-label="上移分区" title="上移分区" disabled={!index} onClick={() => edit(next => { next.sections = moved(next.sections, index, -1); })}><ArrowUp size={14} /></button>
      <button type="button" aria-label="下移分区" title="下移分区" disabled={index === layout.sections.length - 1} onClick={() => edit(next => { next.sections = moved(next.sections, index, 1); })}><ArrowDown size={14} /></button>
      <button type="button" aria-label="删除分区" title="删除分区，保留页面输入和值" disabled={layout.sections.length < 2} onClick={() => { if (!section.fields.length || window.confirm('删除分区及其中的字段排版？页面输入和值均保留。')) edit(next => { next.sections.splice(index, 1); }); }}><Trash2 size={14} /></button></div>
      <label>分区标题<input required maxLength={120} value={section.title} onChange={event => edit(next => { next.sections[index].title = event.target.value; })} /></label>
      <label>分区说明<textarea rows={2} maxLength={1000} value={section.description ?? ''} onChange={event => edit(next => { next.sections[index].description = event.target.value; })} /></label>
      <CanvasDesigner canvas={section.canvas} ports={ports} onChange={canvas => edit(next => { next.sections[index].canvas = canvas; })} />
      {section.fields.map((field, position) => { const port = ports.find(item => item.id === field.inputId); return <details key={field.inputId} className="game-preset-designer-field"><summary>{position + 1}. {port?.name ?? '已移除：' + field.inputId}</summary>
        <label>字段名称<input placeholder={port?.name} maxLength={120} value={field.label ?? ''} onChange={event => updateField(index, position, { label: event.target.value || undefined })} /></label>
        <label>字段说明<textarea rows={2} maxLength={1000} value={field.help ?? ''} onChange={event => updateField(index, position, { help: event.target.value || undefined })} /></label>
        {!field.widget && port?.dataType === 'string' && <label><input type="checkbox" checked={!!field.multiline} onChange={event => updateField(index, position, { multiline: event.target.checked || undefined })} />多行文字</label>}
        <RichFieldDesigner field={field} port={port} ports={ports} onChange={patch => updateField(index, position, patch)} />
        <label>所属分区<select value={index} onChange={event => edit(next => { const [transfer] = next.sections[index].fields.splice(position, 1); next.sections[Number(event.target.value)].fields.push(transfer); })}>{layout.sections.map((item, dest) => <option key={dest} value={dest}>{dest + 1}. {item.title}</option>)}</select></label>
        <div className="game-preset-actions"><button type="button" title="上移字段" aria-label="上移字段" disabled={!position} onClick={() => edit(next => { next.sections[index].fields = moved(next.sections[index].fields, position, -1); })}><ArrowUp size={14} /></button><button type="button" title="下移字段" aria-label="下移字段" disabled={position === section.fields.length - 1} onClick={() => edit(next => { next.sections[index].fields = moved(next.sections[index].fields, position, 1); })}><ArrowDown size={14} /></button><button type="button" title="移出编排，保留输入和值" aria-label="移出编排" onClick={() => edit(next => { next.sections[index].fields.splice(position, 1); })}><Trash2 size={14} /></button></div>
      </details>; })}
      {!!unplaced.length && <label>加入输入<select value="" onChange={event => edit(next => { next.sections[index].fields.push({ inputId: event.target.value }); })}><option value="">选择未编排的输入</option>{unplaced.map(port => <option key={port.id} value={port.id}>{port.name}</option>)}</select></label>}
    </section>)}
    <div className="game-preset-actions"><button type="button" className="small-button" disabled={layout.sections.length >= 24} onClick={() => edit(next => { next.sections.push({ title: '新分区', fields: [] }); })}><Plus size={14} />添加分区</button><button type="button" className="text-button" onClick={() => { if (window.confirm('恢复默认填写页？仅移除编排，游戏页面和已填写的值保留。')) onChange(); }}>恢复默认填写页</button></div>
  </>}</details>;
}
