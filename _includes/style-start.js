(() => {
  const root = document.documentElement;
  let manual;
  try { manual = localStorage.getItem('blog-style'); } catch (_) {}
  const selected = ['tech', 'humanities', 'journal'].includes(manual);
  root.dataset.style = selected ? manual : 'tech';
  root.dataset.styleSource = selected ? 'manual' : 'auto';
})();
