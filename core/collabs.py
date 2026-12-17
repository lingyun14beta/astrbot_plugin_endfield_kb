"""联名资料库的只读查询，不依赖 AstrBot 的检索索引。"""

from __future__ import annotations

import json
import re
import sqlite3
from pathlib import Path
from typing import Any


def db_path(plugin: Any) -> Path:
    """联名库位置：默认与索引同目录，也允许配置绝对路径。"""
    configured = str(plugin.config.get("curated_path") or "").strip()
    if configured:
        return Path(configured)
    return Path(plugin.index_dir) / "curated.sqlite3"


def available(plugin: Any) -> bool:
    """联名库是否存在且可读。"""
    path = db_path(plugin)
    if not path.is_file():
        return False
    try:
        con = sqlite3.connect(f"file:{path.as_posix()}?mode=ro", uri=True)
        try:
            con.execute("SELECT 1 FROM collab_instances LIMIT 1")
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
    """联名库的 meta 与计数。"""
    if not available(plugin):
        return {}
    con = _connect(plugin)
    try:
        data = dict(con.execute("SELECT k, v FROM meta"))
    finally:
        con.close()
    return data


def _row(row: sqlite3.Row) -> dict[str, Any]:
    keys = row.keys()

    def field(name: str, default: str = "") -> str:
        return row[name] if name in keys else default

    return {
        "id": row["id"],
        "collab_id": row["collab_id"],
        "partner": row["partner"],
        "canonical_name": row["canonical_name"],
        "title": row["title"],
        "server": row["server_id"],
        "server_name": row["server_name"],
        "region": row["region_id"] or "",
        "region_name": row["region_name"] or "",
        "form": row["form"],
        "direction": row["direction"],
        "start_at": row["start_at"],
        "end_at": row["end_at"],
        "timezone": row["timezone"],
        "all_day": bool(row["all_day"]),
        "date_precision": row["date_precision"],
        "status": row["status"],
        "confidence": row["confidence"],
        "announcement_url": field("announcement_url"),
        "rewards": field("rewards"),
        "notes": row["notes"],
        "source_name": row["source_name"] or "",
        "source_url": row["source_url"] or "",
        "aliases": json.loads(row["aliases"] or "[]"),
        "description": field("description"),
    }


DIMENSIONS = (
    ("servers", "i.server_id"),
    ("regions", "i.region_id"),
    ("forms", "i.form"),
    ("directions", "i.direction"),
    ("statuses", "i.status"),
    ("confidences", "i.confidence"),
)

FORM_LABELS = {
    "game": "游戏内",
    "web": "网页",
    "offline": "线下",
    "merch": "商品",
    "platform": "平台",
}
DIRECTION_LABELS = {"two_way": "双向", "one_way": "单向"}
STATUS_LABELS = {
    "announced": "已公布",
    "upcoming": "即将开始",
    "live": "进行中",
    "ended": "已结束",
    "unknown": "时间未知",
}
CONFIDENCE_LABELS = {
    "confirmed": "官方确认",
    "community": "社区来源",
    "unverified": "未核实",
}
KIND_LABELS = {"event": "活动", "concert": "演出"}
REGION_EXTRA = {
    "cn": "国服 大陆",
    "jp": "日服",
    "kr": "韩服",
    "tw": "台服",
    "hk": "港服",
    "sea": "东南亚服 亚服",
    "th": "泰服",
    "id": "印尼服",
    "my": "马服",
    "sg": "新加坡服",
    "us": "美服",
    "ca": "加服",
    "eu": "欧服",
    "br": "巴服",
}
SERVER_EXTRA = {
    "cn": "国服",
    "global_asia": "亚服 国际服",
    "global_americas_europe": "欧美服 国际服",
}
GENERIC_TERMS = {
    "联名",
    "联动",
    "合作",
    "终末地",
    "明日方舟",
    "资料",
    "资料库",
    "查询",
    "列表",
    "全部",
    "所有",
    "最近",
    "最新",
    "目前",
    "现在",
    "今天",
    "今年",
    "哪些",
    "有哪些",
    "什么",
    "什么时候",
    "时候",
    "怎么",
    "怎么样",
    "多少",
    "情况",
    "信息",
    "一下",
    "看看",
    "相关",
    "活动",
    "时间",
    "日期",
}


