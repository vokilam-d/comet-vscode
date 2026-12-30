import * as path from 'node:path';
import * as vscode from 'vscode';
import type { MatchedRule, Project, Usage } from './project';
import { ruleText } from './selector';

export function rangeOf(document: vscode.TextDocument, { start, end }: { start: number; end: number }): vscode.Range {
  return new vscode.Range(document.positionAt(start), document.positionAt(end));
}

export function links(project: Project, places: Usage[], originSelectionRange: vscode.Range): vscode.LocationLink[] {
  return locations(project, places).map(({ uri, range }) => {
    return { originSelectionRange, targetUri: uri, targetRange: range, targetSelectionRange: range };
  });
}

export function locations(project: Project, places: Usage[]): vscode.Location[] {
  const lineStarts = new Map<string, number[]>();
  const position = (file: string, offset: number): vscode.Position => {
    let starts = lineStarts.get(file);
    if (!starts) {
      starts = [0, ...Array.from(project.text(file).matchAll(/\r\n?|\n/g), match => match.index + match[0].length)];
      lineStarts.set(file, starts);
    }
    const line = starts.findLastIndex(start => start <= offset);
    return new vscode.Position(line, offset - starts[line]);
  };
  return places.map(({ file, start, end }) => {
    return new vscode.Location(vscode.Uri.file(file), new vscode.Range(position(file, start), position(file, end)));
  });
}

/** The rules in full, each under a link to its place. */
export function rulesMarkdown(
  project: Project,
  rules: MatchedRule[],
  maxRules: number,
  maxLines: number,
): vscode.MarkdownString {
  const hover = new vscode.MarkdownString();
  const shown = rules.slice(0, maxRules);
  for (const [i, { uri, range }] of locations(project, shown).entries()) {
    const line = range.start.line + 1;
    hover.appendMarkdown(`[${path.basename(uri.fsPath)}:${line}](${uri.with({ fragment: `L${line}` })})\n`);
    const text = ruleText(project.text(shown[i].file), shown[i].rule, maxLines);
    hover.appendCodeblock(text, path.extname(uri.fsPath).slice(1));
  }
  if (rules.length > shown.length) {
    hover.appendMarkdown(`\n…and ${rules.length - shown.length} more: go to definition to see all`);
  }
  return hover;
}
