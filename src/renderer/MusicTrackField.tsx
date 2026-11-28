import { validMusicTrack } from '../core/music-tracks';
import { NumberInput } from './NumberInput';

export function MusicTrackInput({ value, onChange, label = '背景音乐轨道' }: { value?: number; onChange: (track: number) => void; label?: string }) {
  return <NumberInput aria-label={label} value={value ?? 1} min={1} step={1} onChange={event => {
    const track = Number(event.target.value);
    if (validMusicTrack(track)) onChange(track);
  }} />;
}
