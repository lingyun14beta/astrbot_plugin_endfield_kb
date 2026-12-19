"""索引安装与升级：清单、下载、校验、切换。"""

from __future__ import annotations

import asyncio
import re
import shutil
from pathlib import Path
from typing import Any

from .. import index_fetch
from ..endfield_kb import SCHEMA_VERSION
from ..index_store import (
    IndexValidationError,
    classify_members,
    extract_members,
    install,
    install_yunwiki,
    install_curated,
    read_current,
)
from . import versioning


class Updater:
    """索引更新服务，依赖插件的配置、目录与重载回调。"""

    def __init__(self, plugin: Any) -> None:
        self.plugin = plugin

    @property
    def config(self) -> dict[str, Any]:
        """插件配置。"""
        return self.plugin.config

    @property
    def index_dir(self) -> Path:
        """索引目录。"""
        return self.plugin.index_dir

    def _curated_external(self) -> bool:
        """配置里指定了 curated_path 时，联名库由用户自己管。"""
        return bool(str(self.config.get("curated_path") or "").strip())

    def _yunwiki_external(self) -> bool:
        """配置里指定了 yunwiki_path 时，YunWiki 库由用户自己管。"""
        return bool(str(self.config.get("yunwiki_path") or "").strip())

    def _yunwiki_missing(self) -> bool:
        """远端带 YunWiki 库、本地却没有时返回 True。"""
        if self._yunwiki_external():
            return False
        return not (self.index_dir / "yunwiki.sqlite3").is_file()

    def _curated_missing(self) -> bool:
        """远端带联名库、本地却没有时返回 True。"""
        if self._curated_external():
            return False
        return not (self.index_dir / "curated.sqlite3").is_file()

    def manifest_urls(self) -> list[str]:
        """更新清单地址。"""
        return versioning.manifest_urls(self.config)

    def zip_urls(self) -> list[str]:
        """索引下载地址。"""
        return versioning.zip_urls(self.config)

    def install_from_file(
        self, path: Path, release_hint: str = "", db_sequence: int | None = None
    ) -> dict[str, Any]:
        """校验并安装一个本地索引文件（zip/gz/sqlite3）。

        Args:
            path: 待安装文件。
            release_hint: 清单里的版本标识，优先于库内 meta。
            db_sequence: 清单里的数据库序号；手动安装时可省略。

        Returns:
            安装结果：文件名、篇数、版本，以及是否同时装了联名库。

        Raises:
            IndexValidationError: 文件损坏或版本不兼容。
        """
        work = self.index_dir / ".import"
        shutil.rmtree(work, ignore_errors=True)
        work.mkdir(parents=True, exist_ok=True)
        try:
            members = extract_members(path, work)
            found = classify_members(members, SCHEMA_VERSION)
            story = found["story"]
            meta = found["story_meta"]
            curated = found["curated"]
            curated_meta = found["curated_meta"]
            yunwiki = found["yunwiki"]
            yunwiki_meta = found["yunwiki_meta"]
            if story is None or meta is None:
                raise IndexValidationError("没有找到剧情索引（联名库现在随索引包一起下发）")
            hint = release_hint or str(
                meta.get("package_release")
                or meta.get("index_version")
                or meta.get("release")
                or ""
            )
            key = versioning.version_key(hint)
            sequence = (
                versioning.db_sequence(db_sequence)
                or versioning.db_sequence(meta.get("db_sequence"))
                or versioning.db_sequence(hint)
            )
            label = (
                f"endfield-{key}"
                if re.fullmatch(r"\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?", key or "")
                else "manual"
            )
            installed = install(
                story,
                self.index_dir,
                label,
                SCHEMA_VERSION,
                move_source=True,
                db_sequence=sequence or None,
            )
            curated_installed = False
            if curated is not None and not self._curated_external():
                install_curated(curated, self.index_dir)
                curated_installed = True
            yunwiki_installed = False
            if yunwiki is not None and not self._yunwiki_external():
                install_yunwiki(yunwiki, self.index_dir)
                yunwiki_installed = True
            self.plugin._load_index()
            return {
                "ok": True,
                "file": installed.name,
                "release": key or label,
                "db_sequence": sequence,
                "documents": meta.get("_documents") or meta.get("documents"),
                "curated": curated_installed,
                "curated_collabs": (curated_meta or {}).get("collabs"),
                "curated_instances": (curated_meta or {}).get("_instances"),
                "yunwiki": yunwiki_installed,
                "yunwiki_pages": (yunwiki_meta or {}).get("_pages"),
            }
        finally:
            shutil.rmtree(work, ignore_errors=True)

    async def check_update(self) -> dict[str, Any]:
        """比较本地与远端版本，不下载；同时检查插件/数据库兼容性。"""
        manifest, source = await index_fetch.fetch_manifest(self.manifest_urls())
        current_meta = read_current(self.index_dir) or {}
        current = self.plugin.local_release or versioning.version_key(
            self.plugin.meta.get("index_version") or self.plugin.meta.get("release", "")
        )
        if not manifest:
            return {
                "ok": True,
                "remote": None,
                "current": current,
                "up_to_date": True,
                "compatible": False,
                "message": "无法获取更新清单（网络或镜像不可达）",
            }
        compat = versioning.compatibility(
            manifest, self.plugin.meta, versioning.plugin_version(), current_meta
        )
        remote_key = versioning.version_key(str(manifest.get("release_id") or ""))
        remote_curated = manifest.get("curated") if manifest else None
        remote_yunwiki = manifest.get("yunwiki") if manifest else None
        message = ""
        if not compat["ok"]:
            message = f"新索引暂不可用：{compat['reason']}"
        return {
            "ok": True,
            "current": current,
            "remote": {
                "release": remote_key,
                "documents": manifest.get("documents"),
                "size": manifest.get("size"),
                "built_at": manifest.get("built_at"),
                "db_sequence": compat["remote_sequence"],
                "compatible_since": compat["minimum_sequence"],
                "min_plugin_version": compat["minimum_plugin"],
                "curated": remote_curated,
                "yunwiki": remote_yunwiki,
            },
            "up_to_date": bool(current) and remote_key == current and compat["ok"],
            "curated_missing": bool(compat["ok"]) and bool(remote_curated) and self._curated_missing(),
            "yunwiki_missing": bool(compat["ok"]) and bool(remote_yunwiki) and self._yunwiki_missing(),
            "compatible": compat["ok"],
            "compatibility_reason": compat["reason"],
            "message": message,
            "source": source,
        }

    async def apply_update(self) -> dict[str, Any]:
        """下载并安装最新索引；已最新、不兼容或远端更旧时不下载。"""
        manifest, _ = await index_fetch.fetch_manifest(self.manifest_urls())
        current_meta = read_current(self.index_dir) or {}
        current = self.plugin.local_release or versioning.version_key(
            self.plugin.meta.get("index_version") or self.plugin.meta.get("release", "")
        )
        if manifest:
            compat = versioning.compatibility(
                manifest, self.plugin.meta, versioning.plugin_version(), current_meta
            )
            if not compat["ok"]:
                return {
                    "ok": False,
                    "message": f"新索引不可用：{compat['reason']}",
                }
            remote = versioning.version_key(str(manifest.get("release_id") or ""))
            has_curated = bool(manifest.get("curated"))
            has_yunwiki = bool(manifest.get("yunwiki"))
            if (
                remote
                and current
                and remote == current
                and not (has_curated and self._curated_missing())
                and not (has_yunwiki and self._yunwiki_missing())
            ):
                return {
                    "ok": True,
                    "up_to_date": True,
                    "release": remote,
                    "message": f"已是最新：{remote}",
                }
            if remote and current and versioning.compare(remote, current) < 0:
                return {
                    "ok": False,
                    "message": f"远端版本 {remote} 比本地 {current} 旧，已取消",
                }

        urls = index_fetch.parse_urls(manifest.get("urls")) if manifest else []
        sha = str(manifest.get("sha256") or "") if manifest else ""
        if not urls:
            urls = self.zip_urls()
        if not urls:
            return {"ok": False, "message": "没有配置下载地址"}

        data = await index_fetch.download(urls, sha)
        target = self.index_dir / ".download.zip"
        target.write_bytes(data)
        try:
            hint = str(manifest.get("release_id") or "") if manifest else ""
            sequence = (
                versioning.db_sequence(manifest.get("db_sequence")) if manifest else 0
            )
            return await asyncio.to_thread(self.install_from_file, target, hint, sequence)
        finally:
            target.unlink(missing_ok=True)
