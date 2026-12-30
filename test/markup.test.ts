import test from "node:test";
import assert from "node:assert/strict";
import type { AnyNode } from "domhandler";
import { attribute, Markup, MARKUP_LIMITS, textOf } from "../src/utils/markup.js";

function depthOf(root: AnyNode): number {
  let deepest = 0;
  const pending: Array<{ node: AnyNode; depth: number }> = [{ node: root, depth: 0 }];
  for (let item = pending.pop(); item; item = pending.pop()) {
    deepest = Math.max(deepest, item.depth);
    if ("children" in item.node) for (const child of item.node.children) pending.push({ node: child, depth: item.depth + 1 });
  }
  return deepest;
}

test("a page reads its title, meta and text the way a browser parses it", () => {
  const page = Markup.html('<title> Acme &amp; Co </title><meta name="description" content="Tools"><p>One</p><script>x()</script>');
  assert.equal(textOf(page.first("title")), " Acme & Co ");
  assert.equal(attribute(page.first('meta[name="description"]'), "content"), "Tools");
  assert.equal(page.text("body"), "Onex()");
  page.remove("script");
  assert.equal(page.text("body"), "One");
});

test("text inserted after blocks separates words that markup ran together", () => {
  const page = Markup.html("<h2>Pricing</h2><p>Chartink</p>");
  page.insertTextAfter("h2,p", " ");
  assert.equal(page.text("body"), "Pricing Chartink ");
});

test("XML element names keep their case", () => {
  const listing = Markup.xml("<R><Contents><Key>a/b</Key></Contents><IsTruncated>false</IsTruncated></R>");
  assert.deepEqual(listing.all("Contents > Key").map(textOf), ["a/b"]);
  assert.equal(textOf(listing.first("IsTruncated")), "false");
  assert.equal(listing.first("key"), null);
});

test("a deeply nested page is cut at the depth limit and still reads", () => {
  const depth = 100_000;
  const page = Markup.html(`${"<div>".repeat(depth)}deep${"</div>".repeat(depth)}<p>after</p>`);
  assert.ok(depthOf(page.root) <= MARKUP_LIMITS.maxDepth + 1);
  assert.equal(page.text("p"), "after");
  assert.ok(page.all("div").length <= MARKUP_LIMITS.maxDepth);
});

test("a very wide page is read only up to the length limit", () => {
  const page = Markup.html("<p>x</p>".repeat(1_000_000));
  const read = page.all("p").length;
  assert.equal(read, Math.ceil(MARKUP_LIMITS.maxLength / "<p>x</p>".length));
  page.insertTextAfter("p", " ");
  assert.equal(page.text("body").length, read * 2);
  page.remove("p");
  assert.equal(page.text("body").length, read);
  assert.equal(page.all("p").length, 0);
});

test("deeply nested XML is refused rather than parsed in quadratic time", () => {
  const depth = 100_000;
  assert.throws(() => Markup.xml(`${"<a>".repeat(depth)}${"</a>".repeat(depth)}`), { message: "XML nests deeper than 512 elements" });
  assert.equal(Markup.xml(`${"<a>".repeat(512)}x${"</a>".repeat(512)}`).text(), "x");
});
