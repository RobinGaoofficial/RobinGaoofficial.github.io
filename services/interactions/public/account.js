import { el, button, dialog } from './ui.js';
async function crop(file, api) {
  const bitmap = await createImageBitmap(file);
  const { modal, content } = dialog('裁剪头像');
  const canvas = el('canvas', { width: 256, height: 256 }),
    pen = canvas.getContext('2d');
  const sample = el('canvas', {
    width: 108,
    height: 108,
    className: 'rb-crop-sample',
    role: 'img',
    ariaLabel: '评论头像预览',
  });
  const small = sample.getContext('2d');
  const frame = el('div', { className: 'rb-crop-frame' }, canvas);
  const sliders = ['缩放', '水平位置', '垂直位置'].map((title, i) =>
    el('input', {
      type: 'range',
      ariaLabel: title,
      min: i ? 0 : 100,
      max: i ? 100 : 400,
      value: i ? 50 : 100,
    }),
  );
  const cropSize = () => (Math.min(bitmap.width, bitmap.height) * 100) / sliders[0].value;
  function draw() {
    const size = cropSize();
    pen.clearRect(0, 0, 256, 256);
    pen.drawImage(
      bitmap,
      ((bitmap.width - size) * sliders[1].value) / 100,
      ((bitmap.height - size) * sliders[2].value) / 100,
      size,
      size,
      0,
      0,
      256,
      256,
    );
    small.clearRect(0, 0, sample.width, sample.height);
    small.drawImage(canvas, 0, 0, sample.width, sample.height);
  }
  let drag;
  canvas.onpointerdown = (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    drag = { x: event.clientX, y: event.clientY, left: +sliders[1].value, top: +sliders[2].value };
  };
  canvas.onlostpointercapture = () => {
    drag = null;
  };
  canvas.onpointermove = (event) => {
    if (!drag || !canvas.hasPointerCapture(event.pointerId)) return;
    const size = cropSize();
    const scale = (100 * size) / canvas.getBoundingClientRect().width;
    if (bitmap.width > size)
      sliders[1].value = drag.left - ((event.clientX - drag.x) * scale) / (bitmap.width - size);
    if (bitmap.height > size)
      sliders[2].value = drag.top - ((event.clientY - drag.y) * scale) / (bitmap.height - size);
    draw();
  };
  draw();
  sliders.forEach((s) => (s.oninput = draw));
  return new Promise((resolve) => {
    modal.addEventListener('close', () => {
      bitmap.close();
      resolve(null);
    });
    const reset = button('重置', () => {
      sliders.forEach((slider, i) => {
        slider.value = i ? 50 : 100;
      });
      draw();
    });
    const apply = button('使用头像', async () => {
      const blob = await new Promise((done) => canvas.toBlob(done, 'image/webp'));
      resolve((await api('/media?avatar=1', blob)).id);
      modal.close();
    });
    apply.className = 'rb-crop-apply';
    content.className = 'rb-crop';
    content.append(
      frame,
      el(
        'div',
        { className: 'rb-crop-controls' },
        el('div', { className: 'tools' }, sample, '评论头像预览'),
        el('small', {}, '拖动图片或调整滑块。圆圈内是头像的显示范围。'),
        ...sliders.map((s) => el('label', {}, s.ariaLabel, s)),
        el('nav', {}, reset, apply),
      ),
    );
  });
}
export async function account({ api, refresh, user, config, base }) {
  const { modal, content } = dialog(user ? '个人中心' : '博客账号');
  const error = modal.querySelector('[role=alert]');
  const url = new URL(location.href),
    finish = url.searchParams.get('finishLogin');
  url.searchParams.delete('finishLogin');
  if (finish) history.replaceState(null, '', url);
  const done = async () => {
    modal.close();
    await refresh();
  };
  const providers = ['github', 'qq'].filter((p) => config[p]);
  const start = (p) =>
    button(p === 'github' ? 'GitHub' : 'QQ', async () =>
      location.assign((await api('/auth/oauth/' + p + '/start', { returnTo: url.href })).url),
    );
  let avatar = user?.avatar_id;
  async function show(page, offset = 0) {
    error.textContent = '';
    const form = el('form'),
      fields = {};
    content.replaceChildren(form);
    function field(name, title, type = 'text', value = '', required = true) {
      const input = el('input', {
        name,
        type,
        required: type === 'checkbox' ? false : required,
        checked: type === 'checkbox' && !!value,
        value: type === 'checkbox' ? '' : value,
      });
      if (type === 'password') input.minLength = 6;
      fields[name] = input;
      form.append(el('label', {}, title, input));
      return input;
    }
    const values = () =>
      Object.fromEntries(
        Object.entries(fields).map(([key, input]) => [
          key,
          input.type === 'checkbox' ? input.checked : input.value,
        ]),
      );
    function submit(label, run) {
      const save = button(label, () => run(values()));
      save.type = 'submit';
      const click = save.onclick;
      save.onclick = null;
      form.onsubmit = (e) => {
        e.preventDefault();
        if (!save.disabled) click();
      };
      form.append(save);
      return save;
    }
    if (!user) {
      if (page === 'finish') {
        field('factor', '双重验证码或恢复码（如已开启）', 'text', '', false);
        submit('完成登录', async (data) => {
          await api('/auth/oauth/' + finish + '/finish', data);
          await done();
        });
        return;
      }
      const labels = { login: '登录', register: '注册', reset: '找回密码' };
      const mailHint = '验证码 10 分钟内有效。若未收到，请检查垃圾邮件文件夹。';
      form.append(
        el(
          'nav',
          {},
          ...Object.keys(labels)
            .filter((k) => k !== 'register' || config.registration || location.origin === base)
            .map((k) => button(labels[k], () => show(k))),
        ),
      );
      field('email', '邮箱', 'email').autocomplete = 'email';
      if (page === 'register') field('name', '昵称');
      if (page !== 'login') {
        const delivery = el('small', { role: 'status' }, mailHint);
        form.append(
          button('发送邮箱验证码', async () => {
            await api('/auth/code', { email: fields.email.value, purpose: page });
            error.textContent = '';
            delivery.textContent = '若邮箱符合条件，系统已安排发送。' + mailHint;
          }),
          delivery,
        );
        field('code', '邮箱验证码').autocomplete = 'one-time-code';
      }
      field(
        'password',
        page === 'reset' ? '新密码（至少 6 位）' : '密码（至少 6 位）',
        'password',
      ).autocomplete = page === 'login' ? 'current-password' : 'new-password';
      if (page !== 'register') field('factor', '双重验证码或恢复码（如已开启）', 'text', '', false);
      if (page === 'login') field('remember', '保持登录 30 天', 'checkbox');
      const autoRegister = page === 'login' && config.registration;
      if (autoRegister) form.append(el('small', {}, '首次使用此邮箱？点击登录后，验证邮箱即可自动注册。'));
      let challenge;
      const save = submit(labels[page], async (data) => {
        error.textContent = '';
        if (autoRegister && data.code?.trim()) {
          await api('/auth/register', {
            ...data,
            name: data.name.trim() || '读者' + crypto.randomUUID().slice(0, 6),
          });
          return done();
        }
        const result = await api('/auth/' + page, autoRegister ? { ...data, autoRegister: true } : data);
        if (result.verificationRequired) {
          if (!challenge) {
            challenge = el('div', { role: 'status' });
            const code = field('code', '首次注册验证码', 'text', '', false);
            code.autocomplete = 'one-time-code';
            code.inputMode = 'numeric';
            const name = field('name', '昵称（选填，留空自动生成）', 'text', '', false);
            name.maxLength = 50;
            form.insertBefore(challenge, save);
            form.insertBefore(code.parentElement, save);
            form.insertBefore(name.parentElement, save);
            code.oninput = () => {
              save.textContent = code.value.trim() ? '验证并登录' : '登录';
            };
            fields.email.oninput = () => {
              code.value = '';
              code.oninput();
              challenge.textContent = '邮箱已更改，请重新点击登录。';
            };
          }
          challenge.textContent =
            '首次注册请填写邮箱验证码。' +
            mailHint +
            '可在 1 分钟后留空重试。已有账号请留空验证码，检查密码后登录，或选择找回密码。';
          fields.code.focus();
          return;
        }
        if (page === 'reset') {
          await show('login');
          error.textContent = '密码已更新，请登录';
        } else await done();
      });
      if (page === 'login') form.append(...providers.map(start));
      return;
    }
    const tabs = {
      profile: '资料',
      history: '我的评论',
      notifications: '消息',
      devices: '设备',
      security: '安全',
    };
    const nav = el('nav', {}, ...Object.keys(tabs).map((k) => button(tabs[k], () => show(k))));
    if (user.role !== 'reader') nav.append(el('a', { href: base + '/admin/' }, '管理后台'));
    nav.append(
      button('退出登录', async () => {
        await api('/auth/logout', {});
        await done();
      }),
    );
    content.prepend(nav);
    content.className = 'rb-profile';
    if (['history', 'notifications', 'devices'].includes(page)) {
      const rows = await api((page === 'notifications' ? '/' : '/me/') + page + '?offset=' + offset);
      if (!rows.length) form.append('暂无记录');
      for (const row of rows) {
        const item = el('section');
        if (page === 'history')
          item.append(
            el('a', { href: new URL(row.path, config.blog).href + '#comment-' + row.id }, row.title),
            el('p', {}, row.body),
          );
        if (page === 'devices')
          item.append(
            row.device,
            row.current ? ' · 当前设备' : '',
            button('退出此设备', async () => {
              await api('/me/devices', { id: row.id });
              await (row.current ? done() : show(page));
            }),
          );
        if (page === 'notifications') {
          item.append(el('strong', {}, row.subject), el('p', {}, row.body));
          const link = row.body.split('\n').at(-1);
          if (link.startsWith(config.blog + '/')) item.append(el('a', { href: link }, '查看讨论'));
          if (!row.read_at)
            item.append(
              button('标为已读', async () => {
                await api('/notifications', { id: row.id });
                await show(page, offset);
              }),
            );
        }
        form.append(item);
      }
      if (offset) form.append(button('上一页', () => show(page, offset - 20)));
      if (rows.length === 20 && page !== 'devices')
        form.append(button('下一页', () => show(page, offset + 20)));
      return;
    }
    const details = await api('/me/details');
    form.append(details.email);
    if (page === 'profile') {
      if (config.media) {
        const img = el('img', {
          width: 72,
          height: 72,
          alt: '头像',
          className: 'rb-profile-avatar',
          hidden: !avatar,
        });
        if (avatar) img.src = base + '/api/v1/media/' + avatar;
        const file = field('avatar', '更换头像', 'file', '', false);
        file.accept = 'image/png,image/jpeg,image/webp';
        file.onchange = async () => {
          try {
            const input = file.files[0];
            if (!input) return;
            avatar = (await crop(input, api)) || avatar;
            if (avatar) {
              img.src = base + '/api/v1/media/' + avatar;
              img.hidden = false;
            }
          } catch (e) {
            error.textContent = e.message;
          } finally {
            file.value = '';
          }
        };
        form.prepend(img);
      }
      field('name', '昵称', 'text', user.name);
      field('website', '个人网站', 'url', user.website, false);
      field('email_enabled', '接收评论通知邮件', 'checkbox', details.email_enabled);
      submit('保存资料', async (data) => {
        await api('/me/profile', { ...data, avatar_id: avatar });
        await done();
      });
      return;
    }
    field('password', '当前密码', 'password');
    const factor = field('factor', '双重验证码或恢复码', 'text', '', false);
    field('next', '新密码（至少 6 位）', 'password', '', false);
    submit('修改密码', async (data) => {
      await api('/me/password', data);
      await done();
    });
    if (details.mfa)
      form.append(
        button('关闭双重验证', async () => {
          await api('/me/disable', values());
          await show(page);
        }),
      );
    else
      form.append(
        button('设置双重验证', async () => {
          const { secret } = await api('/me/setup', values());
          form.append(
            el('p', {}, '在验证器中添加时间型密钥，填入动态码后确认。', secret),
            button('确认启用', async () => {
              const { recovery } = await api('/me/enable', values());
              form.replaceChildren(
                el('strong', {}, '请保存以下一次性恢复码'),
                el('pre', {}, recovery.join('\n')),
              );
            }),
          );
          factor.focus();
        }),
      );
    for (const p of new Set([...providers, ...details.providers]))
      form.append(
        details.providers.includes(p)
          ? button('解绑 ' + p, async () => {
              await api('/me/unlink', { ...values(), provider: p });
              await show(page);
            })
          : start(p),
      );
    if (user.role !== 'owner')
      form.append(
        button('注销账号', async () => {
          if (confirm('永久注销账号并匿名保留已发表的评论？')) {
            await api('/me/delete', values());
            await done();
          }
        }),
      );
  }
  try {
    await show(user ? 'profile' : providers.includes(finish) ? 'finish' : 'login');
  } catch (e) {
    error.textContent = e.message;
  }
}
