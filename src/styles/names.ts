import ts from 'typescript';
import type { NameKind } from './selector';

/** A class, id or element name written in a template or a TypeScript file. */
export interface Name {
  kind: NameKind;
  /** Ends with `-` or `_` when the rest is computed: `btn-{{ size }}`, `'btn-' + size`. */
  text: string;
  start: number;
  end: number;
}

/** Attributes and inputs that take class names, `panelClass` and `labelClasses` included. */
const CLASS_ATTRIBUTE = /(?:^|[a-z.])class(?:es|name)?$|^routerLinkActive$|^animate\.(?:enter|leave)$/i;
const ID_ATTRIBUTE = /^(?:attr\.)?id$/;
const INTERPOLATION = /\{\{[\s\S]*?\}\}/g;

const EQUALITY = new Set([
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
]);

export function nameMatches(name: Name, kind: NameKind, text: string): boolean {
  return name.kind === kind
    && (name.text === text || (/[\w-][-_]$/.test(name.text) && text.startsWith(name.text)));
}

/** Whether the attribute can set classes that are not written in it, as `[class]="classes()"` does. */
export function takesAnyClass(attribute: string, value: string): boolean {
  // An object literal lists its classes: `{ active: isActive() }`.
  return (/^\[(?:class|className|ngClass|attr\.class)\]$/.test(attribute) && !/^\s*\{/.test(value))
    || (attribute === 'class' && value.includes('{{'));
}

/** Names in one attribute or binding, of a template element or of `host` metadata. */
export function attributeNames(attribute: string, nameStart: number, value: string, valueStart: number): Name[] {
  const bound = /^\[(.*)\]$/.exec(attribute);
  const property = bound ? bound[1] : attribute;
  if (bound && property.startsWith('class.')) {
    const text = property.slice('class.'.length);
    const start = nameStart + '[class.'.length;
    return [{ kind: 'class', text, start, end: start + text.length }];
  }
  const kind = CLASS_ATTRIBUTE.test(property) ? 'class' : ID_ATTRIBUTE.test(property) ? 'id' : undefined;
  if (!kind) {
    return [];
  }
  if (bound) {
    return expressionNames(value, valueStart, kind);
  }
  const names = words(value.replace(INTERPOLATION, match => ' '.repeat(match.length)), valueStart, kind);
  for (const match of value.matchAll(INTERPOLATION)) {
    names.push(...expressionNames(match[0].slice(2, -2), valueStart + match.index + 2, kind));
  }
  return names;
}

/** An Angular expression is close enough to TypeScript for its parser: a pipe reads as a bitwise or. */
function expressionNames(expression: string, start: number, kind: NameKind): Name[] {
  const sf = ts.createSourceFile('expression.ts', `(${expression})`, ts.ScriptTarget.Latest, true);
  return literalNames(sf, kind, true).map(name => {
    return { ...name, start: name.start + start - 1, end: name.end + start - 1 };
  });
}

/**
 * Names in the string literals under `root`, apart from the ones that are only compared with something. With
 * `objectKeys`, an object literal is an `ngClass` map: its keys are names and its values are conditions.
 */
export function literalNames(root: ts.Node, kind: NameKind, objectKeys = false): Name[] {
  const sf = root.getSourceFile();
  const names: Name[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) {
      names.push(...literalWords(node, sf, kind));
      return;
    }
    // Decorator metadata is read separately, where each string has a known meaning.
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isTypeNode(node) || ts.isDecorator(node)) {
      return;
    }
    if (ts.isConditionalExpression(node)) {
      visit(node.whenTrue);
      visit(node.whenFalse);
      return;
    }
    if (ts.isBinaryExpression(node) && EQUALITY.has(node.operatorToken.kind)) {
      return;
    }
    if (ts.isCaseClause(node)) {
      node.statements.forEach(visit);
      return;
    }
    if (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) {
      if (!objectKeys) {
        ts.forEachChild(node, child => (child === node.name ? undefined : visit(child)));
      } else if (ts.isIdentifier(node.name)) {
        names.push({ kind, text: node.name.text, start: node.name.getStart(sf), end: node.name.end });
      } else {
        visit(node.name);
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return names;
}

function literalWords(node: ts.LiteralLikeNode, sf: ts.SourceFile, kind: NameKind): Name[] {
  const start = node.getStart(sf) + 1;
  const closing = ts.isTemplateHead(node) || ts.isTemplateMiddle(node) ? 2 : 1;
  return words(sf.text.slice(start, node.end - closing), start, kind);
}

function words(text: string, start: number, kind: NameKind): Name[] {
  return Array.from(text.matchAll(/\S+/g), match => {
    return { kind, text: match[0], start: start + match.index, end: start + match.index + match[0].length };
  });
}
