export type NameKind = 'class' | 'id' | 'tag';

/**
 * Where elements the selector matches can be written: `own` in the component's template, `host` on the component's
 * host element, `global` anywhere.
 */
export type Reach = 'own' | 'host' | 'global';

export interface SelectorTarget {
  kind: NameKind;
  name: string;
  /** What Angular's emulated encapsulation allows; it only narrows a stylesheet that belongs to a component. */
  reach: Reach;
}

export interface SelectorHit {
  start: number;
  end: number;
  /** More than one when `&-suffix` is nested in a selector list. */
  targets: SelectorTarget[];
}

const COMMENT_OR_STRING = /\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|url\([^)"']*\)/g;
const INTERPOLATION_OR_DELIMITER = /#\{[^}]*\}|[{};]/g;
const NAME = String.raw`(?:\\.|#\{[^}]*\}|[\w-]|[^\x00-\x7F])+`;
/** Attribute selectors, pseudo-classes and placeholders are matched only to step over them. */
const SELECTOR_TOKEN = new RegExp(String.raw`\[[^\]]*\]|::?[\w-]+|%${NAME}|(&|#\{&\}|[.#](?!\{))?(${NAME})`, 'g');
const PARENT = /#\{&\}|&/g;
const AT_ROOT = /^\s*@at-root\b/;
const LAST_NAME = new RegExp(`([.#]?)((?:${NAME}))$`);

/** Replaces comments with spaces, so offsets stay valid. */
export function blankComments(text: string): string {
  return text.replace(COMMENT_OR_STRING, match => (/^\/[*/]/.test(match) ? blank(match) : match));
}

function blank(text: string): string {
  return text.replace(/[^\n]/g, ' ');
}

/** The class, id or element name at `offset`, when it is part of a rule's selector. */
export function selectorAt(source: string, offset: number): SelectorHit | undefined {
  const text = source.replace(COMMENT_OR_STRING, blank);
  const preludes: string[] = [];
  let start = 0;
  for (const match of text.matchAll(INTERPOLATION_OR_DELIMITER)) {
    if (match[0].startsWith('#')) {
      continue;
    }
    const prelude = text.slice(start, match.index);
    if (offset <= match.index) {
      return match[0] === '{' ? tokenAt(prelude, start, offset, preludes) : undefined;
    }
    if (match[0] === '{') {
      preludes.push(prelude);
    } else if (match[0] === '}') {
      preludes.pop();
    }
    start = match.index + 1;
  }
  return undefined;
}

function tokenAt(prelude: string, preludeStart: number, offset: number, ancestors: string[]): SelectorHit | undefined {
  if (isAtRule(prelude)) {
    return undefined;
  }
  let partStart = preludeStart;
  for (const part of splitList(prelude)) {
    if (offset <= partStart + part.length) {
      const atRoot = AT_ROOT.exec(part)?.[0] ?? '';
      const selector = blank(atRoot) + part.slice(atRoot.length);
      for (const token of selector.matchAll(SELECTOR_TOKEN)) {
        const start = partStart + token.index;
        const end = start + token[0].length;
        if (token[2] && offset >= start && offset <= end) {
          const parents = expand(ancestors);
          const targets = parents.flatMap(parent => target(token, selector, atRoot ? '' : parent, parent) ?? []);
          const unique = new Map(targets.map(item => [JSON.stringify(item), item]));
          return unique.size ? { start, end, targets: [...unique.values()] } : undefined;
        }
      }
      return undefined;
    }
    partStart += part.length + 1;
  }
  return undefined;
}

/** `implicitParent` goes in front of a selector without `&`; `parent` replaces `&`. */
function target(
  token: RegExpExecArray,
  selector: string,
  implicitParent: string,
  parent: string,
): SelectorTarget | undefined {
  const [, prefix, name] = token;
  const before = selector.slice(0, token.index).trimStart();
  let context = selector.search(PARENT) >= 0 ? before.replace(PARENT, () => parent) : `${implicitParent} ${before}`;
  let sigil = prefix ?? '';
  let fullName = name;
  if (prefix === '&' || prefix === '#{&}') {
    const last = LAST_NAME.exec(parent);
    if (!last) {
      return undefined;
    }
    sigil = last[1];
    fullName = last[2] + name;
    context += parent.slice(0, last.index);
  }
  // The value of an interpolated name is known only to Sass; a leading digit is a keyframe percentage.
  if (fullName.includes('#{') || /^\d/.test(fullName)) {
    return undefined;
  }
  return {
    kind: sigil === '.' ? 'class' : sigil === '#' ? 'id' : 'tag',
    name: fullName.replace(/\\(.)/g, '$1'),
    reach: reachAfter(context),
  };
}

function reachAfter(context: string): Reach {
  if (/::ng-deep|\/deep\/|>>>|:host-context\([^)]*$/.test(context)) {
    return 'global';
  }
  return /:host(?!-context)(?:\([^)]*\)?)?[^\s>+~]*$/.test(context) ? 'host' : 'own';
}

/** The full selectors that `&` stands for inside the nested rules. */
function expand(preludes: string[]): string[] {
  let parents = [''];
  for (const prelude of preludes) {
    if (isAtRule(prelude)) {
      continue;
    }
    const nested = splitList(prelude).flatMap(part => {
      const selector = part.replace(AT_ROOT, '').trim();
      return parents.map(parent => {
        if (selector.search(PARENT) >= 0) {
          return selector.replace(PARENT, () => parent);
        }
        return AT_ROOT.test(part) ? selector : `${parent} ${selector}`.trim();
      });
    });
    parents = [...new Set(nested)];
  }
  return parents;
}

function isAtRule(prelude: string): boolean {
  return /^\s*@/.test(prelude) && !AT_ROOT.test(prelude);
}

/** Splits at the commas outside parentheses. */
function splitList(prelude: string): string[] {
  const parts = [''];
  let depth = 0;
  for (const char of prelude) {
    if (char === ',' && depth === 0) {
      parts.push('');
      continue;
    }
    depth += char === '(' ? 1 : char === ')' ? -1 : 0;
    parts[parts.length - 1] += char;
  }
  return parts;
}
