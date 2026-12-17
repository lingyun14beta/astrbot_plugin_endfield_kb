"""《明日方舟：终末地》中文语料的本地 FTS5 索引与 BM25 检索。

本模块不依赖 AstrBot，可单独导入测试：

    python -c "from endfield_kb import search_text; print(search_text('围陋村植禾'))"
"""

from __future__ import annotations

import gzip
import json
import math
import re
import sqlite3
import time
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import jieba

TERM = re.compile(r"\w", re.UNICODE)

# 索引结构版本：增删列、改语义时加一，插件据此拒绝旧库
SCHEMA_VERSION = 2

# 游戏导出残留的模板占位符（如 #__time__#、__ltItems__#、$__ltap_to_stamina__$）
PLACEHOLDER_RE = re.compile(
    r"(?<![0-9A-Za-z_])[$#]?__[0-9A-Za-z_]+__[#$]?(?![0-9A-Za-z_])"
)
PLACEHOLDER_LABELS = {
    "time": "指定时间",
    "testimonial": "评价",
    "gachaLTTicket": "凭证",
    "gachaWeaponLTTicket": "凭证",
    "ltItems": "以下物品",
    "ltap_to_stamina": "若干",
}


def replace_placeholder(match: re.Match[str]) -> str:
    """把游戏模板占位符换成可读文字，未知占位符用省略号。"""
    core = match.group(0).strip("#$").strip("_")
    return PLACEHOLDER_LABELS.get(core, "…")


# 整理资料里带 <相关角色>、<image>…</> 这类标记，输出前清掉
TAG_RE = re.compile(r"<[^<>\n]{1,120}>")
HEADING_RE = re.compile(r"^\s{0,3}#{1,6}\s*", re.MULTILINE)
BOLD_RE = re.compile(r"\*\*(.+?)\*\*")
BULLET_RE = re.compile(r"^\s*[-*]\s+", re.MULTILINE)
MULTI_NEWLINE_RE = re.compile(r"\n{3,}")

# 正文内嵌的资料引用（如 dlg_e12m2_2、black_a1m9_2、Map02 Lv010·_env、/16003/16004）
REF_RE = re.compile(
    r"(?:dlg|text|radio|sns|remotecomm|misc|mail|black)_[A-Za-z0-9_]+"
    r"|Map\d{2}\s*Lv\d+\s*·\s*_env"
    r"|map\d{2}_lv\d+_env"
    r"|(?:/\d{5,})+"
)

# 纯交代资料来源的段落（“需要单独说明的是 …”），删掉不影响内容本身
SCOPE_RE = re.compile(r"^\s*需要单独说明的是")

PAREN_RE = re.compile(r"[（(][^（）()]{0,200}?[）)]")

# 《Map02 Lv010·_env》这类以资料 id 当作品名的地方，换成中性说法
BOOK_REF_ZHONG_RE = re.compile(
    r"《\s*(?:" + REF_RE.pattern + r")\s*》\s*中"
)
BOOK_REF_RE = re.compile(r"《\s*(?:" + REF_RE.pattern + r")\s*》")

# 以引用开头的句子（“Map02 Lv010·_env 中未确认…”）属于出处说明
REF_LEAD_RE = re.compile(r"^\s*(?:" + REF_RE.pattern + r")\s*[中里内]")

SENTENCE_SPLIT_RE = re.compile(r"(?<=[。；！？])")

PUNCT_CJK_SPACE_RE = re.compile(r"(?<=[。；！？，、：])[ \t]+")

CJK_SPACE_RE = re.compile(r"(?<=[\u4e00-\u9fff])[ \t]+(?=[\u4e00-\u9fff])")
PUNCT_SPACE_RE = re.compile(r"[ \t]+([，。；：、！？])")
EMPTY_PAREN_RE = re.compile(r"[（(][ \t]*[）)]")

# 说话人里的 {场景代号} 注解，展示时去掉
SPEAKER_TAG_RE = re.compile(r"\{[^}]*\}")

# 只过滤掉高频虚词，保留“是/在”等可能出现在原句里的词会有噪声，但宁可多召回
STOPWORDS = set("的了着过又也很就都而与其之乎者也")

KIND_LABELS = {
    "original_story": "原文",
    "archive": "档案",
    "character_profile": "角色档案",
    "character_voice": "角色语音",
    "knowledge": "整理",
    "character_wiki": "角色百科",
    "story_wiki": "剧情总结",
    "character_activity_wiki": "角色活动",
    "reference": "参考",
}

