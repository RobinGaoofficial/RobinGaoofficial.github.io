const test = require('node:test');
const assert = require('node:assert/strict');
const { avatarCrop, updateCommentAvatars, saveAvatar } = require('../assets/js/interactions.js');

test('centers portrait and landscape avatar crops', () => {
  assert.deepEqual(avatarCrop(320, 200), [60, 0, 200, 200]);
  assert.deepEqual(avatarCrop(200, 320), [0, 60, 200, 200]);
});

test('refreshes author and reply mentions in place without changing other avatars', () => {
  const root = { objectId: 12, user_id: 7, avatar: 'old', children: [
    { objectId: 13, pid: '12', user_id: '8', avatar: 'other', reply_user: { avatar: 'old' } },
    { objectId: 14, pid: '13', user_id: '7', avatar: 'old', reply_user: { avatar: 'other' } },
  ] };
  updateCommentAvatars([root], '7', 'new');
  assert.equal(root.avatar, 'new');
  assert.deepEqual(root.children.map(c => [c.avatar, c.reply_user.avatar]), [['other', 'new'], ['new', 'other']]);
});

test('saves only the thumbnail on the authenticated current-user endpoint', async () => {
  await saveAvatar('https://comments.example', 'session', 'thumbnail', async (url, init) => {
    assert.equal(url, 'https://comments.example/api/user');
    assert.equal(init.method, 'PUT');
    assert.equal(init.headers.Authorization, 'Bearer session');
    assert.deepEqual(JSON.parse(init.body), { avatar: 'thumbnail' });
    return Response.json({ errno: 0 });
  });
  await assert.rejects(saveAvatar('https://comments.example', 'expired', 'thumbnail',
    async () => new Response(null, {status: 401})), /重新登录/);
});
