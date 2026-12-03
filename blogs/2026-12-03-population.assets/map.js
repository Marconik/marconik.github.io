"use strict";

const byId = id => document.getElementById(id);
const number = new Intl.NumberFormat("zh-CN");
const decimal = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat("zh-CN", {
  style: "percent", maximumFractionDigits: 1, signDisplay: "exceptZero"
});
const blue = ["#e5f3fa", "#c1e4f4", "#8dc9e9", "#4d9ccd", "#226b9d", "#12426a"];
const metrics = {
  population: {
    title: "人口总数", unit: "人", value: d => d.p25, format: value => number.format(value),
    cuts: [10000, 50000, 100000, 500000, 1000000], colors: blue,
    labels: ["< 1 万", "1 万–5 万", "5 万–10 万", "10 万–50 万", "50 万–100 万", "≥ 100 万"]
  },
  density: {
    title: "人口密度", unit: "人/km²", value: d => d.p25 * 1e6 / d.land, format: value => decimal.format(value),
    cuts: [5, 20, 50, 100, 500], colors: blue,
    labels: ["< 5", "5–20", "20–50", "50–100", "100–500", "≥ 500"]
  },
  change: {
    title: "五年增减", unit: "", value: d => (d.p25 - d.p20) / d.p20 * 100,
    format: value => percent.format(value / 100),
    cuts: [-10, -3, -0.5, 0.5, 3, 10],
    colors: ["#8d2747", "#c55871", "#efb3bc", "#e8edf1", "#a2ddd1", "#4aae9b", "#117766"],
    labels: ["< −10%", "−10%–−3%", "−3%–−0.5%", "−0.5%–+0.5%", "+0.5%–+3%", "+3%–+10%", "≥ +10%"]
  }
};
const STATE_ZH = {
  AL: "阿拉巴马", AK: "阿拉斯加", AZ: "亚利桑那", AR: "阿肯色", CA: "加利福尼亚 加州",
  CO: "科罗拉多", CT: "康涅狄格", DE: "特拉华", DC: "华盛顿特区", FL: "佛罗里达 佛州",
  GA: "佐治亚", HI: "夏威夷", ID: "爱达荷", IL: "伊利诺伊", IN: "印第安纳",
  IA: "艾奥瓦", KS: "堪萨斯", KY: "肯塔基", LA: "路易斯安那", ME: "缅因",
  MD: "马里兰", MA: "马萨诸塞", MI: "密歇根", MN: "明尼苏达", MS: "密西西比",
  MO: "密苏里", MT: "蒙大拿", NE: "内布拉斯加", NV: "内华达", NH: "新罕布什尔",
  NJ: "新泽西", NM: "新墨西哥", NY: "纽约", NC: "北卡罗来纳", ND: "北达科他",
  OH: "俄亥俄", OK: "俄克拉荷马", OR: "俄勒冈", PA: "宾夕法尼亚", RI: "罗得岛",
  SC: "南卡罗来纳", SD: "南达科他", TN: "田纳西", TX: "得克萨斯 德克萨斯 得州 德州",
  UT: "犹他", VT: "佛蒙特", VA: "弗吉尼亚", WA: "华盛顿州", WV: "西弗吉尼亚",
  WI: "威斯康星", WY: "怀俄明"
};

const svgNS = "http://www.w3.org/2000/svg";
const width = 975;
const height = 610;
const viewport = byId("map-viewport");
const svg = byId("us-map");
const mapRoot = byId("map-root");
const tooltip = byId("tooltip");
const searchInput = byId("search-input");
const searchResults = byId("search-results");
let scale = 1;
let panX = 0;
let panY = 0;
let drag = null;
let showLabels = true;
let activeMetric = "population";
let selected = null;
const countyPaths = new Map();
const cityMarkers = new Map();
const stateNames = new Map();
const active = () => metrics[activeMetric];