# 上游细形式；用于区分同为「原文」的图鉴、邮件、任务等
DOC_KIND_LABELS = {
    "dlg": "对话",
    "radio": "无线电",
    "env": "环境对白",
    "sns": "SNS 对话",
    "black": "黑屏旁白",
    "cutscene": "过场",
    "remotecomm": "远程通信",
    "wiki": "图鉴",
    "text": "短文",
    "mail": "邮件",
    "task": "任务",
    "table_kitestationentrusttaskstable": "任务",
    "table_loadingtipstable": "加载提示",
    "table_trainingdeathtips": "训练提示",
    "responsive": "语音",
    "misc": "角色互动",
}

# 只在这些形式上给「原文」加后缀，避免普通对话标题变长
NAMED_FORMS = {
    "wiki",
    "text",
    "mail",
    "task",
    "table_kitestationentrusttaskstable",
    "table_loadingtipstable",
    "table_trainingdeathtips",
    "responsive",
    "misc",
}

# 终末地语料包内的分片目录
SOURCE_PACKS = ("endfield_official_game", "endfield_reviewed_knowledge")

SCHEMA = """
CREATE TABLE docs (
    id INTEGER PRIMARY KEY,
    doc_id TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    coll TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    chars INTEGER NOT NULL DEFAULT 0,
    refs TEXT NOT NULL DEFAULT '',
    content_type TEXT NOT NULL DEFAULT '',
    character_name TEXT NOT NULL DEFAULT '',
    activity_name TEXT NOT NULL DEFAULT '',
    doc_kind TEXT NOT NULL DEFAULT ''
);
CREATE VIRTUAL TABLE fts USING fts5(
    title,
    tokens,
    doc_id UNINDEXED,
    coll UNINDEXED,
    kind UNINDEXED,
    tokenize = 'unicode61'
);
CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
"""


@dataclass
class Hit:
    """单条检索结果。"""

    doc_id: str
    title: str
    coll: str
    kind: str
    body: str
    score: float
    tokens: str = ""
    refs: str = ""
    semantic: bool = False
    doc_kind: str = ""

    @property
    def kind_label(self) -> str:
        base = KIND_LABELS.get(self.kind, "资料")
        form = DOC_KIND_LABELS.get(self.doc_kind, "")
        if base == "原文" and form and self.doc_kind in NAMED_FORMS:
            return f"{base}·{form}"
        return base

    @property
    def form_label(self) -> str:
        return DOC_KIND_LABELS.get(self.doc_kind, "")

    @property
    def ref_list(self) -> list[str]:
        return [ref for ref in self.refs.split("\n") if ref]


def tokenize(text: str) -> list[str]:
    """用 jieba 切词并过滤标点与虚词。

    Args:
        text: 待切分的文本。

    Returns:
        小写化后的词列表。
    """
    tokens: list[str] = []
    for token in jieba.cut(text or ""):
        token = token.strip().lower()
        if not token or token in STOPWORDS or not TERM.search(token):
            continue
        tokens.append(token)
    return tokens


def to_fts_query(text: str) -> str:
    """把自然语言转成 FTS5 的 OR 查询串。

    Args:
        text: 用户查询或改写后的关键词串。

    Returns:
        FTS5 MATCH 可用的查询表达式。
    """
    return " OR ".join('"' + t.replace('"', '""') + '"' for t in tokenize(text))


def extract_refs(text: str) -> list[str]:
    """按出现顺序收集正文里的资料引用并去重。

    Args:
        text: 未清洗的原始正文。

    Returns:
        引用串列表，供详情面板展示出处。
    """
    refs: list[str] = []
    for match in REF_RE.finditer(text or ""):
        token = match.group(0).strip()
        if token and token not in refs:
            refs.append(token)
    return refs


