/* 联名档案视图：编辑式时间线 + 左侧索引。 */

const SERVER_LABELS = {
  cn: "国服",
  global_asia: "国际服 Asia",
  global_americas_europe: "国际服 Americas/Europe",
};
const REGION_LABELS = {
  cn: "中国大陆",
  jp: "日本",
  kr: "韩国",
  tw: "中国台湾",
  hk: "香港",
  sea: "东南亚",
  th: "泰国",
  id: "印度尼西亚",
  my: "马来西亚",
  sg: "新加坡",
  us: "美国",
  ca: "加拿大",
  eu: "欧洲",
  br: "巴西",
};
const FORM_LABELS = {
  game: "游戏内",
  web: "网页",
  offline: "线下",
  merch: "商品",
  platform: "平台",
};
const DIRECTION_LABELS = { two_way: "双向", one_way: "单向" };
const STATUS_LABELS = {
  announced: "已公布",
  upcoming: "即将开始",
  live: "进行中",
  ended: "已结束",
  unknown: "时间未知",
};
const CONFIDENCE_LABELS = {
  confirmed: "官方确认",
  community: "社区来源",
  unverified: "未核实",
};
const KIND_LABELS = { event: "活动", concert: "演出" };

const els = {
  heroRange: document.getElementById("hero-range"),
  heroStats: document.getElementById("hero-stats"),
  heroNote: document.getElementById("hero-note"),
  search: document.getElementById("search"),
  filterToggle: document.getElementById("filter-toggle"),
  filterCount: document.getElementById("filter-count"),
  activeFilters: document.getElementById("active-filters"),
  rail: document.getElementById("rail"),
  railInner: document.getElementById("rail-inner"),
  clearFilters: document.getElementById("clear-filters"),
  count: document.getElementById("count"),
  list: document.getElementById("list"),
  forward: document.getElementById("forward"),
  builtAt: document.getElementById("built-at"),
};

const state = {
  items: [],
  all: [],
  forward: [],
  facets: {},
  meta: {},
  active: "",
  serials: new Map(),
  filters: {
    q: "",
    server: "",
    region: "",
    form: "",
    direction: "",
    status: "",
    confidence: "",
  },
};

/* ------------------------------------------------------------ 工具 */

function h(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  Object.entries(props).forEach(([key, value]) => {
    if (value == null || value === false) return;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2), value);
    } else if (value === true) node.setAttribute(key, "");
    else node.setAttribute(key, value);
  });
  (Array.isArray(children) ? children : [children]).forEach((child) => {
    if (child == null || child === false) return;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  });
  return node;
}

function pluginBridge() {
  return window.AstrBotPluginView ?? window.AstrBotPluginPage;
}

function copyText(text) {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).then(
      () => true,
      () => fallbackCopy(text),
    );
  }
  return Promise.resolve(fallbackCopy(text));
}

function fallbackCopy(text) {
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch (error) {
    return false;
  }
}

function formatNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return number.toLocaleString("zh-CN");
}

function compactDate(value) {
  if (!value) return "";
  const date = String(value);
  if (date.length === 7) return `${Number(date.slice(5, 7))} 月`;
  const month = date.slice(5, 7);
  const day = date.slice(8, 10);
  const time = date.length >= 16 ? ` ${date.slice(11, 16)}` : "";
  return `${Number(month)}.${day}${time}`;
}

function dateLine(item) {
  if (!item.start_at) return { start: "未定", end: "" };
  if (item.date_precision === "month") {
    return { start: compactDate(item.start_at), end: "整月" };
  }
  const start = compactDate(item.start_at);
  if (!item.end_at) return { start, end: "起" };
  return { start, end: `至 ${compactDate(item.end_at)}` };
}

function fullSpan(item) {
  if (!item.start_at) return "日期待定";
  const start = String(item.start_at);
  const end = item.end_at ? String(item.end_at) : "";
  if (item.date_precision === "month") return `${start}（月份）`;
  if (!end) return `${start} 起`;
  return `${start} → ${end}`;
}

function yearKey(item) {
  return item.start_at ? String(item.start_at).slice(0, 4) : "未定";
}

