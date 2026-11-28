import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { firstMusicTrack, validMusicTrack } from '../core/music-tracks';
import type { StoryAssetOption, StoryAssetUse } from '../core/story-asset-drop';
import './story-asset-drop.css';

export function StoryAssetDropDialog({ name, target, options, onCancel, onApply }: {
  name: string; target: string; options: StoryAssetOption[]; onCancel: () => void; onApply: (use: StoryAssetUse) => boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState(0);
  const [trackText, setTrackText] = useState(String(firstMusicTrack));
  const track = Number(trackText);
  const [error, setError] = useState('');
  useLayoutEffect(() => {
    const element = dialog.current;
    const previous = element?.ownerDocument.activeElement as HTMLElement | null;
    element?.showModal();
    return () => { element?.close(); previous?.focus({ preventScroll: true }); };
  }, []);
  const use = options[selected]?.use;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!use) return;
    try { if (onApply(use.kind === 'music' ? { ...use, track } : use)) onCancel(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  };
  return createPortal(<dialog ref={dialog} className="story-asset-drop-dialog" aria-label="将素材添加到台词"
    onCancel={event => { event.preventDefault(); event.stopPropagation(); onCancel(); }} onClick={event => { if (event.target === event.currentTarget) onCancel(); }}
    onKeyDown={event => { if (event.key === 'F5' || event.key === 'F6') event.preventDefault(); event.stopPropagation(); }}>
    <form onSubmit={submit}>
      <h2>将素材添加到台词</h2>
      <p><strong>{name}</strong><span>{target}</span></p>
      <label>用途<select autoFocus aria-label="素材用途" value={selected} onChange={event => { setSelected(Number(event.currentTarget.value)); setError(''); }}>{options.map((option, index) => <option key={index} value={index}>{option.label}</option>)}</select></label>
      {use?.kind === 'music' && <label>背景音乐轨道<input aria-label="背景音乐轨道" type="number" min={firstMusicTrack} step={1} required value={trackText} onChange={event => setTrackText(event.currentTarget.value)} /></label>}
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" className="small-button" onClick={onCancel}>取消</button><button type="submit" className="primary" disabled={!use || use.kind === 'music' && !validMusicTrack(track)}>添加到台词</button></footer>
    </form>
  </dialog>, document.body);
}