def strip_refs(text: str) -> str:
    """去掉正文里的内嵌资料引用，保留内容本身。

    整理资料习惯在句子后面挂 ``（dlg_e12m2_2）`` 这类出处，或在段尾用整段
    交代“该材料/本词条”的范围，这些对读者是噪声，也不参与叙事。

    Args:
        text: 清洗过标记的正文。

    Returns:
        去掉引用串和出处说明段后的正文。
    """
    # 整理资料的“资料来源说明”通常独占一行，整行删掉比抠字更安全
    lines = [
        line
        for line in text.split("\n")
        if not (REF_RE.search(line) and SCOPE_RE.search(line))
    ]
    text = "\n".join(lines)

    def drop_paren(match: re.Match[str]) -> str:
        inner = match.group(0)[1:-1]
        if not REF_RE.search(inner):
            return match.group(0)
        rest = REF_RE.sub("", inner).strip(" \t、，,；;")
        return "" if len(rest) <= 6 else match.group(0)

    cleaned_lines: list[str] = []
    for line in text.split("\n"):
        # 整行都是“资料来源说明”的，整行删掉
        if SCOPE_RE.match(line) and REF_RE.search(line):
            continue
        # 句首就是某个资料 id 的句子（“xxx 中未确认…”），属于出处说明
        sentences = [
            sentence
            for sentence in SENTENCE_SPLIT_RE.split(line)
            if sentence and not REF_LEAD_RE.match(sentence)
        ]
        current = "".join(sentences)
        current = BOOK_REF_ZHONG_RE.sub("该材料中", current)
        current = BOOK_REF_RE.sub("该材料", current)
        current = PAREN_RE.sub(drop_paren, current)
        current = REF_RE.sub("", current)
        if current.strip():
            cleaned_lines.append(current)

    text = "\n".join(cleaned_lines)
    text = PUNCT_CJK_SPACE_RE.sub("", text)
    text = CJK_SPACE_RE.sub("", text)
    text = PUNCT_SPACE_RE.sub(r"\1", text)
    text = EMPTY_PAREN_RE.sub("", text)
    text = re.sub(r"([，、])\s*([。；])", r"\2", text)
    return text


def clean_body(text: str) -> str:
    """去掉语料里的富文本标记与内嵌引用，保留可读正文。

    Args:
        text: 原始正文（可能含 <相关角色>、<image>、Markdown 标题等）。

    Returns:
        清洗后的纯文本。
    """
    text = TAG_RE.sub("", text)
    text = HEADING_RE.sub("", text)
    text = BOLD_RE.sub(r"\1", text)
    text = BULLET_RE.sub("· ", text)
    text = PLACEHOLDER_RE.sub(replace_placeholder, text)
    text = re.sub(r"[ \t]{2,}", " ", text)
    text = MULTI_NEWLINE_RE.sub("\n\n", text)
    text = strip_refs(text)
    return text.strip()


