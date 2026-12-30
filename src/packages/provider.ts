import * as path from 'node:path';
import * as vscode from 'vscode';
import { setting } from '../settings';
import { findManifest, packageNameAt } from './manifest';

const MANIFESTS: vscode.DocumentFilter = { language: 'json', scheme: 'file', pattern: '**/package.json' };

/** Go to definition from a dependency in `package.json` to the `package.json` of that package. */
export function registerPackages(): vscode.Disposable {
  return vscode.languages.registerDefinitionProvider(MANIFESTS, {
    provideDefinition: async (document, position): Promise<vscode.LocationLink[]> => {
      if (!setting(document, 'packageJson.goToDefinition', true)) {
        return [];
      }
      const found = packageNameAt(document.getText(), document.offsetAt(position));
      const manifest = found && await findManifest(path.dirname(document.fileName), found.name);
      if (!manifest) {
        return [];
      }
      return [{
        originSelectionRange: new vscode.Range(document.positionAt(found.start), document.positionAt(found.end)),
        targetUri: vscode.Uri.file(manifest),
        targetRange: new vscode.Range(0, 0, 0, 0),
      }];
    },
  });
}
