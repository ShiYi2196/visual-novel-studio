import { commandSignature, commandSignatures } from './command-parameters';
import type { ExtensionCapabilityRegistry } from './extension-capabilities';
import { gamePresetProblem, type GamePreset } from './game-presets';
import type { Project, UiPageParameter } from './model';
import { argumentText, argumentTokens, type ArgumentToken } from './text-arguments';
import { scanTextComments } from './text-comments';
import type { TextSourceRange } from './text-document';
import { resolveTextGamePreset } from './text-script';
import { uiPageInterface } from './ui-page-interface';

export interface TextCommandContext extends TextSourceRange {
  source: string;
  menu?: Pick<ExtensionCapabilityRegistry, 'canAdd' | 'canAddNode'>;
}

export function matchesTextPreset(project: Project, preset: GamePreset, kind: 'scenePreset' | 'gamePreset', menu?: TextCommandContext['menu']) {
  const matches = kind === 'scenePreset' ? preset.scene?.kind === 'hotspotScene' : !preset.scene;
  return matches && (!menu || menu.canAdd(preset.id)) && !gamePresetProblem(project, preset);
}

function presetCommand(line: string) {
  const match = line.match(/^[@／/]\s*([^:：]+?)\s*[:：]\s*(.*)$/)
    ?? (line.endsWith('】') ? null : line.match(/^[@／/]\s*([^\s:：]+)\s+(.*)$/));
  if (!match) return;
  const signature = commandSignature(match[1]);
  if (signature?.presetRole) return { name: signature.name, role: signature.presetRole, args: match[2] };
}

export function presetResultIndex(items: { id: string; name: string }[], value: string) {
  const explicit = value.match(/【([a-z][a-z0-9_]{0,63})】$/)?.[1];
  const identified = items.findIndex(item => item.id === (explicit ?? value));
  if (explicit || identified >= 0) return identified;
  const matches = items.flatMap((item, index) => item.name === value ? [index] : []);
  return matches.length === 1 ? matches[0] : -1;
}

function* adjacentCommands(source: string, offset: number, direction: 'before' | 'after') {
  while (offset >= 0 && offset <= source.length) {
    let line: string;
    if (direction === 'before') {
      const start = offset > 0 ? source.lastIndexOf('\n', offset - 1) + 1 : 0;
      line = source.slice(start, offset).trim();
      offset = start - 1;
    } else {
      const end = source.indexOf('\n', offset);
      line = source.slice(offset, end < 0 ? undefined : end).trim();
      offset = end < 0 ? -1 : end + 1;
    }
    if (!line) continue;
    const command = presetCommand(line);
    if (!command) break;
    yield command;
  }
}

export function textPresetCall(project: Project, context: TextCommandContext) {
  if (!project.gamePresets?.length) return;
  const source = scanTextComments(context.source).masked;
  const exits = new Set<string>();
  const bindings: ArgumentToken[] = [];
  function collect(command: NonNullable<ReturnType<typeof presetCommand>>) {
    if (command.role === 'exit') exits.add(command.name);
    if (command.role === 'result') bindings.push(...argumentTokens(command.args, true));
  }
  let call: ReturnType<typeof presetCommand>;
  for (const command of adjacentCommands(source, context.start, 'before')) {
    if (command.role === 'gamePreset' || command.role === 'scenePreset') {
      call = command;
      break;
    }
    collect(command);
  }
  if (!call) return;
  let preset: GamePreset | undefined;
  try { preset = resolveTextGamePreset(project, call.args, call.name); }
  catch { return; }
  if (!preset || gamePresetProblem(project, preset)) return;
  for (const command of adjacentCommands(source, context.end, 'after')) {
    if (command.role !== 'exit' && command.role !== 'result') break;
    collect(command);
  }
  const outputs = uiPageInterface(project, preset.pageId)?.outputs ?? [];
  const used = new Set(bindings.flatMap(token => token.name ? [presetResultIndex(outputs, token.name)] : []));
  return {
    role: call.role, exits, bindings,
    outputs: outputs.filter((port, index) => !used.has(index) && ['number', 'boolean', 'string'].includes(port.dataType)),
  };
}

export function presetResultVariables(project: Project, output: UiPageParameter, bindings: ArgumentToken[]) {
  const used = new Set<number>();
  for (const token of bindings) {
    if (!token.name || !token.raw) continue;
    try { used.add(presetResultIndex(project.variables, argumentText(token.raw).trim())); }
    catch { continue; }
  }
  return project.variables.filter((variable, index) => !variable.source && variable.type === output.dataType && !used.has(index));
}

export function presetCommandSuggestions(project: Project, context: TextCommandContext) {
  const presets = project.gamePresets ?? [];
  if (!presets.length) return [];
  const call = textPresetCall(project, context);
  return commandSignatures.filter(signature => {
    switch (signature.presetRole) {
      case 'scenePreset': case 'gamePreset': {
        const kind = signature.presetRole;
        return presets.some(preset => matchesTextPreset(project, preset, kind, context.menu));
      }
      case 'result': return !!call?.outputs.length;
      case 'exit': return call?.role === 'gamePreset' && !call.exits.has(signature.name);
      default: return false;
    }
  });
}
