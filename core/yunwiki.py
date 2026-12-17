"""YunWiki 页面库的只读查询。

独立于剧情索引：单独一个 yunwiki.sqlite3，单独一个页面，单独一个检索工具；
内容不进入剧情库，也不参与向量嵌入。
"""

from __future__ import annotations

import json
import re
import sqlite3
from pathlib import Path
from typing import Any

TERM_RE = re.compile(r"[\u4e00-\u9fffA-Za-z0-9]")


def db_path(plugin: Any) -> Path:
    """YunWiki 库位置：默认与索引同目录，也允许配置绝对路径。"""
    configured = str(plugin.config.get("yunwiki_path") or "").strip()
    if configured:
        return Path(configured)
    return Path(plugin.index_dir) / "yunwiki.sqlite3"


def available(plugin: Any) -> bool:
    """YunWiki 库是否存在且可读。"""
    path = db_path(plugin)
    if not path.is_file():
        return False
    try:
        con = sqlite3.connect(f"file:{path.as_posix()}?mode=ro", uri=True)
        try:
            con.execute("SELECT 1 FROM pages LIMIT 1")
        finally:
            con.close()
    except sqlite3.Error:
        return False
    return True


def _connect(plugin: Any) -> sqlite3.Connection:
    path = db_path(plugin)
    con = sqlite3.connect(f"file:{path.as_posix()}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    return con


def meta(plugin: Any) -> dict[str, str]:
    """页面库的 meta（页面数、字数、构建时间等）。"""
    if not available(plugin):
        return {}
    con = _connect(plugin)
    try:
        return dict(con.execute("SELECT k, v FROM meta"))
    finally:
        con.close()


def facets(plugin: Any, query: str = "") -> list[dict[str, Any]]:
    """按分类统计页数；给了关键词时只统计命中的页面。"""
    if not available(plugin):
        return []
    terms = tokenize(query) if query else []
    con = _connect(plugin)
    try:
        if terms:
            expression = " OR ".join(f'"{term}"' for term in terms)
            rows = con.execute(
                "SELECT p.category, p.category_label, count(*) AS count,"
                " sum(p.chars) AS chars"
                " FROM fts f JOIN pages p ON p.slug = f.slug"
                " WHERE fts MATCH ?"
                " GROUP BY p.category ORDER BY count(*) DESC",
                (expression,),
            ).fetchall()
        else:
            rows = con.execute(
                "SELECT category, category_label, count(*) AS count, sum(chars) AS chars"
                " FROM pages GROUP BY category ORDER BY count(*) DESC"
            ).fetchall()
        return [dict(row) for row in rows]
    finally:
        con.close()


def _brief(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "slug": row["slug"],
        "title": row["title"],
        "category": row["category"],
        "category_label": row["category_label"],
        "chars": row["chars"],
        "updated_at": row["updated_at"],
    }


def pages(
    plugin: Any,
    category: str = "",
    limit: int = 500,
) -> list[dict[str, Any]]:
    """按分类列出页面（不带正文）。"""
    if not available(plugin):
        return []
    clauses = []
    params: list[Any] = []
    if category:
        clauses.append("category = ?")
        params.append(category)
    where = f" WHERE {' AND '.join(clauses)}" if clauses else ""
    con = _connect(plugin)
    try:
        rows = con.execute(
            "SELECT slug, title, category, category_label, chars, updated_at"
            f" FROM pages{where} ORDER BY category, title LIMIT ?",
            (*params, max(1, min(int(limit), 1000))),
        ).fetchall()
        return [_brief(row) for row in rows]
    finally:
        con.close()


def page(plugin: Any, slug: str) -> dict[str, Any] | None:
    """取一页的完整内容（块结构 + 纯文本）。"""
    if not available(plugin):
        return None
    con = _connect(plugin)
    try:
        row = con.execute(
            "SELECT slug, title, category, category_label, src_path, updated_at,"
            " chars, blocks, text FROM pages WHERE slug = ?",
            (slug,),
        ).fetchone()
    finally:
        con.close()
    if row is None:
        return None
    item = dict(row)
    try:
        item["blocks"] = json.loads(item.get("blocks") or "[]")
    except ValueError:
        item["blocks"] = []
    return item


def title_map(plugin: Any) -> dict[str, str]:
    """返回「规范化标题 → slug」映射，供页内链接解析。

    规范化只去掉空格：wikitext 里写的是 ``[[剧情·归途]]``，库里的标题
    是 ``剧情 · 归途``。
    """
    if not available(plugin):
        return {}
    con = _connect(plugin)
    try:
        rows = con.execute("SELECT title, slug FROM pages").fetchall()
    finally:
        con.close()
    return {
        str(row["title"]).replace(" ", ""): str(row["slug"]) for row in rows
    }


def tokenize(text: str) -> list[str]:
    """jieba 切词，和剧情索引、构建脚本保持一致。"""
    import jieba

    words: list[str] = []
    for word in jieba.cut(text or ""):
        word = word.strip().lower()
        if len(word) < 2 or not TERM_RE.search(word):
            continue
        words.append(word)
    return words


def search(
    plugin: Any,
    query: str,
    category: str = "",
    limit: int = 20,
) -> list[dict[str, Any]]:
    """在 YunWiki 页面里做 BM25 检索。

    Args:
        plugin: 插件实例（提供配置与索引目录）。
        query: 检索词或片段。
        category: 限定分类，空串表示全部。
        limit: 返回条数。

    Returns:
        命中页面（含 snippet），按相关度排序。
    """
    if not available(plugin):
        return []
    terms = tokenize(query)
    con = _connect(plugin)
    try:
        if not terms:
            rows = con.execute(
                "SELECT slug, title, category, category_label, chars, updated_at,"
                " substr(text, 1, 160) AS snippet"
                " FROM pages WHERE text LIKE ? LIMIT ?",
                (f"%{query}%", max(1, min(int(limit), 50))),
            ).fetchall()
            return [dict(row) for row in rows]

        expression = " OR ".join(f'"{term}"' for term in terms)
        params: list[Any] = [expression]
        clause = ""
        if category:
            clause = " AND f.category = ?"
            params.append(category)
        params.append(max(1, min(int(limit), 50)))
        rows = con.execute(
            "SELECT p.slug, p.title, p.category, p.category_label, p.chars,"
            " p.updated_at, p.text FROM fts f JOIN pages p ON p.slug = f.slug"
            f" WHERE fts MATCH ?{clause} ORDER BY bm25(fts) LIMIT ?",
            params,
        ).fetchall()
        out = []
        for row in rows:
            item = dict(row)
            text = item.pop("text") or ""
            item["snippet"] = _snippet(text, terms)
            out.append(item)
        return out
    finally:
        con.close()


def format_for_llm(
    plugin: Any,
    hits: list[dict[str, Any]],
    query: str,
    max_chars: int = 1800,
) -> str:
    """把命中页面整理成模型可读的文本。"""
    try:
        budget = int(max_chars or 1800)
    except (TypeError, ValueError):
        budget = 1800
    budget = max(200, min(budget, 8000))
    lines = [f"YunWiki 检索「{query}」命中 {len(hits)} 页（独立页面库）："]
    used = 0
    for index, hit in enumerate(hits, 1):
        head = (
            f"\n[{index}] [{hit.get('category_label', '')}]"
            f"《{hit.get('title', '')}》"
        )
        detail = page(plugin, str(hit.get("slug") or ""))
        body = ((detail or {}).get("text") or hit.get("snippet") or "").strip()
        remain = budget - used - len(head)
        if remain <= 80:
            break
        if len(body) > remain:
            body = body[:remain] + "…"
        lines.append(head + "\n" + body)
        used += len(head) + len(body)
    lines.append(
        "\n（以上来自 YunWiki 页面库；它独立于剧情索引，"
        "引用具体内容时请以页面为准。）"
    )
    return "\n".join(lines)


def _snippet(text: str, terms: list[str], width: int = 120) -> str:
    """取包含命中词的片段。"""
    flat = " ".join(text.split())
    position = -1
    for term in terms:
        found = flat.find(term)
        if found != -1 and (position == -1 or found < position):
            position = found
    if position == -1:
        return flat[:width]
    start = max(0, position - 30)
    end = min(len(flat), start + width)
    prefix = "…" if start else ""
    suffix = "…" if end < len(flat) else ""
    return f"{prefix}{flat[start:end]}{suffix}"
