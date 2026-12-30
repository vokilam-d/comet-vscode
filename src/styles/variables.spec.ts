import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { parseColor, toHex } from './color';
import { loadLibraries } from './libraries';
import { Project } from './project';

const root = path.resolve('/project');

function project(files: Record<string, string>): Project {
  const result = new Project();
  Object.entries(files).forEach(([file, text]) => result.set(path.join(root, file), text));
  return result;
}

function value(files: Record<string, string>, name: string): string | undefined {
  return project(files).allVariables().get(name)?.value;
}

describe('variables', () => {
  it('reads declarations and leaves uses alone', () => {
    const files = { 'a.scss': ':root { --a: #fff; --b:var(--c, 1px) } // --d: 1;\n.x { color: var(--e); }' };
    expect([...project(files).allVariables().keys()]).toEqual(['--a', '--b']);
    expect(value(files, '--b')).toBe('1px');
  });

  it('reads Sass maps, @property and multi-line values', () => {
    const files = {
      'a.scss': '$theme: (\n  --a: rgb(1, 2, 3),\n  --b: white\n);\n@property --c { syntax: "*"; initial-value: red; }\n'
        + ':root {\n  --d: 0 0 1px red,\n    0 0 2px blue;\n}',
    };
    expect(value(files, '--a')).toBe('rgb(1, 2, 3)');
    expect(value(files, '--b')).toBe('white');
    expect(value(files, '--c')).toBe('red');
    expect(value(files, '--d')).toBe('0 0 1px red, 0 0 2px blue');
  });

  it('follows CSS and Sass variables across files', () => {
    const files = {
      'a.scss': ':root { --a: var(--b); --loop: var(--loop); }',
      'b.scss': ':root { --b: #{v.$dark}; }',
      '_v.scss': '$dark: $black !default;\n$black: #000;',
    };
    expect(value(files, '--a')).toBe('#000');
    expect(value(files, '--loop')).toBe('var(--loop)');
  });

  it('takes the value on the page root before the others', () => {
    expect(value({ 'a.scss': '.dark { --a: black; }', 'b.scss': ':root { --a: white; }' }, '--a')).toBe('white');
  });

  it('knows the ones that only code sets', () => {
    const variable = project({ 'a.ts': `host: { '[style.--w]': 'w()' }; el.style.setProperty('--h', h);` }).allVariables();
    expect([variable.get('--w')?.setIn.length, variable.get('--h')?.value]).toEqual([1, undefined]);
  });

  it('finds the colors of uses, with the file\'s own value first', () => {
    const files = { 'a.scss': '.x { --a: red; color: var(--a); top: var(--n); left: var( --b ); }', 'b.scss': ':root { --a: blue; --b: lime; --n: 1px; }' };
    const colors = project(files).variableColors(path.join(root, 'a.scss'));
    expect(colors.map(item => [files['a.scss'].slice(item.start, item.end), toHex(item.color)]))
      .toEqual([['--a', '#ff0000'], ['--b', '#00ff00']]);
  });
});

describe('variable navigation', () => {
  const files = {
    'a.scss': '.dark { --a: blue; }\n:root { --a: red; --b: var(--a); } // var(--a)',
    'b.scss': '.x { color: var( --a, var(--b)); }',
    'c.html': '<i style="top: var(--a)" [style.--a]="x" title="--a"></i>',
    'd.ts': `const NAME = '--a'; run('--ab');`,
  };
  const all = project(files);
  const place = ({ file, start, end }: { file: string; start: number; end: number }): string => {
    const text = all.text(file);
    return `${path.basename(file)}:${text.slice(0, start).split('\n').length} ${text.slice(start, end)}`;
  };
  const at = (file: keyof typeof files, text: string): unknown => {
    const variable = all.variableAt(path.join(root, file), files[file].indexOf(text) + 2);
    return variable && [variable.name, variable.declared];
  };

  it('knows a use from a declaration', () => {
    expect(at('a.scss', '--a: red')).toEqual(['--a', true]);
    expect(at('a.scss', '--a);')).toEqual(['--a', false]);
    expect(at('b.scss', '--b')).toEqual(['--b', false]);
    expect(at('c.html', '--a]')).toEqual(['--a', false]);
    expect(at('d.ts', '--a')).toEqual(['--a', false]);
    expect(at('d.ts', 'NAME')).toBeUndefined();
  });

  it('goes to every declaration, the one on the page root first', () => {
    expect(all.variableDeclarations('--a').map(place)).toEqual(['a.scss:2 --a', 'a.scss:1 --a']);
    expect(all.variableDeclarations('--none')).toEqual([]);
  });

  it('finds the uses in stylesheets, templates and scripts', () => {
    expect(all.variableReferences('--a').map(place))
      .toEqual(['a.scss:2 --a', 'b.scss:1 --a', 'c.html:1 --a', 'c.html:1 --a', 'c.html:1 --a', 'd.ts:1 --a']);
  });
});

describe('colors', () => {
  it.each([
    ['#abc', '#aabbcc'],
    ['#11223380', '#112233'],
    ['White', '#ffffff'],
    ['rgb(255, 0, 50%)', '#ff0080'],
    ['rgba(1 2 3 / 50%)', '#010203'],
    ['hsl(120, 100%, 25%)', '#008000'],
    ['hsl(0.5turn 100% 50%)', '#00ffff'],
    ['oklch(62.8% 0.2577 29.23)', '#ff0000'],
    ['oklch(38% 0.189 293.745)', '#4d179a'],
  ])('reads %s', (text, hex) => {
    expect(toHex(parseColor(text)!)).toBe(hex);
  });

  it('reads alpha', () => {
    expect(parseColor('rgb(0 0 0 / 25%)')?.alpha).toBe(0.25);
    expect(parseColor('transparent')?.alpha).toBe(0);
  });

  it.each(['1px', 'var(--a)', 'rgb(var(--a), 0.5)', '#12345', 'constructor', 'rgb(from red r g b)', '0 0 1px red'])('refuses %s', text => {
    expect(parseColor(text)).toBeUndefined();
  });
});

describe('package stylesheets', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'comet-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true });
  });

  it('follows the imports of a package', async () => {
    const write = (file: string, text: string): void => {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), text);
    };
    write('node_modules/@x/lib/theme.scss', '@import "parts/colors"; @use "@y/base";');
    write('node_modules/@x/lib/parts/_colors.scss', ':root { --lib: #123456; } @import "../theme";');
    write('node_modules/@y/base/_index.scss', ':root { --base: 1px; }');
    write('node_modules/@x/lib/unused.scss', ':root { --unused: 1px; }');

    const app = new Project();
    const styles = path.join(dir, 'app', 'src', 'styles.scss');
    app.set(styles, '@use "sass:color"; @import "@x/lib/theme"; .a { color: var(--lib); }');
    app.setLibraries(await loadLibraries(dir, app.packageImports()), { variables: () => true, names: () => false });
    expect([...app.allVariables().keys()].sort()).toEqual(['--base', '--lib']);
    expect(app.variableColors(styles)).toHaveLength(1);
  });
});