def iter_documents(pack_dir: Path) -> Iterator[tuple[dict, str]]:
    """遍历一个语料包分片目录，产出 (document 元数据, 正文)。

    对话行会带上说话人（``说话人：台词``），旁白与黑屏文本没有说话人。
    """
    for shard in sorted((pack_dir / "shards").glob("*.jsonl.gz")):
        with gzip.open(shard, "rt", encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                record = json.loads(line)
                doc = record.get("document") or {}
                body_lines: list[str] = []
                for line_obj in record.get("lines") or []:
                    text = (line_obj.get("text") or "").strip()
                    if not text:
                        continue
                    speaker = SPEAKER_TAG_RE.sub(
                        "", line_obj.get("speaker_raw") or ""
                    ).strip()
                    if speaker and not text.startswith(f"{speaker}："):
                        text = f"{speaker}：{text}"
                    body_lines.append(text)
                body = "\n".join(body_lines)
                if not body:
                    continue
                yield doc, body


GIFT_LABELS = {
    "give": "赠礼（送出）",
    "givebye": "赠礼（告别）",
    "recv": "赠礼（收到）",
    "recvsuccess": "赠礼（收下）",
    "recvbye": "赠礼（收下告别）",
}


def is_noise_doc(doc: dict) -> bool:
    """判断只含占位/元数据的文档；它们不进入索引。"""
    title = str(doc.get("display_title") or "")
    return title.endswith("· source_variants") or title.endswith("· responsive")


def unique_title(doc: dict, slug_map: dict[str, str], seen: set[str]) -> str:
    """生成可读且唯一的标题，修正模板标题与环境对白重名。"""
    doc_id = str(doc.get("document_id") or "")
    title = str(doc.get("display_title") or "")
    tail = doc_id.rsplit(":", 1)[-1]

    gift = re.match(
        r"misc_sim_gift_(.+?)_(givebye|recvsuccess|recvbye|give|recv)$", tail
    )
    if gift:
        name = slug_map.get(gift.group(1), "")
        label = GIFT_LABELS.get(gift.group(2), "赠礼")
        title = f"{name} · {label}" if name else f"{label} · {gift.group(1)}"
    else:
        talk = re.match(r"misc_sim_talk_(.+?)_(lv\d+|max)$", tail)
        greet = re.match(r"env_greetEnvTalk_(.+?)_(lower|max|visitor)_\d+$", tail)
        if talk:
            name = slug_map.get(talk.group(1), "")
            level = "Max" if talk.group(2) == "max" else f"Lv.{int(talk.group(2)[2:])}"
            title = f"{name} · 闲聊 {level}" if name else f"闲聊 {level} · {talk.group(1)}"
        elif greet:
            name = slug_map.get(greet.group(1), "")
            stage = {"lower": "低信赖", "max": "高信赖", "visitor": "访客"}[
                greet.group(2)
            ]
            title = f"{name} · 问候（{stage}）" if name else f"问候（{stage}）"

    if title in seen:
        suffix = tail.rsplit("_", 1)[-1]
        if suffix.isdigit() and ("环境对话" in title or "环境对白" in title):
            candidate = f"{title} #{suffix}"
            if candidate not in seen:
                title = candidate
    if title in seen:
        base = title
        index = 2
        while f"{base}（{index}）" in seen:
            index += 1
        title = f"{base}（{index}）"
    seen.add(title)
    return title


def fill_collection(doc: dict) -> str:
    """为空集合补一个稳定的可读归类，已有集合不动。"""
    coll = str(doc.get("collection_name") or "")
    if coll:
        return coll
    doc_id = str(doc.get("document_id") or "")
    doc_kind = str(doc.get("kind") or "")
    if doc_kind == "table_loadingtipstable":
        return "加载提示"
    if doc_kind == "table_trainingdeathtips":
        return "训练提示"
    if "misc_sim_gift_" in doc_id:
        return "角色赠礼"
    if "misc_sim_talk_" in doc_id:
        return "角色闲聊"
    if "env_greetEnvTalk_" in doc_id:
        return "角色问候"
    if ":mail_" in doc_id:
        return "邮件"
    if ":task_" in doc_id or "table_kitestation" in doc_id:
        return "委托任务"
    if (
        "blackbox_" in doc_id
        or "table_loadingtipstable" in doc_id
        or "table_trainingdeathtips" in doc_id
    ):
        return "系统说明"
    return ""


def resolve_refs(
    raw_refs: list[str], suffix_titles: dict[str, str], own_title: str
) -> list[str]:
    """把内部引用 ID 换成可读标题，跳过 emoji/图片与自引用。"""
    resolved: list[str] = []
    for ref in raw_refs:
        if ref.startswith("sns_emoji") or ref.startswith("sns_image"):
            continue
        title = suffix_titles.get(ref, "")
        if not title or title == own_title:
            continue
        text = f"《{title}》"
        if text not in resolved:
            resolved.append(text)
    return resolved



def build_index(
    corpus_root: Path,
    db_path: Path,
    log=print,
    index_version: str = "",
    db_sequence: int = 0,
) -> dict[str, object]:
    """从 PRTS 语料发布目录重建中文索引。

    Args:
        corpus_root: 发布包目录，其下应有 endfield_official_game 等分片包。
        db_path: 输出的 SQLite 文件路径。
        log: 进度输出函数。
        index_version: 本仓库自己的索引修订号（如 ``1.6.3-r1``），写入 meta
            供插件比较版本；留空表示不写，插件回退到语料的 release 名。
        db_sequence: 单调递增的数据库序号，用于三版本兼容窗口；0 表示不写。

    Returns:
        含文档数、字符数、耗时、体积的统计字典。

    Raises:
        FileNotFoundError: 语料目录不存在或缺少分片。
    """
    if not (corpus_root / SOURCE_PACKS[0] / "shards").is_dir():
        raise FileNotFoundError(f"找不到语料分片目录：{corpus_root / SOURCE_PACKS[0]}")

    db_path.parent.mkdir(parents=True, exist_ok=True)
    building = db_path.with_name(db_path.name + ".building")
    building.unlink(missing_ok=True)

    started = time.time()
    con = sqlite3.connect(building)
    con.execute("PRAGMA journal_mode=OFF")
    con.execute("PRAGMA synchronous=OFF")
    con.executescript(SCHEMA)

    documents = 0
    characters = 0
    ref_total = 0
    skipped_duplicates = 0
    data_version = ""
    seen_bodies: set[str] = set()
    records: list[tuple[int, dict, str, list[str]]] = []
    for pack_index, pack in enumerate(SOURCE_PACKS):
        manifest = corpus_root / pack / "pack-manifest.json"
        if manifest.is_file() and not data_version:
            try:
                data_version = json.loads(manifest.read_text(encoding="utf-8")).get(
                    "source_version", ""
                )
            except ValueError:
                data_version = ""
        for doc, raw_body in iter_documents(corpus_root / pack):
            body = clean_body(raw_body)
            if not body:
                continue
            records.append((pack_index, doc, body, extract_refs(raw_body)))

    slug_map: dict[str, str] = {}
    profile_re = re.compile(r"chr_\d+_([a-z0-9]+):profiles$")
    for _, doc, _, _ in records:
        match = profile_re.search(str(doc.get("document_id") or ""))
        name = str(doc.get("character_name") or "")
        if match and name:
            slug_map[match.group(1)] = name

    seen_titles: set[str] = set()
    titles: dict[str, str] = {}
    collections: dict[str, str] = {}
    raw_refs: dict[str, list[str]] = {}
    for _, doc, _, refs in records:
        doc_id = str(doc.get("document_id") or "")
        if not doc_id or is_noise_doc(doc):
            continue
        titles[doc_id] = unique_title(doc, slug_map, seen_titles)
        collections[doc_id] = fill_collection(doc)
        raw_refs[doc_id] = refs
    suffix_titles = {
        doc_id.rsplit(":", 1)[-1]: title for doc_id, title in titles.items()
    }

    pack_counts = [0] * len(SOURCE_PACKS)
    for pack_index, doc, body, _ in records:
        if pack_index == 0:
            seen_bodies.add(body)
        if is_noise_doc(doc):
            continue
        # 只在“整理包”里剔除官方包已收录的同一段文字；
        # 官方包内部相同的短句（如“但……”）属于不同场景，必须保留。
        if pack_index > 0 and body in seen_bodies:
            skipped_duplicates += 1
            continue
        doc_id = str(doc.get("document_id") or f"{SOURCE_PACKS[pack_index]}:{documents}")
        kind = str(doc.get("resource_type") or "")
        title = titles.get(doc_id, str(doc.get("display_title") or ""))
        coll = collections.get(doc_id, "")
        refs = resolve_refs(raw_refs.get(doc_id, []), suffix_titles, title)
        ref_total += len(refs)
        tokens = " ".join(tokenize(title + " " + body))
        cur = con.execute(
            "INSERT INTO docs (doc_id, title, coll, kind, body, chars, refs,"
            " content_type, character_name, activity_name, doc_kind)"
            " VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (
                doc_id,
                title,
                coll,
                kind,
                body,
                len(body),
                "\n".join(refs),
                doc.get("content_type", "") or "",
                doc.get("character_name", "") or "",
                doc.get("activity_name", "") or "",
                doc.get("kind", "") or "",
            ),
        )
        con.execute(
            "INSERT INTO fts (rowid, title, tokens, doc_id, coll, kind)"
            " VALUES (?,?,?,?,?,?)",
            (
                cur.lastrowid,
                title,
                tokens,
                doc_id,
                coll,
                kind,
            ),
        )
        documents += 1
        characters += len(body)
        pack_counts[pack_index] += 1
    for pack_index, pack in enumerate(SOURCE_PACKS):
        log(f"  {pack}: +{pack_counts[pack_index]} 篇（累计 {sum(pack_counts[: pack_index + 1])}）")

    con.execute(
        "INSERT INTO meta (k, v) VALUES ('documents', ?)", (str(documents),)
    )
    con.execute("INSERT INTO meta (k, v) VALUES ('characters', ?)", (str(characters),))
    con.execute(
        "INSERT INTO meta (k, v) VALUES ('duplicates', ?)", (str(skipped_duplicates),)
    )
    con.execute(
        "INSERT INTO meta (k, v) VALUES ('built_at', ?)",
        (time.strftime("%Y-%m-%d %H:%M:%S"),),
    )
    con.execute("INSERT INTO meta (k, v) VALUES ('data_version', ?)", (data_version,))
    con.execute("INSERT INTO meta (k, v) VALUES ('release', ?)", (corpus_root.name,))
    if index_version.strip():
        con.execute(
            "INSERT INTO meta (k, v) VALUES ('index_version', ?)",
            (index_version.strip(),),
        )
    if db_sequence > 0:
        con.execute(
            "INSERT INTO meta (k, v) VALUES ('db_sequence', ?)",
            (str(db_sequence),),
        )
    con.execute("INSERT INTO meta (k, v) VALUES ('refs', ?)", (str(ref_total),))
    con.execute("INSERT INTO meta (k, v) VALUES ('schema_version', ?)", (str(SCHEMA_VERSION),))
    con.commit()
    # FTS5 写入会留下空闲页，构建末尾压一次，成品能小 1 MB 左右
    con.execute("VACUUM")
    con.close()

    db_path.unlink(missing_ok=True)
    building.replace(db_path)
    return {
        "documents": documents,
        "characters": characters,
        "refs": ref_total,
        "duplicates": skipped_duplicates,
        "seconds": round(time.time() - started, 1),
        "size_mb": round(db_path.stat().st_size / 1e6, 1),
        "data_version": data_version,
        "schema_version": SCHEMA_VERSION,
    }


