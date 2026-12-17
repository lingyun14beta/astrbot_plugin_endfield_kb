/* 终末地档案库视图：三栏控制台，通过 AstrBotPluginView bridge 调用插件后端。 */

const bridge = window.AstrBotPluginView ?? window.AstrBotPluginPage;
const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const compactLayout = window.matchMedia("(max-width: 1080px), (orientation: portrait)");

const PAGE_SIZE = 10;
const PREFS_KEY = "efkb.prefs";
const RECENT_KEY = "efkb.recent";

const SCOPE_ORDER = ["", "story", "archive", "wiki", "character"];
const SCOPE_KINDS = {
  story: ["original_story"],
  archive: ["archive"],
  wiki: ["knowledge", "story_wiki", "reference"],
  character: [
    "character_wiki",
    "character_activity_wiki",
    "character_profile",
    "character_voice",
  ],
};
const SCOPE_LABELS = {
  "": "全部",
  story: "剧情原文",
  archive: "中枢档案",
  wiki: "整理资料",
  character: "角色资料",
};
const CHARACTER_KINDS = [
  ["character_wiki", "角色百科"],
  ["character_activity_wiki", "角色活动"],
  ["character_profile", "角色档案"],
  ["character_voice", "角色语音"],
];
const DOC_KIND_LABELS = {
  dlg: "对话",
  radio: "无线电",
  env: "环境对白",
  sns: "SNS 对话",
  black: "黑屏旁白",
  cutscene: "过场",
  remotecomm: "远程通信",
  wiki: "图鉴",
  text: "短文",
  mail: "邮件",
  task: "任务",
  table_kitestationentrusttaskstable: "任务",
  table_loadingtipstable: "加载提示",
  table_trainingdeathtips: "训练提示",
  responsive: "语音",
  misc: "角色互动",
};
const CONTENT_LABELS = {
  dialogue: "对话",
  radio: "电台",
  environment_talk: "环境对话",
  sns_chat: "SNS",
  black_screen: "黑屏",
  cutscene: "过场",
  remote_comm: "远程通讯",
  archive: "档案",
  knowledge: "知识",
  relationship_catalog: "关系",
};

const els = {
  form: document.getElementById("search-form"),
  input: document.getElementById("q"),
  clear: document.getElementById("q-clear"),
  submit: document.getElementById("submit"),
  readout: document.getElementById("readout"),
  rows: document.getElementById("rows"),
  idle: document.getElementById("idle"),
  examples: document.getElementById("examples"),
  listpane: document.querySelector(".listpane"),
  listwrap: document.querySelector(".listwrap"),
  pager: document.getElementById("pager"),
  pagerPrev: document.getElementById("pager-prev"),
  pagerNext: document.getElementById("pager-next"),
  pagerInput: document.getElementById("pager-input"),
  pagerTotal: document.getElementById("pager-total"),
  scopes: document.getElementById("scopes"),
  facets: document.getElementById("facets"),
  rail: document.getElementById("rail"),
  railToggle: document.getElementById("rail-toggle"),
  railScroll: document.getElementById("rail-scroll"),
  dossier: document.getElementById("dossier"),
  dossierHeading: document.getElementById("dossier-heading"),
  dossierBody: document.getElementById("dossier-body"),
  dossierScroll: document.getElementById("dossier-scroll"),
  dossierProgress: document.getElementById("dossier-progress"),
  dossierClose: document.getElementById("dossier-close"),
  copyBody: document.getElementById("copy-body"),
  readerSmaller: document.getElementById("reader-smaller"),
  readerLarger: document.getElementById("reader-larger"),
  statusIndex: document.getElementById("status-index"),
  paletteOpen: document.getElementById("palette-open"),
  palette: document.getElementById("palette-dialog"),
  paletteInput: document.getElementById("palette-q"),
  paletteList: document.getElementById("palette-list"),
  maintain: document.getElementById("maintain"),
  maintainDialog: document.getElementById("maintain-dialog"),
  optRewrite: document.getElementById("opt-rewrite"),
  optSemantic: document.getElementById("opt-semantic"),
  optLimit: document.getElementById("opt-limit"),
  semanticNote: document.getElementById("semantic-note"),
  factDocs: document.getElementById("fact-docs"),
  factChars: document.getElementById("fact-chars"),
  factRefs: document.getElementById("fact-refs"),
  factSize: document.getElementById("fact-size"),
  factBuilt: document.getElementById("fact-built"),
  factVersion: document.getElementById("fact-version"),
  checkUpdate: document.getElementById("check-update"),
  importIndex: document.getElementById("import-index"),
  updateStatus: document.getElementById("update-status"),
  dialog: document.getElementById("import-dialog"),
  importForm: document.getElementById("import-form"),
  seg: document.querySelector(".seg"),
  tabFile: document.getElementById("tab-file"),
  tabUrl: document.getElementById("tab-url"),
  importFile: document.getElementById("import-file"),
  importUrl: document.getElementById("import-url"),
  importStatus: document.getElementById("import-status"),
  importTrack: document.getElementById("import-track"),
  importSubmit: document.getElementById("import-submit"),
  importClose: document.getElementById("import-close"),
  importCancel: document.getElementById("import-cancel"),
};

const state = {
  busy: false,
  hasIndex: false,
  stats: null,
  semantic: null,
  mode: "idle",
  scope: "",
  query: "",
  hits: [],
  items: [],
  offset: 0,
  active: -1,
  page: 0,
  pages: 1,
  total: 0,
  facets: null,
  kindCounts: {},
  filters: {
    kind: "",
    doc_kind: "",
    content_type: "",
    collection: "",
    character: "",
    activity: "",
  },
  pendingUpdate: null,
  options: { rewrite: false, semantic: false, limit: 30 },
  readerSize: 14,
  paletteIndex: 0,
  paletteRows: [],
};

/* ------------------------------------------------------------ 通用 */

function t(key, fallback) {
  if (bridge?.t) {
    const value = bridge.t(key, fallback);
    return typeof value === "string" && value ? value : fallback;
  }
  return fallback;
}

function formatCount(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return number.toLocaleString("zh-CN");
}

function formatChars(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  if (number >= 10000) return `${(number / 10000).toFixed(1)} 万`;
  return formatCount(number);
}

function formatBytes(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  return `${(bytes / 1048576).toFixed(1)} MiB`;
}

function formatTime(value) {
  if (!value) return "—";
  return String(value).slice(0, 16).replace("T", " ");
}

