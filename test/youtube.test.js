// YouTube 影片比對：用假的搜尋結果頁 / 影片頁測試，不連網路
const assert = require('assert');
const yt = require('../lib/youtube');

const vr = (videoId, title, channel, len) => ({ videoRenderer: { videoId, title: { runs: [{ text: title }] }, ownerText: { runs: [{ text: channel }] }, lengthText: { simpleText: len } } });
const data = { contents: { twoColumnSearchResultsRenderer: { primaryContents: { sectionListRenderer: { contents: [
  { itemSectionRenderer: { contents: [
    vr('aaaaaaaaaaa', '超負荷看刪減版打X加討論紐約地鐵事件 (完整版)', '別的頻道', '25:01'),
    vr('bbbbbbbbbbb', '超負荷看刪減版打X加討論紐約地鐵事件', 'Rex', '2:12'),
    { shelfRenderer: { content: { verticalListRenderer: { items: [vr('ccccccccccc', '無關影片 "quoted} brace', 'X', '1:00')] } } } }
  ] } }
] } } } } };
const html = `<html><script>var ytInitialData = ${JSON.stringify(data)};</script><script>var other = {"a":1};</script>`;

const parsed = yt.extractJSON(html, 'ytInitialData');
assert.deepStrictEqual(parsed, data);
const list = yt.collectVideos(parsed);
assert.strictEqual(list.length, 3);
assert.strictEqual(list[1].durationMs, 132000);
assert.strictEqual(yt.parseLength('1:02:03'), 3723000);

const st = { title: '超負荷看刪減版打X加討論紐約地鐵事件', artist: 'Rex', durationMs: 132500 };
assert.strictEqual(yt.pickBest(list, st).videoId, 'bbbbbbbbbbb');
assert.strictEqual(yt.pickBest(list, { title: '完全不同的歌', artist: 'Rex', durationMs: 132000 }), null);

assert.strictEqual(yt.parseCategory('..."publishDate":"2024","category":"Entertainment","x":1'), 'Entertainment');
assert.strictEqual(yt.parseCategory('no json'), null);

// lookup：假造 fetch
const realFetch = global.fetch;
const calls = [];
global.fetch = async (url) => {
  calls.push(url);
  if (url.includes('/results')) return new Response(html, { status: 200 });
  if (url.includes('/watch')) return new Response('{"microformat":{"playerMicroformatRenderer":{"category":"Entertainment"}}}', { status: 200 });
  if (url.includes('i.ytimg.com')) return new Response(Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]), { status: 200, headers: { 'content-type': 'image/jpeg' } });
  return new Response('', { status: 404 });
};
(async () => {
  const r = await yt.lookup(st);
  assert.strictEqual(r.videoId, 'bbbbbbbbbbb');
  assert.strictEqual(r.category, 'Entertainment');
  assert.strictEqual(r.isMusic, false);
  assert.ok(r.thumb.startsWith('data:image/jpeg;base64,'));
  assert.ok(calls.some((u) => u.includes('/vi/bbbbbbbbbbb/mqdefault.jpg')));
  const n = calls.length;
  await yt.lookup(st); // 第二次走快取
  assert.strictEqual(calls.length, n);
  global.fetch = realFetch;
  console.log('youtube test ok');
})().catch((e) => { console.error(e); process.exit(1); });
