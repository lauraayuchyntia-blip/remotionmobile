const assert = require('assert');
const Core = require('../app/src/main/assets/core.js');
const WORDS = require('../app/src/main/assets/words.js');

assert.strictEqual(Core.parseGuess(' meja ', 4), 'MEJA');
['mej', 'me ja', 'mej4', 'meja*', 'méja'].forEach(t => assert.strictEqual(Core.parseGuess(t, 4), null, t));
assert.deepStrictEqual(Core.evaluate('AABB', 'ABCD'), ['g', 'x', 'y', 'x']);
assert.deepStrictEqual([1, 5, 6, 15, 16].map(Core.durationFor), [180, 180, 120, 120, 60]);

const viewer = id => ({ id, name: id, avatar: '', isHost: false });
const host = { id: 'h', name: 'Host', avatar: '', isHost: true };
const board = new Core.Leaderboard({});
const g = new Core.Game(WORDS, board);
g.startRound(0, 'BUKU');

// huruf ganda: U kedua abu-abu tapi U tidak boleh terkunci
assert.ok(g.submit(host, 'UUUU', 0).ok);
assert.ok(!g.dead.has('U'));
g.submit(host, 'MEJA', 1);
assert.ok(g.dead.has('M') && g.dead.has('A'));
assert.strictEqual(g.submit(viewer('a'), 'BAKU', 10).reason, 'dead');
// tanpa validasi kamus + poin huruf baru
let r = g.submit(viewer('a'), 'BZZZ', 20);
assert.ok(r.ok);
assert.strictEqual(r.row.points, 1); // B
assert.strictEqual(g.submit(viewer('a'), 'KBBB', 30).reason, 'cooldown');
r = g.submit(viewer('a'), 'BUKU', 5020);
assert.ok(r.won);
assert.strictEqual(r.row.points, 1 + 15); // K baru (U sudah diungkap host) + bonus
assert.strictEqual(board.top(5)[0].score, 17);
assert.strictEqual(board.top(5).length, 1); // host tidak masuk leaderboard
assert.strictEqual(g.submit(viewer('b'), 'BUKU', 5030).reason, 'closed');
assert.strictEqual(g.tick(10019), null);
assert.strictEqual(g.tick(10020), 'newround');
assert.strictEqual(g.dead.size, 0);

// timer dinamis
const t = new Core.Game(WORDS, new Core.Leaderboard({}));
t.startRound(0, 'BUKU');
assert.strictEqual(t.duration, 180);
for (let i = 0; i < 6; i++) t.submit(viewer('p' + i), 'ZZZZ'.replace(/Z/g, 'B'), 1000);
assert.strictEqual(t.duration, 120);
assert.strictEqual(t.deadline, 121000);
for (let i = 6; i < 16; i++) t.submit(viewer('p' + i), 'BBBB', 2000);
assert.strictEqual(t.duration, 60);
assert.strictEqual(t.deadline, 62000);
assert.strictEqual(t.tick(62000), 'timeout');
assert.strictEqual(t.tick(66000), 'newround');

const gf = new Core.Game(WORDS, new Core.Leaderboard({}));
gf.startRound(0, 'BUKU');
for (let i = 0; i < 3; i++) assert.ok(gf.reveal());
assert.strictEqual(gf.reveal(), null); // huruf terakhir tidak dibuka
assert.strictEqual(gf.green.filter(Boolean).length, 3);

const counts = {};
WORDS.forEach(w => { assert.ok(/^[A-Z]{4,8}$/.test(w)); counts[w.length] = (counts[w.length] || 0) + 1; });
assert.ok([4, 5, 6, 7, 8].every(n => counts[n] > 20), JSON.stringify(counts));
console.log('OK: semua tes lolos.', WORDS.length, 'kata', counts);
