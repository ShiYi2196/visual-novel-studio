import { useSyncExternalStore } from 'react';
import { installedExtensionCapabilities, type ExtensionCapabilityRegistry } from '../core/extension-capabilities';
import type { Project } from '../core/model';

const visibilityEvent = 'vns-extension-menu-change';
const storageKey = (projectId: string) => `vns-hidden-extension-menus:${projectId}`;
const snapshots = new WeakMap<Project, { preference: string | null; registry: ExtensionCapabilityRegistry }>();

function subscribe(refresh: () => void) {
  window.addEventListener('storage', refresh);
  window.addEventListener(visibilityEvent, refresh);
  return () => {
    window.removeEventListener('storage', refresh);
    window.removeEventListener(visibilityEvent, refresh);
  };
}

function readPreference(projectId: string) {
  try { return window.localStorage.getItem(storageKey(projectId)); }
  catch { return null; }
}

function hiddenPackages(raw: string | null) {
  try {
    const value: unknown = JSON.parse(raw ?? '[]');
    return new Set<string>(Array.isArray(value) ? value.filter(item => typeof item === 'string') : []);
  } catch { return new Set<string>(); }
}

export function setExtensionMenuVisible(projectId: string, packageId: string, visible: boolean) {
  try {
    const key = storageKey(projectId);
    const hidden = hiddenPackages(window.localStorage.getItem(key));
    if (visible === !hidden.has(packageId)) return;
    if (visible) hidden.delete(packageId);
    else hidden.add(packageId);
    if (hidden.size) window.localStorage.setItem(key, JSON.stringify([...hidden]));
    else window.localStorage.removeItem(key);
    window.dispatchEvent(new Event(visibilityEvent));
  } catch { return '无法保存本机的添加菜单设置，请检查编辑器的本地存储。'; }
}

export function useExtensionCapabilities(project: Project) {
  const preference = useSyncExternalStore(subscribe, () => readPreference(project.id), () => null);
  return readExtensionCapabilities(project, preference);
}

export function readExtensionCapabilities(project: Project, preference = readPreference(project.id)) {
  const cached = snapshots.get(project);
  if (cached && cached.preference === preference) return cached.registry;
  const registry = installedExtensionCapabilities(project, hiddenPackages(preference));
  snapshots.set(project, { preference, registry });
  return registry;
}
