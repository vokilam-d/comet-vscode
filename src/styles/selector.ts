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
  /** The other classes and ids the same element needs: `card` for `active` in `.card.active`. */
  companions: { kind: NameKind; name: string }[];
  /** Whether the rule styles the element with this name, rather than one inside or beside it. */
  styled: boolean;
}

/** Offsets in the stylesheet; `start` is the first character of the selector and `end` is after the closing brace. */
export interface Rule {
  start: number;
  bodyStart: number;
  end: number;
  parent: Rule | undefined;
}

export interface SelectorName {
  start: number;
  end: number;
  /** More than one when the name is nested in a selector list. */
  targets: SelectorTarget[];
  rule: Rule;
}

export interface Stylesheet {
  names: SelectorName[];
  rules: Rule[];
}

interface Scope {
  rule: Rule;
  /** The full selectors that `&` stands for. */
  selectors: string[];
  keyframes: boolean;
}

const COMMENT_OR_STRING = /\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|url\([^)"']*\)/g;
const INTERPOLATION_OR_DELIMITER = /#\{[^}]*\}|[{};]/g;
const NAME = String.raw`(?:\\.|#\{[^}]*\}|[\w-]|[^\x00-\x7F])+`;
/** Attribute selectors, pseudo-classes and placeholders are matched only to step over them. */
const SELECTOR_TOKEN = new RegExp(String.raw`\[[^\]]*\]|::?[\w-]+|%${NAME}|(&|#\{&\}|[.#](?!\{))?(${NAME})`, 'g');
const CLASS_OR_ID = new RegExp(String.raw`([.#])(?!\{)(${NAME})`, 'g');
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

/** The rules of a stylesheet and the class, id and element names in their selectors. */
export function parseStylesheet(source: string): Stylesheet {
  const text = source.replace(COMMENT_OR_STRING, blank);
  const names: SelectorName[] = [];
  const rules: Rule[] = [];
  const scopes: Scope[] = [];
  let start = 0;
  for (const match of text.matchAll(INTERPOLATION_OR_DELIMITER)) {
    if (match[0].startsWith('#')) {
      continue;
    }
    if (match[0] === '{') {
      const prelude = text.slice(start, match.index);
      const outer = scopes.at(-1);
      const parents = outer?.selectors ?? [''];
      const rule: Rule = {
        start: start + prelude.length - prelude.trimStart().length,
        bodyStart: match.index + 1,
        end: text.length,
        parent: outer?.rule,
      };
      rules.push(rule);
      if (isAtRule(prelude)) {
        scopes.push({ rule, selectors: parents, keyframes: /^\s*@[\w-]*keyframes\b/.test(prelude) });
      } else {
        if (!outer?.keyframes) {
          names.push(...preludeNames(prelude, start, parents).map(name => ({ ...name, rule })));
        }
        scopes.push({ rule, selectors: expand(prelude, parents), keyframes: false });
      }
    } else if (match[0] === '}') {
      const closed = scopes.pop();
      if (closed) {
        closed.rule.end = match.index + 1;
      }
    }
    start = match.index + 1;
  }
  return { names, rules };
}

/** The rule as written, inside the selectors and at-rules around it. */
export function ruleText(source: string, rule: Rule, maxLines: number): string {
  const lineStart = source.lastIndexOf('\n', rule.start - 1) + 1;
  const indent = /^[ \t]*/.exec(source.slice(lineStart, rule.start))![0];
  const lines = source.slice(rule.start, rule.end).split(/\r?\n/)
    .map(line => (line.startsWith(indent) ? line.slice(indent.length) : line.trimStart()));
  if (lines.length > maxLines) {
    lines.splice(maxLines - 1, lines.length - maxLines, '  …');
  }
  let result = lines;
  for (let outer = rule.parent; outer; outer = outer.parent) {
    const prelude = source.slice(outer.start, outer.bodyStart).replace(/\s+/g, ' ');
    result = [prelude, ...result.map(line => (line ? `  ${line}` : line)), '}'];
  }
  return result.join('\n');
}

function preludeNames(prelude: string, preludeStart: number, parents: string[]): Omit<SelectorName, 'rule'>[] {
  const names: Omit<SelectorName, 'rule'>[] = [];
  let partStart = preludeStart;
  for (const part of splitList(prelude)) {
    const atRoot = AT_ROOT.exec(part)?.[0] ?? '';
    const selector = blank(atRoot) + part.slice(atRoot.length);
    for (const token of selector.matchAll(SELECTOR_TOKEN)) {
      if (!token[2]) {
        continue;
      }
      const targets = parents.flatMap(parent => target(token, selector, atRoot ? '' : parent, parent) ?? []);
      const unique = new Map(targets.map(item => [JSON.stringify(item), item]));
      if (unique.size) {
        const start = partStart + token.index;
        names.push({ start, end: start + token[0].length, targets: [...unique.values()] });
      }
    }
    partStart += part.length + 1;
  }
  return names;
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
  const after = selector.slice(token.index + token[0].length).replace(PARENT, () => parent);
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
    kind: kindOf(sigil),
    name: unescape(fullName),
    reach: reachAfter(context),
    ...compound(context, after),
  };
}

