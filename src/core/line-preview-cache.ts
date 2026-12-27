import type { Project, StoryLine, StoryNode } from './model';
import { linePreviewSnapshot, type PreviewTarget } from './line-preview';
import { projectGraphs } from './project-resources';
import { updatePreviewGameData } from './ui-preview-game-data';

function sameValue(before: unknown, next: unknown): boolean {
  if (Object.is(before, next)) return true;
  if (!before || !next || typeof before !== 'object' || typeof next !== 'object' || Array.isArray(before) !== Array.isArray(next)) return false;
  return sameFields(before, next);
}

function sameFields(
  before: object,
  next: object,
  compare = (_key: string, a: unknown, b: unknown) => sameValue(a, b),
  ignored?: string | ReadonlySet<string>,
): boolean {
  const a = before as Record<string, unknown>, b = next as Record<string, unknown>;
  const isIgnored = (key: string) => typeof ignored === 'string' ? key === ignored : ignored?.has(key) ?? false;
  const keys = Object.keys(a).filter(key => !isIgnored(key));
  return keys.length === Object.keys(b).filter(key => !isIgnored(key)).length && keys.every(key => Object.hasOwn(b, key) && compare(key, a[key], b[key]));
}

// Text presentation never changes stage simulation. Dialogue prose can be an
// input to blueprint actions or routes; otherwise refresh its references only.
const textOnlyLineFields = new Set(['text', 'textPresentation', 'textSpans', 'textPauses']);
const textPresentationOnlyLineFields = new Set(['textPresentation', 'textSpans', 'textPauses']);

function stageReadsDialogueText(project: Project): boolean {
  return project.variables.some(variable => variable.source === 'dialogue')
    || projectGraphs(project).some(graph => graph.nodes.some(node => node.type === 'getGameData' && node.properties.field === 'dialogue'));
}

function sameLines(before: StoryLine[], next: StoryLine[], ignored = textOnlyLineFields): boolean {
  return before === next || before.length === next.length && before.every((line, index) => line === next[index]
    || sameFields(line, next[index], undefined, ignored));
}

function sameNodes(before: StoryNode[], next: StoryNode[], ignored = textOnlyLineFields): boolean {
  return before === next || before.length === next.length && before.every((node, index) => {
    const other = next[index];
    return node === other || sameFields(node, other, (key, a, b) => key === 'lines' && node.kind === 'passage' && other.kind === 'passage' ? sameLines(a as StoryLine[], b as StoryLine[], ignored) : sameValue(a, b));
  });
}

type UiPages = Project['ui']['pages'];

function simulationPages(pages: UiPages): UiPages {
  if (pages?.say?.stageViewport === undefined) return pages;
  const { stageViewport: _region, ...say } = pages.say;
  const settings = { ...pages };
  if (Object.keys(say).length) settings.say = say;
  else delete settings.say;
  return Object.keys(settings).length ? settings : undefined;
}

function sameUiStageInputs(before: Project['ui'], next: Project['ui']): boolean {
  if (before === next) return true;
  const sameOwner = <T extends { pages?: UiPages }>(previous: T, current: T, compare?: Parameters<typeof sameFields>[2]) => previous === current
    || sameFields(previous, current, compare, 'pages') && sameValue(simulationPages(previous.pages), simulationPages(current.pages));
  return sameOwner(before, next, (key, first, second) => {
    if (key !== 'instances' || first === second) return sameValue(first, second);
    const previous = first as Project['ui']['instances'], current = second as Project['ui']['instances'];
    return !!previous && !!current && previous.length === current.length && previous.every((instance, index) => sameOwner(instance, current[index]));
  });
}

const previewMetadata = new Set(['scriptText', 'schemaVersion']);

function sameStageInputs(before: Project, next: Project): boolean {
  if (before === next) return true;
  const ignored = stageReadsDialogueText(before) || stageReadsDialogueText(next) ? textPresentationOnlyLineFields : textOnlyLineFields;
  return sameFields(before, next, (key, first, second) => {
    if (key === 'nodes') return sameNodes(first as StoryNode[], second as StoryNode[], ignored);
    if (key === 'ui') return sameUiStageInputs(first as Project['ui'], second as Project['ui']);
    return sameValue(first, second);
  }, previewMetadata);
}

