import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { Project } from '../core/model';
import { displayScale, formatNumber, playerPreferences, preferenceInfo, preferenceInRange, preferenceRangeProblem, type PlayerPreference } from '../core/preferences';
import { parameterKindNames } from '../core/parameter-sets';
import type { Commit } from './editor';
import { Field } from './components';
import { NumberInput } from './NumberInput';
import { ParameterDefaultInput } from './ParameterDefaultInput';

type Own = NonNullable<NonNullable<Project['playerPreferenceSettings']>[PlayerPreference]>;
const shownNumber = (value: number) => +value.toFixed(6);

function updatePreference(draft: Project, preference: PlayerPreference, change: (own: Own, draft: Project) => void) {
  const next: Own = { ...draft.playerPreferenceSettings?.[preference] };
  change(next, draft);
  for (const key of Object.keys(next) as (keyof Own)[]) if (next[key] === undefined) delete next[key];
  const all = { ...draft.playerPreferenceSettings };
  if (Object.keys(next).length) all[preference] = next; else delete all[preference];
  if (Object.keys(all).length) draft.playerPreferenceSettings = all; else delete draft.playerPreferenceSettings;
}

export function setPreferenceMenuVisible(commit: Commit, preference: PlayerPreference, visible: boolean) {
  commit('游戏设置显示', draft => updatePreference(draft, preference, next => {
    next.visible = visible ? undefined : false;
  }), { separate: true });
}

