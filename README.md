# 终末地知识库 · AstrBot 插件

本地 BM25 检索《明日方舟：终末地》的中文剧情、档案与整理资料。不依赖嵌入模型，不需要联网，索引与插件分离。

- 代码仓库：<https://github.com/lingyun14beta/astrbot_plugin_endfield_kb>
- 索引仓库：<https://github.com/lingyun14beta/astrbot-endfield-kb-index>

- 17,056 篇 / 381 万字，覆盖剧情原文、中枢档案、角色档案与语音、PRTS 整理资料
- 原文带说话人，整理资料的出处单独存为元数据
- 附带独立的联名资料库（52 个联名 / 68 条落地，另有前瞻条目），与检索索引分开
- 附带独立的 YunWiki 页面库（531 页 / 66.8 万字），与检索索引分开
- 提供 LLM 工具、WebUI 控制台和 `zmd` 指令三种入口

## 特性

| 能力 | 说明 |
|---|---|
| 检索 | jieba 分词 + SQLite FTS5，BM25 排序；长原句、错字、OCR 噪声都能命中 |
| 检索单元 | 整篇文档（平均 200 余字，天然是一个场景），命中即可读全文 |
| 联名资料 | 独立的 `curated.sqlite3`：联名、落地、服务器/地区、形式、可信度、公告链接 |
| YunWiki 页面 | 独立的 `yunwiki.sqlite3`：剧情、任务、副本、图鉴、地区、玩法、系统、活动八类页面，按 wiki 结构渲染 |
| 说话人 | 对话行入库时拼上 `speaker_raw`，旁白与黑屏文本没有说话人 |
| 出处 | `（dlg_e12m2_2）` 这类引用从正文剥离，按序存进 `refs`，详情面板可展开 |
| 索引管理 | 多版本共存、`current.json` 指针、完整性校验、原子替换 |
| 默认零外部依赖 | 不需要 embedding、不需要 API key；语义检索是可选增强 |

## 安装

1. 把插件目录放到 `AstrBot/data/plugins/astrbot_plugin_endfield_kb/`
2. 安装依赖：`pip install jieba`（AstrBot 运行环境通常已自带）
3. 在 WebUI 插件页启用，或重启 AstrBot
4. 打开插件详情页的「终末地档案库」，进「维护」点「下载索引」

## 磁盘占用

| 阶段 | 占用 |
|---|---|
| 索引 zip（下载） | 15.3 MiB（含联名库与 YunWiki） |
| 单版本索引（解压后） | 44.4 MB（三个库） |
| 更新峰值（旧库 + 新库 + zip） | 约 104 MB |
| 保留两版（默认） | 89 MB |

**建议预留 150 MB**：解压、校验、原子替换都需要临时空间，44 MB 只够放一份解压后的库。

## 准备索引

插件**不附带索引，也不会在启动时自动下载**。首次启用只做本地扫描，找不到索引就把按钮切成「下载索引」，等你手动点。

三种方式任选：

### A. 页面按钮（推荐）

打开「终末地档案库」，进 **维护** 点 **下载索引**（约 15 MiB）。压缩包里同时有剧情索引、联名库和 YunWiki，下载、校验、解压、替换全自动，完成后底部状态线与「维护」里的数字立即刷新。

### B. 手动导入

在 **维护** 里点 **导入索引**，弹窗里二选一：

- **上传文件**：选择本地 `.zip` / `.gz` / `.sqlite3`（不超过 100 MB）
- **从链接导入**：填 GitHub Release 或 ModelScope 的直链，由服务器下载；只接受公网 https 地址

也可以自己下载后放进索引目录。下载地址：

```
https://github.com/lingyun14beta/astrbot-endfield-kb-index/releases/latest/download/endfield_kb-latest.sqlite3.zip
```

国内镜像：

```
https://www.modelscope.cn/api/v1/datasets/lingyun14/astrbot-endfield-kb-index/repo?Revision=master&FilePath=endfield_kb-latest.sqlite3.zip
```

不用解压，直接把 zip（或已经解压的 `.sqlite3`）放进：

```
AstrBot/data/plugin_data/astrbot_plugin_endfield_kb/index/
```

然后执行 `/zmd重载`。插件会自动解压、校验、切换；坏文件不会覆盖现有索引。

### C. 本地构建

需要本机有 PRTS 语料发布包：

