import * as path from 'node:path';
import { Project } from './project';

const root = path.resolve('/project');

/**
 * Usages of the name at `|` in the stylesheet, as `file: text` with the text around the name's start and end.
 */
function usages(files: Record<string, string>, styleFile: string): string[] | undefined {
  const project = new Project();
  let offset = -1;
  for (const [file, text] of Object.entries(files)) {
    if (file === styleFile) {
      offset = text.indexOf('|');
    }
    project.set(path.join(root, file), file === styleFile ? text.replace('|', '') : text);
  }
  const result = project.selectorUsages(path.join(root, styleFile), offset);
  return result?.usages.map(({ file, start, end }) => {
    const text = project.text(file);
    const line = text.slice(0, start).split('\n').length;
    return `${path.relative(root, file).replaceAll('\\', '/')}:${line} ${text.slice(start, end)}`;
  });
}

const component = (name: string, extra = ''): string => {
  return `@Component({ selector: 'app-${name}', templateUrl: './${name}.html', styleUrl: './${name}.scss', ${extra} })\nclass X {}`;
};

const app = {
  'a.ts': component('a'),
  'a.html': '<div class="card">\n  <app-b class="card compact" />\n</div>',
  'b.ts': component('b', `host: { class: 'b-root', '[class.compact]': 'isCompact()' }`),
  'b.html': '<p class="card compact"></p>',
  'index.html': '<!doctype html><html><body class="card"></body></html>',
};

describe('selector usages by stylesheet', () => {
  it('stays inside the template of the component that owns the stylesheet', () => {
    expect(usages({ ...app, 'a.scss': '.ca|rd {}' }, 'a.scss')).toEqual(['a.html:1 card', 'a.html:2 card']);
  });

  it('looks everywhere from a global stylesheet and its partials', () => {
    const all = ['a.html:1 card', 'a.html:2 card', 'b.html:1 card', 'index.html:1 card'];
    expect(usages({ ...app, 'styles.scss': '.ca|rd {}' }, 'styles.scss')).toEqual(all);
    expect(usages({ ...app, 'styles.scss': '@use "ui/card";', 'ui/_card.scss': '.ca|rd {}' }, 'ui/_card.scss')).toEqual(all);
  });

  it('covers every component that loads a shared partial', () => {
    const files = { ...app, 'a.scss': '@use "./shared";', '_shared.scss': '.ca|rd {}' };
    expect(usages(files, '_shared.scss')).toEqual(['a.html:1 card', 'a.html:2 card']);
    expect(usages({ ...files, 'b.scss': '@import "x", "shared";' }, '_shared.scss')).toHaveLength(3);
    expect(usages({ ...files, 'styles.scss': '@use "shared";' }, '_shared.scss')).toHaveLength(4);
    expect(usages({ ...files, 'styles.scss': '// @use "shared";' }, '_shared.scss')).toHaveLength(2);
  });

  it('finds partials through include paths and index files', () => {
    const files = { ...app, 'a.scss': '@use "index" as *;', 'styles/abstracts/_index.scss': '@forward "x";' };
    expect(usages({ ...files, 'styles/abstracts/_x.scss': '.ca|rd {}' }, 'styles/abstracts/_x.scss')).toHaveLength(2);
  });

  it('treats a component without encapsulation as global', () => {
    const files = { ...app, 'a.ts': component('a', 'encapsulation: ViewEncapsulation.None'), 'a.scss': '.ca|rd {}' };
    expect(usages(files, 'a.scss')).toHaveLength(4);
  });
});

describe('encapsulation inside a component stylesheet', () => {
  const inA = (scss: string): string[] | undefined => usages({ ...app, 'a.scss': scss }, 'a.scss');
  const inB = (scss: string): string[] | undefined => usages({ ...app, 'b.scss': scss }, 'b.scss');

  it('looks for :host classes on the host element', () => {
    const host = ['a.html:2 compact', 'b.ts:1 compact'];
    expect(inB(':host(.com|pact) {}')).toEqual(host);
    expect(inB(':host.com|pact {}')).toEqual(host);
    expect(inB(':host { &.com|pact {} }')).toEqual(host);
    expect(inB(':host { .com|pact {} }')).toEqual(['b.html:1 compact']);
    expect(inB(':host(.compact) .com|pact {}')).toEqual(['b.html:1 compact']);
  });

  it('looks everywhere after ::ng-deep and in :host-context', () => {
    expect(inA('::ng-deep .ca|rd {}')).toHaveLength(4);
    expect(inA('.x { ::ng-deep { .ca|rd {} } }')).toHaveLength(4);
    expect(inA(':host-context(.ca|rd) .x {}')).toHaveLength(4);
    expect(inA('.ca|rd ::ng-deep .x {}')).toHaveLength(2);
  });

  it('finds classes a child component sets on its own host', () => {
    expect(inA('.b-ro|ot {}')).toEqual(['b.ts:1 b-root']);
    expect(inB('.b-ro|ot {}')).toEqual([]);
  });
});