def facets(
    plugin: Any,
    q: str = "",
    server: str = "",
    region: str = "",
    form: str = "",
    direction: str = "",
    status: str = "",
    confidence: str = "",
) -> dict[str, list[dict[str, Any]]]:
    """返回各维度计数；每个维度不计自身筛选，便于继续切换。

    Args:
        plugin: 插件实例。
        q: 关键词，匹配名称、别名、备注。
        server: 服务器筛选。
        region: 地区筛选。
        form: 形式筛选。
        direction: 方向筛选。
        status: 状态筛选。
        confidence: 可信度筛选。
    """
    if not available(plugin):
        return {}
    filters = {
        "servers": server,
        "regions": region,
        "forms": form,
        "directions": direction,
        "statuses": status,
        "confidences": confidence,
    }
    base_clauses: list[str] = []
    base_params: list[Any] = []
    if q:
        like = f"%{q}%"
        base_clauses.append(
            "(i.title LIKE ? OR c.canonical_name LIKE ? OR c.partner LIKE ?"
            " OR c.aliases LIKE ? OR i.notes LIKE ?)"
        )
        base_params.extend([like] * 5)

    con = _connect(plugin)
    try:
        out: dict[str, list[dict[str, Any]]] = {}
        for key, column in DIMENSIONS:
            clauses = list(base_clauses)
            params = list(base_params)
            for other, other_column in DIMENSIONS:
                if other == key:
                    continue
                value = filters.get(other) or ""
                if value:
                    clauses.append(f"{other_column} = ?")
                    params.append(value)
            if key == "regions":
                clauses.append(f"{column} IS NOT NULL")
            where = f" WHERE {' AND '.join(clauses)}" if clauses else ""
            sql = (
                f"SELECT {column} AS name, count(*) AS count"
                " FROM collab_instances i"
                " JOIN collabs c ON c.id = i.collab_id"
                f"{where}"
                f" GROUP BY {column} ORDER BY count(*) DESC"
            )
            try:
                out[key] = [dict(row) for row in con.execute(sql, params)]
            except sqlite3.Error:
                out[key] = []
        return out
    finally:
        con.close()


def forward_events(plugin: Any) -> list[dict[str, Any]]:
    """联名之外的前瞻条目；旧库没有这张表时返回空列表。"""
    if not available(plugin):
        return []
    con = _connect(plugin)
    try:
        exists = con.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='forward_events'"
        ).fetchone()
        if not exists:
            return []
        rows = con.execute(
            "SELECT f.id, f.title, f.kind, f.start_at, f.end_at, f.timezone,"
            " f.region, f.url, f.note, r.name AS region_name"
            " FROM forward_events f"
            " LEFT JOIN regions r ON r.id = f.region"
            " ORDER BY f.sort_order ASC, f.id ASC"
        ).fetchall()
        return [dict(row) for row in rows]
    finally:
        con.close()


def list_instances(
    plugin: Any,
    server: str = "",
    region: str = "",
    form: str = "",
    direction: str = "",
    status: str = "",
    confidence: str = "",
    q: str = "",
    limit: int = 200,
) -> list[dict[str, Any]]:
    """按服务器/地区/形式/方向/状态/可信度/关键词筛选联名落地。"""
    if not available(plugin):
        return []
    clauses: list[str] = []
    params: list[Any] = []
    if q:
        like = f"%{q}%"
        clauses.append(
            "(i.title LIKE ? OR c.canonical_name LIKE ? OR c.partner LIKE ?"
            " OR c.aliases LIKE ? OR i.notes LIKE ?)"
        )
        params.extend([like] * 5)
    for column, value in (
        ("i.server_id", server),
        ("i.region_id", region),
        ("i.form", form),
        ("i.direction", direction),
        ("i.status", status),
        ("i.confidence", confidence),
    ):
        if value:
            clauses.append(f"{column} = ?")
            params.append(value)
    where = f" WHERE {' AND '.join(clauses)}" if clauses else ""
    con = _connect(plugin)
    try:
        rows = con.execute(
            "SELECT i.*, c.partner, c.canonical_name, c.aliases,"
            " c.description,"
            " s.name AS server_name, r.name AS region_name,"
            " src.name AS source_name, src.url AS source_url"
            " FROM collab_instances i"
            " JOIN collabs c ON c.id = i.collab_id"
            " JOIN servers s ON s.id = i.server_id"
            " LEFT JOIN regions r ON r.id = i.region_id"
            " LEFT JOIN sources src ON src.id = i.source_id"
            f"{where}"
            " ORDER BY i.start_at IS NULL, i.start_at DESC, i.id ASC LIMIT ?",
            (*params, max(1, min(int(limit), 500))),
        ).fetchall()
        return [_row(row) for row in rows]
    finally:
        con.close()


