import * as path from 'node:path';
import { CssSelector, SelectorMatcher } from '@angular/compiler';
import { parseColor } from './color';
import type { Color } from './color';
import { parseScript, scriptStrings } from './directive';
import type { Directive, ScriptFile } from './directive';
import { nameMatches } from './names';
import type { Name } from './names';
import { blankComments, parseStylesheet } from './selector';
import type { NameKind, Reach, Rule, SelectorName, SelectorTarget, Stylesheet } from './selector';
import { parseTemplate } from './template';
import type { TemplateElement } from './template';
import { codeUses, parseVariables, stylesheetUses } from './variables';
import type { VariableDeclaration, VariableFile, VariableUse } from './variables';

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
  /** Everywhere the name could be used has been searched, so no usages means the rule is dead. */
  exhaustive: boolean;
}

export interface MatchedRule {
  file: string;
  /** The name in the rule's selector. */
  start: number;
  end: number;
  rule: Rule;
}

export interface NameRules {
  /** The name in the template or script. */
  start: number;
  end: number;
  rules: MatchedRule[];
}

/** Whose rules a name has: the component's own, the project's global ones, or those of a package. */
export type Origin = 'component' | 'global' | 'package';

export interface NameSuggestion {
  name: string;
  origin: Origin;
  rules: MatchedRule[];
}

export interface NameSuggestions {
  kind: NameKind;
  /** What has been typed of the name, before and after the cursor. */
  start: number;
  end: number;
  suggestions: NameSuggestion[];
}

export interface Variable {
  name: string;
  /** The value with the variables it consists of followed; `undefined` when it is only set from code. */
  value: string | undefined;
  color: Color | undefined;
  declarations: (VariableDeclaration & { file: string })[];
  /** Files that set it through `[style.--x]` or `setProperty()`. */
  setIn: string[];
}

export interface VariableAt {
  name: string;
  start: number;
  end: number;
  /** It is the declaration itself. */
  declared: boolean;
}

export interface StyleImport {
  /** The stylesheet with the `@use`, `@forward` or `@import`. */
  file: string;
  specifier: string;
}

/** A name in a template or a script, with what decides which rules apply to it. */
interface WrittenName {
  name: Name;
  /** The components whose template it is in. */
  components: Directive[];
  /** `undefined` for a name in host metadata. */
  element: TemplateElement | undefined;
  /** The directive whose host metadata it is in. */
  host: Directive | undefined;
}

interface Template {
  file: string;
  elements: TemplateElement[];
}

/** What scripts and stylesheets say about each other. */
interface Links {
  directives: Directive[];
  /** Stylesheets by the stylesheets they load. */
  importers: Map<string, string[]>;
  /** Imports of stylesheets outside the project, which are in packages. */
  external: StyleImport[];
  matcher: SelectorMatcher<Directive>;
  owners: Map<string, Directive[] | 'global'>;
}

type IndexedName = Usage & { name: Name; element?: TemplateElement };

/** All names in templates, host metadata and DOM calls, by `nameKey`. */
interface WrittenIndex {
  exact: Map<string, IndexedName[]>;
  /** Names with a computed end; see `Name.text`. */
  computed: IndexedName[];
  scripted: Set<string>;
}

type IndexedSelector = { file: string; name: SelectorName; target: SelectorTarget };

export const STYLE_FILE = /\.(?:css|scss|less)$/;

/** In the order they are listed. */
const ORIGINS: Origin[] = ['component', 'global', 'package'];

/** Selectors of the page itself, where a variable's default value is declared. */
const ROOT_SELECTOR = /^(?::root|html|body|:host)\b/;
const WORD = /[\w-]+/g;
/** Stands at the cursor while a name is typed, so that an empty one is parsed as a name too. */
const CURSOR = 'cometCursor';

/** The templates, scripts and stylesheets of one workspace folder, keyed by absolute path. */
export class Project {
  private readonly texts = new Map<string, string>();
  /** Package stylesheets that the project loads. */
  private libraries = new Map<string, string>();
  private variableLibraries: string[] = [];
  private nameLibraries: string[] = [];