/** Per-preview cache for immutable project snapshots. Returned stage data is read-only.
 * Dialogue prose is reusable only when no stage input reads it; text presentation never invalidates simulation.
 */
export function createLinePreviewReader() {
  let previous: Project | undefined;
  const snapshots = new Map<string, { project: Project; value: ReturnType<typeof linePreviewSnapshot> }>();
  let indexedNodes: Project['nodes'] | undefined;
  const indexedNodeLines = new Map<string, { node: StoryNode; keys: string[] }>();
  const linesByKey = new Map<string, StoryLine>();
  return (project: Project, selected?: PreviewTarget, actionCount?: number) => {
    if (!previous || !sameStageInputs(previous, project)) snapshots.clear();
    previous = project;
    if (indexedNodes !== project.nodes) {
      const currentNodeIds = new Set<string>();
      for (const node of project.nodes) {
        currentNodeIds.add(node.id);
        const indexed = indexedNodeLines.get(node.id);
        if (indexed?.node === node) continue;
        for (const key of indexed?.keys ?? []) linesByKey.delete(key);
        const keys: string[] = [];
        if (node.kind === 'passage') {
          for (const line of node.lines) {
            const key = JSON.stringify([node.id, line.id]);
            keys.push(key);
            linesByKey.set(key, line);
          }
        }
        indexedNodeLines.set(node.id, { node, keys });
      }
      for (const [nodeId, indexed] of indexedNodeLines) {
        if (currentNodeIds.has(nodeId)) continue;
        for (const key of indexed.keys) linesByKey.delete(key);
        indexedNodeLines.delete(nodeId);
      }
      indexedNodes = project.nodes;
    }
    const key = JSON.stringify([selected?.nodeId, selected?.lineId, Object.entries(selected?.routeChoices ?? {}).sort(([a], [b]) => a.localeCompare(b)), actionCount]);
    let cached = snapshots.get(key);
    if (!cached) {
      cached = { project, value: linePreviewSnapshot(project, selected, actionCount, true) };
      snapshots.set(key, cached);
      // Keep the current full and partial previews, without retaining an entire novel's stages.
      if (snapshots.size > 4) snapshots.delete(snapshots.keys().next().value!);
    }
    if (cached.project !== project) {
      const snapshot = cached.value;
      const refreshStage = (stage: typeof snapshot.before): typeof snapshot.before => {
        const currentDialogue = stage.dialogueNodeId && stage.dialogue
          ? linesByKey.get(JSON.stringify([stage.dialogueNodeId, stage.dialogue.id]))
          : undefined;
        const dialogue = sameValue(currentDialogue, stage.dialogue) ? stage.dialogue : currentDialogue;
        let transitionMotion = stage.transitionMotion;
        if (transitionMotion) {
          const before = refreshStage(transitionMotion.before);
          if (before !== transitionMotion.before) transitionMotion = { ...transitionMotion, before };
        }
        if (dialogue === stage.dialogue && transitionMotion === stage.transitionMotion) return stage;
        const refreshed = { ...stage };
        if (dialogue !== stage.dialogue) refreshed.dialogue = dialogue;
        if (transitionMotion !== stage.transitionMotion) refreshed.transitionMotion = transitionMotion;
        return refreshed;
      };
      const before = refreshStage(snapshot.before), after = refreshStage(snapshot.after);
      const resolvedLine = selected && linesByKey.get(JSON.stringify([selected.nodeId, selected.lineId]));
      const currentLine = sameValue(resolvedLine, snapshot.line) ? snapshot.line : resolvedLine;
      let context = snapshot.context;
      // Silent performances clear game data while retaining the last stage
      // dialogue. Never restore that retained prose into a silent context.
      if (!currentLine?.silent && after.dialogue !== snapshot.after.dialogue && after.dialogueNodeId
        && (currentLine || snapshot.context.gameData?.('dialogue') === (snapshot.after.dialogue?.text ?? ''))) {
        context = { ...snapshot.context, variables: { ...snapshot.context.variables } };
        updatePreviewGameData(project, context, after.dialogueNodeId, after.dialogue);
      }
      const value = currentLine === snapshot.line && before === snapshot.before && after === snapshot.after && context === snapshot.context
        ? snapshot
        : { ...snapshot, line: currentLine, before, after, context };
      cached = { project, value };
      snapshots.set(key, cached);
    }
    const snapshot = cached.value;
    return snapshot;
  };
}
