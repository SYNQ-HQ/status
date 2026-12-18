/* TipMe status page (boards S1–S5, approved 17 Dec 2026).
   Progressive enhancement over Upptime's own page:
   - Upptime renders first. This script draws TipMe's view next to it and hides Upptime's
     <main> only once its own view is on screen (html.tm-on).
   - If anything here fails (a fetch, a DOM change, a script error), it removes its view and
     sets html.tm-off, so Upptime's own (restyled) content shows. Never a blank page.
   - Data is read from the same public places Upptime reads: history/summary.json on
     raw.githubusercontent.com and the repo's issues/commits on the GitHub API. Upptime's
     own localStorage cache is reused first, to save the 60-reads-an-hour GitHub budget.
   - No third-party scripts. All text from GitHub issues is inserted as text, never HTML. */
(function () {
  "use strict";
  if (window.__tipmeStatus) return;
  window.__tipmeStatus = true;

  var OWNER = "SYNQ-HQ", REPO = "status";
  var RAW = "https://raw.githubusercontent.com/" + OWNER + "/" + REPO + "/master";
  var API = "https://api.github.com/repos/" + OWNER + "/" + REPO;
  var CACHE_MS = 120000;
  var COVER_MS = 6 * 3600000; /* first-check date: never changes once set */
  var TIMEOUT_MS = 10000;
  var DAY = 86400000;

  var doc = document, root = doc.documentElement;
  var seq = 0, uid = 0, view = null;

  /* ---------- small helpers ---------- */
  var NS = "http://www.w3.org/2000/svg";
  var ICON = {
    tick: "M5 12.5l4.5 4.5L19 7.5",
    cross: "M6 6l12 12M18 6L6 18",
    slow: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
    dash: "M7 12h10",
    chev: "M9 6l6 6-6 6",
    back: "M15 6l-6 6 6 6"
  };
  function icon(name) {
    var s = doc.createElementNS(NS, "svg");
    s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("fill", "none");
    s.setAttribute("stroke", "currentColor");
    s.setAttribute("stroke-linecap", "round");
    s.setAttribute("stroke-linejoin", "round");
    s.setAttribute("aria-hidden", "true");
    if (name === "back") s.setAttribute("stroke-width", "2.4");
    var p = doc.createElementNS(NS, "path");
    p.setAttribute("d", ICON[name]);
    s.appendChild(p);
    return s;
  }
  /* el("tag.class", {attr}, children...) — children are nodes or plain text */
  function el(spec, attrs) {
    var parts = spec.split("."), n = doc.createElement(parts[0] || "div");
    if (parts.length > 1) n.className = parts.slice(1).join(" ");
    if (attrs) for (var k in attrs) if (attrs[k] != null) {
      if (k === "text") n.textContent = attrs[k];
      else n.setAttribute(k, attrs[k]);
    }
    for (var i = 2; i < arguments.length; i++) add(n, arguments[i]);
    return n;
  }
  function add(n, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(n, x); }); return; }
    n.appendChild(typeof c === "string" ? doc.createTextNode(c) : c);
  }
  var ST = { up: ["", "tick", "Up"], degraded: ["warn", "slow", "Slow"], down: ["bad", "cross", "Down"], none: ["n", "dash", "No data"] };
  function badge(status, word, ic) {
    var b = ST[status] || ST.none;
    return el("span.tm-badge" + (b[0] ? "." + b[0] : ""), null, icon(ic || b[1]), word || b[2]);
  }
  function link(href, cls, kids) { return el("a" + (cls ? "." + cls : ""), { href: href }, kids); }
  function cleanTitle(t) {
    return String(t || "")
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{1F000}-\u{1F2FF}️‍]/gu, "")
      .replace(/\s+/g, " ").trim();
  }
  function pastTitle(t) { return cleanTitle(t).replace(/ is down$/, " was down").replace(/ has degraded performance$/, " was slow"); }
  function nowTitle(t) { return cleanTitle(t).replace(/ has degraded performance$/, " is slow"); }
  function host(u) { return String(u || "").replace(/^https?:\/\//, "").replace(/\/$/, ""); }
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function fmtDate(d) { return d.getDate() + " " + MON[d.getMonth()] + " " + d.getFullYear(); }
  function fmtTime(d) { return pad(d.getHours()) + ":" + pad(d.getMinutes()); }
  function fmtDateTime(d) { return fmtDate(d) + ", " + fmtTime(d); }
  function fmtShort(d) { return d.getDate() + " " + MON[d.getMonth()]; }
  function sameDay(a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
  function minutes(m) {
    m = Math.max(1, Math.round(m));
    if (m < 60) return m + (m === 1 ? " minute" : " minutes");
    var h = Math.floor(m / 60), r = m % 60;
    return h + (h === 1 ? " hour" : " hours") + (r ? " " + r + (r === 1 ? " minute" : " minutes") : "");
  }
  function utcKey(t) { return new Date(t).toISOString().slice(0, 10); }
  function hasLabel(issue, name) { return (issue.labels || []).some(function (l) { return (l && (l.name || l)) === name; }); }

  /* ---------- data ---------- */
  function RateLimit() { this.rate = true; }
  /* One fetch with one 10 s limit covering headers AND body. */
  function get(url, api) {
    var ctl = window.AbortController ? new AbortController() : null, timer;
    var limit = new Promise(function (_, reject) {
      timer = setTimeout(function () { if (ctl) ctl.abort(); reject(new Error("timed out: " + url)); }, TIMEOUT_MS);
    });
    var work = fetch(url, { signal: ctl ? ctl.signal : undefined, headers: api ? { Accept: "application/vnd.github+json" } : {} })
      .then(function (r) {
        if ((r.status === 403 || r.status === 429) && api && r.headers.get("x-ratelimit-remaining") === "0") throw new RateLimit();
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      });
    return Promise.race([work, limit]).then(function (d) { clearTimeout(timer); return d; }, function (e) { clearTimeout(timer); throw e; });
  }
  /* Same 10 s limit, for a plain text file. */
  function getText(url) {
    var ctl = window.AbortController ? new AbortController() : null, timer;
    var limit = new Promise(function (_, reject) {
      timer = setTimeout(function () { if (ctl) ctl.abort(); reject(new Error("timed out: " + url)); }, TIMEOUT_MS);
    });
    var work = fetch(url, { signal: ctl ? ctl.signal : undefined }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.text();
    });
    return Promise.race([work, limit]).then(function (d) { clearTimeout(timer); return d; }, function (e) { clearTimeout(timer); throw e; });
  }
  function store(key, ttl) {
    try { var it = JSON.parse(localStorage.getItem(key) || "null"); } catch (e) { return null; }
    if (!it || !it.createdAt || Date.now() - new Date(it.createdAt).getTime() > (ttl || CACHE_MS)) return null;
    return it.data;
  }
  /* Our own cache: only "tipme:" keys. Expired ones are removed on every write; a full or
     blocked localStorage only means no cache. Upptime's own keys are never touched. */
  function purge(all) {
    try {
      for (var i = localStorage.length - 1; i >= 0; i--) {
        var k = localStorage.key(i);
        if (!k || k.indexOf("tipme:") !== 0) continue;
        var it = null; try { it = JSON.parse(localStorage.getItem(k)); } catch (e) {}
        if (all || !it || !it.createdAt || Date.now() - new Date(it.createdAt).getTime() > (it.ttl || CACHE_MS)) localStorage.removeItem(k);
      }
    } catch (e) {}
  }
  function save(key, data, ttl) {
    var v; try { v = JSON.stringify({ data: data, createdAt: new Date(), ttl: ttl || CACHE_MS }); } catch (e) { return; }
    purge(false);
    try { localStorage.setItem(key, v); } catch (e) { purge(true); try { localStorage.setItem(key, v); } catch (e2) {} }
  }
  /* GitHub API read: Upptime's cache first (its key holds the Octokit response), then ours, then the network. */
  function apiGet(upKey, path, wait, ttl) {
    var start = Date.now();
    return new Promise(function (resolve) {
      (function look() {
        var up = upKey && store(upKey);
        if (up && up.data) return resolve(up.data);
        var mine = store("tipme:" + path, ttl);
        if (mine) return resolve(mine);
        if (wait && Date.now() - start < wait) return setTimeout(look, 150);
        resolve(null);
      })();
    }).then(function (hit) {
      if (hit) return hit;
      return get(API + path, true).then(function (d) { save("tipme:" + path, d, ttl); return d; });
    });
  }
  var KEY = OWNER + "-" + REPO;
  function summary() { return get(RAW + "/history/summary.json?t=" + Math.floor(Date.now() / CACHE_MS)); }
  function openIssues() { return apiGet("issues-" + KEY, "/issues?state=open&labels=status&sort=created&direction=desc&filter=all", 2500); }
  function closedIssues(slug) {
    return apiGet("closed-issues-" + KEY + (slug ? "-" + slug : ""), "/issues?state=closed&labels=status" + (slug ? "," + slug : "") + "&sort=created&direction=desc&filter=all", 2500);
  }
  /* Only issues carrying the "status" label are incidents (only the team can set labels). */
  function incidents(list) {
    return (list || []).filter(function (i) { return i && !i.pull_request && hasLabel(i, "status"); });
  }
  /* A failed optional read becomes {failed, rate} instead of failing the page. */
  function soft(p) { return p.then(function (x) { return x; }, function (e) { return { failed: true, rate: !!(e && e.rate) }; }); }
  function ok(x) { return x && !x.failed ? x : null; }
  /* First check per service, read from history/<slug>.yml on raw.githubusercontent.com (no API
     read). Upptime writes `startTime` once, on the first check, and keeps it on every later
     check. Days from then on count as checked: red if summary.json's dailyMinutesDown has
     minutes that day, green otherwise. A day where the checks themselves didn't run can't be
     told apart from an up day (accepted by the owner). Before the first check: grey.
     Returns { first: "YYYY-MM-DD", full: bool } or null. */
  function coverage(slug) {
    var key = "tipme:start:" + slug, hit = store(key, COVER_MS);
    var p = hit ? Promise.resolve(hit) : getText(RAW + "/history/" + encodeURIComponent(slug) + ".yml?t=" + Math.floor(Date.now() / COVER_MS)).then(function (txt) {
      var m = String(txt).match(/^startTime:\s*(\S+)\s*$/m);
      var t = m && new Date(m[1]);
      if (!t || isNaN(t.getTime()) || t.getTime() > Date.now() + DAY) throw new Error("no startTime for " + slug);
      var v = t.toISOString();
      save(key, v, COVER_MS);
      return v;
    });
    return p.then(function (iso) {
      var first = utcKey(iso);
      return { first: first, full: first <= utcKey(Date.now() - 89 * DAY) };
    });
  }
  /* ---------- page frame ---------- */
  function mount(node) {
    var sap = doc.getElementById("sapper"), main = sap && sap.querySelector(":scope > main");
    if (!sap || !main) throw new Error("Upptime layout not found");
    if (view && view.parentNode) view.parentNode.removeChild(view);
    view = node;
    sap.insertBefore(view, main);
    watch(sap);
    root.classList.add("tm-on");
    root.classList.remove("tm-off");
  }
  /* Svelte's hydration can drop nodes it doesn't own: put the view back if that happens. */
  var watcher = null;
  function watch(sap) {
    if (watcher || !window.MutationObserver) return;
    watcher = new MutationObserver(function () {
      if (!view || view.isConnected) return;
      var main = sap.querySelector(":scope > main");
      if (main) sap.insertBefore(view, main); else fallback(new Error("Upptime layout changed"));
    });
    watcher.observe(sap, { childList: true });
  }
  function fallback(err) {
    if (view && view.parentNode) view.parentNode.removeChild(view);
    view = null;
    root.classList.remove("tm-on");
    root.classList.add("tm-off");
    if (err && window.console) console.warn("TipMe status view off, showing Upptime's page:", err);
  }
  function frame(kids, busy) { return el("div.tm", { id: "tm-view", "aria-busy": busy ? "true" : null }, kids); }
  function sticker() {
    var w = el("span.tm-stk", { "aria-hidden": "true" });
    w.innerHTML = '<svg viewBox="0 0 64 60"><defs><linearGradient id="tmheart" x1="0" y1="0" x2=".6" y2="1"><stop offset="0" stop-color="#c9a9ff"/><stop offset=".45" stop-color="#7A32F9"/><stop offset="1" stop-color="#4a16b5"/></linearGradient></defs><path transform="translate(2 2) scale(1.875)" d="M16 29C6 21 1 15 1 9a7.5 7.5 0 0 1 15-2 7.5 7.5 0 0 1 15 2c0 6-5 12-15 20z" fill="url(#tmheart)" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"/><ellipse cx="19" cy="17" rx="7" ry="4.5" fill="#fff" opacity=".55" transform="rotate(-28 19 17)"/></svg>';
    return w;
  }
  function sk(w, h) { return el("span.tm-sk", { style: "width:" + w + ";height:" + h, "aria-hidden": "true" }); }
  function hero(o) {
    return el("section.tm-hd", { "aria-labelledby": "tm-h1" },
      o.stk === false ? null : sticker(),
      el("span.tm-chip", { text: o.chip || "TipMe status" }),
      el("span.tm-mark" + (o.mk ? "." + o.mk : ""), { "aria-hidden": "true" }, o.markNode || icon(o.icon || "tick")),
      el("h1.tm-giant", { id: "tm-h1", tabindex: "-1" }, o.h1),
      o.lead === false ? null : el("p.tm-lead", { text: o.lead || "Live status of the TipMe website and API, checked every 5 minutes from outside our servers." }),
      o.extra || null);
  }
  function backLink() { return link("/", "tm-back", [icon("back"), "All services"]); }
  function setTitle(t) { try { doc.title = t; } catch (e) {} }

  /* ---------- S1/S2 home ---------- */
  var phone = window.matchMedia ? window.matchMedia("(max-width: 700px)") : null;
  function bars(site, cover) {
    var down = site.dailyMinutesDown, today = Date.now(), strip = el("div.tm-bars", { role: "img" });
    function label() {
      var span = phone && phone.matches ? 30 : 90, downDays = 0, dataDays = 0;
      for (var i = span - 1; i >= 0; i--) {
        var k = utcKey(today - i * DAY);
        if (!down || !cover || k < cover.first) continue;
        dataDays++; if (Number(down[k] || 0) > 0) downDays++;
      }
      return "Last " + span + " days: " + (!dataDays ? "no data yet" : (dataDays < span ? "data for " + dataDays + (dataDays === 1 ? " day" : " days") + " only, " : "") +
        (downDays ? downDays + (downDays === 1 ? " day" : " days") + " with downtime" : "no downtime"));
    }
    for (var i = 89; i >= 0; i--) {
      var k = utcKey(today - i * DAY), c;
      /* grey unless we know checks ran that day; red if any downtime that day */
      if (!down || typeof down !== "object" || !cover || k < cover.first) c = "n";
      else c = Number(down[k] || 0) > 0 ? "d" : "";
      strip.appendChild(el("i", c ? { "class": c } : null));
    }
    strip.setAttribute("aria-label", label());
    if (phone) {
      var upd = function () { if (strip.isConnected) strip.setAttribute("aria-label", label()); };
      if (phone.addEventListener) phone.addEventListener("change", upd); else if (phone.addListener) phone.addListener(upd);
    }
    var key = el("div.tm-key", { "aria-hidden": "true" }, el("span.d", { text: "90 days ago" }), el("span.p", { text: "30 days ago" }), el("span", { text: "Today" }));
    return [strip, key];
  }
  function note(cls, ic, kids) { return el("p.tm-note." + cls, null, icon(ic), el("span", null, kids)); }
  function siteNote(site, open, closed, cover) {
    var mine = function (list) { return (list || []).filter(function (i) { return hasLabel(i, site.slug); }); };
    if (site.status === "down" || site.status === "degraded") {
      var inc = mine(open)[0];
      var href = inc ? "/incident/" + inc.number : "/history/" + site.slug;
      if (site.status === "degraded") return note("warn", "slow", "Answering slowly right now. Everything still works.");
      var since = inc ? new Date(inc.created_at) : null;
      var when = since ? (sameDay(since, new Date()) ? "since " + fmtTime(since) + " today" : "since " + fmtDateTime(since)) : "right now";
      return note("bad", "cross", ["Down " + when + ". ", link(href, "tm-link", "See details")]);
    }
    var days = Object.keys(site.dailyMinutesDown || {}).filter(function (k) {
      return Number(site.dailyMinutesDown[k]) > 0 && Date.now() - new Date(k + "T00:00:00Z").getTime() < 90 * DAY;
    }).sort();
    if (days.length) {
      var last = days[days.length - 1], d = new Date(last + "T12:00:00Z");
      var match = mine(closed).filter(function (i) { return utcKey(i.created_at) === last; })[0];
      return note("bad", "cross", ["Down for " + minutes(site.dailyMinutesDown[last]) + " on " + fmtShort(d) + ". ",
        link(match ? "/incident/" + match.number : "/history/" + site.slug, "tm-link", "What happened")]);
    }
    if (!cover || !site.dailyMinutesDown) return note("n", "dash", "We can\u2019t show the last 90 days right now.");
    if (!cover.full) return note("n", "dash", "Checks started on " + fmtDate(new Date(cover.first + "T12:00:00Z")) + ". Each day fills in as it passes.");
    return note("ok", "tick", "No downtime in the last 90 days.");
  }
  var RANGES = [["day", "24h", "Day"], ["week", "7d", "Week"], ["month", "30d", "Month"], ["year", "1y", "Year"], ["all", "All", ""]];
  function pick(site, r, kind) {
    var cap = r === "all" ? "" : r.charAt(0).toUpperCase() + r.slice(1);
    return site[kind + cap] != null ? site[kind + cap] : site[kind];
  }
  function homeView(sites, open, closed, covers, paused) {
    var anyDown = sites.some(function (s) { return s.status === "down"; }) || (open || []).some(function (i) { return !/degraded/.test(i.title); });
    var anySlow = sites.some(function (s) { return s.status === "degraded"; }) || (open || []).length > 0;
    var h = anyDown ? hero({ mk: "bad", icon: "cross", h1: "Some systems are down.", lead: "We know, and we’re on it. Updates appear below as they happen." })
      : anySlow ? hero({ mk: "warn", icon: "slow", h1: "Some things are slow." })
      : hero({ h1: "All systems working." });
    var kids = [h];
    if (paused) kids.push(el("p.tm-note.n.tm-paused", { role: "status" }, icon("slow"), el("span", { text: "Incident details are paused. Try again in a few minutes." })));
    if (open && open.length) {
      kids.push(el("section.tm-sec", { "aria-labelledby": "tm-ai" },
        el("div.tm-head", null, el("h2", { id: "tm-ai", text: "Active incidents" })),
        open.map(function (i) {
          var slow = /degraded/.test(i.title);
          return el("article.tm-inc" + (slow ? ".warn" : ""), null,
            el("div", null, badge(slow ? "degraded" : "down")),
            el("h3", { text: nowTitle(i.title) }),
            el("p", { text: "Opened " + fmtDateTime(new Date(i.created_at)) + " · " + i.comments + (i.comments === 1 ? " update" : " updates") }),
            link("/incident/" + i.number, "tm-pill", "See details"));
        })));
    }
    var name = "tm-r" + (++uid);
    var range = el("fieldset.tm-range", null, el("legend", { text: "Show uptime and response for" }));
    RANGES.forEach(function (r) {
      var id = name + "-" + r[0];
      range.appendChild(el("input", { type: "radio", name: name, id: id, value: r[0] }));
      range.appendChild(el("label", { "for": id, text: r[1] }));
    });
    range.querySelector('input[value="week"]').checked = true;
    var cards = sites.map(function (s) {
      var up = el("b"), ms = el("b");
      var card = el("li.tm-sv", null,
        el("div.tm-svh", null, el("h3", null, link("/history/" + s.slug, null, [s.name, icon("chev")])), badge(s.status)),
        bars(s, covers[s.slug]),
        el("p.tm-nums", null, el("span", null, up, " uptime"), s.showAverageResponseTime === false ? null : el("span", null, ms, " average response")),
        siteNote(s, open, closed, covers[s.slug]));
      card._set = function (r) { up.textContent = pick(s, r, "uptime"); var t = Number(pick(s, r, "time")); ms.textContent = (isFinite(t) ? t.toLocaleString("en-GB") : pick(s, r, "time")) + " ms"; };
      card._set("week");
      return card;
    });
    range.addEventListener("change", function (e) { cards.forEach(function (c) { c._set(e.target.value); }); });
    kids.push(el("section.tm-sec", { "aria-labelledby": "tm-sv" },
      el("div.tm-head", null, el("h2", { id: "tm-sv", text: "Services" }), range),
      el("ul.tm-list", null, cards)));
    return frame(kids);
  }
  function homeLoading() {
    var list = [0, 1, 2, 3].map(function () {
      var strip = el("div.tm-bars", { "aria-hidden": "true" });
      for (var i = 0; i < 90; i++) strip.appendChild(el("i"));
      return el("li.tm-sv.sk", { "aria-hidden": "true" },
        el("div.tm-svh", null, sk("140px", "28px"), sk("64px", "32px")), strip,
        el("p.tm-nums", null, sk("110px", "16px"), sk("160px", "16px")));
    });
    return frame([
      el("section.tm-hd", { "aria-labelledby": "tm-h1" },
        el("span.tm-chip", { text: "TipMe status" }),
        el("span.tm-mark.n", { "aria-hidden": "true" }, sk("30px", "30px")),
        el("h1.tm-giant", { id: "tm-h1" }, sk("7em", "0.8em"), el("span.tm-sr", { role: "status", text: "Checking the latest status" })),
        el("p.tm-lead", { text: "Live status of the TipMe website and API, checked every 5 minutes from outside our servers." })),
      el("section.tm-sec", { "aria-label": "Services, loading" }, el("div.tm-head", null, el("h2", { text: "Services" })), el("ul.tm-list", null, list))
    ], true);
  }
  function home(my) {
    mount(homeLoading());
    return summary().then(function (sites) {
      if (!Array.isArray(sites) || !sites.length) throw new Error("summary.json empty");
      return Promise.all([soft(openIssues()), soft(closedIssues())].concat(sites.map(function (x) { return soft(coverage(x.slug)); })))
        .then(function (r) { return [sites].concat(r); });
    }).then(function (r) {
      if (my !== seq) return;
      var covers = {};
      r[0].forEach(function (x, n) { covers[x.slug] = ok(r[3 + n]); });
      /* Rate-limited GitHub reads: still show the sentence and bars from summary.json. */
      var paused = [r[1], r[2]].some(function (x) { return x && x.failed && x.rate; });
      var open = incidents(ok(r[1])).filter(function (i) { return !/<!--\s*start:/.test(i.body || ""); });
      mount(homeView(r[0], open, incidents(ok(r[2])), covers, paused));
      setTitle("TipMe status");
    });
  }

  /* ---------- S3 service history ---------- */
  var SPAN = { day: DAY, week: 7 * DAY, month: 30 * DAY, year: 365 * DAY };
  function commitTime(c) { return new Date(c && c.commit && c.commit.committer && c.commit.committer.date).getTime(); }
  /* Upptime's own service page (still mounted under ours) reads the newest 28 check commits of
     this file into its cache, key commits-<owner>-<repo>-<slug>, kept 2 min. When that list
     already reaches back to `since`, or is the whole history (fewer than 28), the chart uses it
     instead of reading the same commits a second time. Otherwise: null, and we read our own.
     `wait` (ms) covers Upptime's read still being in flight; only the first chart waits. */
  var UP_COMMITS = 28;
  function upptimeCommits(slug, since, wait) {
    var start = Date.now(), key = "commits-" + KEY + "-" + slug;
    return new Promise(function (resolve) {
      (function look() {
        var up = store(key), list = up && up.data;
        if (Array.isArray(list)) {
          var oldest = Math.min.apply(null, list.map(commitTime));
          if (list.length >= UP_COMMITS && !(oldest <= since)) return resolve(null);
          /* Same set the API's since= filter would return. */
          return resolve(list.filter(function (c) { return commitTime(c) >= since; }));
        }
        if (wait && Date.now() - start < wait) return setTimeout(look, 150);
        resolve(null);
      })();
    });
  }
  function points(slug, range, wait) {
    var since = new Date(Date.now() - SPAN[range]).toISOString().slice(0, 13) + ":00:00Z";
    var pages = range === "year" ? 4 : 1, out = [];
    function add(list) {
      (list || []).forEach(function (c) {
        var msg = (c.commit && c.commit.message) || "", m = msg.match(/\((\d+) in (\d+) ?ms\)/);
        if (!m) return;
        out.push({ t: commitTime(c), ms: Number(m[2]), down: / is down /.test(msg) || m[1] === "0" });
      });
    }
    function page(n) {
      return apiGet(null, "/commits?path=history/" + encodeURIComponent(slug) + ".yml&per_page=100&page=" + n + "&since=" + since, 0)
        .then(function (list) {
          add(list);
          if (list && list.length === 100 && n < pages) return page(n + 1);
        });
    }
    return upptimeCommits(slug, Date.parse(since), wait)
      .then(function (list) { if (list) add(list); else return page(1); })
      .then(function () { return out.sort(function (a, b) { return a.t - b.t; }); });
  }
  function axis(range, t0, t1) {
    var labs = function (n, f, lastWord) {
      var a = [];
      for (var i = 0; i < n; i++) { var t = t0 + (t1 - t0) * i / (n - 1); a.push(i === n - 1 ? lastWord : f(new Date(t))); }
      return a;
    };
    if (range === "day") return [labs(5, fmtTime, "Now"), labs(3, fmtTime, "Now")];
    if (range === "week") {
      var days = [];
      for (var k = 6; k >= 1; k--) days.push(fmtShort(new Date(t1 - k * DAY)));
      days.push("Today");
      return [days, [days[0], days[3], "Today"]];
    }
    if (range === "month") return [labs(5, fmtShort, "Today"), labs(3, fmtShort, "Today")];
    var first = true, m = function (d) { var w = MON[d.getMonth()] + (first ? " " + d.getFullYear() : ""); first = false; return w; };
    var big = labs(6, m, "Now"); first = true;
    return [big, labs(3, m, "Now")];
  }
  function chart(range, pts, incs) {
    var W = 600, H = 200, t1 = Date.now(), t0 = t1 - SPAN[range];
    var ups = pts.filter(function (p) { return !p.down && p.t >= t0; });
    var bands = (incs || []).map(function (i) {
      return { a: Math.max(t0, new Date(i.created_at).getTime()), b: Math.min(t1, i.closed_at ? new Date(i.closed_at).getTime() : t1) };
    }).filter(function (b) { return b.b > b.a; });
    var wrap = el("div.tm-plotwrap");
    if (ups.length < 2) {
      wrap.appendChild(el("div.tm-empty", null, el("b", { text: "Not enough checks to draw this yet." }),
        el("span", { text: "Response time is saved about once a day, so the line fills in as days pass." })));
      return wrap;
    }
    var max = Math.max.apply(null, ups.map(function (p) { return p.ms; }));
    var step = max <= 150 ? 50 : max <= 300 ? 100 : max <= 600 ? 200 : max <= 1500 ? 500 : Math.ceil(max / 3000) * 1000;
    var top = Math.max(step * 3, Math.ceil(max * 1.15 / step) * step);
    var x = function (t) { return (t - t0) / (t1 - t0) * W; }, y = function (v) { return H - v / top * H; };
    var d = "", pen = "M";
    pts.filter(function (p) { return p.t >= t0; }).forEach(function (p) {
      if (p.down) { pen = "M"; return; }
      d += pen + x(p.t).toFixed(1) + " " + y(p.ms).toFixed(1) + " "; pen = "L";
    });
    var lo = Math.min.apply(null, ups.map(function (p) { return p.ms; }));
    var spanWords = { day: "last 24 hours", week: "last 7 days", month: "last 30 days", year: "last year" }[range];
    var svg = '<svg viewBox="0 0 ' + W + " " + H + '" preserveAspectRatio="none" role="img" aria-label="Response time over the ' + spanWords + ", between " + lo + " and " + max + " ms" +
      (bands.length ? ", with " + bands.length + (bands.length === 1 ? " time" : " times") + " down" : "") + '">';
    var ticks = 3;
    for (var k = 0; k <= ticks; k++) svg += '<line class="gl" x1="0" x2="' + W + '" y1="' + (k * H / ticks) + '" y2="' + (k * H / ticks) + '" vector-effect="non-scaling-stroke"/>';
    bands.forEach(function (b) { var bx = x(b.a), bw = Math.max(4, x(b.b) - bx); svg += '<rect class="dn" x="' + bx.toFixed(1) + '" y="0" width="' + bw.toFixed(1) + '" height="' + H + '"/>'; });
    svg += '<path class="ln" d="' + d.trim() + '" vector-effect="non-scaling-stroke"/></svg>';
    var yl = el("div.y", { "aria-hidden": "true" });
    for (k = ticks; k >= 0; k--) yl.appendChild(el("span", { text: k === ticks ? top * k / ticks + " ms" : String(top * k / ticks) }));
    var ax = axis(range, t0, t1), xl = el("div.x", { "aria-hidden": "true" });
    ax[0].forEach(function (t) { xl.appendChild(el("span.d", { text: t })); });
    ax[1].forEach(function (t) { xl.appendChild(el("span.p", { text: t })); });
    var holder = el("div"); holder.innerHTML = svg; // built only from numbers and fixed words above
    wrap.appendChild(el("div.tm-plot", null, yl, holder.firstChild, xl));
    wrap.appendChild(el("p.tm-legend", null, el("span", null, el("i"), "Response time"), bands.length ? el("span", null, el("i.dn"), "Down") : null));
    return wrap;
  }
  function historyView(site, closed, open) {
    var incs = (closed || []).concat(open || []);
    var big = el("dl.tm-big", null,
      el("div", null, el("dt", { text: "Overall uptime" }), el("dd", null, String(site.uptime).replace("%", ""), el("small", { text: "%" }))),
      site.showAverageResponseTime === false ? null : el("div", null, el("dt", { text: "Average response" }), el("dd", null, String(site.time), el("small", { text: " ms" }))));
    var body = el("div", null, el("div.tm-empty", null, sk("60%", "18px"), sk("40%", "14px")));
    var cache = {};
    var btns = el("div.tm-range", { role: "group", "aria-label": "Time span" });
    function show(range, wait) {
      Array.prototype.forEach.call(btns.children, function (b) { b.setAttribute("aria-pressed", String(b.value === range)); });
      var p = cache[range] || (cache[range] = points(site.slug, range, wait));
      p.then(function (pts) { body.textContent = ""; body.appendChild(chart(range, pts, incs)); },
        function () { body.textContent = ""; body.appendChild(el("div.tm-empty", null, el("b", { text: "We couldn’t load the response times." }), el("span", { text: "Try again in a few moments." }))); delete cache[range]; });
    }
    RANGES.slice(0, 4).forEach(function (r) {
      var b = el("button", { type: "button", value: r[0], "aria-pressed": "false", text: r[2] });
      b.addEventListener("click", function () { show(r[0]); });
      btns.appendChild(b);
    });
    show("week", 2500);
    var past = closed === null
      ? el("div.tm-empty", { role: "status" }, el("b", { text: "Incident details are paused." }), el("span", { text: "Try again in a few minutes." }))
      : (closed || []).length
      ? el("ul.tm-past", null, closed.map(function (i) {
        var a = new Date(i.created_at), mins = i.closed_at ? (new Date(i.closed_at) - a) / 60000 : 0;
        return el("li", null, link("/incident/" + i.number, null, [el("span", null, el("b", { text: pastTitle(i.title) }),
          el("small", { text: fmtDateTime(a) + " · " + minutes(mins) + " · Resolved" })), icon("chev")]));
      }))
      : el("div.tm-empty", null, el("b", { text: "No incidents." }), el("span", { text: site.name + " hasn’t been down since checks started." }));
    return frame([
      backLink(),
      el("section.tm-hd", { "aria-labelledby": "tm-h1", style: "padding-top:8px" },
        el("span.tm-chip", { text: "Service history" }),
        el("div.tm-titlerow", null, el("h1.tm-giant", { id: "tm-h1", tabindex: "-1", text: site.name }), badge(site.status)),
        el("p.tm-lead", { text: host(site.url) + ", checked every 5 minutes." })),
      big,
      el("section.tm-chart.tm-sec", { "aria-labelledby": "tm-rt" }, el("div.tm-head", null, el("h2", { id: "tm-rt", text: "Response time" }), btns), body),
      el("section.tm-sec", { "aria-labelledby": "tm-pi" }, el("div.tm-head", null, el("h2", { id: "tm-pi", text: "Past incidents" })), past)
    ]);
  }
  function historyPage(my, slug) {
    mount(frame([backLink(), el("section.tm-hd", { "aria-busy": "true" }, el("span.tm-chip", { text: "Service history" }),
      el("h1.tm-giant", { id: "tm-h1" }, sk("6em", "0.8em"), el("span.tm-sr", { role: "status", text: "Loading service history" })))], true));
    return Promise.all([summary(), soft(closedIssues(slug)), soft(openIssues())]).then(function (r) {
      if (r[1] && r[1].failed && !r[1].rate) throw new Error("closed issues failed");
      if (my !== seq) return;
      var site = (r[0] || []).filter(function (s) { return s.slug === slug; })[0];
      if (!site) throw new Error("unknown service " + slug);
      var open = incidents(ok(r[2])).filter(function (i) { return hasLabel(i, slug); });
      var closed = ok(r[1]) ? incidents(r[1]).filter(function (i) { return hasLabel(i, slug); }) : null;
      mount(historyView(site, closed, open));
      setTitle(site.name + " · TipMe status");
    });
  }

  /* ---------- S4 incident ---------- */
  /* Who wrote a post, from GitHub's own data only (anyone can comment on a public repo):
     the monitor's bot account, or someone in the TipMe org / with write access. Everyone else
     is not shown. */
  function author(user, assoc) {
    if (user && (user.type === "Bot" || user.login === "github-actions[bot]")) return "Automatic check";
    if (/^(OWNER|MEMBER|COLLABORATOR)$/.test(assoc || "")) return "TipMe team";
    return null;
  }
  function plain(md) {
    return String(md || "")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/(\*\*|__|`)/g, "")
      .replace(/^#+\s*/gm, "")
      .replace(/\n{3,}/g, "\n\n").trim();
  }
  /* Upptime's own posts, rewritten as plain sentences (no commit links, no "HTTP code 0"). */
  function botText(body) {
    var b = String(body || "");
    var m = b.match(/^In \[`[0-9a-f]+`\]\([^)]*\), (.+?) \((\S+)\) (was \*\*down\*\*|experienced \*\*degraded performance\*\*)/);
    if (m) {
      var code = (b.match(/HTTP code: (\d+)/) || [])[1];
      if (/degraded/.test(m[3])) return { cls: "warn", ic: "slow", text: m[1] + " (" + host(m[2]) + ") is slow. It answered, but slowly." };
      return { cls: "bad", ic: "cross", text: m[1] + " (" + host(m[2]) + ") is down. " + (code && code !== "0" ? "It answered the check with an error." : "It didn’t answer the check.") };
    }
    m = b.match(/^\*\*Resolved:\*\* (.+?) (is back up|performance has improved)/);
    if (m) return { cls: "ok", ic: "tick", text: "Resolved: " + m[1] + (m[2] === "is back up" ? " is back up." : " is fast again.") };
    return null;
  }
  function post(user, assoc, body, when) {
    var who = author(user, assoc);
    if (!who) return null;
    var auto = botText(body); /* Upptime's fixed wording, from a trusted author */
    var text = auto ? auto.text : plain(body);
    if (!text) return null;
    return el("li", null,
      el("span.dot" + (auto ? "." + auto.cls : ""), { "aria-hidden": "true" }, icon(auto ? auto.ic : "dash")),
      el("article", null,
        el("header", null, el("b", { text: who }), el("time", { datetime: when, text: fmtDateTime(new Date(when)) })),
        el("p", { text: text })));
  }
  function incidentView(issue, comments) {
    var closed = issue.state === "closed", a = new Date(issue.created_at);
    var maint = /<!--\s*start:/.test(issue.body || "");
    var posts = [post(issue.user, issue.author_association, issue.body, issue.created_at)].concat(comments.map(function (cm) { return post(cm.user, cm.author_association, cm.body, cm.created_at); })).filter(Boolean);
    var facts = el("dl.tm-facts", null, el("div", null, el("dt", { text: "Opened" }), el("dd", { text: fmtDateTime(a) })));
    if (closed && issue.closed_at) {
      var c = new Date(issue.closed_at);
      facts.appendChild(el("div", null, el("dt", { text: "Resolved" }), el("dd", { text: fmtDateTime(c) })));
      if (!maint) facts.appendChild(el("div", null, el("dt", { text: "Down for" }), el("dd", { text: minutes((c - a) / 60000) })));
    } else facts.appendChild(el("div", null, el("dt", { text: "Updates" }), el("dd", { text: String(posts.length) })));
    var title = closed ? pastTitle(issue.title) : nowTitle(issue.title);
    return frame([
      backLink(),
      el("section.tm-hd", { "aria-labelledby": "tm-h1", style: "padding-top:8px" },
        el("span.tm-chip", { text: maint ? "Planned work" : "Incident" }),
        el("h1.tm-giant", { id: "tm-h1", tabindex: "-1", text: title }),
        el("div.tm-titlerow", null, closed ? badge("up", maint ? "Completed" : "Resolved") : badge(maint ? "none" : "down", maint ? "Scheduled" : "Open", maint ? "slow" : "cross")),
        facts),
      el("section.tm-sec", { "aria-labelledby": "tm-up" }, el("div.tm-head", null, el("h2", { id: "tm-up", text: "Updates" })),
        posts.length ? el("ol.tm-tl", { "aria-label": "Updates, oldest first" }, posts) : el("div.tm-empty", null, el("b", { text: "No updates yet." })))
    ]);
  }
  function notIncident() {
    mount(frame([backLink(), hero({
      stk: false, mk: "n", icon: "dash", h1: "This isn\u2019t a TipMe incident.",
      lead: "There\u2019s no TipMe incident at this address. All services shows the current status."
    })]));
    setTitle("Not found \u00b7 TipMe status");
  }
  function incident(my, n) {
    mount(frame([backLink(), el("section.tm-hd", { "aria-busy": "true" }, el("span.tm-chip", { text: "TipMe status" }),
      el("h1.tm-giant", { id: "tm-h1" }, sk("6em", "0.8em"), el("span.tm-sr", { role: "status", text: "Loading the incident" })))], true));
    return apiGet("issue-" + KEY + "-" + n, "/issues/" + n, 2500).then(function (issue) {
      if (my !== seq) return null;
      /* Only issues with the "status" label (set by the team or the monitor) are incidents. */
      if (!issue || !issue.number || !incidents([issue]).length) { notIncident(); return null; }
      return apiGet("issue-comments-" + KEY + "-" + n, "/issues/" + n + "/comments?per_page=100", 2500).then(function (cm) { return [issue, cm]; });
    }, function (e) {
      if (e && e.message === "HTTP 404" && my === seq) { notIncident(); return null; }
      throw e;
    }).then(function (r) {
      if (!r || my !== seq) return;
      mount(incidentView(r[0], (r[1] || []).slice().sort(function (a, b) { return new Date(a.created_at) - new Date(b.created_at); })));
      setTitle(cleanTitle(r[0].title) + " · TipMe status");
    });
  }

  /* ---------- S5 couldn't load / read limit ---------- */
  function problem(kind) {
    var limit = kind === "limit";
    mount(frame([hero({
      stk: false, mk: "n", icon: limit ? "slow" : "dash",
      h1: limit ? "Please wait a little." : "We couldn’t load the status.",
      lead: limit ? "This page reads its data from GitHub, which allows a set number of reads an hour from your network. It will load again within the hour."
        : "This is a problem reading the status, not with TipMe itself. Try again in a few moments.",
      extra: el("div.tm-acts", null, el("a.tm-pill.big", { href: "/", text: "Try again" }))
    })]));
    view.classList.add("tm-err");
    setTitle(limit ? "Please wait a little · TipMe status" : "Couldn’t load · TipMe status");
    return Promise.resolve();
  }

  /* ---------- router ---------- */
  function route() {
    var my = ++seq, path = location.pathname.replace(/\/+$/, "") || "/", m, job;
    try {
      if (path === "/") job = home(my);
      else if ((m = path.match(/^\/history\/([a-z0-9-]+)$/))) job = historyPage(my, m[1]);
      else if ((m = path.match(/^\/incident\/(\d+)$/))) job = incident(my, m[1]);
      else if (path === "/rate-limit-exceeded") job = problem("limit");
      else if (path === "/error") job = problem("error");
      else { fallback(); return; }
    } catch (e) { fallback(e); return; }
    job.then(function () {
      if (my !== seq) return;
      /* After a client-side page change, move focus to the new heading. */
      if (moved) { var h = doc.getElementById("tm-h1"); if (h && h.focus) h.focus({ preventScroll: false }); }
    }, function (e) {
      if (my !== seq) return;
      if (e && e.rate) { problem("limit"); return; }
      fallback(e);
    });
  }
  var moved = false, lastPath = location.pathname;
  function onNav() {
    if (location.pathname === lastPath) return;
    lastPath = location.pathname; moved = true;
    route();
  }
  ["pushState", "replaceState"].forEach(function (fn) {
    var h = window.history, orig = h && h[fn];
    if (typeof orig !== "function") return;
    h[fn] = function () { var r = orig.apply(this, arguments); setTimeout(onNav, 0); return r; };
  });
  window.addEventListener("popstate", function () { setTimeout(onNav, 0); });

  function start() {
    try { route(); } catch (e) { fallback(e); }
  }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", start); else start();
})();
