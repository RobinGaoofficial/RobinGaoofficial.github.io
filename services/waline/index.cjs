// Authentication is enforced on the server, including direct API requests.
process.env.LOGIN = 'force';
process.env.COMMENT_AUDIT = 'false';
process.env.DISABLE_USERAGENT = 'true';
process.env.DISABLE_REGION = 'true';
process.env.AKISMET_KEY = 'false';
process.env.SITE_NAME = '高彬斌的博客';
process.env.SITE_URL = 'https://gaobinbin.dev';
process.env.IPQPS = '60';

const Application = require('@waline/vercel');
const hiddenProviders = new Set(['weibo', 'twitter', 'facebook']);

// Wrap the dashboard response before Waline registers its own middleware.
think.app.use(async (ctx, next) => {
  await next();
  if (!ctx.path.startsWith('/ui/') || typeof ctx.body !== 'string') return;
  ctx.body = ctx.body.replace(/(window\.oauthServices = )(\[[^\n]*\]);/, (_, assignment, json) => {
    const visible = JSON.parse(json).filter(({ name }) => !hiddenProviders.has(name));
    return assignment + JSON.stringify(visible) + ';';
  });
});
module.exports = Application(require('./comment-policy.cjs'));
