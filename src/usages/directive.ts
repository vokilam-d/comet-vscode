import * as path from 'node:path';
import ts from 'typescript';
import { attributeNames, literalNames } from './names';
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

/** Every string literal that could hold a class or id; the caller decides whether that is evidence enough. */
export function scriptStrings(file: string, text: string, kind: 'class' | 'id'): Name[] {
  return literalNames(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true), kind);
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
    hostNames: hostNames(node, properties.get('host')),
  };
}

function hostNames(node: ts.ClassDeclaration, host: ts.Expression | undefined): Name[] {
  const names: Name[] = [];
  if (host && ts.isObjectLiteralExpression(host)) {
    for (const property of host.properties) {
      if (!ts.isPropertyAssignment(property) || !ts.isStringLiteralLike(property.initializer)) {
        continue;
      }
      const quote = ts.isStringLiteral(property.name) ? 1 : 0;
      names.push(...attributeNames(
        ts.isStringLiteral(property.name) ? property.name.text : property.name.getText(),
        property.name.getStart() + quote,
        property.initializer.getText().slice(1, -1),
        property.initializer.getStart() + 1,
      ));
    }
  }
  for (const member of node.members) {
    const binding = decoratorArgument(member, 'HostBinding');
    if (binding && ts.isStringLiteralLike(binding) && binding.text.startsWith('class.')) {
      const text = binding.text.slice('class.'.length);
      const start = binding.getStart() + 1 + 'class.'.length;
      names.push({ kind: 'class', text, start, end: start + text.length });
    }
  }
  return names;
}

function decoratorArgument(node: ts.Node, name: string): ts.Expression | undefined {
  const decorators = ts.canHaveDecorators(node) ? ts.getDecorators(node) ?? [] : [];
  const call = decorators.map(decorator => decorator.expression)
    .find(expression => ts.isCallExpression(expression) && expression.expression.getText() === name);
  return (call as ts.CallExpression | undefined)?.arguments[0];
}
