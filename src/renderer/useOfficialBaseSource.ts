import { useEffect, useState } from 'react';
import type { ExtensionSource } from '../core/extension-package';
import { officialBaseResources } from '../core/official-base-resources';

export function useOfficialBaseSource(open: boolean) {
  const [source, setSource] = useState<ExtensionSource>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!open || source) return;
    let live = true;
    setError('');
    const load = async () => {
      if (!window.studio?.officialBaseSource) throw new Error('当前版本不支持读取内置资源。');
      const next = await window.studio.officialBaseSource();
      officialBaseResources(next);
      if (live) setSource(next);
    };
    void load().catch(reason => { if (live) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { live = false; };
  }, [open, source, attempt]);
  return { source, error, retry: () => setAttempt(previous => previous + 1) };
}
