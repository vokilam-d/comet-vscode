import { Block, CssSelector, Element, Expansion, HtmlParser } from '@angular/compiler';
import type { Node } from '@angular/compiler';
import { attributeNames, takesAnyClass } from './names';
import type { Name } from './names';

export interface TemplateElement {
  names: Name[];
  /** Some of its classes are computed, so `names` may lack them. */
  anyClass: boolean;
  /** What directive selectors are matched against. */
  selector: CssSelector;
}

/** `offset` is where the template starts in its file. A template with syntax errors gives what could be parsed. */
export function parseTemplate(text: string, offset = 0): TemplateElement[] {
  const elements: TemplateElement[] = [];
  const visit = (nodes: Node[]): void => {
    for (const node of nodes) {
      if (node instanceof Element) {
        elements.push(templateElement(node, text, offset));
        visit(node.children);
      } else if (node instanceof Block) {
        visit(node.children);
      } else if (node instanceof Expansion) {
        node.cases.forEach(item => visit(item.expression));
      }
    }
  };
  visit(new HtmlParser().parse(text, '', {
    tokenizeExpansionForms: true,
    tokenizeBlocks: true,
    tokenizeLet: true,
  }).rootNodes);
  return elements;
}

function templateElement(el: Element, text: string, offset: number): TemplateElement {
  const tag = el.name.replace(/^:\w+:/, '');
  const tagStart = offset + el.startSourceSpan.start.offset + 1;
  const names: Name[] = [{ kind: 'tag', text: tag, start: tagStart, end: tagStart + tag.length }];
  const selector = new CssSelector();
  let anyClass = false;
  selector.setElement(tag);
  for (const attr of el.attrs) {
    // The source text, because the parsed value has its line breaks and entities replaced.
    const valueStart = attr.valueSpan?.start.offset ?? 0;
    const value = attr.valueSpan ? text.slice(valueStart, attr.valueSpan.end.offset) : '';
    names.push(...attributeNames(attr.name, offset + attr.sourceSpan.start.offset, value, offset + valueStart));
    anyClass ||= takesAnyClass(attr.name, value);
    selector.addAttribute(attr.name.replace(/^\*|[[\]()]/g, ''), attr.value);
    if (attr.name === 'class') {
      attr.value.split(/\s+/).filter(Boolean).forEach(name => selector.addClassName(name));
    }
  }
  return { names, anyClass, selector };
}