function monthKey(item) {
  if (!item.start_at) return "";
  const value = String(item.start_at);
  return value.length >= 7 ? value.slice(5, 7) : "";
}

function statusChip(item) {
  const status = item.status || "unknown";
  return h("span", {
    class: `chip chip--${status}`,
    text: STATUS_LABELS[status] || status,
  });
}

/* ------------------------------------------------------------ 头部与统计 */

function renderHero() {
  const meta = state.meta || {};
  const regions = (state.facets.regions || []).length;
  const live = state.all.filter((item) => item.status === "live").length;
  const stats = [
    ["联名品牌", formatNumber(meta.collabs)],
    ["落地条目", formatNumber(meta.instances)],
    ["覆盖地区", formatNumber(regions)],
    ["进行中", formatNumber(live)],
  ];
  els.heroStats.replaceChildren(
    ...stats.map(([label, value]) =>
      h("div", {}, [h("dt", { text: label }), h("dd", { text: value })]),
    ),
  );
  els.heroNote.textContent =
    "联名、线下、商品、平台与游戏内活动，按开始时间归档。";
  if (meta.built_at) {
    els.builtAt.textContent = String(meta.built_at).replace("T", " ").slice(0, 16);
  }
  const dated = state.all.filter((item) => item.start_at);
  const undated = state.all.length - dated.length;
  const first = dated.length ? String(dated[dated.length - 1].start_at).slice(0, 7) : "";
  const last = dated.length ? String(dated[0].start_at).slice(0, 7) : "";
  els.heroRange.textContent = dated.length
    ? `${first} — ${last}${undated ? ` · ${undated} 条日期待定` : ""}`
    : "日期待定";
}

/* ------------------------------------------------------------ 左栏索引 */

function railGroup(label, key, entries, options = {}) {
  const { labels = {}, allLabel = "全部" } = options;
  const current = state.filters[key] || "";
  const rows = [];

  const total = entries.reduce((sum, entry) => sum + Number(entry.count || 0), 0);
  rows.push(
    h("li", {}, [
      h(
        "button",
        {
          type: "button",
          class: "rail-row",
          "data-all": "true",
          "aria-pressed": String(!current),
          onclick: () => setFilter(key, ""),
        },
        [
          h("span", { text: allLabel }),
          h("span", { class: "n", text: formatNumber(total) }),
        ],
      ),
    ]),
  );

  entries.forEach((entry) => {
    rows.push(
      h("li", {}, [
        h(
          "button",
          {
            type: "button",
            class: "rail-row",
            "aria-pressed": String(current === entry.name),
            onclick: () => setFilter(key, entry.name),
          },
          [
            h("span", { text: labels[entry.name] || entry.name }),
            h("span", { class: "n", text: formatNumber(entry.count) }),
          ],
        ),
      ]),
    );
  });

  return h("section", { class: "rail-group" }, [
    h("p", { class: "rail-label", text: label }),
    h("ul", { class: "rail-list" }, rows),
  ]);
}

function renderRail() {
  const facets = state.facets || {};
  const statusOrder = ["live", "upcoming", "announced", "ended", "unknown"];
  let statusEntries = (facets.statuses || []).map((item) => ({
    name: item.name,
    count: item.count,
  }));
  if (!statusEntries.length) {
    const statusCounts = new Map();
    state.all.forEach((item) => {
      const status = item.status || "unknown";
      statusCounts.set(status, (statusCounts.get(status) || 0) + 1);
    });
    statusEntries = statusOrder
      .filter((status) => statusCounts.get(status))
      .map((status) => ({ name: status, count: statusCounts.get(status) }));
  }

  const groups = [
    railGroup("状态 / STATUS", "status", statusEntries, { labels: STATUS_LABELS }),
    railGroup("形式 / FORM", "form", facets.forms || [], { labels: FORM_LABELS }),
    railGroup("地区 / REGION", "region", facets.regions || [], {
      labels: REGION_LABELS,
    }),
    railGroup("服务器 / SERVER", "server", facets.servers || [], {
      labels: SERVER_LABELS,
    }),
  ];
  if ((facets.directions || []).length > 1) {
    groups.push(
      railGroup("方向 / DIRECTION", "direction", facets.directions || [], {
        labels: DIRECTION_LABELS,
      }),
    );
  }
  els.railInner.replaceChildren(...groups);
  els.clearFilters.hidden = !hasFilters();
}