function html(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function svgElement(tag, attrs) {
  const element = document.createElementNS(svgNS, tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  return element;
}

function formatted(metric, record, withUnit = false) {
  const value = metric.format(metric.value(record));
  return withUnit && metric.unit ? value + " " + metric.unit : value;
}

function colorFor(metric, record) {
  const value = metric.value(record);
  const index = metric.cuts.findIndex(cutoff => value < cutoff);
  return metric.colors[index < 0 ? metric.colors.length - 1 : index];
}

function fullName(record) {
  return record.en ? record.name + " · " + record.en : record.name + ", " + record.state;
}

function select(record, move = false) {
  if (selected) selected.element.classList.remove("selected");
  const element = record.en ? cityMarkers.get(record.id).group : countyPaths.get(record.id);
  element.classList.add("selected");
  if (!record.en) element.parentNode.append(element);
  selected = { record, element };
  renderDetails();
  updateCityLabels();
  if (move) {
    if (record.en) {
      zoomTo(...record.point, 5.5);
    } else {
      const box = element.getBBox();
      zoomTo(box.x + box.width / 2, box.y + box.height / 2,
        Math.min(10, Math.max(2.5, 165 / Math.max(box.width, box.height, 10))));
    }
  }
}

function renderDetails() {
  if (!selected) return;
  const { record } = selected;
  const metric = active();
  byId("detail-badge").textContent = record.en ? "重点地点" : "县级行政区";
  byId("detail-title").textContent = fullName(record);
  byId("detail-sub").textContent =
    [record.official, stateNames.get(record.state), "FIPS " + record.id].filter(Boolean).join(" · ");
  byId("detail-value").textContent = formatted(metric, record);
  byId("detail-metric").textContent = [metric.title, metric.unit].filter(Boolean).join(" · ");
  const fields = [
    ["2020 年人口", number.format(record.p20) + " 人"],
    ["2025 年人口", number.format(record.p25) + " 人"],
    ["陆地面积", decimal.format(record.land / 1e6) + " km²"],
    ["人口密度", formatted(metrics.density, record, true)],
    ["五年人口变化", formatted(metrics.change, record)]
  ];
  byId("detail-numbers").replaceChildren(...fields.flatMap(([label, value]) => [
    html("dt", "", label), html("dd", "tabular", value)
  ]));
}

function renderLegend() {
  const metric = active();
  const title = html("strong", "muted", metric.title + (metric.unit ? "（" + metric.unit + "）" : ""));
  const items = metric.labels.map((label, i) => {
    const item = html("span", "legend-item");
    const swatch = html("span", "swatch");
    swatch.style.background = metric.colors[i];
    item.append(swatch, label);
    return item;
  });
  byId("legend").replaceChildren(title, ...items);
}

function renderRanking(cities) {
  const direction = byId("city-sort").value === "asc" ? 1 : -1;
  const metric = active();
  const ordered = [...cities].sort((a, b) =>
    (metric.value(a) - metric.value(b)) * direction || a.en.localeCompare(b.en));
  byId("ranking-title").textContent = "重点地点 · " + metric.title;
  byId("city-list").replaceChildren(...ordered.map((city, i) => {
    const row = html("button", "city-row");
    row.type = "button";
    const left = html("span", "city-row-left");
    const swatch = html("span", "dot-swatch");
    swatch.style.background = colorFor(metric, city);
    const name = html("span", "city-name", city.name + " ");
    name.append(html("span", "city-st", city.state));
    left.append(html("span", "city-rank", i + 1), swatch, name);
    row.append(left, html("span", "city-rate tabular", formatted(metric, city, true)));
    row.addEventListener("click", () => select(city, true));
    return row;
  }));
}

function moveTooltip(event) {
  if (tooltip.hidden) return;
  const box = viewport.getBoundingClientRect();
  const dx = event.clientX - box.left;
  const dy = event.clientY - box.top;
  const left = dx + tooltip.offsetWidth + 14 > box.width ? dx - tooltip.offsetWidth - 12 : dx + 12;
  const top = dy + tooltip.offsetHeight + 14 > box.height ? dy - tooltip.offsetHeight - 12 : dy + 12;
  tooltip.style.left = Math.max(6, left) + "px";
  tooltip.style.top = Math.max(6, top) + "px";
}

function attachFeature(element, record) {
  element.addEventListener("pointerenter", event => {
    if (drag?.active || event.pointerType === "touch") return;
    const metric = active();
    tooltip.replaceChildren(html("strong", "", fullName(record)),
      html("div", "tabular", metric.title + " · " + formatted(metric, record, true)));
    tooltip.hidden = false;
    moveTooltip(event);
  });
  element.addEventListener("pointermove", moveTooltip);
  element.addEventListener("pointerleave", () => { tooltip.hidden = true; });
  element.addEventListener("click", () => select(record));
}

function updateCityLabels() {
  for (const { record, group, label } of cityMarkers.values()) {
    group.setAttribute("transform",
      "translate(" + record.point.join(",") + ") scale(" + (1 / scale).toFixed(4) + ")");
    label.style.display = showLabels && (record.major || scale >= 2.2 || selected?.record === record) ? "" : "none";
  }
}

function applyTransform() {
  panX = Math.min(50, Math.max(width * (1 - scale) - 50, panX));
  panY = Math.min(50, Math.max(height * (1 - scale) - 50, panY));
  mapRoot.setAttribute("transform",
    "translate(" + panX.toFixed(2) + "," + panY.toFixed(2) + ") scale(" + scale.toFixed(4) + ")");
  updateCityLabels();
}

function zoomTo(x, y, target) {
  scale = Math.min(14, Math.max(1, target));
  panX = width / 2 - x * scale;
  panY = height / 2 - y * scale;
  tooltip.hidden = true;
  applyTransform();
}

function mapPoint(event) {
  return new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse());
}

function bindMap(cities) {
  viewport.addEventListener("wheel", event => {
    if (event.target.closest("button")) return;
    event.preventDefault();
    const anchor = mapPoint(event);
    const next = Math.min(14, Math.max(1, scale * (event.deltaY < 0 ? 1.25 : 0.8)));
    const ratio = next / scale;
    panX = anchor.x - (anchor.x - panX) * ratio;
    panY = anchor.y - (anchor.y - panY) * ratio;
    scale = next;
    tooltip.hidden = true;
    applyTransform();
  }, { passive: false });
  viewport.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0 || event.target.closest("button")) return;
    drag = { id: event.pointerId, screenX: event.clientX, screenY: event.clientY,
      point: mapPoint(event), panX, panY, active: false };
  });
  viewport.addEventListener("pointermove", event => {
    if (drag?.id !== event.pointerId) return;
    if (!drag.active) {
      if (Math.hypot(event.clientX - drag.screenX, event.clientY - drag.screenY) < 5) return;
      viewport.setPointerCapture(event.pointerId);
      drag.active = true;
      tooltip.hidden = true;
    }
    const point = mapPoint(event);
    panX = drag.panX + point.x - drag.point.x;
    panY = drag.panY + point.y - drag.point.y;
    applyTransform();
  });
  function endDrag(event) {
    if (drag?.id === event.pointerId) drag = null;
  }
  viewport.addEventListener("pointerup", endDrag);
  viewport.addEventListener("pointercancel", endDrag);
  viewport.addEventListener("pointerleave", event => { if (!drag?.active) endDrag(event); });
  viewport.addEventListener("lostpointercapture", event => {
    if (event.target === viewport) endDrag(event);
  });
  byId("zoom-in").addEventListener("click", () =>
    zoomTo((width / 2 - panX) / scale, (height / 2 - panY) / scale, scale * 1.5));
  byId("zoom-out").addEventListener("click", () =>
    zoomTo((width / 2 - panX) / scale, (height / 2 - panY) / scale, scale / 1.5));
  byId("zoom-reset").addEventListener("click", () => zoomTo(width / 2, height / 2, 1));

  const byPlace = new Map(cities.map(city => [city.id, city]));
  const presets = {
    us: [width / 2, height / 2, 1],
    nyc: [...byPlace.get("3651000").point, 6],
    ca: [...byPlace.get("0667000").point, 2.8],
    chi: [...byPlace.get("1714000").point, 4],
    pnw: [...byPlace.get("5363000").point, 3],
    south: [...byPlace.get("4748000").point, 2.6],
    ne: [...byPlace.get("2507000").point, 3.5]
  };
  document.querySelectorAll("[data-preset]").forEach(button =>
    button.addEventListener("click", () => zoomTo(...presets[button.dataset.preset])));
  byId("toggle-labels").addEventListener("click", event => {
    showLabels = !showLabels;
    event.currentTarget.textContent = showLabels ? "隐藏城市标注" : "显示城市标注";
    event.currentTarget.setAttribute("aria-pressed", String(showLabels));
    updateCityLabels();
  });
}

