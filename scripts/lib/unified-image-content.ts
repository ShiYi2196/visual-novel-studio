export function refreshUnifiedImageContent(project: unknown) {
  const views = new Set<string>();
  const definitions = new Map<string, Record<string, unknown>>();
  const visit = (value: unknown, action: (record: Record<string, unknown>) => void) => {
    if (!value || typeof value !== 'object') return;
    const record = value as Record<string, unknown>;
    action(record);
    for (const child of Object.values(record)) visit(child, action);
  };
  visit(project, record => {
    if (record.kind === 'view' && typeof record.targetId === 'string') views.add(record.targetId);
    if (typeof record.id === 'string' && record.componentDefinition && typeof record.componentDefinition === 'object') {
      const definition = record.componentDefinition as { routes?: Record<string, unknown> };
      if (definition.routes) definitions.set(record.id, definition.routes);
    }
  });
  visit(project, record => {
    if (!record.definition || typeof record.graphId !== 'string' || !record.inputs || typeof record.inputs !== 'object') return;
    const routes = definitions.get(record.graphId);
    if (!routes) return;
    for (const [pinId, source] of Object.entries(record.inputs)) {
      const route = routes[pinId] as { kind?: string } | undefined;
      const input = source as { source?: string; componentId?: string } | null;
      if (route?.kind === 'view' && input?.source === 'component' && input.componentId) views.add(input.componentId);
    }
  });
  const changed: string[] = [];
  visit(project, record => {
    if (typeof record.page !== 'string' || typeof record.id !== 'string') return;
    if (record.kind === 'panel' && !views.has(record.id) && !record.objectRoot && !record.stageDisplay && !record.pageAudio
      && !record.pageSound && !record.dialogueIndicator && !record.controller && !record.repeat) {
      record.kind = 'image';
      if (record.name === '底板' || record.name === '面板') record.name = '图像';
      changed.push(record.id);
    }
    if (record.kind === 'image' && ['底板', '底图', '地板', '图片', '面板'].includes(String(record.name))) {
      record.name = '图像';
      if (!changed.includes(record.id)) changed.push(record.id);
    }
  });
  return changed;
}
