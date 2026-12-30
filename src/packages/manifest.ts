import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import ts from 'typescript';

export interface PackageName {
  name: string;
  /** Offsets of the name, without its quotes. */
  start: number;
  end: number;
}

/** The objects of a `package.json` whose keys are package names. */
const DEPENDENCIES = new Set([
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'peerDependenciesMeta',
  'optionalDependencies',
]);

/** The dependency whose name is at `offset` of a `package.json`. */
export function packageNameAt(text: string, offset: number): PackageName | undefined {
  const sf = ts.parseJsonText('package.json', text);
  const manifest = sf.statements[0]?.expression;
  if (!manifest || !ts.isObjectLiteralExpression(manifest)) {
    return undefined;
  }
  for (const section of manifest.properties) {
    if (!ts.isPropertyAssignment(section) || !ts.isStringLiteral(section.name) || !DEPENDENCIES.has(section.name.text)
      || !ts.isObjectLiteralExpression(section.initializer)) {
      continue;
    }
    for (const { name } of section.initializer.properties) {
      if (name && ts.isStringLiteral(name) && offset >= name.getStart(sf) && offset <= name.end) {
        return { name: name.text, start: name.getStart(sf) + 1, end: name.end - 1 };
      }
    }
  }
  return undefined;
}

/**
 * The `package.json` of the package as Node finds it from `folder`: in the nearest `node_modules` that has it. Links
 * are followed, so a package of the same workspace opens where its source is.
 */
export async function findManifest(folder: string, name: string): Promise<string | undefined> {
  for (let dir = folder; ; dir = path.dirname(dir)) {
    try {
      return await fs.realpath(path.join(dir, 'node_modules', name, 'package.json'));
    } catch {
      // Not installed here; it can be further up.
    }
    if (path.dirname(dir) === dir) {
      return undefined;
    }
  }
}
