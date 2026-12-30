import * as path from 'node:path';
import ts from 'typescript';
import { attributeNames, literalNames, takesAnyClass } from './names';
import type { Name } from './names';

/** A component or directive class. */
export interface Directive {
  file: string;
  selector: string | undefined;
  templateFile: string | undefined;
  inlineTemplate: { text: string; start: number } | undefined;
  styleFiles: string[];
  /** `ViewEncapsulation.None`: the component's styles apply to the whole page. */
  unscoped: boolean;
  /** Classes and ids set on the host element. */
  hostNames: Name[];
  /** Some of the host's classes are computed, so `hostNames` may lack them. */
  anyHostClass: boolean;
}

export interface ScriptFile {
  directives: Directive[];
  /** Classes set through `classList` or `Renderer2`. */
  domNames: Name[];
}

const RELEVANT = /@(?:Component|Directive)\b|\bclassList\b|\b(?:add|remove)Class\b/;

export function parseScript(file: string, text: string): ScriptFile {
  const script: ScriptFile = { directives: [], domNames: [] };
  if (!RELEVANT.test(text)) {
    return script;
  }
  const visit = (node: ts.Node): void => {
    if (ts.isClassDeclaration(node)) {
      const metadata = decoratorArgument(node, 'Component') ?? decoratorArgument(node, 'Directive');
      if (metadata && ts.isObjectLiteralExpression(metadata)) {
        script.directives.push(directive(file, node, metadata));
      }
    } else if (ts.isCallExpression(node) && setsClass(node.expression)) {
      script.domNames.push(...node.arguments.flatMap(argument => literalNames(argument, 'class')));
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true));
  return script;
}

/** The words of every string literal that could be a class or an id; the caller decides whether that is evidence. */
export function scriptStrings(file: string, text: string): Name[] {
  return literalNames(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true), 'class');
}

function setsClass(callee: ts.Expression): boolean {
  if (!ts.isPropertyAccessExpression(callee)) {
    return false;
  }
  const method = callee.name.text;
  return method === 'addClass' || method === 'removeClass'
    || (['add', 'remove', 'toggle', 'replace'].includes(method) && /\bclassList$/.test(callee.expression.getText()));
}

function directive(file: string, node: ts.ClassDeclaration, metadata: ts.ObjectLiteralExpression): Directive {
  const properties = new Map(metadata.properties.filter(ts.isPropertyAssignment)
    .map(property => [property.name.getText(), property.initializer]));
  const resolve = (url: ts.Expression): string[] => {
    return ts.isStringLiteralLike(url) ? [path.resolve(path.dirname(file), url.text)] : [];
  };
  const selector = properties.get('selector');
  const templateUrl = properties.get('templateUrl');
  const template = properties.get('template');
  const styleUrl = properties.get('styleUrl');
  const styleUrls = properties.get('styleUrls');
  return {
    file,
    selector: selector && ts.isStringLiteralLike(selector) ? selector.text : undefined,
    templateFile: templateUrl && resolve(templateUrl)[0],
    inlineTemplate: template && (ts.isStringLiteralLike(template) || ts.isTemplateExpression(template))
      ? { text: template.getText().slice(1, -1), start: template.getStart() + 1 }
      : undefined,
    styleFiles: [
      ...(styleUrl ? resolve(styleUrl) : []),
      ...(styleUrls && ts.isArrayLiteralExpression(styleUrls) ? styleUrls.elements.flatMap(resolve) : []),
    ],
    unscoped: /\bViewEncapsulation\.None\b/.test(properties.get('encapsulation')?.getText() ?? ''),
    ...hostClasses(node, properties.get('host')),
  };
}

function hostClasses(
  node: ts.ClassDeclaration,
  host: ts.Expression | undefined,
): Pick<Directive, 'hostNames' | 'anyHostClass'> {
  const hostNames: Name[] = [];
  let anyHostClass = false;
  if (host && ts.isObjectLiteralExpression(host)) {
    for (const property of host.properties) {
      if (!ts.isPropertyAssignment(property) || !ts.isStringLiteralLike(property.initializer)) {
        continue;
      }
      const quoted = ts.isStringLiteral(property.name);
      const attribute = quoted ? property.name.text : property.name.getText();
      const value = property.initializer.getText().slice(1, -1);
      const nameStart = property.name.getStart() + (quoted ? 1 : 0);
      hostNames.push(...attributeNames(attribute, nameStart, value, property.initializer.getStart() + 1));
      anyHostClass ||= takesAnyClass(attribute, value);
    }
  }
  for (const member of node.members) {
    const binding = decoratorArgument(member, 'HostBinding');
    if (!binding || !ts.isStringLiteralLike(binding)) {
      continue;
    }
    anyHostClass ||= takesAnyClass(`[${binding.text}]`, '');
    if (binding.text.startsWith('class.')) {
      const text = binding.text.slice('class.'.length);
      const start = binding.getStart() + 1 + 'class.'.length;
      hostNames.push({ kind: 'class', text, start, end: start + text.length });
    }
  }
  return { hostNames, anyHostClass };
}

function decoratorArgument(node: ts.Node, name: string): ts.Expression | undefined {
  const decorators = ts.canHaveDecorators(node) ? ts.getDecorators(node) ?? [] : [];
  const call = decorators.map(decorator => decorator.expression)
    .find(expression => ts.isCallExpression(expression) && expression.expression.getText() === name);
  return (call as ts.CallExpression | undefined)?.arguments[0];
}
