(async function () {
  const STATE_NAMES = {
    AL:"Alabama",AK:"Alaska",AZ:"Arizona",AR:"Arkansas",CA:"California",CO:"Colorado",CT:"Connecticut",
    DE:"Delaware",DC:"District of Columbia",FL:"Florida",GA:"Georgia",HI:"Hawaii",ID:"Idaho",IL:"Illinois",
    IN:"Indiana",IA:"Iowa",KS:"Kansas",KY:"Kentucky",LA:"Louisiana",ME:"Maine",MD:"Maryland",MA:"Massachusetts",
    MI:"Michigan",MN:"Minnesota",MS:"Mississippi",MO:"Missouri",MT:"Montana",NE:"Nebraska",NV:"Nevada",
    NH:"New Hampshire",NJ:"New Jersey",NM:"New Mexico",NY:"New York",NC:"North Carolina",ND:"North Dakota",
    OH:"Ohio",OK:"Oklahoma",OR:"Oregon",PA:"Pennsylvania",RI:"Rhode Island",SC:"South Carolina",SD:"South Dakota",
    TN:"Tennessee",TX:"Texas",UT:"Utah",VT:"Vermont",VA:"Virginia",WA:"Washington",WV:"West Virginia",WI:"Wisconsin",WY:"Wyoming"
  };

  function rgbHex(c) {
    return "#" + c.map(v => v.toString(16).padStart(2, "0")).join("");
  }

  function rateToHex(r) {
    if (r <= 0.001) return "#14b8a6";
    const stops = [
      [0.5,  [167, 243, 208]],
      [4.0,  [254, 249, 195]],
      [5.5,  [253, 224, 71]],
      [6.5,  [251, 191, 36]],
      [7.5,  [251, 146, 60]],
      [8.5,  [239, 68, 68]],
      [9.5,  [185, 28, 28]],
      [10.5, [127, 29, 29]],
      [11.5, [69, 10, 10]]
    ];
    if (r <= stops[0][0]) return rgbHex(stops[0][1]);
    if (r >= stops[stops.length - 1][0]) return rgbHex(stops[stops.length - 1][1]);
    for (let i = 0; i < stops.length - 1; i++) {
      const [r0, c0] = stops[i];
      const [r1, c1] = stops[i + 1];
      if (r >= r0 && r <= r1) {
        const t = (r - r0) / (r1 - r0);
        return rgbHex([
          Math.round(c0[0] + t * (c1[0] - c0[0])),
          Math.round(c0[1] + t * (c1[1] - c0[1])),
          Math.round(c0[2] + t * (c1[2] - c0[2]))
        ]);
      }
    }
    return "#fbbf24";
  }

  function fmtRate(r) {
    if (r === 0) return "0%";
    const rounded2 = Math.round(r * 100) / 100;
    if (Math.abs(r - rounded2) < 0.001) return r.toFixed(2) + "%";
    return r.toFixed(3) + "%";
  }

  // The blog header controls the theme of the entire page.
  const pageRoot = document.documentElement;
  const themeBtn = document.getElementById("themeToggle");
  const THEME_KEY = "blog-theme";
  function setTheme(theme) {
    pageRoot.dataset.theme = theme;
    const label = theme === "dark" ? "切换浅色模式" : "切换深色模式";
    themeBtn.setAttribute("aria-label", label);
    themeBtn.title = label;
  }
  try {
    const savedTheme = localStorage.getItem(THEME_KEY);
    if (savedTheme === "light" || savedTheme === "dark") setTheme(savedTheme);
  } catch (_) {}
  themeBtn.addEventListener("click", () => {
    const theme = pageRoot.dataset.theme === "dark" ? "light" : "dark";
    setTheme(theme);
    try { localStorage.setItem(THEME_KEY, theme); } catch (_) {}
  });

  // Decompress embedded gzip+base64 payload (works on GitHub Pages AND local file://!)
  async function loadPayload() {
    const b64 = window.__US_TAX_PAYLOAD_B64__;
    if (!b64) throw new Error("Missing data/us-tax-2026.js payload");
    const binStr = atob(b64);
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
    const ds = new DecompressionStream("gzip");
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    const text = await new Response(stream).text();
    return JSON.parse(text);
  }

  const payload = await loadPayload();
  const { topo, counties, cities } = payload;
  const gaugeMaxRate = Math.max(1, ...Object.values(counties).map(d => d.hi), ...cities.map(c => c.rate));
  document.getElementById("gauge-max").textContent = gaugeMaxRate + "%";

  // Decode TopoJSON arcs
  const sx = topo.transform.scale[0], sy = topo.transform.scale[1];
  const tx = topo.transform.translate[0], ty = topo.transform.translate[1];
  const decodedArcs = topo.arcs.map(arc => {
    let x = 0, y = 0;
    return arc.map(([dx, dy]) => {
      x += dx; y += dy;
      return [+(x * sx + tx).toFixed(2), +(y * sy + ty).toFixed(2)];
    });
  });

  function ringToPath(arcIdxs) {
    let d = "";
    let first = true;
    for (const idx of arcIdxs) {
      const pts = idx >= 0 ? decodedArcs[idx] : decodedArcs[~idx].slice().reverse();
      const start = first ? 0 : 1;
      for (let i = start; i < pts.length; i++) {
        d += (first && i === 0 ? "M" : "L") + pts[i][0] + "," + pts[i][1];
      }
      first = false;
    }
    return d + "Z";
  }

  function geomToPath(g) {
    if (g.type === "Polygon") return g.arcs.map(ringToPath).join("");
    if (g.type === "MultiPolygon") return g.arcs.map(p => p.map(ringToPath).join("")).join("");
    return "";
  }

  const SVG_NS = "http://www.w3.org/2000/svg";
  const countiesLayer = document.getElementById("counties-layer");
  const statesLayer = document.getElementById("states-layer");
  const citiesLayer = document.getElementById("cities-layer");
  const mapRoot = document.getElementById("map-root");
  const viewport = document.getElementById("map-viewport");
  const tooltip = document.getElementById("tooltip");

  let currentMetric = "r";
  let showLabels = true;
  let selectedEl = null;
  let selectedCountyFips = null;
  const countyEls = {};

  // Render 3,142 counties
  const frag = document.createDocumentFragment();
  for (const g of topo.objects.counties.geometries) {
    const fips = String(g.id).padStart(5, "0");
    const info = counties[fips];
    if (!info) continue;
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", geomToPath(g));
    p.setAttribute("fill", rateToHex(info[currentMetric]));
    p.setAttribute("class", "county-path");
    p.dataset.fips = fips;
    frag.appendChild(p);
    countyEls[fips] = p;
  }
  countiesLayer.appendChild(frag);

  // Render state borders
  const sFrag = document.createDocumentFragment();
  for (const g of topo.objects.states.geometries) {
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", geomToPath(g));
    p.setAttribute("class", "state-border");
    sFrag.appendChild(p);
  }
  statesLayer.appendChild(sFrag);

  // Smart label anchors to prevent edge clipping and crowding
  const CITY_ANCHOR = {
    miami: "left",
    dallas: "left",
    houston: "below-right",
    nola: "below-right",
    anchorage: "above-right",
    juneau: "below-right",
    honolulu: "right",
    nyc: "right",
    boston: "right",
    manchester: "above-left",
    newark: "left",
    philly: "left",
    wilmington: "right",
    dc: "below-right",
    sf: "right",
    sj: "below-right",
    la: "right",
    sd: "below-right",
    seattle: "right",
    portland: "right",
    chicago: "above-right",
    detroit: "above-right",
    minneapolis: "right",
    denver: "right",
    phoenix: "right",
    vegas: "right",
    slc: "right",
    billings: "right",
    nashville: "above-right",
    atlanta: "right"
  };

  const cityGroups = [];
  function sizeCityPill(item) {
    const { c, txt, bg, lblGrp } = item;
    const wasHidden = lblGrp.style.display === "none";
    if (wasHidden) lblGrp.style.display = "";
    const bb = txt.getBBox();
    if (bb.width > 0) {
      const padX = 5, padY = 2.5;
      const anchor = CITY_ANCHOR[c.id] || "right";
      let lx = 7, ly = 3.5;
      if (anchor === "left") {
        lx = -(bb.width + 12);
        ly = 3.5;
      } else if (anchor === "above-left") {
        lx = -(bb.width + 10);
        ly = -7;
      } else if (anchor === "above-right") {
        lx = 7;
        ly = -7;
      } else if (anchor === "below-right") {
        lx = 7;
        ly = 13;
      }
      txt.setAttribute("x", lx.toFixed(1));
      txt.setAttribute("y", ly.toFixed(1));
      const bb2 = txt.getBBox();
      bg.setAttribute("x", (bb2.x - padX).toFixed(1));
      bg.setAttribute("y", (bb2.y - padY).toFixed(1));
      bg.setAttribute("width", (bb2.width + padX * 2).toFixed(1));
      bg.setAttribute("height", (bb2.height + padY * 2).toFixed(1));
    }
    if (wasHidden) lblGrp.style.display = "none";
  }

  for (const c of cities) {
    const isNYC = c.id === "nyc";
    const grp = document.createElementNS(SVG_NS, "g");
    grp.setAttribute("transform", `translate(${c.x},${c.y})`);
    grp.setAttribute("class", "city-dot");
    grp.dataset.cityId = c.id;

    const circle = document.createElementNS(SVG_NS, "circle");
    circle.setAttribute("r", isNYC ? "4.4" : (c.tier === 1 ? "3.6" : "2.7"));
    circle.setAttribute("fill", isNYC ? "#dc2626" : "#0f172a");
    circle.setAttribute("stroke", "#ffffff");
    circle.setAttribute("stroke-width", "1.3");
    grp.appendChild(circle);

    const lblGrp = document.createElementNS(SVG_NS, "g");
    lblGrp.setAttribute("class", "city-lbl");

    const textStr = `${c.zh} ${fmtRate(c.rate)}`;
    const bg = document.createElementNS(SVG_NS, "rect");
    bg.setAttribute("rx", "3.5");
    bg.setAttribute("ry", "3.5");
    bg.setAttribute("class", isNYC ? "city-label-bg nyc-pill" : "city-label-bg");

    const txt = document.createElementNS(SVG_NS, "text");
    txt.setAttribute("x", "7");
    txt.setAttribute("y", "3.5");
    txt.setAttribute("font-size", isNYC ? "11" : (c.tier === 1 ? "10.5" : "9.5"));
    txt.setAttribute("class", isNYC ? "city-label-text nyc-text" : "city-label-text");
    txt.textContent = textStr;

    lblGrp.appendChild(bg);
    lblGrp.appendChild(txt);
    grp.appendChild(lblGrp);
    citiesLayer.appendChild(grp);
    const item = { c, grp, circle, lblGrp, txt, bg };
    sizeCityPill(item);
    cityGroups.push(item);

    grp.addEventListener("mouseenter", (e) => showCityTooltip(c, e));
    grp.addEventListener("mousemove", positionTooltip);
    grp.addEventListener("mouseleave", hideTooltip);
    grp.addEventListener("click", (e) => {
      e.stopPropagation();
      selectCity(c, false);
    });
  }

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      for (const item of cityGroups) sizeCityPill(item);
    });
  }

  document.getElementById("loading-banner").style.display = "none";

  // Zoom & Pan
  let scale = 1, panX = 0, panY = 0;
  const MIN_SCALE = 1, MAX_SCALE = 14;

  function applyTransform(animate = false) {
    const maxPanX = 0, minPanX = 975 * (1 - scale);
    const maxPanY = 0, minPanY = 610 * (1 - scale);
    panX = Math.min(maxPanX + 60, Math.max(minPanX - 60, panX));
    panY = Math.min(maxPanY + 60, Math.max(minPanY - 60, panY));
    mapRoot.style.transition = animate ? "transform 0.35s cubic-bezier(0.22,1,0.36,1)" : "none";
    mapRoot.setAttribute("transform", `translate(${panX.toFixed(2)},${panY.toFixed(2)}) scale(${scale.toFixed(3)})`);

    const inv = 1 / Math.pow(scale, 0.78);
    for (const { c, grp, lblGrp } of cityGroups) {
      grp.setAttribute("transform", `translate(${c.x},${c.y}) scale(${inv.toFixed(3)})`);
      const visible = showLabels && (c.tier === 1 ? (scale >= 1.5 || !c.ne || c.id === "nyc") : scale >= 2.2);
      lblGrp.style.display = visible ? "" : "none";
    }
  }

  function zoomToPoint(cx, cy, targetScale) {
    scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, targetScale));
    panX = 975 / 2 - cx * scale;
    panY = 610 / 2 - cy * scale;
    applyTransform(true);
  }

  const PRESETS = {
    us:    { x: 487.5, y: 305, s: 1.0 },
    nyc:   { x: 848,   y: 232, s: 6.5 },
    ca:    { x: 112,   y: 325, s: 3.6 },
    chi:   { x: 645,   y: 230, s: 4.0 },
    pnw:   { x: 145,   y: 120, s: 3.6 },
    south: { x: 600,   y: 445, s: 2.8 },
    ne:    { x: 875,   y: 200, s: 4.2 }
  };

  document.querySelectorAll(".preset-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const p = PRESETS[btn.dataset.preset];
      if (p) zoomToPoint(p.x, p.y, p.s);
    });
  });

  viewport.addEventListener("wheel", (e) => {
    e.preventDefault();
    const rect = viewport.getBoundingClientRect();
    const mx = ((e.clientX - rect.left) / rect.width) * 975;
    const my = ((e.clientY - rect.top) / rect.height) * 610;
    const factor = e.deltaY < 0 ? 1.25 : 0.8;
    const newScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale * factor));
    const ratio = newScale / scale;
    panX = mx - (mx - panX) * ratio;
    panY = my - (my - panY) * ratio;
    scale = newScale;
    applyTransform(false);
  }, { passive: false });

  const DRAG_THRESHOLD = 5;
  let drag = null;
  viewport.addEventListener("pointerdown", (e) => {
    if (!e.isPrimary || e.button !== 0 || e.target.closest("button")) return;
    drag = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, panX, panY, active: false };
  });
  viewport.addEventListener("pointermove", (e) => {
    if (drag?.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.active) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      drag.active = true;
      // Keep clicks on their original map feature until the pointer starts dragging.
      viewport.setPointerCapture(e.pointerId);
      hideTooltip();
    }
    const rect = viewport.getBoundingClientRect();
    panX = drag.panX + (dx / rect.width) * 975;
    panY = drag.panY + (dy / rect.height) * 610;
    applyTransform(false);
  });
  function endDrag(e) {
    if (drag?.pointerId === e.pointerId) drag = null;
  }
  viewport.addEventListener("pointerup", endDrag);
  viewport.addEventListener("pointercancel", endDrag);
  viewport.addEventListener("pointerleave", (e) => {
    if (!drag?.active) endDrag(e);
  });
  viewport.addEventListener("lostpointercapture", (e) => {
    if (e.target === viewport) endDrag(e);
  });

  document.getElementById("zoom-in").addEventListener("click", () => {
    zoomToPoint((487.5 - panX) / scale, (305 - panY) / scale, scale * 1.5);
  });
  document.getElementById("zoom-out").addEventListener("click", () => {
    zoomToPoint((487.5 - panX) / scale, (305 - panY) / scale, scale / 1.5);
  });
  document.getElementById("zoom-reset").addEventListener("click", () => zoomToPoint(487.5, 305, 1));

  // Tooltip
  function positionTooltip(e) {
    const rect = viewport.getBoundingClientRect();
    let x = e.clientX - rect.left + 12;
    let y = e.clientY - rect.top + 12;
    if (x + 250 > rect.width) x = Math.max(8, e.clientX - rect.left - 255);
    if (y + 110 > rect.height) y = Math.max(8, e.clientY - rect.top - 105);
    tooltip.style.left = x + "px";
    tooltip.style.top = y + "px";
  }
  function hideTooltip() { tooltip.classList.add("hidden"); }

  function showCountyTooltip(fips, e) {
    const d = counties[fips];
    if (!d) return;
    const val = d[currentMetric];
    const col = rateToHex(val);
    tooltip.innerHTML = `
      <div style="font-weight:700">${d.n} County, ${d.s}</div>
      <div class="muted" style="margin-bottom:4px">${STATE_NAMES[d.s] || d.s} · FIPS ${fips}</div>
      <div style="display:flex;align-items:center;gap:6px">
        <span class="swatch" style="width:12px;height:12px;background:${col}"></span>
        <strong class="tabular" style="font-size:14px">${fmtRate(val)}</strong>
        <span class="muted">(${fmtRate(d.lo)}–${fmtRate(d.hi)})</span>
      </div>
    `;
    tooltip.classList.remove("hidden");
    positionTooltip(e);
  }

  function showCityTooltip(c, e) {
    const col = rateToHex(c.rate);
    tooltip.innerHTML = `
      <div style="font-weight:700">${c.zh} (${c.en}, ${c.st})</div>
      <div style="display:flex;align-items:center;gap:6px;margin:4px 0">
        <span class="swatch" style="width:12px;height:12px;background:${col}"></span>
        <strong class="tabular" style="font-size:14px">${fmtRate(c.rate)}</strong>
      </div>
      <div class="muted">${c.note}</div>
    `;
    tooltip.classList.remove("hidden");
    positionTooltip(e);
  }

  countiesLayer.addEventListener("mousemove", (e) => {
    if (drag?.active) return;
    const fips = e.target.dataset && e.target.dataset.fips;
    if (fips) showCountyTooltip(fips, e);
  });
  countiesLayer.addEventListener("mouseleave", hideTooltip);
  countiesLayer.addEventListener("click", (e) => {
    const fips = e.target.dataset && e.target.dataset.fips;
    if (fips) selectCounty(fips, false);
  });

  function updateDetailPanel({ badge, title, sub, rate, lo, hi, note }) {
    document.getElementById("detail-badge").textContent = badge;
    document.getElementById("detail-title").textContent = title;
    document.getElementById("detail-sub").textContent = sub;
    document.getElementById("detail-rate").textContent = fmtRate(rate);
    const diff = rate - 7.0;
    document.getElementById("detail-delta").textContent =
      Math.abs(diff) < 0.01 ? "持平全美县均率中位数 (7.00%)"
      : diff > 0 ? `高于全美县均率中位数 +${diff.toFixed(2)}%`
      : `低于全美县均率中位数 ${diff.toFixed(2)}%`;
    const bar = document.getElementById("detail-bar");
    bar.style.width = ((rate / gaugeMaxRate) * 100).toFixed(1) + "%";
    bar.style.background = rateToHex(rate);
    document.getElementById("detail-range").textContent = `县内邮编区间: ${fmtRate(lo)} – ${fmtRate(hi)}`;
    document.getElementById("detail-note").textContent = note;
  }

  function highlightCounty(fips) {
    if (selectedEl) selectedEl.classList.remove("selected");
    const el = countyEls[fips];
    if (el) {
      el.classList.add("selected");
      el.parentNode.appendChild(el);
      selectedEl = el;
    }
  }

  function renderCountyDetails(fips) {
    const d = counties[fips];
    const matchCity = cities.find(c => c.fips === fips);
    const note = matchCity
      ? `包含重点城市「${matchCity.zh} (${matchCity.en})」，其 2026 市区综合税率为 ${fmtRate(matchCity.rate)}（${matchCity.note}）。`
      : (d.r === 0
          ? `${STATE_NAMES[d.s] || d.s}该县目前免征一般零售消费税（0%）。`
          : `${STATE_NAMES[d.s] || d.s} ${d.n} 县面积加权综合税率为 ${fmtRate(d.r)}；因下辖各市镇/特别税区附加税不同，县内各邮编税率介于 ${fmtRate(d.lo)} 至 ${fmtRate(d.hi)} 之间。`);
    updateDetailPanel({
      badge: "县级行政区",
      title: `${d.n}, ${d.s}`,
      sub: `${STATE_NAMES[d.s] || d.s} · FIPS ${fips}`,
      rate: d[currentMetric],
      lo: d.lo,
      hi: d.hi,
      note
    });
  }

  function selectCounty(fips, zoom = false) {
    if (!counties[fips]) return;
    selectedCountyFips = fips;
    highlightCounty(fips);
    renderCountyDetails(fips);
    if (zoom && countyEls[fips]) {
      const bb = countyEls[fips].getBBox();
      const cx = bb.x + bb.width / 2;
      const cy = bb.y + bb.height / 2;
      const s = Math.min(8, Math.max(3.5, 180 / Math.max(bb.width, bb.height, 15)));
      zoomToPoint(cx, cy, s);
    }
  }

  function selectCity(c, zoom = true) {
    const d = counties[c.fips] || { lo: c.rate, hi: c.rate };
    selectedCountyFips = null;
    highlightCounty(c.fips);
    updateDetailPanel({
      badge: "重点城市",
      title: `${c.zh} · ${c.en}`,
      sub: `${STATE_NAMES[c.st] || c.st} (${c.st}) · 所属县 FIPS ${c.fips}`,
      rate: c.rate,
      lo: d.lo,
      hi: d.hi,
      note: c.note
    });
    if (zoom) zoomToPoint(c.x, c.y, c.ne ? 6.5 : 4.5);
  }

  // Metric switcher
  document.querySelectorAll(".metric-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      currentMetric = btn.dataset.metric;
      document.querySelectorAll(".metric-btn").forEach(b => b.classList.toggle("active", b === btn));
      for (const [fips, el] of Object.entries(countyEls)) {
        el.setAttribute("fill", rateToHex(counties[fips][currentMetric]));
      }
      if (selectedCountyFips) renderCountyDetails(selectedCountyFips);
      hideTooltip();
    });
  });

  // Toggle labels
  const lblBtn = document.getElementById("toggle-labels");
  lblBtn.addEventListener("click", () => {
    showLabels = !showLabels;
    lblBtn.textContent = showLabels ? "隐藏城市标注" : "显示城市标注";
    applyTransform(false);
  });

  // City ranking list
  const cityListEl = document.getElementById("city-list");
  const citySortEl = document.getElementById("city-sort");
  function renderCityList() {
    const asc = citySortEl.value === "asc";
    const sorted = [...cities].sort((a, b) => asc ? a.rate - b.rate : b.rate - a.rate);
    cityListEl.innerHTML = sorted.map((c, idx) => `
      <button data-cid="${c.id}" class="city-row">
        <span class="city-row-left">
          <span class="city-rank">${idx + 1}</span>
          <span class="dot-swatch" style="background:${rateToHex(c.rate)}"></span>
          <span class="city-name">${c.zh} <span class="city-st">${c.st}</span></span>
        </span>
        <span class="city-rate">${fmtRate(c.rate)}</span>
      </button>
    `).join("");
    cityListEl.querySelectorAll(".city-row").forEach(row => {
      row.addEventListener("click", () => {
        const c = cities.find(x => x.id === row.dataset.cid);
        if (c) selectCity(c, true);
      });
    });
  }
  citySortEl.addEventListener("change", renderCityList);
  renderCityList();

  // Instant search
  const searchInput = document.getElementById("search-input");
  const searchResults = document.getElementById("search-results");
  const countyIndex = Object.entries(counties).map(([fips, d]) => ({
    fips,
    n: d.n,
    s: d.s,
    q: `${d.n} ${d.s} ${STATE_NAMES[d.s] || ""} ${fips}`.toLowerCase()
  }));

  searchInput.addEventListener("input", () => {
    const q = searchInput.value.trim().toLowerCase();
    if (!q) { searchResults.classList.add("hidden"); return; }

    const cMatches = cities
      .filter(c => `${c.zh} ${c.en} ${c.st} ${STATE_NAMES[c.st] || ""}`.toLowerCase().includes(q))
      .slice(0, 6);
    const fMatches = countyIndex
      .filter(x => x.q.includes(q))
      .slice(0, 10);

    if (!cMatches.length && !fMatches.length) {
      searchResults.innerHTML = `<div class="muted" style="padding:8px 12px;font-size:12px">未找到匹配的城市或县</div>`;
      searchResults.classList.remove("hidden");
      return;
    }

    let html = "";
    for (const c of cMatches) {
      html += `
        <button data-type="city" data-val="${c.id}" class="sr-item">
          <span><span class="sr-tag-city">[城]</span> ${c.zh} (${c.en}, ${c.st})</span>
          <strong class="tabular">${fmtRate(c.rate)}</strong>
        </button>`;
    }
    for (const x of fMatches) {
      html += `
        <button data-type="county" data-val="${x.fips}" class="sr-item">
          <span><span class="sr-tag-county">[县]</span> ${x.n} County, ${x.s}</span>
          <strong class="tabular">${fmtRate(counties[x.fips][currentMetric])}</strong>
        </button>`;
    }
    searchResults.innerHTML = html;
    searchResults.classList.remove("hidden");

    searchResults.querySelectorAll(".sr-item").forEach(btn => {
      btn.addEventListener("click", () => {
        searchResults.classList.add("hidden");
        if (btn.dataset.type === "city") {
          const c = cities.find(x => x.id === btn.dataset.val);
          if (c) { searchInput.value = `${c.zh} (${c.en})`; selectCity(c, true); }
        } else {
          const d = counties[btn.dataset.val];
          if (d) { searchInput.value = `${d.n}, ${d.s}`; selectCounty(btn.dataset.val, true); }
        }
      });
    });
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest("#search-input") && !e.target.closest("#search-results")) {
      searchResults.classList.add("hidden");
    }
  });

  // Export current view as PNG
  document.getElementById("export-png").addEventListener("click", () => {
    const svg = document.getElementById("us-map");
    const clone = svg.cloneNode(true);
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("width", "1950");
    clone.setAttribute("height", "1220");
    const isDark = pageRoot.dataset.theme === "dark";
    const bgCol = isDark ? "#111827" : "#ffffff";
    const styleEl = document.createElementNS(SVG_NS, "style");
    styleEl.textContent = `
      .county-path { stroke: rgba(255,255,255,0.38); stroke-width: 0.4; }
      .state-border { fill: none; stroke: ${isDark ? "rgba(255,255,255,0.45)" : "rgba(15,23,42,0.6)"}; stroke-width: 1; }
      .city-label-bg { fill: ${isDark ? "#1e293b" : "#ffffff"}; fill-opacity: 0.94; stroke: ${isDark ? "#64748b" : "#94a3b8"}; stroke-width: 0.85; }
      .city-label-bg.nyc-pill { fill: ${isDark ? "#450a0a" : "#fef2f2"}; stroke: ${isDark ? "#f87171" : "#ef4444"}; stroke-width: 1.1; }
      .city-label-text { fill: ${isDark ? "#f8fafc" : "#0f172a"}; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", sans-serif; font-weight: 600; }
      .city-label-text.nyc-text { fill: ${isDark ? "#fecaca" : "#991b1b"}; font-weight: 700; }
    `;
    clone.insertBefore(styleEl, clone.firstChild);
    const bgRect = document.createElementNS(SVG_NS, "rect");
    bgRect.setAttribute("width", "975");
    bgRect.setAttribute("height", "610");
    bgRect.setAttribute("fill", bgCol);
    clone.insertBefore(bgRect, clone.children[1]);

    const xml = new XMLSerializer().serializeToString(clone);
    const url = URL.createObjectURL(new Blob([xml], { type: "image/svg+xml;charset=utf-8" }));
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = 1950;
      canvas.height = 1220;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      const a = document.createElement("a");
      a.download = "us_sales_tax_map_2026_view.png";
      a.href = canvas.toDataURL("image/png");
      a.click();
    };
    img.src = url;
  });

  // Init
  applyTransform(false);
  const nyc = cities.find(c => c.id === "nyc");
  if (nyc) selectCity(nyc, false);
})();
