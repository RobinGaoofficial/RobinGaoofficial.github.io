const fs = require('node:fs');
const dashboard = require.resolve('@waline/vercel/src/middleware/dashboard.js');
const source = fs.readFileSync(dashboard, 'utf8');
const original = 'JSON.stringify(ctx.state.oauthServices || [])';
const filtered = "JSON.stringify((ctx.state.oauthServices || []).filter(({ name }) => name !== 'weibo'))";

if (!source.includes(filtered)) {
  if (!source.includes(original)) throw new Error('Waline dashboard template changed');
  // Replace the file so a hoisted dependency cannot mutate a shared pnpm hard link.
  fs.writeFileSync(dashboard + '.tmp', source.replace(original, filtered));
  fs.renameSync(dashboard + '.tmp', dashboard);
}
