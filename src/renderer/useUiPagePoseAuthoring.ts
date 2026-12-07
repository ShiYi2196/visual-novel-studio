import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Project, UiAnimationClip, UiComponent } from '../core/model';
import type { UiAnimationProperty } from '../core/ui-animation';
import { uiAnimationClipProblems } from '../core/ui-animation-clips';
import { recordUiPagePose, uiPagePoseChanges, type UiPagePose, type UiPagePoseField } from '../core/ui-animation-page-pose';
import type { Commit } from './editor';
import { historyShortcut } from './history-shortcut';
import type { NumericEditControls } from './NumericEditContext';
import type { UiAnimationClock } from './UiAnimationClock';

type PoseDraft = { project: Project; clip: UiAnimationClip; id: string; time: number; values: UiPagePose };

export function useUiPagePoseAuthoring(project: Project, clip: UiAnimationClip, component: UiComponent | undefined, fields: readonly UiPagePoseField[], player: UiAnimationClock, commit: Commit, setKey: (trackId: string, keyId: string) => void, notice: (message: string) => void) {
  const [auto, setAuto] = useState(true), [draft, setDraft] = useState<PoseDraft>();
  const pending = useRef<PoseDraft | undefined>(undefined), numeric = useRef<{ project: Project; clip: UiAnimationClip; id: string; time: number; before?: PoseDraft } | undefined>(undefined);
  const active = useRef(false);
  const stage = useCallback((value?: PoseDraft) => { pending.current = value; setDraft(value); }, []);
  const clear = useCallback(() => { numeric.current = undefined; if (pending.current) stage(); }, [stage]);
  const matches = (value?: Omit<PoseDraft, 'values'>) => !!value && value.project === project && value.clip === clip && value.id === component?.id && value.time === player.clock.getTime() && !player.playing;
  const pose = matches(draft) ? draft?.values : undefined;
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; numeric.current = undefined; pending.current = undefined; }; }, []);
  useLayoutEffect(() => { clear(); }, [clear, project, clip, component?.id, player.playing]);
  useLayoutEffect(() => player.clock.subscribe(() => { if ((pending.current ?? numeric.current)?.time !== player.clock.getTime()) clear(); }), [player.clock, clear]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (historyShortcut(event) || event.key === 'Escape' && !event.isComposing && !numeric.current) clear(); };
    document.addEventListener('keydown', key, true); return () => document.removeEventListener('keydown', key, true);
  }, [clear]);

  function save(values: UiPagePose, time: number, anchor?: UiAnimationProperty) {
    if (!active.current || !component || player.playing || time !== player.clock.getTime()) return false;
    try {
      const result = recordUiPagePose(clip, fields, time, values, anchor);
      if (result) {
        const errors = uiAnimationClipProblems(project, result.clip); if (errors.length) throw new Error(errors.join(' '));
        if (commit('在播放头记录对象姿态', next => {
          const target = next.ui.animations?.find(item => item.id === clip.id); if (!target) throw new Error('动画已不存在。');
          target.tracks = result.clip.tracks;
        }, { separate: true }) === false) throw new Error('姿态未提交。');
        const recorded = result.keys.find(key => key.property === anchor) ?? result.keys[0]; setKey(recorded.trackId, recorded.keyId);
      } else if (anchor) {
        const track = fields.find(field => field.property === anchor)?.track, key = track?.keys.find(key => key.time === time);
        if (track && key) setKey(track.id, key.id);
      }
      clear(); notice(''); return true;
    } catch (error) { notice(error instanceof Error ? error.message : String(error)); return false; }
  }

  function change(values: UiPagePose, time: number, finish: boolean) {
    if (!active.current || !component || player.playing || time !== player.clock.getTime()) return;
    const merged = { ...(matches(pending.current) ? pending.current?.values : undefined), ...values };
    try {
      const changes = uiPagePoseChanges(clip, fields, time, merged);
      const next = Object.fromEntries(changes.map(({ field, value }) => [field.property, value]));
      if (finish && auto) save(next, time);
      else { stage(changes.length ? { project, clip, id: component.id, time, values: next } : undefined); notice(''); }
    } catch (error) { notice(error instanceof Error ? error.message : String(error)); }
  }
  const controls: NumericEditControls = {
    begin: () => { if (active.current && component && !player.playing) numeric.current ??= { project, clip, id: component.id, time: player.clock.getTime(), before: pending.current }; },
    finish: cancel => {
      const session = numeric.current; numeric.current = undefined;
      if (!active.current || !session || !matches(session)) return;
      if (cancel) stage(session.before);
      else if (auto && pending.current && matches(pending.current)) save(pending.current.values, session.time);
    },
  };
  const targetId = component?.objectId ?? component?.id;
  const canvas = useMemo(() => {
    if (!pose || !targetId) return { clip };
    const values: UiPagePose = {}, members = [] as UiAnimationClip['tracks'];
    for (const field of fields) {
      const value = pose[field.property]; if (value === undefined) continue;
      if (field.target.id === targetId) values[field.property] = value;
      else members.push({ id: field.track?.id ?? `preview:${field.property}`, componentId: field.target.id, property: field.property, keys: [{ id: 'preview', time: 0, value, easing: 'linear' }] });
    }
    return { clip: members.length ? { ...clip, tracks: [...clip.tracks.filter(track => !members.some(row => row.componentId === track.componentId && row.property === track.property)), ...members] } : clip, pose: values };
  }, [clip, fields, pose, targetId]);
  return { auto, toggle: () => { clear(); setAuto(!auto); }, values: pose, clear, controls, canvas, targetId,
    onValue: (property: UiAnimationProperty, value: number) => change({ [property]: value }, player.clock.getTime(), false),
    onCanvas: (id: string, values: UiPagePose, time: number) => { if (id === targetId) change(values, time, true); },
    onKey: (property: UiAnimationProperty) => {
      const field = fields.find(item => item.property === property), time = player.clock.getTime(); if (!field) return false;
      const current = matches(pending.current) ? pending.current?.values : undefined;
      return save({ ...current, [property]: current?.[property] ?? field.sample(time) }, time, property);
    },
    onApply: () => { if (matches(pending.current) && pending.current) save(pending.current.values, pending.current.time); },
  };
}
