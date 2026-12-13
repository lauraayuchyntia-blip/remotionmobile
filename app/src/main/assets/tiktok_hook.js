/* Disuntikkan ke halaman TikTok Live: meneruskan data Webcast ke aplikasi. */
(function () {
  'use strict';
  if (window.__tebakHook || !window.TTBridge) return;
  window.__tebakHook = true;

  function send(buffer, fromSocket) {
    try {
      var bytes = new Uint8Array(buffer), s = '';
      if (!bytes.length || bytes.length > 2000000) return;
      for (var i = 0; i < bytes.length; i += 8192) {
        s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
      }
      window.TTBridge.frame(btoa(s), fromSocket);
    } catch (e) { /* abaikan */ }
  }

  /* 1. WebSocket */
  var NativeWS = window.WebSocket;
  window.WebSocket = new Proxy(NativeWS, {
    construct: function (Target, args) {
      var ws = new (Function.prototype.bind.apply(Target, [null].concat(args)))();
      if (String(args[0]).indexOf('webcast') >= 0) {
        ws.addEventListener('message', function (e) {
          if (e.data instanceof ArrayBuffer) send(e.data, true);
          else if (e.data instanceof Blob) e.data.arrayBuffer().then(function (b) { send(b, true); });
        });
      }
      return ws;
    }
  });

  /* 2. HTTP polling (fetch & XHR) */
  var isFetchUrl = function (u) { return String(u).indexOf('/webcast/im/fetch') >= 0; };
  var nativeFetch = window.fetch;
  if (nativeFetch) {
    window.fetch = function (input) {
      var url = input && input.url ? input.url : input;
      var p = nativeFetch.apply(this, arguments);
      if (isFetchUrl(url)) {
        p.then(function (res) { return res.clone().arrayBuffer(); })
          .then(function (b) { send(b, false); })
          .catch(function () {});
      }
      return p;
    };
  }
  var open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    if (isFetchUrl(url)) {
      this.addEventListener('load', function () {
        if (this.responseType === 'arraybuffer') send(this.response, false);
        else if (this.responseType === 'blob') this.response.arrayBuffer().then(function (b) { send(b, false); });
      });
    }
    return open.apply(this, arguments);
  };

  /* 3. Info host + cadangan baca komentar dari tampilan */
  var roomSent = false;
  function readRoom() {
    var tag = document.getElementById('SIGI_STATE');
    if (!tag) return;
    try {
      var info = JSON.parse(tag.textContent).LiveRoom.liveRoomUserInfo.user;
      window.TTBridge.room(JSON.stringify({
        id: String(info.id || ''), uniqueId: info.uniqueId, nickname: info.nickname,
        avatar: info.avatarThumb || info.avatarMedium || '', status: info.status
      }));
      roomSent = true;
    } catch (e) { /* belum siap */ }
  }

  var done = new WeakSet(), first = true;
  function readChat() {
    var nodes = document.querySelectorAll('[data-e2e="chat-message"]');
    var out = [];
    Array.prototype.forEach.call(nodes, function (node) {
      if (done.has(node)) return;
      var owner = node.querySelector('[data-e2e="message-owner-name"]');
      if (!owner) return;
      done.add(node);
      if (first) return;
      // Teks komentar = elemen teks terakhir setelah nama.
      var walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT), t, text = '';
      while ((t = walker.nextNode())) {
        if (!owner.contains(t) && t.textContent.trim()) text = t.textContent.trim();
      }
      var img = node.querySelector('img');
      var name = owner.textContent.trim();
      if (text) out.push({ id: 'tt:' + name, uniqueId: '', name: name, avatar: img ? img.src : '', text: text });
    });
    if (nodes.length) first = false;
    if (out.length) window.TTBridge.dom(JSON.stringify(out));
  }

  setInterval(function () {
    if (!roomSent) readRoom();
    readChat();
  }, 1000);
})();
