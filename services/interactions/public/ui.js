export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
export function button(label, run) {
  const node = el('button', { type: 'button' }, label);
  node.onclick = async () => {
    node.disabled = true;
    try {
      await run();
    } catch (e) {
      const error = node.closest('dialog,.rb')?.querySelector('[role=alert]');
      if (error) error.textContent = e.message;
      else alert(e.message);
    } finally {
      node.disabled = false;
    }
  };
  return node;
}
export function dialog(title) {
  const modal = el('dialog', { className: 'rb', ariaLabel: title });
  const content = el('div');
  modal.append(
    el(
      'header',
      {},
      el('strong', {}, title),
      button('关闭', () => modal.close()),
    ),
    el('p', { role: 'alert' }),
    content,
  );
  modal.onclose = () => modal.remove();
  document.body.append(modal);
  modal.showModal();
  return { modal, content };
}
