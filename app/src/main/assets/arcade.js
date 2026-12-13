(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var native = window.Android || null;
  var W = Arcade.W, H = 640;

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

  var cfg = load('arcade', { user: '', cooldown: 10, capacity: 8, sound: true });
  var saved = load('settings', {});
  if (!cfg.user && saved.tiktok) cfg.user = saved.tiktok;
  cfg.yt = cfg.yt || saved.url || '';
  cfg.platform = cfg.platform || 'yt';
  var cooldowns = load('reqCooldown', {});

  var game = null, test = false, connected = '', state = 'idle', until = 0;
  var world = null, camY = 0, stage = null, tug = null, players = new Map();
  var board = null, boards = {};

  /* ---------- layout ---------- */
  var cv = $('cv'), ctx = cv.getContext('2d');
  function resize() {
    var k = Math.min(window.innerWidth / W, window.innerHeight / H);
    $('stage').style.transform = 'translate(-50%,-50%) scale(' + k + ')';
    var d = Math.min(2, (window.devicePixelRatio || 1) * k);
    cv.width = W * d; cv.height = H * d;
    ctx.setTransform(d, 0, 0, d, 0, 0);
  }
  window.addEventListener('resize', resize);

  /* ---------- suara ---------- */
  var audio = null;
  function beep(freq, start, dur, type) {
    if (!cfg.sound) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      var t = audio.currentTime + (start || 0), o = audio.createOscillator(), g = audio.createGain();
      o.type = type || 'square';
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.07, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g); g.connect(audio.destination);
      o.start(t); o.stop(t + dur);
    } catch (e) { /* tanpa suara */ }
  }
  function fanfare() { [523, 659, 784, 1047, 1319].forEach(function (f, i) { beep(f, i * 0.11, 0.25); }); }

  /* ---------- gambar & teks ---------- */
  var images = {};
  function image(url) {
    if (!/^https:\/\/[^"'()\\\s]+$/.test(url || '')) return null;
    if (!images[url]) { images[url] = new Image(); images[url].src = url; }
    return images[url];
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function hue(s) {
    var h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
    return h;
  }
  function circle(x, y, r, url, label, ring) {
    var img = image(url);
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 7);
    ctx.fillStyle = 'hsl(' + hue(label) + ',65%,52%)';
    ctx.fill();
    if (img && img.complete && img.naturalWidth) {
      ctx.clip();
      ctx.drawImage(img, x - r, y - r, r * 2, r * 2);
    } else {
      ctx.fillStyle = '#fff';
      ctx.font = '900 ' + r + 'px system-ui';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label.replace('@', '').charAt(0).toUpperCase(), x, y);
    }
    ctx.restore();
    if (ring) {
      ctx.beginPath(); ctx.arc(x, y, r + 1, 0, 7);
      ctx.strokeStyle = ring; ctx.lineWidth = 2.5; ctx.stroke();
    }
  }

  var toastTimer = 0;
  function toast(text) {
    $('toast').textContent = '';
    $('toast').appendChild(el('span', '', text));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { $('toast').textContent = ''; }, 2500);
  }

  /* ---------- leaderboard ---------- */
  function boardFor(name) {
    var key = (test ? 'test_' : 'lb_') + name;
    if (!boards[key]) {
      boards[key] = new Core.Leaderboard(test ? {} : load(key, {}), test ? null : function (d) { save(key, d); });
    }
    return boards[key];
  }
  function renderTop() {
    var box = $('top');
    box.textContent = '';
    board.top(5).forEach(function (p, i) {
      var li = el('li', '', (i + 1) + '. ' + p.name.slice(0, 14));
      li.appendChild(el('b', '', p.score));
      box.appendChild(li);
    });
  }

  /* ---------- lagu ---------- */
  var giftSeen = false; // YouTube: teks gift baru muncul setelah gift pertama masuk
  var requests = {}, requestSeq = 0, leaderBall = null, switchedAt = 0;

  function stopMusic() {
    if (stage) stage.entries.forEach(function (e) { if (e.song && e.song.audio) e.song.audio.pause(); });
    leaderBall = null;
    $('now').hidden = true;
  }
  function playSong(ball) {
    if (leaderBall && leaderBall.data.song.audio) leaderBall.data.song.audio.pause();
    leaderBall = ball;
    switchedAt = performance.now();
    var song = ball.data.song;
    $('now').hidden = false;
    if (image(song.art)) $('nowArt').src = song.art; else $('nowArt').removeAttribute('src');
    $('nowTitle').textContent = '▶ ' + song.title;
    $('nowArtist').textContent = song.artist + ' • req ' + ball.data.user.name;
    if (cfg.sound && song.audio) song.audio.play().catch(function () {});
    else if (cfg.sound && test) beep(330 + hue(song.title), 0, 0.3, 'triangle');
  }

  function request(user, query) {
    if (!query) { toast('Format: !req judul - artis'); return; }
    var out = stage.reserve(user, query, Date.now());
    if (!out.ok) {
      var why = {
        running: 'balapan lagi jalan, ketik lagi di babak berikutnya',
        full: 'babak penuh, ketik lagi di babak berikutnya',
        dup: 'sudah dapat slot di babak ini',
        cooldown: 'tunggu ' + Math.ceil((out.wait || 0) / 60000) + ' menit lagi'
      }[out.reason];
      toast(user.name + ': ' + why);
      return;
    }
    var id = String(++requestSeq);
    requests[id] = { entry: out.entry, stage: stage };
    renderLobby();
    if (test) {
      setTimeout(function () {
        window.Bridge.onSong({ reqId: id, song: { title: query, artist: 'Lagu tes', art: '', preview: '' } });
      }, 200);
    } else if (native) native.searchSong(id, query);
  }

  /* ---------- alur babak ---------- */
  function newRound() {
    state = 'lobby';
    until = 0;
    world = null;
    camY = 0;
    players = new Map();
    requests = {};
    stopMusic();
    if (game === 'song') {
      stage = new Arcade.RequestStage({ capacity: Number(cfg.capacity), cooldownMs: cfg.cooldown * 60000, cooldowns: test ? {} : cooldowns });
    }
    if (game === 'tug') { tug = new Arcade.Tug(); state = 'tug'; }
    renderLobby();
    renderTop();
  }

  function waiting() {
    return game === 'song' ? stage.ready().length : players.size;
  }

  function startRace() {
    var list = game === 'song' ? stage.ready() : Array.from(players.values());
    if (list.length < 2) { toast('Minimal 2 peserta'); return; }
    state = 'race';
    until = 0;
    if (game === 'song') stage.open = false;
    var radius = game === 'song' ? 22 : list.length <= 10 ? 16 : list.length <= 40 ? 12 : 9;
    world = new Arcade.World(Date.now() & 0x7fffffff, radius);
    list.forEach(function (item) { world.add(item); });
    renderLobby();
    beep(660, 0, 0.15); beep(990, 0.15, 0.3);
  }

  function finishRace() {
    var winners = world.finished.slice(0, 3);
    if (game === 'song') {
      var w = winners[0].data.user;
      board.add(w, 10);
    } else {
      winners.forEach(function (b, i) { board.add(b.data, [10, 6, 3][i]); });
    }
    state = 'result';
    until = Date.now() + (game === 'song' ? 12000 : 8000);
    renderLobby();
    renderTop();
    fanfare();
  }

  function finishTug() {
    var winner = tug.winner || (tug.pos < 0 ? 'a' : tug.pos > 0 ? 'b' : null);
    tug.winner = winner || 'seri';
    tug.top(50).filter(function (s) { return s.team === winner; }).forEach(function (s, i) {
      board.add(s.user, i === 0 ? 10 : 3);
    });
    state = 'result';
    until = Date.now() + 8000;
    renderLobby();
    renderTop();
    fanfare();
  }

  /* ---------- tampilan lobi / hasil ---------- */
  function face(user) {
    var f = el('span', 'face');
    if (image(user.avatar)) f.style.backgroundImage = 'url("' + user.avatar + '")';
    else { f.textContent = user.name.replace('@', '').charAt(0).toUpperCase(); f.style.backgroundColor = 'hsl(' + hue(user.name) + ',65%,52%)'; }
    return f;
  }

  var countdownNode = null;
  function renderLobby() {
    var box = $('lobby');
    box.textContent = '';
    countdownNode = null;
    if (state === 'lobby') {
      box.appendChild(el('h2', '', game === 'song' ? 'Ketik: !req judul - artis' : 'Ketik: !play'));
      box.appendChild(el('p', '', game === 'song'
        ? stage.entries.length + '/' + stage.capacity + ' lagu • minimal 2'
        : players.size + ' pemain • minimal 2'));
      countdownNode = el('p', 'big');
      box.appendChild(countdownNode);
      if (game === 'song') {
        stage.entries.forEach(function (e) {
          var row = el('div', 'song'), img = el('img'), text = el('div');
          if (e.song && image(e.song.art)) img.src = e.song.art;
          text.appendChild(el('b', '', e.song ? e.song.title : 'Mencari: ' + e.query));
          text.appendChild(el('small', '', (e.song ? e.song.artist + ' • ' : '') + e.user.name));
          row.appendChild(img); row.appendChild(text); row.appendChild(face(e.user));
          box.appendChild(row);
        });
      } else {
        var faces = el('div', 'faces');
        players.forEach(function (u) { faces.appendChild(face(u)); });
        box.appendChild(faces);
      }
    } else if (state === 'result' && game !== 'tug') {
      box.appendChild(el('h2', '', '🏆 PEMENANG'));
      world.finished.slice(0, game === 'song' ? 1 : 3).forEach(function (b, i) {
        var user = game === 'song' ? b.data.user : b.data;
        box.appendChild(face(user));
        box.appendChild(el('p', '', (i + 1) + '. ' + user.name + (game === 'song' ? ' — ' + b.data.song.title : '')));
      });
    }
  }

  /* ---------- chat ---------- */
  function onComment(m) {
    var user = { id: m.id, name: m.name, avatar: m.avatar };
    $('feed').textContent = '💬 ' + m.name + ': ' + m.text;
    if (game === 'tug') {
      if (state === 'tug' && tug.chat(user, m.text, Date.now())) startTugClock();
      return;
    }
    var c = Arcade.parseCommand(m.text);
    if (!c) return;
    if (game === 'song' && c.cmd === 'req') {
      if (state === 'result') toast(user.name + ': tunggu babak baru lalu ketik lagi');
      else request(user, c.arg);
    } else if (game === 'play' && c.cmd === 'play' && state !== 'result') {
      if (players.has(user.id) || players.size >= 300) return;
      players.set(user.id, user);
      if (state === 'race') world.add(user); // langsung masuk walau balapan sudah jalan
      else renderLobby();
      beep(880, 0, 0.05, 'triangle');
    }
  }
  function startTugClock() { if (!until) until = Date.now() + 120000; }

  /* ---------- gambar ---------- */
  function drawCourse() {
    var c = world.course, top = camY - 80, bottom = camY + H + 80;
    ctx.lineCap = 'round';
    c.walls.forEach(function (w) {
      if (Math.max(w.y1, w.y2) < top || Math.min(w.y1, w.y2) > bottom) return;
      ctx.beginPath(); ctx.moveTo(w.x1, w.y1 - camY); ctx.lineTo(w.x2, w.y2 - camY);
      ctx.strokeStyle = '#5ec8ff'; ctx.lineWidth = 7; ctx.stroke();
    });
    c.spinners.forEach(function (s) {
      if (s.y < top || s.y > bottom) return;
      var a = world.time * s.speed, x = Math.cos(a) * s.len, y = Math.sin(a) * s.len;
      ctx.beginPath(); ctx.moveTo(s.x - x, s.y - y - camY); ctx.lineTo(s.x + x, s.y + y - camY);
      ctx.strokeStyle = '#ff3b5c'; ctx.lineWidth = 8; ctx.stroke();
    });
    c.pegs.forEach(function (p) {
      if (p.y < top || p.y > bottom) return;
      ctx.beginPath(); ctx.arc(p.x, p.y - camY, p.r, 0, 7);
      ctx.fillStyle = p.bumper ? '#e8a317' : '#8d92d6'; ctx.fill();
    });
    for (var x = 0; x < W; x += 20) {
      for (var row = 0; row < 2; row++) {
        ctx.fillStyle = (x / 20 + row) % 2 ? '#fff' : '#222';
        ctx.fillRect(x, c.finish - camY + row * 12 + world.radius, 20, 12);
      }
    }
  }

  function drawBalls() {
    var lead = world.leader();
    world.balls.forEach(function (b) {
      var y = b.y - camY;
      if (y < -40 || y > H + 40) return;
      var song = game === 'song';
      var user = song ? b.data.user : b.data;
      circle(b.x, y, b.r, song ? b.data.song.art : user.avatar, song ? b.data.song.title : user.name, b === lead ? '#ffd166' : '#fff8');
      if (world.balls.length <= 12) {
        ctx.fillStyle = '#fff'; ctx.font = '700 9px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.fillText(user.name.slice(0, 12), b.x, y + b.r + 2);
      }
    });
  }

  function drawTug() {
    var x = W / 2 + tug.pos * 1.4, y = 300;
    ctx.fillStyle = '#e0223f33'; ctx.fillRect(0, 150, 40, 300);
    ctx.fillStyle = '#2f7bff33'; ctx.fillRect(W - 40, 150, 40, 300);
    ctx.strokeStyle = '#d9a86c'; ctx.lineWidth = 9;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    ctx.fillStyle = '#ffd166'; ctx.beginPath(); ctx.arc(x, y, 14, 0, 7); ctx.fill();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = '900 24px system-ui';
    ctx.fillStyle = '#ff5b73'; ctx.fillText('TIM A', 80, 170);
    ctx.fillStyle = '#5c9bff'; ctx.fillText('TIM B', W - 80, 170);
    ctx.font = '700 12px system-ui'; ctx.fillStyle = '#fff';
    ctx.fillText(tug.count.a + ' orang', 80, 194);
    ctx.fillText(tug.count.b + ' orang', W - 80, 194);
    var seen = { a: 0, b: 0 };
    tug.top(16).forEach(function (s) {
      var i = seen[s.team]++;
      var px = (s.team === 'a' ? 40 : W - 150) + (i % 4) * 36;
      circle(px, 370 + Math.floor(i / 4) * 38, 15, s.user.avatar, s.user.name);
    });
    ctx.fillStyle = '#ffd166'; ctx.font = '900 18px system-ui'; ctx.textAlign = 'center';
    if (state === 'result') {
      ctx.fillText(tug.winner === 'seri' ? 'SERI!' : '🏆 TIM ' + tug.winner.toUpperCase() + ' MENANG!', W / 2, 110);
    } else {
      ctx.fillText('Ketik A atau B di chat', W / 2, 90);
      ctx.fillStyle = '#fff'; ctx.font = '700 12px system-ui';
      ctx.fillText(cfg.platform === 'tt' ? 'Like & gift menambah tenaga timmu' : giftSeen ? '🎁 Gift menambah tenaga timmu' : 'Komentar A / B menarik tali', W / 2, 114);
      if (until) ctx.fillText('⏱ ' + Math.max(0, Math.ceil((until - Date.now()) / 1000)) + ' dtk', W / 2, 136);
    }
  }

  var previous = 0, carry = 0;
  function frame(t) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.1, (t - previous) / 1000 || 0);
    previous = t;
    if (!game) return;
    var now = Date.now();

    if (state === 'lobby') {
      if (waiting() >= 2) {
        if (!until) until = now + (game === 'song' ? 30000 : 20000);
        if (game === 'song' && stage.ready().length >= stage.capacity) until = Math.min(until, now + 5000);
        if (countdownNode) countdownNode.textContent = Math.max(0, Math.ceil((until - now) / 1000));
        // tunggu pencarian lagu selesai, paling lama 10 detik tambahan
        var pending = game === 'song' && stage.entries.length > stage.ready().length;
        if (now >= until && (!pending || now >= until + 10000)) startRace();
      }
    } else if (state === 'race') {
      for (carry += dt; carry >= 1 / 120; carry -= 1 / 120) world.step(1 / 120);
      var lead = world.leader();
      camY += (Math.max(0, Math.min(lead.y - H * 0.55, world.course.finish - H * 0.7)) - camY) * Math.min(1, dt * 5);
      if (game === 'song' && lead !== leaderBall &&
          (!leaderBall || world.finished.length || (lead.y > leaderBall.y + 25 && performance.now() - switchedAt > 1500))) {
        playSong(lead);
      }
      var done = world.finished.length;
      if (done && !until) until = now + (game === 'song' ? 1000 : 8000);
      if (done && (now >= until || done >= Math.min(3, world.balls.length))) finishRace();
    } else if (state === 'tug') {
      if (tug.winner || (until && now >= until)) finishTug();
    } else if (state === 'result' && now >= until) {
      newRound();
    }

    ctx.fillStyle = '#10112a';
    ctx.fillRect(0, 0, W, H);
    if (world) { drawCourse(); drawBalls(); }
    if (state === 'result' && game !== 'tug') { ctx.fillStyle = '#000b'; ctx.fillRect(0, 0, W, H); }
    if (game === 'tug') drawTug();
  }

  /* ---------- koneksi ---------- */
  function setStatus(cls, text) {
    $('status').className = 'pill ' + cls;
    $('status').textContent = text;
  }
  var lastStatus = ['', ''];
  window.Bridge = {
    onStatus: function (s) {
      if (test) return;
      lastStatus = [s.state, s.text];
      setStatus(s.state, s.text);
      if (s.state === 'fatal') { connected = ''; toast(s.text); }
    },
    onHost: function () {},
    onChat: function (list) { if (!test && game) list.forEach(onComment); },
    onGift: function (g) {
      if (test) return;
      giftSeen = true;
      if (game !== 'tug' || state !== 'tug') return;
      tug.gift({ id: g.id, name: g.name, avatar: g.avatar }, g.count || 1);
      startTugClock();
      toast('🎁 ' + g.name + ' kirim ' + g.gift);
    },
    onLike: function (l) {
      if (test || game !== 'tug' || state !== 'tug') return;
      tug.like({ id: l.id, name: l.name, avatar: l.avatar }, l.count || 1);
      startTugClock();
    },
    onSong: function (r) {
      var req = requests[r.reqId];
      if (!req || req.stage !== stage) return;
      delete requests[r.reqId];
      if (r.song && r.song.preview) {
        r.song.audio = new Audio(r.song.preview);
        r.song.audio.loop = true;
        r.song.audio.preload = 'auto';
      }
      if (stage.resolve(req.entry, r.song, Date.now())) {
        if (!test) save('reqCooldown', cooldowns);
      } else {
        toast(req.entry.user.name + ': ' + (r.error ? 'pencarian lagu gagal, coba lagi' : 'lagu tidak ketemu'));
      }
      if (state === 'lobby') renderLobby();
    }
  };

  /* ---------- menu ---------- */
  var TITLES = { song: '🎵 BALAP LAGU', play: '🔴 BALAP BOLA', tug: '🪢 TARIK TAMBANG' };
  function open(name) {
    var yt = $('platform').value === 'yt';
    var target = $('user').value.trim();
    if (!yt) target = target.replace(/^@/, '');
    cfg.platform = yt ? 'yt' : 'tt';
    cfg[yt ? 'yt' : 'user'] = target;
    cfg.cooldown = Number($('cooldown').value);
    cfg.capacity = Number($('capacity').value);
    test = $('test').checked;
    save('arcade', cfg);
    if (!test) {
      if (yt && !/youtu\.?be|^[A-Za-z0-9_-]{11}$/.test(target)) { $('menuMsg').textContent = 'Tempel link YouTube Live dulu, atau centang Mode tes.'; return; }
      if (!yt && !/^[A-Za-z0-9._]{2,32}$/.test(target)) { $('menuMsg').textContent = 'Isi username TikTok dulu, atau centang Mode tes.'; return; }
      if (!native) { $('menuMsg').textContent = 'Koneksi live hanya jalan di APK.'; return; }
    }
    document.activeElement.blur();
    game = name;
    board = boardFor(name);
    $('menu').hidden = true;
    $('play').hidden = false;
    $('bots').hidden = !test;
    $('title').textContent = TITLES[name];
    $('feed').textContent = '';
    if (test) setStatus('', 'MODE TES');
    else if (connected !== cfg.platform + ':' + target) {
      connected = cfg.platform + ':' + target;
      giftSeen = false;
      setStatus('connecting', 'Menghubungkan…');
      if (yt) native.connect(target); else native.connectTikTok(target);
    } else setStatus(lastStatus[0], lastStatus[1]);
    newRound();
  }
  Array.prototype.forEach.call(document.querySelectorAll('.game'), function (b) {
    b.onclick = function () { open(b.getAttribute('data-game')); };
  });

  /* ---------- mode tes ---------- */
  var botSeq = 0;
  var SONGS = ['Laskar Pelangi', 'Hati-Hati di Jalan', 'Sial', 'Kangen', 'Separuh Aku', 'Akad', 'Bertaut', 'Komang', 'Dan', 'Kupu-Kupu', 'Monokrom', 'Fix You'];
  function addBot() {
    var i = ++botSeq;
    var m = { id: 'bot' + i, name: 'Bot' + i, avatar: '' };
    m.text = game === 'song' ? '!req ' + SONGS[i % SONGS.length] : game === 'play' ? '!play' : (Math.random() < 0.5 ? 'a' : 'b');
    onComment(m);
    if (game === 'tug' && state === 'tug' && Math.random() < 0.5) {
      tug.gift(m, 1 + Math.floor(Math.random() * 2));
    }
  }
  $('botOne').onclick = addBot;
  $('botMany').onclick = function () { for (var i = 0; i < 10; i++) addBot(); };
  function skip() {
    if (state === 'lobby') startRace();
    else if (state === 'tug') finishTug();
    else if (state === 'result') newRound();
    else if (state === 'race') { stopMusic(); newRound(); }
  }
  $('botGo').onclick = skip;

  /* ---------- pengaturan (tahan judul 1 detik) ---------- */
  var hold = 0, armed = false;
  function labels() {
    $('sSound').textContent = 'Suara: ' + (cfg.sound ? 'ON' : 'OFF');
    $('sReset').textContent = armed ? 'Ketuk lagi untuk HAPUS' : 'Reset leaderboard game ini';
    $('sPage').hidden = !native || test || cfg.platform !== 'tt';
  }
  $('title').addEventListener('pointerdown', function () {
    hold = setTimeout(function () { armed = false; labels(); $('settings').hidden = false; }, 1000);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (n) {
    $('title').addEventListener(n, function () { clearTimeout(hold); });
  });
  document.addEventListener('contextmenu', function (e) { if (e.target.id !== 'user') e.preventDefault(); });
  $('sSound').onclick = function () {
    cfg.sound = !cfg.sound;
    save('arcade', cfg);
    if (leaderBall && leaderBall.data.song.audio) {
      if (cfg.sound) leaderBall.data.song.audio.play().catch(function () {});
      else leaderBall.data.song.audio.pause();
    }
    labels();
  };
  $('sSkip').onclick = function () { $('settings').hidden = true; skip(); };
  function showPage() { if (native && !test && cfg.platform === 'tt') { $('settings').hidden = true; native.showTikTok(); } }
  $('sPage').onclick = showPage;
  $('status').onclick = showPage;
  $('sReset').onclick = function () {
    if (!armed) { armed = true; labels(); return; }
    armed = false;
    board.reset();
    renderTop();
    labels();
  };
  $('sMenu').onclick = function () {
    stopMusic();
    game = null;
    state = 'idle';
    $('settings').hidden = true;
    $('play').hidden = true;
    $('menu').hidden = false;
  };
  $('sClose').onclick = function () { $('settings').hidden = true; };

  function showPlatform() {
    var yt = $('platform').value === 'yt';
    $('user').placeholder = yt ? 'link YouTube Live' : 'username TikTok (tanpa @)';
    $('user').value = yt ? cfg.yt : cfg.user;
    $('menuMsg').textContent = '';
  }
  $('platform').onchange = showPlatform;
  $('platform').value = cfg.platform;
  showPlatform();
  $('cooldown').value = String(cfg.cooldown);
  $('capacity').value = String(cfg.capacity);
  resize();
  requestAnimationFrame(frame);
})();
