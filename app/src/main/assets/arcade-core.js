/* Logika & fisika 3 game arcade (tanpa DOM, bisa dites dengan Node). */
(function (root) {
  'use strict';

  var W = 360;               // lebar dunia
  var GRAVITY = 900;
  var MAX_V = 420;
  var START_Y = 60;

  function rng(seed) {
    var a = seed >>> 0 || 1;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ---------- lintasan ---------- */
  function buildCourse(seed, sections) {
    var rand = rng(seed), pegs = [], walls = [], spinners = [];
    var y = 260, last = -1;
    for (var s = 0; s < (sections || 22); s++) {
      var kind = Math.floor(rand() * 4);
      if (kind === last) kind = (kind + 1) % 4;
      last = kind;
      if (kind === 0) {                       // hutan paku
        for (var r = 0; r < 4; r++) {
          for (var x = r % 2 ? 90 : 45; x < W - 20; x += 90) {
            pegs.push({ x: x + rand() * 8 - 4, y: y + r * 75, r: 7, bounce: 0.55 });
          }
        }
        y += 4 * 75;
      } else if (kind === 1) {                // dua perosotan selang-seling
        walls.push({ x1: 0, y1: y, x2: 235, y2: y + 100 });
        walls.push({ x1: W, y1: y + 185, x2: 125, y2: y + 285 });
        y += 380;
      } else if (kind === 2) {                // baling-baling
        var dir = rand() < 0.5 ? -1 : 1;
        spinners.push({ x: 100, y: y + 70, len: 58, speed: dir * (1.6 + rand()) });
        spinners.push({ x: 260, y: y + 70, len: 58, speed: -dir * (1.6 + rand()) });
        spinners.push({ x: 180, y: y + 220, len: 70, speed: dir * 2 });
        y += 320;
      } else {                                // bumper pantul
        pegs.push({ x: 100, y: y + 30, r: 26, bounce: 1.05, bumper: true });
        pegs.push({ x: 260, y: y + 30, r: 26, bounce: 1.05, bumper: true });
        pegs.push({ x: 180, y: y + 160, r: 32, bounce: 1.05, bumper: true });
        y += 270;
      }
      y += 40;
    }
    return { pegs: pegs, walls: walls, spinners: spinners, finish: y + 120 };
  }

  function World(seed, radius, sections) {
    this.course = buildCourse(seed, sections);
    this.radius = radius;
    this.random = rng(seed ^ 0x5f3759df);
    this.balls = [];
    this.time = 0;
    this.finished = [];
  }

  World.prototype.add = function (data) {
    var r = this.radius;
    var b = {
      data: data, r: r,
      x: r + 4 + this.random() * (W - 2 * r - 8),
      y: START_Y + this.random() * 40,
      vx: this.random() * 60 - 30, vy: 0,
      best: 0, mark: 0, stallAt: this.time, ghostUntil: 0, done: false
    };
    this.balls.push(b);
    return b;
  };

  function bounceOff(b, nx, ny, overlap, restitution) {
    b.x += nx * overlap;
    b.y += ny * overlap;
    var vn = b.vx * nx + b.vy * ny;
    if (vn < 0) {
      b.vx -= (1 + restitution) * vn * nx;
      b.vy -= (1 + restitution) * vn * ny;
    }
  }

  function hitSegment(b, x1, y1, x2, y2, restitution, push) {
    var dx = x2 - x1, dy = y2 - y1;
    var t = Math.max(0, Math.min(1, ((b.x - x1) * dx + (b.y - y1) * dy) / (dx * dx + dy * dy)));
    var px = b.x - (x1 + dx * t), py = b.y - (y1 + dy * t);
    var d = Math.sqrt(px * px + py * py), min = b.r + 3;
    if (d >= min || d === 0) return;
    bounceOff(b, px / d, py / d, min - d, restitution);
    if (push) b.vx += push * (py > 0 ? -1 : 1) * 0.2;
  }

  World.prototype.collideCourse = function (b) {
    var c = this.course, i, o, dx, dy, d, min;
    for (i = 0; i < c.pegs.length; i++) {
      o = c.pegs[i];
      dy = b.y - o.y;
      min = b.r + o.r;
      if (dy > min || dy < -min) continue;
      dx = b.x - o.x;
      d = Math.sqrt(dx * dx + dy * dy);
      if (d >= min || d === 0) continue;
      bounceOff(b, dx / d, dy / d, min - d, o.bounce);
      // bola tepat di atas paku: dorong ke samping supaya tidak diam
      if (Math.abs(dx) < 2) b.vx += this.random() < 0.5 ? -50 : 50;
    }
    for (i = 0; i < c.walls.length; i++) {
      o = c.walls[i];
      if (b.y < Math.min(o.y1, o.y2) - 40 || b.y > Math.max(o.y1, o.y2) + 40) continue;
      hitSegment(b, o.x1, o.y1, o.x2, o.y2, 0.25);
    }
    for (i = 0; i < c.spinners.length; i++) {
      o = c.spinners[i];
      if (Math.abs(b.y - o.y) > o.len + b.r + 5) continue;
      var a = this.time * o.speed, ex = Math.cos(a) * o.len, ey = Math.sin(a) * o.len;
      hitSegment(b, o.x - ex, o.y - ey, o.x + ex, o.y + ey, 0.6, o.speed * o.len);
    }
  };

  World.prototype.collideBalls = function () {
    var balls = this.balls, size = this.radius * 2, grid = new Map(), i, b;
    for (i = 0; i < balls.length; i++) {
      b = balls[i];
      if (b.done) continue;
      var cx = Math.floor(b.x / size), cy = Math.floor(b.y / size);
      for (var ox = -1; ox <= 1; ox++) {
        for (var oy = -1; oy <= 1; oy++) {
          var list = grid.get((cy + oy) * 1000 + cx + ox);
          if (!list) continue;
          for (var j = 0; j < list.length; j++) {
            var o = list[j], dx = b.x - o.x, dy = b.y - o.y, d2 = dx * dx + dy * dy;
            if (d2 >= size * size || d2 === 0) continue;
            var d = Math.sqrt(d2), nx = dx / d, ny = dy / d, push = (size - d) / 2;
            b.x += nx * push; b.y += ny * push;
            o.x -= nx * push; o.y -= ny * push;
            var v = (b.vx - o.vx) * nx + (b.vy - o.vy) * ny;
            if (v < 0) {
              var k = v * 0.85;
              b.vx -= k * nx; b.vy -= k * ny;
              o.vx += k * nx; o.vy += k * ny;
            }
          }
        }
      }
      var key = cy * 1000 + cx;
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(b);
    }
  };

  World.prototype.step = function (dt) {
    this.time += dt;
    var balls = this.balls, i, b;
    for (i = 0; i < balls.length; i++) {
      b = balls[i];
      if (b.done) continue;
      b.vy += GRAVITY * dt;
      b.vx *= 0.998;
      var v = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      if (v > MAX_V) { b.vx *= MAX_V / v; b.vy *= MAX_V / v; }
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      if (this.time >= b.ghostUntil) this.collideCourse(b);
    }
    this.collideBalls();
    for (i = 0; i < balls.length; i++) {
      b = balls[i];
      if (b.done) continue;
      if (b.x < b.r) { b.x = b.r; b.vx = Math.abs(b.vx) * 0.6; }
      if (b.x > W - b.r) { b.x = W - b.r; b.vx = -Math.abs(b.vx) * 0.6; }
      if (b.y < b.r) { b.y = b.r; b.vy = Math.abs(b.vy) * 0.3; }
      // Anti-macet: kalau 1,5 detik tidak turun, bola "menembus" rintangan sebentar.
      if (b.y > b.mark + 30) { b.mark = b.y; b.stallAt = this.time; }
      else if (this.time - b.stallAt > 1.5) {
        b.ghostUntil = this.time + 0.5;
        b.vy = 220;
        b.vx = this.random() * 160 - 80;
        b.y += 6;
        b.stallAt = this.time;
      }
      if (b.y > b.best) b.best = b.y;
      if (b.y >= this.course.finish) {
        b.done = true;
        this.finished.push(b);
      }
    }
  };

  /* Bola terdepan (paling bawah) yang belum finis; pemenang kalau sudah ada. */
  World.prototype.leader = function () {
    if (this.finished.length) return this.finished[0];
    var best = null;
    for (var i = 0; i < this.balls.length; i++) {
      if (!best || this.balls[i].y > best.y) best = this.balls[i];
    }
    return best;
  };

  /* ---------- antrean !req ---------- */
  function RequestStage(opts) {
    this.capacity = opts.capacity || 8;
    this.cooldownMs = opts.cooldownMs || 600000;
    this.cooldowns = opts.cooldowns || {};   // id -> waktu request terakhir
    this.entries = [];
    this.open = true;
  }
  RequestStage.prototype.wait = function (id, now) {
    var last = this.cooldowns[id];
    return last === undefined ? 0 : Math.max(0, last + this.cooldownMs - now);
  };
  /* Pesan slot selagi lagunya dicari. */
  RequestStage.prototype.reserve = function (user, query, now) {
    if (!this.open) return { ok: false, reason: 'running' };
    if (this.entries.some(function (e) { return e.user.id === user.id; })) return { ok: false, reason: 'dup' };
    var wait = this.wait(user.id, now);
    if (wait > 0) return { ok: false, reason: 'cooldown', wait: wait };
    if (this.entries.length >= this.capacity) return { ok: false, reason: 'full' };
    var entry = { user: user, query: query, song: null };
    this.entries.push(entry);
    return { ok: true, entry: entry };
  };
  /* Cooldown baru dihitung kalau lagunya benar-benar ketemu. */
  RequestStage.prototype.resolve = function (entry, song, now) {
    var i = this.entries.indexOf(entry);
    if (i < 0) return false;
    if (!song) { this.entries.splice(i, 1); return false; }
    entry.song = song;
    this.cooldowns[entry.user.id] = now;
    return true;
  };
  RequestStage.prototype.ready = function () {
    return this.entries.filter(function (e) { return e.song; });
  };

  function parseCommand(text) {
    var m = /^\s*!\s*(req|play)\b\s*(.*)$/i.exec(String(text || ''));
    if (!m) return null;
    return { cmd: m[1].toLowerCase(), arg: m[2].trim().slice(0, 80) };
  }

  /* ---------- tarik tambang ---------- */
  function Tug(random) {
    this.random = random || Math.random;
    this.teams = {};          // id -> 'a' | 'b'
    this.count = { a: 0, b: 0 };
    this.score = {};          // id -> {user, power}
    this.last = {};
    this.pos = 0;             // -100 = A menang, +100 = B menang
    this.winner = null;
  }
  Tug.prototype.join = function (user, team) {
    if (this.teams[user.id]) return this.teams[user.id];
    if (!team) team = this.count.a <= this.count.b ? 'a' : 'b';
    this.teams[user.id] = team;
    this.count[team]++;
    return team;
  };
  Tug.prototype.pull = function (user, power) {
    if (this.winner) return 0;
    var team = this.join(user);
    // tim yang lebih sedikit orangnya dapat bonus tenaga
    var mine = this.count[team], other = this.count[team === 'a' ? 'b' : 'a'];
    var boost = mine < other ? Math.min(2, other / mine) : 1;
    var move = power * boost;
    this.pos += team === 'a' ? -move : move;
    var s = this.score[user.id] || (this.score[user.id] = { user: user, power: 0, team: team });
    s.power += power;
    if (this.pos <= -100) { this.pos = -100; this.winner = 'a'; }
    if (this.pos >= 100) { this.pos = 100; this.winner = 'b'; }
    return move;
  };
  Tug.prototype.chat = function (user, text, now) {
    var t = String(text || '').trim().toLowerCase().replace(/^!/, '');
    var team = t === 'a' || t === 'b' ? t : null;
    if (!team && t !== 'tarik') return null;
    if (now - (this.last[user.id] || 0) < 1000) return null;
    this.last[user.id] = now;
    var joined = this.join(user, team);
    this.pull(user, 2);
    return joined;
  };
  Tug.prototype.like = function (user, count) { this.pull(user, Math.min(count, 30) * 0.15); };
  Tug.prototype.gift = function (user, count) { this.pull(user, Math.min(count, 20) * 8); };
  Tug.prototype.top = function (n) {
    var s = this.score;
    return Object.keys(s).map(function (k) { return s[k]; })
      .sort(function (x, y) { return y.power - x.power; }).slice(0, n);
  };

  var api = { W: W, World: World, buildCourse: buildCourse, RequestStage: RequestStage, parseCommand: parseCommand, Tug: Tug };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Arcade = api;
})(this);