  private readonly templates = new Map<string, TemplateElement[]>();
  private readonly inlineTemplates = new WeakMap<Directive, TemplateElement[]>();
  private readonly scripts = new Map<string, ScriptFile>();
  private readonly scriptWords = new Map<string, Set<string>>();
  private readonly scriptStrings = new Map<string, Name[]>();
  private readonly stylesheets = new Map<string, Stylesheet>();
  private readonly specifiers = new Map<string, string[]>();
  private readonly variableFiles = new Map<string, VariableFile>();
  private readonly uses = new Map<string, VariableUse[]>();

  private links: Links | undefined;
  private written: WrittenIndex | undefined;
  private selectors: Map<string, IndexedSelector[]> | undefined;
  private variables: Map<string, Variable> | undefined;

  set(file: string, text: string): void {
    this.delete(file);
    this.texts.set(file, text);
  }

  delete(file: string): void {
    this.texts.delete(file);
    this.templates.delete(file);
    this.scripts.delete(file);
    this.scriptWords.delete(file);
    this.scriptStrings.delete(file);
    this.stylesheets.delete(file);
    this.specifiers.delete(file);
    this.variableFiles.delete(file);
    this.uses.delete(file);
    this.variables = undefined;
    if (STYLE_FILE.test(file)) {
      this.links = undefined;
      this.selectors = undefined;
    } else {
      this.written = undefined;
      if (file.endsWith('.ts')) {
        this.links = undefined;
      }
    }
  }

  /** `variables` and `names` tell which of the package stylesheets give CSS variables, and which classes and ids. */
  setLibraries(
    libraries: Map<string, string>,
    { variables, names }: Record<'variables' | 'names', (file: string) => boolean>,
  ): void {
    for (const file of this.libraries.keys()) {
      this.variableFiles.delete(file);
      this.stylesheets.delete(file);
    }
    this.libraries = libraries;
    this.variableLibraries = [...libraries.keys()].filter(variables);
    this.nameLibraries = [...libraries.keys()].filter(names);
    this.variables = undefined;
    this.selectors = undefined;
  }

  text(file: string): string {
    return this.texts.get(file) ?? this.libraries.get(file) ?? '';
  }

  /** Imports that lead to packages. */
  packageImports(): StyleImport[] {
    return this.getLinks().external;
  }

  /** Whether there is a name at `offset` to look up. It needs only this file, not the rest of the project. */
  hasNameAt(file: string, offset: number): boolean {
    return STYLE_FILE.test(file) ? !!this.selectorAt(file, offset) : !!this.writtenAt(file, offset);
  }

  /** Where the elements matched by the selector name at `offset` get that name. */
  selectorUsages(styleFile: string, offset: number): SelectorUsages | undefined {
    const name = this.selectorAt(styleFile, offset);
    return name && this.usagesOf(styleFile, name);
  }

  /** Usages of every class and id in the stylesheet's selectors. */
  allSelectorUsages(styleFile: string): SelectorUsages[] {
    return this.stylesheet(styleFile).names.filter(name => name.targets.some(target => target.kind !== 'tag'))
      .map(name => this.usagesOf(styleFile, name));
  }

  /** The rules that apply through the class or id at `offset` of a template or script. */
  nameRules(file: string, offset: number): NameRules | undefined {
    const written = this.writtenAt(file, offset);
    if (!written) {
      return undefined;
    }
    const { name } = written;
    const place = this.withComponents(file, written);
    const candidates = this.selectorsNamed(name).filter(item => this.applies(item, place));
    return { start: name.start, end: name.end, rules: this.matchedRules(candidates) };
  }

  /** Whether a class or id can be typed at `offset`. It needs only this file, not the rest of the project. */
  takesNameAt(file: string, offset: number): boolean {
    return !!this.typedAt(file, offset);
  }