/* ------------------------------------------------------------ 筛选状态 */

function hasFilters() {
  return Object.entries(state.filters).some(([key, value]) => key !== "q" && value);
}

function activeFilterChips() {
  const chips = [];
  const push = (key, label) => {
    chips.push(
      h(
        "button",
        {
          type: "button",
          class: "filter-chip",
          onclick: () => setFilter(key, ""),
        },
        [label],
      ),
    );
  };
  if (state.filters.form) {
    push("form", FORM_LABELS[state.filters.form] || state.filters.form);
  }
  if (state.filters.region) {
    push("region", REGION_LABELS[state.filters.region] || state.filters.region);
  }
  if (state.filters.server) {
    push("server", SERVER_LABELS[state.filters.server] || state.filters.server);
  }
  if (state.filters.status) {
    push("status", STATUS_LABELS[state.filters.status] || state.filters.status);
  }
  if (state.filters.direction) {
    push(
      "direction",
      DIRECTION_LABELS[state.filters.direction] || state.filters.direction,
    );
  }
  return chips;
}

function syncFilterUi() {
  const count = Object.entries(state.filters).filter(
    ([key, value]) => key !== "q" && value,
  ).length;
  els.filterCount.textContent = count ? `${count}` : "全部";
  els.activeFilters.replaceChildren(...activeFilterChips());
  els.clearFilters.hidden = !hasFilters();
}

function setFilter(key, value) {
  if ((state.filters[key] || "") === value) return;
  state.filters[key] = value;
  state.active = "";
  syncFilterUi();
  renderRail();
  load();
}

function clearAll() {
  Object.keys(state.filters).forEach((key) => {
    if (key !== "q") state.filters[key] = "";
  });
  state.active = "";
  syncFilterUi();
  renderRail();
  load();
}

/* ------------------------------------------------------------ 列表 */

function serialFor(item) {
  return state.serials.get(item.id) || "C--";
}

function renderRow(item) {
  const span = dateLine(item);
  const meta = [item.server_name, item.region_name]
    .filter(Boolean)
    .join(" · ");

  const row = h("button", {
    type: "button",
    class: "record-row",
    "aria-expanded": "false",
  });

  row.append(
    h("span", { class: "rec-serial", text: serialFor(item) }),
    h("span", { class: "rec-date" }, [
      h("b", { text: span.start }),
      h("i", { text: span.end }),
    ]),
    h("span", { class: "rec-main" }, [
      h("span", { class: "rec-title", text: item.title }),
      h("span", { class: "rec-meta", text: meta }),
    ]),
    h("span", { class: "rec-tags" }, [
      h("span", {
        class: "chip chip--form",
        text: FORM_LABELS[item.form] || item.form,
      }),
      statusChip(item),
    ]),
  );
  return row;
}

function detailNode(item) {
  const aliases = (item.aliases || []).filter(Boolean);
  const facts = [
    ["时间", fullSpan(item)],
    ["时区", item.timezone || "—"],
    ["方向", DIRECTION_LABELS[item.direction] || item.direction || "—"],
    ["可信度", CONFIDENCE_LABELS[item.confidence] || item.confidence || "—"],
  ];
  if (item.rewards) facts.push(["奖励", item.rewards]);

  const dl = h("dl", { class: "detail-facts" });
  facts.forEach(([term, value]) => {
    dl.append(h("dt", { text: term }), h("dd", { text: value }));
  });

  if (item.announcement_url && item.announcement_url !== "-") {
    dl.append(
      h("dt", { text: "公告" }),
      h("dd", {}, [
        h("a", {
          href: item.announcement_url,
          target: "_blank",
          rel: "noreferrer",
          "data-copy-link": item.announcement_url,
          text: "复制链接",
        }),
      ]),
    );
  }

  dl.append(
    h("dt", { text: "来源" }),
    h("dd", {}, [
      item.source_url
        ? h("a", {
            href: item.source_url,
            target: "_blank",
            rel: "noreferrer",
            "data-copy-link": item.source_url,
            text: item.source_name || "复制链接",
          })
        : document.createTextNode(item.source_name || "—"),
    ]),
  );

  return h("div", { class: "record-detail" }, [
    h("div", {}, [
      h("p", { class: "detail-label", text: "备注 / NOTES" }),
      h("p", { class: "detail-notes", text: item.notes || "暂无备注。" }),
      aliases.length
        ? h("p", { class: "detail-aliases" }, [
            h("b", { text: "别名" }),
            document.createTextNode(aliases.join(" / ")),
          ])
        : null,
    ]),
    dl,
  ]);
}