def get_instance(plugin: Any, instance_id: str) -> dict[str, Any] | None:
    """取一条联名落地详情。"""
    if not available(plugin):
        return None
    con = _connect(plugin)
    try:
        row = con.execute(
            "SELECT i.*, c.partner, c.canonical_name, c.aliases,"
            " c.description,"
            " s.name AS server_name, r.name AS region_name,"
            " src.name AS source_name, src.url AS source_url"
            " FROM collab_instances i"
            " JOIN collabs c ON c.id = i.collab_id"
            " JOIN servers s ON s.id = i.server_id"
            " LEFT JOIN regions r ON r.id = i.region_id"
            " LEFT JOIN sources src ON src.id = i.source_id"
            " WHERE i.id = ?",
            (instance_id,),
        ).fetchone()
        return _row(row) if row else None
    finally:
        con.close()


def _search_terms(query: str) -> list[str]:
    """把问题拆成检索词；问句里的泛词不参与过滤。"""
    query = (query or "").strip().lower()
    if not query:
        return []
    try:
        import jieba

        parts = jieba.cut(query)
    except ImportError:
        parts = re.split(r"[\s,，、;；|/]+", query)
    asking_when = any(word in query for word in ("什么时候", "何时", "多久"))
    terms: list[str] = []
    for part in parts:
        word = re.sub(
            r"^[^0-9a-z\u4e00-\u9fff]+|[^0-9a-z\u4e00-\u9fff]+$", "", part.lower()
        )
        if len(word) < 2 or word in GENERIC_TERMS:
            continue
        if asking_when and word in {"开始", "结束"}:
            continue
        if word not in terms:
            terms.append(word)
    return terms


def _join_text(*values: Any) -> str:
    return " ".join(str(value) for value in values if value).lower()


def _instance_text(item: dict[str, Any]) -> str:
    aliases = " ".join(str(alias) for alias in item.get("aliases") or [])
    return _join_text(
        item.get("title"),
        item.get("canonical_name"),
        item.get("partner"),
        aliases,
        item.get("description"),
        item.get("notes"),
        item.get("rewards"),
        item.get("announcement_url"),
        item.get("server"),
        item.get("server_name"),
        SERVER_EXTRA.get(item.get("server") or "", ""),
        item.get("region"),
        item.get("region_name"),
        REGION_EXTRA.get(item.get("region") or "", ""),
        item.get("form"),
        FORM_LABELS.get(item.get("form") or "", ""),
        item.get("direction"),
        DIRECTION_LABELS.get(item.get("direction") or "", ""),
        item.get("status"),
        STATUS_LABELS.get(item.get("status") or "", ""),
        item.get("confidence"),
        CONFIDENCE_LABELS.get(item.get("confidence") or "", ""),
        item.get("source_name"),
        item.get("source_url"),
        "联名 联动",
    )


def _forward_text(event: dict[str, Any]) -> str:
    return _join_text(
        event.get("title"),
        event.get("note"),
        event.get("url"),
        event.get("region"),
        event.get("region_name"),
        REGION_EXTRA.get(event.get("region") or "", ""),
        event.get("kind"),
        KIND_LABELS.get(event.get("kind") or "", ""),
        "前瞻",
    )


def _score(text: str, terms: list[str]) -> int | None:
    if not terms:
        return 0
    if any(term not in text for term in terms):
        return None
    return sum(text.count(term) for term in terms)