  /** The classes or ids that can be typed at `offset`: the ones that a stylesheet reaching that place has rules for. */
  nameSuggestions(file: string, offset: number): NameSuggestions | undefined {
    const typed = this.typedAt(file, offset);
    if (!typed) {
      return undefined;
    }
    const { kind, start, end } = typed.name;
    const place = this.withComponents(file, typed);
    const reaches = new Map<string, boolean>();
    const found = new Map<string, IndexedSelector[]>();
    for (const styleFile of [...this.styleFiles(), ...this.nameLibraries]) {
      for (const name of this.stylesheet(styleFile).names) {
        for (const target of name.targets) {
          const { reach } = target;
          if (target.kind === kind
            && cached(reaches, `${reach} ${styleFile}`, () => this.reaches(styleFile, reach, place))) {
            cached(found, target.name, (): IndexedSelector[] => []).push({ file: styleFile, name, target });
          }
        }
      }
    }
    const suggestions = Array.from(found, ([name, selectors]) => {
      const origins = new Set(selectors.map(({ file: styleFile, target }) => {
        const from = this.origin(styleFile);
        return from === 'component' && target.reach === 'global' ? 'global' : from;
      }));
      const origin = ORIGINS.find(item => origins.has(item))!;
      return { name, origin, rules: this.matchedRules(selectors) };
    });
    return { kind, start, end, suggestions };
  }

  /** Every CSS variable of the project and of the package stylesheets it loads, by name. */
  allVariables(): Map<string, Variable> {
    if (this.variables) {
      return this.variables;
    }
    const variables = new Map<string, Variable>();
    const variable = (name: string): Variable => {
      return cached(variables, name, () => ({ name, value: undefined, color: undefined, declarations: [], setIn: [] }));
    };
    for (const file of [...this.styleFiles(), ...this.variableLibraries]) {
      for (const declaration of this.variableFile(file).declarations) {
        variable(declaration.name).declarations.push({ ...declaration, file });
      }
    }
    for (const file of [...this.files('.html'), ...this.files('.ts')]) {
      const set = this.variableUses(file).filter(use => use.sets);
      for (const name of new Set(set.map(use => use.name))) {
        variable(name).setIn.push(file);
      }
    }
    for (const item of variables.values()) {
      item.declarations.sort((a, b) => Number(ROOT_SELECTOR.test(b.selector)) - Number(ROOT_SELECTOR.test(a.selector)));
    }
    this.variables = variables;
    for (const item of variables.values()) {
      const [main] = item.declarations;
      item.value = main && this.resolveValue(main.value, main.file, new Set([main.name]));
      item.color = item.value === undefined ? undefined : parseColor(item.value);
    }
    return variables;
  }

  /** The names of the CSS variables declared in the stylesheet. */
  declaredVariables(styleFile: string): Set<string> {
    return new Set(this.variableFile(styleFile).declarations.map(item => item.name));
  }

  /** The `var(--x)` uses in the stylesheet that stand for a color; the offsets are those of `--x`. */
  variableColors(styleFile: string): { start: number; end: number; color: Color }[] {
    const own = new Map(this.variableFile(styleFile).declarations.map(item => [item.name, item.value]));
    return this.variableUses(styleFile).flatMap(({ name, start, end }) => {
      const value = own.get(name);
      const color = value === undefined
        ? this.allVariables().get(name)?.color
        : parseColor(this.resolveValue(value, styleFile, new Set([name])));
      return color ? [{ start, end, color }] : [];
    });
  }

  /** The variable at `offset`, which can be a use or, in a stylesheet, a declaration. */
  variableAt(file: string, offset: number): VariableAt | undefined {
    const at = ({ start, end }: { start: number; end: number }): boolean => offset >= start && offset <= end;
    const use = this.variableUses(file).find(at);
    if (use) {
      return { name: use.name, start: use.start, end: use.end, declared: false };
    }
    const declarations = STYLE_FILE.test(file) ? this.variableFile(file).declarations : [];
    const declaration = declarations.map(item => ({ ...nameRange(item), name: item.name })).find(at);
    return declaration && { ...declaration, declared: true };
  }