function bindSearch(records) {
  const normalize = value => value.toLowerCase().replace(/[,.]/g, " ").replace(/\s+/g, " ").trim();
  const indexed = records.map(record => {
    const name = normalize([record.name, record.en, record.official].filter(Boolean).join(" "));
    const state = normalize([record.state, stateNames.get(record.state), STATE_ZH[record.state]].join(" "));
    return { record, name, state, text: name + " " + state + " " + record.id };
  });

  function hideResults() { searchResults.hidden = true; }
  function render() {
    const query = normalize(searchInput.value);
    if (!query) { hideResults(); return; }
    const stateOnly = /^[a-z]{2}$/.test(query) && stateNames.has(query.toUpperCase());
    const idOnly = /^\d{5}(\d{2})?$/.test(query);
    const tokens = query.split(" ");
    const matches = indexed.filter(item => {
      if (stateOnly) return item.record.state.toLowerCase() === query;
      if (idOnly) return item.record.id === query;
      return tokens.every(token => item.text.includes(token));
    }).sort((a, b) =>
      Number(b.name.startsWith(query)) - Number(a.name.startsWith(query)) ||
      Number(Boolean(b.record.en)) - Number(Boolean(a.record.en)) ||
      b.record.p25 - a.record.p25);
    const metric = active();
    searchResults.replaceChildren(...matches.slice(0, 14).map(({ record }) => {
      const row = html("button", "sr-item");
      row.type = "button";
      const name = html("span", "", fullName(record));
      row.append(name, html("strong", "tabular", formatted(metric, record, true)));
      row.addEventListener("click", () => {
        searchInput.value = fullName(record);
        hideResults();
        select(record, true);
      });
      return row;
    }));
    if (!matches.length) searchResults.append(html("p", "search-empty", "没有找到匹配的地点。"));
    searchResults.hidden = false;
  }
  searchInput.addEventListener("input", render);
  searchInput.addEventListener("focus", render);
  searchInput.addEventListener("keydown", event => {
    if (event.key === "Escape") hideResults();
    const first = searchResults.hidden ? null : searchResults.querySelector("button");
    if (!first) return;
    if (event.key === "Enter") { event.preventDefault(); first.click(); }
    if (event.key === "ArrowDown") { event.preventDefault(); first.focus(); }
  });
  searchResults.addEventListener("keydown", event => {
    if (event.key === "Escape") { searchInput.focus(); hideResults(); }
  });
  document.addEventListener("click", event => {
    if (!event.target.closest(".search-wrap")) hideResults();
  });
}