function groupBy(items) {
  const years = new Map();
  items.forEach((item) => {
    const year = yearKey(item);
    const month = monthKey(item);
    if (!years.has(year)) years.set(year, new Map());
    const months = years.get(year);
    if (!months.has(month)) months.set(month, []);
    months.get(month).push(item);
  });
  const order = [...years.keys()].filter((key) => key !== "未定").sort((a, b) => b.localeCompare(a));
  if (years.has("未定")) order.push("未定");
  return order.map((year) => ({
    year,
    months: [...years.get(year).entries()],
  }));
}

function renderList() {
  els.count.textContent = `${state.items.length} 条`;
  els.list.replaceChildren();

  if (!state.items.length) {
    els.list.append(h("p", { class: "empty", text: "没有符合条件的联名，试试清空搜索或筛选。" }));
    return;
  }

  groupBy(state.items).forEach((band) => {
    const head = h("div", { class: "band-head" }, [
      h("span", { class: "band-year", text: band.year }),
      h("span", { class: "band-line" }),
      h("span", {
        class: "band-count",
        text: `${band.months.reduce((sum, [, list]) => sum + list.length, 0)} 条`,
      }),
    ]);
    els.list.append(head);

    band.months.forEach(([month, items]) => {
      if (band.year !== "未定") {
        els.list.append(
          h("div", { class: "month-head" }, [
            h("span", { class: "month-num", text: month || "—" }),
            h("span", { text: "月" }),
            h("span", { class: "month-count", text: `${items.length} 条` }),
          ]),
        );
      }
      items.forEach((item) => {
        const record = h("div", { class: "record", dataset: { id: item.id } });
        const row = renderRow(item);
        const detail = detailNode(item);
        detail.hidden = true;
        row.addEventListener("click", () => toggle(item.id, record, row, detail));
        record.append(row, detail);
        els.list.append(record);
      });
    });
  });
}

function toggle(id, record, row, detail) {
  const open = state.active === id;
  state.active = open ? "" : id;
  document.querySelectorAll(".record").forEach((node) => {
    const isActive = node.dataset.id === state.active;
    node.dataset.open = String(isActive);
    const button = node.querySelector(".record-row");
    const panel = node.querySelector(".record-detail");
    if (button) button.setAttribute("aria-expanded", String(isActive));
    if (panel) panel.hidden = !isActive;
  });
  if (!open) {
    detail.scrollIntoView({
      block: "nearest",
      behavior: prefersReduced() ? "auto" : "smooth",
    });
  }
}

function prefersReduced() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/* ------------------------------------------------------------ 前瞻 */

function renderForward() {
  const items = state.forward || [];
  els.forward.hidden = !items.length;
  if (!items.length) {
    els.forward.replaceChildren();
    return;
  }
  const head = h("div", { class: "forward-head" }, [
    h("span", { class: "band-year", text: "FORWARD / 前瞻" }),
    h("span", { class: "band-line" }),
    h("span", { class: "band-count", text: `${items.length} 条` }),
  ]);

  const list = h("ul", { class: "forward-list" });
  items.forEach((item) => {
    const kind = KIND_LABELS[item.kind] || item.kind || "活动";
    const region = REGION_LABELS[item.region] || item.region || "";
    const when = item.start_at
      ? item.end_at
        ? `${item.start_at} → ${item.end_at}`
        : `${item.start_at} 起`
      : "日期待定";
    const title = item.url
      ? h("a", {
          class: "forward-title",
          href: item.url,
          target: "_blank",
          rel: "noreferrer",
          "data-copy-link": item.url,
          text: item.title,
        })
      : h("span", { class: "forward-title", text: item.title });

    list.append(
      h("li", { class: "forward-item" }, [
        h("span", { class: "forward-kind", text: [kind, region].filter(Boolean).join(" · ") }),
        title,
        h("span", { class: "forward-meta", text: when }),
        item.note ? h("p", { class: "forward-note", text: item.note }) : null,
      ]),
    );
  });

  els.forward.replaceChildren(head, list);
}

