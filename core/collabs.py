"""联名资料库的只读查询，不依赖 AstrBot 的检索索引。"""

from __future__ import annotations

import json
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
    }


def facets(plugin: Any) -> dict[str, list[dict[str, Any]]]:
    """服务器、地区、形式、方向的计数。"""
    if not available(plugin):
        return {}
    con = _connect(plugin)
    try:
        out: dict[str, list[dict[str, Any]]] = {}
        for key, sql in (
            ("servers", "SELECT server_id AS name, count(*) AS count"
                        " FROM collab_instances GROUP BY server_id ORDER BY count(*) DESC"),
            ("regions", "SELECT region_id AS name, count(*) AS count"
                        " FROM collab_instances WHERE region_id IS NOT NULL"
                        " GROUP BY region_id ORDER BY count(*) DESC"),
            ("forms", "SELECT form AS name, count(*) AS count"
                      " FROM collab_instances GROUP BY form ORDER BY count(*) DESC"),
            ("directions", "SELECT direction AS name, count(*) AS count"
                           " FROM collab_instances GROUP BY direction"),
            ("confidences", "SELECT confidence AS name, count(*) AS count"
                            " FROM collab_instances GROUP BY confidence"),
        ):
            out[key] = [dict(row) for row in con.execute(sql)]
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
            "SELECT id, title, kind, start_at, end_at, timezone, region, url, note"
            " FROM forward_events ORDER BY sort_order ASC, id ASC"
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
