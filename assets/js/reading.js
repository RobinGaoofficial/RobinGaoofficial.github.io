(() => {
  const prose = document.querySelector('.prose');
  if (!prose) return;

  // Kramdown emits \[...\] for display math. Single-dollar Obsidian spans
  // survive as text. Skip code, native MathML, and escaped/currency dollars.
  const mathModule = new URL('../vendor/katex/katex.mjs', document.currentScript.src);
  const pendingMath = [];
  const walker = document.createTreeWalker(prose, NodeFilter.SHOW_TEXT);
  const delimiters = /(?<!\\)(?:\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|\$\$([\s\S]*?)(?<!\\)\$\$|\$(?![\s$])((?:\\.|[^$\n\\])+?)(?<![\s\\])\$(?![\d$]))/gu;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.parentElement.closest('pre,code,kbd,samp,script,style,textarea,math')) continue;
    for (const match of node.data.matchAll(delimiters)) {
      const tex = match[1] ?? match[2] ?? match[3] ?? match[4];
      if (match[4] && /^\d[\d,.]*\s+(?:[A-Za-z]{2,}|\p{Script=Han})/u.test(tex)) continue;
      pendingMath.push({node, index: match.index, length: match[0].length, tex,
        display: match[1] !== undefined || match[3] !== undefined});
    }
  }
  for (const script of prose.querySelectorAll('script[type^="math/tex"]')) {
    pendingMath.push({node: script, tex: script.textContent, display: script.type.includes('display')});
  }
  if (pendingMath.length) {
    import(mathModule.href).then(({default: katex}) => {
      // Work backwards so earlier character offsets stay valid.
      for (const {node, index, length, tex, display} of pendingMath.reverse()) {
        const wrapper = document.createElement('span');
        wrapper.className = display ? 'math-block' : 'math-inline';
        try {
          katex.render(tex, wrapper, {displayMode: display, output: 'mathml', trust: false});
        } catch {
          continue;
        }
        if (node.nodeType === Node.TEXT_NODE) {
          node.splitText(index + length);
          node.splitText(index).replaceWith(wrapper);
        } else {
          node.replaceWith(wrapper);
        }
      }
    }).catch(() => { /* Keep readable source when an offline request fails. */ });
  }

  // A pixel offset belongs to the old typesetting. Keep a passage reference
  // for history restores that change the article's style while it is away.
  window.addEventListener('pagehide', () => {
    const blocks = Array.from(prose.children);
    const index = blocks.findIndex(el => el.getBoundingClientRect().bottom > 0);
    const box = blocks[index]?.getBoundingClientRect();
    const passage = scrollY > 0 && box?.height && box.top < innerHeight
      ? {index, style: document.documentElement.dataset.style, top: Math.max(0, box.top),
        fraction: Math.max(0, -box.top / box.height)} : null;
    try { history.replaceState({...history.state, blogPassage: passage}, ''); } catch (_) {}
  });

  window.addEventListener('pageshow', () => {
    const saved = history.state?.blogPassage;
    if (!saved || saved.style === document.documentElement.dataset.style) return;
    const block = prose.children[saved.index];
    if (!block) return;
    const stop = new AbortController();
    for (const event of ['wheel','pointerdown','touchstart','keydown','pagehide','hashchange']) {
      window.addEventListener(event, () => stop.abort(), {once:true, passive:true, signal:stop.signal});
    }
    function align() {
      if (stop.signal.aborted) return;
      const box = block.getBoundingClientRect();
      scrollBy({top: box.top + saved.fraction * box.height - saved.top, behavior:'instant'});
    }
    requestAnimationFrame(() => {
      align();
      document.fonts.ready.then(() => requestAnimationFrame(() => { align(); stop.abort(); }));
    });
  });
  for (const paragraph of prose.querySelectorAll(':scope > p + p')) {
    const text = paragraph.textContent.trim();
    if (/^[“‘「『（《〈【]*\p{Script=Han}/u.test(text) &&
        !paragraph.querySelector('img, picture, video, math, mjx-container, .MathJax, .katex, .math, script[type^="math/tex"]')) {
      paragraph.classList.add('book-paragraph');
    }
  }

  for (const image of prose.querySelectorAll('img:not([loading])')) image.loading = 'lazy';

  // Native anchors keep the directory useful with keyboard navigation and history.
  const article = prose.closest('.article-layout');
  const headings = Array.from(prose.querySelectorAll('h2,h3'));
  if (article && headings.length >= 2) {
    const desktop = document.createElement('aside');
    desktop.className = 'toc';
    const title = document.createElement('h3');
    title.textContent = '文章目录 / CONTENTS';
    desktop.append(title);
    const mobile = document.createElement('details');
    mobile.className = 'mobile-toc';
    const summary = document.createElement('summary');
    summary.textContent = '文章目录';
    mobile.append(summary);
    const links = [];
    for (const [i, heading] of headings.entries()) {
      if (!heading.id) {
        let id = 'section-' + i;
        while (document.getElementById(id)) id += '-';
        heading.id = id;
      }
      const link = document.createElement('a');
      link.href = '#' + encodeURIComponent(heading.id);
      link.textContent = heading.textContent;
      desktop.append(link);
      mobile.append(link.cloneNode(true));
      links.push(link);
    }
    article.append(desktop);
    prose.before(mobile);
    let scheduled = false;
    function highlight() {
      scheduled = false;
      let current = 0;
      headings.forEach((heading, i) => { if (heading.getBoundingClientRect().top <= 40) current = i; });
      links.forEach((link,i) => {
        if (i === current) link.setAttribute('aria-current','location');
        else link.removeAttribute('aria-current');
      });
    }
    window.addEventListener('scroll', () => {
      if (!scheduled) requestAnimationFrame(highlight);
      scheduled = true;
    }, {passive:true});
    highlight();
  }

  if (!article && prose.closest('.reading-wrap') && headings.length >= 2) {
    const wide = window.matchMedia('(min-width: 1120px)');
    const section = document.createElement('div');
    section.className = 'reading-sections';
    prose.before(section);
    const directory = document.createElement('aside');
    directory.className = 'article-toc';
    const title = document.createElement('strong');
    title.textContent = '本文目录';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.textContent = '目录';
    toggle.setAttribute('aria-controls', 'section-navigation');
    directory.append(title, toggle);
    const nav = document.createElement('nav');
    nav.setAttribute('aria-label', '本文目录');
    nav.id = 'section-navigation';
    const list = document.createElement('ol');
    const links = new Map();
    for (const [index, heading] of headings.entries()) {
      let base = heading.id || heading.textContent.trim().toLowerCase()
        .replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-') || `section-${index + 1}`;
      let id = base;
      let suffix = 2;
      while (document.getElementById(id) && document.getElementById(id) !== heading) id = `${base}-${suffix++}`;
      heading.id = id;
      const item = document.createElement('li');
      if (heading.tagName === 'H3') item.className = 'toc-subheading';
      const link = document.createElement('a');
      link.href = '#' + encodeURIComponent(id);
      link.textContent = heading.textContent;
      links.set(heading, link);
      item.append(link);
      list.append(item);
    }
    nav.append(list);
    directory.append(nav);
    section.append(directory, prose);
    prose.closest('.reading-wrap').classList.add('with-toc');
    function expand(open) {
      toggle.setAttribute('aria-expanded', String(open));
      nav.hidden = !wide.matches && !open;
    }
    expand(false);
    toggle.addEventListener('click', () => expand(nav.hidden));
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !wide.matches && !nav.hidden) {
        expand(false);
        toggle.focus({preventScroll: true});
      }
    });
    nav.addEventListener('click', event => {
      const link = event.target.closest('a');
      if (!link || wide.matches || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      expand(false);
      const target = document.getElementById(decodeURIComponent(link.hash.slice(1)));
      target.tabIndex = -1;
      target.focus({preventScroll: true});
    });

    let active;
    let pending = false;
    let previousWide = wide.matches;
    let position;
    function updateChapter() {
      pending = false;
      if (previousWide !== wide.matches) {
        expand(false);
        previousWide = wide.matches;
        if (position) {
          const rect = position.block.getBoundingClientRect();
          window.scrollBy({top: rect.top + rect.height * position.fraction - 100, behavior: 'instant'});
        }
      }
      const bounds = prose.getBoundingClientRect();
      const block = document.elementFromPoint(bounds.left + bounds.width / 2, 100)?.closest('.prose > *');
      position = null;
      if (block) {
        const rect = block.getBoundingClientRect();
        if (rect.height) position = {block, fraction: (100 - rect.top) / rect.height};
      }
      const top = wide.matches ? 56 : 100;
      let current = headings[0];
      for (const heading of headings) {
        if (heading.getBoundingClientRect().top > top) break;
        current = heading;
      }
      if (current === active) return;
      if (active) links.get(active).removeAttribute('aria-current');
      links.get(current).setAttribute('aria-current', 'location');
      active = current;
    }
    function scheduleChapter() {
      if (!pending) requestAnimationFrame(updateChapter);
      pending = true;
    }
    window.addEventListener('scroll', scheduleChapter, {passive: true});
    window.addEventListener('resize', scheduleChapter);
    wide.addEventListener('change', scheduleChapter);
    updateChapter();
  }

  for (const pre of prose.querySelectorAll('pre')) {
    const code = pre.querySelector('code') || pre;
    const frame = document.createElement('div');
    frame.className = 'code-frame';
    const toolbar = document.createElement('div');
    toolbar.className = 'code-toolbar';
    const hint = document.createElement('span');
    hint.className = 'copy-status';
    hint.setAttribute('role', 'status');
    const language = (code.className + ' ' + (pre.closest('[class*="language-"]')?.className || '')).match(/language-([\w+-]+)/);
    hint.textContent = language ? language[1] : '代码';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'copy-code';
    button.textContent = '复制代码';
    button.setAttribute('aria-label', '复制这段代码');
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
        await navigator.clipboard.writeText(code.textContent);
        hint.textContent = '已复制';
      } catch (_) {
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(code);
        selection.removeAllRanges();
        selection.addRange(range);
        hint.textContent = '自动复制不可用，代码已选中，请手动复制';
      } finally {
        button.disabled = false;
      }
    });
    pre.before(frame);
    toolbar.append(hint, button);
    frame.append(toolbar, pre);
  }

  // The native modal supplies focus trapping, Escape, and an inert page behind it.
  if (typeof HTMLDialogElement === 'undefined' || !HTMLDialogElement.prototype.showModal) return;
  const images = Array.from(prose.querySelectorAll('img')).filter(img => !img.closest('a, button'));
  if (!images.length) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'image-dialog';
  dialog.setAttribute('aria-label', '图片预览');
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'image-close';
  close.textContent = '关闭 ×';
  close.setAttribute('aria-label', '关闭图片预览');
  const large = document.createElement('img');
  const caption = document.createElement('p');
  caption.className = 'image-caption';
  dialog.append(close, large, caption);
  document.body.append(dialog);
  let trigger;
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => {
    document.body.classList.remove('image-open');
    trigger?.focus({preventScroll: true});
  });
  for (const img of images) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'image-zoom-trigger';
    if (img.dataset.blogLayout === 'true') {
      button.style.width = img.style.width;
      button.style.margin = img.style.margin;
      button.style.cssFloat = img.style.cssFloat;
      button.dataset.blogWrap = img.dataset.blogWrap || 'false';
      img.style.cssFloat = 'none';
      img.dataset.blogWrapped = 'true';
      img.style.width = '100%';
      img.style.margin = '0';
    }
    button.setAttribute('aria-label', '放大图片' + (img.alt ? '：' + img.alt : ''));
    img.before(button);
    button.append(img);
    button.addEventListener('click', () => {
      trigger = button;
      large.src = img.currentSrc || img.src;
      large.alt = img.alt;
      caption.textContent = img.alt;
      caption.hidden = !img.alt;
      dialog.showModal();
      document.body.classList.add('image-open');
      close.focus();
    });
  }
})();
