import { useState, type ReactNode } from 'react';
import { extensionCoverUrl } from '../core/extension-cover';
import type { ExtensionManifest } from '../core/extension-state';

export function ExtensionCover({ manifest, revision, detail = false, fallback }: { manifest: ExtensionManifest; revision: number; detail?: boolean; fallback: ReactNode }) {
  const source = extensionCoverUrl(manifest, revision);
  return <CoverImage key={source} source={source} name={manifest.name} detail={detail} fallback={fallback} />;
}

function CoverImage({ source, name, detail, fallback }: { source?: string; name: string; detail: boolean; fallback: ReactNode }) {
  const [state, setState] = useState<'loading' | 'ready' | 'missing'>(source ? 'loading' : 'missing');
  return <span className={`extension-cover ${detail ? 'extension-cover-detail' : 'extension-cover-card'}`} data-extension-cover={state}>
    {state !== 'ready' && <span className="extension-cover-placeholder" aria-hidden="true">{fallback}</span>}
    {source && state !== 'missing' && <img src={source} alt={detail && state === 'ready' ? `${name} · 封面预览` : ''}
      loading={detail ? 'eager' : 'lazy'} decoding="async" onLoad={() => setState('ready')} onError={() => setState('missing')} />}
  </span>;
}
