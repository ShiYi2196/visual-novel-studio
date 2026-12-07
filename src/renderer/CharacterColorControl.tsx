import { useState } from 'react';
import type { CharacterNonSpeakerAppearance } from '../core/model';
import { CharacterActorImage } from './CharacterActorImage';
import { Field } from './components';
import { ColorPickerDialog } from './SharedColorPicker';

type ColorFields = Pick<CharacterNonSpeakerAppearance, 'tint' | 'opacity'>;
type ColorProps = { appearance: ColorFields; name: string; portrait?: string; onApply: (changes: ColorFields, initial: ColorFields) => boolean };

export function CharacterColorControl(props: ColorProps) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="small-button character-color-swatch" aria-haspopup="dialog" onClick={() => setOpen(true)}><span style={{ backgroundColor: props.appearance.tint ?? '#ffffff' }} />调色</button>
    {open && <ColorDialog {...props} onClose={() => setOpen(false)} />}
  </>;
}

function ColorDialog({ appearance, name, portrait, onApply, onClose }: ColorProps & { onClose: () => void }) {
  const [initial] = useState(() => ({ tint: appearance.tint, opacity: appearance.opacity }));
  const initialRgb = (initial.tint ?? '#ffffff').slice(0, 7).toLowerCase();
  const [opacity, setOpacity] = useState(initial.opacity ?? 1);
  const tintFor = (rgb: string) => rgb === initialRgb ? initial.tint : rgb + (initial.tint?.slice(7) ?? '');
  const conflict = initial.tint !== appearance.tint || initial.opacity !== appearance.opacity;
  const finish = (rgb: string) => {
    const tint = tintFor(rgb);
    const changes: ColorFields = {};
    if (tint !== initial.tint) changes.tint = tint;
    if (opacity !== (initial.opacity ?? 1)) changes.opacity = opacity;
    if (Object.keys(changes).length && !onApply(changes, initial)) return false;
  };
  return <ColorPickerDialog label="非发言立绘调色" original={initialRgb} allowAlpha={false} hexLabel="非发言时乘色" conflict={conflict} onCancel={onClose} onApply={finish}>{color =>
    <div className="character-non-speaker-color">
      <Field label="立绘不透明度"><input aria-label="非发言时不透明度" data-dialog-initial type="range" min="0" max="1" step=".01" value={opacity} disabled={conflict} onChange={event => setOpacity(event.currentTarget.valueAsNumber)} /><output>{Math.round(opacity * 100)}%</output></Field>
      <div className="character-non-speaker-preview" aria-label="非发言时立绘预览">{portrait ? <div style={{ opacity }}><CharacterActorImage src={portrait} alt={name} tint={tintFor(color)} /></div> : <span className="muted">暂无立绘</span>}</div>
    </div>
  }</ColorPickerDialog>;
}