async function savePng(full) {
  const metricId = activeMetric;
  const metric = metrics[metricId];
  const clone = svg.cloneNode(true);
  clone.setAttribute("width", width * 2);
  clone.setAttribute("height", height * 2 + 88);
  clone.setAttribute("viewBox", "0 0 " + width + " " + (height + 44));
  const dark = document.documentElement.dataset.theme === "dark";
  const background = dark ? "#111827" : "#ffffff";
  const foreground = dark ? "#f8fafc" : "#0f172a";
  const style = svgElement("style", {});
  style.textContent = [
    "text{font-family:system-ui,sans-serif}",
    ".county-path{stroke:white;stroke-opacity:.4;stroke-width:.32;vector-effect:non-scaling-stroke}",
    ".state-border{fill:none;stroke:" + foreground + ";stroke-opacity:.6;stroke-width:.75;vector-effect:non-scaling-stroke}",
    ".city-label{fill:" + foreground + ";stroke:" + background + ";paint-order:stroke;stroke-width:3;stroke-linejoin:round;font-weight:700}",
    ".city-marker{fill:" + foreground + ";stroke:" + background + ";stroke-width:1.2}"
  ].join("");
  const clip = svgElement("clipPath", { id: "export-map-clip" });
  clip.append(svgElement("rect", { width, height }));
  const map = clone.querySelector("#map-root");
  const clippedMap = svgElement("g", { "clip-path": "url(#export-map-clip)" });
  map.before(clippedMap);
  clippedMap.append(map);
  if (full) {
    map.removeAttribute("transform");
    for (const group of clone.querySelectorAll(".city-dot")) {
      const { record } = cityMarkers.get(group.dataset.cityId);
      group.setAttribute("transform", "translate(" + record.point.join(",") + ")");
      group.querySelector(".city-label").style.display = showLabels && record.major ? "" : "none";
    }
  }
  clone.prepend(style, clip, svgElement("rect", { width, height: height + 44, fill: background }));
  const title = svgElement("text", { x: 18, y: height + 13, fill: foreground, "font-size": 13 });
  title.textContent = "美国各县市人口地图 · " + metric.title + " · Census Vintage 2025";
  clone.append(title);
  const step = (width - 36) / metric.colors.length;
  metric.colors.forEach((color, i) => {
    const x = 18 + step * i;
    const label = svgElement("text", { x: x + 17, y: height + 33, fill: foreground, "font-size": 11 });
    label.textContent = metric.labels[i] + (metric.unit ? " " + metric.unit : "");
    clone.append(svgElement("rect", { x, y: height + 23, width: 12, height: 12, rx: 2, fill: color }), label);
  });
  const source = new Blob([new XMLSerializer().serializeToString(clone)], { type: "image/svg+xml" });
  const imageUrl = URL.createObjectURL(source);
  try {
    const image = new Image();
    image.src = imageUrl;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width * 2;
    canvas.height = (height + 44) * 2;
    canvas.getContext("2d").drawImage(image, 0, 0);
    const png = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    if (!png) throw new Error("PNG encoding failed");
    const downloadUrl = URL.createObjectURL(png);
    const link = html("a");
    link.href = downloadUrl;
    link.download = "us-population-2025-" + metricId + (full ? "-full.png" : "-view.png");
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(downloadUrl), 2000);
  } finally {
    URL.revokeObjectURL(imageUrl);
  }
}

