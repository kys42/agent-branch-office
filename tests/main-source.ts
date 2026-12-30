import { readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

/**
 * Pieces of desktop/main.ts run as they are written there, with stand-ins for what they use:
 * main.ts itself starts the app when it is loaded, so what it does with the modules it wires
 * together is tested on its own source. A name it uses that the test does not give is an error.
 */
const file = path.join(import.meta.dirname, '..', 'desktop', 'main.ts');
const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);

function first<T>(look: (node: ts.Node) => T | undefined): T | undefined {
  const visit = (node: ts.Node): T | undefined => look(node) ?? ts.forEachChild(node, visit);
  return visit(source);
}

function run(code: string, uses: Record<string, unknown>) {
  const js = ts.transpile(`const it = ${code};`, {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
  });
  return new Function(...Object.keys(uses), `${js}\nreturn it;`)(...Object.values(uses));
}

/** What `ipcMain.handle(channel, …)` was given in main.ts. */
export function mainHandler(channel: string, uses: Record<string, unknown>) {
  const found = first((node) =>
    ts.isCallExpression(node) &&
    node.expression.getText() === 'ipcMain.handle' &&
    ts.isStringLiteral(node.arguments[0]) &&
    node.arguments[0].text === channel
      ? node.arguments[1].getText()
      : undefined,
  );
  if (!found) throw new Error(`main.ts handles no ${channel}`);
  return run(found, uses) as (event: unknown, ...args: unknown[]) => Promise<unknown>;
}

/** The option `name` of what `callee` is given in main.ts (`builtinListing({ widthsResetAt })`). */
export function mainOption(callee: string, name: string, uses: Record<string, unknown>) {
  const found = first((node) => {
    if (!ts.isCallExpression(node) && !ts.isNewExpression(node)) return undefined;
    if (node.expression.getText() !== callee) return undefined;
    const given = node.arguments?.[0];
    if (!given || !ts.isObjectLiteralExpression(given)) return undefined;
    const option = given.properties.find((p) => p.name?.getText() === name);
    return option && ts.isPropertyAssignment(option) ? option.initializer.getText() : undefined;
  });
  if (!found) throw new Error(`main.ts gives ${callee} no ${name}`);
  return run(`(${found})`, uses) as (...args: unknown[]) => unknown;
}

/** What main.ts sets the variable `name` to, once it is running (`builtinPrefsChanged = …`). */
export function mainAssigned(name: string, uses: Record<string, unknown>) {
  const found = first((node) =>
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    node.left.getText() === name
      ? node.right.getText()
      : undefined,
  );
  if (!found) throw new Error(`main.ts never sets ${name}`);
  return run(`(${found})`, uses) as (...args: unknown[]) => unknown;
}

/** A function declared in main.ts. */
export function mainFunction(name: string, uses: Record<string, unknown>) {
  const found = first((node) =>
    ts.isFunctionDeclaration(node) && node.name?.text === name ? node.getText() : undefined,
  );
  if (!found) throw new Error(`main.ts has no function ${name}`);
  return run(`(${found})`, uses) as (...args: unknown[]) => unknown;
}

/**
 * Functions declared in main.ts together, over the variables they share there (`state`, which
 * `read` tells as they are now), with the handler of `channel` when given.
 */
export function mainTogether(
  names: string[],
  state: Record<string, unknown>,
  uses: Record<string, unknown>,
  channel?: string,
) {
  const parts = names.map((name) => {
    const found = first((node) =>
      ts.isFunctionDeclaration(node) && node.name?.text === name ? node.getText() : undefined,
    );
    if (!found) throw new Error(`main.ts has no function ${name}`);
    return found;
  });
  const handler = first((node) =>
    ts.isCallExpression(node) &&
    node.expression.getText() === 'ipcMain.handle' &&
    ts.isStringLiteral(node.arguments[0]) &&
    node.arguments[0].text === channel
      ? node.arguments[1].getText()
      : undefined,
  );
  const vars = Object.keys(state);
  return run(
    `(() => {
      ${vars.map((v) => `let ${v} = state.${v};`).join('\n')}
      ${parts.join('\n')}
      return { ${names.join(', ')}, handler: ${handler ?? 'undefined'},
        read: () => ({ ${vars.join(', ')} }) };
    })()`,
    { ...uses, state },
  ) as unknown as Record<string, (...args: any[]) => any>;
}
