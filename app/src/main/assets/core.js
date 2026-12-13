/* Logika game murni (tanpa DOM) supaya bisa dites dengan Node. */
(function (root) {
  'use strict';

  var COOLDOWN_MS = 5000;
  var ACTIVE_WINDOW_MS = 180000; // "pemain aktif" = menebak dalam 3 menit terakhir
  var WIN_BONUS = 15;
  var WIN_MS = 5000;
  var REVEAL_MS = 4000;

  function parseGuess(text, len) {
    var t = String(text || '').trim();
    if (t.length !== len || !/^[A-Za-z]+$/.test(t)) return null;
    return t.toUpperCase();
  }

  /* g = hijau, y = kuning, x = abu-abu */
  function evaluate(guess, secret) {
    var res = [], left = {}, i;
    for (i = 0; i < secret.length; i++) {
      if (guess[i] === secret[i]) res[i] = 'g';
      else left[secret[i]] = (left[secret[i]] || 0) + 1;
    }
    for (i = 0; i < secret.length; i++) {
      if (res[i]) continue;
      if (left[guess[i]] > 0) { res[i] = 'y'; left[guess[i]]--; }
      else res[i] = 'x';
    }
    return res;
  }

  /* +1 untuk tiap huruf (termasuk huruf ganda) yang baru terungkap di babak ini. */
  function newFinds(known, guess, res) {
    var now = {}, points = 0, i, c;
    for (i = 0; i < guess.length; i++) {
      if (res[i] !== 'x') now[guess[i]] = (now[guess[i]] || 0) + 1;
    }
    for (c in now) {
      var before = known[c] || 0;
      if (now[c] > before) { points += now[c] - before; known[c] = now[c]; }
    }
    return points;
  }

  function durationFor(players) {
    if (players > 15) return 60;
    if (players > 5) return 120;
    return 180;
  }

  function Leaderboard(data, onSave) {
    this.data = data || {};
    this.onSave = onSave || function () {};
  }
  Leaderboard.prototype.add = function (p, points) {
    if (points <= 0) return;
    var e = Object.prototype.hasOwnProperty.call(this.data, p.id) ? this.data[p.id] : { score: 0 };
    e.name = p.name;
    e.avatar = p.avatar;
    e.score += points;
    e.at = Date.now();
    this.data[p.id] = e;
    this.onSave(this.data);
  };
  Leaderboard.prototype.top = function (n) {
    var data = this.data;
    return Object.keys(data).map(function (k) { return data[k]; })
      .sort(function (a, b) { return b.score - a.score || a.at - b.at; })
      .slice(0, n);
  };
  Leaderboard.prototype.reset = function () {
    this.data = {};
    this.onSave(this.data);
  };

  function Game(words, board, opts) {
    opts = opts || {};
    this.words = words;
    this.board = board;
    this.random = opts.random || Math.random;
    this.recent = opts.recent || [];
    this.onSecret = opts.onSecret || function () {};
    this.active = new Map();
    this.cooldown = new Map();
    this.round = 0;
  }

  Game.prototype.activeCount = function (now) {
    var self = this;
    this.active.forEach(function (at, id) {
      if (now - at > ACTIVE_WINDOW_MS) self.active.delete(id);
    });
    return this.active.size;
  };

  Game.prototype.pickSecret = function () {
    var recent = this.recent;
    var pool = this.words.filter(function (w) { return recent.indexOf(w) < 0; });
    if (!pool.length) pool = this.words;
    var w = pool[Math.floor(this.random() * pool.length)];
    recent.push(w);
    while (recent.length > Math.min(150, this.words.length - 1)) recent.shift();
    this.onSecret(recent);
    return w;
  };

  Game.prototype.startRound = function (now, secret) {
    this.secret = (secret || this.pickSecret()).toUpperCase();
    this.len = this.secret.length;
    this.rows = [];
    this.dead = new Set();
    this.known = {};
    this.green = new Array(this.len).fill('');
    this.phase = 'playing';
    this.winner = null;
    this.round++;
    this.duration = durationFor(this.activeCount(now));
    this.deadline = now + this.duration * 1000;
  };

  Game.prototype.submit = function (player, text, now) {
    if (this.phase !== 'playing' || now >= this.deadline) return { ok: false, reason: 'closed' };
    var guess = parseGuess(text, this.len);
    if (!guess) return { ok: false, reason: 'format' };
    var dead = this.dead;
    if (guess.split('').some(function (c) { return dead.has(c); })) return { ok: false, reason: 'dead' };
    if (!player.isHost) {
      var last = this.cooldown.get(player.id);
      if (last !== undefined && now - last < COOLDOWN_MS) return { ok: false, reason: 'cooldown' };
      this.cooldown.set(player.id, now);
      this.active.set(player.id, now);
    }

    var res = evaluate(guess, this.secret);
    var points = newFinds(this.known, guess, res);
    var won = guess === this.secret;
    for (var i = 0; i < this.len; i++) {
      if (res[i] === 'g') this.green[i] = guess[i];
      // Hanya dikunci kalau hurufnya sama sekali tidak ada di kata rahasia,
      // jadi abu-abu karena huruf ganda tidak ikut terkunci.
      if (this.secret.indexOf(guess[i]) < 0) dead.add(guess[i]);
    }
    if (won) points += WIN_BONUS;
    if (player.isHost) points = 0;
    else this.board.add(player, points);

    var row = { player: player, guess: guess, res: res, points: points };
    this.rows.push(row);
    if (this.rows.length > 30) this.rows.shift();

    if (won) {
      this.phase = 'won';
      this.winner = player;
      this.until = now + WIN_MS;
    } else {
      // Makin ramai makin cepat: sisa waktu dipotong, tidak pernah ditambah.
      var d = durationFor(this.activeCount(now));
      if (d < this.duration) {
        this.duration = d;
        this.deadline = Math.min(this.deadline, now + d * 1000);
      }
    }
    return { ok: true, row: row, won: won };
  };

  /* Petunjuk dari gift: buka 1 huruf hijau acak. Huruf terakhir tidak pernah dibuka. */
  Game.prototype.reveal = function () {
    if (this.phase !== 'playing') return null;
    var hidden = [], i;
    for (i = 0; i < this.len; i++) if (!this.green[i]) hidden.push(i);
    if (hidden.length <= 1) return null;
    var at = hidden[Math.floor(this.random() * hidden.length)];
    var c = this.secret[at];
    this.green[at] = c;
    var shown = this.green.filter(function (g) { return g === c; }).length;
    this.known[c] = Math.max(this.known[c] || 0, shown);
    return { index: at, letter: c };
  };

  /* Kembalikan 'timeout', 'newround', atau null. */
  Game.prototype.tick = function (now) {
    if (this.phase === 'playing') {
      if (now >= this.deadline) {
        this.phase = 'timeout';
        this.until = now + REVEAL_MS;
        return 'timeout';
      }
    } else if (now >= this.until) {
      this.startRound(now);
      return 'newround';
    }
    return null;
  };

  var api = {
    parseGuess: parseGuess, evaluate: evaluate, newFinds: newFinds,
    durationFor: durationFor, Leaderboard: Leaderboard, Game: Game
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Core = api;
})(this);