/** A built-in setting in the same panel layout as a custom parameter; only its kind and removal are fixed. */
export function PreferenceDetails({ project, preference, commit, onNameChange }: { project: Project; preference: PlayerPreference; commit: Commit; onNameChange: (name: string) => void }) {
  const base = playerPreferences[preference], info = preferenceInfo(project, preference);
  const own = project.playerPreferenceSettings?.[preference];
  const [rangeError, setRangeError] = useState('');
  const scale = displayScale(info), number = base.type === 'number', unit = info.display === 'percent' ? '%' : info.unit;
  const changeOwn = (label: string, change: (own: Own, draft: Project) => void) =>
    commit(label, draft => updatePreference(draft, preference, change));
  const setRange = (key: 'min' | 'max' | 'step', typed: number) => {
    if (!Number.isFinite(typed)) return;
    const value = typed / scale, range = { min: info.min, max: info.max, step: info.step, [key]: value };
    // Moving one end past the other carries the other end along, so a whole new range can be typed in any order.
    if (key === 'min' && range.min >= range.max) range.max = range.min + range.step;
    if (key === 'max' && range.max <= range.min) range.min = Math.max(base.limit!.min, range.max - range.step);
    const problem = preferenceRangeProblem(preference, range);
    setRangeError(problem ?? '');
    if (problem) return;
    changeOwn('游戏设置范围', (next, draft) => {
      next.min = range.min === base.min ? undefined : range.min;
      next.max = range.max === base.max ? undefined : range.max;
      next.step = range.step === base.step ? undefined : range.step;
      // The initial value follows the range, so the first run never starts outside it.
      const fitted = { ...info, ...range };
      if (!preferenceInRange(fitted, info.initial)) draft.playerDefaults = { ...draft.playerDefaults, [preference]: Math.max(range.min, Math.min(range.max, Number(info.initial))) };
    });
  };
  const reset = () => {
    setRangeError('');
    const applied = commit('恢复游戏设置', draft => updatePreference(draft, preference, (next, project) => {
      for (const key of Object.keys(next) as (keyof Own)[]) delete next[key];
      if (project.playerDefaults) {
        delete project.playerDefaults[preference];
        if (!Object.keys(project.playerDefaults).length) delete project.playerDefaults;
      }
    }), { separate: true });
    if (applied !== false) onNameChange(base.name);
  };
  return <aside className="parameter-detail preference-detail" aria-label="内置设置" data-preference={preference}>
    <header>
      <div><small>内置游戏设置 · {parameterKindNames[base.type]} · 保存在本机</small><h2>{info.name}</h2></div>
      <button type="button" className="small-button" aria-label="恢复这一项的默认设置" title="恢复这项设置的初始值、名称、菜单显示和范围"
        disabled={!own && project.playerDefaults?.[preference] === undefined} onClick={reset}>
        <RotateCcw size={13} />恢复默认
      </button>
    </header>
    <section className="parameter-detail-section">
      <Field label="初始值" hint="游戏首次启动或玩家恢复初始设置时使用。玩家调整后，游戏会优先使用本机保存的值。">
        <ParameterDefaultInput project={project} label={'初始' + base.name} preference={preference} value={project.playerDefaults?.[preference]}
          onChange={value => commit('游戏设置默认值 ' + base.name, draft => { draft.playerDefaults = { ...draft.playerDefaults, [preference]: value }; })} />
      </Field>
      {base.help && <p className="parameter-help">{preference === 'textSpeed' ? (info.min === 0 ? '每秒显示的字数，填 0 可立即显示整句。' : '每秒显示的字数。') : base.help}</p>}
    </section>
    {number && <section className="parameter-detail-section">
      <div className="preference-range-heading">
        <h3>滑条范围</h3>
        <span>{formatNumber(info.min, info)} ～ {formatNumber(info.max, info)}</span>
      </div>
      <div className="field-row parameter-range-fields">
        {(['min', 'max', 'step'] as const).map(key => {
          const label = { min: '最小值', max: '最大值', step: '步长' }[key];
          return <Field key={key} label={label} labelContent={unit ? label + '（' + unit + '）' : label}>
            <NumberInput aria-label={'滑条' + label} type="number" step="any" value={shownNumber(info[key] * scale)}
              onChange={event => setRange(key, event.target.valueAsNumber)} />
          </Field>;
        })}
      </div>
      {rangeError && <p className="parameter-help danger-text" role="alert">{rangeError}</p>}
      <p className="parameter-help">步长决定玩家每次调节的幅度。{preference === 'textSpeed' && info.min === 0 && '游戏内滑条最右端为立即显示。'}</p>
    </section>}
    <section className="parameter-detail-section">
      <h3>菜单与显示</h3>
      <div className="preference-display-fields">
        <Field label="显示名称" hint={'用于设置菜单和蓝图。留空时显示“' + base.name + '”。'}>
          <input aria-label="显示名称" maxLength={40} placeholder={base.name} value={own?.name ?? ''} onChange={event => {
            const name = event.target.value;
            changeOwn('游戏设置名称', next => { next.name = name.trim() ? name : undefined; });
            onNameChange(name.trim() || base.name);
          }} />
        </Field>
        {number && (base.limit?.max === 1 ? <Field label="显示方式">
          <select aria-label="显示方式" value={info.display ?? 'number'} onChange={event => {
            const display = event.target.value as 'number' | 'percent';
            changeOwn('游戏设置显示方式', next => { next.display = display === base.display ? undefined : display; });
          }}><option value="percent">百分比</option><option value="number">小数（0～1）</option></select>
        </Field> : <Field label="单位">
          <input aria-label="单位" maxLength={12} placeholder={base.unit} value={own?.unit ?? base.unit ?? ''} onChange={event => {
            const typed = event.target.value;
            changeOwn('游戏设置单位', next => { next.unit = typed === base.unit ? undefined : typed; });
          }} />
        </Field>)}
      </div>
      <Field label="显示在默认设置菜单">
        <input type="checkbox" aria-label="显示在默认设置菜单" checked={info.visible}
          onChange={event => setPreferenceMenuVisible(commit, preference, event.target.checked)} />
      </Field>
      {!info.visible && <p className="parameter-help">这项设置已从玩家的默认菜单隐藏，初始值仍会生效。</p>}
    </section>
  </aside>;
}
