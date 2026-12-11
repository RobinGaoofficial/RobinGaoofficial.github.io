import { chromium, firefox, webkit } from 'playwright';
import { PGlite } from '@electric-sql/pglite';
import { randomBytes, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import sharp from 'sharp';
import { migrate } from '../database/migrate.js';
import { handler } from '../src/server.js';
import { local } from '../local.js';
import templates from '../../../tools/render-interactions.cjs';
// Use a disposable loopback certificate so every engine exercises Secure cookies.
const bundled = 'C:/Program Files/Git/usr/bin/openssl.exe';
const pem = execFileSync(
  existsSync(bundled) ? bundled : 'openssl',
  [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '1',
    '-subj',
    '/CN=127.0.0.1',
    '-addext',
    'subjectAltName=IP:127.0.0.1',
    '-keyout',
    '-',
    '-out',
    '-',
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] },
);
const tls = { key: pem, cert: pem };
const db = new PGlite(),
  mail = [],
  files = new Map();
await migrate(db);
await db.exec('set search_path=robin,public');
process.env.OWNER_BOOTSTRAP = 'true';
process.env.AUTH_SECRET = randomUUID();
const pool = {
  connect: async () => ({ query: db.query.bind(db), release() {} }),
};
const store = {
  put: (key, data) => files.set(key, data),
  get: (key) => files.get(key),
};
let serve,
  queue = Promise.resolve(),
  html;
const app = local((req, res) => (queue = queue.then(() => serve(req, res))));
const server = createServer(tls, (req, res) => app.emit('request', req, res));
const blog = createServer(tls, async (req, res) => {
  const asset = new URL(req.url, 'http://localhost').pathname;
  if (/^\/assets\/css\/(site|interactions)\.css$/.test(asset)) {
    res.setHeader('Content-Type', 'text/css');
    return res.end(await readFile(new URL('../../..' + asset, import.meta.url)));
  }
  if (req.url.startsWith('/assets/js/interactions.js')) {
    res.setHeader('Content-Type', 'text/javascript');
    return res.end(await readFile(new URL('../../../assets/js/interactions.js', import.meta.url)));
  }
  if (req.url.startsWith('/posts/')) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.end(html);
  }
  res.writeHead(404);
  res.end();
});
async function listen(server) {
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return 'https://127.0.0.1:' + server.address().port;
}
const base = await listen(server),
  origin = await listen(blog);
