import * as path from 'node:path';
import { CssSelector, SelectorMatcher } from '@angular/compiler';
import { parseScript, scriptStrings } from './directive';
import type { Directive, ScriptFile } from './directive';
import { nameMatches } from './names';
import type { Name } from './names';
import { blankComments, selectorAt } from './selector';
import type { SelectorTarget } from './selector';
import { parseTemplate } from './template';
import type { TemplateElement } from './template';

export interface Usage {
  file: string;
  start: number;
  end: number;
}

export interface SelectorUsages {
  /** The selector name the usages belong to, as offsets in the stylesheet. */
  start: number;
  end: number;
  usages: Usage[];
}

interface Template {
  file: string;
  elements: TemplateElement[];
}

/** What is derived from several files; rebuilt after any of them changes. */
interface Links {
  directives: Directive[];
  /** Stylesheets by the stylesheets they load. */
  importers: Map<string, string[]>;
  matcher: SelectorMatcher<Directive>;
}

export const STYLE_FILE = /\.(?:css|scss|less)$/;

/** The templates, scripts and stylesheets of one workspace folder, keyed by absolute path. */
export class Project {
  private readonly texts = new Map<string, string>();
  private readonly templates = new Map<string, TemplateElement[]>();
  private readonly inlineTemplates = new WeakMap<Directive, TemplateElement[]>();
  private readonly scripts = new Map<string, ScriptFile>();
  private links: Links | undefined;

  set(file: string, text: string): void {
    this.delete(file);
    this.texts.set(file, text);
  }

  delete(file: string): void {
    this.texts.delete(file);
    this.templates.delete(file);
    this.scripts.delete(file);
    this.links = undefined;
  }

  text(file: string): string {
    return this.texts.get(file) ?? '';
  }

  /** Where the elements matched by the selector name at `offset` get that name. */
  selectorUsages(styleFile: string, offset: number): SelectorUsages | undefined {
    const hit = selectorAt(this.text(styleFile), offset);
    if (!hit) {
      return undefined;
    }
    const owners = this.owners(styleFile);
    const usages = new Map<string, Usage>();
    for (const target of hit.targets) {
      for (const usage of this.targetUsages(target, owners)) {
        usages.set(`${usage.file}:${usage.start}`, usage);
      }
    }
    const sorted = [...usages.values()].sort((a, b) => a.file.localeCompare(b.file) || a.start - b.start);
    return { start: hit.start, end: hit.end, usages: sorted };
  }

  private targetUsages(target: SelectorTarget, owners: Directive[] | 'global'): Usage[] {
    const { kind, name } = target;
    const pick = (file: string, names: Name[]): Usage[] => {
      return names.filter(item => nameMatches(item, kind, name)).map(({ start, end }) => ({ file, start, end }));
    };
    const global = owners === 'global' || target.reach === 'global';
    const usages: Usage[] = [];

    if (global) {
      for (const { file, elements } of this.allTemplates()) {
        usages.push(...elements.flatMap(element => pick(file, element.names)));
      }
      usages.push(...this.getLinks().directives.flatMap(item => pick(item.file, item.hostNames)));
    } else if (target.reach === 'host') {
      for (const owner of owners) {
        usages.push(...pick(owner.file, owner.hostNames));
      }
      const matcher = directiveMatcher(owners);
      for (const { file, elements } of this.allTemplates()) {
        const hosts = elements.filter(element => matcher.match(element.selector, null));
        usages.push(...hosts.flatMap(element => pick(file, element.names)));
      }
    } else {
      for (const { file, elements } of owners.flatMap(owner => this.template(owner) ?? [])) {
        for (const element of elements) {
          usages.push(...pick(file, element.names));
          // A directive's host classes land on this element, which carries the component's scope.
          this.getLinks().matcher.match(element.selector, (_, item) => {
            usages.push(...pick(item.file, item.hostNames));
          });
        }
      }
    }

    if (kind === 'tag') {
      return usages;
    }
    const scripts = global ? this.files('.ts') : [...new Set(owners.map(owner => owner.file))];
    usages.push(...scripts.flatMap(file => pick(file, this.script(file).domNames)));
    if (usages.length) {
      return usages;
    }
    // Any other string is weak evidence (`panelClass: 'x'`, a method behind `[class]`), so it counts only alone.
    const mention = mentionOf(name);
    const strings = scripts.filter(file => mention.test(this.text(file)))
      .flatMap(file => pick(file, scriptStrings(file, this.text(file), kind)));
    if (strings.length || kind !== 'class' || !name.includes('-')) {
      return strings;
    }
    // Component libraries give the host element a class of the same name: `.mat-icon` on `<mat-icon>`.
    return this.targetUsages({ ...target, kind: 'tag' }, owners);
  }