function formatRelease(value) {
  if (!value) return "PRTS 终末地本地语料";
  const match = /endfield-(\d+\.\d+\.\d+)/.exec(String(value));
  if (match) return match[1];
  return String(value).length > 34 ? `${String(value).slice(0, 34)}…` : String(value);
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isTyping(node) {
  if (!node) return false;
  const tag = node.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    node.isContentEditable === true
  );
}

function loadPrefs() {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (!saved || typeof saved !== "object") return;
    if (["10", "20", "30", "50"].includes(String(saved.limit))) {
      state.options.limit = Number(saved.limit);
    }
    state.options.rewrite = Boolean(saved.rewrite);
    state.readerSize = Math.min(19, Math.max(12, Number(saved.readerSize) || 14));
  } catch (error) {
    /* 忽略损坏的本地设置 */
  }
}

function savePrefs() {
  try {
    window.localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({
        limit: state.options.limit,
        rewrite: state.options.rewrite,
        readerSize: state.readerSize,
      }),
    );
  } catch (error) {
    /* 隐私模式下写入会失败，忽略 */
  }
}

function recentQueries() {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((item) => typeof item === "string") : [];
  } catch (error) {
    return [];
  }
}

function rememberQuery(query) {
  const value = String(query || "").trim();
  if (!value) return;
  const list = [value, ...recentQueries().filter((item) => item !== value)].slice(0, 8);
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch (error) {
    /* 忽略 */
  }
}

/* ------------------------------------------------------------ 索引栏 */

function scopeCount(key) {
  if (!key) {
    return Object.values(state.kindCounts).reduce((sum, value) => sum + value, 0);
  }
  return (SCOPE_KINDS[key] || []).reduce(
    (sum, kind) => sum + (state.kindCounts[kind] || 0),
    0,
  );
}

function renderScopes() {
  els.scopes.replaceChildren();
  SCOPE_ORDER.forEach((key) => {
    const li = document.createElement("li");
    li.className = "rail-scope";
    li.dataset.scope = key;
    li.dataset.active = String(state.mode !== "idle" && state.scope === key);

    const button = document.createElement("button");
    button.type = "button";
    button.className = "rail-scope-btn";
    button.setAttribute("aria-pressed", li.dataset.active);

    const label = document.createElement("span");
    label.textContent = SCOPE_LABELS[key];
    const count = document.createElement("span");
    count.className = "rail-count";
    count.textContent = state.hasIndex ? formatCount(scopeCount(key)) : "—";

    button.append(label, count);
    button.addEventListener("click", () => chooseScope(key));
    li.appendChild(button);
    els.scopes.appendChild(li);
  });
}

function chooseScope(key) {
  if (state.busy) return;
  state.scope = key;
  state.query = "";
  els.input.value = "";
  syncClearButton();
  resetFilters();
  renderScopes();
  closeDossier();
  loadBrowse(1);
}

function resetFilters() {
  state.filters = {
    kind: "",
    doc_kind: "",
    content_type: "",
    collection: "",
    character: "",
    activity: "",
  };
}

function filterActive(key, value) {
  return state.filters[key] === value;
}

function applyFilter(key, value) {
  if (state.busy) return;
  const current = state.filters[key];
  const next = current === value ? "" : value;
  state.filters[key] = next;
  if (key === "kind" && !next) state.filters.activity = "";
  if (key === "character") state.filters.activity = "";
  state.query = "";
  els.input.value = "";
  syncClearButton();
  closeDossier();
  loadBrowse(1);
}

function railGroup(label) {
  const group = document.createElement("section");
  group.className = "rail-group";
  const heading = document.createElement("p");
  heading.className = "rail-group-label";
  heading.textContent = label;
  const list = document.createElement("ul");
  list.className = "rail-group-rows";
  group.append(heading, list);
  return { group, list };
}

function railItem(list, name, count, active, onPick) {
  const li = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "rail-item";
  button.dataset.active = String(active);
  button.setAttribute("aria-pressed", String(active));

  const text = document.createElement("span");
  text.className = "rail-item-name";
  text.textContent = name;
  const number = document.createElement("span");
  number.className = "rail-item-count";
  number.textContent = count === null ? "" : formatCount(count);

  button.append(text, number);
  button.addEventListener("click", onPick);
  li.appendChild(button);
  list.appendChild(li);
  return li;
}

function renderFacets() {
  els.facets.replaceChildren();
  if (!state.facets || state.mode === "idle") return;
  const facets = state.facets;
  const caps = facets.capabilities || {};
  const scope = state.scope;
  const groups = [];

  if (scope === "character") {
    const { group, list } = railGroup("类型");
    railItem(list, "全部角色资料", null, !state.filters.kind, () =>
      applyFilter("kind", ""),
    );
    CHARACTER_KINDS.forEach(([kind, label]) => {
      railItem(
        list,
        label,
        state.kindCounts[kind] || 0,
        filterActive("kind", kind),
        () => applyFilter("kind", kind),
      );
    });
    groups.push(group);
  }

  if (!scope || scope === "story") {
    const useDocKind = Boolean(caps.doc_kind && facets.doc_kinds?.length);
    const items = useDocKind ? facets.doc_kinds : facets.content_types || [];
    if (items.length) {
      const key = useDocKind ? "doc_kind" : "content_type";
      const { group, list } = railGroup("内容形式");
      railItem(list, "全部形式", null, !state.filters[key], () =>
        applyFilter(key, ""),
      );
      items.forEach((item) => {
        const label = useDocKind
          ? DOC_KIND_LABELS[item.name] || item.name
          : CONTENT_LABELS[item.name] || item.name;
        railItem(list, label, item.count, filterActive(key, item.name), () =>
          applyFilter(key, item.name),
        );
      });
      groups.push(group);
    }
  }

  if (!scope || scope === "archive" || scope === "wiki") {
    const items = facets.collections || [];
    if (items.length) {
      const { group, list } = railGroup("集合");
      railItem(list, "全部集合", null, !state.filters.collection, () =>
        applyFilter("collection", ""),
      );
      items.forEach((item) => {
        railItem(
          list,
          item.name,
          item.count,
          filterActive("collection", item.name),
          () => applyFilter("collection", item.name),
        );
      });
      groups.push(group);
    }
  }

  if (!scope || scope === "character") {
    const items = facets.characters || [];
    if (items.length) {
      const { group, list } = railGroup("角色");
      railItem(list, "全部角色", null, !state.filters.character, () =>
        applyFilter("character", ""),
      );
      const holder = document.createElement("li");
      const search = document.createElement("input");
      search.type = "search";
      search.className = "rail-search";
      search.placeholder = "筛选角色名";
      search.setAttribute("aria-label", "筛选角色名");
      holder.appendChild(search);
      list.appendChild(holder);
      const rows = [];
      items.forEach((item) => {
        rows.push(
          railItem(
            list,
            item.name,
            item.count,
            filterActive("character", item.name),
            () => applyFilter("character", item.name),
          ),
        );
      });
      search.addEventListener("input", () => {
        const needle = search.value.trim().toLowerCase();
        rows.forEach((row) => {
          const name = row.textContent.toLowerCase();
          row.hidden = Boolean(needle) && !name.includes(needle);
        });
      });
      groups.push(group);
    }
  }

  if (scope === "character" && state.filters.kind === "character_activity_wiki") {
    const items = facets.activities || [];
    if (items.length) {
      const { group, list } = railGroup("活动");
      railItem(list, "全部活动", null, !state.filters.activity, () =>
        applyFilter("activity", ""),
      );
      items.forEach((item) => {
        railItem(
          list,
          item.name,
          item.count,
          filterActive("activity", item.name),
          () => applyFilter("activity", item.name),
        );
      });
      groups.push(group);
    }
  }

  if (!groups.length) return;
  const reset = document.createElement("button");
  reset.type = "button";
  reset.className = "rail-reset";
  reset.textContent = "清空筛选";
  reset.addEventListener("click", () => {
    if (state.busy) return;
    resetFilters();
    closeDossier();
    loadBrowse(1);
  });
  groups.push(reset);
  groups.forEach((node) => {
    const list = node.querySelector?.(".rail-group-rows");
    if (list) list.dataset.long = String(list.children.length > 10);
  });
  groups.forEach((node) => els.facets.appendChild(node));
}

