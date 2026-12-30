import * as path from 'node:path';
import { isInPackages } from './libraries';
import { Project } from './project';
import { parseStylesheet, ruleText } from './selector';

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

describe('classes on the same element', () => {
  const html = '<i class="btn active"></i><b class="tab active"></b><u class="active" [class]="more"></u>';
  const find = (scss: string, extra = {}): string[] | undefined => {
    return usages({ 'i.html': html, ...extra, 'styles.scss': scss }, 'styles.scss');
  };

  it('leaves out elements that cannot have the other classes', () => {
    expect(find('.act|ive {}')).toHaveLength(3);
    expect(find('.btn.act|ive {}')).toHaveLength(2);
    expect(find('.btn { &.act|ive {} }')).toHaveLength(2);
    expect(find('.btn .act|ive {}')).toHaveLength(3);
    expect(find('.active:not(.b|tn) {}')).toHaveLength(1);
  });

  it('ignores a class that a library or a script adds', () => {
    expect(find('.mat-button.act|ive {}')).toHaveLength(3);
    expect(find('.btn.act|ive {}', { 'x.ts': `el.classList.add('btn');` })).toHaveLength(3);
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

describe('rules of a class in a template', () => {
  /** The rules for the name at `|`, as `file: selector`. */
  function rules(files: Record<string, string>, from: string): string[] | undefined {
    const project = new Project();
    for (const [file, text] of Object.entries(files)) {
      project.set(path.join(root, file), file === from ? text.replace('|', '') : text);
    }
    return project.nameRules(path.join(root, from), files[from].indexOf('|'))?.rules.map(({ file, rule }) => {
      const selector = project.text(file).slice(rule.start, rule.bodyStart - 1).trim();
      return `${path.relative(root, file).replaceAll('\\', '/')}: ${selector}`;
    });
  }
  const styles = {
    'a.scss': '.card { &.active {} &-title {} }',
    'b.scss': '.card {} :host(.compact) {} .compact {} .b-root {}',
    'styles.scss': '.card, .x {} .card .title {} .y.active {} .b-root {}',
  };
  const find = (from: string, text: string): string[] | undefined => {
    return rules({ ...app, ...styles, 'y.html': '<i class="y"></i>', [from]: text }, from);
  };

  it('gives the component rules first, then the global ones', () => {
    expect(find('a.html', '<i class="c|ard"></i>')).toEqual(['a.scss: .card', 'styles.scss: .card, .x']);
    expect(find('b.html', '<i class="c|ard"></i>')).toEqual(['b.scss: .card', 'styles.scss: .card, .x']);
    expect(find('index.html', '<i class="c|ard"></i>')).toEqual(['styles.scss: .card, .x']);
  });

  it('reads every form of binding', () => {
    const active = ['a.scss: &.active'];
    expect(find('a.html', '<i class="card" [class.act|ive]="x"></i>')).toEqual(active);
    expect(find('a.html', `<i class="card" [ngClass]="{ 'act|ive': x }"></i>`)).toEqual(active);
    expect(find('a.html', '<i class="card-t|itle"></i>')).toEqual(['a.scss: &-title']);
    expect(find('a.html', '<i class="card" [cl|ass.active]="x"></i>')).toBeUndefined();
    expect(find('a.html', '<i| class="card"></i>')).toBeUndefined();
  });

  it('leaves out rules that need classes the element does not have', () => {
    expect(find('a.html', '<i class="act|ive"></i><i class="card y"></i>')).toEqual([]);
    expect(find('a.html', '<i class="y act|ive"></i><i class="card"></i>')).toEqual(['styles.scss: .y.active']);
  });

  it('follows the host element', () => {
    expect(find('a.html', '<app-b class="com|pact" />')).toEqual(['b.scss: :host(.compact)']);
    expect(find('b.html', '<i class="com|pact"></i>')).toEqual(['b.scss: .compact']);
    expect(find('b.ts', component('b', `host: { '[class.com|pact]': 'x' }`))).toEqual(['b.scss: :host(.compact)']);
    const host = rules({ ...app, ...styles, 'a.scss': '.b-root {}', 'b.ts': component('b', `host: { class: 'b-r|oot' }`) }, 'b.ts');
    expect(host).toEqual(['a.scss: .b-root', 'styles.scss: .b-root']);
  });

  it('shows a rule for another element only when no rule styles this one', () => {
    const files = { 'i.html': '<i class="ca|rd"></i>', 'styles.css': '.card .title {}' };
    expect(rules(files, 'i.html')).toEqual(['styles.css: .card .title']);
    expect(rules({ ...files, 'styles.css': '.card .title {} .card:hover {}' }, 'i.html')).toEqual(['styles.css: .card:hover']);
  });
});

describe('rule text', () => {
  const text = (source: string, selector: string, maxLines = 40): string => {
    const rule = parseStylesheet(source).rules.find(item => source.startsWith(selector, item.start))!;
    return ruleText(source, rule, maxLines);
  };

  it('keeps the rules around it', () => {
    const source = '.a {\r\n  color: red;\r\n  @media print {\r\n    &.b {\r\n      top: 0;\r\n    }\r\n  }\r\n}\r\n.c { left: 0; }';
    expect(text(source, '&.b')).toBe('.a {\n  @media print {\n    &.b {\n      top: 0;\n    }\n  }\n}');
    expect(text(source, '.c')).toBe('.c { left: 0; }');
  });

  it('cuts a long rule', () => {
    expect(text('.a {\n  b: 1;\n  c: 2;\n  d: 3;\n}', '.a', 3)).toBe('.a {\n  b: 1;\n  …\n}');
  });
});

describe('class and id suggestions', () => {
  const styles = {
    'a.scss': ':host(.wide) { .card { &-title {} &.open {} } } #main {}',
    'b.scss': '.b-only {} :host(.compact) {} ::ng-deep .deep {}',
    'styles.scss': '.btn { &-big {} } .card {} #page {}',
  };
  /** Suggestions at `|` in the file, own ones marked with `*`, and the text they replace. */
  const suggest = (file: string, text: string): { names: string[]; typed: string } | undefined => {
    const project = new Project();
    const files: Record<string, string> = { ...app, ...styles, [file]: text.replace('|', '') };
    for (const [name, content] of Object.entries(files)) {
      project.set(path.join(root, name), content);
    }
    const offset = text.indexOf('|');
    expect(project.takesNameAt(path.join(root, file), offset)).toBe(!!project.nameSuggestions(path.join(root, file), offset));
    const result = project.nameSuggestions(path.join(root, file), offset);
    return result && {
      names: result.suggestions.map(item => item.name + (item.origin === 'component' ? '*' : '')).sort(),
      typed: files[file].slice(result.start, result.end),
    };
  };
  const classes = ['btn', 'btn-big', 'card*', 'card-title*', 'deep', 'open*'];

  it('offers what the component and the global stylesheets have', () => {
    expect(suggest('a.html', '<p class="|"></p>')).toEqual({ names: classes, typed: '' });
    expect(suggest('a.html', '<p id="|"></p>')).toEqual({ names: ['main*', 'page'], typed: '' });
    expect(suggest('index.html', '<p class="|"></p>')?.names).toEqual(['btn', 'btn-big', 'card', 'deep']);
  });

  it('replaces the whole word around the cursor', () => {
    expect(suggest('a.html', '<p class="btn ca|rd x"></p>')).toEqual({ names: classes, typed: 'card' });
    expect(suggest('a.html', '<p class="btn |"></p>')?.typed).toBe('');
    expect(suggest('a.html', '<p class="btn-|{{ size }}"></p>')?.typed).toBe('btn-');
  });

  it('works in every kind of binding', () => {
    for (const attribute of [
      '[class.|]="on"',
      '[class.ca|]="on"',
      `[class]="on ? 'a' : '|'"`,
      `[ngClass]="{ '|': on }"`,
      `[ngClass]="['a', '|']"`,
      'routerLinkActive="|"',
      'panelClass="|"',
      `class="{{ on ? '|' : '' }}"`,
    ]) {
      expect(suggest('a.html', `<p ${attribute}></p>`)?.names, attribute).toEqual(classes);
    }
  });

  it('offers nothing outside a name', () => {
    for (const text of ['<p title="|"></p>', '<p>|</p>', '<p |></p>', `<p [class]="size === '|'"></p>`, '<p [class.a]="|"></p>']) {
      expect(suggest('a.html', text), text).toBeUndefined();
    }
    expect(suggest('a.ts', `${component('a')} const a = '|';`)).toBeUndefined();
  });

  it('works while the tag is not finished', () => {
    expect(suggest('a.html', '<div>\n  <p class="|"\n</div>')?.names).toEqual(classes);
  });

  it('offers the :host classes of a component on its element and in its host metadata', () => {
    expect(suggest('a.html', '<app-b class="|" />')?.names).toEqual([...classes.slice(0, 4), 'compact*', ...classes.slice(4)]);
    const host = component('b', `host: { class: '|' }`);
    expect(suggest('b.ts', host)?.names).toContain('compact*');
    expect(suggest('b.ts', component('b', `host: { '[class.|]': 'on' }`))?.names).toContain('compact*');
    expect(suggest('b.ts', host)?.names).not.toContain('b-only*');
  });

  it('works in an inline template', () => {
    const inline = `@Component({ selector: 'app-c', template: \`<p class="|"></p>\`, styleUrl: './b.scss' }) class C {}`;
    expect(suggest('c.ts', inline)?.names).toEqual(['b-only*', 'btn', 'btn-big', 'card', 'deep']);
  });

  it('gives the rules of a suggestion', () => {
    const project = new Project();
    for (const [name, content] of Object.entries({ ...app, ...styles, 'a.html': '<p class=""></p>' })) {
      project.set(path.join(root, name), content);
    }
    const card = project.nameSuggestions(path.join(root, 'a.html'), 10)?.suggestions.find(item => item.name === 'card');
    expect(card?.rules.map(rule => path.basename(rule.file))).toEqual(['a.scss', 'styles.scss']);
  });
});

describe('classes of packages', () => {
  const kit = path.join(root, 'node_modules/@ui/kit/kit.scss');
  const nested = path.join(root, 'node_modules/@ui/kit/node_modules/dep/dep.css');
  const project = new Project();
  const page = path.join(root, 'a.html');
  const files = { ...app, 'a.html': '<p class="kit-title card"></p>', 'a.scss': '.card {}', 'styles.scss': '.page {} .card {}' };
  for (const [name, content] of Object.entries(files)) {
    project.set(path.join(root, name), content);
  }
  const libraries = new Map([[kit, '.kit { &-title { --kit: red; } } .card {}'], [nested, '.dep {}']]);
  const use = (packages: string[], variables = true): void => project.setLibraries(libraries, {
    variables: () => variables,
    names: file => isInPackages(file, packages),
  });
  const names = (): string[] | undefined => {
    return project.nameSuggestions(page, 10)?.suggestions.map(item => `${item.name} ${item.origin}`).sort();
  };

  it('matches packages by name', () => {
    expect(isInPackages(kit, ['@ui/kit'])).toBe(true);
    expect(isInPackages(kit, ['@ui/*'])).toBe(true);
    expect(isInPackages(kit, ['@ui/k', 'kit', '@ui'])).toBe(false);
    expect(isInPackages(nested, ['@ui/*'])).toBe(false);
    expect(isInPackages(path.join(root, 'styles.scss'), ['*'])).toBe(false);
  });

  it('are suggested and have rules only for the packages asked for', () => {
    use([]);
    expect(names()).toEqual(['card component', 'page global']);
    expect(project.nameRules(page, 10)?.rules).toEqual([]);

    use(['@ui/*']);
    expect(names()).toEqual(['card component', 'kit package', 'kit-title package', 'page global']);
    expect(project.nameRules(page, 10)?.rules.map(rule => rule.file)).toEqual([kit]);
  });

  it('come after the rules of the project', () => {
    use(['@ui/*']);
    expect(project.nameRules(page, 20)?.rules.map(rule => path.basename(rule.file))).toEqual(['a.scss', 'styles.scss', 'kit.scss']);
  });

  it('do not depend on the variables of packages', () => {
    use(['@ui/*'], false);
    expect(project.allVariables().has('--kit')).toBe(false);
    expect(names()).toContain('kit package');
    use([]);
    expect(project.allVariables().has('--kit')).toBe(true);
  });
});