```bash
python build_index.py                    # 自动找最新语料，构建并安装
python build_index.py --corpus <目录>     # 指定语料目录
python build_index.py --out <文件>        # 只构建，用于打包发布

# 写入本仓库自己的索引修订号（推荐），插件据此判断更新
python build_index.py --index-version 1.7.2-r5
```

约 40–80 秒，产出 40 MB 左右的 SQLite 文件。

### 索引目录结构

```
data/plugin_data/astrbot_plugin_endfield_kb/index/
├─ current.json                          # 指针：当前文件与版本
├─ endfield_kb-endfield-1.7.2-r5.sqlite3 # 当前索引
├─ curated.sqlite3                       # 联名库
├─ yunwiki.sqlite3                       # YunWiki 页面库
└─ endfield_kb-*.sqlite3.zip             # 待导入的压缩包（可选）
```

发现顺序：`current.json` → 目录内最新的库 → `.zip`/`.gz` 自动解压 → 旧路径迁移。

### 版本号

索引版本写成「语料版本 + 修订号」：

| 例子 | 含义 |
|---|---|
| `1.7.2-r5` | **当前索引**：一个压缩包装三个库，新增 YunWiki 页面库 |
| `1.7.2-r4` | 上一版：两个库，包内增加联名库 |
| `1.7.2-r3` | 历史版本：清理噪声、标题去重、引用解析、空集合回填；`doc_kind` 保留 |
| `1.7.2-r2` | 历史版本：增加 `doc_kind`，区分图鉴、短文、邮件、任务、提示、语音与互动 |
| `1.7.2-r1` | 历史版本：语料升到 1.7.2，新增武陵城、应龙关、景玉谷等区域 |
| `1.6.3-r3` | 历史版本：1.6.3 语料，增加内容形式 / 角色 / 活动元数据 |
| `1.6.3-r2` | 历史修订：清理游戏模板占位符，重新发布 |
| `1.6.3-r1` | 历史修订：第一次编译发布 |

修订号只表示「我们这边的优化」，不代表游戏或语料出了新版本。索引里写入 `meta.index_version` 标识剧情库修订；更新比较还会读取 `current.json` 的发布版本与数据库序号，旧安装没有这些字段时才回退到 `meta.index_version` 或语料 release 名。

### 兼容窗口

清单里新增三个兼容字段：

| 字段 | 作用 |
|---|---|
| `db_sequence` | 数据库序号，单调递增 |
| `compatible_since` | 允许升级的最旧数据库序号 |
| `min_plugin_version` | 允许升级的最低插件版本 |

插件默认按数据库序号保留最近三个（含当前）；r9 通过 `compatible_since` 放宽到 r3：

```
R8 → 支持 R6 / R7 / R8
R9 → 支持 R3–R9
```

本地数据库低于 `compatible_since`，或插件低于 `min_plugin_version` 时，`/zmd更新` 会拒绝下载并保留旧索引，提示重新安装最新数据库。

## 使用

### LLM 工具

`endfield_kb_search(query, top_k)`，由模型自行判断何时调用。返回带 `[原文]` / `[整理]` 标注的片段，整理类条目附「出处：…」。

`endfield_yunwiki_search(query, top_k)`：只查 YunWiki 页面库（剧情、任务、副本、图鉴、地区、玩法、系统、活动），不查剧情索引，也不参与向量嵌入。

`endfield_collab_search(query, top_k)`：只查联名资料库（`curated.sqlite3`），包含品牌联动落地记录与前瞻条目；不查剧情索引和 YunWiki，也不参与向量嵌入。

三个工具在插件实例化时通过 AstrBot 官方 `FunctionTool` + `context.add_llm_tools` 注册。AstrBot 4.30+ 使用 `astrbot.api` 导入路径，旧版自动回退到 `astrbot.core`。

### 指令

每个都是独立注册的指令，在 AstrBot 的指令列表里逐条可见：

| 指令 | 作用 |
|---|---|
| `/zmd <关键词>` | 检索，可直接贴原文片段；开启出图时返回卡片 |
| `/zmd文字 <关键词>` | 强制文本结果，不经过出图 |
| `/zmd` | 不带关键词时显示索引状态 |
| `/zmd状态` | 篇数、语料版本、索引版本与体积 |
| `/zmd重载` | 重新扫描本地索引（管理员） |
| `/zmd更新` | 检查并安装最新索引（管理员） |
| `/zmd帮助` | 列出全部指令 |
| `/zmd订阅` | 当前会话加入版本推送（管理员） |
| `/zmd退订` | 移出版本推送（管理员） |
| `/zmd推送状态` | 订阅列表、已记录/已推送版本与最近检查时间（管理员） |
| `/zmd向量` | 构建语义向量索引（管理员） |
| `/zmd向量状态` | 向量索引与可用嵌入模型（管理员） |
| `/collabs` | 列出联名，可按服务器 / 地区 / 形式筛选 |
| `/collab <id>` | 查看单条联名落地详情 |

