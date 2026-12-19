// Every frame is a pure function of t (seconds). window.seek(t) sets the whole stage.
(function () {
  const $ = (id) => document.getElementById(id);
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  const ease = (x) => { x = clamp(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
  const seg = (u, a, b) => ease((u - a) / (b - a));
  const css = (el, o) => { if (el) for (const k in o) el.style[k] = o[k]; };
  const show = (el, p, dy = 18) => css(el, { opacity: p, transform: `translateY(${(1 - p) * dy}px)` });

  const ORDER = ["hook", "miss", "brand", "look", "claims", "prove", "reject", "fix", "live", "cost", "impact", "close"];
  // The live scene holds the screen capture of the deployed app; it runs longer than its line.
  const GAP = 0.9, LEAD = 0.35, TAIL = { live: 18, close: 2.5, brand: 0.5 };
  const T = {}; let acc = 0.4;
  for (const id of ORDER) { T[id] = { start: acc, voice: acc + LEAD, len: window.DUR[id] + GAP + (TAIL[id] || 0) }; acc += T[id].len; }
  const TOTAL = acc;
  window.TIMELINE = { order: ORDER, T, total: TOTAL };

  // Finding boxes (page px) drawn over a screenshot placed at (ox, oy) with width w.
  function drawMarks(host, ox, oy, w, filter) {
    const k = w / 1280;
    for (const [n, x, y, bw, bh, type] of window.MARKS) {
      if (filter && !filter(type)) continue;
      const d = document.createElement("div"); d.className = "markbox";
      css(d, { left: ox + x * k + "px", top: oy + y * k + "px", width: Math.max(14, bw * k) + "px", height: Math.max(14, bh * k) + "px", opacity: 0 });
      d.innerHTML = `<b>${n}</b>`; host.appendChild(d);
    }
  }
  const lm = $("look-marks"), hm = $("hook-marks");
  drawMarks(lm, 110, 90, 900);
  drawMarks(hm, 110, 90, 1100, (t) => t === "unnamed_control");
  function local(id, t) { const s = T[id]; return t - s.start; }
  function vis(id, t) { const s = T[id]; return clamp((t - s.start) / 0.45) * (1 - clamp((t - (s.start + s.len)) / 0.45)); }

  window.seek = function (t) {
    for (const id of ORDER) css($("s-" + id), { opacity: vis(id, t) });
    let u = local("hook", t);
    show($("hook-badge"), seg(u, 0.6, 1.2)); show($("hook-no"), seg(u, 2.6, 3.2));
    Array.from(hm.children).forEach((d) => css(d, { opacity: seg(u, 2.2, 2.6) * (0.6 + 0.4 * Math.sin(u * 6) ** 2) }));
    u = local("miss", t);
    show($("miss-t"), seg(u, 0, 0.5)); ["miss-1", "miss-2", "miss-3"].forEach((id, i) => show($(id), seg(u, 0.8 + i * 1.3, 1.4 + i * 1.3), 40)); show($("miss-c"), seg(u, 4.6, 5.2));
    u = local("brand", t);
    css($("brand-logo"), { opacity: seg(u, 0, 0.6), transform: `translate(-50%,-50%) scale(${0.92 + 0.08 * seg(u, 0, 0.8)})` }); show($("brand-sub"), seg(u, 0.7, 1.3));
    u = local("look", t);
    Array.from(lm.children).forEach((d, i) => css(d, { opacity: seg(u, 0.6 + i * 0.18, 0.9 + i * 0.18) }));
    show($("look-api"), seg(u, 3.4, 4.0), 30);
    u = local("claims", t);
    ["c1", "c2", "c3", "c4"].forEach((id, i) => show($(id), seg(u, 0.8 + i * 1.5, 1.3 + i * 1.5), 30));
    u = local("prove", t);
    ["l1", "l2", "l3"].forEach((id, i) => show($(id), seg(u, 0.3 + i * 0.3, 0.8 + i * 0.3)));
    const px = seg(u, 2.2, 6.2); css($("prove-c"), { opacity: 1, transform: `translateX(${px * 1280}px)` }); show($("prove-m"), seg(u, 6.0, 6.6));
    u = local("reject", t);
    ["r1", "r2", "r3"].forEach((id, i) => show($(id), seg(u, 0.6 + i * 1.2, 1.1 + i * 1.2), 30));
    $("r-count").textContent = `${Math.round(18 * seg(u, 3.5, 6.5))} / 18`;
    u = local("fix", t);
    ["f1", "f2", "f3"].forEach((id, i) => show($(id), seg(u, 0.8 + i * 1.4, 1.3 + i * 1.4), 30)); show($("f-by"), seg(u, 0.2, 0.7));
    u = local("cost", t);
    Array.from($("cost-m").children).forEach((d, i) => show(d, seg(u, 0.4 + i * 0.8, 0.9 + i * 0.8), 30));
    u = local("impact", t);
    show($("imp-issue"), seg(u, 0.3, 0.9), 30); show($("imp-eaa"), seg(u, 0.1, 0.6));
  };
  window.seek(Number(new URLSearchParams(location.search).get("t") || 0));
})();
