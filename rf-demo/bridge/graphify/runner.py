"""Local Graphify CLI detection, existing graphify-out loader, and safe static fallback runner."""
import asyncio
import json
import os
import subprocess
from collections import deque
from pathlib import Path

from .. import runner
from . import analyzer

OUT_DIR = "graphify-out"
MAX_GRAPH_BYTES = 16 * 1024 * 1024
MAX_HTML_BYTES = 24 * 1024 * 1024


def detect_cli():
    """Detect locally installed graphify CLI (from graphifyy package)."""
    try:
        return {"available": True, "command": runner.tool("graphify"), "label": "graphify CLI"}
    except ValueError:
        pass
    local = local_tool_path("graphify")
    if local:
        return {"available": True, "command": [str(local)], "label": "graphify CLI"}
    return {"available": False, "command": None, "label": ""}


def local_tool_path(name):
    """Find uv-installed tools when the service was started without ~/.local/bin in PATH."""
    folder = Path.home() / ".local" / "bin"
    candidate = folder / (name + (".exe" if os.name == "nt" else ""))
    return candidate if candidate.is_file() else None


def resolve_target(repo_path, subpath=""):
    """Validate optional subpath stays strictly inside repo_path without symlink escape."""
    repo = Path(repo_path).resolve()
    if not repo.is_dir():
        raise ValueError("请检查本机项目配置中的 repo_path。")
    clean = (subpath or "").strip().replace("\\", "/").strip("/")
    if not clean or clean == ".":
        return repo, ""
    if clean.startswith("/") or ":" in clean or "\x00" in clean or ".." in clean.split("/"):
        raise ValueError("子目录路径不合法，请填写仓库内相对路径。")
    target = (repo / clean).resolve()
    if not target.is_dir() or (target != repo and repo not in target.parents):
        raise ValueError(f"仓库中找不到子目录 `{clean}`。")
    return target, target.relative_to(repo).as_posix()


def _safe_child(folder: Path, name: str):
    path = folder / name
    if not path.is_file() or path.is_symlink():
        return None
    resolved = path.resolve()
    if resolved.parent != folder.resolve():
        return None
    return resolved


def inspect_existing(target_dir):
    """Inspect existing graphify-out/ artifacts inside target_dir."""
    root = Path(target_dir).resolve()
    out = root / OUT_DIR
    if not out.is_dir() or out.is_symlink():
        return {"available": False, "files": [], "updated": None}
    if out.resolve() != root / OUT_DIR:
        return {"available": False, "files": [], "updated": None}
    graph_file = _safe_child(out, "graph.json")
    if not graph_file:
        return {"available": False, "files": [], "updated": None}
    found = [name for name in analyzer.FILES if _safe_child(out, name)]
    try:
        updated = int(graph_file.stat().st_mtime * 1000)
    except OSError:
        updated = None
    return {"available": True, "files": found, "updated": updated}


def load_existing_artifacts(target_dir):
    """Load graph.json and optional GRAPH_REPORT.md / graph.html from target_dir/graphify-out."""
    out = Path(target_dir).resolve() / OUT_DIR
    graph_file = _safe_child(out, "graph.json")
    if not graph_file:
        raise ValueError("目标目录下未找到 graphify-out/graph.json。")
    if graph_file.stat().st_size > MAX_GRAPH_BYTES:
        raise ValueError("graphify-out/graph.json 超过 16 MB 上限，建议针对子目录构建。")
    try:
        raw_graph = json.loads(graph_file.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise ValueError("无法解析 graphify-out/graph.json，请确认文件内容完整。") from exc

    report_file = _safe_child(out, "GRAPH_REPORT.md")
    report_md = ""
    if report_file and report_file.stat().st_size <= 2 * 1024 * 1024:
        report_md = report_file.read_text(encoding="utf-8", errors="replace")

    html_file = _safe_child(out, "graph.html")
    graph_html = ""
    if html_file and html_file.stat().st_size <= MAX_HTML_BYTES:
        graph_html = html_file.read_text(encoding="utf-8", errors="replace")

    return raw_graph, report_md, graph_html


async def _exec_cli(command, cwd, log, tail, timeout):
    proc = await asyncio.create_subprocess_exec(
        *command,
        cwd=str(cwd),
        env={**runner.env(), "PYTHONSAFEPATH": "1"},
        start_new_session=os.name != "nt",
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        limit=1024 * 1024,
    )
    try:
        assert proc.stdout is not None and proc.stderr is not None

        async def drain(stream, prefix=""):
            async for raw in stream:
                line = raw.decode("utf-8", "replace").strip()
                if not line:
                    continue
                tail.append((prefix + line)[:1024])
                low = line.lower()
                if "ast" in low or "extract" in low or "scanning" in low:
                    log("本机 graphify CLI · 提取 AST 与调用关系")
                elif "cluster" in low or "leiden" in low or "communit" in low:
                    log("本机 graphify CLI · 执行社区聚类与报告生成")
                elif "report" in low or "graph.html" in low or "graph.json" in low:
                    log("本机 graphify CLI · 写入图谱与交互页面")

        async with asyncio.timeout(timeout):
            await asyncio.gather(drain(proc.stdout), drain(proc.stderr, "[err] "))
            return await proc.wait()
    finally:
        await runner.stop(proc)


async def run_cli(target_dir, run_folder, log, force_rebuild=False, timeout=600):
    """Execute locally installed graphify CLI (graphifyy) into run_folder without polluting target_dir."""
    info = detect_cli()
    if not info["available"]:
        raise ValueError("本机未检测到 graphify CLI（可运行 uv tool install graphifyy 安装，或使用静态分析模式）。")
    out_root = Path(run_folder).resolve()
    tail = deque(maxlen=240)

    extract_cmd = [*info["command"], "extract", str(target_dir), "--code-only", "--out", str(out_root)]
    if force_rebuild:
        extract_cmd.append("--force")
    log("调用本机 graphify CLI 提取代码 AST 图谱")
    code = await _exec_cli(extract_cmd, out_root, log, tail, timeout)
    if code != 0:
        (out_root / "graphify-cli.log").write_text("\n".join(tail), encoding="utf-8")
        raise RuntimeError(f"graphify extract 退出码异常（{code}），请查看运行目录日志。")

    cluster_cmd = [*info["command"], "cluster-only", str(out_root), "--no-label"]
    log("调用本机 graphify CLI 生成社区报告与交互 graph.html")
    code = await _exec_cli(cluster_cmd, out_root, log, tail, timeout)
    (out_root / "graphify-cli.log").write_text("\n".join(tail), encoding="utf-8")
    if code != 0:
        raise RuntimeError(f"graphify cluster-only 退出码异常（{code}），请查看运行目录日志。")

    return load_existing_artifacts(out_root)
