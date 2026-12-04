import { client } from '/client.js';
import { account } from '/account.js';

const base = location.origin;
const api = client(base);
const nav = document.querySelector('#nav');
const menu = document.querySelector('#menu');
const identity = document.querySelector('#identity');
const heading = document.querySelector('h1');
const notice = document.querySelector('#notice');
const content = document.querySelector('#content');
let user,
  config,
  revision = 0;
const pages = {
  overview: '概览',
  comments: '评论管理',
  users: '用户管理',
  resources: '文章互动',
  media: '媒体管理',
  jobs: '消息管理',
  login: '登录设置',
  mail: '邮件设置',
  settings: '系统设置',
  logs: '操作日志',
  export: '数据导出',
};
const labels = {
  published: '已发布',
  pending: '待处理',
  hidden: '已隐藏',
  deleted: '已删除',
  pinned: '置顶',
  active: '正常',
  banned: '已封禁',
  owner: '博主',
  moderator: '版主',
  reader: '读者',
  open: '开放',
  closed: '已关闭',
  linked: '已引用',
  unused: '未使用',
  avatar: '头像',
  image: '图片',
  sent: '已发送',
  failed: '失败',
  publish: '通过',
  hide: '隐藏',
  delete: '删除',
  restore: '恢复',
  pin: '置顶',
  unpin: '取消置顶',
  reply: '回复',
  ban: '封禁',
  allow: '解封',
  logout: '退出所有设备',
  profile: '编辑资料',
  close: '关闭评论',
  alias: '更改路径',
  remove: '清理',
  retry: '重试',
  save: '保存',
  'test-email': '测试邮件',
  export: '导出',
  name: '用户',
  body: '评论',
  title: '文章',
  status: '状态',
  created_at: '时间',
  email: '邮箱',
  role: '角色',
  devices: '在线设备',
  website: '网站',
  views: '阅读',
  likes: '点赞',
  comments: '评论数',
  aliases: '历史路径',
  preview: '预览',
  bytes: '大小',
  refs: '关联评论',
  subject: '主题',
  attempts: '尝试次数',
  next_at: '下次投递',
  area: '模块',
  action: '操作',
  target: '对象',
  details: '详情',
  pick: '选择',
  commands: '操作',
};
const actionLabels = { ...labels, moderator: '设为版主', reader: '设为读者', open: '开放评论' };
const tables = {
  comments: {
    fields: ['name', 'body', 'title', 'status', 'created_at'],
    filters: ['published', 'pending', 'hidden', 'deleted'],
    actions: ['publish', 'hide', 'pin', 'unpin', 'delete', 'restore'],
  },
  users: {
    fields: ['name', 'email', 'website', 'role', 'status', 'devices'],
    filters: ['active', 'banned', 'deleted'],
    actions: ['moderator', 'reader', 'ban', 'allow', 'logout'],
  },
  resources: {
    fields: ['title', 'aliases', 'views', 'likes', 'comments', 'status'],
    filters: ['open', 'closed'],
    actions: ['open', 'close'],
  },
  media: {
    fields: ['preview', 'name', 'bytes', 'status', 'refs', 'created_at'],
    filters: ['unused', 'linked', 'avatar'],
    actions: ['remove'],
  },
  jobs: {
    fields: ['email', 'subject', 'status', 'attempts', 'next_at', 'created_at'],
    filters: ['pending', 'failed', 'sent'],
    actions: ['retry'],
  },
  logs: {
    fields: ['created_at', 'name', 'area', 'action', 'target', 'details'],
    filters: ['comments', 'users', 'resources', 'media', 'jobs', 'settings'],
    actions: [],
  },
};
const settings = {
  login: { github: '允许 GitHub 登录', qq: '允许 QQ 登录' },
  mail: { email: '发送评论与回复通知邮件' },
  settings: { registration: '开放注册', moderation: '新评论需要审核', maxBytes: '单图大小上限（字节）' },
};

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
function button(text, run) {
  const node = el('button', { type: 'button' }, text);
  node.onclick = async () => {
    node.disabled = true;
    try {
      await run();
    } catch (error) {
      notice.textContent = error.message;
    } finally {
      node.disabled = false;
    }
  };
  return node;
}
function select(name, options, empty, names = labels) {
  const node = el('select', { name, ariaLabel: empty }, el('option', { value: '' }, empty));
  for (const key of options) node.append(el('option', { value: key }, names[key]));
  return node;
}
function link(text, href) {
  return el('a', { href }, text);
}
function time(value) {
  return new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
}
function image(id) {
  const url = `/api/v1/media/${id}`;
  return el(
    'a',
    { href: url, target: '_blank', rel: 'noopener' },
    el('img', { src: url, loading: 'lazy', className: 'thumb', alt: '查看图片' }),
  );
}
function article(row) {
  const url = new URL(config.blog);
  url.pathname = row.path;
  if (row.body !== undefined) url.hash = `comment-${row.id}`;
  return link(row.title || row.path, url.href);
}
function cell(field, row) {
  const value = row[field];
  switch (field) {
    case 'title':
      return el('div', {}, article(row), el('br'), el('small', {}, row.path));
    case 'body':
      return el('div', {}, el('div', { className: 'copy', tabIndex: 0 }, value), ...row.images.map(image));
    case 'preview':
      return image(row.id);
    case 'created_at':
      return time(value);
    case 'next_at':
      return row.status === 'pending' ? time(value) : '—';
    case 'area':
      return pages[value] || value;
    case 'role':
    case 'action':
    case 'status':
      return (labels[value] || value) + (row.pinned && field === 'status' ? ' · 置顶' : '');
    case 'details':
      return Object.keys(value).length ? JSON.stringify(value) : '—';
    case 'refs':
      return el('div', {}, ...value.map((id) => el('div', {}, link(id, `#comments?q=${id}`))));
    case 'aliases':
      return value.join('、') || '—';
    case 'bytes':
      return `${(value / 1024).toFixed(1)} KB`;
    default:
      return String(value ?? '') || '—';
  }
}
function dialog(title, fields, submit) {
  const modal = el('dialog', { ariaLabel: title });
  const error = el('p', { role: 'alert' });
  const save = el('button', { type: 'submit' }, '确认');
  const form = el(
    'form',
    {},
    el('h2', {}, title),
    ...fields,
    error,
    el(
      'div',
      { className: 'actions' },
      save,
      button('取消', () => modal.close()),
    ),
  );
  form.onsubmit = async (event) => {
    event.preventDefault();
    save.disabled = true;
    try {
      await submit(Object.fromEntries(new FormData(form)));
      modal.close();
    } catch (err) {
      error.textContent = err.message;
      save.disabled = false;
    }
  };
  modal.onclose = () => modal.remove();
  modal.append(form);
  document.body.append(modal);
  modal.showModal();
}
function change(area, action, rows) {
  if (!action || !rows.length) throw Error('请选择操作和记录');
  const fields = [];
  const row = rows[0];
  if (action === 'reply')
    fields.push(
      el(
        'label',
        {},
        '回复内容',
        el('textarea', { name: 'body', rows: 6, required: true, maxLength: 10000 }),
      ),
    );
  if (action === 'profile')
    fields.push(
      el('label', {}, '昵称', el('input', { name: 'name', value: row.name, maxLength: 50, required: true })),
      el('label', {}, '网站', el('input', { name: 'website', type: 'url', value: row.website })),
    );
  if (action === 'alias')
    fields.push(
      el(
        'label',
        {},
        '新的文章路径，原地址将保留为别名',
        el('input', { name: 'path', required: true, value: row.path }),
      ),
    );
  if (action === 'remove') fields.push(el('p', {}, '将永久清理所选未使用的图片。'));
  dialog(`${actionLabels[action]} · ${rows.length} 项`, fields, async (values) => {
    if (action === 'reply')
      await api('/comments', { resource_id: row.resource_id, parent_id: row.id, body: values.body });
    else await api(`/admin/${area}`, { action, ids: rows.map((item) => item.id), ...values });
    await render('操作已保存');
  });
}
function rowActions(area, row) {
  if (area === 'users')
    return row.role === 'owner' || row.status === 'deleted'
      ? []
      : [
          'profile',
          row.role === 'reader' ? 'moderator' : 'reader',
          row.status === 'active' ? 'ban' : 'allow',
          'logout',
        ];
  if (area === 'resources') return [row.status === 'open' ? 'close' : 'open', 'alias'];
  if (area === 'media') return row.status === 'unused' ? ['remove'] : [];
  if (area === 'jobs') return row.status === 'failed' ? ['retry'] : [];
  if (row.status === 'deleted') return ['restore'];
  const actions = row.status === 'published' ? ['reply', 'hide'] : ['publish'];
  if (!row.parent_id) actions.push(row.pinned ? 'unpin' : 'pin');
  return [...actions, 'delete'];
}
function records(area, params, { items, more, bytes }) {
  const { fields, filters, actions } = tables[area];
  const page = Number(params.get('page') || 1);
  const search = el('input', {
    type: 'search',
    name: 'q',
    placeholder: '搜索内容或编号',
    ariaLabel: '搜索',
    value: params.get('q') || '',
  });
  const filter = select('status', filters, '全部', area === 'logs' ? pages : labels);
  filter.value = params.get('status') || '';
  const form = el('form', { className: 'tools' }, search, filter, el('button', {}, '查询'));
  form.onsubmit = (event) => {
    event.preventDefault();
    location.hash = `${area}?${new URLSearchParams(new FormData(form))}`;
  };
  const panel = el('div', {}, form);
  if (area === 'media') panel.append(el('p', {}, `总容量 ${(bytes / 1048576).toFixed(2)} MB`));
  const selected = new Set();
  const checks = [];
  const all = el('input', { type: 'checkbox', ariaLabel: '选择本页' });
  const count = el('span', { role: 'status' }, '已选 0 项');
  function update() {
    selected.clear();
    for (const [check, row] of checks) if (check.checked) selected.add(row);
    all.checked = selected.size === checks.length && checks.length > 0;
    all.indeterminate = !!selected.size && !all.checked;
    count.textContent = `已选 ${selected.size} 项`;
  }
  all.onchange = () => {
    for (const [check] of checks) check.checked = all.checked;
    update();
  };
  const columns = actions.length ? ['pick', ...fields, 'commands'] : fields;
  if (items.length && actions.length) {
    const batch = select('action', actions, '批量操作', actionLabels);
    panel.append(
      el(
        'div',
        { className: 'tools' },
        el('label', { className: 'check' }, all, '本页'),
        count,
        batch,
        button('执行', () => change(area, batch.value, [...selected])),
      ),
    );
  }
  const body = el('tbody');
  for (const row of items) {
    const tr = el('tr');
    const available = actions.length ? rowActions(area, row) : [];
    for (const field of columns) {
      const td = el('td', { className: field });
      td.dataset.label = labels[field];
      if (field === 'pick') {
        const check = el('input', {
          type: 'checkbox',
          ariaLabel: `选择 ${row.name || row.title || row.id}`,
          disabled: !available.length,
          onchange: update,
        });
        if (available.length) checks.push([check, row]);
        td.append(el('label', { className: 'check' }, check));
      } else if (field === 'commands') {
        td.append(
          el(
            'div',
            { className: 'actions' },
            ...available.map((action) => button(actionLabels[action], () => change(area, action, [row]))),
          ),
        );
      } else td.append(cell(field, row));
      tr.append(td);
    }
    body.append(tr);
  }
  const head = el(
    'thead',
    {},
    el('tr', {}, ...columns.map((field) => el('th', { scope: 'col', className: field }, labels[field]))),
  );
  panel.append(
    items.length ? el('table', { className: 'records' }, head, body) : el('p', {}, '没有匹配的记录'),
  );
  function go(number) {
    params.set('page', number);
    location.hash = `${area}?${params}`;
  }
  const prev = button('上一页', () => go(page - 1)),
    next = button('下一页', () => go(page + 1));
  prev.disabled = page <= 1;
  next.disabled = !more;
  panel.append(el('div', { className: 'pager' }, prev, `第 ${page} 页`, next));
  return panel;
}
async function download(area) {
  const rows = [];
  let after = '';
  do {
    const page = await api('/admin/export?area=' + area + '&after=' + after);
    rows.push(...page.items);
    after = page.next;
  } while (after);
  const url = URL.createObjectURL(new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' }));
  const a = link('', url);
  a.download = area + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
async function page(area, params) {
  if (Object.hasOwn(tables, area)) return records(area, params, await api('/admin/' + area + '?' + params));
  const panel = el('section');
  if (area === 'export')
    panel.append(
      button('导出评论 JSON', () => download('comments')),
      button('导出文章统计 JSON', () => download('resources')),
    );
  else if (area === 'overview') {
    const { totals, trend, recent } = await api('/admin/overview');
    const cards = el('div', { className: 'cards' });
    for (const [title, value] of Object.entries({
      用户: totals.users,
      公开评论: totals.comments,
      待审核: totals.pending,
      今日阅读: trend.at(-1).views,
      累计阅读: totals.views,
    }))
      cards.append(el('section', {}, title, el('h2', {}, String(value))));
    panel.append(cards, el('h2', {}, '近 14 天阅读与评论'));
    const max = Math.max(1, ...trend.map((d) => Number(d.views)));
    for (const day of trend)
      panel.append(
        el(
          'div',
          { className: 'trend' },
          day.day.slice(5),
          el('meter', { max, value: Number(day.views), ariaLabel: '阅读量' }),
          day.views + ' 阅读 · ' + day.comments + ' 评论',
        ),
      );
    panel.append(el('h2', {}, '最新评论'));
    for (const row of recent)
      panel.append(el('p', {}, article(row), ' · ' + row.name + '　' + row.body.slice(0, 120)));
  } else {
    const values = await api('/admin/settings'),
      inputs = {};
    for (const [key, title] of Object.entries(settings[area])) {
      const numeric = key === 'maxBytes';
      const input = el('input', {
        type: numeric ? 'number' : 'checkbox',
        checked: !!values[key],
        value: String(values[key]),
      });
      inputs[key] = input;
      panel.append(el('label', {}, title, input));
    }
    panel.append(
      button('保存', async () => {
        await api(
          '/admin/settings',
          Object.fromEntries(
            Object.entries(inputs).map(([key, input]) => [
              key,
              input.type === 'number' ? Number(input.value) : input.checked,
            ]),
          ),
        );
        await render('设置已保存');
      }),
    );
    if (area === 'mail')
      panel.append(
        button('发送测试邮件', async () => {
          await api('/admin/test-email', {});
          notice.textContent = '已提交，请在消息管理查看投递结果';
        }),
      );
    if (area === 'login') panel.append(el('p', {}, '第三方入口还需要配置独立应用并完成验证。'));
  }
  return panel;
}
async function render(message = '') {
  const version = ++revision;
  content.replaceChildren();
  notice.textContent = '正在加载…';
  try {
    [config, user] = await Promise.all([api('/config'), api('/me')]);
    identity.textContent = user?.name || '登录';
    identity.onclick = () => account({ api, refresh: render, user, config, base });
    const available =
      user?.role === 'owner' ? Object.keys(pages) : user?.role === 'moderator' ? ['comments'] : [];
    const [requested, query] = location.hash.slice(1).split('?');
    const area = available.includes(requested) ? requested : available[0];
    nav.replaceChildren(
      ...available.map((key) => {
        const a = link(pages[key], '#' + key);
        if (key === area) a.setAttribute('aria-current', 'page');
        return a;
      }),
      link('返回博客', config.blog),
    );
    nav.classList.remove('expanded');
    menu.setAttribute('aria-expanded', 'false');
    heading.textContent = pages[area] || '管理后台';
    if (new URL(location.href).searchParams.has('finishLogin')) identity.click();
    if (!area) {
      notice.textContent = user ? '当前账号没有管理权限' : '请登录管理账号';
      return;
    }
    const view = await page(area, new URLSearchParams(query));
    if (version === revision) {
      content.replaceChildren(view);
      notice.textContent = message;
    }
  } catch (e) {
    notice.textContent = e.message;
  }
}
menu.onclick = () => menu.setAttribute('aria-expanded', String(nav.classList.toggle('expanded')));
window.addEventListener('hashchange', () => render());
render();
