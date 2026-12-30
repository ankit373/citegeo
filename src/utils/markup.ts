import { selectAll, selectOne } from "css-select";
import { type AnyNode, type ChildNode, type Document, DomHandler, type Element, hasChildren, type ParentNode, Text } from "domhandler";
import { textContent } from "domutils";
import { Parser } from "htmlparser2";
import { parse } from "parse5";
import { adapter } from "parse5-htmlparser2-tree-adapter";

export type { Element };

export interface MarkupLimits {
  maxLength: number;
  maxDepth: number;
}

/** Pages come from sites we do not control. Blink stops nesting at 512 too. */
export const MARKUP_LIMITS: MarkupLimits = { maxLength: 2_000_000, maxDepth: 512 };

/** A parsed page or XML body, read with CSS selectors. */
export class Markup {
  private constructor(
    readonly root: Document,
    private readonly xmlMode: boolean,
  ) {}

  /** Parsed the way a browser would. Text past maxLength and elements nested
   * past maxDepth are not read. */
  static html(source: string, limits: MarkupLimits = MARKUP_LIMITS): Markup {
    const document = parse(source.slice(0, limits.maxLength), { treeAdapter: adapter, scriptingEnabled: true });
    return new Markup(prune(document, limits.maxDepth), false);
  }

  /** Element names keep their case. Throws past maxDepth: the XML parser is
   * quadratic in depth, so a deep body is refused before it costs anything. */
  static xml(source: string, limits: MarkupLimits = MARKUP_LIMITS): Markup {
    const handler = new DepthLimitedHandler(limits.maxDepth);
    new Parser(handler, { xmlMode: true }).end(source.slice(0, limits.maxLength));
    return new Markup(handler.root, true);
  }

  all(selector: string, within: AnyNode = this.root): Element[] {
    return selectAll<AnyNode, Element>(selector, within, { xmlMode: this.xmlMode });
  }

  first(selector: string, within: AnyNode = this.root): Element | null {
    return selectOne<AnyNode, Element>(selector, within, { xmlMode: this.xmlMode });
  }

  /** Every match's text, joined, or the whole document's. */
  text(selector?: string): string {
    return selector === undefined ? textContent(this.root) : textContent(this.all(selector));
  }

  remove(selector: string): void {
    const matches = this.all(selector);
    rewriteParents(matches, (child, matched) => (matched ? [] : [child]));
    for (const element of matches) element.parent = element.prev = element.next = null;
  }

  insertTextAfter(selector: string, text: string): void {
    rewriteParents(this.all(selector), (child, matched) => (matched ? [child, new Text(text)] : [child]));
  }
}

export function attribute(element: Element | null | undefined, name: string): string | undefined {
  return element?.attribs[name];
}

export function textOf(node: AnyNode | null | undefined): string {
  return node ? textContent(node) : "";
}

/** One pass per parent. Splicing per match is quadratic on a wide page. */
function rewriteParents(matches: Element[], replace: (child: ChildNode, matched: boolean) => ChildNode[]): void {
  const matched = new Set<ChildNode>(matches);
  const parents = new Set<ParentNode>();
  for (const element of matches) if (element.parent) parents.add(element.parent);
  for (const parent of parents) {
    const children = parent.children.flatMap((child) => replace(child, matched.has(child)));
    children.forEach((child, index) => {
      child.parent = parent;
      child.prev = children[index - 1] ?? null;
      child.next = children[index + 1] ?? null;
    });
    parent.children = children;
  }
}

class DepthLimitedHandler extends DomHandler {
  private depth = 0;

  constructor(private readonly maxDepth: number) {
    super();
  }

  override onopentag(name: string, attribs: Record<string, string>): void {
    this.depth += 1;
    if (this.depth > this.maxDepth) throw new Error(`XML nests deeper than ${this.maxDepth} elements`);
    super.onopentag(name, attribs);
  }

  override onclosetag(): void {
    this.depth -= 1;
    super.onclosetag();
  }
}

function prune(document: Document, maxDepth: number): Document {
  const pending: Array<{ node: ParentNode; depth: number }> = [{ node: document, depth: 0 }];
  for (let item = pending.pop(); item; item = pending.pop()) {
    if (item.depth >= maxDepth) {
      item.node.children = [];
      continue;
    }
    for (const child of item.node.children) {
      if (hasChildren(child)) pending.push({ node: child, depth: item.depth + 1 });
    }
  }
  return document;
}
