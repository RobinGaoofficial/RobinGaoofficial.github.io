
/* Minimal light/dark toggle with system preference. */
(() => {
  const media = window.matchMedia(
    '(prefers-color-scheme: dark)'
  );

  const valid = value =>
    ['system', 'light', 'dark'].includes(value)
      ? value
      : 'system';

  let preference = 'system';
  let button = null;

  try {
    preference = valid(localStorage.getItem('blog-theme'));
  } catch (_) {}

  function currentTheme() {
    return preference === 'system'
      ? (media.matches ? 'dark' : 'light')
      : preference;
  }

  function apply() {
    const theme = currentTheme();

    document.documentElement.dataset.theme = theme;

    if (!button) return;

    const description = preference === 'system'
      ? `跟随系统，当前${theme === 'dark' ? '深色' : '浅色'}`
      : `当前${theme === 'dark' ? '深色' : '浅色'}`;

    const next = theme === 'dark' ? '浅色' : '深色';

    button.setAttribute(
      'aria-label',
      `${description}；点击切换到${next}模式；长按或右键恢复跟随系统`
    );

    button.title =
      `${description} · 点击切换${next}；右键或长按恢复跟随系统`;
  }

  function setPreference(value) {
    preference = valid(value);

    try {
      if (preference === 'system') {
        localStorage.removeItem('blog-theme');
      } else {
        localStorage.setItem('blog-theme', preference);
      }
    } catch (_) {}

    apply();
  }

  // Apply before the page is painted.
  apply();

  // Follow operating-system changes in automatic mode.
  media.addEventListener('change', () => {
    if (preference === 'system') apply();
  });

  // Synchronize other open tabs.
  window.addEventListener('storage', event => {
    if (event.key === 'blog-theme' || event.key === null) {
      preference = valid(
        event.key === null ? null : event.newValue
      );
      apply();
    }
  });

  function bind() {
    const isJournal = document.documentElement.dataset.style === 'journal';
    function reconcileLayout() {
      try {
        if ((localStorage.getItem('blog-style') === 'journal') !== isJournal) location.reload();
      } catch {}
    }
    window.addEventListener('storage', event => {
      if (event.key === 'blog-style' || event.key === null) reconcileLayout();
    });
    window.addEventListener('pageshow', event => { if (event.persisted) reconcileLayout(); });
    bindStyleChoice();
    button = document.querySelector('#theme-toggle');
    if (!button) return;

    button.hidden = false;
    apply();

    let press = null;
    let consumeClick = false;

    function finish() {
      if (!press) return;
      const { id, timer } = press;
      press = null;
      clearTimeout(timer);
      button.removeAttribute('data-hold');
      button.style.removeProperty('--cloud-x');
      if (button.hasPointerCapture(id)) button.releasePointerCapture(id);
    }
    function cancel() {
      if (press) consumeClick = true;
      finish();
    }
    function track(event) {
      const dx = event.clientX - press.x;
      const dy = event.clientY - press.y;
      if ((!press.held && Math.hypot(dx, dy) > 8) || Math.abs(dy) > 16) {
        cancel();
        return;
      }
      if (!press.held) return;
      if (Math.hypot(dx, dy) > 8) press.moved = true;
      button.style.setProperty('--cloud-x', Math.max(-72, Math.min(0, dx)) + 'px');
      button.dataset.hold = dx <= -64 ? 'ready' : 'held';
    }

    document.addEventListener('pointerdown', event => {
      if (press && event.pointerId !== press.id) cancel();
    }, true);
    button.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0 || press) return;
      consumeClick = false;
      press = { id: event.pointerId, x: event.clientX, y: event.clientY, held: false, moved: false };
      button.setPointerCapture(press.id);
      press.timer = setTimeout(() => {
        press.held = true;
        consumeClick = true;
        button.dataset.hold = 'held';
      }, 500);
    });
    button.addEventListener('pointermove', event => {
      if (press?.id === event.pointerId) track(event);
    });
    button.addEventListener('pointerup', event => {
      if (press?.id !== event.pointerId) return;
      track(event);
      if (!press) return;
      const openCloud = button.dataset.hold === 'ready';
      const restore = press.held && !press.moved;
      finish();
      if (openCloud) window.open('https://cloud.gaobinbin.dev/', '_blank', 'noopener,noreferrer');
      else if (restore) setPreference('system');
    });
    for (const type of ['pointercancel', 'lostpointercapture']) {
      button.addEventListener(type, event => { if (event.pointerId === press?.id) cancel(); });
    }
    window.addEventListener('blur', cancel);
    document.addEventListener('keydown', event => { if (event.key === 'Escape') cancel(); });
    button.addEventListener('contextmenu', event => {
      event.preventDefault();
      if (event.pointerType === 'touch' || press) return;
      setPreference('system');
    });
    button.addEventListener('click', event => {
      if (consumeClick && event.detail !== 0) return;
      setPreference(event.shiftKey ? 'system' : currentTheme() === 'dark' ? 'light' : 'dark');
    });

  }

  function bindStyleChoice() {
    const choice = document.getElementById('style-choice');
    if (!choice) return;
    const root = document.documentElement;
    function preference() {
      try { return localStorage.getItem('blog-style'); } catch (_) { return null; }
    }
    function updateMenu(manual) {
      const auto = choice.querySelector('[value="auto"]');
      auto.textContent = manual ? '自动（按文章）' :
        (root.dataset.style === 'humanities' ? '人文 · 自动' : '科技 · 自动');
      choice.value = manual || 'auto';
    }
    updateMenu(preference());
    choice.hidden = false;

    function switchStyle(value) {
      const style = value === 'humanities' ? value : 'tech';
      if ((root.dataset.style || 'tech') === style) return;

      // Follow the same passage or result card when the new typography reflows.
      const visible = document.querySelectorAll('.prose > *, .post-card:not([hidden]), .post-interactions, .archive-list li');
      const anchor = Array.from(visible).find(node => {
        const box = node.getBoundingClientRect();
        return box.bottom > 0 && box.top < innerHeight;
      });
      const before = anchor?.getBoundingClientRect();
      root.dataset.style = style;
      if (before && window.scrollY > 0) {
        const after = anchor.getBoundingClientRect();
        const fraction = before.height ? Math.max(0, -before.top / before.height) : 0;
        scrollBy({ top: after.top - before.top + fraction * (after.height - before.height), behavior: 'instant' });
      }
    }
    function applyChoice(manual, autoStyle) {
      switchStyle(manual || autoStyle);
      root.dataset.styleSource = manual ? 'manual' : 'auto';
      document.dispatchEvent(new Event('blog-style-change'));
      updateMenu(manual);
    }
    function reconcile() {
      if (root.dataset.style === 'journal' || preference() === 'journal') return;
      const automatic = root.dataset.styleSource === 'manual' ? root.dataset.recommended : root.dataset.style;
      applyChoice(preference(), automatic);
    }
    choice.addEventListener('change', () => {
      const manual = choice.value === 'auto' ? null : choice.value;
      const changeLayout = manual === 'journal' || root.dataset.style === 'journal';
      try {
        if (manual) localStorage.setItem('blog-style', manual);
        else localStorage.removeItem('blog-style');
      } catch (_) {}
      if (changeLayout) location.reload();
      else applyChoice(manual, root.dataset.recommended);
    });
    window.addEventListener('storage', event => {
      if (event.key === 'blog-style' || event.key === null) {
        reconcile();
      }
    });
    window.addEventListener('pageshow', event => {
      if (!event.persisted) return;
      reconcile();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind);
  } else {
    bind();
  }
})();