serve = handler({
  pool,
  outside: db,
  store,
  send: (job) => mail.push(job),
  origin,
  base,
});
html = await templates.renderPost({ serverURL: base });
const channel = process.argv[2] || 'chrome';
let browser;
try {
  browser = await (channel === 'webkit' ? webkit : channel === 'firefox' ? firefox : chromium).launch(
    ['chrome', 'msedge'].includes(channel) ? { channel } : {},
  );
  for (const width of [1440, 390, 820, 1180]) {
    const touch = width !== 1440;
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width, height: width === 820 ? 1180 : 820 },
      hasTouch: touch,
      isMobile: touch && channel !== 'firefox',
      colorScheme: width === 390 || width === 1180 ? 'dark' : 'light',
    });
    const page = await context.newPage();
    page.setDefaultTimeout(6500);
    page.on('pageerror', (e) => console.warn(e.message));
    const email = 'owner' + width + '@example.org';
    process.env.OWNER_EMAIL = email;
    await db.query("UPDATE users SET role='reader' WHERE role='owner'");
    await page.goto(origin + '/posts/example.html');
    const click = (name) => {
      const control = page.getByRole('button', { name, exact: true }).first();
      return touch ? control.tap() : control.click();
    };
    try {
      await click('登录 / 注册');
      for (const tab of ['注册', '找回密码']) {
        await page.locator('dialog nav').getByRole('button', { name: tab, exact: true }).click();
        await page.getByText(/请检查垃圾邮件/).waitFor();
      }
      await page.locator('dialog nav').getByRole('button', { name: '登录', exact: true }).click();
      await page.locator('[name=email]').fill(email);
      const password = randomUUID().slice(0, 6);
      await page.locator('[name=password]').fill(password);
      await page.locator('dialog button[type=submit]').click();
      await page.getByLabel('首次注册验证码').waitFor();
      await page.getByText(/请检查垃圾邮件/).waitFor();
      assert.equal(await page.locator('[name=email]').inputValue(), email);
      assert.equal(await page.locator('[name=password]').inputValue(), password);
      await page.locator('[name=name]').fill('Robin');
      await page.locator('[name=code]').fill(mail.at(-1).body.match(/\d{8}/)[0]);
      await page.locator('dialog button[type=submit]').click();
      await page.getByRole('button', { name: '发表评论' }).waitFor();
      await click('Robin');
      const picture = {
        name: 'a.png',
        mimeType: 'image/png',
        buffer: await sharp({
          create: { width: 12, height: 8, channels: 3, background: 'red' },
        })
          .png()
          .toBuffer(),
      };
      // A horizontal red gradient gives the preview a predictable position marker.
      // Keep the other channels noisy to exercise compression with a large file.
      const raw = randomBytes(1800 * 800 * 3);
      for (let i = 0; i < raw.length; i += 3) raw[i] = Math.round(((i / 3) % 1800) * 255 / 1799);
      const large = {
        ...picture,
        buffer: await sharp(raw, {
          raw: { width: 1800, height: 800, channels: 3 },
        })
          .png({ compressionLevel: 0 })
          .toBuffer(),
      };
      assert.ok(large.buffer.length > 3 * 1024 * 1024);
      await page.locator('dialog input[type=file]').setInputFiles(large);
      const crop = page.getByRole('dialog', { name: '裁剪头像' });
      const sample = crop.getByLabel('评论头像预览');
      await sample.waitFor();
      assert.ok(await crop.evaluate((node) => node.scrollWidth <= node.clientWidth));
      assert.equal(await sample.evaluate((node) => getComputedStyle(node).borderRadius), '50%');
      assert.equal((await sample.boundingBox()).width, 36);
      const marker = () => sample.evaluate((node) =>
        node.getContext('2d').getImageData(node.width / 4, node.height / 2, 1, 1).data[0]);
      const original = await marker();
      assert.ok(Math.abs(original - 99) <= 2);
      const frame = crop.locator('.rb-crop-frame canvas');
      await frame.scrollIntoViewIfNeeded();
      const box = await frame.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 4, box.y + box.height / 2, { steps: 4 });
      await page.mouse.up();
      assert.ok(Math.abs((await marker()) - 128) <= 3, 'drag moves the preview');
      await crop.getByRole('button', { name: '重置' }).click();
      await crop.getByLabel('缩放').press('End');
      assert.ok(Math.abs((await marker()) - 120) <= 2, 'zoom updates the preview');
      await crop.getByRole('button', { name: '重置' }).click();
      assert.ok(Math.abs((await marker()) - original) <= 2, 'reset restores the original crop');
      await click('使用头像');
      await page.locator('dialog img[alt=头像]:visible').waitFor();
      assert.equal(
        await page.locator('dialog img[alt=头像]').evaluate((node) => getComputedStyle(node).borderRadius),
        '50%',
      );
      await click('保存资料');
      await page.locator('dialog').waitFor({ state: 'detached' });
      await click('Robin');
      await page.locator('dialog img[alt=头像]:visible').waitFor();
      await click('退出登录');
      await click('登录 / 注册');
      await page.locator('[name=email]').fill(email);
      await page.locator('[name=password]').fill(password);
      await page.locator('dialog button[type=submit]').click();
      await page.getByRole('button', { name: '发表评论' }).waitFor();
      await page.getByLabel('评论排序').selectOption('hot');
      await page.locator('[data-comments] textarea').fill('**欢迎 ' + width + '**');
      await page.locator('[data-comments] input[type=file]').first().setInputFiles(large);
      await click('预览');
      await page.getByText('移除', { exact: true }).waitFor();
      if (touch) await click('发表评论');
      else await page.locator('[data-comments] textarea').press('Control+Enter');
      const single = page
        .locator('[data-comments] section')
        .filter({ hasText: '欢迎 ' + width })
        .locator('.rb-gallery img')
        .first();
      await single.waitFor();
      await single.evaluate((img) => img.decode());
      assert.equal(await single.evaluate((img) => img.naturalWidth), 1600);
      await click('回复');
      await page.getByText('回复 Robin', { exact: true }).waitFor();
      await page.locator('[data-comments] textarea').fill('回复测试');
      await click('发表评论');
      await page.getByText('回复测试', { exact: true }).first().waitFor();
      const source = page
        .locator('[data-comments] section')
        .filter({
          has: page.locator(':scope > div > p', { hasText: /^回复测试$/ }),
        })
        .first();
      const sourceId = await source.getAttribute('id');
      const parentId = await source.locator('xpath=ancestor::section[1]').getAttribute('id');
      const toggle = page.locator('#' + parentId + ' > nav > button[aria-expanded]');
      async function checkToggle(expanded) {
        await toggle.waitFor();
        assert.equal(await toggle.innerText(), expanded ? '收起回复' : '展开回复');
        assert.equal(await toggle.getAttribute('aria-expanded'), String(expanded));
        assert.equal(await page.locator('#' + sourceId).isVisible(), expanded);
      }
      await checkToggle(true);
      await toggle.click();
      await checkToggle(false);
      await toggle.click();
      await source.waitFor();
      await checkToggle(true);
      await source.getByRole('button', { name: '引用', exact: true }).first().click();
      const attribution = page.getByRole('link', { name: '引用 Robin 的评论' });
      await attribution.first().waitFor();
      await page.getByLabel('评论内容').fill('555');
      await click('预览');
      await page.locator('form').getByText('555', { exact: true }).waitFor();
      await click('发表评论');
      const answer = page.locator('[data-comments] section > div > p').filter({ hasText: /^555$/ }).first();
      await answer.waitFor();
      const quoted = answer.locator('..').locator('blockquote').first();
      assert.equal(await quoted.getByRole('link').getAttribute('href'), '#' + sourceId);
      assert.ok(await quoted.getByText('回复测试', { exact: true }).isVisible());
      assert.ok(await quoted.evaluate((node) => parseFloat(getComputedStyle(node).borderLeftWidth) > 0));
      await quoted.getByRole('link').click();
      assert.equal(new URL(page.url()).hash, '#' + sourceId);
      const replyLink = page.url();
      await click('查看图片 1');
      await page.keyboard.press('Escape');
      assert.ok((await page.locator('dialog[open]').count()) === 0);
      await page.locator('[data-comments] textarea').fill('多图测试 ' + width);
      await page.locator('[data-comments] input[type=file]').first().setInputFiles([picture, picture]);
      await page.getByText('移除', { exact: true }).nth(1).waitFor();
      const originalReply = await source.elementHandle();
      await click('发表评论');
      await page.getByText('多图测试 ' + width, { exact: true }).waitFor();
      assert.ok(await originalReply.evaluate(node => node.isConnected), 'unchanged replies stay mounted');
      await page.getByText('回复测试', { exact: true }).first().waitFor();
      assert.equal(await page.getByLabel('评论排序').inputValue(), 'hot');
      await checkToggle(true);
      const pair = page
        .locator('[data-comments] section')
        .filter({ hasText: '多图测试 ' + width })
        .locator('.rb-gallery img');
      // Measure both thumbnails in one layout pass while the page scrolls to the new comment.
      const bounds = await pair.evaluateAll((images) =>
        images.map((img) => img.getBoundingClientRect().toJSON()),
      );
      assert.equal(bounds.length, 2);
      const [a, b] = bounds;
      assert.ok(a.width > 0 && a.y === b.y && b.x >= a.right && b.right <= width, JSON.stringify(bounds));
      if (width === 1440) {
        const phone = await browser.newPage({
          ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, hasTouch: true,
        });
        await phone.goto(origin + '/posts/example.html#comments');
        const draft = phone.getByLabel('评论内容');
        await draft.fill('手机未发送的草稿');
        await page.getByLabel('评论内容').fill('跨设备同步测试');
        await click('发表评论');
        const remote = phone.getByText('跨设备同步测试', { exact: true });
        await remote.waitFor({ timeout: 35000 });
        page.once('dialog', dialog => dialog.accept());
        await page.locator('[data-comments] section').filter({ hasText: '跨设备同步测试' })
          .getByRole('button', { name: '删除', exact: true }).click();
        await remote.waitFor({ state: 'detached', timeout: 35000 });
        assert.equal(await draft.inputValue(), '手机未发送的草稿');
        await phone.context().close();
      }
      await page.reload();
      await page.getByText('多图测试 ' + width, { exact: true }).waitFor();
      assert.ok((await page.locator('[data-comments] section').count()) >= 2);
      await page.goto(replyLink);
      await page.reload();
      await source.waitFor();
      await checkToggle(true);
      await page.goto(base + '/admin/');
      await page.getByText('近 14 天阅读与评论').waitFor();
      for (const area of [
        'comments',
        'users',
        'resources',
        'media',
        'jobs',
        'login',
        'mail',
        'settings',
        'logs',
        'export',
      ]) {
        if (width < 1024) await click('菜单');
        await page.locator('#nav a[href="#' + area + '"]').click();
        await page.waitForFunction(
          (area) =>
            document.querySelector('[aria-current]')?.hash === '#' + area &&
            document.querySelector('#content').children.length > 0,
          area,
        );
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          area + ' overflow',
        );
        if (area === 'comments') {
          await click('隐藏');
          await click('确认');
          await page.getByText('操作已保存').waitFor();
          await click('通过');
          await click('确认');
          await page.locator('dialog').waitFor({ state: 'detached' });
        }
        if (area === 'settings') {
          await click('保存');
          await page.getByText('设置已保存').waitFor();
        }
        if (area === 'export') {
          const download = page.waitForEvent('download');
          await click('导出评论 JSON');
          assert.equal((await download).suggestedFilename(), 'comments.json');
        }
      }
      await page.route(base + '/**', (route) => route.abort());
      await page.goto(origin + '/posts/example.html');
      await page.locator('[data-service-retry]:visible').waitFor();
      assert.ok(await page.locator('[data-share]').isVisible());
      assert.ok(await page.locator('.post-header h1').isVisible());
      console.log(channel, width, 'passed');
    } catch (e) {
      console.error((await page.locator('body').innerText()).slice(-500));
      throw e;
    }
    await context.close();
  }
} finally {
  await browser?.close();
  server.close();
  blog.close();
  await db.close();
}
