import type { CommandParameterAlternative, CommandParameterChoice } from './command-parameter-layout';
import type { CommandSignature } from './command-parameters';
import type { Project } from './model';
import { argumentTokens, bindArguments } from './text-arguments';
import { changeTextCharacterPlacement } from './text-command-placement';

export function changeTextParameterChoice(project: Project, line: string, signature: CommandSignature, choice: CommandParameterChoice, alternative: CommandParameterAlternative, speakerId?: string, focusField?: string) {
  const colon = line.search(/[:：]/);
  let source = choice.id === 'placement' ? changeTextCharacterPlacement(project, line, alternative.id as 'preset' | 'manual', speakerId) : line;
  const args = source.slice(colon + 1);
  argumentTokens(args);
  const binding = bindArguments(args, signature.parameters, true);
  const seen = new Set<number>();
  for (const { token, index } of binding.bindings) {
    if (!token.raw && token.name === undefined) continue;
    if (index < 0 || index >= signature.parameters.length || seen.has(index)) throw new Error('请先修正未识别或重复的参数，再切换选项。');
    seen.add(index);
  }
  const remove = new Set(choice.alternatives.flatMap(option => option.id === alternative.id ? [] : option.fields));
  if (choice.id === 'placement' && alternative.id === 'preset') remove.delete('变换');
  const replacements = alternative.set ?? {};
  const parts = binding.bindings.flatMap(({ token, index }) => {
    const name = signature.parameters[index]?.name;
    if (!name || !token.raw && token.name === undefined || remove.has(name) || Object.hasOwn(replacements, name)) return [];
    return [{ name, text: `${token.name ?? name}=${token.raw}` }];
  });
  parts.push(...Object.entries(replacements).map(([name, value]) => ({ name, text: `${name}=${value}` })));
  if (focusField && !parts.some(part => part.name === focusField)) parts.push({ name: focusField, text: `${focusField}=` });
  source = source.slice(0, colon + 1) + parts.map(part => part.text).join('，');
  const target = focusField && bindArguments(source.slice(colon + 1), signature.parameters, true).bindings.find(item => signature.parameters[item.index]?.name === focusField);
  return { source, caret: target ? colon + 1 + target.token.valueStart : source.length };
}
