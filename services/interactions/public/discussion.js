import { el, button, dialog } from './ui.js';
import { account } from './account.js';
import { client } from './client.js';
const memory = new Map();
const watchers = new WeakMap();
function quotedText(row) {
  return (row.body || '［图片］').split('\n').map(line => '> ' + line).join('\n');
}
function sourceLink(row) {
  return el('a', {
    className: 'rb-source',
    href: '#comment-' + row.id,
    title: '查看原评论',
  }, '引用 ' + row.name + ' 的评论');
}
// Existing comments store Markdown. Attribute only a matching parent excerpt,
// so a hand-written quotation is never presented as another user's words.
function showBody(container, html, text, parent) {
  container.innerHTML = html;
  const prefix = parent?.name && quotedText(parent);
  for (const block of container.querySelectorAll(':scope > blockquote')) {
    const matches = block === container.firstElementChild && prefix &&
      (text === prefix || text.startsWith(prefix + '\n\n'));
    block.prepend(matches ? sourceLink(parent) : el('span', { className: 'rb-source' }, '引用'));
  }
}
// Keep the original when it fits. The server still validates and strips metadata.
async function prepareImage(file, limit) {
  if (file.size <= limit) return file;
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw Error('请选择 JPEG、PNG 或 WebP 图片');
  const image = await createImageBitmap(file).catch(() => {
    throw Error('无法读取图片，请尝试缩小尺寸或转换格式');
  });
  const canvas = document.createElement('canvas');
  try {
    const longest = Math.max(image.width, image.height);
    for (let edge = Math.min(longest, 1600); ; edge = Math.max(160, Math.floor(edge * 0.75))) {
      canvas.width = Math.max(1, Math.round((image.width * edge) / longest));
      canvas.height = Math.max(1, Math.round((image.height * edge) / longest));
      const pen = canvas.getContext('2d');
      pen.imageSmoothingQuality = 'high';
      pen.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.9, 0.76, 0.6]) {
        let blob = await new Promise((done) => canvas.toBlob(done, 'image/webp', quality));
        // Browsers without a WebP encoder return PNG. Preserve transparency if it fits.
        if (blob?.size && blob.size <= limit) return blob;
        if (blob?.type === 'image/png') {
          pen.save();
          pen.globalCompositeOperation = 'destination-over';
          pen.fillStyle = '#fff';
          pen.fillRect(0, 0, canvas.width, canvas.height);
          pen.restore();
          blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', quality));
          if (blob?.size && blob.size <= limit) return blob;
        }
      }
      if (edge <= 160) break;
    }
    throw Error('自动压缩后仍超过上传限制，请裁剪图片后重试');
  } finally {
    image.close();
    canvas.width = canvas.height = 0;
  }
}
function storage(name, key, value) {
  try {
    if (value === undefined) return window[name].getItem(key);
    window[name].setItem(key, value);
  } catch {
    if (value === undefined) return memory.get(key);
    memory.set(key, value);
  }
}
function gallery(urls, index) {
  const { modal, content } = dialog('查看图片');
  const img = el('img', { alt: '评论图片' }),
    caption = el('span');
  let zoom = 1,
    start;
  function scale(value) {
    zoom = Math.max(1, Math.min(4, value));
    img.style.width = zoom * 100 + '%';
  }
  function show(step) {
    index = (index + step + urls.length) % urls.length;
    img.src = urls[index];
    caption.textContent = index + 1 + ' / ' + urls.length;
    scale(1);
  }
  const frame = el('div', { className: 'rb-frame' }, img);
  frame.ontouchstart = (e) => {
    start = e.touches.length === 1 ? e.touches[0].clientX : null;
  };
  frame.ontouchend = (e) => {
    const delta = e.changedTouches[0].clientX - start;
    if (start !== null && zoom === 1 && Math.abs(delta) > 60) show(delta < 0 ? 1 : -1);
    start = null;
  };
  modal.onkeydown = (e) => {
    if (e.key === 'ArrowLeft') show(-1);
    if (e.key === 'ArrowRight') show(1);
  };
  img.ondblclick = () => scale(zoom === 1 ? 2 : 1);
  content.append(
    frame,
    el(
      'nav',
      {},
      button('上一张', () => show(-1)),
      caption,
      button('下一张', () => show(1)),
      button('放大', () => scale(zoom + 0.5)),
      button('缩小', () => scale(zoom - 0.5)),
    ),
  );
  show(0);
}
export async function mount(root, previous) {
  const base = root.dataset.serverUrl.replace(/\/$/, '');
  const api = client(base),
    path = new URL(root.dataset.url).pathname;
  const visit = storage('sessionStorage', 'robin.visit') || crypto.randomUUID();
  storage('sessionStorage', 'robin.visit', visit);
  const [config, user, resource] = await Promise.all([
    api('/config'),
    api('/me'),
    api('/resources', { path, title: root.dataset.title, visit }),
  ]);
  const pages = new Map();
  const rows = new Map();
  watchers.get(root)?.abort();
  const watcher = new AbortController();
  watchers.set(root, watcher);
  const { signal } = watcher;
  const count = el('strong', {}, resource.comments + ' 条评论');
  const refresh = () => mount(root, { sort: sort.value, pages });
  const profile = () => account({ api, base, config, user, refresh });
  const host = root.querySelector('[data-comments]'),
    like = root.querySelector('[data-like]');
  const media = (id) => base + '/api/v1/media/' + id;
  const alert = el('p', { role: 'alert' }),
    editor = el('div'),
    list = el('div');
  host.className = 'rb';
  host.replaceChildren(
    alert,
    el(
      'header',
      {},
      count,
      button(user?.name || '登录 / 注册', profile),
    ),
    editor,
  );
  document.querySelectorAll('[data-view-count]').forEach((n) => (n.textContent = resource.views));
  function updateLike(data) {
    like.disabled = false;
    like.setAttribute('aria-pressed', String(data.liked));
    like.querySelector('[data-like-count]').textContent = data.likes;
    like.querySelector('[data-like-label]').textContent = data.liked ? '已点赞' : '点赞';
  }
  updateLike(resource);
  like.onclick = async () => {
    like.disabled = true;
    try {
      updateLike(
        await api('/reactions', {
          resource_id: resource.id,
          liked: like.getAttribute('aria-pressed') !== 'true',
        }),
      );
    } catch (e) {
      alert.textContent = e.message;
    } finally {
      like.disabled = false;
    }
  };
  function compose(parent = null, edit = null, quote = false) {
    if (!resource.open) {
      editor.textContent = '本文已关闭评论';
      return;
    }
    const key = [
      'robin',
      user?.id || 'guest',
      resource.id,
      edit?.id || parent?.id || 'new',
      edit ? 'edit' : quote ? 'quote' : 'reply',
    ].join('.');
    const guestKey = ['robin', 'guest', resource.id, 'new', 'reply'].join('.');
    const draft =
      storage('localStorage', key) || (user && !parent && !edit ? storage('localStorage', guestKey) : '');
    const initial = edit?.body || '';
    const prefix = quote ? quotedText(parent) + '\n\n' : '';
    const input = el('textarea', {
      rows: 4,
      maxLength: 10000,
      ariaLabel: '评论内容',
      placeholder: '写下你的想法，支持 Markdown…',
      value: draft || initial,
    });
    const preview = el('div', { hidden: true }),
      images = el('div', { className: 'tools' }),
      ids = [...(edit?.media || [])];
    const tools = el('nav'),
      progress = el('small', { role: 'status', hidden: true }),
      form = el('form', {}, input, images, progress, tools, preview);
    editor.replaceChildren(form);
    if (parent || edit) {
      if (quote) {
        const excerpt = el('blockquote');
        excerpt.innerHTML = parent.html;
        if (!parent.body) excerpt.append('［图片］');
        excerpt.prepend(sourceLink(parent));
        form.prepend(excerpt);
        input.placeholder = '写下你对这条评论的回应…';
      } else form.prepend(el('strong', {}, edit ? '编辑评论' : '回复 ' + parent.name));
      tools.append(button('取消', () => compose()));
      input.focus();
    }
    let timer,
      version = 0,
      uploading = false;
    const save = () => storage('localStorage', key, input.value);
    async function render() {
      const current = ++version;
      try {
        const result = await api('/comments/preview', { body: input.value });
        if (current === version) showBody(preview, result.html, input.value, rows.get(edit?.parent_id));
      } catch (e) {
        alert.textContent = e.message;
      }
    }
    input.oninput = () => {
      save();
      clearTimeout(timer);
      if (!preview.hidden) timer = setTimeout(render, 350);
    };
    function thumbs() {
      images.replaceChildren();
      ids.forEach((id, i) =>
        images.append(
          el('img', { src: media(id), alt: '待发布图片', width: 72 }),
          button('移除', () => {
            ids.splice(i, 1);
            thumbs();
          }),
        ),
      );
    }
    thumbs();
    async function upload(files) {
      if (!user) return profile();
      if (uploading || submit.disabled) return;
      uploading = true;
      submit.disabled = true;
      alert.textContent = '';
      progress.hidden = false;
      try {
        for (const file of files) {
          if (ids.length >= 4) throw Error('最多添加四张图片');
          progress.textContent = '正在处理图片…';
          const image = await prepareImage(file, config.maxBytes);
          progress.textContent = image === file ? '正在上传…' : '已自动压缩，正在上传…';
          ids.push((await api('/media', image)).id);
          thumbs();
        }
      } catch (e) {
        alert.textContent = e.message;
      } finally {
        uploading = false;
        submit.disabled = false;
        progress.hidden = true;
      }
    }
    const emoji = el('div', { hidden: true });
    for (const face of ['🙂', '😄', '❤️', '👍', '🎉', '🤔', '🌱', '☕'])
      emoji.append(
        button(face, () => {
          input.setRangeText(face, input.selectionStart, input.selectionEnd, 'end');
          input.oninput();
          input.focus();
          emoji.hidden = true;
        }),
      );
    form.append(emoji);
    tools.append(button('表情', () => (emoji.hidden = !emoji.hidden)));
    if (config.media) {
      const picker = el('input', {
        type: 'file',
        multiple: true,
        hidden: true,
        accept: 'image/jpeg,image/png,image/webp',
      });
      picker.onchange = () => {
        upload([...picker.files]);
        picker.value = '';
      };
      tools.append(
        picker,
        button('图片', () => picker.click()),
      );
      if (matchMedia('(pointer:coarse)').matches) {
        const camera = picker.cloneNode();
        camera.capture = 'environment';
        camera.multiple = false;
        camera.onchange = () => {
          upload([...camera.files]);
          camera.value = '';
        };
        tools.append(
          camera,
          button('拍照', () => camera.click()),
        );
      }
      input.onpaste = (e) => {
        if (e.clipboardData.files.length) {
          e.preventDefault();
          upload([...e.clipboardData.files]);
        }
      };
      form.ondragover = (e) => e.preventDefault();
      form.ondrop = (e) => {
        e.preventDefault();
        upload([...e.dataTransfer.files]);
      };
    }
    const submit = el('button', { type: 'submit' }, edit ? '保存修改' : user ? '发表评论' : '登录后评论');
    tools.append(
      button('预览', () => {
        preview.hidden = !preview.hidden;
        if (!preview.hidden) return render();
      }),
      submit,
    );
    input.onkeydown = (e) => {
      if (!e.isComposing && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        form.requestSubmit();
      }
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (submit.disabled || uploading) return;
      if (!user) {
        await profile();
        return;
      }
      submit.disabled = true;
      try {
        const result = await api(
          edit ? '/comments/' + edit.id : '/comments',
          {
            resource_id: resource.id,
            parent_id: parent?.id,
            body: prefix + input.value,
            media: ids,
          },
          edit ? 'PATCH' : 'POST',
        );
        storage('localStorage', key, '');
        if (!parent && !edit) storage('localStorage', guestKey, '');
        history.replaceState(null, '', '#comment-' + result.id);
        if (editor.contains(form)) compose();
        await synchronize(result.id);
      } catch (e) {
        alert.textContent = e.message;
      } finally {
        submit.disabled = false;
      }
    };
    if (draft) save();
  }
  compose();
  const sort = el(
    'select',
    { ariaLabel: '评论排序' },
    ...['最新', '最早', '热门'].map((title, i) => el('option', { value: ['new', 'old', 'hot'][i] }, title)),
  );
  host.append(sort, list);
  if (previous) sort.value = previous.sort;
  function card(row) {
    rows.set(row.id, row);
    const children = el('div', { className: 'rb-children' }),
      actions = el('nav');
    const item = el('section', { id: 'comment-' + row.id });
    if (row.status === 'removed') item.append('此评论已不可见');
    else {
      const name = row.website
        ? el('a', { href: row.website, rel: 'ugc nofollow noreferrer' }, row.name)
        : row.name;
      const header = el(
        'header',
        {},
        el(
          'strong',
          {},
          name,
          row.role === 'owner' ? ' · 博主' : '',
          row.pinned ? ' · 置顶' : '',
          row.status === 'pending' ? ' · 待审核' : '',
        ),
        el('a', { href: '#' + item.id }, new Date(row.created_at).toLocaleString('zh-CN')),
      );
      if (row.avatar_id)
        header.firstChild.prepend(
          el('img', {
            src: media(row.avatar_id),
            loading: 'lazy',
            width: 36,
            height: 36,
            alt: '',
            className: 'rb-avatar',
          }),
        );
      const body = el('div');
      showBody(body, row.html, row.body, rows.get(row.parent_id));
      item.append(header, body);
      const urls = row.media.map(media);
      const photos = el('div', { className: 'rb-gallery' });
      urls.forEach((url, i) => {
        const open = button('', () => gallery(urls, i));
        open.append(el('img', { src: url, loading: 'lazy', alt: '查看图片 ' + (i + 1) }));
        photos.append(open);
      });
      if (urls.length) item.append(photos);
      if (row.status === 'published') {
        let liked = row.liked;
        const reaction = button((liked ? '♥ ' : '♡ ') + row.likes, async () => {
          if (!user) return profile();
          const result = await api('/reactions', {
            comment_id: row.id,
            liked: !liked,
          });
          liked = result.liked;
          row.liked = liked;
          row.likes = result.likes;
          reaction.textContent = (liked ? '♥ ' : '♡ ') + result.likes;
        });
        actions.append(reaction);
        if (resource.open)
          actions.append(
            button('回复', () => (user ? compose(row) : profile())),
            button('引用', () => (user ? compose(row, null, true) : profile())),
          );
      }
      if (row.user_id === user?.id) {
        if (resource.open) actions.append(button('编辑', () => compose(null, row)));
        actions.append(
          button('删除', async () => {
            if (confirm('删除这条评论？')) {
              await api('/comments/' + row.id, {}, 'DELETE');
              history.replaceState(null, '', '#comments');
              await synchronize();
            }
          }),
        );
      }
    }
    if (row.replies) {
      const toggle = button('', () => enqueue(async () => {
        const current = find(row.id)?.lastChild;
        if (!current?.id) return;
        if (current.childElementCount) {
          pages.delete(row.id);
          for (const child of current.querySelectorAll(':scope > section')) forget(child);
          current.replaceChildren();
        } else await load(current, row.id);
      }));
      children.id = 'replies-' + row.id;
      toggle.setAttribute('aria-controls', children.id);
      const syncToggle = () => {
        const expanded = children.childElementCount > 0;
        toggle.textContent = expanded ? '收起回复' : '展开回复';
        toggle.setAttribute('aria-expanded', String(expanded));
      };
      // Restoring a thread or following a permalink can open it without a click.
      new MutationObserver(syncToggle).observe(children, { childList: true });
      syncToggle();
      actions.append(toggle);
    }
    item.append(actions, children);
    return item;
  }
  const find = (id) => list.querySelector('#comment-' + CSS.escape(id));
  // Serialize list reads so a slow background response cannot undo a local change.
  let pending = Promise.resolve();
  function enqueue(task) {
    const next = pending.then(() => signal.aborted ? undefined : task());
    pending = next.catch(() => {});
    return next;
  }
  function forget(item) {
    for (const node of [item, ...item.querySelectorAll('section[id]')]) {
      const id = node.id.slice(8);
      pages.delete(id);
      rows.delete(id);
    }
    item.remove();
  }
  async function load(container, parent = '', offset = 0, restore, publishing = false) {
    if (!container?.isConnected) return;
    const saved = restore?.get(parent);
    const items = [];
    let more, last;
    const read = (params) => api('/comments?' + new URLSearchParams({
      resource: resource.id, parent, sort: sort.value, ...params,
    }));
    // Fetch the whole visible page range before touching the displayed thread.
    const append = offset > 0;
    do {
      const result = await read({ offset });
      if (result.total != null && !signal.aborted) count.textContent = result.total + ' 条评论';
      items.push(...result.items);
      last = result.items.at(-1)?.id;
      more = result.more;
      offset += 10;
    } while (more && saved && (offset <= saved.offset ||
      (publishing && offset === saved.offset + 10 && !items.some(r => r.id === saved.last))));

    // Keep individual permalink targets outside the current page without loading every sibling.
    const paged = new Set(items.map(row => row.id));
    if (!append && more && restore) {
      for (const node of container.querySelectorAll(':scope > [data-extra]')) {
        const target = node.id.slice(8);
        if (!paged.has(target)) items.push(...(await read({ target })).items);
      }
    }
    if (signal.aborted || !container.isConnected) return;
    const keep = new Set(items.map(row => row.id));
    if (!append) {
      for (const node of container.querySelectorAll(':scope > section')) {
        if (!keep.has(node.id.slice(8))) forget(node);
      }
    }
    const next = container.querySelector(':scope > button');
    let cursor = append ? container.querySelector(':scope > [data-extra]') || next : container.firstElementChild;
    const expanded = [];
    for (const row of items) {
      let item = find(row.id);
      const parentRow = rows.get(row.parent_id);
      const signature = JSON.stringify([row, parentRow?.name, parentRow?.body]);
      if (!item || item.signature !== signature) {
        const updated = card(row);
        updated.signature = signature;
        if (item) {
          if (row.replies && restore?.has(row.id)) {
            updated.lastChild.append(...item.lastChild.childNodes);
          } else {
            pages.delete(row.id);
            for (const child of item.lastChild.querySelectorAll(':scope > section')) forget(child);
          }
          if (cursor === item) cursor = updated;
          item.replaceWith(updated);
        }
        item = updated;
      }
      item.toggleAttribute('data-extra', !paged.has(row.id));
      if (item !== cursor) container.insertBefore(item, cursor);
      cursor = item.nextElementSibling;
      if (row.replies && restore?.has(row.id)) expanded.push([item.lastChild, row.id]);
      else if (!append && item.lastChild.childElementCount) {
        for (const child of item.lastChild.querySelectorAll(':scope > section')) forget(child);
        item.lastChild.replaceChildren();
      }
    }
    pages.set(parent, { offset: offset - 10, last });
    if (!more) next?.remove();
    else if (!next) container.append(button('加载更多', () => enqueue(() => {
      const node = parent ? find(parent)?.lastChild : list;
      if (node && pages.has(parent)) return load(node, parent, pages.get(parent).offset + 10);
    })));
    for (const [node, id] of expanded) await load(node, id, 0, restore, publishing);
  }
  sort.onchange = () => enqueue(() => {
    pages.clear();
    return load(list);
  }).catch((e) => (alert.textContent = e.message));
  function synchronize(target) {
    return enqueue(async () => {
      await load(list, '', 0, new Map(pages), Boolean(target));
      if (target) (await reveal(target))?.scrollIntoView({ block: 'nearest' });
    });
  }
  // Reveal a deep link in the full discussion, including siblings outside its path.
  async function reveal(id) {
    if (find(id)) return find(id);
    const row = (await api('/comments?resource=' + resource.id + '&target=' + id)).items[0];
    if (!row) return null;
    let container = list;
    if (row.parent_id) {
      const parent = await reveal(row.parent_id);
      if (!parent) return null;
      container = parent.lastChild;
      if (!pages.has(row.parent_id)) await load(container, row.parent_id, 0, previous?.pages);
    }
    if (!find(id)) {
      const extra = card(row);
      extra.dataset.extra = '';
      container.insertBefore(extra, container.querySelector(':scope > button'));
    }
    return find(id);
  }
  await load(list, '', 0, previous?.pages);
  // A previously opened permalink may be outside the restored pages.
  for (const id of previous?.pages.keys() || []) {
    if (!id || pages.has(id)) continue;
    const item = await reveal(id);
    if (item && !pages.has(id)) await load(item.lastChild, id, 0, previous.pages);
  }
  const target = location.hash.match(/^#comment-([\da-f-]{36})$/i)?.[1];
  if (target) (await reveal(target))?.scrollIntoView();
  previous = undefined;
  // Only poll near the discussion. Resume immediately when returning from another app.
  let nearby = false, busy = false;
  async function poll() {
    if (busy || signal.aborted || document.hidden || !navigator.onLine) return;
    busy = true;
    try {
      await synchronize();
    } catch {
      // Keep the current discussion and draft during transient network failures.
    } finally {
      busy = false;
    }
  }
  if (signal.aborted) return;
  const observer = new IntersectionObserver(([entry]) => {
    nearby = entry.isIntersecting;
    if (nearby) poll();
  }, { rootMargin: '400px' });
  observer.observe(host);
  const timer = setInterval(() => { if (nearby) poll(); }, 15000);
  document.addEventListener('visibilitychange', poll, { signal });
  window.addEventListener('online', poll, { signal });
  window.addEventListener('pageshow', poll, { signal });
  signal.addEventListener('abort', () => {
    clearInterval(timer);
    observer.disconnect();
  });
  if (new URL(location.href).searchParams.has('finishLogin')) await profile();
}
