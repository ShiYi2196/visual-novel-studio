const storageKey = (projectId: string) => `vns-closed-workspaces:${projectId}`;

export function readClosedWorkspaces(projectId: string): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey(projectId)) ?? '[]');
    return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string' && ['script', 'flowchart', 'blueprint', 'ui', 'assets', 'characters', 'variables'].includes(item)))] : [];
  } catch { return []; }
}

export function storeClosedWorkspaces(projectId: string, value: string[]): void {
  try { localStorage.setItem(storageKey(projectId), JSON.stringify(value)); } catch { return; }
}
