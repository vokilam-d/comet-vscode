import * as path from 'node:path';
import * as vscode from 'vscode';
import { setting } from '../settings';
import { toHex } from './color';
import type { Origin, Variable } from './project';
import { mayHoldNames, projectOf } from './projects';
import type { Projects } from './projects';
import { rangeOf, rulesMarkdown } from './render';

const MAX_DECLARATIONS = 5;
const MAX_RULES = 3;
const MAX_RULE_LINES = 20;
const SORT_KEYS: Record<Origin, string> = { component: '0', global: '1', package: '2' };

/** Completes the classes and ids of a template or of `host` metadata, with the rules they have. */
export function nameCompletions(projects: Projects): vscode.CompletionItemProvider {
  const rules = new WeakMap<vscode.CompletionItem, () => vscode.MarkdownString>();
  return {
    provideCompletionItems: async (document, position) => {
      const offset = document.offsetAt(position);
      if (!setting(document, 'classNames.completion', true)
        || !mayHoldNames(document)
        || !projectOf(document).takesNameAt(document.fileName, offset)) {
        return [];
      }
      const project = await projects.of(document);
      const result = project?.nameSuggestions(document.fileName, offset);
      if (!project || !result) {
        return [];
      }
      const replacing = rangeOf(document, result);
      const range = { inserting: replacing.with({ end: position }), replacing };
      return result.suggestions.map(suggestion => {
        const description = path.basename(suggestion.rules[0].file);
        const item = new vscode.CompletionItem({ label: suggestion.name, description });
        item.kind = result.kind === 'class' ? vscode.CompletionItemKind.Class : vscode.CompletionItemKind.Value;
        item.range = range;
        item.sortText = `${SORT_KEYS[suggestion.origin]}${suggestion.name}`;
        rules.set(item, () => rulesMarkdown(project, suggestion.rules, MAX_RULES, MAX_RULE_LINES));
        return item;
      });
    },
    resolveCompletionItem: item => {
      item.documentation = rules.get(item)?.();
      return item;
    },
  };
}

export async function variableCompletions(
  projects: Projects,
  document: vscode.TextDocument,
  position: vscode.Position,
): Promise<vscode.CompletionItem[]> {
  if (!setting(document, 'cssVariables.completion', true)) {
    return [];
  }
  const from = new vscode.Position(Math.max(0, position.line - 20), 0);
  const before = document.getText(new vscode.Range(from, position));
  const typed = /(\bvar\(\s*|(?<![\w-]))(-[\w-]*)?$/.exec(before.slice(before.search(/[^;{}]*$/)));
  const inVar = typed?.[1].startsWith('var(') ?? false;
  const value = /:[^;{}]*$/.test(before);
  // Outside `var()` only a value that already starts with `--` can mean a variable.
  if (!typed || !(inVar || (value && typed[2]?.startsWith('--')))) {
    return [];
  }
  const project = await projects.of(document);
  if (!project) {
    return [];
  }
  const start = position.translate(0, -(typed[2]?.length ?? 0));
  const after = /^[\w-]*/.exec(document.lineAt(position).text.slice(position.character))![0].length;
  const range = {
    inserting: new vscode.Range(start, position),
    replacing: new vscode.Range(start, position.translate(0, after)),
  };
  // VS Code's own CSS support completes the variables declared in this file.
  const own = project.declaredVariables(document.fileName);
  return [...project.allVariables().values()].filter(variable => !own.has(variable.name)).map(variable => {
    const item = new vscode.CompletionItem(variable.name);
    item.kind = variable.color ? vscode.CompletionItemKind.Color : vscode.CompletionItemKind.Variable;
    item.insertText = inVar ? variable.name : `var(${variable.name})`;
    item.range = range;
    // Above VS Code's own entries, which repeat the variables this file already uses, without a value or a color.
    item.sortText = ` ${variable.name}`;
    item.detail = variable.value;
    item.documentation = variableDocumentation(document, variable);
    return item;
  });
}

/** Starts with the color in hex, which is where the suggestion list takes its color preview from. */
function variableDocumentation(document: vscode.TextDocument, variable: Variable): vscode.MarkdownString {
  const relative = (file: string): string => vscode.workspace.asRelativePath(file, false);
  const lines = variable.declarations.slice(0, MAX_DECLARATIONS).map(item => {
    const place = item.file === document.fileName ? path.basename(item.file) : relative(item.file);
    return `\`${item.value}\` in ${item.selector ? `\`${item.selector}\`, ` : ''}${place}`;
  });
  lines.push(...variable.setIn.map(file => `set in ${relative(file)}`));
  const color = variable.color ? `${toHex(variable.color)}\n\n` : '';
  return new vscode.MarkdownString(color + lines.join('\n\n'));
}
