import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { importSpecifiers } from './project';
import type { StyleImport } from './project';

const MAX_FILES = 500;

/** Reads the package stylesheets behind `imports` and everything they load in turn, by absolute path. */
export async function loadLibraries(root: string, imports: StyleImport[]): Promise<Map<string, string>> {
  const libraries = new Map<string, string>();
  const queue = [...imports];
  const seen = new Set<string>();
  // The queue grows while it is read; the limit keeps a package that forwards everything from being read whole.
  for (const { file, specifier } of queue) {
    const key = `${path.dirname(file)}|${specifier}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const found = await readFirst(candidates(root, file, specifier));
    if (!found || libraries.has(found.file)) {
      continue;
    }
    libraries.set(found.file, found.text);
    if (libraries.size === MAX_FILES) {
      break;
    }
    queue.push(...importSpecifiers(found.text).map(item => ({ file: found.file, specifier: item })));
  }
  return libraries;
}

/**
 * Whether the stylesheet is in one of the packages; a `*` in a name stands for any characters. A package's own
 * dependencies count as themselves, not as part of it.
 */
export function isInPackages(file: string, packages: string[]): boolean {
  const name = /.*\/node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(file.replaceAll('\\', '/'))?.[1];
  return !!name && packages.some(pattern => {
    const parts = pattern.split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
    return new RegExp(`^${parts.join('.*')}$`).test(name);
  });
}

/** Where Sass looks: beside the file, then in every `node_modules` up to the workspace folder. */
function candidates(root: string, file: string, specifier: string): string[] {
  const name = specifier.replace(/^~/, '');
  const bases = [path.resolve(path.dirname(file), name)];
  if (!name.startsWith('.')) {
    for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
      if (path.basename(dir) !== 'node_modules') {
        bases.push(path.join(dir, 'node_modules', name));
      }
      if (dir === root || path.dirname(dir) === dir) {
        break;
      }
    }
  }
  return bases.flatMap(base => {
    const partial = path.join(path.dirname(base), `_${path.basename(base)}`);
    return [
      ...(/\.(?:css|scss|less)$/.test(base) ? [base, partial] : []),
      `${base}.scss`,
      `${partial}.scss`,
      `${base}.css`,
      `${base}.less`,
      path.join(base, '_index.scss'),
      path.join(base, 'index.scss'),
    ];
  });
}

async function readFirst(files: string[]): Promise<{ file: string; text: string } | undefined> {
  for (const file of files) {
    try {
      return { file, text: await fs.readFile(file, 'utf8') };
    } catch {
      // Most candidates do not exist.
    }
  }
  return undefined;
}
