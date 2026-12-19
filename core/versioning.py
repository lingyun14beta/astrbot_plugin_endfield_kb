"""版本号与下载源相关的纯逻辑，不依赖 AstrBot。"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from .. import index_fetch

GH_BASE = "https://github.com/lingyun14beta/astrbot-endfield-kb-index"
MS_BASE = "https://www.modelscope.cn/api/v1/datasets/lingyun14/astrbot-endfield-kb-index"
DEFAULT_MANIFEST_URLS = (
    f"{GH_BASE}/releases/latest/download/manifest.json\n"
    f"{MS_BASE}/repo?Revision=master&FilePath=manifest.json"
)
DEFAULT_INDEX_URLS = (
    f"{GH_BASE}/releases/latest/download/endfield_kb-latest.sqlite3.zip\n"
    f"{MS_BASE}/repo?Revision=master&FilePath=endfield_kb-latest.sqlite3.zip"
)
SUPPORTED_DB_WINDOW = 3
SUPPORTED_MANIFEST_VERSION = 1


def plugin_version() -> str:
    """从 metadata.yaml 读取当前插件版本，读不到时返回空串。"""
    path = Path(__file__).resolve().parent.parent / "metadata.yaml"
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return ""
    match = re.search(r"^version:\s*[\"']?v?([0-9][^\s\"']*)", text, re.M)
    return match.group(1) if match else ""


def db_sequence(value: object) -> int:
    """把 ``db_sequence``、``index_version`` 或 ``release_id`` 归一成序号。

    优先使用显式整数；否则取末尾的 ``-rN``。``1.8.0-r1`` 这种游戏版本
    不能直接当全局序号，应该由发布清单显式写 ``db_sequence``。
    """
    if isinstance(value, int):
        return value
    text = str(value or "").strip()
    if text.isdigit():
        return int(text)
    match = re.search(r"(?:^|-)r(\d+)$", text, re.I)
    return int(match.group(1)) if match else 0


def local_db_sequence(
    meta: dict[str, Any], current: dict[str, Any] | None = None
) -> int:
    """读取本地索引的数据库序号。

    依次参考数据库与 ``current.json`` 的显式序号、已安装发布标识和旧索引的
    ``index_version``。旧安装的剧情库可能仍是更早的修订号，直接拿它和远端
    比较会误判，例如装了 r8 但剧情库还写着 r3。
    """
    current = current or {}
    return max(
        db_sequence(meta.get("db_sequence")),
        db_sequence(current.get("db_sequence")),
        db_sequence(current.get("release_id")),
        db_sequence(meta.get("index_version") or meta.get("release")),
    )


def compatibility(
    manifest: dict[str, Any],
    meta: dict[str, Any],
    current_plugin: str,
    current: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """判断远端清单能否被当前插件和本地数据库接受。

    Args:
        manifest: 更新清单。
        meta: 本地索引的 meta 表内容。
        current_plugin: 当前插件版本。
        current: 本地 ``current.json`` 内容，旧安装可以省略。

    Returns:
        含 ok、reason、local_sequence、remote_sequence、minimum_sequence、
        minimum_plugin 的字典。
    """
    remote = db_sequence(manifest.get("db_sequence")) or db_sequence(
        manifest.get("release_id")
    )
    minimum = db_sequence(manifest.get("compatible_since"))
    local = local_db_sequence(meta, current)
    minimum_plugin = str(
        manifest.get("min_plugin_version") or manifest.get("plugin_min_version") or ""
    ).strip()
    manifest_version = int(manifest.get("manifest_version") or 1)

    def result(ok: bool, reason: str = "") -> dict[str, Any]:
        return {
            "ok": ok,
            "reason": reason,
            "local_sequence": local,
            "remote_sequence": remote,
            "minimum_sequence": minimum,
            "minimum_plugin": minimum_plugin,
            "manifest_version": manifest_version,
        }

    if manifest_version > SUPPORTED_MANIFEST_VERSION:
        return result(
            False,
            f"清单格式版本 {manifest_version} 高于当前插件支持的 "
            f"{SUPPORTED_MANIFEST_VERSION}",
        )
    if minimum_plugin and not current_plugin:
        return result(False, "无法识别当前插件版本，已跳过")
    if minimum_plugin and current_plugin:
        if compare(current_plugin, minimum_plugin) < 0:
            return result(
                False,
                f"需要插件 ≥ {minimum_plugin}，当前 {current_plugin}",
            )
    if minimum and not local:
        return result(False, "无法识别本地数据库版本，请重新安装最新数据库")
    if minimum and local < minimum:
        return result(
            False,
            f"本地数据库序号 {local} 低于兼容下限 {minimum}，请重新安装最新数据库",
        )
    if remote and local and remote < local:
        return result(False, f"远端数据库序号 {remote} 低于本地 {local}，已取消降级")
    return result(True)



def version_key(value: str) -> str:
    """版本比较用：保留 semver 后缀，例如 1.6.3-beta、1.6.3-r1。"""
    match = re.search(r"(\d+\.\d+\.\d+)(-[0-9A-Za-z.]+)?", value or "")
    if not match:
        return (value or "").strip().lower()
    return f"{match.group(1)}{(match.group(2) or '')}".lower()


def release_hint_from_name(value: str) -> str:
    """从索引文件名或链接里取出版本号，供手动导入判断发布标识。"""
    name = Path(str(value or "")).name
    for suffix in (".zip", ".gz", ".sqlite3"):
        if name.lower().endswith(suffix):
            name = name[: -len(suffix)]
    match = re.search(r"(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)", name)
    return match.group(1) if match else ""


def compare(left: str, right: str) -> int:
    """按数字段比较两个版本号。

    Args:
        left: 左侧版本。
        right: 右侧版本。

    Returns:
        left 小于 / 等于 / 大于 right 时分别为 -1 / 0 / 1。
    """
    def key(value: str) -> tuple[list[int], str]:
        numbers = [int(part) for part in re.findall(r"\d+", value or "")]
        return numbers, (value or "").lower()

    left_key, right_key = key(left), key(right)
    if left_key < right_key:
        return -1
    if left_key > right_key:
        return 1
    return 0


def repair_url_value(value: object) -> list[str] | None:
    """把字符串或被拆成单字符的列表还原成地址列表。

    Args:
        value: 配置里读到的原值。

    Returns:
        修好后的地址列表；本来就正常时返回 None，表示无需改动。
    """
    if isinstance(value, str):
        return index_fetch.parse_urls(value)
    if (
        isinstance(value, list)
        and len(value) > 8
        and all(isinstance(item, str) and len(item) == 1 for item in value)
        and "://" in "".join(str(item) for item in value)
    ):
        return index_fetch.parse_urls("".join(str(item) for item in value))
    return None


def custom_urls(config: dict[str, Any], key: str) -> list[str]:
    """自定义源开关打开时返回用户填的地址，否则返回空表。"""
    if not config.get("custom_sources"):
        return []
    return index_fetch.parse_urls(config.get(key))


def manifest_urls(config: dict[str, Any]) -> list[str]:
    """更新清单地址，自定义优先，否则用内置。"""
    return custom_urls(config, "manifest_urls") or index_fetch.parse_urls(
        DEFAULT_MANIFEST_URLS
    )


def zip_urls(config: dict[str, Any]) -> list[str]:
    """索引下载地址，自定义优先，否则用内置。"""
    return custom_urls(config, "index_urls") or index_fetch.parse_urls(
        DEFAULT_INDEX_URLS
    )
