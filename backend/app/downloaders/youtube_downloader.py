import os
import re
import logging
import tempfile
from abc import ABC
from typing import Union, Optional, List

import yt_dlp

from app.downloaders.base import Downloader, DownloadQuality, YDL_RETRY_OPTS
from app.downloaders.youtube_subtitle import YouTubeSubtitleFetcher
from app.models.notes_model import AudioDownloadResult
from app.models.transcriber_model import TranscriptResult
from app.services.cookie_manager import CookieConfigManager
from app.services.proxy_config_manager import ProxyConfigManager
from app.utils.path_helper import get_data_dir
from app.utils.url_parser import extract_video_id

logger = logging.getLogger(__name__)


def _apply_proxy(ydl_opts: dict) -> dict:
    """优先使用 downloader.json 中的 youtube 独立代理；
    - 'direct' / 'none'：强制直连（proxy=''）；
    - 具体代理 URL：走该独立代理；
    - 置空：默认回退全局/当前电脑系统代理。
    """
    raw_proxy = (CookieConfigManager().get_proxy('youtube') or "").strip()
    if raw_proxy.lower() in ("direct", "none"):
        ydl_opts['proxy'] = ''
        logger.info("yt-dlp YouTube 使用独立配置：直连（不走代理）")
        return ydl_opts
    if raw_proxy:
        ydl_opts['proxy'] = raw_proxy
        logger.info(f"yt-dlp YouTube 走独立代理: {raw_proxy}")
        return ydl_opts

    proxy = ProxyConfigManager().get_proxy_url()
    if proxy:
        ydl_opts['proxy'] = proxy
        logger.info(f"yt-dlp YouTube 走全局/系统代理: {proxy}")
    return ydl_opts


def _write_youtube_cookie_file() -> Optional[str]:
    """读取 downloader.json 中的 youtube cookie，兼容标准 Netscape、被压成单行的 Netscape 以及 Header 格式。"""
    raw_cookie = CookieConfigManager().get('youtube')
    if not raw_cookie or not raw_cookie.strip():
        return None

    content = raw_cookie.strip()
    lines = ["# Netscape HTTP Cookie File\n"]

    if "\t" in content:
        # 兼容多行 Netscape 或被单行输入框压扁成空格分隔的 Netscape 内容
        pattern = re.compile(r'([A-Za-z0-9._-]+\t(?:TRUE|FALSE)\t[^\t]+\t(?:TRUE|FALSE)\t\d+\t[^\t]+\t[^\s\r\n]+)')
        matches = pattern.findall(content)
        if matches:
            for m in matches:
                lines.append(m + "\n")
        else:
            for line in content.splitlines():
                line = line.strip()
                if line and not line.startswith("#"):
                    lines.append(line + "\n")
    else:
        # 兼容 key=value; key2=value2 Header 字符串
        for pair in content.split(";"):
            pair = pair.strip()
            if "=" in pair:
                key, value = pair.split("=", 1)
                lines.append(f".youtube.com\tTRUE\t/\tTRUE\t0\t{key.strip()}\t{value.strip()}\n")

    if len(lines) <= 1:
        return None

    tmp = tempfile.NamedTemporaryFile(mode='w', suffix='.txt', delete=False, encoding='utf-8')
    tmp.writelines(lines)
    tmp.close()
    logger.info("已生成 YouTube Netscape Cookie 临时文件: %s (条目: %d)", tmp.name, len(lines) - 1)
    return tmp.name


