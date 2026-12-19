/* YunWiki 页面视图：分类 → 页面列表 → 按 wiki 结构渲染正文。 */

function pluginBridge() {
  return window.AstrBotPluginView ?? window.AstrBotPluginPage;
}

const compact = window.matchMedia("(max-width: 980px)");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const THEME_KEY = "efkb.theme";
const PREFS_KEY = "efkb.yunwiki.prefs";
const READ_SIZE_MIN = 12;
const READ_SIZE_MAX = 20;
const READ_SIZE_DEFAULT = 14.5;

const els = {
  meta: document.getElementById("meta"),
  q: document.getElementById("q"),
  cats: document.getElementById("cats"),
  note: document.getElementById("rail-note"),
  readout: document.getElementById("readout"),
  items: document.getElementById("items"),
  idle: document.getElementById("idle"),
  reader: document.getElementById("reader"),
  readerTitle: document.getElementById("reader-title"),
  readerTags: document.getElementById("reader-tags"),
  readerCategory: document.getElementById("reader-category"),
  readerBack: document.getElementById("reader-back"),
  readerSmaller: document.getElementById("reader-smaller"),
  readerLarger: document.getElementById("reader-larger"),
  readerMax: document.getElementById("reader-max"),
  navToggle: document.getElementById("nav-toggle"),
  navClose: document.getElementById("nav-close"),
  navBackdrop: document.getElementById("nav-backdrop"),
  scroll: document.getElementById("reader-scroll"),
  content: document.getElementById("content"),
};

const state = {
  titles: {},
  category: "",
  query: "",
  items: [],
  facets: [],
  meta: {},
  active: "",
  busy: false,
  history: [],
};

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

function readPrefs() {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    const saved = raw ? JSON.parse(raw) : {};
    return {
      size: Math.min(
        READ_SIZE_MAX,
        Math.max(READ_SIZE_MIN, Number(saved.size) || READ_SIZE_DEFAULT),
      ),
      max: saved.max === true,
    };
  } catch (error) {
    return { size: READ_SIZE_DEFAULT, max: false };
  }
}

function savePrefs() {
  try {
    window.localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({ size: prefs.size, max: prefs.max }),
    );
  } catch (error) {
    /* 隐私模式下忽略 */
  }
}

const prefs = readPrefs();

function applyReaderSize() {
  document.documentElement.style.setProperty("--read-size", `${prefs.size}px`);
}

function setReaderSize(size) {
  prefs.size = Math.min(READ_SIZE_MAX, Math.max(READ_SIZE_MIN, size));
  applyReaderSize();
  savePrefs();
}

function applyReaderMax() {
  const app = document.querySelector(".app");
  if (!app) return;
  app.dataset.max = String(prefs.max);
  if (els.readerMax) {
    els.readerMax.setAttribute("aria-pressed", String(prefs.max));
    els.readerMax.textContent = prefs.max ? "退出专注" : "专注";
    els.readerMax.title = prefs.max ? "退出专注（F）" : "专注阅读（F）";
  }
}

function setReaderMax(on) {
  prefs.max = Boolean(on);
  if (prefs.max) closeNav();
  applyReaderMax();
  savePrefs();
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

function formatNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number.toLocaleString("zh-CN") : "—";
}

/* ------------------------------------------------------------ 顶部与分类 */

function renderMeta() {
  if (!state.meta || !state.meta.pages) {
    els.meta.textContent = "未安装";
    return;
  }
  const pages = Number(state.meta.pages);
  const characters = Number(state.meta.characters);
  const parts = [
    pages ? `${formatNumber(pages)} 页` : "",
    characters ? `${(characters / 10000).toFixed(1)} 万字` : "",
  ].filter(Boolean);
  els.meta.textContent = parts.join(" · ");
}

function renderCats() {
  const total = state.facets.reduce((sum, item) => sum + Number(item.count || 0), 0);
  const rows = [
    h(
      "button",
      {
        type: "button",
        class: "cat",
        "aria-pressed": String(!state.category),
        dataset: { category: "" },
        onclick: () => setCategory(""),
      },
      [h("span", { text: "全部" }), h("span", { class: "n", text: formatNumber(total) })],
    ),
  ];
  state.facets.forEach((item) => {
    rows.push(
      h(
        "button",
        {
          type: "button",
          class: "cat",
          "aria-pressed": String(state.category === item.category),
          dataset: { category: item.category },
          onclick: () => setCategory(item.category),
        },
        [
          h("span", { text: item.category_label }),
          h("span", { class: "n", text: formatNumber(item.count) }),
        ],
      ),
    );
  });
  els.cats.replaceChildren(...rows);
}