async function initialize() {
  const bytes = Uint8Array.from(atob(window.CENSUS_POPULATION), char => char.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  const { counties, cities, states } = await new Response(stream).json();
  for (const state of states) stateNames.set(state.code, state.name);
  const countyFragment = document.createDocumentFragment();
  for (const county of counties) {
    const path = svgElement("path", { d: county.d, class: "county-path", "fill-rule": "evenodd" });
    path.dataset.fips = county.id;
    countyPaths.set(county.id, path);
    countyFragment.append(path);
    attachFeature(path, county);
  }
  byId("counties-layer").append(countyFragment);
  byId("states-layer").append(...states.map(state =>
    svgElement("path", { d: state.d, class: "state-border" })));
  for (const city of cities) {
    const group = svgElement("g", { class: "city-dot" });
    group.dataset.cityId = city.id;
    const marker = svgElement("circle", { r: city.major ? 3.7 : 2.8, class: "city-marker" });
    const label = svgElement("text", { x: 7, y: 3, "font-size": 10, class: "city-label" });
    label.textContent = city.name;
    group.append(marker, label);
    cityMarkers.set(city.id, { record: city, group, label });
    byId("cities-layer").append(group);
    attachFeature(group, city);
  }

  function refreshMetric() {
    for (const county of counties) countyPaths.get(county.id).setAttribute("fill", colorFor(active(), county));
    renderLegend();
    renderDetails();
    renderRanking(cities);
    tooltip.hidden = true;
  }
  const metricButtons = document.querySelectorAll("[data-metric]");
  metricButtons.forEach(button => button.addEventListener("click", () => {
    activeMetric = button.dataset.metric;
    metricButtons.forEach(item => {
      item.classList.toggle("active", item === button);
      item.setAttribute("aria-pressed", String(item === button));
    });
    refreshMetric();
  }));
  byId("city-sort").addEventListener("change", () => renderRanking(cities));
  bindMap(cities);
  bindSearch([...counties, ...cities]);
  for (const [id, full] of [["export-view", false], ["export-all", true]]) {
    const button = byId(id);
    button.addEventListener("click", async () => {
      const status = byId("export-status");
      button.disabled = true;
      status.textContent = "正在生成 PNG…";
      try {
        await savePng(full);
        status.textContent = "";
      } catch (error) {
        console.error(error);
        status.textContent = "PNG 导出失败，请重试。";
      } finally {
        button.disabled = false;
      }
    });
  }
  select(cities.find(city => city.id === "3651000"));
  refreshMetric();
  byId("loading-banner").hidden = true;
}

initialize().catch(error => {
  console.error(error);
  byId("loading-banner").textContent = "地图数据加载失败，请确认浏览器支持 gzip 解压，再刷新页面。";
});
