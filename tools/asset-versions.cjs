const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const root = path.resolve(__dirname, '..');
const templates = ['_layouts/default.html', '_includes/advanced-search.html', 'index.html'];
const assets = new Set();
for (const template of templates) {
  const source = fs.readFileSync(path.join(root, template), 'utf8');
  for (const match of source.matchAll(/'(\/assets\/(?:css|js)\/[^']+\.(?:css|js))'/g)) {
    assets.add(match[1]);
  }
}

function assetContent(file) {
  const source = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  return source.replace(/{%\s*include_relative\s+([^\s%]+)\s*%}/g, (_, name) =>
    assetContent(path.resolve(path.dirname(file), name)));
}

const versions = {};
for (const asset of [...assets].sort()) {
  versions[asset] = createHash('sha256').update(assetContent(path.join(root, asset)))
    .digest('hex').slice(0, 16);
}

const manifest = path.join(root, '_data/asset_versions.json');
const json = JSON.stringify(versions, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (!fs.existsSync(manifest) || fs.readFileSync(manifest, 'utf8').replace(/\r\n/g, '\n') !== json) {
    console.error('Asset versions are stale. Run npm run assets:versions.');
    process.exitCode = 1;
  }
} else {
  fs.writeFileSync(manifest, json);
}