function setCategory(category) {
  state.category = category === state.category ? "" : category;
  load();
}

/* ------------------------------------------------------------ 列表 */

function renderItems() {
  els.idle.hidden = Boolean(state.items.length);
  els.items.replaceChildren();
  if (!state.items.length) {
    els.readout.textContent = state.query ? "没有命中" : "0 页";
    if (state.query) {
      els.items.append(
        h("li", { class: "empty", text: "没有匹配的页面，换个词试试。" }),
      );
    }
    return;
  }
  els.readout.textContent = state.query
    ? `${state.items.length} 条命中`
    : `${state.items.length} 页`;

  state.items.forEach((item) => {
    const li = h("li", {
      class: "item",
      dataset: { slug: item.slug, active: String(item.slug === state.active) },
    });
    const metaBits = [item.category_label, `${formatNumber(item.chars)} 字`];
    if (item.snippet) metaBits.push(item.snippet);
    li.append(
      h(
        "button",
        { type: "button", onclick: () => selectPage(item.slug) },
        [
          h("span", { class: "item-title", text: item.title }),
          h("span", {
            class: "item-meta",
            text: [item.category_label, `${formatNumber(item.chars)} 字`].join(" · "),
          }),
        ],
      ),
    );
    markMatches(li);
    els.items.append(li);
  });
}

/* ------------------------------------------------------------ 正文 */

function renderBlocks(blocks) {
  const frag = document.createDocumentFragment();
  const headings = [];
  let headingIndex = 0;

  blocks.forEach((block) => {
    if (block.type === "heading") {
      const level = block.level >= 3 ? "h3" : "h2";
      const id = `sec-${++headingIndex}`;
      headings.push({ id, level, text: block.text });
      frag.append(h(level, { id }, inlineText(block.text)));
      return;
    }
    if (block.type === "para") {
      block.text.split("\n").forEach((line) => {
        if (line.trim()) frag.append(h("p", {}, inlineText(line.trim())));
      });
      return;
    }
    if (block.type === "list") {
      const list = h(block.ordered ? "ol" : "ul");
      block.items.forEach((item) => list.append(h("li", {}, inlineText(item))));
      frag.append(list);
      return;
    }
    if (block.type === "infobox") {
      const dl = h("dl", { class: "infobox" });
      block.fields.forEach(([key, value]) => {
        dl.append(h("dt", { text: key }), h("dd", {}, inlineText(value)));
      });
      frag.append(dl);
      return;
    }
    if (block.type === "table") {
      frag.append(renderTable(block));
    }
  });
  return { frag, headings };
}

const NUMERIC_RE = /^[\d\s.,×x×+\-—%:：/()（）]+$/;

function cellClass(text, numeric = false) {
  if (numeric) return "num";
  const value = String(text || "").trim();
  return value && value.length <= 14 ? "wide" : "";
}

function numericColumns(block, columns) {
  return Array.from({ length: columns }, (_, index) => {
    const values = block.rows
      .filter((row) => !("caption" in row))
      .map((row) => String(row[String(index)] ?? "").trim())
      .filter(Boolean);
    return (
      values.length > 0 &&
      values.every(
        (value) => value.length <= 14 && NUMERIC_RE.test(value),
      )
    );
  });
}

const WIKILINK_RE = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;

function normalizeTitle(value) {
  return String(value || "").replace(/\s+/g, "");
}

function plainText(value) {
  WIKILINK_RE.lastIndex = 0;
  return String(value ?? "").replace(
    WIKILINK_RE,
    (_match, target, label) => String(label || target).trim(),
  );
}

function buildToc(headings) {
  if (headings.length < 2) return null;
  const list = h("ol", { class: "toc-list" });
  headings.forEach((heading) => {
    const link = h("a", {
      href: `#${heading.id}`,
      text: plainText(heading.text),
    });
    link.addEventListener("click", (event) => {
      event.preventDefault();
      const target = document.getElementById(heading.id);
      if (target) {
        target.scrollIntoView({
          behavior: reducedMotion.matches ? "auto" : "smooth",
          block: "start",
        });
      }
    });
    list.append(
      h("li", { class: `toc-item toc-level-${heading.level}` }, [link]),
    );
  });
  return h("details", { class: "toc", open: true }, [
    h("summary", { text: "本页目录" }),
    list,
  ]);
}

function wikiLink(target, label) {
  const key = normalizeTitle(target);
  const slug = state.titles[key];
  const text = (label || target).trim();
  if (!slug) {
    return h("span", { class: "wikilink wikilink--missing", text });
  }
  return h(
    "button",
    {
      type: "button",
      class: "wikilink",
      title: target,
      onclick: (event) => {
        event.preventDefault();
        event.stopPropagation();
        selectPage(slug);
      },
    },
    [text],
  );
}

