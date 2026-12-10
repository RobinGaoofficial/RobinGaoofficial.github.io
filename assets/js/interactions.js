(function () {
  'use strict';

  function articleIdentity(href) {
    const url = new URL(href);
    url.search = '';
    url.hash = '';
    let path = url.pathname;
    try { path = decodeURI(path); } catch (_) { /* Keep malformed escapes unchanged. */ }
    return { url: url.href, path: path.replace(/%[0-9a-f]{2}/gi, value => value.toUpperCase()) };
  }

  async function shareArticle(data, browser, useNative = true) {
    if (useNative && typeof browser.share === 'function') {
      try { await browser.share(data); return 'shared'; }
      catch (error) { if (error.name === 'AbortError') return 'cancelled'; }
    }
    try {
      if (browser.clipboard && typeof browser.clipboard.writeText === 'function') {
        await browser.clipboard.writeText(data.url);
        return 'copied';
      }
    } catch (_) { /* Offer a selectable link if clipboard access is denied. */ }
    return 'manual';
  }

  async function mount(root) {
    const identity = articleIdentity(root.dataset.url);
    const status = root.querySelector('[data-share-status]');
    const share = root.querySelector('[data-share]');
    const manual = root.querySelector('[data-share-link]');
    const label = share.querySelector('[data-share-label]');
    const options = root.querySelector('[data-share-options]');
    const desktop = options && (/Windows NT/i.test(navigator.userAgent) ||
      window.matchMedia('(hover: hover) and (pointer: fine)').matches);
    if (!desktop && label && typeof navigator.share !== 'function') label.textContent = '复制文章链接';
    share.hidden = false;
    async function performShare(button, useNative) {
      button.disabled = true;
      const result = await shareArticle({ title: root.dataset.title, url: identity.url }, navigator, useNative);
      status.textContent = { shared: '已打开系统分享', copied: '文章链接已复制', cancelled: '', manual: '请手动复制下方文章链接' }[result];
      manual.hidden = result !== 'manual';
      if (!manual.hidden) { manual.value = identity.url; manual.focus(); manual.select(); }
      button.disabled = false;
    }
    if (desktop) {
      const copy = options.querySelector('[data-copy-link]');
      const system = options.querySelector('[data-system-share]');
      system.hidden = typeof navigator.share !== 'function';
      share.setAttribute('aria-controls', options.id);
      share.setAttribute('aria-expanded', 'false');
      share.addEventListener('click', () => {
        options.hidden = !options.hidden;
        share.setAttribute('aria-expanded', String(!options.hidden));
        manual.hidden = true;
        status.textContent = '';
        if (!options.hidden) copy.focus();
      });
      copy.addEventListener('click', () => performShare(copy, false));
      system.addEventListener('click', () => performShare(system, true));
    } else {
      share.addEventListener('click', () => performShare(share, true));
    }


    if (!root.dataset.serverUrl) return;
    const retry = root.querySelector('[data-service-retry]');
    const message = root.querySelector('[data-service-status]');
    async function connect() {
      retry.hidden = true;
      message.textContent = '正在加载讨论…';
      try {
        const service = await import(new URL('/discussion.js', root.dataset.serverUrl).href);
        await service.mount(root);
        message.textContent = '';
      } catch {
        message.textContent = '讨论暂时无法加载，请稍后重试。';
        retry.hidden = false;
      }
    }
    retry.onclick = connect;
    await connect();
  }
  if (typeof module === 'object') module.exports = { articleIdentity, shareArticle };
  if (typeof document !== 'undefined') {
    const root = document.querySelector('[data-post-interactions]');
    if (root) mount(root);
  }
})();