旧的 `/zmd 重载`、`/zmd 帮助` 这类写法会提示改用的新指令，不再当作检索词。

### WebUI 控制台

插件详情页打开「终末地档案库」。三栏：左边索引、中间结果、右边原文，三栏各自滚动，正文再长也不会把整页拉长。

顶部是命令带：

- **检索框**：粘贴原文片段或输入关键词，回车检索。按 `/` 聚焦，`Esc` 退出
- **命令**（`Ctrl`+`K`）：最近检索、分类跳转、维护入口
- **维护**：检索设置与索引信息。关键词改写、语义检索、每页上限，以及篇目 / 字数 / 出处 / 体积 / 构建时间 / 版本

左栏是索引：全部 / 剧情原文 / 中枢档案 / 整理资料 / 角色资料，每项带篇数，点一下按分类列出条目。选中分类后展开二级筛选：

- **剧情原文**：内容形式（对话 / 无线电 / 环境对白 / 图鉴 / 短文 / SNS / 黑屏）
- **角色资料**：先选子类（角色百科 / 角色活动 / 角色档案 / 角色语音），再按角色搜索；角色活动还能按活动筛选
- **中枢档案 / 整理资料**：按集合筛选，如纸信记录、地点、NPC
- 旧索引没有这些列时，二级筛选会自动隐藏，不影响正常浏览

中栏结果 10 条一页。命中词在摘要里标黄，摘要取命中位置附近而不是永远截前两行；每行给出字数与命中处数。

右栏是原文：标题 + 类型 / 集合 / 字数，`A−` `A+` 调字号，`复制全文` 一键复制，出处条目点一下就复制。正文能识别「角色：台词」时按说话人分栏，识别不出就整块显示。

键盘：`↑` `↓` 或 `j` `k` 选条目，`Enter` 在竖屏下打开原文，`/` 聚焦检索框，`Ctrl`+`K` 命令面板，`Esc` 关闭弹层。

范围只收窄候选集合，不改变排序；命中条数还会被相对分数阈值再砍一次，所以实际返回常少于所选上限。

![控制台](docs/kb-console-desktop.png)

「维护」里还管两件事：

- **检查更新**：对比本地与远端版本；发现新版本时按钮变成「更新到 x.y.z」，再点一次即下载安装
- **导入索引**：选择本地 `.zip` / `.gz` / `.sqlite3`，上传后校验并立即生效；导入期间进度条先扫描、完成后从左填满，随即关闭

## 联名资料库

插件详情页的「终末地联名」是独立页面，数据来自索引目录里的 `curated.sqlite3`，和剧情索引互不影响。

联名库不进剧情索引，也不参与向量嵌入；由独立的 `endfield_collab_search` 工具检索。该工具同时覆盖联名落地记录和页面底部的 FORWARD 前瞻条目。

联名库随索引包一起下发：`endfield_kb-latest.sqlite3.zip` 里有三个库（`endfield_kb.sqlite3`、`z_curated.sqlite3`、`z_yunwiki.sqlite3`），更新索引时会一起安装到 `index_dir/`。也可以在配置里用 `curated_path` 指向别的绝对路径，此时插件不接管这个文件。

版式是档案式的：顶部一块大标题和四项统计（联名品牌 / 落地条目 / 覆盖地区 / 进行中），左侧常驻索引栏，右侧按年份、月份倒序排。

- 每条落地记服务器、地区、形式（游戏内 / 网页 / 线下 / 商品 / 平台）、方向、起止时间与可信度
- 展开一条可看备注、别名、游戏内奖励和公告原文链接，不含兑换码
- 左栏按状态、形式、地区、服务器筛选，每项带总数；筛选后行号不变，方便在筛选前后对照同一条
- 底部单独一条 FORWARD：C109、1 周年 Fes 等非联名前瞻，不混进联名列表

![联名页](docs/collabs-desktop.png)

![联名页移动端](docs/collabs-mobile.png)

可信度分三档：

