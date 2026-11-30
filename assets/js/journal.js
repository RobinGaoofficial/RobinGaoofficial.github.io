(() => {
  const dialog = document.querySelector('#searchDialog');
  const input = document.querySelector('#searchInput');
  const results = document.querySelector('#searchResults');
  const menu = document.querySelector('#menuBtn');
  const nav = document.querySelector('#nav');
  let records;
  let pending;

  function showMessage(text) {
    const message = document.createElement('p');
    message.className = 'empty';
    message.textContent = text;
    results.replaceChildren(message);
  }

  function search() {
    if (!records) return;
    const query = input.value.trim().toLowerCase();
    const found = query ? records.filter(post => post.search.includes(query)) : records.slice(0, 4);
    if (!found.length) return showMessage('没有找到相关文章。');
    const links = found.map(post => {
      const link = document.createElement('a');
      const title = document.createElement('strong');
      const info = document.createElement('small');
      link.href = post.url;
      title.textContent = post.title;
      info.textContent = post.date + ' · ' + post.categories.join(' · ');
      link.append(title, info);
      return link;
    });
    results.replaceChildren(...links);
  }

  document.querySelector('#searchBtn').addEventListener('click', async () => {
    dialog.showModal();
    input.value = '';
    input.focus();
    if (!records) {
      showMessage('正在读取文章…');
      try {
        pending ??= fetch(dialog.dataset.index).then(response => {
          if (!response.ok) throw Error('Index unavailable');
          return response.json();
        });
        records = (await pending).map(post => ({...post, search:
          [post.title, post.summary, post.text, ...post.categories, ...(post.tags || [])].join(' ').toLowerCase()}));
      } catch {
        pending = null;
        return showMessage('未能读取文章，请关闭后重试。');
      }
    }
    search();
  });
  input.addEventListener('input', search);
  document.querySelector('#closeSearch').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  results.addEventListener('click', event => { if (event.target.closest('a')) dialog.close(); });
  menu.addEventListener('click', () => menu.setAttribute('aria-expanded', String(nav.classList.toggle('open'))));
  window.addEventListener('pageshow', () => {
    nav.classList.remove('open');
    menu.setAttribute('aria-expanded','false');
  });
  document.querySelector('#topBtn').addEventListener('click', () => window.scrollTo({top:0,
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'}));

  const index = document.querySelector('[data-topic-index]');
  if (index) {
    const heading = document.querySelector('.page-head h1');
    const description = document.querySelector('.page-head p');
    const intro = description.textContent;
    function filter() {
      let selected = '';
      try { selected = decodeURIComponent(location.hash.slice(1)); } catch {}
      let count = 0;
      for (const row of index.querySelectorAll('.post-row')) {
        row.hidden = !!selected && !JSON.parse(row.dataset.categories).includes(selected);
        if (!row.hidden) count++;
      }
      for (const chip of index.querySelectorAll('.chip')) {
        const active = (chip.dataset.topic || '') === selected;
        chip.classList.toggle('active', active);
        if (active) chip.setAttribute('aria-current','page');
        else chip.removeAttribute('aria-current');
      }
      heading.textContent = selected || '分类';
      description.textContent = selected ? count + ' 篇相关文章' : intro;
      index.querySelector('.empty').hidden = count !== 0;
    }
    window.addEventListener('hashchange', filter);
    filter();
  }

  // Preserve bookmarked lists and their filters after the search UI moved.
  const params = new URLSearchParams(location.search);
  if (document.querySelector('.masthead,.year') && ['q','search','tag','category','month','from','to','sort','page','year'].some(key => params.has(key))) {
    if (params.has('year')) params.set('month', [params.get('year'),params.get('month')].filter(Boolean).join('-'));
    location.replace(new URL('search.html?' + params + location.hash, location.href));
  }
  const back = document.querySelector('.article .back');
  const listKey = 'journal-return-list';
  if (!back) {
    document.addEventListener('click', event => {
      const link = event.target.closest('a[href]');
      if (!link || link.origin !== location.origin) return;
      try {
        sessionStorage.setItem(listKey, JSON.stringify({list:location.href, target:link.href, y:scrollY}));
      } catch {}
    });
    window.addEventListener('pageshow', () => {
      try {
        const saved = JSON.parse(sessionStorage.getItem(listKey));
        if (saved?.list === location.href) window.scrollTo({top:saved.y, behavior:'instant'});
      } catch {}
    });
  } else if (document.referrer) {
    const source = new URL(document.referrer);
    if (source.origin === location.origin) {
      back.href = source.href;
      try {
        const saved = JSON.parse(sessionStorage.getItem(listKey));
        if (saved && new URL(saved.target).pathname === location.pathname &&
            new URL(saved.list).origin === location.origin) back.href = saved.list;
      } catch {}
    }
  }
  const copy = document.querySelector('[data-copy-article]');
  copy?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(location.href); copy.textContent = '已复制链接'; }
    catch { window.prompt('复制文章链接', location.href); }
  });
})();
