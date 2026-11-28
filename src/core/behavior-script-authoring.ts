import { compileBehaviorScript, type ScriptExpression, type ScriptStatement } from './behavior-script';
import type { BlueprintGraph } from './model';

const noTextInputs: ReadonlySet<string> = new Set();
const textInputs = new WeakMap<NonNullable<BlueprintGraph['script']>, { source: string; inputs: ReadonlySet<string> }>();

export function behaviorScriptTextWriteInputs(graph: BlueprintGraph): ReadonlySet<string> {
  const script = graph.script;
  if (!script || graph.kind !== 'function') return noTextInputs;
  let cached = textInputs.get(script);
  if (!cached || cached.source !== script.source) {
    let result = noTextInputs;
    try {
      const program = compileBehaviorScript(script.source);
      type Scope = ReadonlyMap<string, readonly string[]>;
      const written = new Set<string>(), uncertain = new Set<string>();
      const origins = (expression: ScriptExpression, scope: Scope): readonly string[] => expression.kind === 'name' ? scope.get(expression.name) ?? []
        : expression.kind === 'conditional' ? [...new Set([...origins(expression.yes, scope), ...origins(expression.no, scope)])] : [];
      const visit = (expression: ScriptExpression, scope: Scope) => {
        if (expression.kind === 'call') {
          const target = expression.args[0];
          if (target?.type === 'component') {
            const references = origins(target, scope);
            if (expression.name === 'setText' && references.length === 1) written.add(references[0]);
            else if (expression.name === 'getNumber' || expression.name === 'setNumber' || expression.name === 'setText') for (const id of references) uncertain.add(id);
          }
          for (const argument of expression.args) visit(argument, scope);
        } else if (expression.kind === 'unary') visit(expression.operand, scope);
        else if (expression.kind === 'binary') { visit(expression.left, scope); visit(expression.right, scope); }
        else if (expression.kind === 'conditional') { visit(expression.condition, scope); visit(expression.yes, scope); visit(expression.no, scope); }
      };
      const walk = (body: ScriptStatement[], outer: Scope): boolean => {
        const scope = new Map(outer);
        for (const statement of body) {
          if (statement.kind === 'if') {
            visit(statement.condition, scope);
            const yesReturns = walk(statement.yes, scope), noReturns = walk(statement.no, scope);
            if (yesReturns && noReturns) return true;
          } else {
            if (statement.expression) visit(statement.expression, scope);
            if (statement.kind === 'return') return true;
            if (statement.kind === 'const') scope.set(statement.name, origins(statement.expression, scope));
          }
        }
        return false;
      };
      walk(program.body, new Map(program.inputs.filter(input => input.type === 'component').map(input => [input.id, [input.id]])));
      result = new Set([...written].filter(input => !uncertain.has(input)));
    } catch {
      result = noTextInputs;
    }
    cached = { source: script.source, inputs: result };
    textInputs.set(script, cached);
  }
  const { inputs } = cached;
  return inputs.size ? new Set(graph.exposedInputs.filter(pin => pin.dataType === 'component' && inputs.has(pin.id)).map(pin => pin.id)) : noTextInputs;
}