def read_meta(db_path: Path) -> dict[str, str]:
    """读取索引的元信息（文档数、构建时间等）。"""
    if not db_path.is_file():
        return {}
    con = sqlite3.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True)
    try:
        return dict(con.execute("SELECT k, v FROM meta"))
    except sqlite3.Error:
        return {}
    finally:
        con.close()


def kind_counts(db_path: Path) -> dict[str, int]:
    """按资料类型统计篇数，用于页面顶部的统计条。"""
    if not db_path.is_file():
        return {}
    con = sqlite3.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True)
    try:
        return dict(
            con.execute(
                "SELECT kind, count(*) FROM docs GROUP BY kind ORDER BY 2 DESC"
            ).fetchall()
        )
    except sqlite3.Error:
        return {}
    finally:
        con.close()


def docs_columns(db_path: Path) -> set[str]:
    """返回 docs 表已有的列，用于兼容旧索引。"""
    if not db_path.is_file():
        return set()
    con = sqlite3.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True)
    try:
        return {str(row[1]) for row in con.execute("PRAGMA table_info(docs)")}
    except sqlite3.Error:
        return set()
    finally:
        con.close()


def browse_docs(
    db_path: Path,
    kinds: tuple[str, ...] | None = None,
    page: int = 1,
    page_size: int = 10,
    content_type: str = "",
    doc_kind: str = "",
    character: str = "",
    activity: str = "",
    collection: str = "",
) -> tuple[list[Hit], int]:
    """按分类分页浏览索引，不经过检索排序。

    Args:
        db_path: 索引 sqlite 路径。
        kinds: 限定资料类型；None 表示全部。
        page: 从 1 开始的页码。
        page_size: 每页条数，限制在 1-50。
        content_type: 内容形式，如 dialogue、radio。
        doc_kind: 上游细形式，如 wiki、mail、task；旧索引没有这一列时忽略。
        character: 角色名精确匹配。
        activity: 活动名精确匹配。
        collection: 集合名精确匹配。

    Returns:
        (当前页结果, 总条数)。
    """
    if not db_path.is_file():
        return [], 0
    page = max(1, int(page))
    page_size = max(1, min(int(page_size), 50))
    columns = docs_columns(db_path)
    clauses: list[str] = []
    params: list[Any] = []
    if kinds:
        placeholders = ",".join("?" for _ in kinds)
        clauses.append(f"kind IN ({placeholders})")
        params.extend(kinds)
    for column, value in (
        ("content_type", content_type),
        ("doc_kind", doc_kind),
        ("character_name", character),
        ("activity_name", activity),
        ("coll", collection),
    ):
        if value and column in columns:
            clauses.append(f"{column} = ?")
            params.append(value)
    where = f" WHERE {' AND '.join(clauses)}" if clauses else ""
    con = sqlite3.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True)
    try:
        total = con.execute(f"SELECT count(*) FROM docs{where}", params).fetchone()[0]
        select_cols = "doc_id, title, coll, kind, body, refs"
        select_cols += ", doc_kind" if "doc_kind" in columns else ", '' AS doc_kind"
        rows = con.execute(
            f"SELECT {select_cols} "
            f"FROM docs{where} ORDER BY id LIMIT ? OFFSET ?",
            [*params, page_size, (page - 1) * page_size],
        ).fetchall()
    finally:
        con.close()
    hits = [
        Hit(
            doc_id=str(row[0]),
            title=str(row[1]),
            coll=str(row[2]),
            kind=str(row[3]),
            body=str(row[4]),
            score=0.0,
            refs=str(row[5]),
            doc_kind=str(row[6]),
        )
        for row in rows
    ]
    return hits, int(total)


