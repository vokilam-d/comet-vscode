import * as vscode from 'vscode';
import { defaultConfig } from './format/config';
import type { FormatConfig } from './format/config';

/** The value of `comet.<name>` for the document; `package.json` declares the same default. */
export function setting<T>(document: vscode.ConfigurationScope, name: string, fallback: T): T {
  return vscode.workspace.getConfiguration('comet', document).get<T>(name, fallback);
}

/** The formatter options that are set in VS Code; one left at its default gives way to the repository's files. */
export function formatSettings(document: vscode.TextDocument): Partial<FormatConfig> {
  const configuration = vscode.workspace.getConfiguration('comet.format', document);
  const options = Object.keys(defaultConfig).map(name => {
    const { workspaceFolderValue, workspaceValue, globalValue } = configuration.inspect(name) ?? {};
    return [name, workspaceFolderValue ?? workspaceValue ?? globalValue];
  });
  return Object.fromEntries(options.filter(([, value]) => value !== undefined && value !== null));
}
