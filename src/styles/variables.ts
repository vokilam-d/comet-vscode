import { blankComments, parseStylesheet } from './selector';
import type { Rule } from './selector';

export interface VariableDeclaration {
  name: string;
  value: string;
  start: number;
  /** The selector it is declared under; empty in a Sass map or at the top level. */
  selector: string;
}

/** A place that reads or sets a variable without declaring it in a stylesheet; the offsets are those of `--x`. */
export interface VariableUse {
  name: string;
  start: number;
  end: number;
  /** `[style.--x]` or `setProperty('--x', …)`. */
  sets: boolean;
}

export interface VariableFile {
  declarations: VariableDeclaration[];
  /** Sass and Less variables by name, without `$` or `@`. */
  preprocessor: Map<string, string>;
}

/** Declarations and Sass map entries (`$theme: (--x: #fff, …)`), which a mixin turns into declarations. */
const DECLARATION = /(?<=(^|[{;}(,])\s*)(--[\w-]+)\s*:/g;
const REGISTERED = /@property\s+(--[\w-]+)\s*\{[^}]*?\binitial-value\s*:\s*([^;}]+)/g;
const STYLE_USE = /(?<=var\(\s*)--[\w-]+/g;
/** In templates and scripts, also `[style.--x]` and a string that is only the name. */
const CODE_USE = /(?<=var\(\s*)--[\w-]+|(?<=\[style\.)--[\w-]+(?=\])|(?<=(['"`]))--[\w-]+(?=\1)/g;
const PREPROCESSOR = /(?:^|[{;}])\s*[$@]([\w-]+)\s*:\s*([^;{}]+)/g;

export function parseVariables(source: string): VariableFile {
  const text = blankComments(source);
  const declarations: VariableDeclaration[] = [];
  const preprocessor = new Map<string, string>();
  if (text.includes('--')) {
    const { rules } = parseStylesheet(source);
    for (const match of text.matchAll(DECLARATION)) {
      const start = match.index;
      const value = valueAt(text, start + match[0].length, match[1] === '(' || match[1] === ',');
      declarations.push({ name: match[2], value, start, selector: selectorAround(source, rules, start) });
    }
    for (const match of text.matchAll(REGISTERED)) {
      const start = match.index + match[0].indexOf('--');
      declarations.push({ name: match[1], value: match[2].trim(), start, selector: '' });
    }
  }
  for (const [, name, value] of text.matchAll(PREPROCESSOR)) {
    preprocessor.set(name, value.replace(/!(?:default|global)\b/g, '').trim());
  }
  return { declarations, preprocessor };
}

export function stylesheetUses(source: string): VariableUse[] {
  return Array.from(blankComments(source).matchAll(STYLE_USE), match => use(match, false));
}

export function codeUses(source: string): VariableUse[] {
  return Array.from(source.matchAll(CODE_USE), match => {
    return use(match, /(?:\[style\.|\bsetProperty\(\s*['"`])$/.test(source.slice(0, match.index).slice(-40)));
  });
}

function use(match: RegExpExecArray, sets: boolean): VariableUse {
  return { name: match[0], start: match.index, end: match.index + match[0].length, sets };
}

/** The value up to the end of the declaration, or up to the next entry in a Sass map. */
function valueAt(text: string, start: number, mapEntry: boolean): string {
  let depth = 0;
  let end = start;
  for (; end < text.length; end++) {
    const char = text[end];
    if (char === '(' || char === '{') {
      depth++;
    } else if (depth > 0 && (char === ')' || char === '}')) {
      depth--;
    } else if (depth === 0 && (char === ';' || char === '}' || (mapEntry && (char === ',' || char === ')')))) {
      break;
    }
  }
  return text.slice(start, end).replace(/!important\b/, '').replace(/\s+/g, ' ').trim();
}

function selectorAround(source: string, rules: Rule[], offset: number): string {
  let rule = rules.findLast(item => item.bodyStart <= offset && offset < item.end);
  while (rule && source[rule.start] === '@') {
    rule = rule.parent;
  }
  return rule ? source.slice(rule.start, rule.bodyStart - 1).replace(/\s+/g, ' ').trim() : '';
}