  /**
   * The components whose styles include the stylesheet, or `global` when it also reaches the page unscoped: through a
   * component without encapsulation, or a stylesheet that nothing in the project loads, such as `styles.scss`.
   */
  private owners(styleFile: string): Directive[] | 'global' {
    const { directives, importers } = this.getLinks();
    const owners = new Set<Directive>();
    const queue = new Set([styleFile]);
    for (const file of queue) {
      const components = directives.filter(item => item.styleFiles.includes(file));
      const parents = importers.get(file) ?? [];
      if (components.some(item => item.unscoped) || (!components.length && !parents.length)) {
        return 'global';
      }
      components.forEach(item => owners.add(item));
      parents.forEach(parent => queue.add(parent));
    }
    return [...owners];
  }

  private getLinks(): Links {
    if (!this.links) {
      const directives = this.files('.ts').flatMap(file => this.script(file).directives);
      this.links = { directives, importers: this.importers(), matcher: directiveMatcher(directives) };
    }
    return this.links;
  }

  private importers(): Map<string, string[]> {
    const importers = new Map<string, string[]>();
    const files = [...this.texts.keys()].filter(file => STYLE_FILE.test(file))
      .map(file => ({ file, module: moduleName(file) }));
    for (const { file } of files) {
      for (const specifier of importSpecifiers(this.text(file))) {
        const target = moduleName(path.resolve(path.dirname(file), specifier));
        let loaded = files.filter(({ module }) => module === target || module === `${target}/index`);
        if (!loaded.length && !specifier.startsWith('.')) {
          // ponytail: include paths are matched by the end of the path rather than read from angular.json, so two
          // partials of one name both count; read `stylePreprocessorOptions` if that ever links the wrong one.
          const suffix = `/${moduleName(specifier)}`;
          loaded = files.filter(({ module }) => module.endsWith(suffix) || module.endsWith(`${suffix}/index`));
        }
        for (const item of loaded) {
          importers.set(item.file, [...importers.get(item.file) ?? [], file]);
        }
      }
    }
    return importers;
  }

  private files(extension: string): string[] {
    return [...this.texts.keys()].filter(file => file.endsWith(extension));
  }

  private script(file: string): ScriptFile {
    return cached(this.scripts, file, () => parseScript(file, this.text(file)));
  }

  private allTemplates(): Template[] {
    const inline = this.getLinks().directives.filter(item => item.inlineTemplate);
    return [
      ...this.files('.html').map(file => this.templateFile(file)),
      ...inline.flatMap(item => this.template(item) ?? []),
    ];
  }

  private template(directive: Directive): Template | undefined {
    const { file, inlineTemplate, templateFile } = directive;
    if (inlineTemplate) {
      const { text, start } = inlineTemplate;
      return { file, elements: cached(this.inlineTemplates, directive, () => parseTemplate(text, start)) };
    }
    return templateFile && this.texts.has(templateFile) ? this.templateFile(templateFile) : undefined;
  }

  private templateFile(file: string): Template {
    return { file, elements: cached(this.templates, file, () => parseTemplate(this.text(file))) };
  }
}

interface Cache<K, T> {
  get(key: K): T | undefined;
  set(key: K, value: T): unknown;
}

function cached<K, T>(cache: Cache<K, T>, key: K, create: () => T): T {
  let value = cache.get(key);
  if (value === undefined) {
    value = create();
    cache.set(key, value);
  }
  return value;
}

/** Finds the name, or its fixed start where the rest is computed: `btn-` in `btn-${size}` and `'btn-' + size`. */
function mentionOf(name: string): RegExp {
  const escape = (text: string): string => text.replace(/[^\w-]/g, '\\$&');
  const starts = Array.from(name.matchAll(/[-_](?=.)/g), match => escape(name.slice(0, match.index + 1)));
  const computed = starts.length ? `|(?:${starts.join('|')})(?=[\\s'"\`$])` : '';
  return new RegExp(`(?<![\\w-])(?:${escape(name)}(?![\\w-])${computed})`);
}

function directiveMatcher(directives: Directive[]): SelectorMatcher<Directive> {
  const matcher = new SelectorMatcher<Directive>();
  for (const directive of directives) {
    if (directive.selector) {
      matcher.addSelectables(CssSelector.parse(directive.selector), directive);
    }
  }
  return matcher;
}

/** The path as `@use` writes it: forward slashes, no extension, no leading underscore on the file name. */
function moduleName(file: string): string {
  return file.replaceAll('\\', '/').replace(STYLE_FILE, '').replace(/(^|\/)_([^/]*)$/, '$1$2');
}

function importSpecifiers(text: string): string[] {
  const rules = blankComments(text).matchAll(/@(use|forward|import)\s+([^;{}]+)/g);
  return Array.from(rules).flatMap(([, rule, body]) => {
    const strings = Array.from(body.matchAll(/["']([^"']+)["']/g), match => match[1]);
    // `@use "x" with ($font: "y")` loads only `x`; `@import "x", "y"` loads both.
    return rule === 'import' ? strings : strings.slice(0, 1);
  });
}