| 值 | 含义 |
|---|---|
| `confirmed` | 官方公告、官网或官方社媒 |
| `community` | 社区整理（Game8、萌娘百科、电玩帮等） |
| `unverified` | 没有来源 |

数据在 `endfield-kb-data` 仓库维护：

```bash
python tools/build_curated.py        # JSON → curated.sqlite3
python tools/recompute_status.py     # 按日期重算进行中 / 已结束
```

数据库带 `schema_version`。旧库缺少 `announcement_url`、`rewards` 或 `forward_events` 时，页面退化为不显示这些字段，不会报错。

## YunWiki 页面

插件详情页的「终末地 YunWiki」是独立页面，数据来自索引目录里的 `yunwiki.sqlite3`。它和剧情索引分开：**不进剧情库，也不参与向量嵌入**，`endfield_kb_search` 与语义召回都碰不到这些页面；YunWiki 由独立的 `endfield_yunwiki_search` 工具检索。

- 分类：剧情、任务、副本、图鉴、地区、玩法、系统、活动，左栏带页数
- 正文按 wiki 结构渲染：标题、段落、列表、表格、信息框；表格是真表格，数字列收窄，长表表头吸顶
- 检索走同一套 FTS5（jieba 分词），窄屏时正文整屏浮层

库在 `endfield-kb-data` 仓库构建：

```bash
python tools/build_yunwiki.py --src E:/1/yunwikitemp/wiki_gen/out --out dist/yunwiki.sqlite3
```

转换在构建期完成：wikitext 被解析成「标题 / 段落 / 列表 / 表格 / 信息框」五种块存进 `pages.blocks`，同时生成一份扁平文本 `pages.text` 供检索；浏览器只渲染块，不解析 wikitext。

## 配置

| 项 | 默认 | 说明 |
|---|---|---|
| `index_dir` | 空 | 索引目录；留空用 `data/plugin_data/astrbot_plugin_endfield_kb/index`，Docker 可指向挂载卷 |
| `custom_sources` | false | 自定义下载源开关；关闭时只用内置地址，开启后才显示下面两个列表 |
| `manifest_urls` | 空 | 更新清单地址列表，按顺序尝试；留空回退内置地址 |
| `index_urls` | 空 | 清单不可用时直接下载的 zip 地址列表；留空回退内置地址 |
| `rewrite_provider` | 空 | 控制台勾选「关键词改写」时用的模型，留空用当前会话的模型 |
| `top_k` | 5 | 默认返回条数 |
| `max_chars` | 1800 | 单次返回正文上限 |
| `score_ratio` | 45 | BM25 相对阈值，越小越严格 |
| `rewrite_timeout` | 12 | 关键词改写超时（秒） |
| `notify_group.enable` | true | 版本推送总开关 |
| `notify_group.interval` | 60 | 版本检查间隔（分钟，最小 5） |
| `notify_group.pre_download` | true | 是否推送预下载开放/关闭 |
| `notify_group.umos` | 空 | 推送目标会话，一行一个 UMO；/zmd订阅 会自动写入 |

版本推送单独成组，配置页里显示为「版本推送」卡片，排在最后。

「维护」里的「关键词改写」是硬开关：**勾上就一定调用模型改写，不勾就一次模型都不调用**（不再按查询长短自动跳过）。LLM 工具调用（`endfield_kb_search` / `endfield_yunwiki_search` / `endfield_collab_search`）不做改写，模型传什么就查什么。

## 版本推送

插件会按固定间隔查一次鹰角启动器接口，比较正式版与预下载版本；有变化时，向订阅过的会话推送一条纯文本。**这条链路和索引更新完全独立**，推送失败不影响检索，索引更新也不会触发推送。

- 订阅目标是 AstrBot 的 `umo`，所以私聊、群聊、不同平台都能分开订
- 只有管理员能改订阅：`/zmd订阅`、`/zmd退订`、`/zmd推送状态`
- 订阅列表写在配置项 `notify_group.umos` 里，指令写入后会立即保存，也可以在 WebUI 里直接改
- 推送状态存在插件数据目录的 `notify_state.json`，重载插件或替换索引都不会丢；旧位置会自动迁移
- 状态分别记录「已记录」和「已推送」版本，`/zmd推送状态` 会同时显示
- 首次运行只记录当前版本，**不发送任何通知**，避免装完就刷屏
- 某个版本发布时没人订阅，会保留为待推送；之后订阅会在下一轮检查补发当前版本
- 推送全部失败时最多重试 3 轮（每轮间隔一次检查），仍失败则放弃并记录版本，日志会留 warning/error
- 默认 60 分钟检查一次；预下载可以在配置里关掉，只收正式版更新

