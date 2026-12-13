(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var native = window.Android || null; // null kalau dibuka di browser biasa

  /* ---------- penyimpanan ---------- */
  function load(key, fallback) {
    try {
      var s = native ? native.load(key) : localStorage.getItem(key);
      return s ? JSON.parse(s) : fallback;
    } catch (e) { return fallback; }
  }
  function save(key, value) {
    try {
      var s = JSON.stringify(value);
      if (native) native.save(key, s); else localStorage.setItem(key, s);
    } catch (e) { /* abaikan */ }
  }

  var settings = load('settings', { sound: true, lockRatio: true, showSim: true, url: '' });
  settings.platform = settings.platform || 'yt';
  settings.tiktok = settings.tiktok || '';
  settings.gift = settings.gift || 'letter';
  var board = new Core.Leaderboard(load('leaderboard', {}), function (d) { save('leaderboard', d); });
  var recent = load('recent', []);

  var host = { id: 'host', name: 'Host', avatar: '', isHost: true };
  var game = null;
  var sim = false;
  var typed = '';
  var running = false;
  var lastSecond = -1;

  /* ---------- layout 9:16 ---------- */
  function resize() {
    var w = window.innerWidth, h = window.innerHeight;
    if (settings.lockRatio) {
      if (w / h > 9 / 16) w = Math.floor(h * 9 / 16);
      else h = Math.floor(w * 16 / 9);
    }
    $('stage').style.width = w + 'px';
    $('stage').style.height = h + 'px';
    if (game) { renderBoard(false); renderInput(); }
  }
  window.addEventListener('resize', resize);

  /* ---------- suara (Web Audio) ---------- */
  var audio = null;
  function beep(freq, start, dur, type, vol) {
    if (!settings.sound) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === 'suspended') audio.resume();
      var t = audio.currentTime + (start || 0);
      var o = audio.createOscillator(), g = audio.createGain();
      o.type = type || 'square';
      o.frequency.value = freq;
      g.gain.setValueAtTime(vol || 0.08, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g); g.connect(audio.destination);
      o.start(t); o.stop(t + dur);
    } catch (e) { /* tanpa suara */ }
  }
  var sfx = {
    key: function () { beep(420, 0, 0.04, 'triangle'); },
    guess: function () { beep(520, 0, 0.07); beep(700, 0.07, 0.08); },
    win: function () { [523, 659, 784, 1047, 784, 1047, 1319].forEach(function (f, i) { beep(f, i * 0.11, 0.22, 'square', 0.1); }); },
    lose: function () { [392, 330, 262].forEach(function (f, i) { beep(f, i * 0.2, 0.3, 'sawtooth'); }); },
    tick: function () { beep(880, 0, 0.05, 'sine', 0.12); },
    gift: function () { [988, 1319, 1760].forEach(function (f, i) { beep(f, i * 0.07, 0.15, 'triangle', 0.12); }); }
  };

  /* ---------- render ---------- */
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function setAvatar(node, player) {
    var url = /^https:\/\/[^"'()\\\s]+$/.test(player.avatar || '') ? player.avatar : '';
    node.style.backgroundImage = url ? 'url("' + url + '")' : '';
    node.textContent = url ? '' : (player.name || '?').replace('@', '').charAt(0).toUpperCase();
  }
  function avatar(player, cls) {
    var a = el('span', 'ava' + (cls ? ' ' + cls : ''));
    setAvatar(a, player);
    return a;
  }
  function tileSize(max, reserved) {
    var avail = $('stage').clientWidth - reserved;
    return Math.min(max, Math.floor((avail - (game.len - 1) * 4) / game.len));
  }

  function renderHost() {
    $('hostName').textContent = host.name;
    setAvatar($('hostAva'), host);
  }

  function renderLeaders() {
    var box = $('leaders'), top = currentBoard().top(5);
    box.textContent = '';
    for (var i = 0; i < 5; i++) {
      var d = el('div', 'lead'), p = top[i];
      d.appendChild(el('em', '', '#' + (i + 1)));
      if (p) {
        d.appendChild(avatar(p));
        d.appendChild(el('small', '', p.name));
        d.appendChild(el('b', '', p.score));
      } else d.appendChild(el('span', 'empty', '?'));
      box.appendChild(d);
    }
  }

  function renderBoard(animate) {
    var box = $('board'), size = tileSize(36, 60);
    box.textContent = '';
    box.style.setProperty('--tile', size + 'px');
    var fit = Math.max(1, Math.floor((box.clientHeight + 5) / (size + 19)));
    var rows = game.rows.slice(-fit);
    rows.forEach(function (r, idx) {
      var row = el('div', 'row' + (animate && idx === rows.length - 1 ? ' new' : ''));
      row.appendChild(avatar(r.player));
      var who = el('div', 'who'), name = el('small', '', r.player.name);
      if (r.player.isHost) name.appendChild(el('u', '', 'HOST'));
      else if (r.points) name.appendChild(el('i', '', '+' + r.points));
      var tiles = el('div', 'tiles');
      for (var i = 0; i < r.guess.length; i++) {
        var t = el('div', 'tile ' + r.res[i], r.guess[i]);
        t.style.animationDelay = (i * 0.07) + 's';
        tiles.appendChild(t);
      }
      who.appendChild(name);
      who.appendChild(tiles);
      row.appendChild(who);
      box.appendChild(row);
    });
  }

  function renderInput() {
    var box = $('input');
    box.textContent = '';
    box.style.setProperty('--tile', tileSize(38, 24) + 'px');
    for (var i = 0; i < game.len; i++) {
      var cls = 'tile', ch = '';
      if (typed) { ch = typed[i] || ''; if (ch) cls += ' typed'; }
      else if (game.green[i]) { ch = game.green[i]; cls += ' known'; }
      box.appendChild(el('div', cls, ch));
    }
  }

  var keys = {};
  function buildKeyboard() {
    ['QWERTYUIOP', 'ASDFGHJKL', '>ZXCVBNM<'].forEach(function (line) {
      var row = el('div', 'kr');
      line.split('').forEach(function (c) {
        var label = c === '>' ? 'KIRIM' : c === '<' ? '⌫' : c;
        var b = el('button', 'key' + (c === '>' || c === '<' ? ' wide' : ''), label);
        b.addEventListener('click', function () { press(c); });
        keys[c] = b;
        row.appendChild(b);
      });
      $('keyboard').appendChild(row);
    });
  }

  function renderKeyboard() {
    var best = {}, rank = { y: 1, g: 2 };
    game.rows.forEach(function (r) {
      for (var i = 0; i < r.guess.length; i++) {
        var c = r.guess[i], s = r.res[i];
        if (rank[s] && (!best[c] || rank[s] > rank[best[c]])) best[c] = s;
      }
    });
    game.green.forEach(function (c) { if (c) best[c] = 'g'; });
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach(function (c) {
      keys[c].disabled = game.dead.has(c);
      keys[c].className = 'key' + (best[c] ? ' ' + best[c] : '');
    });
  }

  function renderAll(animate) {
    $('lenLabel').textContent = '• ' + game.len + ' HURUF';
    renderLeaders();
    renderKeyboard();
    renderInput();
    renderBoard(animate);
  }

  var toastTimer = 0;
  function toast(text) {
    $('toast').textContent = text;
    $('toast').classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { $('toast').classList.remove('show'); }, 1500);
  }

  /* ---------- permainan ---------- */
  var simBoard = new Core.Leaderboard({});
  function currentBoard() { return sim ? simBoard : board; }

  function startGame(testMode) {
    sim = testMode;
    giftSeen = false;
    showGiftHint();
    if (sim) simBoard = new Core.Leaderboard({});
    game = new Core.Game(WORDS, currentBoard(), {
      recent: recent,
      onSecret: function (r) { save('recent', r); }
    });
    game.startRound(Date.now());
    running = true;
    typed = '';
    lastSecond = -1;
    $('start').hidden = true;
    $('game').hidden = false;
    $('result').hidden = true;
    setStatus(sim ? 'idle' : 'connected', sim ? 'MODE TES' : 'LIVE');
    updateSimButton();
    renderHost();
    renderAll(false);
  }

  function backToStart(message) {
    running = false;
    game = null;
    stopBots();
    stopConfetti();
    if (native) native.disconnect();
    $('game').hidden = true;
    $('settings').hidden = true;
    $('simPanel').hidden = true;
    $('start').hidden = false;
    $('connect').disabled = false;
    $('startStatus').textContent = message || '';
  }

  function submit(player, text) {
    if (!running) return null;
    var out = game.submit(player, text, Date.now());
    if (out.ok) {
      renderAll(true);
      if (out.won) showWinner(out.row); else sfx.guess();
    }
    return out;
  }

  function press(c) {
    if (!running || game.phase !== 'playing') return;
    if (c === '<') typed = typed.slice(0, -1);
    else if (c === '>') {
      if (typed.length !== game.len) { toast('Harus ' + game.len + ' huruf'); return; }
      var out = submit(host, typed);
      if (out && out.ok) typed = '';
      else if (out && out.reason === 'dead') toast('Ada huruf yang sudah terkunci');
    } else {
      if (game.dead.has(c) || typed.length >= game.len) return;
      typed += c;
    }
    sfx.key();
    renderInput();
  }

  // Keyboard fisik (untuk tes di PC).
  document.addEventListener('keydown', function (e) {
    if ($('game').hidden) return;
    if (e.key === 'Enter') { e.preventDefault(); press('>'); }
    else if (e.key === 'Backspace') press('<');
    else if (/^[a-z]$/i.test(e.key)) press(e.key.toUpperCase());
  });

  function showWord() {
    var box = $('resultWord');
    box.textContent = '';
    box.style.setProperty('--tile', tileSize(34, 90) + 'px');
    game.secret.split('').forEach(function (c) { box.appendChild(el('div', 'tile g', c)); });
    $('result').hidden = false;
  }

  function showWinner(row) {
    $('resultTitle').textContent = '🎉 TERTEBAK!';
    $('resultAva').hidden = false;
    setAvatar($('resultAva'), row.player);
    $('resultName').textContent = row.player.name;
    $('resultNote').textContent = row.player.isHost ? 'Host tidak dapat poin' : '+' + row.points + ' poin';
    showWord();
    sfx.win();
    startConfetti();
  }

  function showTimeout() {
    $('resultTitle').textContent = '⏰ WAKTU HABIS';
    $('resultAva').hidden = true;
    $('resultName').textContent = 'Jawabannya:';
    $('resultNote').textContent = 'Kata baru segera muncul…';
    showWord();
    sfx.lose();
  }

  function frame() {
    if (!running) return;
    var now = Date.now();
    var event = game.tick(now);
    if (event === 'timeout') showTimeout();
    else if (event === 'newround') {
      typed = '';
      $('result').hidden = true;
      stopConfetti();
      renderAll(false);
    }
    var left = game.phase === 'playing' ? Math.max(0, Math.ceil((game.deadline - now) / 1000)) : 0;
    $('clock').textContent = Math.floor(left / 60) + ':' + ('0' + (left % 60)).slice(-2);
    $('bar').style.width = (left / game.duration * 100) + '%';
    $('timer').classList.toggle('low', left <= 15);
    $('fast').hidden = game.duration !== 60;
    $('players').textContent = '👥 ' + game.activeCount(now);
    if (left !== lastSecond && left > 0 && left <= 5) sfx.tick();
    lastSecond = left;
  }
  setInterval(frame, 200);

  /* ---------- confetti ---------- */
  var confettiRaf = 0;
  function startConfetti() {
    stopConfetti();
    var cv = $('confetti'), ctx = cv.getContext('2d');
    var W = cv.width = $('stage').clientWidth, H = cv.height = $('stage').clientHeight;
    var colors = ['#22b95f', '#e8a317', '#ff3b5c', '#5ec8ff', '#fff', '#b57bff'];
    var parts = [];
    for (var i = 0; i < 110; i++) {
      parts.push({
        x: Math.random() * W, y: -Math.random() * H * 0.7,
        vx: Math.random() * 2 - 1, vy: 2 + Math.random() * 3,
        s: 4 + Math.random() * 6, a: Math.random() * 6, c: colors[i % colors.length]
      });
    }
    (function draw() {
      ctx.clearRect(0, 0, W, H);
      parts.forEach(function (p) {
        p.x += p.vx; p.y += p.vy; p.a += 0.15;
        if (p.y > H) p.y = -10;
        ctx.fillStyle = p.c;
        ctx.fillRect(p.x, p.y, p.s, p.s * Math.abs(Math.sin(p.a)));
      });
      confettiRaf = requestAnimationFrame(draw);
    })();
  }
  function stopConfetti() {
    cancelAnimationFrame(confettiRaf);
    var cv = $('confetti');
    cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
  }

  /* ---------- koneksi YouTube (dipanggil dari Kotlin) ---------- */
  function setStatus(state, text) {
    $('status').className = 'pill ' + state;
    $('status').textContent = text;
  }

  var connecting = false;
  var lastLike = 0;
  var giftSeen = false; // YouTube: fitur gift baru aktif setelah gift pertama masuk
  function showGiftHint() {
    $('hint').textContent = 'Ketik kata di chat! Jumlah huruf harus pas.' + (giftSeen ? ' 🎁 Gift aktif!' : '');
  }
  function isOwner(m) {
    return m.id === host.id ||
      !!(m.uniqueId && host.uniqueId && m.uniqueId.toLowerCase() === host.uniqueId.toLowerCase());
  }

  function gift(g) {
    if (isOwner(g)) return;
    if (!giftSeen) { giftSeen = true; showGiftHint(); }
    var sender = { id: g.id, name: g.name, avatar: g.avatar, isHost: false };
    var hint = settings.gift === 'letter' ? game.reveal() : null;
    var label = '🎁 ' + g.name + ' (' + (g.gift || 'Gift') + ') ';
    if (hint) {
      toast(label + 'membuka huruf ' + hint.letter);
    } else {
      currentBoard().add(sender, 20);
      toast(label + '+20 poin');
    }
    sfx.gift();
    renderAll(false);
  }
  window.Bridge = {
    onHost: function (h) {
      host = { id: h.id || 'host', uniqueId: h.uniqueId || '', name: h.name, avatar: h.avatar, isHost: true };
      renderHost();
    },
    onGift: function (g) {
      if (sim || !running) return;
      gift(g);
    },
    onLike: function (l) {
      if (sim || !running || Date.now() - lastLike < 8000) return;
      lastLike = Date.now();
      toast('❤️ ' + l.name + ' menyukai live');
    },
    onStatus: function (s) {
      if (sim) return;
      if (connecting) {
        if (s.state === 'connected') { connecting = false; startGame(false); }
        else if (s.state === 'fatal') { connecting = false; backToStart(s.text); }
        else $('startStatus').textContent = s.text;
      } else if (running) {
        setStatus(s.state, s.text);
        if (s.state === 'fatal') toast(s.text);
      }
    },
    onChat: function (messages) {
      if (sim || !running) return;
      messages.forEach(function (m) {
        var isHost = isOwner(m); // host yang ikut chat juga tidak dapat poin
        submit(isHost ? host : { id: m.id, name: m.name, avatar: m.avatar, isHost: false }, m.text);
      });
    }
  };

  function showPlatform() {
    var tt = settings.platform === 'tt';
    $('tabYt').className = tt ? '' : 'on';
    $('tabTt').className = tt ? 'on' : '';
    $('prompt').textContent = tt ? 'Masukkan username TikTok (tanpa @)' : 'Tempel link YouTube Live kamu';
    $('url').placeholder = tt ? 'username' : 'https://youtube.com/live/...';
    $('url').value = tt ? settings.tiktok : settings.url;
    $('startStatus').textContent = '';
  }
  function choose(platform) {
    settings.platform = platform;
    save('settings', settings);
    showPlatform();
  }
  $('tabYt').onclick = function () { choose('yt'); };
  $('tabTt').onclick = function () { choose('tt'); };

  $('connect').onclick = function () {
    var url = $('url').value.trim();
    var tt = settings.platform === 'tt';
    if (tt) url = url.replace(/^@/, '');
    if (!url) { $('startStatus').textContent = tt ? 'Isi username dulu.' : 'Isi link dulu.'; return; }
    if (tt && !/^[A-Za-z0-9._]{2,32}$/.test(url)) { $('startStatus').textContent = 'Username saja, bukan link.'; return; }
    if (!native) { $('startStatus').textContent = 'Koneksi live hanya jalan di APK. Pakai Mode Tes di browser.'; return; }
    settings[tt ? 'tiktok' : 'url'] = url;
    save('settings', settings);
    document.activeElement.blur();
    if (tt) {
      // Game langsung dibuka; status koneksi tampil di pojok kanan atas.
      connecting = false;
      host = { id: 'host', uniqueId: url, name: url, avatar: '', isHost: true };
      startGame(false);
      setStatus('connecting', 'Menghubungkan…');
      native.connectTikTok(url);
      return;
    }
    sim = false;
    connecting = true;
    host = { id: 'host', name: 'Host', avatar: '', isHost: true };
    $('connect').disabled = true;
    $('startStatus').textContent = 'Menghubungkan…';
    native.connect(url);
  };
  $('paste').onclick = function () {
    if (native) $('url').value = native.clipboard().trim();
    else if (navigator.clipboard) navigator.clipboard.readText().then(function (t) { $('url').value = t; });
  };
  $('testmode').onclick = function () {
    connecting = false;
    if (native) native.disconnect();
    host = { id: 'host', name: 'Host (Kamu)', avatar: '', isHost: true };
    startGame(true);
  };

  /* ---------- mode tes ---------- */
  var botTimer = 0, crowd = 3, botSeq = 0;
  var NAMES = ['Budi', 'Sari', 'Agus', 'Dewi', 'Rizky', 'Putri', 'Joko', 'Ayu', 'Bayu', 'Nanda', 'Fajar', 'Intan',
    'Dimas', 'Lestari', 'Yoga', 'Citra', 'Eko', 'Maya', 'Hendra', 'Wulan', 'Andi', 'Rina'];

  function bot(i) { return { id: 'bot' + i, name: NAMES[i % NAMES.length], avatar: '', isHost: false }; }
  function allowed(w) { return w.split('').every(function (c) { return !game.dead.has(c); }); }
  function botGuess() {
    var pool = WORDS.filter(function (w) { return w.length === game.len && w !== game.secret && allowed(w); });
    if (pool.length) return pool[Math.floor(Math.random() * pool.length)];
    var letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').filter(function (c) { return !game.dead.has(c); });
    var s = '';
    for (var i = 0; i < game.len; i++) s += letters[Math.floor(Math.random() * letters.length)];
    return s;
  }
  function botStep() {
    if (!running || !sim) return;
    submit(bot(botSeq++ % crowd), botGuess());
  }
  function stopBots() {
    clearInterval(botTimer);
    botTimer = 0;
    $('botAuto').textContent = 'Bot otomatis: OFF';
  }
  function updateSimButton() {
    $('simBtn').hidden = !(sim && settings.showSim);
    if (!sim || !settings.showSim) $('simPanel').hidden = true;
  }

  $('simBtn').onclick = function () { $('simPanel').hidden = !$('simPanel').hidden; };
  Array.prototype.forEach.call(document.querySelectorAll('[data-crowd]'), function (b) {
    b.onclick = function () {
      crowd = Number(b.getAttribute('data-crowd'));
      // Daftarkan semua bot sebagai pemain aktif supaya timer dinamis bisa dites.
      for (var i = 0; i < crowd; i++) { game.cooldown.delete('bot' + i); submit(bot(i), botGuess()); }
      toast(crowd + ' pemain menebak');
    };
  });
  $('botAuto').onclick = function () {
    if (botTimer) { stopBots(); return; }
    botTimer = setInterval(botStep, 1800);
    $('botAuto').textContent = 'Bot otomatis: ON';
    botStep();
  };
  $('botWin').onclick = function () {
    $('simPanel').hidden = true;
    var p = bot(botSeq++ % crowd);
    game.cooldown.delete(p.id);
    submit(p, game.secret);
  };
  $('botEnd').onclick = function () {
    $('simPanel').hidden = true;
    if (game.phase === 'playing') game.deadline = Date.now();
  };

  /* ---------- pengaturan tersembunyi ---------- */
  var holdTimer = 0, resetArmed = false;
  function cancelHold() { clearTimeout(holdTimer); }
  $('host').addEventListener('pointerdown', function () { holdTimer = setTimeout(openSettings, 1000); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (n) { $('host').addEventListener(n, cancelHold); });
  document.addEventListener('contextmenu', function (e) { if (e.target.id !== 'url') e.preventDefault(); });

  function labels() {
    $('sSound').textContent = 'Suara: ' + (settings.sound ? 'ON' : 'OFF');
    $('sRatio').textContent = 'Kunci rasio 9:16: ' + (settings.lockRatio ? 'ON' : 'OFF');
    $('sSim').textContent = 'Tombol tes 🧪: ' + (settings.showSim ? 'Tampil' : 'Sembunyi');
    $('sGift').textContent = 'Gift penonton: ' + (settings.gift === 'letter' ? 'buka 1 huruf' : '+20 poin') +
      (settings.platform === 'yt' && !giftSeen ? ' (belum terdeteksi)' : '');
    $('sPage').hidden = !(native && !sim && settings.platform === 'tt');
    $('sReset').textContent = resetArmed ? 'Ketuk lagi untuk HAPUS SEMUA' : 'Reset Leaderboard';
  }
  function openSettings() { resetArmed = false; labels(); $('settings').hidden = false; }
  function toggle(key) {
    settings[key] = !settings[key];
    save('settings', settings);
    labels();
    updateSimButton();
    resize();
  }
  $('sSound').onclick = function () { toggle('sound'); };
  $('sRatio').onclick = function () { toggle('lockRatio'); };
  $('sSim').onclick = function () { toggle('showSim'); };
  $('sGift').onclick = function () {
    settings.gift = settings.gift === 'letter' ? 'points' : 'letter';
    save('settings', settings);
    labels();
  };
  function openTikTok() {
    if (native && !sim && settings.platform === 'tt') { $('settings').hidden = true; native.showTikTok(); }
  }
  $('sPage').onclick = openTikTok;
  $('status').onclick = openTikTok;
  $('botGift').onclick = function () {
    $('simPanel').hidden = true;
    var p = bot(botSeq++ % crowd);
    gift({ id: p.id, name: p.name, avatar: '', gift: 'Mawar' });
  };
  $('sSkip').onclick = function () {
    $('settings').hidden = true;
    if (game.phase === 'playing') game.deadline = Date.now();
  };
  $('sReset').onclick = function () {
    if (!resetArmed) { resetArmed = true; labels(); return; }
    resetArmed = false;
    board.reset();
    simBoard.reset();
    labels();
    renderLeaders();
    toast('Leaderboard direset');
  };
  $('sExit').onclick = function () { backToStart(''); };
  $('sClose').onclick = function () { $('settings').hidden = true; };

  buildKeyboard();
  showPlatform();
  resize();
})();
