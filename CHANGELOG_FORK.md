# Fork Maintenance Changelog (`Suduzuikuai/BiliNote`)

基于上游仓库 [JefferyHcool/BiliNote](https://github.com/JefferyHcool/BiliNote) `v2.4.5`（2026-08-25）维护。

## `v2.4.11` (2026-12-16)

### AI Q&A & YouTube Stability Fixes
- **彻底修复 AI 问答在 Gemini 等模型下偶发静默空回复 (`backend/app/services/chat_service.py`)**：
  - 原逻辑在工具调用超过 3 轮后仅省略 `tools` 参数做最后一次请求，Gemini 的 OpenAI 兼容接口此时仍会返回 `finish_reason="tool_calls"` 与 `content=null`，导致后端返回空串且界面不报错；
  - 现改为收尾阶段显式传入 `tools=TOOLS, tool_choice="none"` 并附带停止调工具的指令（不兼容该参数的第三方中转自动回退），若最终正文仍为空则明确报错提示；同时将工具调用上限从 3 轮提高至 5 轮。
- **放宽转录查询单次截断上限 (`backend/app/services/chat_tools.py`)**：`lookup_transcript` 单次返回句数上限从 50 句提升至 150 句，显著减少长视频问答时模型反复翻页撞上限的概率。
- **放宽前端 AI 问答请求超时 (`BillNote_frontend/src/services/chat.ts`)**：请求超时由 60 秒调整为 180 秒，兼容思考模型多轮检索与深度推理耗时。
- **YouTube `yt-dlp` 自动拉取 JS 挑战脚本与格式兜底 (`backend/app/downloaders/youtube_downloader.py`)**：启用 JS Runtime 时同步开启 `remote_components=["ejs:github"]`（解决全新环境缺少本地 `challenge-solver` 缓存导致的格式解析失败），并在视频格式选择末尾追加 `/best` 兜底。

## `v2.4.10` (2026-12-14)

### YouTube Stability & Instant Cookie Sync
- **`yt-dlp` 自动启用本机 JS Runtime (`backend/app/downloaders/youtube_downloader.py`)**：自动探测本机 `deno` / `node` 注入 `ydl_opts['js_runtimes']`，解决新版 `yt-dlp` 缺少 JS 运行时导致的 `Requested format is not available` 报错。
- **YouTube 已下 MP4 本地直抽音轨，砍掉二次网络请求 (`backend/app/downloaders/youtube_downloader.py`)**：`download_video()` 落盘元信息 `.ytmeta.json`，随后 `download()` 直接通过本地 `ffmpeg` 0.3 秒无损抽出 `.m4a`，不再重复请求 YouTube 接口触发风控。
- **浏览器 Cookie 轮换即时防抖同步 (`BillNote_extension/src/background/main.ts`)**：新增 `cookies.onChanged` 监听（15 秒防抖），当 Google/B 站轮换 `PSIDTS`/`SIDCC`/`SESSDATA` 等关键登录令牌时立刻自动静默同步给本地后端，桌面端也始终持有最新 Cookie。

## `v2.4.9` (2026-12-13)

### Extension Auto Cookie Sync
- **浏览器扩展内嵌自动定时同步多平台 Cookie (`BillNote_extension`)**：
  - 新增 MV3 原生 `alarms` 定时同步（默认每 30 分钟，支持 15/30/60/180 分钟切换）、浏览器启动同步、以及每次点击生成笔记前即时同步，仅在 Cookie 内容哈希变化时推送，且绝不覆盖后端独立代理配置；
  - YouTube 自动导出标准 7 列 **Netscape HTTP Cookie** 格式（完整保留 `domain`/`secure`/`expirationDate`），B 站/抖音/快手保持 `name=value;` 格式，彻底告别 YouTube 令牌轮换过期导致的风控报错；
  - 扩展设置页「下载配置」新增自动同步开关、同步周期、平台勾选（默认 B 站 + YouTube）、各平台同步状态徽标与「立即同步所选平台」按钮。

## `v2.4.8` (2026-12-13)

### Performance & Concurrency
- **同一视频多文风共享缓存 + 细粒度视频锁 (`backend/app/services/note.py`)**：
  - 按 `(platform, video_id)` 维度建立跨任务共享缓存（音频/元信息、字幕/转写稿、视频抽帧拼图）与细粒度互斥锁；
  - 对同一个视频连续或同时发起多种文风（如详细 + 教程 + 商业分析）时，仅首次执行下载、转写与抽帧，其余任务自动等待并 0 耗时复用同一份媒体与拼图缓存，随后并发调用大模型出稿；不同视频之间依然完全并行不阻塞。
- **核显硬件解码 (`d3d11va`) + 关键帧场景检测（实测提速 ~200x） (`backend/app/utils/video_reader.py`)**：
  - Windows 下自动启用 `ffmpeg -hwaccel d3d11va` 核显/独显通用硬解（支持 AMD/Intel/NVIDIA，不支持时自动无缝回退软解）；
  - 场景检测启用 `-skip_frame nokey` + `scale=320:-2`，21 分钟 4K AV1 视频场景检测从 10+ 分钟降至 ~4.8 秒。
- **YouTube 抽帧优选 `<=720p H.264` (`backend/app/downloaders/youtube_downloader.py`)**：避免无脑下载数百 MB 的 4K AV1 原画，大幅降低带宽占用与解码耗时。

## `v2.4.7` (2026-12-13)

### Bug Fixes
- **彻底修复多视频并发抽帧互相清空临时目录崩溃 (`backend/app/utils/video_reader.py`)**：
  - 原版所有并发任务共享全局 `output_frames/` 与 `grid_output/` 且启动时互相清空，导致同时提交多个视频时频繁抛出 `[Errno 2] No such file or directory: '...frame_xx_xx.jpg'`；
  - 现为每个 `VideoReader` 实例分配独立隔离目录（`output_frames/<run_id>/` 与 `grid_output/<run_id>/`），允许多个任务真正同时并发抽帧，并在 `finally` 中自动清理各自临时目录。
- **修复抽帧数不足拼图格数时整组丢弃 (`backend/app/utils/video_reader.py`)**：当场景检测采样得到的图片少于 `cols × rows` 时不再直接跳过整组，保留全部精华关键帧完成拼图并送入多模态模型。

## `v2.4.6` (2026-12-12)

### New Features
- **Chrome 扩展 → 桌面端「生成历史」自动实时同步**：
  - 后端 `note.py` 在发起任务时落盘 `{task_id}.meta.json`，并新增 `GET /api/list_tasks` 聚合所有本地任务摘要；
  - 桌面端 `taskStore` 与 `useTaskPolling` 启动时、每 5 秒及窗口切回前台自动同步扩展生成的笔记（进行中任务实时接管轮询，已完成任务自动载入正文与原文参照），并持久化 `deletedTaskIds` 防止已删除笔记复活。
- **「下载配置」页新增分平台独立代理与多行 Cookie 框**：
  - 后端 `CookieConfigManager` 与 `/get_downloader_cookie` / `/update_downloader_cookie` 扩展支持 `proxy` 字段；
  - 前端 `DownloaderForm` 为每个平台新增「独立代理地址」输入框（置空默认跟随当前电脑/全局代理）与「强制直连（不走代理）」开关（国内 B 站推荐开启），同时将 Cookie 输入框改为多行 `<textarea>`，彻底解决粘贴 Netscape 格式丢换行符问题。
- **CI 完整桌面安装包构建**：修复 GitHub Actions Windows/macOS PyInstaller 打包 `chromadb` 隐藏依赖与 `setuptools<81` 兼容问题，打 tag 自动产出完整 `Setup.exe` / `.msi` / `.dmg`。

## `v2.4.5-fix1` (2026-12-12)

### Bug Fixes
- **Windows 后端日志乱码 (`backend/main.py`)**：在进程入口强制 `sys.stdout` / `sys.stderr` 使用 UTF-8 编码并设置 `PYTHONIOENCODING=utf-8`，修复 Tauri 日志面板中文全部显示为乱码的问题。
- **FFmpeg 健康检查撑爆 `PATH` 导致 `ffprobe.exe (0xc0000017)` (`backend/ffmpeg_helper.py`)**：新增 `_prepend_to_path_once()` 规范化去重，彻底解决持续运行约 20~30 分钟后环境变量超过 Windows 32 KB 上限导致抽帧崩溃的问题（参考上游 Issue #468 / PR #477）。
- **AI 问答索引必败 — ChromaDB 打包遗漏 (`backend/build.bat`)**：PyInstaller 打包命令补充 `--collect-all chromadb --collect-all chromadb_rust_bindings --hidden-import chromadb.api.rust --hidden-import chromadb.telemetry.product.posthog --hidden-import posthog`，并在预编译后端中升级 `yt-dlp` 至 `2026.12.6`。
- **YouTube Cookie 未生效与 HTTP 416 报错 (`backend/app/downloaders/youtube_downloader.py`)**：接入 `CookieConfigManager().get('youtube')`，同时兼容标准多行 Netscape、被单行输入框压成空格分隔的 Netscape 以及 `key=value;` Header 格式；下载前自动清理同视频 `.part` 残留避免 HTTP 416；任务结束后自动清理临时 Cookie 文件（参考上游 Issue #480）。
- **B 站大视频下载绕道全局代理导致断流 (`backend/app/downloaders/bilibili_downloader.py`)**：B 站下载器默认强制直连（`proxy=""`），不再被全局海外代理劫持；同时支持在 `config/downloader.json` 的 `bilibili` 字段下按需设置 `"proxy"`（置空默认直连，`"system"` 跟随系统代理，或填具体代理 URL），并在下载前清理同视频 `.part` 残留。
- **过滤 B 站 `*.mcdn.bilivideo.cn` PCDN 超时节点 + 抽帧优选 720p 正规机房流 (`backend/app/downloaders/bilibili_downloader.py`)**：通过 `yt-dlp` 格式选择器优先排除 `*.mcdn.bilivideo.cn` 边缘节点，视频抽帧优先下载 `<=720p` 正规机房 MP4（画质满足 960×540 拼图且大幅降低体积与超时概率）。
- **B 站识别到字幕仍重复下载音频 (`backend/app/downloaders/bilibili_downloader.py`)**：合入上游 PR #460，`download()` 支持 `skip_download=True` 跳过音频下载。
- **必剪（BCut）ASR 接口抗风控重试 (`backend/app/transcriber/bcut.py`)**：合入上游 PR #447，针对 `139201` / `-400` / `-500` / HTTP `412` / `5xx` 及网络超时增加指数退避重试。
- **Groq 音频转写缺默认模型报 400 (`backend/app/transcriber/groq.py`)**：`GROQ_TRANSCRIBER_MODEL` 为空时默认回退 `whisper-large-v3-turbo`（参考上游 Issue #456）。

### Improvements
- **视频理解智能抽帧 + 感知哈希（dHash）去重 (`backend/app/utils/video_reader.py`)**：合入上游 PR #465 使用 `ffmpeg` 场景检测（`select='gt(scene,0.3)'`）按切点采样，并将原有整帧字节 MD5 去重升级为 64-bit 差异感知哈希（dHash，汉明距离 ≤ 5 去重），解决真人画中画课程中因讲师微动导致的去重失效问题（参考上游 Issue #464）。

### Upstream Credits
感谢上游原作者 [JefferyHcool](https://github.com/JefferyHcool) 及社区 PR 贡献者（PR #447、#460、#465、#477）。