describe('selector syntax', () => {
  const names = '<i class="a a-x b-x c" id="a"></i><button></button>';
  const find = (scss: string): string[] | undefined => {
    return usages({ 'i.html': names, 'styles.scss': scss }, 'styles.scss')?.map(usage => usage.split(' ')[1]);
  };

  it('tells classes, ids and elements apart', () => {
    expect(find('.|a {}')).toEqual(['a']);
    expect(find('|.a {}')).toEqual(['a']);
    expect(find('#a| {}')).toEqual(['a']);
    expect(find('but|ton:hover {}')).toEqual(['button']);
    expect(find('.x .a, .y > .c|:not(.a) {}')).toEqual(['c']);
    expect(find('.x:not(.a, .c|) {}')).toEqual(['c']);
  });

  it('resolves names built with &', () => {
    expect(find('.a { &-|x {} }')).toEqual(['a-x']);
    expect(find('.a, .b { &-|x {} }')).toEqual(['a-x', 'b-x']);
    expect(find('.q .a { @media print { color: red; &-|x {} } }')).toEqual(['a-x']);
    expect(find('.a { @at-root #{&}-|x {} }')).toEqual(['a-x']);
    expect(find('.a { &-x { &.|c {} } }')).toEqual(['c']);
  });

  it('gives nothing outside a selector', () => {
    expect(find('.a { col|or: red; }')).toBeUndefined();
    expect(find('.a { color: re|d }')).toBeUndefined();
    expect(find('// .a|\n.c {}')).toBeUndefined();
    expect(find('@media scr|een {}')).toBeUndefined();
    expect(find('.a:ho|ver {}')).toBeUndefined();
    expect(find('.a-#{$x|} {}')).toBeUndefined();
    expect(find('@keyframes k { 0.5|% {} }')).toBeUndefined();
  });

  it('is not misled by comments, strings, urls and interpolation', () => {
    expect(find('/* { */ .q { background: url(http://x/{); content: "}"; #{$p}: 1; } // {\n.|c {}')).toEqual(['c']);
  });
});

describe('ways to write a class', () => {
  const find = (html: string, name = 'x'): string[] | undefined => {
    return usages({ 'i.html': html, 'styles.css': `.${name}| {}` }, 'styles.css')?.map(usage => usage.split(' ')[1]);
  };

  it('reads bindings', () => {
    expect(find('<i [class.x]="y"></i>')).toEqual(['x']);
    expect(find(`<i [class]="a ? 'x' : 'y x'"></i>`)).toEqual(['x', 'x']);
    expect(find('<i [class]="`y ${a ? \'x\' : \'\'}`"></i>')).toEqual(['x']);
    expect(find(`<i [ngClass]="{ x: a, 'y x': b }"></i>`)).toEqual(['x', 'x']);
    expect(find(`<i class="y {{ a ? 'x' : '' }}"></i>`)).toEqual(['x']);
    expect(find('<i routerLinkActive="x" panelClass="x"></i>')).toEqual(['x', 'x']);
    expect(find('@if (a) {\n  <ng-container>\r\n<i class="y\r\n x"></i></ng-container>\n}')).toEqual(['x']);
  });

  it('leaves out strings that are not class names', () => {
    expect(find(`<i [class]="a === 'x' ? 'y' : 'z'" title="x" [ngClass]="{ y: a.has('x') }"></i>`)).toEqual([]);
  });

  it('matches a computed name by its fixed start', () => {
    expect(find('<i class="btn-{{ size }}"></i>', 'btn-small')).toEqual(['btn-']);
    expect(find(`<i [class]="'btn-' + size"></i>`, 'btn-small')).toEqual(['btn-']);
    expect(find('<i class="btn-{{ size }}"></i>', 'btn')).toEqual([]);
  });

  it('reads inline templates at their place in the file', () => {
    const ts = '@Component({ selector: "x", template: `\n  <i class="x"></i>` })\nclass X {}';
    expect(usages({ 'x.ts': ts, 'styles.css': '.x| {}' }, 'styles.css')).toEqual(['x.ts:2 x']);
  });

  it('reads the DOM API and host bindings', () => {
    const ts = `@Directive({ selector: 'x' })\nclass X {\n@HostBinding('class.x') a;\nf() { el.classList.toggle('x', on); set.add('x'); }\n}`;
    expect(usages({ 'x.ts': ts, 'styles.css': '.x| {}' }, 'styles.css')).toEqual(['x.ts:3 x', 'x.ts:4 x']);
  });

  it('falls back to other strings only when nothing else uses the class', () => {
    const ts = `open({ panelClass: ['x', \`noty-\${type}\`] });\nif (a === 'x') {}`;
    expect(usages({ 'x.ts': ts, 'styles.css': '.x| {}' }, 'styles.css')).toEqual(['x.ts:1 x']);
    expect(usages({ 'x.ts': ts, 'styles.css': '.noty-ok| {}' }, 'styles.css')).toEqual(['x.ts:1 noty-']);
    expect(usages({ 'x.ts': ts, 'i.html': '<i class="x">', 'styles.css': '.x| {}' }, 'styles.css')).toEqual(['i.html:1 x']);
  });

  it('falls back to the element a library class is named after', () => {
    expect(find('<mat-icon></mat-icon>', 'mat-icon')).toEqual(['mat-icon']);
    expect(find('<mat-icon></mat-icon><i class="mat-icon"></i>', 'mat-icon')).toEqual(['mat-icon']);
    expect(find('<table></table>', 'table')).toEqual([]);
  });
});

it('follows edits', () => {
  const project = new Project();
  const [ts, html, scss] = ['a.ts', 'a.html', 'a.scss'].map(file => path.join(root, file));
  project.set(ts, component('a'));
  project.set(html, '<i class="x"></i>');
  project.set(scss, '.x {}');
  expect(project.selectorUsages(scss, 1)?.usages).toHaveLength(1);
  project.set(html, '<i class="x x"></i>');
  expect(project.selectorUsages(scss, 1)?.usages).toHaveLength(2);
  project.delete(html);
  expect(project.selectorUsages(scss, 1)?.usages).toEqual([]);
});