/* ------------------------------------------------------------ 数据 */

async function load() {
  const bridge = pluginBridge();
  if (!bridge) {
    els.heroNote.textContent = "bridge 不可用";
    return;
  }
  els.list.setAttribute("aria-busy", "true");
  try {
    const payload = await bridge.apiGet("collabs", {
      q: state.filters.q,
      server: state.filters.server,
      region: state.filters.region,
      form: state.filters.form,
      direction: state.filters.direction,
      status: state.filters.status,
      confidence: state.filters.confidence,
      limit: 300,
    });
    if (!payload.available) {
      els.heroNote.textContent = payload.message || "联名库未安装。";
      els.list.replaceChildren(
        h("p", { class: "empty", text: "把 curated.sqlite3 放到索引目录后重载。" }),
      );
      return;
    }
    state.items = payload.items || [];
    state.forward = payload.forward || [];
    state.meta = payload.meta || {};
    state.facets = payload.facets || {};

    if (!state.all.length && !hasFilters() && !state.filters.q) {
      state.all = state.items.slice();
      state.serials = new Map(
        state.all.map((item, index) => [
          item.id,
          `C-${String(index + 1).padStart(2, "0")}`,
        ]),
      );
      renderHero();
    }
    if (!state.serials.size) {
      state.serials = new Map(
        state.items.map((item, index) => [
          item.id,
          `C-${String(index + 1).padStart(2, "0")}`,
        ]),
      );
    }

    renderRail();
    syncFilterUi();
    renderList();
    renderForward();
  } catch (error) {
    els.heroNote.textContent = "读取联名库失败。";
    els.list.replaceChildren(
      h("p", { class: "empty", text: error?.message || "未知错误" }),
    );
  } finally {
    els.list.removeAttribute("aria-busy");
  }
}

/* ------------------------------------------------------------ 事件 */

let searchTimer = 0;
els.search.addEventListener("input", () => {
  window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => {
    state.filters.q = els.search.value.trim();
    load();
  }, 260);
});
els.search.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  window.clearTimeout(searchTimer);
  state.filters.q = els.search.value.trim();
  load();
});

els.filterToggle.addEventListener("click", () => {
  const open = els.rail.classList.toggle("is-open");
  els.filterToggle.setAttribute("aria-expanded", String(open));
});

els.clearFilters.addEventListener("click", clearAll);

document.addEventListener("click", (event) => {
  const link = event.target?.closest?.("a[data-copy-link]");
  if (!link) return;
  event.preventDefault();
  const url = link.dataset.copyLink || "";
  if (!url) return;
  copyText(url).then((ok) => {
    const original = link.textContent;
    link.textContent = ok ? "已复制" : "复制失败";
    link.classList.toggle("is-copied", ok);
    window.setTimeout(() => {
      link.textContent = original;
      link.classList.remove("is-copied");
    }, 1200);
  });
});

/* ------------------------------------------------------------ 启动 */

const THEME_KEY = "efkb.theme";

/* ------------------------------------------------------------ 视图切换 */

const VIEW_TARGETS = ["kb-console", "yunwiki", "collabs"];

function parentPathname() {
  try {
    return String(window.parent.location.pathname || "");
  } catch (error) {
    return "";
  }
}

