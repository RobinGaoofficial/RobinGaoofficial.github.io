const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { Liquid } = require('liquidjs');
const liquid = new Liquid();
const template = fs.readFileSync('_includes/article-style.html', 'utf8');
const startup = fs.readFileSync('_includes/style-start.js', 'utf8');
const controls = fs.readFileSync('assets/js/theme.js', 'utf8');

test('cached pages reconcile changed preferences without discarding an automatic history style', () => {
  const win = new EventTarget(), doc = new EventTarget(), menu = new EventTarget();
  const root = {dataset:{recommended:'humanities',style:'tech',styleSource:'auto'}};
  let manual = null;
  const storage = {getItem:key=>key === 'blog-style' ? manual : null,
    setItem:(_,value)=>{manual=value;}, removeItem:()=>{manual=null;}};
  Object.assign(doc, {documentElement:root, getElementById:()=>menu, querySelector:()=>null, querySelectorAll:()=>[]});
  menu.querySelector = () => ({});
  win.matchMedia = () => new EventTarget();
  const ctx = {window:win, document:doc, localStorage:storage, Event};
  vm.runInNewContext(controls, ctx);
  const restore = () => win.dispatchEvent(Object.assign(new Event('pageshow'), {persisted:true}));
  restore();
  assert.equal(root.dataset.style, 'tech');
  menu.value = 'humanities';
  menu.dispatchEvent(new Event('change'));
  assert.equal(root.dataset.styleSource, 'manual');
  assert.equal(root.dataset.style, 'humanities');
  manual = null;
  restore();
  assert.equal(root.dataset.style, 'tech');
  assert.equal(root.dataset.styleSource, 'auto');
  manual = 'tech';
  win.dispatchEvent(Object.assign(new Event('storage'), {key:'blog-style'}));
  assert.equal(root.dataset.style, 'tech');
  assert.equal(menu.value, 'tech');
});

test('explicit style takes priority, then category, then tag, with technology fallback', async () => {
  const site = { data: { article_styles: { technology: ['编程','ai'], humanities: ['随笔','文学'] } } };
  for (const [fields, expected] of [
    [{theme:'technology',categories:['文学']}, 'tech'],
    [{theme:'humanities',categories:['编程']}, 'humanities'],
    [{theme:'auto',categories:['随笔'],tags:['AI']}, 'humanities'],
    [{tags:['文学']}, 'humanities'],
    [{categories:['随笔','编程']}, 'tech'],
    [{}, 'tech']
  ]) {
    assert.equal(await liquid.parseAndRender(template, {page:{layout:'post',...fields},site}), expected);
  }
});

test('first paint uses the saved choice or the site-wide tech default', () => {
  for (const manual of [null, 'auto', 'invalid', 'tech', 'humanities', 'journal']) {
    const document = {documentElement:{dataset:{recommended:'humanities'}}};
    vm.runInNewContext(startup, {document, localStorage:{getItem:()=>manual},
      history:{state:{blogStyle:'humanities'}}});
    const expected = ['humanities','journal'].includes(manual) ? manual : 'tech';
    assert.equal(document.documentElement.dataset.style, expected);
  }
});