  /** Every declaration of the variable, those for the whole page first. */
  variableDeclarations(name: string): Usage[] {
    const declarations = this.allVariables().get(name)?.declarations ?? [];
    return declarations.map(item => ({ file: item.file, ...nameRange(item) }));
  }

  /** Every place in the project that reads the variable or sets it from code. */
  variableReferences(name: string): Usage[] {
    return [...this.texts.keys()].flatMap(file => {
      return this.variableUses(file).filter(use => use.name === name).map(({ start, end }) => ({ file, start, end }));
    });
  }

  private usagesOf(styleFile: string, name: SelectorName): SelectorUsages {
    const owners = this.owners(styleFile);
    const usages = new Map<string, Usage>();
    for (const target of name.targets) {
      for (const { file, start, end } of this.targetUsages(target, owners)) {
        usages.set(`${file}:${start}`, { file, start, end });
      }
    }
    const sorted = [...usages.values()].sort((a, b) => a.file.localeCompare(b.file) || a.start - b.start);
    const exhaustive = owners !== 'global' && name.targets.every(target => target.reach !== 'global');
    return { start: name.start, end: name.end, usages: sorted, exhaustive };
  }

  private targetUsages(target: SelectorTarget, owners: Directive[] | 'global'): Usage[] {
    const { kind, name } = target;
    const usages: Usage[] = [];
    let ruledOut = false;
    const add = (file: string, names: Name[], element?: TemplateElement): void => {
      for (const item of names) {
        if (!nameMatches(item, kind, name)) {
          continue;
        }
        if (element && !this.canHave(element, target.companions)) {
          ruledOut = true;
        } else {
          usages.push({ file, start: item.start, end: item.end });
        }
      }
    };

    const global = owners === 'global' || target.reach === 'global';
    if (global) {
      const { exact, computed } = this.getWritten();
      for (const item of [...exact.get(nameKey(kind, name)) ?? [], ...computed]) {
        add(item.file, [item.name], item.element);
      }
    } else if (target.reach === 'host') {
      owners.forEach(owner => add(owner.file, owner.hostNames));
      const matcher = directiveMatcher(owners);
      for (const { file, elements } of this.allTemplates()) {
        for (const element of elements) {
          if (element.names.some(item => nameMatches(item, kind, name)) && matcher.match(element.selector, null)) {
            add(file, element.names, element);
          }
        }
      }
    } else {
      for (const { file, elements } of owners.flatMap(owner => this.template(owner) ?? [])) {
        for (const element of elements) {
          add(file, element.names, element);
          // A directive's host classes land on this element, which carries the component's scope.
          this.directivesOn(element).forEach(item => add(item.file, item.hostNames, element));
        }
      }
    }

    if (kind === 'tag') {
      return usages;
    }
    const scripts = global ? this.files('.ts') : [...new Set(owners.map(owner => owner.file))];
    if (!global) {
      scripts.forEach(file => add(file, this.script(file).domNames));
    }
    if (usages.length || ruledOut) {
      return usages;
    }
    // Any other string is weak evidence (`panelClass: 'x'`, a method behind `[class]`), so it counts only alone.
    for (const file of scripts) {
      const words = cached(this.scriptWords, file, () => new Set(this.text(file).match(WORD)));
      if (canSpell(words, name)) {
        const strings = cached(this.scriptStrings, file, () => scriptStrings(file, this.text(file)));
        add(file, strings.map(item => ({ ...item, kind })));
      }
    }
    if (usages.length || kind !== 'class' || !name.includes('-')) {
      return usages;
    }
    // Component libraries give the host element a class of the same name: `.mat-icon` on `<mat-icon>`.
    return this.targetUsages({ ...target, kind: 'tag' }, owners);
  }