function inlineText(value) {
  const text = String(value ?? "");
  const nodes = [];
  let last = 0;
  WIKILINK_RE.lastIndex = 0;
  let match;
  while ((match = WIKILINK_RE.exec(text))) {
    if (match.index > last) {
      nodes.push(document.createTextNode(text.slice(last, match.index)));
    }
    nodes.push(wikiLink(match[1], match[2]));
    last = match.index + match[0].length;
  }
  if (last < text.length) nodes.push(document.createTextNode(text.slice(last)));
  return nodes;
}

function renderTable(block) {
  const columns = Math.max(
    block.headers.length,
    ...block.rows.map((row) => ("caption" in row ? 1 : Object.keys(row).length)),
  );
  const numeric = numericColumns(block, columns);
  const table = h("table", { class: "wiki" });
  if (block.caption) table.append(h("caption", { text: block.caption }));
  if (block.headers.length) {
    const thead = h("thead");
    const tr = h("tr");
    block.headers.forEach((cell, index) =>
      tr.append(
        h("th", { class: cellClass(cell, numeric[index]), text: cell }),
      ),
    );
    thead.append(tr);
    table.append(thead);
  }
  const tbody = h("tbody");
  block.rows.forEach((row) => {
    if ("caption" in row) {
      const tr = h("tr", { class: "section" });
      tr.append(h("td", { colspan: String(columns) }, inlineText(row.caption)));
      tbody.append(tr);
      return;
    }
    const tr = h("tr");
    const cells = Object.keys(row)
      .sort((a, b) => Number(a) - Number(b))
      .map((key) => row[key]);
    for (let index = 0; index < Math.max(cells.length, 1); index += 1) {
      const value = cells[index] ?? "";
      tr.append(
        h("td", { class: cellClass(value, numeric[index]) }, inlineText(value)),
      );
    }
    tbody.append(tr);
  });
  table.append(tbody);
  return h("div", { class: "table-wrap" }, [table]);
}

async function selectPage(slug, { open = true, pushHistory = true } = {}) {
  if (state.busy) return;
  const previous = state.active;
  state.busy = true;
  state.active = slug;
  [...els.items.children].forEach((li) => {
    li.dataset.active = String(li.dataset.slug === slug);
  });
  try {
    const payload = await pluginBridge().apiGet("yunwiki_page", { slug });
    const item = payload.item;
    els.readerTitle.textContent = item.title;
    els.readerCategory.textContent = item.category_label || "页面";
    els.readerTags.replaceChildren(
      h("span", { text: `${formatNumber(item.chars)} 字` }),
      ...(item.updated_at ? [h("span", { text: item.updated_at })] : []),
    );
    const { frag, headings } = renderBlocks(item.blocks || []);
    const body = document.createDocumentFragment();
    const toc = buildToc(headings);
    if (toc) body.append(toc);
    body.append(frag);
    els.content.replaceChildren(body);
    markMatches(els.content);
    els.scroll.scrollTop = 0;
    animateReaderIn();
    document.title = `${item.title} · 终末地 YunWiki`;
    if (pushHistory && previous && previous !== slug) {
      state.history.push(previous);
      updateBackButton();
    }
    if (open && compact.matches) closeNav();
  } catch (error) {
    els.content.replaceChildren(
      h("p", { class: "reader-empty", text: error?.message || "读取失败" }),
    );
  } finally {
    state.busy = false;
  }
}

function animateReaderIn() {
  if (reducedMotion.matches) return;
  const reader = document.querySelector(".reader-inner");
  if (!reader) return;
  reader.classList.remove("is-entering");
  void reader.offsetWidth;
  reader.classList.add("is-entering");
}

function updateBackButton() {
  if (!els.readerBack) return;
  els.readerBack.hidden = state.history.length === 0;
}

function goBack() {
  if (state.busy) return;
  const slug = state.history.pop();
  updateBackButton();
  if (!slug) return;
  selectPage(slug, { open: true, pushHistory: false });
}

function setNav(open) {
  const app = document.querySelector(".app");
  if (!app) return;
  app.dataset.nav = String(open);
  if (els.navToggle) {
    els.navToggle.setAttribute("aria-expanded", String(open));
  }
  if (els.navBackdrop) els.navBackdrop.hidden = !open;
}

function openNav() {
  setNav(true);
}

function closeNav() {
  setNav(false);
}


/* ------------------------------------------------------------ 命中高亮 */