def search_facets(
    db_path: Path, query: str, kinds: tuple[str, ...] | None = None
) -> dict[str, Any]:
    """统计一次检索命中的分面计数，供界面在搜索后刷新左栏。

    Args:
        db_path: 索引文件路径。
        query: 检索词。
        kinds: 限定的 kind 列表；None 表示全库。

    Returns:
        ``{"total": 命中数, "kinds": {kind: 数量}, "facets": 分面字典}``；
        查询为空或失败时返回空字典。
    """
    if not db_path or not Path(db_path).is_file():
        return {}
    expression = to_fts_query(query)
    if not expression:
        return {}
    columns = docs_columns(db_path)
    clauses = ["fts MATCH ?"]
    params: list[Any] = [expression]
    if kinds:
        clauses.append("d.kind IN (" + ",".join("?" * len(kinds)) + ")")
        params.extend(kinds)
    where = " AND ".join(clauses)

    facets: dict[str, Any] = {
        "capabilities": {
            "content_type": "content_type" in columns,
            "doc_kind": "doc_kind" in columns,
            "character": "character_name" in columns,
            "activity": "activity_name" in columns,
        },
        "content_types": [],
        "doc_kinds": [],
        "characters": [],
        "activities": [],
        "collections": [],
    }
    con = sqlite3.connect(f"file:{Path(db_path).as_posix()}?mode=ro", uri=True)
    try:
        total = con.execute(
            f"SELECT count(*) FROM fts JOIN docs d ON d.id = fts.rowid WHERE {where}",
            params,
        ).fetchone()[0]
        kind_rows = con.execute(
            "SELECT d.kind, count(*) FROM fts JOIN docs d ON d.id = fts.rowid"
            f" WHERE {where} GROUP BY d.kind",
            params,
        ).fetchall()
        for key, column in (
            ("content_types", "content_type"),
            ("doc_kinds", "doc_kind"),
            ("characters", "character_name"),
            ("activities", "activity_name"),
            ("collections", "coll"),
        ):
            if column not in columns:
                continue
            try:
                rows = con.execute(
                    f"SELECT d.{column}, count(*) FROM fts JOIN docs d ON d.id = fts.rowid"
                    f" WHERE {where} AND d.{column} <> ''"
                    f" GROUP BY d.{column} ORDER BY count(*) DESC, d.{column}",
                    params,
                ).fetchall()
            except sqlite3.Error:
                continue
            facets[key] = [{"name": str(row[0]), "count": int(row[1])} for row in rows]
    except sqlite3.Error:
        return {}
    finally:
        con.close()
    return {
        "total": int(total),
        "kinds": {str(row[0]): int(row[1]) for row in kind_rows if row[0]},
        "facets": facets,
    }