/* ------------------------------------------------------------ 列表 */

function updateReadout(text) {
  els.readout.textContent = text;
}

function showIdle() {
  els.idle.hidden = false;
  els.rows.replaceChildren();
}

function hideIdle() {
  els.idle.hidden = true;
}

function renderSkeleton() {
  hideIdle();
  els.rows.replaceChildren();
  for (let index = 0; index < 4; index += 1) {
    const row = document.createElement("li");
    row.className = "row-skeleton";
    els.rows.appendChild(row);
  }
}

function pulse() {
  if (prefersReduced || !els.listpane) return;
  els.listpane.classList.remove("is-scanning");
  void els.listpane.offsetWidth;
  els.listpane.classList.add("is-scanning");
  window.setTimeout(() => els.listpane?.classList.remove("is-scanning"), 620);
}

function queryTerms(query) {
  const text = String(query || "");
  const parts = text
    .split(/[\s,，。、；;：:！!？?·\-—…“”"'（）()〔〕【】]+/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 2);
  const terms = new Set(parts);
  const whole = text.trim();
  if (whole.length >= 2 && whole.length <= 24 && !/\s/.test(whole)) {
    terms.add(whole);
  }
  return [...terms].sort((a, b) => b.length - a.length);
}

function countMatches(text, terms) {
  if (!terms.length) return 0;
  let total = 0;
  const haystack = String(text || "").toLowerCase();
  terms.forEach((term) => {
    const needle = term.toLowerCase();
    let at = haystack.indexOf(needle);
    while (at !== -1) {
      total += 1;
      at = haystack.indexOf(needle, at + needle.length);
    }
  });
  return total;
}

function makeSnippet(text, terms) {
  const flat = String(text || "").replace(/\s+/g, " ").trim();
  if (!terms.length) return flat.slice(0, 120);
  let at = -1;
  terms.forEach((term) => {
    const found = flat.indexOf(term);
    if (found !== -1 && (at === -1 || found < at)) at = found;
  });
  if (at === -1) return flat.slice(0, 120);
  const start = Math.max(0, at - 26);
  const end = Math.min(flat.length, start + 128);
  return `${start > 0 ? "…" : ""}${flat.slice(start, end)}${end < flat.length ? "…" : ""}`;
}

function highlightInto(node, text, terms, maxMarks = 6) {
  if (!terms.length) {
    node.textContent = text;
    return;
  }
  const pattern = terms.map(escapeRegExp).join("|");
  let regex;
  try {
    regex = new RegExp(`(${pattern})`, "gi");
  } catch (error) {
    node.textContent = text;
    return;
  }
  let last = 0;
  let marks = 0;
  let match = regex.exec(text);
  while (match) {
    if (match.index > last) {
      node.append(text.slice(last, match.index));
    }
    if (marks >= maxMarks) {
      node.append(text.slice(match.index));
      return;
    }
    const mark = document.createElement("mark");
    mark.textContent = match[0];
    node.append(mark);
    marks += 1;
    last = match.index + match[0].length;
    if (!match[0]) regex.lastIndex += 1;
    match = regex.exec(text);
  }
  if (last < text.length) node.append(text.slice(last));
}

function buildRow(hit, index, terms) {
  const item = document.createElement("li");
  item.className = "row";
  item.dataset.index = String(index);
  item.dataset.active = String(index === state.active);
  item.style.setProperty("--i", String(Math.min(index, 9)));

  const button = document.createElement("button");
  button.type = "button";
  button.className = "row-btn";
  button.setAttribute("aria-current", String(index === state.active));

  const number = document.createElement("span");
  number.className = "row-num";
  number.textContent = String(state.offset + index + 1).padStart(2, "0");

  const main = document.createElement("span");
  main.className = "row-main";

  const head = document.createElement("span");
  head.className = "row-head";

  const badge = document.createElement("span");
  badge.className = "badge";
  badge.dataset.kind = hit.kind;
  badge.textContent = hit.kind_label || "资料";

  const title = document.createElement("span");
  title.className = "row-title";
  title.textContent = hit.title;

  head.append(badge, title);

  if (hit.collection) {
    const coll = document.createElement("span");
    coll.className = "row-coll";
    coll.textContent = hit.collection;
    head.appendChild(coll);
  }

  const snippet = document.createElement("p");
  snippet.className = "row-snippet";
  highlightInto(snippet, makeSnippet(hit.body, terms), terms);

  const tags = document.createElement("span");
  tags.className = "row-tags";
  const bits = [];
  if (hit.doc_kind_label && hit.doc_kind_label !== hit.kind_label) {
    bits.push(hit.doc_kind_label);
  }
  bits.push(`${formatCount(hit.chars)} 字`);
  if (terms.length) {
    const matched = countMatches(hit.body, terms);
    if (matched) bits.push(`命中 ${matched} 处`);
  }
  bits.forEach((text) => {
    const span = document.createElement("span");
    span.textContent = text;
    tags.appendChild(span);
  });

  main.append(head, snippet, tags);
  button.append(number, main);
  button.addEventListener("click", () => selectItem(index, { open: true }));
  item.appendChild(button);
  return item;
}

function renderItems() {
  hideIdle();
  els.rows.replaceChildren();
  const terms = state.mode === "search" ? queryTerms(state.query) : [];
  state.items.forEach((hit, index) => {
    els.rows.appendChild(buildRow(hit, index, terms));
  });
  updatePager();
}

function renderEmpty(title, note) {
  hideIdle();
  els.rows.replaceChildren();
  const box = document.createElement("li");
  box.className = "empty";
  const line = document.createElement("p");
  line.textContent = title;
  box.appendChild(line);
  if (note) {
    const hint = document.createElement("p");
    hint.className = "empty-note";
    hint.textContent = note;
    box.appendChild(hint);
  }
  els.rows.appendChild(box);
  updatePager();
}

function renderError(message) {
  hideIdle();
  els.rows.replaceChildren();
  const box = document.createElement("li");
  box.className = "alert";
  box.setAttribute("role", "alert");
  box.textContent = message;
  els.rows.appendChild(box);
  updatePager();
}

function updatePager() {
  const paged = state.pages > 1;
  els.pager.hidden = !paged;
  if (!paged) return;
  els.pagerInput.value = String(state.page + 1);
  els.pagerInput.max = String(state.pages);
  els.pagerTotal.textContent = `/ ${state.pages}`;
  els.pagerPrev.disabled = state.page <= 0;
  els.pagerNext.disabled = state.page >= state.pages - 1;
}

function updateRowActive() {
  [...els.rows.children].forEach((row) => {
    const index = Number(row.dataset.index);
    const active = Number.isFinite(index) && index === state.active;
    row.dataset.active = String(active);
    const button = row.querySelector(".row-btn");
    if (!button) return;
    button.setAttribute("aria-current", String(active));
  });
}

function selectItem(index, options = {}) {
  const { scroll = false, open = false } = options;
  const hit = state.items[index];
  if (!hit) return;
  state.active = index;
  updateRowActive();
  renderDossier(hit);
  if (scroll) {
    els.rows.children[index]?.scrollIntoView({
      behavior: prefersReduced ? "auto" : "smooth",
      block: "nearest",
    });
  }
  if (open && compactLayout.matches) openDossier();
}

/* ------------------------------------------------------------ 原文 */

const SPEAKER_RE = /^([^\s：:（）()，。、；！？“”'《》]{1,8})[：:][ \t]?(.*)$/;

function parseDialogue(body) {
  const lines = String(body || "")
    .split("\n")
    .map((line) => line.replace(/\s+$/, ""))
    .filter((line) => line.trim() !== "");
  if (lines.length < 2) return null;
  const rows = [];
  let matched = 0;
  lines.forEach((line) => {
    const match = SPEAKER_RE.exec(line);
    if (match) {
      matched += 1;
      rows.push({ name: match[1], text: match[2] });
    } else {
      rows.push({ name: "", text: line, narration: true });
    }
  });
  if (matched / lines.length < 0.55) return null;
  let previous = null;
  rows.forEach((row) => {
    if (row.narration) {
      previous = null;
      return;
    }
    row.repeat = row.name === previous;
    previous = row.name;
  });
  return rows;
}

function renderDossier(hit) {
  els.dossierHeading.replaceChildren();
  els.dossierBody.replaceChildren();

  const heading = document.createElement("h2");
  heading.className = "dossier-title";
  heading.textContent = hit.title;

  const facts = document.createElement("p");
  facts.className = "dossier-facts";
  const bits = [hit.kind_label || "资料"];
  if (hit.collection) bits.push(hit.collection);
  if (hit.doc_kind_label) bits.push(hit.doc_kind_label);
  if (hit.browse) bits.push("浏览");
  else if (hit.semantic) bits.push("语义召回");
  else if (typeof hit.score === "number") bits.push(`BM25 ${hit.score}`);
  bits.push(`${formatCount(hit.chars)} 字`);
  bits.forEach((text) => {
    const span = document.createElement("span");
    span.textContent = text;
    facts.appendChild(span);
  });
  els.dossierHeading.append(heading, facts);

  const terms = state.mode === "search" ? queryTerms(state.query) : [];
  const rows = parseDialogue(hit.body);
  if (rows) {
    const wrap = document.createElement("div");
    wrap.className = "dlg";
    rows.forEach((row) => {
      const line = document.createElement("div");
      line.className = "dlg-row";
      if (row.narration) {
        line.dataset.narration = "true";
        const text = document.createElement("span");
        text.className = "dlg-text";
        highlightInto(text, row.text, terms, 60);
        line.appendChild(text);
      } else {
        const name = document.createElement("span");
        name.className = "dlg-name";
        name.textContent = row.repeat ? "" : row.name;
        const text = document.createElement("span");
        text.className = "dlg-text";
        highlightInto(text, row.text, terms, 60);
        line.append(name, text);
      }
      wrap.appendChild(line);
    });
    els.dossierBody.appendChild(wrap);
  } else {
    const pre = document.createElement("pre");
    pre.className = "plain";
    highlightInto(pre, hit.body, terms, 80);
    els.dossierBody.appendChild(pre);
  }

  const refs = Array.isArray(hit.refs) ? hit.refs : [];
  if (refs.length) {
    const details = document.createElement("details");
    details.className = "refs";
    const summary = document.createElement("summary");
    summary.textContent = `出处 · ${refs.length}`;
    const list = document.createElement("ul");
    refs.forEach((ref) => {
      const li = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = ref;
      button.title = "点击复制出处";
      button.addEventListener("click", () => {
        copyText(ref).then((ok) => {
          if (!ok) return;
          flash(button, "已复制");
        });
      });
      li.appendChild(button);
      list.appendChild(li);
    });
    details.append(summary, list);
    els.dossierBody.appendChild(details);
  }

  els.dossierScroll.scrollTop = 0;
  updateProgress();
  if (!prefersReduced) {
    [els.dossierHeading, els.dossierBody].forEach((node) => {
      node.classList.remove("is-entering");
      void node.offsetWidth;
      node.classList.add("is-entering");
    });
  }
  els.copyBody.hidden = false;
}

function resetDossier() {
  els.dossierHeading.replaceChildren();
  els.dossierBody.replaceChildren();
  const empty = document.createElement("p");
  empty.className = "dossier-empty";
  empty.textContent = t(
    "views.kb-console.detailEmpty",
    "从左侧选择一条，这里显示完整正文与来源信息。",
  );
  els.dossierBody.appendChild(empty);
  els.copyBody.hidden = true;
  updateProgress();
}

function updateProgress() {
  const el = els.dossierScroll;
  if (!el || !els.dossierProgress) return;
  const span = el.scrollHeight - el.clientHeight;
  const ratio = span > 0 ? Math.min(1, Math.max(0, el.scrollTop / span)) : 0;
  els.dossierProgress.style.transform = `scaleX(${ratio})`;
}

function openDossier() {
  els.dossier.dataset.open = "true";
  els.dossierScroll.focus({ preventScroll: true });
}

function closeDossier() {
  if (els.dossier.dataset.open !== "true") return;
  els.dossier.dataset.open = "false";
}

function flash(button, text) {
  if (!button) return;
  const original = button.dataset.label || button.textContent;
  button.dataset.label = original;
  button.textContent = text;
  button.classList.add("is-copied");
  window.setTimeout(() => {
    button.textContent = button.dataset.label || original;
    button.classList.remove("is-copied");
  }, 1200);
}

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (error) {
    /* 回退到 execCommand */
  }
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

/* ------------------------------------------------------------ 数据 */

function setBusy(busy) {
  state.busy = busy;
  els.submit.disabled = busy;
  els.submit.setAttribute("aria-busy", String(busy));
}

function syncClearButton() {
  els.clear.hidden = !els.input.value;
}

async function runSearch(rawQuery) {
  const query = String(rawQuery ?? els.input.value ?? "").trim();
  if (!query || state.busy) {
    els.input.focus();
    return;
  }
  if (query !== els.input.value) els.input.value = query;
  syncClearButton();
  setBusy(true);
  state.mode = "search";
  state.query = query;
  renderScopes();
  updateReadout(t("views.kb-console.searching", "检索中…"));
  renderSkeleton();

  try {
    const payload = await bridge.apiGet("search", {
      q: query,
      k: state.options.limit,
      scope: state.scope,
      rewrite: state.options.rewrite ? 1 : 0,
    });
    state.hits = Array.isArray(payload.hits) ? payload.hits : [];
    if (payload.facets && typeof payload.facets === "object") {
      state.facets = payload.facets;
    }
    if (payload.kind_counts && typeof payload.kind_counts === "object") {
      state.kindCounts = payload.kind_counts;
    }
    state.total = Number(payload.count) || state.hits.length;
    state.pages = Math.max(1, Math.ceil(state.hits.length / PAGE_SIZE));
    state.page = 0;
    state.offset = 0;
    state.items = state.hits.slice(0, PAGE_SIZE);
    state.active = -1;
    resetDossier();
    renderScopes();
    renderFacets();
    pulse();

    const elapsed = Number(payload.elapsed_ms) || 0;
    const rewritten = payload.rewritten ? ` · 改写为 ${payload.used_query}` : "";
    const scopeNote = state.scope ? ` · 仅${SCOPE_LABELS[state.scope]}` : "";
    updateReadout(
      `命中 ${formatCount(state.total)} 条 · ${elapsed} ms${scopeNote}${rewritten}`,
    );

    if (!state.hits.length) {
      renderEmpty(
        t("views.kb-console.noHit", "没有命中。"),
        t(
          "views.kb-console.noHitNote",
          "换更具体的专名或原文片段再试；口语问句可以在「维护」里打开关键词改写。",
        ),
      );
      return;
    }
    renderItems();
    rememberQuery(query);
    selectItem(0);
  } catch (error) {
    updateReadout(t("views.kb-console.failed", "检索失败"));
    renderError(error?.message || "请求失败，请检查插件是否已加载。");
  } finally {
    setBusy(false);
  }
}

async function loadBrowse(page = 1) {
  if (state.busy) return;
  setBusy(true);
  state.mode = "browse";
  state.query = "";
  renderScopes();
  updateReadout("读取索引…");
  renderSkeleton();
  try {
    const payload = await bridge.apiGet("browse", {
      scope: state.scope,
      kind: state.filters.kind,
      doc_kind: state.filters.doc_kind,
      content_type: state.filters.content_type,
      character: state.filters.character,
      activity: state.filters.activity,
      collection: state.filters.collection,
      page,
      page_size: PAGE_SIZE,
    });
    state.facets = payload.facets || null;
    state.kindCounts = payload.kind_counts || state.kindCounts;
    state.page = Math.max(0, (Number(payload.page) || 1) - 1);
    state.pages = Math.max(1, Number(payload.pages) || 1);
    state.total = Number(payload.total) || 0;
    state.offset = state.page * PAGE_SIZE;
    state.items = Array.isArray(payload.items) ? payload.items : [];
    state.active = -1;
    resetDossier();
    renderFacets();

    const context = state.scope ? SCOPE_LABELS[state.scope] : "全部";
    updateReadout(
      `${context} · 共 ${formatCount(state.total)} 条 · 第 ${state.page + 1}/${state.pages} 页`,
    );
    pulse();

    if (!state.items.length) {
      renderEmpty("这个分类下没有条目。", "可以清空筛选条件再试。");
      return;
    }
    renderItems();
    selectItem(0);
  } catch (error) {
    updateReadout("浏览失败");
    renderError(error?.message || "请求失败，请检查插件是否已加载。");
  } finally {
    setBusy(false);
  }
}

async function goPage(delta) {
  if (state.busy) return;
  const target = state.page + delta;
  if (target < 0 || target >= state.pages) return;
  if (state.mode === "browse") {
    await loadBrowse(target + 1);
    return;
  }
  state.page = target;
  state.offset = target * PAGE_SIZE;
  state.items = state.hits.slice(state.offset, state.offset + PAGE_SIZE);
  state.active = -1;
  resetDossier();
  renderItems();
  if (state.items.length) selectItem(0, { scroll: true });
}

async function jumpToPage(value) {
  const page = Math.min(
    Math.max(Number.parseInt(value, 10) || 1, 1),
    Math.max(1, state.pages),
  );
  const target = page - 1;
  if (target === state.page) {
    els.pagerInput.value = String(page);
    return;
  }
  if (state.mode === "browse") {
    await loadBrowse(page);
    return;
  }
  state.page = target;
  state.offset = target * PAGE_SIZE;
  state.items = state.hits.slice(state.offset, state.offset + PAGE_SIZE);
  state.active = -1;
  resetDossier();
  renderItems();
  if (state.items.length) selectItem(0, { scroll: true });
}

async function moveSelection(delta) {
  if (!state.items.length || state.busy) return;
  const next = state.active + delta;
  if (next < 0) {
    if (state.page > 0) {
      await goPage(-1);
      if (state.items.length) selectItem(state.items.length - 1, { scroll: true });
    }
    return;
  }
  if (next >= state.items.length) {
    if (state.page < state.pages - 1) {
      await goPage(1);
      if (state.items.length) selectItem(0, { scroll: true });
    }
    return;
  }
  selectItem(next, { scroll: true });
}

async function loadStats() {
  try {
    const stats = await bridge.apiGet("stats");
    state.stats = stats;
    state.hasIndex = true;
    state.kindCounts = {};
    (stats.kinds || []).forEach((item) => {
      state.kindCounts[item.kind] = Number(item.count) || 0;
    });
    els.factDocs.textContent = formatCount(stats.documents);
    els.factChars.textContent = formatCount(stats.characters);
    els.factRefs.textContent = formatCount(stats.refs);
    els.factSize.textContent = `${stats.size_mb} MB`;
    els.factBuilt.textContent = formatTime(stats.built_at);
    els.factVersion.textContent = stats.index_version || "—";
    renderStatus();
    renderScopes();
  } catch (error) {
    state.hasIndex = false;
    state.stats = null;
    renderStatus();
    renderScopes();
    markNoIndex();
  }
}

function semanticNote() {
  const payload = state.semantic;
  if (!payload) return "状态未知";
  if (payload.building) return "构建中…";
  if (!payload.index) return "尚未构建向量，发送 /zmd向量 构建";
  return `${formatCount(Number(payload.index.count) || 0)} 篇已建`;
}

function renderStatus() {
  if (!state.hasIndex || !state.stats) {
    els.statusIndex.textContent = "尚未安装索引 · 打开「维护」下载或导入";
    return;
  }
  const stats = state.stats;
  const parts = [
    `语料 ${formatRelease(stats.release)}`,
    stats.index_version ? `索引 ${stats.index_version}` : "",
    `${formatCount(stats.documents)} 篇`,
    `${formatChars(stats.characters)} 字`,
    Number(stats.refs) ? `出处 ${formatCount(stats.refs)}` : "",
    state.semantic
      ? `语义 ${state.semantic.index ? "已建" : state.options.semantic ? "开" : "关"}`
      : "",
  ].filter(Boolean);
  els.statusIndex.textContent = parts.join(" · ");
}

async function loadSemantic() {
  try {
    const payload = await bridge.apiGet("semantic");
    state.semantic = payload;
    state.options.semantic = Boolean(payload?.enable);
    els.optSemantic.checked = state.options.semantic;
    els.semanticNote.textContent = semanticNote();
    renderStatus();
  } catch (error) {
    els.semanticNote.textContent = "状态读取失败";
  }
}

async function saveSemantic(enable) {
  try {
    const payload = await bridge.apiPost("semantic", { enable });
    state.semantic = payload;
    state.options.semantic = Boolean(payload?.enable);
    els.semanticNote.textContent = semanticNote();
    renderStatus();
  } catch (error) {
    els.optSemantic.checked = !enable;
    els.semanticNote.textContent = "保存失败";
  }
}

function markNoIndex() {
  els.checkUpdate.textContent = "下载索引";
  els.checkUpdate.dataset.tone = "primary";
  updateStatus("尚未安装索引，点击下载（约 12.5 MiB）", "alert");
}

function markHasIndex() {
  els.checkUpdate.textContent = "检查更新";
  els.checkUpdate.removeAttribute("data-tone");
}

function updateStatus(text, tone) {
  els.updateStatus.textContent = text;
  if (tone === "alert") els.updateStatus.dataset.tone = "alert";
  else els.updateStatus.removeAttribute("data-tone");
}

async function handleFirstDownload() {
  els.checkUpdate.disabled = true;
  updateStatus("下载索引…");
  try {
    const result = await bridge.apiPost("update", {});
    if (!result.ok) {
      updateStatus(result.message || "下载失败", "alert");
      return;
    }
    state.hasIndex = true;
    markHasIndex();
    updateStatus(`索引已就绪 · ${result.release} · ${result.documents} 篇`);
    loadStats();
  } catch (error) {
    updateStatus(error?.message || "下载失败", "alert");
  } finally {
    els.checkUpdate.disabled = false;
  }
}

async function handleCheckUpdate() {
  if (els.checkUpdate.disabled) return;
  els.checkUpdate.disabled = true;
  updateStatus("检查中…");
  try {
    const info = await bridge.apiGet("updates");
    if (!info.ok) {
      updateStatus(info.message || "检查失败", "alert");
      return;
    }
    if (!info.remote) {
      updateStatus(info.message || "无法获取更新清单", "alert");
      return;
    }
    if (info.up_to_date && !info.curated_missing) {
      state.pendingUpdate = null;
      markHasIndex();
      updateStatus(`已是最新 · ${info.remote.release}`);
    } else if (info.up_to_date && info.curated_missing) {
      state.pendingUpdate = info.remote;
      els.checkUpdate.textContent = "补装联名库";
      els.checkUpdate.dataset.tone = "primary";
      updateStatus("联名库缺失，点一次补装（会重新校验整个索引包）");
    } else {
      state.pendingUpdate = info.remote;
      els.checkUpdate.textContent = `更新到 ${info.remote.release}`;
      els.checkUpdate.dataset.tone = "primary";
      updateStatus(
        `发现 ${info.remote.release} · ${info.remote.documents} 篇 · 需下载 ${formatBytes(info.remote.size)}`,
      );
    }
  } catch (error) {
    updateStatus(error?.message || "检查失败", "alert");
  } finally {
    els.checkUpdate.disabled = false;
  }
}

async function handleApplyUpdate() {
  els.checkUpdate.disabled = true;
  updateStatus("下载并安装…");
  try {
    const result = await bridge.apiPost("update", {});
    if (!result.ok) {
      updateStatus(result.message || "更新失败", "alert");
      return;
    }
    if (result.up_to_date) {
      state.pendingUpdate = null;
      updateStatus(result.message || "已是最新");
      return;
    }
    state.pendingUpdate = null;
    state.hasIndex = true;
    markHasIndex();
    const curatedNote = result.curated
      ? ` · 含联名库 ${result.curated_collabs} / ${result.curated_instances}`
      : "";
    updateStatus(`已更新到 ${result.release} · ${result.documents} 篇${curatedNote}`);
    loadStats();
  } catch (error) {
    updateStatus(error?.message || "更新失败", "alert");
  } finally {
    els.checkUpdate.disabled = false;
  }
}

/* ------------------------------------------------------------ 导入 */

let importMode = "file";

function setImportTrack(status) {
  if (els.importTrack) els.importTrack.dataset.state = status;
}

function setImportMode(mode) {
  importMode = mode;
  const isFile = mode === "file";
  els.tabFile?.setAttribute("aria-selected", String(isFile));
  els.tabUrl?.setAttribute("aria-selected", String(!isFile));
  els.seg?.setAttribute("data-mode", mode);
  const filePanel = document.querySelector('[data-panel="file"]');
  const urlPanel = document.querySelector('[data-panel="url"]');
  const active = isFile ? filePanel : urlPanel;
  const inactive = isFile ? urlPanel : filePanel;
  if (inactive) inactive.hidden = true;
  if (active) active.hidden = false;
  els.importStatus.textContent = "";
  (isFile ? els.importFile : els.importUrl)?.focus();
}

function openImport() {
  if (!els.dialog || els.dialog.open) return;
  els.importFile.value = "";
  els.importUrl.value = "";
  els.importStatus.textContent = "";
  setImportTrack("idle");
  els.dialog.dataset.state = "";
  els.dialog.showModal();
  setImportMode("file");
}

function closeSheet(dialog) {
  if (!dialog || !dialog.open || dialog.dataset.state === "closing") return;
  dialog.dataset.state = "closing";
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    dialog.removeEventListener("animationend", onEnd);
    if (dialog.dataset.state !== "closing") return;
    dialog.dataset.state = "";
    if (dialog.open) dialog.close();
  };
  const onEnd = (event) => {
    if (event.target === dialog) finish();
  };
  dialog.addEventListener("animationend", onEnd);
  window.setTimeout(finish, 320);
}

function closeImport() {
  closeSheet(els.dialog);
}

function finishImport(result) {
  state.hasIndex = true;
  markHasIndex();
  setImportTrack("done");
  els.importStatus.textContent = `已导入 ${result.release || ""} · ${result.documents} 篇`;
  loadStats();
  window.setTimeout(closeImport, 900);
}

async function submitImport(event) {
  event.preventDefault();
  if (els.importSubmit.disabled) return;

  if (importMode === "file") {
    const file = els.importFile.files?.[0];
    if (!file) {
      els.importStatus.textContent = "请选择一个文件";
      return;
    }
    if (!/\.(zip|gz|sqlite3)$/i.test(file.name)) {
      els.importStatus.textContent = "只支持 .zip / .gz / .sqlite3";
      return;
    }
    els.importSubmit.disabled = true;
    setImportTrack("busy");
    els.importStatus.textContent = `上传 ${file.name}…`;
    try {
      const result = await bridge.upload("upload", file);
      if (!result.ok) {
        setImportTrack("idle");
        els.importStatus.textContent = result.message || "导入失败";
        return;
      }
      finishImport(result);
    } catch (error) {
      setImportTrack("idle");
      els.importStatus.textContent = error?.message || "导入失败";
    } finally {
      els.importSubmit.disabled = false;
    }
    return;
  }

  const url = els.importUrl.value.trim();
  if (!url) {
    els.importStatus.textContent = "请填写下载链接";
    return;
  }
  if (!/^https:\/\//i.test(url)) {
    els.importStatus.textContent = "只支持 https 链接";
    return;
  }
  els.importSubmit.disabled = true;
  setImportTrack("busy");
  els.importStatus.textContent = "下载中…";
  try {
    const result = await bridge.apiPost("import_url", { url });
    if (!result.ok) {
      setImportTrack("idle");
      els.importStatus.textContent = result.message || "导入失败";
      return;
    }
    finishImport(result);
  } catch (error) {
    setImportTrack("idle");
    els.importStatus.textContent = error?.message || "导入失败";
  } finally {
    els.importSubmit.disabled = false;
  }
}

/* ------------------------------------------------------------ 命令面板 */

function paletteCommands() {
  const items = [];
  recentQueries().forEach((query) => {
    items.push({
      label: query,
      hint: "最近检索",
      run: () => {
        els.input.value = query;
        runSearch(query);
      },
    });
  });
  items.push({
    label: "浏览 · 全部",
    hint: "分类",
    run: () => chooseScope(""),
  });
  ["story", "archive", "wiki", "character"].forEach((key) => {
    items.push({
      label: `浏览 · ${SCOPE_LABELS[key]}`,
      hint: "分类",
      run: () => chooseScope(key),
    });
  });
  if (state.query) {
    items.push({
      label: "清空检索",
      hint: "命令",
      run: () => {
        clearQuery();
        els.input.focus();
      },
    });
  }
  items.push(
    { label: "维护 / 索引设置", hint: "命令", run: () => openMaintain() },
    { label: "导入索引", hint: "命令", run: () => openImport() },
    {
      label: state.options.semantic ? "关闭语义检索" : "打开语义检索",
      hint: "开关",
      run: () => {
        els.optSemantic.checked = !state.options.semantic;
        saveSemantic(!state.options.semantic);
      },
    },
  );
  return items;
}

function renderPalette() {
  const needle = els.paletteInput.value.trim().toLowerCase();
  const all = paletteCommands();
  state.paletteRows = needle
    ? all.filter((item) => item.label.toLowerCase().includes(needle))
    : all;
  if (state.paletteIndex >= state.paletteRows.length) {
    state.paletteIndex = Math.max(0, state.paletteRows.length - 1);
  }
  els.paletteList.replaceChildren();
  state.paletteRows.forEach((item, index) => {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "palette-item";
    button.dataset.active = String(index === state.paletteIndex);
    button.setAttribute("role", "option");
    button.setAttribute("aria-selected", String(index === state.paletteIndex));
    const label = document.createElement("span");
    label.textContent = item.label;
    const hint = document.createElement("em");
    hint.textContent = item.hint;
    button.append(label, hint);
    button.addEventListener("click", () => runPaletteItem(item));
    li.appendChild(button);
    els.paletteList.appendChild(li);
  });
}

function runPaletteItem(item) {
  const dialog = els.palette;
  if (!item) return;
  if (dialog.open) dialog.close();
  item.run();
}

function openPalette() {
  if (!els.palette || els.palette.open) return;
  if (document.querySelector("dialog[open]")) return;
  els.paletteInput.value = "";
  state.paletteIndex = 0;
  renderPalette();
  els.palette.showModal();
  els.paletteInput.focus();
}

function closeOnBackdrop(dialog) {
  if (!dialog) return;
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    const outside =
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom;
    if (outside) dialog.close();
  });
}

function openMaintain() {
  if (!els.maintainDialog || els.maintainDialog.open) return;
  els.optRewrite.checked = state.options.rewrite;
  els.optSemantic.checked = state.options.semantic;
  els.optLimit.value = String(state.options.limit);
  els.semanticNote.textContent = semanticNote();
  els.maintainDialog.showModal();
  els.maintainDialog.focus({ preventScroll: true });
}

/* ------------------------------------------------------------ 交互 */

function clearQuery() {
  state.query = "";
  els.input.value = "";
  syncClearButton();
  if (state.mode === "search") {
    loadBrowse(state.page + 1);
  }
}

function setReaderSize(size) {
  state.readerSize = Math.min(19, Math.max(12, size));
  document.documentElement.style.setProperty(
    "--ark-reader-size",
    `${state.readerSize}px`,
  );
  savePrefs();
}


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



function boot() {
  setupViewNav();
  setupBrandMenu();
  if (!bridge) {
    updateReadout("bridge 不可用");
    renderError("当前页面不在 AstrBot 插件视图中运行，无法调用后端接口。");
    return;
  }

  loadPrefs();
  document.title = t("views.kb-console.title", "终末地档案库");
  document.documentElement.style.setProperty(
    "--ark-reader-size",
    `${state.readerSize}px`,
  );
  els.optLimit.value = String(state.options.limit);

  els.form.addEventListener("submit", (event) => {
    event.preventDefault();
    runSearch();
  });

  els.input.addEventListener("input", () => {
    syncClearButton();
    if (!els.input.value && state.mode === "search" && !state.busy) {
      state.query = "";
      loadBrowse(state.page + 1);
    }
  });

  els.clear.addEventListener("click", () => {
    els.input.value = "";
    syncClearButton();
    els.input.focus();
    if (state.mode === "search") {
      state.query = "";
      loadBrowse(state.page + 1);
    }
  });

  els.examples.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-q]");
    if (!button) return;
    els.input.value = button.dataset.q;
    runSearch(button.dataset.q);
  });

  els.railToggle.addEventListener("click", () => {
    const open = els.rail.dataset.open === "true";
    els.rail.dataset.open = String(!open);
    els.railToggle.setAttribute("aria-expanded", String(!open));
  });

  els.pagerPrev.addEventListener("click", () => goPage(-1));
  els.pagerNext.addEventListener("click", () => goPage(1));
  els.pagerInput.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    jumpToPage(event.target.value);
    event.target.blur();
  });
  els.pagerInput.addEventListener("change", (event) => {
    jumpToPage(event.target.value);
  });

  els.dossierScroll.addEventListener("scroll", updateProgress, { passive: true });
  els.dossierClose.addEventListener("click", closeDossier);
  els.copyBody.addEventListener("click", async () => {
    const hit = state.items[state.active];
    if (!hit) return;
    const ok = await copyText(hit.body);
    flash(els.copyBody, ok ? "已复制" : "复制失败");
  });
  els.readerSmaller.addEventListener("click", () => setReaderSize(state.readerSize - 1));
  els.readerLarger.addEventListener("click", () => setReaderSize(state.readerSize + 1));

  closeOnBackdrop(els.maintainDialog);
  closeOnBackdrop(els.palette);
  els.paletteOpen.addEventListener("click", openPalette);
  els.maintain.addEventListener("click", openMaintain);

  els.optRewrite.addEventListener("change", () => {
    state.options.rewrite = els.optRewrite.checked;
    savePrefs();
  });
  els.optSemantic.addEventListener("change", () => {
    saveSemantic(els.optSemantic.checked);
  });
  els.optLimit.addEventListener("change", () => {
    state.options.limit = Number(els.optLimit.value) || 30;
    savePrefs();
  });

  els.checkUpdate.addEventListener("click", () => {
    if (!state.hasIndex) handleFirstDownload();
    else if (state.pendingUpdate) handleApplyUpdate();
    else handleCheckUpdate();
  });

  els.importIndex.addEventListener("click", () => {
    els.maintainDialog.close();
    openImport();
  });
  els.tabFile.addEventListener("click", () => setImportMode("file"));
  els.tabUrl.addEventListener("click", () => setImportMode("url"));
  els.importForm.addEventListener("submit", submitImport);
  els.importClose.addEventListener("click", closeImport);
  els.importCancel.addEventListener("click", closeImport);
  els.dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeImport();
  });
  els.dialog.addEventListener("click", (event) => {
    if (event.target !== els.dialog) return;
    const rect = els.dialog.getBoundingClientRect();
    const outside =
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom;
    if (outside) closeImport();
  });

  els.paletteInput.addEventListener("input", () => {
    state.paletteIndex = 0;
    renderPalette();
  });
  els.paletteInput.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      state.paletteIndex = Math.min(
        state.paletteRows.length - 1,
        state.paletteIndex + 1,
      );
      renderPalette();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      state.paletteIndex = Math.max(0, state.paletteIndex - 1);
      renderPalette();
    } else if (event.key === "Enter") {
      event.preventDefault();
      runPaletteItem(state.paletteRows[state.paletteIndex]);
    }
  });

  document.addEventListener("keydown", (event) => {
    const openSheet = document.querySelector("dialog[open]");
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      openPalette();
      return;
    }
    if (openSheet) return;
    if (event.key === "Escape") {
      if (els.dossier.dataset.open === "true") closeDossier();
      else if (isTyping(event.target)) event.target.blur();
      return;
    }
    if (isTyping(event.target)) return;
    if (event.key === "/") {
      event.preventDefault();
      els.input.focus();
      return;
    }
    if (!event.ctrlKey && !event.metaKey && !event.altKey) {
      if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        setReaderSize(state.readerSize + 1);
        return;
      }
      if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        setReaderSize(state.readerSize - 1);
        return;
      }
    }
    if (event.key === "ArrowDown" || event.key === "j") {
      event.preventDefault();
      moveSelection(1);
    } else if (event.key === "ArrowUp" || event.key === "k") {
      event.preventDefault();
      moveSelection(-1);
    } else if (event.key === "Enter" && state.active >= 0) {
      if (compactLayout.matches) openDossier();
      else els.dossierScroll.focus({ preventScroll: true });
    }
  });

  document.addEventListener("click", (event) => {
    if (
      compactLayout.matches &&
      els.rail.dataset.open === "true" &&
      !els.rail.contains(event.target)
    ) {
      els.rail.dataset.open = "false";
      els.railToggle.setAttribute("aria-expanded", "false");
    }
  });

  bridge.ready?.().then?.(() => {
    document.title = t("views.kb-console.title", "终末地档案库");
  });

  loadStats();
  loadSemantic();
}

boot();
