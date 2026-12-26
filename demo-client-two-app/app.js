/* ===========================================================================
 *  The client's app (Nate, Dec 26): their PWA, opened from the invite link MTC sends them.
 *
 *    Devices        add this device (notifications on), see / name / remove devices, push on or off per device, mute everything
 *    Notifications  what MTC sends them ("your website has been updated"), newest first
 *    Chat           talk to MTC: their website chat channel, answered in MTC's Mobile Controller (Chats)
 *    Images         upload, name, describe, tag and delete pictures for their site
 *
 *  Everything goes through the client-portal function (window.CLIENT_APP.api). The invite link (?join=…) is exchanged once for a
 *  session that this device keeps; there is no password. Plain browser JavaScript, no build step.
 * ======================================================================== */
(function () {
  "use strict";
  var CFG = window.CLIENT_APP || {};
  var API = CFG.api;
  var KEY = "client-app:" + (CFG.client || "app") + ":session";
  var root = document.getElementById("app");
  var session = "";
  try { session = localStorage.getItem(KEY) || ""; } catch (e) { session = ""; }
  var state = { client: null, devices: [], vapid: "", tab: (location.hash || "#devices").slice(1), notes: [], images: [], said: "" };

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function when(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : d.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  }
  function call(action, body) {
    return fetch(API, {
      method: "POST",
      headers: Object.assign({ "content-type": "application/json" }, session ? { authorization: "Bearer " + session } : {}),
      body: JSON.stringify(Object.assign({}, body || {}, { action: action })),
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.ok) {
        var err = new Error((j && j.error && j.error.message) || "Something went wrong.");
        err.code = j && j.error && j.error.code;
        throw err;
      }
      return j;
    });
  }
  function say(text) { state.said = text || ""; var s = document.getElementById("said"); if (s) s.textContent = state.said; }

  /* the same short id the function gives a device, from its push endpoint, so this device knows itself in the list */
  function deviceId(endpoint) {
    var h = 2166136261;
    for (var i = 0; i < endpoint.length; i += 1) { h ^= endpoint.charCodeAt(i); h = Math.imul(h, 16777619); }
    return "d" + ((h >>> 0).toString(36)).padStart(7, "0");
  }
  function keyBytes(b64) {
    var s = b64.replace(/-/g, "+").replace(/_/g, "/");
    var bin = atob(s + "===".slice((s.length + 3) % 4));
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }
  var thisDevice = "";
  function findThisDevice() {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return Promise.resolve("");
    return navigator.serviceWorker.ready.then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
      thisDevice = sub ? deviceId(sub.endpoint) : "";
      return thisDevice;
    }).catch(function () { return ""; });
  }

  /* ── signing in: the invite link, once per device ── */
  function joinFromLink() {
    var code = new URLSearchParams(location.search).get("join");
    if (!code) return Promise.resolve();
    return call("join", { code: code }).then(function (j) {
      session = j.session;
      try { localStorage.setItem(KEY, session); } catch (e) {}
      history.replaceState(null, "", location.pathname + location.hash);
    }).catch(function (e) { say(e.message); });
  }

  function load() {
    return call("me").then(function (j) {
      state.client = j.client;
      state.devices = j.devices || [];
      state.vapid = j.vapidPublic || "";
      return findThisDevice();
    });
  }

  /* ── the frame: a title, the screen, the tabs at the bottom ── */
  var TABS = [["devices", "Devices", "📱"], ["notifications", "Notifications", "🔔"], ["chat", "Chat", "💬"], ["images", "Images", "🖼️"]];
  function draw() {
    root.replaceChildren();
    if (!session || !state.client) return drawSignIn();
    var head = el("header", "top");
    head.append(el("h1", "", CFG.name || state.client.name), el("p", "", TABS.filter(function (t) { return t[0] === state.tab; })[0][1]));
    var main = el("main", "screen screen-" + state.tab);
    var said = el("p", "said", state.said);
    said.id = "said";
    var nav = el("nav", "tabs");
    TABS.forEach(function (t) {
      var b = el("button", "tab" + (t[0] === state.tab ? " on" : ""));
      b.type = "button";
      b.append(el("span", "ico", t[2]), el("span", "", t[1]));
      b.addEventListener("click", function () { go(t[0]); });
      nav.append(b);
    });
    root.append(head, said, main, nav);
    if (state.tab === "devices") drawDevices(main);
    else if (state.tab === "notifications") drawNotes(main);
    else if (state.tab === "chat") drawChat(main);
    else drawImages(main);
  }
  function go(tab) {
    state.tab = tab;
    say("");
    if (location.hash !== "#" + tab) history.replaceState(null, "", "#" + tab);
    draw();
  }
  window.addEventListener("hashchange", function () { var t = location.hash.slice(1); if (t && t !== state.tab) go(t); });

  function drawSignIn() {
    var box = el("div", "signin");
    box.append(el("h1", "", CFG.name || "Your app"), el("p", "", state.said || "Open the invite link we sent you on this phone or computer, and you are in. No password."));
    root.append(box);
  }

  /* ── Devices ── */
  function drawDevices(main) {
    var mute = el("label", "card row mute");
    var mt = el("div");
    mt.append(el("strong", "", "Mute all notifications"), el("small", "", state.client.muted ? "Muted: nothing is sent to any device." : "Notifications are on."));
    var sw = el("input");
    sw.type = "checkbox";
    sw.className = "switch";
    sw.checked = state.client.muted === true;
    sw.addEventListener("change", function () {
      call("mute", { muted: sw.checked }).then(function (j) { state.client.muted = j.muted; draw(); }).catch(function (e) { say(e.message); });
    });
    mute.append(mt, sw);
    main.append(mute);

    var here = state.devices.filter(function (d) { return d.id === thisDevice; })[0];
    if (!here) {
      var add = el("div", "card add");
      add.append(el("strong", "", "Add this device"), el("small", "", "Get notifications on this " + (/iPhone|iPad/.test(navigator.userAgent) ? "iPhone" : "device") + "."));
      var name = el("input");
      name.placeholder = "Name it, e.g. Owner’s phone";
      name.maxLength = 60;
      var b = el("button", "primary", "Turn on notifications");
      b.type = "button";
      b.addEventListener("click", function () { addThisDevice(name.value, b); });
      add.append(name, b);
      if (/iPhone|iPad/.test(navigator.userAgent) && !window.navigator.standalone) {
        add.append(el("p", "hint", "On iPhone: tap Share, then “Add to Home Screen”, and open the app from its icon first. Apple only allows notifications there."));
      }
      main.append(add);
    }

    main.append(el("h2", "", "My devices"));
    if (!state.devices.length) main.append(el("p", "muted", "No devices yet. Add this one above."));
    state.devices.forEach(function (d) { main.append(deviceCard(d)); });
  }

  function addThisDevice(name, button) {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return say("This browser cannot get notifications. On iPhone, add the app to your Home Screen first.");
    if (!state.vapid) return say("Notifications are not set up yet. Ask us.");
    button.disabled = true;
    say("Asking for permission…");
    Notification.requestPermission().then(function (p) {
      if (p !== "granted") throw new Error("Notifications were not allowed. You can allow them in this browser’s settings.");
      return navigator.serviceWorker.ready;
    }).then(function (reg) {
      return reg.pushManager.getSubscription().then(function (old) {
        return old || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(state.vapid) });
      });
    }).then(function (sub) {
      return call("device.add", { subscription: sub.toJSON(), name: name || defaultName() });
    }).then(function () {
      say("This device is added. You will get notifications here.");
      return load();
    }).then(draw).catch(function (e) { button.disabled = false; say(e.message); });
  }
  function defaultName() {
    var ua = navigator.userAgent;
    return /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android phone" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows computer" : "My device";
  }

  function deviceCard(d) {
    var card = el("div", "card device" + (d.id === thisDevice ? " this" : ""));
    var top = el("div", "row");
    var name = el("input", "name");
    name.value = d.name;
    name.maxLength = 60;
    name.setAttribute("aria-label", "Device name");
    name.addEventListener("change", function () {
      call("device.update", { id: d.id, name: name.value }).then(function () { say("Renamed."); }).catch(function (e) { say(e.message); });
    });
    var push = el("input");
    push.type = "checkbox";
    push.className = "switch";
    push.checked = d.pushOn;
    push.setAttribute("aria-label", "Push notifications on this device");
    push.addEventListener("change", function () {
      call("device.update", { id: d.id, pushOn: push.checked }).then(function (j) { d.pushOn = j.device.pushOn; draw(); }).catch(function (e) { say(e.message); });
    });
    top.append(name, push);
    var meta = el("small", "", (d.id === thisDevice ? "This device · " : "") + d.service + " · " + (d.pushOn ? "push on" : "push off") + " · added " + when(d.createdAt));
    var remove = el("button", "link danger", "Remove");
    remove.type = "button";
    remove.addEventListener("click", function () {
      if (remove.dataset.sure !== "1") { remove.dataset.sure = "1"; remove.textContent = "Tap again to remove"; return; }
      call("device.remove", { id: d.id }).then(load).then(function () { say("Removed."); draw(); }).catch(function (e) { say(e.message); });
    });
    card.append(top, meta, remove);
    return card;
  }

  /* ── Notifications ── */
  function drawNotes(main) {
    main.append(el("p", "muted", "Loading…"));
    call("notifications.list").then(function (j) {
      state.notes = j.notifications || [];
      if (state.tab !== "notifications") return;
      main.replaceChildren();
      if (!state.notes.length) main.append(el("p", "muted", "Nothing yet. Updates from us show up here."));
      state.notes.forEach(function (n) {
        var c = el("div", "card note");
        c.append(el("strong", "", n.title));
        if (n.body) c.append(el("p", "", n.body));
        c.append(el("small", "", when(n.created_at)));
        main.append(c);
      });
    }).catch(function (e) { say(e.message); });
  }

  /* ── Chat: a fixed frame, the messages scroll, the box stays at the bottom ── */
  var chat = null;
  function drawChat(main) {
    var list = el("ul", "msgs");
    var form = el("form", "compose");
    var input = el("input");
    input.placeholder = "Message us…";
    input.maxLength = 2000;
    input.enterKeyHint = "send";
    var send = el("button", "primary", "Send");
    send.type = "submit";
    form.append(input, send);
    main.append(list, form);
    function bubble(m) {
      var li = el("li", "msg " + (m.from === "agent" ? "them" : "me"));
      li.append(el("span", "", m.text), el("small", "", (m.from === "agent" ? "MTC" : "You") + " · " + when(m.at)));
      list.append(li);
      list.scrollTop = list.scrollHeight;
    }
    var seen = {};
    function show(m) {
      if (!m || seen[m.id] || !chat || m.visitorId !== chat.visitorId || m.from === "bot") return;
      seen[m.id] = 1;
      bubble(m);
    }
    function ready() {
      return chat ? Promise.resolve(chat) : call("chat.token").then(function (j) {
        chat = { channel: j.channel, visitorId: j.visitorId, name: j.name, first: j.tokenRequest };
        return loadAbly().then(function () {
          var lib = window.AblyPubSub || window.Ably;
          chat.client = lib.createClient ? lib.createClient({ authCallback: function (_p, done) {
            var t = chat.first;
            chat.first = null;
            (t ? Promise.resolve({ tokenRequest: t }) : call("chat.token")).then(function (x) { done(null, x.tokenRequest); }, function (e) { done(e.message, null); });
          } }) : null;
          chat.ch = chat.client.channels.get(chat.channel);
          return chat;
        });
      });
    }
    ready().then(function () {
      return call("chat.history").then(function (h) { (h.messages || []).forEach(show); });
    }).then(function () {
      chat.ch.subscribe("message", function (msg) {
        var m = msg.data;
        if (typeof m === "string") { try { m = JSON.parse(m); } catch (e) { return; } }
        if (state.tab === "chat") show(m);
      });
      if (!list.children.length) list.append(el("li", "muted", "Say hello: we answer from our phone."));
    }).catch(function (e) { say(e.message); });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var t = input.value.trim();
      if (!t || !chat) return;
      input.value = "";
      var m = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), from: "visitor", text: t, at: new Date().toISOString(), visitorId: chat.visitorId, name: chat.name };
      var empty = list.querySelector(".muted");
      if (empty) empty.remove();
      show(m);
      chat.ch.publish("message", m).catch(function (err) { say("Not sent: " + err.message); });
    });
  }
  function loadAbly() {
    if (window.AblyPubSub || window.Ably) return Promise.resolve();
    return new Promise(function (ok, no) {
      var s = document.createElement("script");
      s.src = "https://cdn.ably.com/lib/ably.min-3.js";
      s.onload = ok;
      s.onerror = function () { no(new Error("Chat could not load.")); };
      document.head.append(s);
    });
  }

  /* ── Images ── */
  function drawImages(main) {
    var bar = el("div", "card row");
    var pick = el("input");
    pick.type = "file";
    pick.accept = "image/jpeg,image/png,image/webp,image/gif";
    pick.multiple = true;
    pick.id = "pick";
    pick.hidden = true;
    var up = el("label", "primary button", "Upload pictures");
    up.htmlFor = "pick";
    var find = el("input");
    find.placeholder = "Search name or tag";
    bar.append(find, up, pick);
    var grid = el("div", "grid");
    main.append(bar, grid);
    function refresh() {
      return call("images.list").then(function (j) { state.images = j.images || []; paint(); });
    }
    function paint() {
      grid.replaceChildren();
      var q = find.value.trim().toLowerCase();
      var shown = state.images.filter(function (i) { return !q || i.name.toLowerCase().indexOf(q) >= 0 || (i.tags || []).some(function (t) { return t.indexOf(q) >= 0; }); });
      if (!shown.length) grid.append(el("p", "muted", state.images.length ? "Nothing matches." : "No pictures yet. Upload some for your website."));
      shown.forEach(function (i) {
        var b = el("button", "thumb");
        b.type = "button";
        var img = el("img");
        img.src = i.url;
        img.alt = i.alt || i.name;
        img.loading = "lazy";
        b.append(img, el("span", "", i.name));
        b.addEventListener("click", function () { detail(i); });
        grid.append(b);
      });
    }
    function detail(i) {
      var d = el("div", "sheet");
      var card = el("div", "card");
      var img = el("img", "big");
      img.src = i.url;
      img.alt = i.alt || i.name;
      var name = el("input");
      name.value = i.name;
      name.placeholder = "Name";
      var alt = el("input");
      alt.value = i.alt || "";
      alt.placeholder = "Describe it (for the website)";
      var tags = el("input");
      tags.value = (i.tags || []).join(", ");
      tags.placeholder = "Tags, separated by commas";
      var row = el("div", "row");
      var save = el("button", "primary", "Save");
      var del = el("button", "link danger", "Delete");
      var close = el("button", "link", "Close");
      [save, del, close].forEach(function (x) { x.type = "button"; });
      save.addEventListener("click", function () {
        call("images.update", { id: i.id, name: name.value, alt: alt.value, tags: tags.value }).then(function () { d.remove(); return refresh(); }).catch(function (e) { say(e.message); });
      });
      del.addEventListener("click", function () {
        if (del.dataset.sure !== "1") { del.dataset.sure = "1"; del.textContent = "Tap again to delete"; return; }
        call("images.delete", { id: i.id }).then(function () { d.remove(); return refresh(); }).catch(function (e) { say(e.message); });
      });
      close.addEventListener("click", function () { d.remove(); });
      row.append(close, del, save);
      card.append(img, name, alt, tags, row);
      d.append(card);
      document.body.append(d);
    }
    find.addEventListener("input", paint);
    pick.addEventListener("change", function () {
      var files = Array.prototype.slice.call(pick.files || []);
      pick.value = "";
      if (!files.length) return;
      say("Uploading " + files.length + "…");
      files.reduce(function (p, f) {
        return p.then(function () {
          return call("images.upload", { name: f.name, type: f.type, size: f.size }).then(function (u) {
            return fetch(u.uploadUrl, { method: "PUT", headers: { "content-type": f.type }, body: f }).then(function (r) {
              if (!r.ok) throw new Error("Upload failed (" + r.status + ").");
            });
          });
        });
      }, Promise.resolve()).then(function () { say("Uploaded."); return refresh(); }).catch(function (e) { say(e.message); refresh(); });
    });
    refresh().catch(function (e) { say(e.message); });
  }

  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(function () {});
  joinFromLink().then(function () { return session ? load() : null; }).then(draw).catch(function (e) {
    if (e && e.code === "unauthorised") { session = ""; try { localStorage.removeItem(KEY); } catch (x) {} }
    say(e.message);
    draw();
  });
})();
