import { useContext, useRef, useState } from 'react';
import type { Project, UiPageParameter, VariableValue } from '../core/model';
import { uiPageInterface, validUiPageParameterValue } from '../core/ui-page-interface';
import { gamePresetHotspotRect, gamePresetScalarDefault, gamePresetWidgetCompatible, parseGamePresetTableRows, serializeGamePresetTableRows, type GamePresetTableRow } from '../core/game-presets';
import { errorMessage } from '../core/error-message';
import { BlueprintValueInput } from './BlueprintValueInput';
import { resolveGamePresetLayout, type GamePresetLayout, type GamePresetLayoutField, type GamePresetTableColumn } from '../core/game-preset-layout';
import { AssetAudioPreview, UiAssetSelect } from './AssetPicker';
import { AssetPathContext } from './AssetPathContext';
import { browserBridge } from './browserBridge';
import type { AssetUrl } from './StageEditor';
import { GamePresetHotspotCanvas } from './GamePresetHotspotCanvas';
import { NumberInput } from './NumberInput';
import './game-presets.css';

type Values = Record<string, VariableValue>;

export function useGamePresetAssetUrl(project: Project): AssetUrl {
  const resolvePath = useContext(AssetPathContext);
  return assetId => { const asset = project.assets.find(item => item.id === assetId); return asset ? (resolvePath ?? (window.studio ?? browserBridge).assetUrl)(asset.path) : undefined; };
}