function kindOf(sigil: string): NameKind {
  return sigil === '.' ? 'class' : sigil === '#' ? 'id' : 'tag';
}

function unescape(name: string): string {
  return name.replace(/\\(.)/g, '$1');
}

function reachAfter(context: string): Reach {
  if (/::ng-deep|\/deep\/|>>>|:host-context\([^)]*$/.test(context)) {
    return 'global';
  }
  return /:host(?!-context)(?:\([^)]*\)?)?[^\s>+~]*$/.test(context) ? 'host' : 'own';
}

/** What the text on both sides of a name says about the element that has it. */
function compound(before: string, after: string): Pick<SelectorTarget, 'companions' | 'styled'> {
  const left = withoutArguments(before);
  const right = withoutArguments(after);
  const argument = /([\w-]*)\([^()]*$/.exec(left);
  // Past the bracket when the name is an argument, as in `:host(.name) .other`.
  const rest = argument ? right.replace(/^[^)]*\)+/, '') : right;
  const styled = !/^(?:not|has|host-context)$/.test(argument?.[1] ?? '') && /^[^\s>+~]*\s*$/.test(rest);
  if (argument) {
    return { companions: [], styled };
  }
  const element = `${/[^\s>+~]*$/.exec(left)![0]} ${/^[^\s>+~]*/.exec(right)![0]}`;
  const companions = Array.from(element.matchAll(CLASS_OR_ID), ([, sigil, name]) => {
    return { kind: kindOf(sigil), name: unescape(name) };
  });
  return { companions: companions.filter(({ name }) => !name.includes('#{')), styled };
}

/** Drops attribute selectors and closed `(…)`, which may hold spaces and names of other elements. */
function withoutArguments(selector: string): string {
  let result = selector.replace(/\[[^\]]*\]/g, '');
  for (let previous = ''; previous !== result;) {
    previous = result;
    result = result.replace(/\([^()]*\)/g, '');
  }
  return result;
}

/** The full selectors of a rule nested in `parents`. */
function expand(prelude: string, parents: string[]): string[] {
  const nested = splitList(prelude).flatMap(part => {
    const selector = part.replace(AT_ROOT, '').trim();
    return parents.map(parent => {
      if (selector.search(PARENT) >= 0) {
        return selector.replace(PARENT, () => parent);
      }
      return AT_ROOT.test(part) ? selector : `${parent} ${selector}`.trim();
    });
  });
  return [...new Set(nested)];
}

function isAtRule(prelude: string): boolean {
  return /^\s*@/.test(prelude) && !AT_ROOT.test(prelude);
}

/** Splits at the commas outside parentheses. */
function splitList(prelude: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < prelude.length; i++) {
    const char = prelude[i];
    if (char === ',' && depth === 0) {
      parts.push(prelude.slice(start, i));
      start = i + 1;
    }
    depth += char === '(' ? 1 : char === ')' ? -1 : 0;
  }
  return [...parts, prelude.slice(start)];
}
