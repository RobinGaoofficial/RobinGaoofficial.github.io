// Compatibility patch for @waline/client 3.16.2 and @waline/core 0.1.0.
// OAuth providers may omit profile fields; the comment API expects strings.
const original = 'h.nick=s.value.display_name,h.mail=s.value.email,h.link=s.value.url';
const replacement = 'h.nick=s.value.display_name??``,h.mail=s.value.email??``,h.link=s.value.url??``';
const replyOriginal = 'h.pid=n.replyId,h.rid=n.rootId,h.at=n.replyUser';
const replyReplacement = 'h.pid=String(n.replyId),h.rid=String(n.rootId),h.at=n.replyUser??``';
const editOriginal = '(0,q.createElementVNode)(`button`,{type:`button`,class:`wl-edit`,onClick:a[0]||=t=>n(`edit`,e.comment)},[(0,q.createVNode)((0,q.unref)(ka))])';
const editReplacement = 'p.value?' + editOriginal + ':(0,q.createCommentVNode)(`owner-only edit`,!0)';
function patchWaline(source) {
  // Pass the active Vue refs to the blog editor so saving needn't remount a reply form.
  const provide = '(0,q.provide)(At,c)';
  const profile = 'ue=()=>{s.value={},r(`log`)}';
  const nickname = 'textContent:(0,q.toDisplayString)((0,q.unref)(s).display_name)},null,8,eo)';
  const avatarButton = '(0,q.createElementVNode)(`button`,{type:`button`,class:`blog-avatar-change`,onClick:openAvatarEditor},`更换头像`)';
  for (const [from, to] of [
    [original, replacement], [replyOriginal, replyReplacement], [editOriginal, editReplacement],
    [provide, provide + ',(0,q.provide)(`blog-avatar-editor`,()=>blogAvatarEditor?.(n,()=>u.value))'],
    [profile, profile + ',openAvatarEditor=(0,q.inject)(`blog-avatar-editor`)'],
    [nickname, nickname + ',' + avatarButton],
  ]) {
    if (source.split(from).length !== 2) throw new Error('Waline code changed; review the compatibility patch.');
    source = source.replace(from, to);
  }
  return source + '\nlet blogAvatarEditor; export function setAvatarEditor(open) { blogAvatarEditor = open; }\n';
}
module.exports = { patchWaline, replacement, replyReplacement, editReplacement };
