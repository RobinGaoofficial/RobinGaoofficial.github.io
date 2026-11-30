const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const pkg = require('../package.json');

test('the self-hosted math renderer matches the exact installed release', async () => {
  const vendor = path.resolve('assets/vendor/katex/katex.mjs');
  const upstream = path.join(path.dirname(require.resolve('katex')), 'katex.mjs');
  assert.ok(fs.readFileSync(vendor).equals(fs.readFileSync(upstream)));
  const { default: katex } = await import(pathToFileURL(vendor).href);
  assert.equal(katex.version, pkg.dependencies.katex);
  const html = katex.renderToString('\\frac{a_1}{b^2}', {output:'mathml'});
  assert.match(html, /<mfrac>/);
  assert.match(html, /<msub>/);
  assert.match(html, /<msup>/);
});
