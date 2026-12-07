import { useId } from 'react';
import './character-appearance.css';

export function CharacterActorImage({ src, alt, tint }: { src?: string; alt: string; tint?: string }) {
  const id = `actor-look-${useId().replace(/[^\w-]/g, '')}`;
  if (!src) return null;
  const color = tint && /^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(tint) ? tint.toLowerCase() : undefined;
  const channels = color && color !== '#ffffff' && color !== '#ffffffff' ? color.slice(1).match(/../g)!.map(channel => parseInt(channel, 16) / 255) : undefined;
  return <>
    {channels && <svg className="character-actor-filter" aria-hidden="true"><defs><filter id={id} colorInterpolationFilters="sRGB"><feColorMatrix type="matrix" values={`${channels[0]} 0 0 0 0 0 ${channels[1]} 0 0 0 0 0 ${channels[2]} 0 0 0 0 0 ${channels[3] ?? 1} 0`} /></filter></defs></svg>}
    <img src={src} alt={alt} draggable={false} style={channels ? { filter: `url(#${id})` } : undefined} />
  </>;
}