class YoutubeDownloader(Downloader, ABC):
    def __init__(self):

        super().__init__()

    def download(
        self,
        video_url: str,
        output_dir: Union[str, None] = None,
        quality: DownloadQuality = "fast",
        need_video: Optional[bool] = False,
        skip_download: bool = False,
    ) -> AudioDownloadResult:
        if output_dir is None:
            output_dir = get_data_dir()
        if not output_dir:
            output_dir = self.cache_data
        os.makedirs(output_dir, exist_ok=True)

        output_path = os.path.join(output_dir, "%(id)s.%(ext)s")

        ydl_opts = {
            **YDL_RETRY_OPTS,
            'format': 'bestaudio[ext=m4a]/bestaudio/best',
            'outtmpl': output_path,
            'noplaylist': True,
            'quiet': False,
        }

        if skip_download:
            ydl_opts['skip_download'] = True
            # 只取元信息时并不需要媒体流。yt-dlp 版本落后于 YouTube player 时，
            # nsig 解析失败会导致所有音视频格式被丢弃，此时格式选择会抛
            # "Requested format is not available"，把一个已经拿到字幕的任务带崩。
            ydl_opts['ignore_no_formats_error'] = True

        _apply_proxy(ydl_opts)
        # 清理同 video_id 的损坏 .part 残留，避免 yt-dlp 续传触发 HTTP 416
        try:
            vid = extract_video_id(video_url, "youtube")
            if vid:
                for fname in os.listdir(output_dir):
                    if fname.startswith(vid) and fname.endswith(".part"):
                        os.remove(os.path.join(output_dir, fname))
                        logger.info(f"已清理损坏的残留文件: {fname}")
        except OSError:
            pass
        cookiefile = _write_youtube_cookie_file()
        if cookiefile:
            ydl_opts['cookiefile'] = cookiefile
        try:
            with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                info = ydl.extract_info(video_url, download=not skip_download)
                video_id = info.get("id")
                title = info.get("title")
                duration = info.get("duration", 0)
                cover_url = info.get("thumbnail")
                # skip_download 时 yt-dlp 返回 ext=None，默认值不会生效，避免拼出 "xxx.None"
                ext = info.get("ext") or "m4a"
                audio_path = os.path.join(output_dir, f"{video_id}.{ext}")
        finally:
            if cookiefile and os.path.exists(cookiefile):
                try:
                    os.unlink(cookiefile)
                except OSError:
                    pass

        return AudioDownloadResult(
            file_path=audio_path,
            title=title,
            duration=duration,
            cover_url=cover_url,
            platform="youtube",
            video_id=video_id,
            raw_info={'tags': info.get('tags')},
            video_path=None,
        )

    def download_video(
        self,
        video_url: str,
        output_dir: Union[str, None] = None,
    ) -> str:
        """
        下载视频，返回视频文件路径
        """
        if output_dir is None:
            output_dir = get_data_dir()
        video_id = extract_video_id(video_url, "youtube")
        video_path = os.path.join(output_dir, f"{video_id}.mp4")
        if os.path.exists(video_path):
            return video_path
        os.makedirs(output_dir, exist_ok=True)
        output_path = os.path.join(output_dir, "%(id)s.%(ext)s")

        ydl_opts = {
            **YDL_RETRY_OPTS,
            # 抽帧拼图尺寸为 960x540，优先下载 <=720p H.264 避免下载数百 MB 的 4K AV1 导致拉流和解码极慢
            'format': (
                'bestvideo[height<=720][vcodec^=avc1][ext=mp4]+bestaudio[ext=m4a]/'
                'bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/'
                'best[height<=720][ext=mp4]/'
                'bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]'
            ),
            'outtmpl': output_path,
            'noplaylist': True,
            'quiet': False,
            'merge_output_format': 'mp4',  # 确保合并成 mp4
        }

        _apply_proxy(ydl_opts)
        # 清理同 video_id 的损坏 .part 残留，避免 yt-dlp 续传触发 HTTP 416
        try:
            vid = extract_video_id(video_url, "youtube")
            if vid:
                for fname in os.listdir(output_dir):
                    if fname.startswith(vid) and fname.endswith(".part"):
                        os.remove(os.path.join(output_dir, fname))
                        logger.info(f"已清理损坏的残留文件: {fname}")
        except OSError:
            pass
        cookiefile = _write_youtube_cookie_file()
        if cookiefile:
            ydl_opts['cookiefile'] = cookiefile
        try:
            with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                info = ydl.extract_info(video_url, download=True)
                video_id = info.get("id")
                video_path = os.path.join(output_dir, f"{video_id}.mp4")
        finally:
            if cookiefile and os.path.exists(cookiefile):
                try:
                    os.unlink(cookiefile)
                except OSError:
                    pass

        if not os.path.exists(video_path):
            raise FileNotFoundError(f"视频文件未找到: {video_path}")

        return video_path

    def download_subtitles(self, video_url: str, output_dir: str = None,
                           langs: List[str] = None) -> Optional[TranscriptResult]:
        """
        通过 YouTube InnerTube API 直接获取字幕（优先人工字幕，其次自动生成）。
        比 yt_dlp 方式更轻量，无需写临时文件到磁盘。

        :param video_url: 视频链接
        :param output_dir: 未使用（保留接口兼容）
        :param langs: 优先语言列表
        :return: TranscriptResult 或 None
        """
        if langs is None:
            langs = ['zh-Hans', 'zh', 'zh-CN', 'zh-TW', 'en', 'en-US', 'ja']

        video_id = extract_video_id(video_url, "youtube")
        fetcher = YouTubeSubtitleFetcher()
        print(
            f"尝试获取字幕，video_id={video_id}, langs={langs}"
        )
        return fetcher.fetch_subtitles(video_id, langs)