推送文案：

```
【终末地】版本更新
1.6.3 → 1.6.4
完整包 58.1 GB｜增量 2.9 MB
客户端需更新后方可进入。
```

```
【终末地】预下载已开放
预下载版本：1.7.0
完整包 58.1 GB｜增量 3.1 GB
可提前下载，正式上线后直接更新。
```

```
【终末地】预下载已关闭
正式版本 1.7.0 即将上线。
```

## 语义检索（beta）

默认关闭。开启后每次检索会多一步：把查询编码成向量，与 BM25 的结果按 RRF 融合。**任何环节失败都会静默退回纯 BM25**——没配模型、没建向量、维度不符、调用超时，都只是少一层增强，不会让检索报错。

> 当前仍属 beta：索引更新、索引格式变化或兼容性处理可能触发重新嵌入，可能消耗额外额度。

模型相关的代码单独放在 `semantic.py`，主插件只做接线。

- 需要先在「模型提供商」里配一个 embedding 类型的模型
- **控制台里也有开关**：和配置页的 `semantic_group.enable` 是同一个值，改哪边都生效（配置页刷新后同步显示）；嵌入模型在配置页填 id
- `/zmd向量` 构建向量（管理员），**默认增量**：内容没变的文档直接复用旧向量，只编码新增或有改动的；换模型会自动全量
- 构建每 256 篇落一次检查点；欠费、429、重启或插件重载中断后，下次从最近检查点继续，成功后自动清理
- 403 余额不足会直接报错，不会重试烧额度；429 才做指数退避
- 语义召回遵守左侧索引栏的分类筛选；索引更新时按 `doc_id + 内容 hash` 检查，正文没变会继续复用旧向量，只有内容变化才需要重新构建
- `/zmd向量状态` 看向量索引、可用模型 id 和维度
- 向量存在索引目录的 `semantic/` 下：`semantic_vectors.npy`（float16）、`semantic_docs.json`（id + 内容指纹）、`semantic_meta.json`
- 1024 维模型约 33 MB；维度越高越大
- 换模型（含同维度）或维度变化时自动全量重建；从旧版本升上来第一次因为缺内容指纹，也会全量一次

| 配置 | 默认 | 说明 |
|---|---|---|
| `semantic_group.enable` | false | 是否启用（控制台开关同源） |
| `semantic_group.provider` | 空 | 嵌入模型 id，留空用第一个 |
| `semantic_group.weight` | 100 | 向量那一路的融合权重，100 为等权 |
| `semantic_group.candidates` | 30 | 向量召回条数 |
| `semantic_group.rpm` | 0 | 构建时每分钟请求上限；0 为不限，429 会指数退避 |
| `semantic_group.checkpoint_dtype` | float16 | 检查点精度：float16 省空间 / float32 更高精度 |

## 检索出图（可选）

默认关闭。开启后 `/zmd <词>` 会先把命中结果渲染成一张 **720 宽的卡片**再发送；`/zmd文字 <词>` 始终返回文本。

- 卡片走 AstrBot 的 T2I 服务（默认官方端点，也可在 AstrBot 里配 `t2i_endpoint`），**查询词与摘要会发送到该服务**
- 渲染失败、超时或没配端点时自动退回文本，不会让检索报错；失败会先发「出图失败，已改用文本。」
- 失败原因写入日志，5 分钟内最多一条 warning，避免刷屏
- 卡片会先清洗正文：去掉 `Reading/...` 引用串和开头的重复标题/集合名
- 对话按行展示；单条超过 320 字或 8 行时自动排成两列
- 主题支持 `light` / `dark` / `auto`；`auto` 按服务器本地时间，默认 19:00 到次日 07:00 用深色
- 默认 5 条、每条最多 500 字；输出固定 720 宽 JPEG，条数、字数、超时都能在配置里改

![检索结果卡片](docs/t2i-card.png)

| 配置 | 默认 | 说明 |
|---|---|---|
| `t2i_group.enable` | false | 开启后才显示下面的选项 |
| `t2i_group.theme` | auto | 浅色 / 深色 / 自动 |
| `t2i_group.dark_from` | 19:00 | 自动模式的夜间开始 |
| `t2i_group.dark_to` | 07:00 | 自动模式的夜间结束 |
| `t2i_group.max_hits` | 5 | 结果条数 1–8 |
| `t2i_group.excerpt_chars` | 500 | 每条摘要上限 500–2000 |
| `t2i_group.timeout` | 20 | 渲染超时（秒） |