  /** The rules of the selectors, the component's own first. Rules for another element count only when alone. */
  private matchedRules(selectors: IndexedSelector[]): MatchedRule[] {
    const styled = selectors.filter(item => item.target.styled);
    const rules = new Map<string, MatchedRule>();
    for (const item of styled.length ? styled : selectors) {
      const { start, end, rule } = item.name;
      const key = `${item.file}:${rule.start}`;
      if (!rules.has(key)) {
        rules.set(key, { file: item.file, start, end, rule });
      }
    }
    const order = (item: MatchedRule): number => ORIGINS.indexOf(this.origin(item.file));
    return [...rules.values()].sort((a, b) => {
      return order(a) - order(b) || a.file.localeCompare(b.file) || a.start - b.start;
    });
  }

  /** Whether a rule of the selector can apply where the name is written; the reverse of `targetUsages`. */
  private applies({ file, target }: IndexedSelector, written: WrittenName): boolean {
    return (!written.element || this.canHave(written.element, target.companions))
      && this.reaches(file, target.reach, written);
  }

  /** Whether selectors of the stylesheet with that reach can match where the name is written. */
  private reaches(styleFile: string, reach: Reach, { components, element, host }: WrittenName): boolean {
    const owners = this.owners(styleFile);
    if (owners === 'global' || reach === 'global') {
      return true;
    }
    if (reach === 'host') {
      return host ? owners.includes(host) : directiveMatcher(owners).match(element!.selector, null);
    }
    if (element) {
      return owners.some(owner => components.includes(owner));
    }
    return owners.some(owner => {
      return this.template(owner)?.elements.some(item => this.directivesOn(item).includes(host!));
    });
  }

  /**
   * Whether the element can have all of the classes and ids. One that no template sets, or that a script sets, says
   * nothing: a library or the script may put it on any element.
   */
  private canHave(element: TemplateElement, companions: SelectorTarget['companions']): boolean {
    if (!companions.length || element.anyClass) {
      return true;
    }
    const { exact, scripted } = this.getWritten();
    return companions.every(({ kind, name }) => {
      const key = nameKey(kind, name);
      return element.names.some(item => nameMatches(item, kind, name))
        || scripted.has(key)
        || !exact.get(key)?.some(item => item.element)
        || this.directivesOn(element)
          .some(item => item.anyHostClass || item.hostNames.some(hostName => nameMatches(hostName, kind, name)));
    });
  }

  private directivesOn(element: TemplateElement): Directive[] {
    const directives: Directive[] = [];
    this.getLinks().matcher.match(element.selector, (_, item) => {
      directives.push(item);
    });
    return directives;
  }

  private selectorAt(styleFile: string, offset: number): SelectorName | undefined {
    return this.stylesheet(styleFile).names.find(name => offset >= name.start && offset <= name.end);
  }

  /** The class or id at `offset`; elements are left to Angular's own navigation. */
  private writtenAt(file: string, offset: number): WrittenName | undefined {
    const at = (names: Name[]): Name | undefined => {
      return names.find(item => item.kind !== 'tag' && offset >= item.start && offset <= item.end);
    };
    const inElements = (elements: TemplateElement[], components: Directive[]): WrittenName | undefined => {
      for (const element of elements) {
        const name = at(element.names);
        if (name) {
          return { name, components, element, host: undefined };
        }
      }
      return undefined;
    };
    if (file.endsWith('.html')) {
      return inElements(this.templateFile(file).elements, []);
    }
    for (const directive of this.script(file).directives) {
      const name = at(directive.hostNames);
      if (name) {
        return { name, components: [], element: undefined, host: directive };
      }
      const found = directive.inlineTemplate && inElements(this.template(directive)!.elements, [directive]);
      if (found) {
        return found;
      }
    }
    return undefined;
  }

  /** The class or id being typed at `offset`, which can still be empty. */
  private typedAt(file: string, offset: number): WrittenName | undefined {
    const text = this.text(file);
    const marked = new Project();
    marked.set(file, text.slice(0, offset) + CURSOR + text.slice(offset));
    const written = marked.writtenAt(file, offset);
    if (!written?.name.text.includes(CURSOR)) {
      return undefined;
    }
    const { name, components, element, host } = written;
    const unmarked = (directive: Directive): Directive | undefined => {
      return this.script(file).directives[marked.script(file).directives.indexOf(directive)];
    };
    return {
      name: { ...name, text: name.text.replace(CURSOR, ''), end: name.end - CURSOR.length },
      components: components.flatMap(item => unmarked(item) ?? []),
      element,
      host: host && unmarked(host),
    };
  }