function queryTerms() {
  return state.query
    .split(/\s+/)
    .map((term) => term.trim())
    .filter(Boolean);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function markMatches(root) {
  const terms = queryTerms();
  if (!terms.length || !root) return;
  const pattern = new RegExp(`(${terms.map(escapeRegExp).join("|")})`, "gi");
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  nodes.forEach((node) => {
    const text = node.nodeValue || "";
    pattern.lastIndex = 0;
    if (!pattern.test(text)) return;
    pattern.lastIndex = 0;
    const parts = text.split(pattern);
    const fragment = document.createDocumentFragment();
    parts.forEach((part, index) => {
      if (!part) return;
      if (index % 2 === 1) {
        fragment.appendChild(h("mark", { class: "hit", text: part }));
      } else {
        fragment.appendChild(document.createTextNode(part));
      }
    });
    node.replaceWith(fragment);
  });
}

/* ------------------------------------------------------------ 数据 */

async function load() {
  const bridge = pluginBridge();
  if (!bridge) {
    els.meta.textContent = "bridge 不可用";
    els.readout.textContent = "bridge 不可用";
    return;
  }
  els.readout.textContent = "读取中…";
  try {
    const payload = await bridge.apiGet("yunwiki", {
      q: state.query,
      category: state.category,
      limit: 500,
    });
    if (!payload.available) {
      els.meta.textContent = "未安装";
      els.note.hidden = false;
      els.note.textContent =
        payload.message || "YunWiki 库未安装，请把 yunwiki.sqlite3 放到索引目录。";
      els.items.replaceChildren();
      els.idle.hidden = true;
      return;
    }
    els.note.hidden = true;
    els.note.textContent = "";
    state.meta = payload.meta || {};
    state.titles = payload.titles || {};
    state.facets = payload.facets || [];
    state.items = payload.items || [];
    renderMeta();
    renderCats();
    renderItems();
    if (!state.active && state.items.length) {
      selectPage(state.items[0].slug, { open: false, pushHistory: false });
    }
  } catch (error) {
    els.readout.textContent = "读取失败";
    els.items.replaceChildren(
      h("li", { class: "empty", text: error?.message || "未知错误" }),
    );
  }
}

/* ------------------------------------------------------------ 事件 */

let searchTimer = 0;
els.q.addEventListener("input", () => {
  window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => {
    state.query = els.q.value.trim();
    state.active = "";
    load();
  }, 240);
});

els.q.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  window.clearTimeout(searchTimer);
  state.query = els.q.value.trim();
  state.active = "";
  load();
});

els.readerSmaller.addEventListener("click", () => setReaderSize(prefs.size - 1));
els.readerLarger.addEventListener("click", () => setReaderSize(prefs.size + 1));
els.readerMax.addEventListener("click", () => setReaderMax(!prefs.max));
els.readerBack.addEventListener("click", goBack);

els.navToggle.addEventListener("click", () => {
  const app = document.querySelector(".app");
  if (!app) return;
  if (app.dataset.nav === "true") closeNav();
  else openNav();
});
els.navClose.addEventListener("click", closeNav);
els.navBackdrop.addEventListener("click", closeNav);

compact.addEventListener("change", (event) => {
  if (!event.matches) closeNav();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "/" && document.activeElement !== els.q) {
    event.preventDefault();
    if (compact.matches) openNav();
    els.q.focus();
  }
  if (event.key === "Escape") {
    const app = document.querySelector(".app");
    if (app?.dataset.nav === "true") {
      closeNav();
      return;
    }
    if (prefs.max) {
      setReaderMax(false);
      return;
    }
  }
  const typing =
    event.target instanceof HTMLInputElement ||
    event.target instanceof HTMLTextAreaElement ||
    event.target instanceof HTMLSelectElement ||
    event.target?.isContentEditable;
  if (typing || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === "f" || event.key === "F") {
    event.preventDefault();
    setReaderMax(!prefs.max);
  } else if (event.key === "+" || event.key === "=") {
    event.preventDefault();
    setReaderSize(prefs.size + 1);
  } else if (event.key === "-" || event.key === "_") {
    event.preventDefault();
    setReaderSize(prefs.size - 1);
  }
});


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



function start(attempt = 0) {
  initTheme();
  applyReaderSize();
  applyReaderMax();
  setupViewNav();
  setupBrandMenu();
  closeNav();
  if (pluginBridge()) {
    load();
    return;
  }
  if (attempt >= 40) {
    els.meta.textContent = "bridge 不可用";
    return;
  }
  window.setTimeout(() => start(attempt + 1), 50);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => start(), { once: true });
} else {
  start();
}