def browse_facets(
    db_path: Path, kinds: tuple[str, ...] | None = None
) -> dict[str, Any]:
    """返回当前分类下的角色、活动、内容形式与集合计数。"""
    if not db_path.is_file():
        return {}
    columns = docs_columns(db_path)
    result: dict[str, Any] = {
        "capabilities": {
            "content_type": "content_type" in columns,
            "doc_kind": "doc_kind" in columns,
            "character": "character_name" in columns,
            "activity": "activity_name" in columns,
        },
        "content_types": [],
        "doc_kinds": [],
        "characters": [],
        "activities": [],
        "collections": [],
    }
    con = sqlite3.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True)
    try:
        for key, column in (
            ("content_types", "content_type"),
            ("doc_kinds", "doc_kind"),
            ("characters", "character_name"),
            ("activities", "activity_name"),
            ("collections", "coll"),
        ):
            if column not in columns:
                continue
            clauses = [f"{column} <> ''"]
            facet_params: list[Any] = []
            if kinds:
                placeholders = ",".join("?" for _ in kinds)
                clauses.append(f"kind IN ({placeholders})")
                facet_params.extend(kinds)
            try:
                rows = con.execute(
                    f"SELECT {column}, count(*) FROM docs"
                    f" WHERE {' AND '.join(clauses)}"
                    f" GROUP BY {column}"
                    f" ORDER BY count(*) DESC, {column}",
                    facet_params,
                ).fetchall()
            except sqlite3.Error:
                continue
            result[key] = [
                {"name": str(row[0]), "count": int(row[1])} for row in rows
            ]
    finally:
        con.close()
    return result


