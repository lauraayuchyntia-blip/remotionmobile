const assert = require('assert');
const A = require('../app/src/main/assets/arcade-core.js');

// Fisika: semua bola harus sampai finis, tidak ada yang macet.
let shortest = 999, longest = 0;
for (const [balls, radius, seeds] of [[2, 22, 60], [8, 22, 60], [40, 13, 15], [300, 8, 4]]) {
  for (let seed = 1; seed <= seeds; seed++) {
    const w = new A.World(seed * 77, radius);
    for (let i = 0; i < balls; i++) w.add({ i });
    let first = 0;
    for (let t = 0; t < 120 * 240 && w.finished.length < balls; t++) {
      w.step(1 / 120);
      if (!first && w.finished.length) first = w.time;
    }
    assert.strictEqual(w.finished.length, balls, `macet: seed ${seed}, ${balls} bola`);
    for (const b of w.balls) assert.ok(Number.isFinite(b.x + b.y) && b.x >= 0 && b.x <= A.W);
    shortest = Math.min(shortest, first);
    longest = Math.max(longest, first);
  }
}

// Antrean !req
assert.deepStrictEqual(A.parseCommand('!req Hati-Hati di Jalan - Tulus'), { cmd: 'req', arg: 'Hati-Hati di Jalan - Tulus' });
assert.strictEqual(A.parseCommand('!play').cmd, 'play');
assert.strictEqual(A.parseCommand('!player'), null);
assert.strictEqual(A.parseCommand('req lagu'), null);
const cd = {};
const s = new A.RequestStage({ capacity: 2, cooldownMs: 60000, cooldowns: cd });
const u = id => ({ id });
const a = s.reserve(u('a'), 'x', 0);
assert.ok(a.ok);
assert.strictEqual(s.reserve(u('a'), 'y', 0).reason, 'dup');
const b = s.reserve(u('b'), 'x', 0);
assert.strictEqual(s.reserve(u('c'), 'x', 0).reason, 'full');
assert.ok(s.resolve(a.entry, { title: 't' }, 0));
assert.ok(!s.resolve(b.entry, null, 0));       // lagu tidak ketemu: slot lepas, tanpa cooldown
assert.ok(s.reserve(u('b'), 'z', 1).ok);
const next = new A.RequestStage({ capacity: 2, cooldownMs: 60000, cooldowns: cd });
assert.strictEqual(next.reserve(u('a'), 'x', 30000).reason, 'cooldown');
assert.ok(next.reserve(u('a'), 'x', 60000).ok);
assert.ok(next.reserve(u('c'), 'x', 0).ok);    // yang tidak kebagian boleh langsung ikut

// Tarik tambang
const t = new A.Tug();
assert.strictEqual(t.chat(u('1'), '!a', 5000), 'a');
assert.strictEqual(t.chat(u('1'), 'b', 9000), 'a');   // tidak bisa pindah tim
assert.strictEqual(t.chat(u('2'), 'b', 9000), 'b');
assert.strictEqual(t.chat(u('2'), 'b', 9100), null);  // spam
for (let i = 0; i < 10 && !t.winner; i++) t.gift(u('2'), 5);
assert.strictEqual(t.winner, 'b');
console.log(`OK: arcade lolos. Juara finis antara ${shortest.toFixed(0)}-${longest.toFixed(0)} detik.`);