function viewHref(view) {
  const plugin = "astrbot_plugin_endfield_kb";
  var origin = "";
  try {
    if (window.location.origin && window.location.origin !== "null") {
      origin = window.location.origin;
    }
  } catch (error) {
    origin = "";
  }
  try {
    const path = String(window.parent.location.pathname || "");
    const hash = String(window.parent.location.hash || "");
    const route = hash || path;
    const match = route.match(/plugin-(?:view|page)\/([^/]+)\/([^/?#]+)/);
    if (match) {
      return `${origin}/#/plugin-view/${match[1]}/${view}`;
    }
  } catch (error) {
    /* 跨域读不到父页面时用默认路由 */
  }
  return `${origin}/#/plugin-view/${plugin}/${view}`;
}

function noteJumpBlocked() {
  const note = document.querySelector(".brand-drawer-note");
  if (!note) return;
  note.hidden = false;
}

function openView(view) {
  const url = viewHref(view);
  try {
    window.parent.location.href = url;
    return;
  } catch (error) {
    /* 再试顶层窗口 */
  }
  try {
    window.top.location.href = url;
    return;
  } catch (error) {
    /* 最后用 open */
  }
  const opened = window.open(url, "_top");
  if (!opened) noteJumpBlocked();
}

function setupViewNav() {
  const nav = document.querySelector(".view-nav");
  if (!nav) return;
  const path = parentPathname();
  nav.hidden = false;
  nav.querySelectorAll("a[data-view]").forEach((link) => {
    const view = link.dataset.view;
    if (!VIEW_TARGETS.includes(view)) return;
    link.href = viewHref(view);
    if (path.endsWith(`/${view}`)) link.setAttribute("aria-current", "page");
    link.addEventListener("click", (event) => {
      event.preventDefault();
      openView(view);
    });
  });
}

function setupBrandMenu() {
  const menu = document.querySelector(".brand-menu");
  if (!menu) return;
  const trigger = menu.querySelector(".brand-menu-trigger");
  const drawer = menu.querySelector(".brand-drawer");
  if (!trigger || !drawer) return;

  // 抽屉移到 body，避免被头部的层叠上下文或 overflow 影响
  drawer.classList.add("brand-drawer--floating");
  document.body.appendChild(drawer);

  let closeTimer = 0;

  const place = () => {
    const rect = trigger.getBoundingClientRect();
    drawer.style.insetInlineStart = `${Math.max(8, Math.round(rect.left))}px`;
    drawer.style.insetBlockStart = `${Math.round(rect.bottom + 10)}px`;
  };

  const open = () => {
    window.clearTimeout(closeTimer);
    place();
    drawer.dataset.open = "true";
    menu.dataset.open = "true";
    trigger.setAttribute("aria-expanded", "true");
  };

  const close = () => {
    window.clearTimeout(closeTimer);
    drawer.dataset.open = "false";
    menu.dataset.open = "false";
    trigger.setAttribute("aria-expanded", "false");
  };

  const scheduleClose = () => {
    window.clearTimeout(closeTimer);
    closeTimer = window.setTimeout(close, 200);
  };

  menu.addEventListener("mouseenter", open);
  menu.addEventListener("mouseleave", scheduleClose);
  drawer.addEventListener("mouseenter", () => window.clearTimeout(closeTimer));
  drawer.addEventListener("mouseleave", scheduleClose);
  menu.addEventListener("focusin", open);
  menu.addEventListener("focusout", scheduleClose);

  trigger.addEventListener("click", (event) => {
    event.preventDefault();
    if (drawer.dataset.open === "true") close();
    else open();
  });

  document.addEventListener("pointerdown", (event) => {
    if (!menu.contains(event.target) && !drawer.contains(event.target)) close();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
  });
  drawer.addEventListener("click", () => close());
  window.addEventListener("resize", () => {
    if (drawer.dataset.open === "true") place();
  });
}



function applyTheme(mode) {
  document.documentElement.dataset.theme = mode === "dark" ? "dark" : "light";
}

function initTheme() {
  let saved = "";
  try {
    saved = window.localStorage.getItem(THEME_KEY) || "";
  } catch (error) {
    saved = "";
  }
  const current = document.documentElement.dataset.theme;
  if (current === "dark" || current === "light") {
    applyTheme(current);
    return;
  }
  if (saved === "dark" || saved === "light") {
    applyTheme(saved);
    return;
  }
  applyTheme(
    window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
  );
}

function start(attempt = 0) {
  if (attempt === 0) {
    initTheme();
    setupViewNav();
  setupBrandMenu();
  }
  if (pluginBridge()) {
    load();
    return;
  }
  if (attempt >= 40) {
    els.heroNote.textContent = "bridge 不可用";
    return;
  }
  window.setTimeout(() => start(attempt + 1), 50);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => start(), { once: true });
} else {
  start();
}