def search(
    db_path: Path,
    query: str,
    top_k: int = 5,
    score_ratio: float = 0.45,
    kinds: list[str] | None = None,
) -> list[Hit]:
    """在索引上做 BM25 检索，并用稀有词约束候选。

    Args:
        db_path: 索引文件路径。
        query: 查询文本，可以是原句片段，也可以是关键词。
        top_k: 返回条数上限。
        score_ratio: 相对分数阈值。BM25 分数为负且越小越相关，
            仅保留不高于“最佳分数 × 该比例”的结果，用来砍掉陪跑项。
        kinds: 只在给定的 kind 里检索（原文、档案、整理等）；None 表示全库。

    Returns:
        按相关度排序的命中列表。
    """
    expression = to_fts_query(query)
    if not expression:
        return []
    query_tokens = set(tokenize(query))
    con = sqlite3.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True)
    try:
        columns = docs_columns(db_path)
        doc_kind_col = "d.doc_kind" if "doc_kind" in columns else "''"
        where = "fts MATCH ?"
        params: list[object] = [expression]
        if kinds:
            where += " AND d.kind IN (" + ",".join("?" * len(kinds)) + ")"
            params.extend(kinds)
        rows = con.execute(
            "SELECT d.doc_id, d.title, d.coll, d.kind, d.body, fts.tokens, d.refs,"
            f" {doc_kind_col}, bm25(fts) AS score"
            " FROM fts JOIN docs d ON d.id = fts.rowid"
            f" WHERE {where} ORDER BY score LIMIT ?",
            (*params, max(top_k * 6, 20)),
        ).fetchall()
        # 查询词的稀有度权重：靠“我/你”这类高频词命中不算数
        weights: dict[str, float] = {}
        if query_tokens and len(query_tokens) >= 3:
            total_docs = con.execute("SELECT count(*) FROM docs").fetchone()[0] or 1
            for token in query_tokens:
                quoted = '"' + token.replace('"', '""') + '"'
                df = con.execute(
                    "SELECT count(*) FROM fts WHERE fts MATCH ?", (quoted,)
                ).fetchone()[0]
                weights[token] = math.log(1 + (total_docs - df + 0.5) / (df + 0.5))
    except sqlite3.Error:
        return []
    finally:
        con.close()

    total_weight = sum(weights.values())
    scored: list[tuple[float, Hit]] = []
    for doc_id, title, coll, kind, body, doc_tokens, refs, doc_kind, score in rows:
        if total_weight > 0:
            present = set(doc_tokens.split())
            overlap = sum(w for t, w in weights.items() if t in present) / total_weight
        else:
            overlap = 0.0
        scored.append(
            (
                overlap,
                Hit(
                    doc_id,
                    title,
                    coll,
                    kind,
                    body,
                    score,
                    doc_tokens,
                    refs,
                    doc_kind=doc_kind,
                ),
            )
        )

    # 用稀有词守住下限：权重最高的一批词必须真正出现，
    # 否则“我/你/和”这类高频词会把无关文档带进来。
    if weights:
        heaviest = max(weights.values())
        core = {t for t, w in weights.items() if w >= heaviest * 0.6}
        strict = [
            (c, h) for c, h in scored if core <= set(h.tokens.split())
        ]
        if strict:
            scored = strict
        else:
            best_token = max(weights, key=weights.get)
            fallback = [(c, h) for c, h in scored if best_token in set(h.tokens.split())]
            if fallback:
                scored = fallback

    # 保留 BM25 原始排序（scored 已按分数升序），再按相对分数剪枝
    hits = [hit for _, hit in scored]
    if not hits:
        return []
    best = hits[0].score
    cutoff = best * score_ratio
    kept = [h for h in hits if h.score <= cutoff] or hits[:1]
    return kept[:top_k]


def fetch_hits(db_path: Path, doc_ids: list[str]) -> dict[str, Hit]:
    """按 doc_id 批量取回文档。

    Args:
        db_path: 索引文件路径。
        doc_ids: 需要的 doc_id 列表。

    Returns:
        doc_id 到 Hit 的映射；库里没有的 id 会被跳过。
    """
    unique = [doc_id for doc_id in dict.fromkeys(doc_ids) if doc_id]
    if not unique:
        return {}
    placeholders = ",".join("?" * len(unique))
    con = sqlite3.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True)
    try:
        columns = docs_columns(db_path)
        doc_kind_col = "doc_kind" if "doc_kind" in columns else "'' AS doc_kind"
        rows = con.execute(
            f"SELECT doc_id, title, coll, kind, body, refs, {doc_kind_col} FROM docs"
            f" WHERE doc_id IN ({placeholders})",
            unique,
        ).fetchall()
    except sqlite3.Error:
        return {}
    finally:
        con.close()
    return {
        doc_id: Hit(
            doc_id,
            title,
            coll,
            kind,
            body,
            0.0,
            "",
            refs,
            True,
            doc_kind,
        )
        for doc_id, title, coll, kind, body, refs, doc_kind in rows
    }


def search_text(db_path: Path, query: str, top_k: int = 5) -> str:
    """调试用：直接返回格式化后的检索结果。"""
    hits = search(db_path, query, top_k=top_k)
    if not hits:
        return "没有命中。"
    lines = []
    for hit in hits:
        lines.append(f"[{hit.kind_label}]《{hit.title}》（{hit.coll}）")
        lines.append(hit.body)
        lines.append("")
    return "\n".join(lines)
