// Loaded before upstream's app.js: its calls to /api/ are answered in this
// browser (host.js) instead of by a server. Everything else here is what a
// web page needs beside a local app: a stop button, downloads, offline use.
(function () {
  "use strict";
  const base = document.baseURI;
  const network = window.fetch.bind(window);
  const $ = (id) => document.getElementById(id);
  const threads = Math.max(1, Math.min(16, navigator.hardwareConcurrency || 4));
  const phone = (navigator.userAgentData ? navigator.userAgentData.mobile : /Android|iPhone|iPad/.test(navigator.userAgent)) ||
    (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
  const small = phone || (navigator.deviceMemory && navigator.deviceMemory <= 4);
  // Tables the planner may choose, and the most a program's memory may grow to.
  const memory = phone ? 6e8 : small ? 1.6e9 : 3e9;
  const maxMemory = phone ? 2 ** 30 : 2 ** 32;

  const waiting = new Map();
  let host, runner, control, next = 1, broken = null;

  function fail(why) {
    broken = why;
    for (const w of waiting.values()) w.no(new Error(why));
    waiting.clear();
  }

  function begin() {
    if (host) return;
    if (!window.crossOriginIsolated || typeof SharedArrayBuffer === "undefined") {
      return fail("This browser can't run the solver here: it needs shared memory. Open the page in its own tab, in an up-to-date browser.");
    }
    const pipe = { control: new SharedArrayBuffer(16), data: new SharedArrayBuffer(4 << 20) };
    control = new Int32Array(pipe.control);
    Atomics.store(control, 2, -1);
    const channel = new MessageChannel();
    runner = new Worker(new URL("runner.js", base), { type: "module", name: "runner" });
    host = new Worker(new URL("host.js", base), { type: "module", name: "riffle" });
    host.onerror = runner.onerror = (e) => fail(e.message || "The solver could not start. Reload the page.");
    host.onmessage = ({ data }) => {
      if (data.broken) return fail("The solver could not start: " + data.broken);
      if (data.ready) { document.documentElement.dataset.solver = "ready"; return; }
      const w = waiting.get(data.id);
      waiting.delete(data.id);
      if (w) w.ok(data);
    };
    runner.postMessage({ start: { pipe, port: channel.port1 } }, [channel.port1]);
    host.postMessage({ start: { pipe, runner: channel.port2, base, memory, maxMemory, threads } }, [channel.port2]);
    runner.postMessage({ warm: ["equity", "ev", "stats", "exact", "solve", "judge"] });
  }

  function call(method, url, body) {
    begin();
    if (broken) return Promise.reject(new Error(broken));
    return new Promise((ok, no) => {
      const id = next++;
      waiting.set(id, { ok, no });
      host.postMessage({ id, method, url, body });
    });
  }

  const json = (value, status) => new Response(JSON.stringify(value), { status: status || 200, headers: { "Content-Type": "application/json" } });

  window.fetch = async function (input, options) {
    const url = typeof input === "string" ? input : input.url || String(input);
    if (!url.startsWith("/api/")) return network(input, options);
    if (url === "/api/presets") {
      const presets = await (await network(new URL("presets.json", base))).json();
      return json({ ...presets, threads });
    }
    if (url === "/api/progress") {
      const n = control ? Atomics.load(control, 2) : -1;
      return json({ iterations: n < 0 ? null : n });
    }
    try {
      const r = await call((options && options.method) || "GET", url, options && options.body);
      if (r.status === 200 && url === "/api/solve" && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
      return new Response(r.body, { status: r.status, headers: { "Content-Type": r.type, ...(r.name ? { "X-File-Name": encodeURIComponent(r.name) } : {}) } });
    } catch (e) {
      return json({ error: e.message }, 500);
    }
  };

  async function download(href) {
    const r = await window.fetch(href);
    if (!r.ok) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(await r.blob());
    link.download = decodeURIComponent(r.headers.get("X-File-Name") || "riffle");
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }

  document.addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest("a#csv, a#json");
    if (!a || !a.getAttribute("href")) return;
    e.preventDefault();
    download(a.getAttribute("href"));
  });

  document.addEventListener("DOMContentLoaded", () => {
    const stop = document.createElement("button");
    stop.id = "stop-solve";
    stop.className = "quiet";
    stop.textContent = "Stop";
    stop.onclick = () => {
      if (!control) return;
      Atomics.store(control, 3, 1);
      runner.postMessage({ cancel: true });
    };
    $("live").insertBefore(stop, $("live-bar"));
    $("empty").append(Object.assign(document.createElement("p"), {
      textContent: "Everything is solved on this device: nothing you enter or solve is sent anywhere, and your solves are kept in this browser only.",
    }));
    const about = document.createElement("p");
    about.className = "about";
    const link = (text, href) => Object.assign(document.createElement("a"), { textContent: text, href, target: "_blank", rel: "noopener noreferrer" });
    about.append(link("Riffle", "https://github.com/rwt-9829/riffle"), " by rwt-9829, in your browser. ", link("Source and licence (GPL-3.0)", "https://github.com/jgbrwn/riffle-web"));
    $("setup").append(about);
    begin();
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((e) => console.warn("service worker:", e));
  }
})();
