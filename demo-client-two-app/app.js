/* ===========================================================================
 *  The client's app (Nate, Dec 26): their PWA, opened from the invite link MTC sends them.
 *
 *    Home           a welcome: two steps the first time (add to Home Screen, turn on notifications), then what is new
 *    Devices        this device (notifications on or off), all devices: name, push on or off, remove; mute everything
 *    Updates        what MTC sends them ("your website has been updated"), newest first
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
  var state = { client: null, devices: [], vapid: "", tab: (location.hash || "#home").slice(1), notes: [], images: [], said: "", saidKind: "" };
  var isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
  var standalone = window.matchMedia && window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;

  /* ── icons (inline, so they are crisp everywhere and need nothing loaded) ── */
  var ICON = {
    home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
    devices: '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>',
    bell: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10 20a2 2 0 0 0 4 0"/>',
    chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
    send: '<path d="M4 12 20 4l-6 16-3-7z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    phone: '<rect x="7" y="2" width="10" height="20" rx="2.5"/><path d="M11 18h2"/>',
    laptop: '<rect x="4" y="5" width="16" height="11" rx="2"/><path d="M2 19h20"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    check: '<path d="m5 12 5 5 9-10"/>',
    share: '<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>',
    mute: '<path d="M6 8a6 6 0 0 1 9.3-5M18 8c0 7 3 8 3 8H8"/><path d="M10 20a2 2 0 0 0 4 0M3 3l18 18"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
  };
  function icon(name, size) {
    var s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("width", size || 22);
    s.setAttribute("height", size || 22);
    s.setAttribute("fill", "none");
    s.setAttribute("stroke", "currentColor");
    s.setAttribute("stroke-width", "1.9");
    s.setAttribute("stroke-linecap", "round");
    s.setAttribute("stroke-linejoin", "round");
    s.setAttribute("aria-hidden", "true");
    s.innerHTML = ICON[name] || "";
    return s;
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function ago(iso) {
    var t = new Date(iso).getTime();
    if (isNaN(t)) return "";
    var s = Math.round((Date.now() - t) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return Math.round(s / 60) + "m ago";
    if (s < 86400) return Math.round(s / 3600) + "h ago";
    if (s < 7 * 86400) return Math.round(s / 86400) + "d ago";
    return new Date(t).toLocaleDateString([], { month: "short", day: "numeric" });
  }
  function clock(iso) {
    var d = new Date(iso);
    return isNaN(d.getTime()) ? "" : d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  function initials(name) {
    var w = String(name || "").replace(/&/g, " ").split(/\s+/).filter(function (x) { return /[A-Za-z0-9]/.test(x); });
    return ((w[0] || "")[0] || "A").toUpperCase() + ((w[1] || "")[0] || "").toUpperCase();
  }
  /* the slim loading bar at the top while the app fetches (shown only past 150ms, so quick answers do not flicker) */
  var inFlight = 0, barTimer = 0;
  var bar = document.createElement("div");
  bar.className = "loadbar";
  document.body.appendChild(bar);
  function busy(on) {
    inFlight = Math.max(0, inFlight + (on ? 1 : -1));
    clearTimeout(barTimer);
    if (inFlight) barTimer = setTimeout(function () { if (inFlight) bar.classList.add("on"); }, 150);
    else bar.classList.remove("on");
  }
  function call(action, body) {
    busy(true);
    return fetchApi(action, body).then(function (j) { busy(false); return j; }, function (e) { busy(false); throw e; });
  }
  function fetchApi(action, body) {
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
  var toastTimer = 0;
  function say(text, kind) {
    var t = document.getElementById("toast");
    if (!t) return;
    t.textContent = text || "";
    t.className = "toast" + (text ? " show" : "") + (kind === "bad" ? " bad" : "");
    clearTimeout(toastTimer);
    if (text) toastTimer = setTimeout(function () { t.className = "toast"; }, 3800);
  }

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
  var joinProblem = "";
  function joinFromLink() {
    var code = new URLSearchParams(location.search).get("join");
    if (!code) return Promise.resolve();
    return call("join", { code: code }).then(function (j) {
      session = j.session;
      try { localStorage.setItem(KEY, session); } catch (e) {}
      history.replaceState(null, "", location.pathname + location.hash);
    }).catch(function (e) { joinProblem = e.message; });
  }
  function load() {
    return call("me").then(function (j) {
      state.client = j.client;
      state.devices = j.devices || [];
      state.vapid = j.vapidPublic || "";
      return findThisDevice();
    });
  }

  /* ── the frame: header, screen, toast, tab bar ── */
  var TABS = [["home", "Home", "home"], ["devices", "Devices", "devices"], ["updates", "Updates", "bell"], ["chat", "Chat", "chat"], ["images", "Images", "image"]];
  function titleOf(tab) { return { home: "", devices: "Devices", updates: "Updates", chat: "Chat with us", images: "Your images" }[tab] || ""; }
  function draw() {
    root.replaceChildren();
    if (!session || !state.client) return drawSignIn();
    if (!TABS.some(function (t) { return t[0] === state.tab; })) state.tab = state.tab === "notifications" ? "updates" : "home";
    var head = el("header", "top" + (state.tab === "home" ? " tall" : ""));
    var badge = el("div", "avatar", initials(CFG.name || state.client.name));
    var titles = el("div", "titles");
    if (state.tab === "home") titles.append(el("small", "", "Welcome to"), el("h1", "", CFG.name || state.client.name));
    else titles.append(el("h1", "", titleOf(state.tab)), el("small", "", CFG.name || state.client.name));
    head.append(badge, titles);
    var main = el("main", "screen screen-" + state.tab);
    var toast = el("div", "toast");
    toast.id = "toast";
    toast.setAttribute("role", "status");
    var nav = el("nav", "tabs");
    TABS.forEach(function (t) {
      var b = el("button", "tab" + (t[0] === state.tab ? " on" : ""));
      b.type = "button";
      b.setAttribute("aria-label", t[1]);
      var pill = el("span", "pill");
      pill.append(icon(t[2], 22));
      b.append(pill, el("span", "lbl", t[1]));
      b.addEventListener("click", function () { go(t[0]); });
      nav.append(b);
    });
    root.append(head, main, toast, nav);
    ({ home: drawHome, devices: drawDevices, updates: drawUpdates, chat: drawChat, images: drawImages })[state.tab](main);
  }
  function go(tab) {
    state.tab = tab;
    if (location.hash !== "#" + tab) history.replaceState(null, "", "#" + tab);
    draw();
  }
  window.addEventListener("hashchange", function () { var t = location.hash.slice(1); if (t && t !== state.tab) go(t); });

  function drawSignIn() {
    var box = el("div", "signin");
    var a = el("div", "avatar big", initials(CFG.name || ""));
    box.append(a, el("h1", "", CFG.name || "Your app"));
    if (joinProblem) box.append(el("p", "bad", joinProblem));
    box.append(el("p", "", "Open the invite link we sent you, on this phone or computer, and you are in. No password needed."));
    root.append(box);
  }

  /* ── Home: two steps the first time, then a summary ── */
  function drawHome(main) {
    var here = state.devices.some(function (d) { return d.id === thisDevice; });
    var steps = el("section", "card steps");
    steps.append(el("h2", "", here ? "You are all set" : "Get set up in two steps"));
    var s1 = step(1, isIOS ? "Add this app to your Home Screen" : "Install this app", standalone ? "Done: you are using the app." : isIOS ? "Tap the Share button, then “Add to Home Screen”, and open the app from its new icon." : "Use your browser’s menu: “Install app” or “Add to Home screen”.", standalone || !isIOS && here, "share");
    var s2 = step(2, "Turn on notifications", here ? "Done: this device gets our updates." : "So we can tell you when your website changes.", here, "bell");
    steps.append(s1, s2);
    if (!here) {
      var go2 = el("button", "primary wide", "Turn on notifications");
      go2.type = "button";
      go2.addEventListener("click", function () { go("devices"); });
      steps.append(go2);
    }
    main.append(steps);

    var grid = el("section", "tiles");
    [["updates", "bell", "Updates", "From us"], ["chat", "chat", "Chat", "Ask us anything"], ["images", "image", "Images", "For your website"], ["devices", "devices", "Devices", state.devices.length + " added"]].forEach(function (t) {
      var b = el("button", "tile");
      b.type = "button";
      var ic = el("span", "tile-ico");
      ic.append(icon(t[1], 24));
      b.append(ic, el("strong", "", t[2]), el("small", "", t[3]));
      b.addEventListener("click", function () { go(t[0]); });
      grid.append(b);
    });
    main.append(grid);

    call("notifications.list").then(function (j) {
      var n = (j.notifications || [])[0];
      if (!n || state.tab !== "home") return;
      var latest = el("section", "card latest");
      latest.append(el("small", "eyebrow", "Latest update · " + ago(n.created_at)), el("strong", "", n.title));
      if (n.body) latest.append(el("p", "", n.body));
      latest.addEventListener("click", function () { go("updates"); });
      main.append(latest);
    }).catch(function () {});
  }
  function step(n, title, text, done, ic) {
    var row = el("div", "step" + (done ? " done" : ""));
    var dot = el("span", "dot");
    if (done) dot.append(icon("check", 16)); else dot.textContent = String(n);
    var body = el("div", "");
    body.append(el("strong", "", title), el("small", "", text));
    row.append(dot, body);
    void ic;
    return row;
  }

  /* ── Devices ── */
  function drawDevices(main) {
    var here = state.devices.filter(function (d) { return d.id === thisDevice; })[0];
    var hero = el("section", "card hero" + (here ? " on" : ""));
    var hi = el("span", "hero-ico");
    hi.append(icon(here ? "check" : "bell", 28));
    var ht = el("div", "");
    ht.append(el("strong", "", here ? "This device gets notifications" : "Get notifications on this device"), el("small", "", here ? here.name : "We only send what matters: updates about your website."));
    hero.append(hi, ht);
    if (!here) {
      var name = el("input", "field");
      name.placeholder = "Name this device (e.g. Owner’s phone)";
      name.maxLength = 60;
      var b = el("button", "primary wide", "Turn on notifications");
      b.type = "button";
      b.addEventListener("click", function () { addThisDevice(name.value, b); });
      hero.append(name, b);
      if (isIOS && !standalone) {
        var tip = el("p", "tip");
        tip.append(icon("share", 16), document.createTextNode(" On iPhone, first tap Share → Add to Home Screen, then open the app from its icon."));
        hero.append(tip);
      }
    }
    main.append(hero);

    var mute = el("label", "card toggle-row");
    var mi = el("span", "row-ico" + (state.client.muted ? " warn" : ""));
    mi.append(icon(state.client.muted ? "mute" : "bell", 20));
    var mt = el("div", "");
    mt.append(el("strong", "", "Mute all notifications"), el("small", "", state.client.muted ? "Muted: nothing is sent to any device." : "On: your devices get our updates."));
    var sw = el("input", "switch");
    sw.type = "checkbox";
    sw.checked = state.client.muted === true;
    sw.setAttribute("aria-label", "Mute all notifications");
    sw.addEventListener("change", function () {
      call("mute", { muted: sw.checked }).then(function (j) { state.client.muted = j.muted; draw(); say(j.muted ? "All notifications muted." : "Notifications are on again."); }).catch(function (e) { say(e.message, "bad"); });
    });
    mute.append(mi, mt, sw);
    main.append(mute);

    main.append(el("h3", "section-title", "Your devices (" + state.devices.length + ")"));
    if (!state.devices.length) main.append(empty("devices", "No devices yet", "Turn on notifications above to add this one."));
    state.devices.forEach(function (d) { main.append(deviceCard(d)); });
  }

  function addThisDevice(name, button) {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return say(isIOS ? "Add the app to your Home Screen first, then open it from its icon." : "This browser cannot get notifications.", "bad");
    if (!state.vapid) return say("Notifications are not set up yet. Ask us.", "bad");
    button.disabled = true;
    button.textContent = "Asking…";
    Notification.requestPermission().then(function (p) {
      if (p !== "granted") throw new Error("Notifications were not allowed. You can allow them in your settings.");
      return navigator.serviceWorker.ready;
    }).then(function (reg) {
      return reg.pushManager.getSubscription().then(function (old) {
        return old || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(state.vapid) });
      });
    }).then(function (sub) {
      return call("device.add", { subscription: sub.toJSON(), name: name || defaultName() });
    }).then(load).then(function () { draw(); say("This device is added. You will get our updates here."); })
      .catch(function (e) { button.disabled = false; button.textContent = "Turn on notifications"; say(e.message, "bad"); });
  }
  function defaultName() {
    var ua = navigator.userAgent;
    return /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android phone" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows computer" : "My device";
  }

  function deviceCard(d) {
    var card = el("section", "card device" + (d.id === thisDevice ? " this" : ""));
    var top = el("div", "device-top");
    var ic = el("span", "row-ico");
    ic.append(icon(/Mac|Windows|computer/i.test(d.name + " " + d.service) ? "laptop" : "phone", 20));
    var name = el("input", "name");
    name.value = d.name;
    name.maxLength = 60;
    name.setAttribute("aria-label", "Device name");
    name.addEventListener("change", function () {
      call("device.update", { id: d.id, name: name.value }).then(function () { say("Saved."); }).catch(function (e) { say(e.message, "bad"); });
    });
    var push = el("input", "switch");
    push.type = "checkbox";
    push.checked = d.pushOn;
    push.setAttribute("aria-label", "Notifications on this device");
    push.addEventListener("change", function () {
      call("device.update", { id: d.id, pushOn: push.checked }).then(function (j) { d.pushOn = j.device.pushOn; draw(); }).catch(function (e) { say(e.message, "bad"); });
    });
    top.append(ic, name, push);
    var foot = el("div", "device-foot");
    var meta = el("small", "");
    if (d.id === thisDevice) meta.append(el("span", "chip", "This device"));
    meta.append(document.createTextNode(d.service + " · " + (d.pushOn ? "notifications on" : "notifications off") + " · added " + ago(d.createdAt)));
    var remove = el("button", "ghost danger");
    remove.type = "button";
    remove.append(icon("trash", 16), document.createTextNode(" Remove"));
    remove.addEventListener("click", function () {
      if (remove.dataset.sure !== "1") { remove.dataset.sure = "1"; remove.lastChild.textContent = " Tap again"; return; }
      call("device.remove", { id: d.id }).then(load).then(function () { draw(); say("Device removed."); }).catch(function (e) { say(e.message, "bad"); });
    });
    foot.append(meta, remove);
    card.append(top, foot);
    return card;
  }

  function empty(ic, title, text) {
    var e = el("div", "empty");
    var i = el("span", "empty-ico");
    i.append(icon(ic, 30));
    e.append(i, el("strong", "", title), el("small", "", text));
    return e;
  }

  /* ── Updates ── */
  function drawUpdates(main) {
    main.append(el("div", "skeleton"), el("div", "skeleton"));
    call("notifications.list").then(function (j) {
      state.notes = j.notifications || [];
      if (state.tab !== "updates") return;
      main.replaceChildren();
      if (!state.notes.length) return main.append(empty("bell", "No updates yet", "When we change your website or have news, it shows up here."));
      state.notes.forEach(function (n, i) {
        var c = el("article", "card note" + (i === 0 ? " fresh" : ""));
        var ic = el("span", "row-ico");
        ic.append(icon("bell", 18));
        var body = el("div", "");
        var head = el("div", "note-head");
        head.append(el("strong", "", n.title), el("small", "", ago(n.created_at)));
        body.append(head);
        if (n.body) body.append(el("p", "", n.body));
        c.append(ic, body);
        main.append(c);
      });
    }).catch(function (e) { main.replaceChildren(); say(e.message, "bad"); });
  }

  /* ── Chat: the messages scroll, the box stays at the bottom ── */
  var chat = null;
  function drawChat(main) {
    var list = el("ul", "msgs");
    var form = el("form", "compose");
    var input = el("input");
    input.placeholder = "Message";
    input.maxLength = 2000;
    input.enterKeyHint = "send";
    input.setAttribute("aria-label", "Message");
    var send = el("button", "send");
    send.type = "submit";
    send.setAttribute("aria-label", "Send");
    send.append(icon("send", 20));
    form.append(input, send);
    main.append(list, form);
    var lastDay = "";
    function bubble(m) {
      var day = new Date(m.at).toDateString();
      if (day !== lastDay) {
        lastDay = day;
        list.append(el("li", "day", day === new Date().toDateString() ? "Today" : new Date(m.at).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })));
      }
      var li = el("li", "msg " + (m.from === "agent" ? "them" : "me"));
      li.append(el("span", "", m.text), el("small", "", clock(m.at)));
      list.append(li);
      list.scrollTop = list.scrollHeight;
    }
    var seen = {};
    function show(m) {
      if (!m || seen[m.id] || !chat || m.visitorId !== chat.visitorId || m.from === "bot") return;
      seen[m.id] = 1;
      var hello = list.querySelector(".hello");
      if (hello) hello.remove();
      bubble(m);
    }
    var hello = el("li", "hello");
    var hi = el("span", "empty-ico");
    hi.append(icon("chat", 28));
    hello.append(hi, el("strong", "", "Message us"), el("small", "", "We answer from our phone, usually quickly."));
    list.append(hello);
    function ready() {
      return chat ? Promise.resolve(chat) : call("chat.token").then(function (j) {
        chat = { channel: j.channel, visitorId: j.visitorId, name: j.name, first: j.tokenRequest };
        return loadAbly().then(function () {
          var lib = window.AblyPubSub || window.Ably;
          chat.client = lib.createClient({ authCallback: function (_p, done) {
            var t = chat.first;
            chat.first = null;
            (t ? Promise.resolve({ tokenRequest: t }) : call("chat.token")).then(function (x) { done(null, x.tokenRequest); }, function (e) { done(e.message, null); });
          } });
          chat.ch = chat.client.channels.get(chat.channel);
          return chat;
        });
      });
    }
    ready().then(function () {
      return call("chat.history").then(function (h) { (h.messages || []).forEach(show); });
    }).then(function () {
      if (chat.subscribed) return;
      chat.subscribed = true;
      chat.ch.subscribe("message", function (msg) {
        var m = msg.data;
        if (typeof m === "string") { try { m = JSON.parse(m); } catch (e) { return; } }
        if (state.tab === "chat" && chat.show) chat.show(m);
      });
    }).catch(function (e) { say(e.message, "bad"); });
    if (chat) chat.show = show;
    var waitShow = setInterval(function () { if (chat) { chat.show = show; clearInterval(waitShow); } }, 100);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var t = input.value.trim();
      if (!t || !chat || !chat.ch) return;
      input.value = "";
      var m = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), from: "visitor", text: t, at: new Date().toISOString(), visitorId: chat.visitorId, name: chat.name };
      show(m);
      chat.ch.publish("message", m).catch(function (err) { say("Not sent: " + err.message, "bad"); });
      input.focus();
    });
  }
  function loadAbly() {
    if (window.AblyPubSub || window.Ably) return Promise.resolve();
    return new Promise(function (ok, no) {
      var s = document.createElement("script");
      s.src = "https://cdn.ably.com/lib/ably.min-3.js";
      s.onload = ok;
      s.onerror = function () { no(new Error("Chat could not load. Check your connection.")); };
      document.head.append(s);
    });
  }

  /* ── Images ── */
  function drawImages(main) {
    var bar = el("div", "search");
    bar.append(icon("search", 18));
    var find = el("input");
    find.placeholder = "Search by name or tag";
    find.setAttribute("aria-label", "Search images");
    bar.append(find);
    var pick = el("input");
    pick.type = "file";
    pick.accept = "image/jpeg,image/png,image/webp,image/gif";
    pick.multiple = true;
    pick.id = "pick";
    pick.hidden = true;
    var grid = el("div", "grid");
    main.append(bar, pick, grid);
    function refresh() {
      return call("images.list").then(function (j) { state.images = j.images || []; paint(); });
    }
    function paint() {
      grid.replaceChildren();
      var up = el("label", "upload-tile");
      up.htmlFor = "pick";
      var ui = el("span", "tile-ico");
      ui.append(icon("plus", 26));
      up.append(ui, el("strong", "", "Upload"), el("small", "", "JPG, PNG, WebP"));
      grid.append(up);
      var q = find.value.trim().toLowerCase();
      var shown = state.images.filter(function (i) { return !q || i.name.toLowerCase().indexOf(q) >= 0 || (i.tags || []).some(function (t) { return t.indexOf(q) >= 0; }); });
      shown.forEach(function (i) {
        var b = el("button", "thumb");
        b.type = "button";
        var img = el("img", "loading");
        img.addEventListener("load", function () { img.classList.remove("loading"); });
        img.src = i.url;
        img.alt = i.alt || i.name;
        img.loading = "lazy";
        b.append(img);
        var cap = el("span", "cap", i.name);
        b.append(cap);
        b.addEventListener("click", function () { detail(i); });
        grid.append(b);
      });
      if (!state.images.length) main.append(el("p", "hint-text", "Add photos of your work, team or place. We use them on your website."));
      else if (!shown.length) grid.append(el("p", "hint-text", "Nothing matches “" + q + "”."));
    }
    function detail(i) {
      var d = el("div", "sheet");
      var card = el("div", "sheet-card");
      var grab = el("span", "grab");
      var close = el("button", "icon-btn");
      close.type = "button";
      close.setAttribute("aria-label", "Close");
      close.append(icon("close", 20));
      var img = el("img", "big");
      img.src = i.url;
      img.alt = i.alt || i.name;
      var name = el("input", "field");
      name.value = i.name;
      name.placeholder = "Name";
      var alt = el("input", "field");
      alt.value = i.alt || "";
      alt.placeholder = "Describe it (shown to people who cannot see it)";
      var chips = el("div", "chips");
      var tags = (i.tags || []).slice();
      var tagIn = el("input", "field");
      tagIn.placeholder = "Add a tag and press Enter";
      function paintTags() {
        chips.replaceChildren();
        tags.forEach(function (t, k) {
          var c = el("button", "chip");
          c.type = "button";
          c.textContent = t + "  ×";
          c.addEventListener("click", function () { tags.splice(k, 1); paintTags(); });
          chips.append(c);
        });
      }
      paintTags();
      tagIn.addEventListener("keydown", function (e) {
        if (e.key !== "Enter" && e.key !== ",") return;
        e.preventDefault();
        var v = tagIn.value.trim().toLowerCase();
        if (v && tags.indexOf(v) < 0) tags.push(v);
        tagIn.value = "";
        paintTags();
      });
      var row = el("div", "sheet-actions");
      var del = el("button", "ghost danger");
      del.type = "button";
      del.append(icon("trash", 16), document.createTextNode(" Delete"));
      var save = el("button", "primary", "Save");
      save.type = "button";
      save.addEventListener("click", function () {
        var extra = tagIn.value.trim().toLowerCase();
        if (extra && tags.indexOf(extra) < 0) tags.push(extra);
        call("images.update", { id: i.id, name: name.value, alt: alt.value, tags: tags }).then(function () { d.remove(); say("Saved."); return refresh(); }).catch(function (e) { say(e.message, "bad"); });
      });
      del.addEventListener("click", function () {
        if (del.dataset.sure !== "1") { del.dataset.sure = "1"; del.lastChild.textContent = " Tap again to delete"; return; }
        call("images.delete", { id: i.id }).then(function () { d.remove(); say("Deleted."); return refresh(); }).catch(function (e) { say(e.message, "bad"); });
      });
      close.addEventListener("click", function () { d.remove(); });
      d.addEventListener("click", function (e) { if (e.target === d) d.remove(); });
      row.append(del, save);
      card.append(grab, close, img, el("label", "lbl-sm", "Name"), name, el("label", "lbl-sm", "Description"), alt, el("label", "lbl-sm", "Tags"), chips, tagIn, row);
      d.append(card);
      document.body.append(d);
    }
    find.addEventListener("input", paint);
    pick.addEventListener("change", function () {
      var files = Array.prototype.slice.call(pick.files || []);
      pick.value = "";
      if (!files.length) return;
      say("Uploading " + files.length + " picture" + (files.length === 1 ? "" : "s") + "…");
      files.reduce(function (p, f) {
        return p.then(function () {
          return call("images.upload", { name: f.name, type: f.type, size: f.size }).then(function (u) {
            return fetch(u.uploadUrl, { method: "PUT", headers: { "content-type": f.type }, body: f }).then(function (r) {
              if (!r.ok) throw new Error("Upload failed (" + r.status + ").");
            });
          });
        });
      }, Promise.resolve()).then(function () { say("Uploaded."); return refresh(); }).catch(function (e) { say(e.message, "bad"); refresh(); });
    });
    refresh().catch(function (e) { say(e.message, "bad"); });
  }

  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(function () {});
  joinFromLink().then(function () { return session ? load() : null; }).then(draw).catch(function (e) {
    if (e && e.code === "unauthorised") { session = ""; try { localStorage.removeItem(KEY); } catch (x) {} joinProblem = e.message; }
    draw();
    say(e.message, "bad");
  });
})();
