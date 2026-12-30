import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile, writeFile } from 'node:fs/promises';
import { selectAll } from 'css-select';
import { render } from 'dom-serializer';
import { parseDocument } from 'htmlparser2';

const repositoryRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const xml = { xmlMode: true };
const $ = (selector, document) => selectAll(selector, document, xml);

function geometry(document) {
  return $('*', document).map(element => ({
    name: element.name,
    attributes: Object.entries(element.attribs).filter(([name]) => name !== 'fill'),
    text: element.children.filter(node => node.type === 'text').map(node => node.data),
  }));
}

for (const name of ['citegeo-lockup', 'citegeo-emblem']) {
  const source = path.join(repositoryRoot, 'assets/brand', `${name}.svg`);
  const target = path.join(repositoryRoot, 'assets/brand', `${name}-light.svg`);
  const original = parseDocument(await readFile(source, 'utf8'), xml);
  const result = parseDocument(render(original, xml), xml);
  assert.equal($('svg', result).length, 1, `${name}: exactly one SVG required`);
  assert.equal($('image, script, style, [style]', result).length, 0, `${name}: expected plain vector artwork`);
  for (const element of $('[fill]', result)) {
    if (element.attribs.fill !== 'none') element.attribs.fill = '#1C1914';
  }
  assert.deepEqual(geometry(result), geometry(original), `${name}: non-fill geometry changed`);
  const serialized = render(result, xml);
  assert.deepEqual(geometry(parseDocument(serialized, xml)), geometry(original), `${name}: serialization changed geometry`);
  await writeFile(target, `${serialized}\n`);
  console.log(`Generated assets/brand/${name}-light.svg (fill only; original path strings retained).`);
}