## 后端接口

| 路由 | 方法 | 用途 |
|---|---|---|
| `/astrbot_plugin_endfield_kb/stats` | GET | 篇数、字数、体积、构建时间、语料版本、分类计数 |
| `/astrbot_plugin_endfield_kb/search` | GET | `q` 查询词、`k` 条数（≤50）、`scope` 范围、`rewrite=1` 启用改写 |
| `/astrbot_plugin_endfield_kb/browse` | GET | `scope` 分类、`page` 页码、`page_size` 每页条数 |
| `/astrbot_plugin_endfield_kb/updates` | GET | 对比本地与远端版本 |
| `/astrbot_plugin_endfield_kb/update` | POST | 下载并安装最新索引 |
| `/astrbot_plugin_endfield_kb/upload` | POST | 接收手动上传的索引文件 |
| `/astrbot_plugin_endfield_kb/import_url` | POST | 按链接下载并导入索引 |
| `/astrbot_plugin_endfield_kb/semantic` | GET | 语义开关与向量索引状态 |
| `/astrbot_plugin_endfield_kb/semantic` | POST | 切换语义开关 |

## 设计取舍

- **整篇文档作为检索单元**：切块会打散场景，整篇更适合“命中即阅读”。
- **稀有词约束**：查询里 IDF 最高的一批词必须真的出现，否则“我/你/和”这类高频词会带进无关文档。
- **相对分数过滤**：强命中只回 1–2 条，弱命中才铺开候选。
- **原文优先**：整理资料标注 `[整理]`，只能当线索，引用以 `[原文]` 为准。
- **schema 版本**：索引写入 `schema_version`，插件不匹配时拒绝加载，避免半旧半新。

## 代码结构

```
main.py              插件类、指令、Web 接口注册（只做接线）
core/
  updater.py         索引安装、清单比对、下载与校验
  retrieval.py       关键词改写、BM25 + 语义融合、格式化
  pusher.py          版本推送的订阅、定时检查、发送
  t2i.py             出图数据清洗、主题判定与 T2I 调用
  collabs.py         联名库只读查询（筛选、排序、前瞻）
  webapi.py          控制台后端接口
  versioning.py      版本号、下载源、旧配置修复
templates/
  zmd_card.html      检索结果卡片的 Jinja2 模板
endfield_kb.py       索引结构、清洗、FTS5 检索
index_store.py       索引文件校验、安装与目录管理
index_fetch.py       清单与下载的 HTTP 封装
notify.py            版本查询与推送文案
semantic.py          嵌入模型、向量存储、RRF 融合
```

## 已知限制

- 只覆盖中文；多语言语料未接入
- 纯 BM25，完全口语化的复述会退化，长描述建议开启关键词改写
- 语料更新到终末地 1.7.2，新增武陵城、应龙关、景玉谷等区域；更早的 1.6.3 索引仍可回退
- 不含音频、美术、BGM；语料里只有台词的语音资源 id
- 联名库仍是人工核对为主：10 条区域联动只有社区来源，16 条缺结束日期

## 许可

- **代码**：AGPL-3.0-or-later，见 [LICENSE](LICENSE)
- **索引数据**：权利保留，不属于代码，不适用 AGPL；仅授予下载与本地检索使用，
  条款见数据仓库的 [LICENSE-INDEX.txt](https://github.com/lingyun14beta/astrbot-endfield-kb-index/blob/main/LICENSE-INDEX.txt)
- **游戏内容**：名称、文本及相关内容的权利归上海鹰角开拓者网络科技有限公司及相关权利人
- **整理内容**：权利归 PRTS.chat
- **未纳入**：PRTS Wiki《泰拉年表》（CC BY-NC-SA 4.0）与《明日方舟》语料

数据来源：PRTS.chat 终末地资料集（release 1.7.2）
<https://modelscope.cn/datasets/HTiantian/prts-agent-corpus-endfield>

YunWiki 来源：由 GitHub [@lingyun14beta](https://github.com/lingyun14beta) 整理。
原本打算贡献给 BWiki，因无法找到审核人员，改为单独成 wiki 页（YunWiki）维护。

本项目为非官方社区项目，与游戏开发商、发行商无隶属或背书关系。