  /** In a script, the name already comes with its one component; a template file can belong to several. */
  private withComponents(file: string, written: WrittenName): WrittenName {
    return file.endsWith('.ts')
      ? written
      : { ...written, components: this.getLinks().directives.filter(item => item.templateFile === file) };
  }

  private selectorsNamed(name: Name): IndexedSelector[] {
    if (!this.selectors) {
      this.selectors = new Map();
      for (const file of [...this.styleFiles(), ...this.nameLibraries]) {
        for (const selector of this.stylesheet(file).names) {
          for (const target of selector.targets) {
            const key = nameKey(target.kind, target.name);
            cached(this.selectors, key, (): IndexedSelector[] => []).push({ file, name: selector, target });
          }
        }
      }
    }
    if (!/[-_]$/.test(name.text)) {
      return this.selectors.get(nameKey(name.kind, name.text)) ?? [];
    }
    return [...this.selectors.values()].flat().filter(({ target }) => nameMatches(name, target.kind, target.name));
  }

  private origin(styleFile: string): Origin {
    if (this.libraries.has(styleFile)) {
      return 'package';
    }
    return this.owners(styleFile) === 'global' ? 'global' : 'component';
  }

  /**
   * The components whose styles include the stylesheet, or `global` when it also reaches the page unscoped: through a
   * component without encapsulation, or a stylesheet that nothing in the project loads, such as `styles.scss`. Package
   * stylesheets count as global, because an app loads them from there.
   */
  private owners(styleFile: string): Directive[] | 'global' {
    const { directives, importers, owners } = this.getLinks();
    return cached(owners, styleFile, () => {
      const found = new Set<Directive>();
      const queue = new Set([styleFile]);
      for (const file of queue) {
        const components = directives.filter(item => item.styleFiles.includes(file));
        const parents = importers.get(file) ?? [];
        if (components.some(item => item.unscoped) || (!components.length && !parents.length)) {
          return 'global';
        }
        components.forEach(item => found.add(item));
        parents.forEach(parent => queue.add(parent));
      }
      return [...found];
    });
  }

  private getLinks(): Links {
    if (!this.links) {
      const directives = this.files('.ts').flatMap(file => this.script(file).directives);
      this.links = { directives, ...this.styleImports(), matcher: directiveMatcher(directives), owners: new Map() };
    }
    return this.links;
  }

  private styleImports(): Pick<Links, 'importers' | 'external'> {
    const importers = new Map<string, string[]>();
    const external: StyleImport[] = [];
    const modules = this.styleFiles().map(file => ({ file, module: moduleName(file) }));
    for (const { file } of modules) {
      for (const specifier of cached(this.specifiers, file, () => importSpecifiers(this.text(file)))) {
        const target = moduleName(path.resolve(path.dirname(file), specifier));
        let loaded = modules.filter(({ module }) => module === target || module === `${target}/index`);
        if (!loaded.length && !specifier.startsWith('.')) {
          // ponytail: include paths are matched by the end of the path rather than read from angular.json, so two
          // partials of one name both count; read `stylePreprocessorOptions` if that ever links the wrong one.
          const suffix = `/${moduleName(specifier)}`;
          loaded = modules.filter(({ module }) => module.endsWith(suffix) || module.endsWith(`${suffix}/index`));
        }
        if (!loaded.length) {
          external.push({ file, specifier });
        }
        for (const item of loaded) {
          importers.set(item.file, [...importers.get(item.file) ?? [], file]);
        }
      }
    }
    return { importers, external };
  }

