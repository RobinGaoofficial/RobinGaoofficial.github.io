(async function () {
  const base = document.currentScript.dataset.serverUrl;
  if (!base) return;
  const links = [...document.querySelectorAll('.post-card h3 a,.archive-list li>a,.feature h2 a,.recent-item h4 a')];
  const paths = [...new Set(links.map(link => link.pathname))];
  while (paths.length) {
    const query = new URLSearchParams();
    for (const path of paths.splice(0, 20)) query.append('path', path);
    try {
      const response = await fetch(base + '/api/v1/stats?' + query);
      if (!response.ok) continue;
      for (const row of await response.json()) {
        for (const link of links.filter(a => decodeURI(a.pathname) === row.path)) {
          const stats = document.createElement('small');
          stats.textContent = '阅读 ' + row.views + ' · 点赞 ' + row.likes + ' · 评论 ' + row.comments;
          stats.className = 'muted';
          if (link.closest('.archive-list')) link.after(stats);
          else link.parentElement.after(stats);
        }
      }
    } catch { /* Lists remain readable offline. */ }
  }
})();
