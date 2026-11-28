import { useRef } from 'react';
import { createExtensionEditGuard, type ExtensionEditGuard } from '../core/extension-edit-guard';

export function useExtensionEditGuard(guard?: ExtensionEditGuard): ExtensionEditGuard {
  const fallback = useRef<ExtensionEditGuard | undefined>(undefined);
  fallback.current ??= createExtensionEditGuard(message => window.confirm(message));
  return guard ?? fallback.current;
}
