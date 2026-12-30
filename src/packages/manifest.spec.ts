import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { findManifest, packageNameAt } from './manifest';

describe('packageNameAt', () => {
  /** The name at `|`, with the text its offsets cover. */
  const at = (text: string): string[] | undefined => {
    const source = text.replace('|', '');
    const found = packageNameAt(source, text.indexOf('|'));
    return found && [found.name, source.slice(found.start, found.end)];
  };

  it('finds the names in every kind of dependencies', () => {
    for (const section of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      expect(at(`{ "name": "x", "${section}": { "a": "1", "@s/|b": "^2.0.0" } }`)).toEqual(['@s/b', '@s/b']);
    }
    expect(at('{ "peerDependenciesMeta": { "|a": { "optional": true } } }')).toEqual(['a', 'a']);
    expect(at('{ "dependencies": { "a|": "1" } }')).toEqual(['a', 'a']);
  });

  it('finds nothing in versions, other keys and other files', () => {
    for (const text of [
      '{ "dependencies": { "a": "^|1.0.0" } }',
      '{ "depen|dencies": { "a": "1" } }',
      '{ "scripts": { "bu|ild": "tsc" } }',
      '{ "x": { "dependencies": { "|a": "1" } } }',
      '["|a"]',
      '|',
    ]) {
      expect(at(text), text).toBeUndefined();
    }
  });

  it('works while the file is being edited', () => {
    expect(at('{ "dependencies": { "|a": "1", "b": }')).toEqual(['a', 'a']);
  });
});

describe('findManifest', () => {
  let root: string;
  const add = (...parts: string[]): string => {
    const file = path.join(root, ...parts, 'package.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{}');
    return file;
  };

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'comet-packages-')));
  });

  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('takes the nearest installed version, up to the root of a monorepo', async () => {
    const hoisted = add('node_modules/@s/a');
    const nested = add('apps/web/node_modules/@s/a');
    expect(await findManifest(path.join(root, 'apps/web'), '@s/a')).toBe(nested);
    expect(await findManifest(path.join(root, 'apps/api'), '@s/a')).toBe(hoisted);
    expect(await findManifest(root, 'not-installed-anywhere')).toBeUndefined();
  });

  it('goes on from the package.json of a package', async () => {
    const b = add('node_modules/b');
    const a = add('node_modules/a');
    expect(await findManifest(path.dirname(a), 'b')).toBe(b);
  });

  it('opens the source of a linked workspace package', async () => {
    const source = add('libs/ui');
    fs.mkdirSync(path.join(root, 'node_modules'));
    fs.symlinkSync(path.dirname(source), path.join(root, 'node_modules/ui'), 'junction');
    expect(await findManifest(root, 'ui')).toBe(source);
  });
});