def search(plugin: Any, query: str, limit: int = 5) -> list[dict[str, Any]]:
    """在联名和前瞻条目里按关键词检索。

    Args:
        plugin: 插件实例。
        query: 品牌名、活动名、地区或形式等关键词。
        limit: 返回条数。

    Returns:
        按相关度排序的命中，每项带 ``type`` 和 ``item``。
    """
    if not available(plugin):
        return []
    terms = _search_terms(query)
    limit = max(1, min(int(limit), 10))
    scored: list[tuple[int, int, dict[str, Any]]] = []
    for order, item in enumerate(list_instances(plugin, limit=500)):
        score = _score(_instance_text(item), terms)
        if score is not None:
            scored.append((score, order, {"type": "collab", "item": item}))
    for offset, event in enumerate(forward_events(plugin)):
        score = _score(_forward_text(event), terms)
        if score is not None:
            scored.append((score, 500 + offset, {"type": "forward", "item": event}))
    scored.sort(key=lambda row: (-row[0], row[1]))
    return [entry for _, _, entry in scored[:limit]]


def _date_range(item: dict[str, Any]) -> str:
    start = item.get("start_at") or ""
    end = item.get("end_at") or ""
    if start and end:
        return f"{start} ~ {end}"
    if start:
        return f"{start} 起（结束时间未知）"
    if end:
        return f"至 {end}"
    return "时间未知"


def format_for_llm(
    hits: list[dict[str, Any]],
    query: str,
    max_chars: int = 1800,
) -> str:
    """把联名库命中整理成模型可读的文本。"""
    try:
        budget = int(max_chars or 1800)
    except (TypeError, ValueError):
        budget = 1800
    budget = max(200, min(budget, 8000))
    lines = [f"联名库检索「{query}」命中 {len(hits)} 条（《明日方舟：终末地》）："]
    used = 0
    for index, hit in enumerate(hits, 1):
        item = hit.get("item") or {}
        details: list[str] = []
        if hit.get("type") == "forward":
            title = item.get("title") or item.get("id") or ""
            head = f"\n[{index}] [前瞻]《{title}》"
            kind = KIND_LABELS.get(item.get("kind") or "", item.get("kind") or "")
            if kind:
                details.append(f"类型：{kind}")
            details.append(f"时间：{_date_range(item)}")
            region = item.get("region_name") or item.get("region") or ""
            if region:
                details.append(f"地区：{region}")
            if item.get("note"):
                details.append(f"备注：{item['note']}")
            if item.get("url"):
                details.append(f"链接：{item['url']}")
        else:
            title = (
                item.get("title") or item.get("canonical_name") or item.get("id") or ""
            )
            partner = item.get("partner") or ""
            head = f"\n[{index}] [联名]《{title}》"
            if partner:
                head += f" · {partner}"
            when = _date_range(item)
            if item.get("timezone") and when != "时间未知":
                when += f"（{item['timezone']}）"
            status = STATUS_LABELS.get(
                item.get("status") or "", item.get("status") or "未知"
            )
            details.append(f"时间：{when} · 状态：{status}")
            form = FORM_LABELS.get(item.get("form") or "", item.get("form") or "")
            direction = DIRECTION_LABELS.get(
                item.get("direction") or "", item.get("direction") or ""
            )
            details.append(
                f"服务器：{item.get('server_name') or '-'} · "
                f"地区：{item.get('region_name') or '-'} · "
                f"形式：{form or '-'} · 方向：{direction or '-'}"
            )
            confidence = CONFIDENCE_LABELS.get(
                item.get("confidence") or "", item.get("confidence") or ""
            )
            if confidence:
                details.append(f"可信度：{confidence}")
            aliases = [alias for alias in item.get("aliases") or [] if alias]
            if aliases:
                details.append(f"别名：{' / '.join(aliases)}")
            if item.get("description"):
                details.append(f"简介：{item['description']}")
            if item.get("rewards"):
                details.append(f"奖励：{item['rewards']}")
            if item.get("notes"):
                details.append(f"备注：{item['notes']}")
            if item.get("announcement_url"):
                details.append(f"公告：{item['announcement_url']}")
            source_name = item.get("source_name") or ""
            source_url = item.get("source_url") or ""
            if source_name or source_url:
                details.append(f"来源：{source_name} {source_url}".rstrip())
        block = "\n".join([head, *details])
        remain = budget - used
        if remain <= 80:
            break
        if len(block) > remain:
            block = block[:remain].rstrip() + "…"
        lines.append(block)
        used += len(block)
    lines.append(
        "\n（以上来自联名资料库；[联名] 为品牌联动落地，[前瞻] 为联名之外的前瞻条目，"
        "均不来自剧情索引或 YunWiki。）"
    )
    return "\n".join(lines)