function ResourceSelect({ label, value, choices, onChange }: { label: string; value: VariableValue; choices: readonly { id: string; name: string }[]; onChange: (value: string) => void }) {
  return <select aria-label={label} value={String(value)} onChange={event => onChange(event.target.value)}><option value="">请选择</option>{value && !choices.some(item => item.id === value) && <option value={String(value)}>原选择已不存在 · {String(value)}</option>}{choices.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>;
}

export function GamePresetAssetField({ project, label, value, kind, assetUrl, onChange }: {
  project: Project; label: string; value: string; kind?: GamePresetLayoutField['assetKind']; assetUrl: AssetUrl; onChange: (value: string) => void;
}) {
  const asset = project.assets.find(item => item.id === value && (!kind || item.kind === kind));
  const url = asset && assetUrl(asset.id);
  return <div className="game-preset-asset"><UiAssetSelect project={project} kind={kind ?? 'all'} category="all" value={value} onChange={next => onChange(next ?? '')} assetUrl={assetUrl} label={label} empty="选择素材" />
    {asset?.kind === 'image' && url && <img src={url} alt={asset.name} loading="lazy" />}
    {asset?.kind === 'audio' && url && <AssetAudioPreview assetId={asset.id} src={url} label={`试听 ${asset.name}`} compact />}
  </div>;
}

function SelectValue({ label, value, options = [], numeric = false, onChange }: { label: string; value: VariableValue; options?: GamePresetLayoutField['options']; numeric?: boolean; onChange: (value: VariableValue) => void }) {
  const match = options.findIndex(option => numeric ? Number(option.value) === value : option.value === value);
  return <select aria-label={label} value={match < 0 ? '' : String(match)} onChange={event => { const option = options[Number(event.target.value)]; if (option) onChange(numeric ? Number(option.value) : option.value); }}>
    {match < 0 && <option value="" disabled>{value === '' ? '请选择' : `原值：${String(value)}`}</option>}{options.map((option, index) => <option key={index} value={index}>{option.label}</option>)}
  </select>;
}

function TableField({ project, value, columns, label, assetUrl, onChange }: { project: Project; value: VariableValue; columns: GamePresetTableColumn[]; label: string; assetUrl: AssetUrl; onChange: (value: string) => void }) {
  const [error, setError] = useState('');
  const rows = parseGamePresetTableRows(value, columns);
  const update = (next: GamePresetTableRow[]) => { try { onChange(serializeGamePresetTableRows(next)); setError(''); } catch (reason) { setError(errorMessage(reason)); } };
  const move = (index: number, offset: number) => { const next = [...rows]; [next[index], next[index + offset]] = [next[index + offset], next[index]]; update(next); };
  return <div className="game-preset-table" aria-label={label}>
    {typeof value === 'string' && value.trim() && !rows.length && value.trim() !== '[]' && <p role="status">原内容不是可编辑的表格行，添加一行后将替换原内容。</p>}
    {!rows.length && <p className="muted">暂无记录，添加一行开始填写。</p>}
    {rows.map((row, index) => <div className="game-preset-table-row" key={index}>
      <div className="game-preset-actions"><strong>第 {index + 1} 行</strong><button type="button" aria-label={`上移第 ${index + 1} 行`} disabled={index === 0} onClick={() => move(index, -1)}>上移</button><button type="button" aria-label={`下移第 ${index + 1} 行`} disabled={index === rows.length - 1} onClick={() => move(index, 1)}>下移</button><button type="button" aria-label={`删除第 ${index + 1} 行`} onClick={() => update(rows.filter((_, position) => position !== index))}>删除</button></div>
      <div className="game-preset-table-cells">{columns.map(column => {
        const cellLabel = `${label}第 ${index + 1} 行${column.label}`, cell = row[column.key] ?? '';
        const write = (next: VariableValue) => update(rows.map((entry, position) => position === index ? { ...entry, [column.key]: next } : entry));
        return <div className={`game-preset-table-cell${column.type === 'multiline' ? ' is-wide' : ''}`} key={column.key}><span>{column.label}</span>
          {column.type === 'boolean' ? <input aria-label={cellLabel} type="checkbox" checked={cell === true} onChange={event => write(event.target.checked)} />
            : column.type === 'number' ? <NumberInput aria-label={cellLabel} type="number" step="any" value={typeof cell === 'number' ? cell : ''} onChange={event => { if (Number.isFinite(event.target.valueAsNumber)) write(event.target.valueAsNumber); }} />
              : column.type === 'multiline' ? <textarea aria-label={cellLabel} rows={2} maxLength={32768} value={String(cell)} onChange={event => write(event.target.value)} />
                : column.type === 'select' ? <SelectValue label={cellLabel} value={cell} options={column.options} onChange={write} />
                  : column.type === 'asset' ? <GamePresetAssetField project={project} label={cellLabel} value={String(cell)} kind={column.assetKind} assetUrl={assetUrl} onChange={write} />
                    : column.type === 'character' ? <ResourceSelect label={cellLabel} value={cell} choices={project.characters} onChange={write} />
                      : <input aria-label={cellLabel} maxLength={32768} value={String(cell)} onChange={event => write(event.target.value)} />}
        </div>;
      })}</div>
    </div>)}
    <button type="button" className="small-button" onClick={() => update([...rows, Object.fromEntries(columns.map(column => [column.key, column.type === 'number' ? 0 : column.type === 'boolean' ? false : column.type === 'select' ? column.options?.[0]?.value ?? '' : '']))])}>添加一行</button>
    {error && <p role="alert">{error}</p>}
  </div>;
}

function FieldControl({ project, dataType, field, value, label, assetUrl, onChange }: { project: Project; dataType: Exclude<UiPageParameter['dataType'], 'uiTransform'>; field: GamePresetLayoutField; value: VariableValue; label: string; assetUrl: AssetUrl; onChange: (value: VariableValue | undefined) => void }) {
  const widget = gamePresetWidgetCompatible(dataType, field.widget) ? field.widget : undefined;
  if (widget === 'table') return <TableField project={project} value={value} label={label} columns={field.columns ?? []} assetUrl={assetUrl} onChange={onChange} />;
  if (widget === 'select') return <SelectValue label={label} value={value} options={field.options} numeric={dataType === 'number'} onChange={onChange} />;
  if (widget === 'slider') {
    const minimum = field.min ?? 0, maximum = field.max ?? Math.max(1, minimum + 1);
    const write = (next: number) => { if (Number.isFinite(next)) onChange(Math.min(maximum, Math.max(minimum, next))); };
    return <div className="game-preset-slider"><input aria-label={`${label}滑条`} type="range" min={minimum} max={maximum} step={field.step ?? .001} value={typeof value === 'number' ? value : minimum} onChange={event => write(event.target.valueAsNumber)} /><NumberInput aria-label={label} type="number" min={minimum} max={maximum} step={field.step ?? .001} value={typeof value === 'number' ? value : ''} onChange={event => write(event.target.valueAsNumber)} />{field.unit && <small>{field.unit}</small>}</div>;
  }
  if (widget === 'color') return <div className="game-preset-color"><input type="color" aria-label={`${label}取色器`} value={/^#[0-9a-f]{6}$/i.test(String(value)) ? String(value) : '#000000'} onChange={event => onChange(event.target.value)} /><input aria-label={label} maxLength={7} placeholder="#000000" value={String(value)} onChange={event => onChange(event.target.value)} /></div>;
  if (widget === 'variable') return <ResourceSelect label={label} value={value} choices={project.variables} onChange={onChange} />;
  if (dataType === 'asset') return <GamePresetAssetField project={project} label={label} value={String(value)} kind={field.assetKind} assetUrl={assetUrl} onChange={onChange} />;
  if (dataType === 'character') return <ResourceSelect label={label} value={value} choices={project.characters} onChange={onChange} />;
  if (dataType === 'string') return widget === 'multiline' || field.multiline || widget !== 'text' && String(value).includes('\n') ? <textarea rows={3} aria-label={label} maxLength={32768} value={String(value)} onChange={event => onChange(event.target.value)} /> : <input aria-label={label} maxLength={32768} value={String(value)} onChange={event => onChange(event.target.value)} />;
  return <BlueprintValueInput project={project} label={label} type={dataType} value={value} onChange={onChange} compact />;
}

export function GamePresetFields({ project, pageId, layout, values = {}, defaults = {}, onChange }: {
  project: Project; pageId: string; layout?: GamePresetLayout; values?: Values; defaults?: Values; onChange: (next: Values) => void;
}) {
  const ports = uiPageInterface(project, pageId)?.inputs ?? [], assetUrl = useGamePresetAssetUrl(project);
  const scalarDefaults: Values = {};
  for (const port of ports) {
    const value = gamePresetScalarDefault(port);
    if (value !== undefined) scalarDefaults[port.id] = value;
  }
  const currentValues = useRef(values); currentValues.current = values;
  const change = (next: Values) => { currentValues.current = next; onChange(next); };
  const patch = (next: Values) => {
    const merged = { ...currentValues.current, ...next };
    const resolved = { ...scalarDefaults, ...defaults, ...merged };
    for (const section of layout?.sections ?? []) {
      const canvas = section.canvas;
      if (!canvas) continue;
      for (const hotspot of canvas.hotspots) {
        const ids = [hotspot.xInputId, hotspot.yInputId, ...(canvas.mode === 'rect' ? [hotspot.widthInputId, hotspot.heightInputId] : [])];
        if (!ids.some(inputId => inputId && Object.hasOwn(next, inputId)) || ids.some(inputId => !inputId || !ports.some(port => port.id === inputId && port.dataType === 'number'))) continue;
        const rect = gamePresetHotspotRect(hotspot, canvas.mode ?? 'point', resolved);
        const normalized = { [hotspot.xInputId]: rect.x, [hotspot.yInputId]: rect.y, ...(canvas.mode === 'rect' && hotspot.widthInputId && hotspot.heightInputId ? { [hotspot.widthInputId]: rect.width, [hotspot.heightInputId]: rect.height } : {}) };
        Object.assign(merged, normalized); Object.assign(resolved, normalized);
      }
    }
    change(merged);
  };
  const remove = (id: string) => { const next = { ...currentValues.current }; delete next[id]; change(next); };
  const effective = { ...scalarDefaults, ...defaults, ...values };
  const stale = Object.keys(values).filter(id => !ports.some(port => port.id === id));
  return <fieldset className="game-preset-fields compact-parameters"><legend>{layout?.title || '页面输入'}</legend>
    {layout?.description && <p>{layout.description}</p>}
    {!ports.length && !stale.length && <p className="muted">此游戏页未声明输入。</p>}
    {resolveGamePresetLayout(ports, layout).map((section, index) => <section key={index} className="game-preset-form-section" aria-label={section.title || '页面输入字段'}>{section.title && <h4>{section.title}</h4>}{section.description && <p className="muted">{section.description}</p>}
      {section.canvas && <GamePresetHotspotCanvas project={project} canvas={section.canvas} values={effective} assetUrl={assetUrl} onChange={patch} />}
      {section.fields.map(({ field, port, multiline }) => {
      if (field.visibleWhen && effective[field.visibleWhen.inputId] !== field.visibleWhen.equals) return null;
      if (!port) return <p key={field.inputId} role="status">原输入已移除：{field.label || field.inputId}。保留布局位置，可在填写页设计中调整。</p>;
      const label = field.label || port.name;
      const supplied = Object.hasOwn(values, port.id);
      if (port.dataType === 'uiTransform') return <div className="game-preset-field" key={port.id}><span>{label}{port.required && ' *'}</span>
        {field.help && <small>{field.help}</small>}
        {supplied ? <div role="alert">原值与界面变换不兼容。<button type="button" onClick={() => remove(port.id)}>移除旧值</button></div>
          : Object.hasOwn(defaults, port.id) ? <small role="alert">此预设保留了不兼容的值，请在玩法预设中移除。</small>
          : port.required && port.defaultValue === undefined ? <small role="alert">玩法预设不能填写界面变换，请为这个必填输入设置页面默认值。</small>
          : <small className="muted">界面变换沿用页面默认值，玩法预设不支持单独覆盖。</small>}
      </div>;
      const wide = multiline || field.widget === 'table' || port.dataType === 'string' && String(effective[port.id]).includes('\n');
      return <div className={`game-preset-field${wide ? ' is-wide' : ''}`} data-width={wide ? 'full' : field.width ?? 'full'} key={port.id}>
        <label><input type="checkbox" aria-label={'自定 ' + label} checked={supplied} onChange={event => event.target.checked ? patch({ [port.id]: effective[port.id] }) : remove(port.id)} />{label}{port.required && ' *'}</label>
        <div className="game-preset-field-control"><FieldControl project={project} dataType={port.dataType} field={field} value={effective[port.id]} label={label} assetUrl={assetUrl} onChange={value => value === undefined ? remove(port.id) : patch({ [port.id]: value })} /></div>
        {field.help && <small>{field.help}</small>}
        {!supplied && <small className="muted">{!Object.hasOwn(defaults, port.id) && port.defaultValue === undefined && port.required ? '需要填写' : '沿用默认，编辑后自定'}</small>}
        {!gamePresetWidgetCompatible(port.dataType, field.widget) && <small role="status">控件与当前接口不兼容，按页面输入类型显示。</small>}
        {supplied && !validUiPageParameterValue(port.dataType, values[port.id]) && <small role="alert">原值类型不符，请重新填写。</small>}
      </div>;
    })}</section>)}
    {stale.map(id => <p key={id} role="alert">已移除的输入：{id} = {String(values[id])} <button type="button" onClick={() => remove(id)}>移除旧值</button></p>)}
  </fieldset>;
}
