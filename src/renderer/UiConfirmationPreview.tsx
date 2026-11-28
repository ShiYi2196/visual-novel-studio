import { useLayoutEffect, useRef } from 'react';
import type { Project, UiDialogMotion } from '../core/model';
import { dialogueLayout } from '../core/ui';
import type { nativeConfirmationSlots } from '../core/ui-native-confirmation';
import { uiFontFamily } from './UiAppearance';

export function UiConfirmationText({ message, scale, typographyKey }: { message: string; scale: number; typographyKey?: string }) {
 const box = useRef<HTMLDivElement>(null), text = useRef<HTMLDivElement>(null), fontProbe = useRef<HTMLSpanElement>(null);
 useLayoutEffect(() => {
  const outer = box.current, inner = text.current; if (!outer || !inner) return;
  const measure = () => {
   const size = parseFloat(getComputedStyle(outer).fontSize), normal = Math.max(1, size / scale), minimum = Math.min(normal, Math.max(18, Math.floor(normal * .65)));
   let low = minimum, high = Math.floor(normal), fitted = minimum;
   while (low <= high) { const candidate = Math.floor((low + high) / 2); inner.style.fontSize = candidate * scale + 'px'; if (inner.scrollHeight <= outer.clientHeight + 1) { fitted = candidate; low = candidate + 1; } else high = candidate - 1; }
   inner.style.fontSize = fitted * scale + 'px'; inner.style.marginBlock = inner.scrollHeight <= outer.clientHeight + 1 ? 'auto' : '0';
  };
  measure(); const observer = new ResizeObserver(measure); observer.observe(outer); if (fontProbe.current) observer.observe(fontProbe.current);
  document.fonts.addEventListener('loadingdone', measure);
  let cancelled = false; void document.fonts.ready.then(() => { if (!cancelled) measure(); });
  return () => { cancelled = true; observer.disconnect(); document.fonts.removeEventListener('loadingdone', measure); };
 }, [message, scale, typographyKey]);
 return <div ref={box} className="ui-confirmation-preview-text" tabIndex={0} aria-label="确认提示" style={{ width: '100%', height: '100%', overflow: 'auto', display: 'flex', flexDirection: 'column', pointerEvents: 'auto' }}><span ref={fontProbe} aria-hidden="true" style={{position:'absolute',visibility:'hidden',height:'1em',width:'max-content',pointerEvents:'none'}}>测Mg0iW</span><div ref={text} style={{ flex: 'none', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{message}</div></div>;
}

export function UiConfirmationPreview({ project, message, scale, onAnswer, slots, onBackdrop, motion }: { project: Project; message: string; scale: number; onAnswer: (value: boolean) => void; slots: ReturnType<typeof nativeConfirmationSlots>; onBackdrop?: (event: React.MouseEvent<HTMLDivElement>) => void; motion?: { preset?: UiDialogMotion['preset']; progress: number } }) {
 const { contentWidth } = dialogueLayout(project.width, project.height, project.ui);
 const progress = motion?.progress ?? 1, transform = motion?.preset === 'scale' ? `scale(${.86 + .14 * progress})` : motion?.preset === 'slide' ? `translateY(${(1 - progress) * Math.min(56, project.height * .075) * scale}px)` : undefined;
 return <div className="ui-confirmation-preview" role="group" aria-label="标准确认框预演" onClick={event => { if (event.target === event.currentTarget) onBackdrop?.(event); }} style={{ position: 'absolute', inset: 0, background: '#000000aa', display: 'grid', placeItems: 'center', pointerEvents: 'auto', color: project.ui.textColor, fontSize: Math.min(24, project.ui.fontSize) * scale, fontFamily: uiFontFamily(project.ui.fontAssetId) }}>
  {(slots.message || slots.yes || slots.no) && <div style={{ opacity: progress, transform, background: project.ui.background, width: Math.min(720, contentWidth) * scale, maxHeight: project.height * scale * .9, minHeight: 0, boxSizing: 'border-box', padding: 24 * scale, display: 'flex', flexDirection: 'column', gap: 24 * scale }}>
   {slots.message && <div aria-label="确认提示" tabIndex={0} style={{ minHeight: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', overflow: 'auto' }}>{message}</div>}
   {(slots.yes || slots.no) && <div style={{ display: 'flex', flexShrink: 0, gap: 20 * scale }}>{slots.yes && <button type="button" onClick={() => onAnswer(true)}>确认</button>}{slots.no && <button type="button" onClick={() => onAnswer(false)}>取消</button>}</div>}
  </div>}
 </div>;
}