  private getWritten(): WrittenIndex {
    if (this.written) {
      return this.written;
    }
    const written: WrittenIndex = { exact: new Map(), computed: [], scripted: new Set() };
    const add = (file: string, name: Name, element?: TemplateElement): void => {
      const item = { file, start: name.start, end: name.end, name, element };
      cached(written.exact, nameKey(name.kind, name.text), (): IndexedName[] => []).push(item);
      if (/[-_]$/.test(name.text)) {
        written.computed.push(item);
      }
    };
    for (const { file, elements } of this.allTemplates()) {
      elements.forEach(element => element.names.forEach(name => add(file, name, element)));
    }
    for (const directive of this.getLinks().directives) {
      directive.hostNames.forEach(name => add(directive.file, name));
    }
    for (const file of this.files('.ts')) {
      for (const name of this.script(file).domNames) {
        add(file, name);
        written.scripted.add(nameKey(name.kind, name.text));
      }
    }
    this.written = written;
    return written;
  }

  /** Follows a value that is one CSS or Sass variable to what it stands for. */
  private resolveValue(value: string, file: string, seen: Set<string>): string {
    const css = /^var\(\s*(--[\w-]+)\s*(?:,\s*(.+))?\)$/.exec(value);
    if (css) {
      const [, name, fallback] = css;
      const own = this.variableFile(file).declarations.find(item => item.name === name);
      const next = own ? { ...own, file } : this.allVariables().get(name)?.declarations[0];
      if (next && !seen.has(name)) {
        return this.resolveValue(next.value, next.file, seen.add(name));
      }
      return fallback ? this.resolveValue(fallback, file, seen) : value;
    }
    const name = /^(?:#\{\s*)?(?:[\w-]+\.)?\$([\w-]+)\s*\}?$/.exec(value)?.[1];
    if (!name || seen.has(`$${name}`)) {
      return value;
    }
    const source = [file, ...this.styleFiles(), ...this.variableLibraries]
      .find(item => this.variableFile(item).preprocessor.has(name));
    const next = source && this.variableFile(source).preprocessor.get(name);
    return next ? this.resolveValue(next, source, seen.add(`$${name}`)) : value;
  }

  private variableFile(file: string): VariableFile {
    return cached(this.variableFiles, file, () => parseVariables(this.text(file)));
  }

  private variableUses(file: string): VariableUse[] {
    return cached(this.uses, file, () => {
      return STYLE_FILE.test(file) ? stylesheetUses(this.text(file)) : codeUses(this.text(file));
    });
  }

  private files(extension: string): string[] {
    return [...this.texts.keys()].filter(file => file.endsWith(extension));
  }

  private styleFiles(): string[] {
    return [...this.texts.keys()].filter(file => STYLE_FILE.test(file));
  }

  private stylesheet(file: string): Stylesheet {
    return cached(this.stylesheets, file, () => parseStylesheet(this.text(file)));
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

function nameRange({ start, name }: VariableDeclaration): { start: number; end: number } {
  return { start, end: start + name.length };
}

function nameKey(kind: NameKind, name: string): string {
  return `${kind} ${name}`;
}

/** Whether the words of a script can spell the name, or its fixed start: `btn-` in `btn-${size}`. */
function canSpell(words: Set<string>, name: string): boolean {
  const starts = Array.from(name.matchAll(/[-_](?=.)/g), match => name.slice(0, match.index + 1));
  return (name.match(WORD) ?? []).every(word => words.has(word)) || starts.some(start => words.has(start));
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

/** What the stylesheet loads, apart from Sass's own modules and URLs. */
export function importSpecifiers(text: string): string[] {
  const rules = blankComments(text).matchAll(/@(use|forward|import)\s+([^;{}]+)/g);
  return Array.from(rules).flatMap(([, rule, body]) => {
    const strings = Array.from(body.matchAll(/["']([^"']+)["']/g), match => match[1]);
    // `@use "x" with ($font: "y")` loads only `x`; `@import "x", "y"` loads both.
    return rule === 'import' ? strings : strings.slice(0, 1);
  }).filter(specifier => !/^(?:sass:|https?:|\/\/)/.test(specifier));
}
