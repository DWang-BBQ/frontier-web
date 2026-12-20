"""Trusted local project configuration and CLI boundaries. No shell commands from the UI."""
import asyncio
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

BACKENDS = ("codeagent", "codex")
SHA = re.compile(r"[0-9a-f]{40}(?:[0-9a-f]{24})?")
MR = re.compile(r"/([a-zA-Z0-9_][\w.-]*(?:/[a-zA-Z0-9_][\w.-]*)+)/(?:-/)?merge_requests/([1-9]\d{0,9})(?:/diffs)?/?", re.ASCII)


@dataclass(frozen=True)
class Project:
    repo_path: str
    review_root: str = ""
    profile: str = "taihang_rf"
    python: str = sys.executable
    base_branch: str = ""
    feature_dir: str = "docs/feature"

    def check_repo(self):
        if not Path(self.repo_path).is_absolute() or not Path(self.repo_path).is_dir():
            raise ValueError("请检查本机项目配置中的 repo_path。")

    def check(self):
        self.check_repo()
        if not self.review_root or not Path(self.review_root).is_absolute() or not (Path(self.review_root) / "review.py").is_file():
            raise ValueError("请检查本机项目配置中的 review_root。")
        if not Path(self.python).is_absolute() or not Path(self.python).is_file():
            raise ValueError("请检查检视引擎的 Python 解释器路径。")


def parse_url(url, host, projects):
    parts = urlsplit(url)
    match = MR.fullmatch(parts.path)
    if (parts.scheme != "https" or parts.netloc != host or not match
            or "\\" in url or any(c.isspace() for c in url)):
        raise ValueError("请粘贴已配置 CodeHub 站点的完整 MR 链接。")
    if match[1] not in projects:
        raise ValueError("本地服务尚未配置这个项目。")
    return match[1], int(match[2])


def tool(name):
    path = shutil.which(name)
    if not path:
        raise ValueError(f"服务环境中找不到 {name}。")
    return [path]


def env():
    return {**os.environ, "PYTHONUTF8": "1", "PYTHONDONTWRITEBYTECODE": "1",
            "GIT_TERMINAL_PROMPT": "0", "GIT_NO_LAZY_FETCH": "1"}


async def stop(proc):
    if proc.returncode is not None:
        return
    if os.name == "nt":
        kill = await asyncio.create_subprocess_exec("taskkill", "/T", "/F", "/PID", str(proc.pid),
                                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if await kill.wait() and proc.returncode is None:
            proc.kill()
    else:
        # The engine gives individual agent CLIs their own process groups.
        import psutil
        try:
            parent = psutil.Process(proc.pid)
            children = parent.children(recursive=True)
            parent.kill()
            for child in children:
                try:
                    child.kill()
                except psutil.NoSuchProcess:
                    pass
        except psutil.NoSuchProcess:
            pass
    await proc.wait()


async def capture(command, cwd, prompt=None, timeout=30, environment=None):
    p = await asyncio.create_subprocess_exec(
        *command, cwd=cwd, env=environment or env(), start_new_session=os.name != "nt",
        stdin=subprocess.PIPE if prompt else subprocess.DEVNULL,
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    try:
        out, _ = await asyncio.wait_for(p.communicate(prompt.encode() if prompt else None), timeout)
        if p.returncode:
            raise RuntimeError("CLI failed")
        return out.decode("utf-8", "replace").strip()
    finally:
        await stop(p)


async def metadata(cfg, project, iid):
    try:
        raw = await capture([*tool("codehub-cli"), "--project", project, "mr", "view",
                             str(iid), "--format", "json"], cfg.repo_path)
        mr = json.loads(raw)
        refs = mr["diff_refs"]
        base, head = refs["base_sha"], refs["head_sha"]
        if not (SHA.fullmatch(base) and SHA.fullmatch(head)) or str(mr.get("iid", iid)) != str(iid):
            raise ValueError()
        # Consume an explicit issue number when available. DTS MCP owns the
        # actual association; do not infer it from the MR title or description.
        issue = mr.get("issue")
        task = issue.strip() if isinstance(issue, str) and re.fullmatch(r"DTS[0-9]{1,37}", issue.strip()) else ""
        return base, head, str(mr.get("title") or f"MR !{iid}"), task
    except (ValueError, TypeError, KeyError, OSError, RuntimeError, TimeoutError) as exc:
        raise ValueError("无法读取 MR 版本，请核对 CodeHub CLI 登录、项目、编号和 diff_refs。") from exc


def review_command(cfg, run, folder, resume):
    args = [cfg.python, "-B", "-u", "review.py", "--mr", str(run["iid"]), "--project", run["project"],
            "--cwd", cfg.repo_path, "--profile", cfg.profile, "--backend", run["backend"],
            "--fallback-backends", "codeagent,codex", "--strict-exit", "--output", str(folder)]
    return args + (["--resume"] if resume else [])


async def review(cfg, run, folder, resume, log):
    proc = await asyncio.create_subprocess_exec(
        *review_command(cfg, run, folder, resume), cwd=cfg.review_root, env=env(),
        start_new_session=os.name != "nt", stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE, limit=1024 * 1024)
    try:
        async with asyncio.timeout(7200):
            async for raw in proc.stderr:
                log(raw.decode("utf-8", "replace").strip())
            return await proc.wait()
    finally:
        await stop(proc)


async def revision_diff(cfg, run, issue):
    file = issue["file"]
    if (not file or file.startswith(("/", "\\")) or ":" in file or "\x00" in file
            or ".." in file.replace("\\", "/").split("/")):
        return ""
    try:
        diff = await capture([*tool("git"), "--literal-pathspecs", "diff", "--no-ext-diff",
                              "--no-textconv", "--unified=8", run["base"], run["head"], "--", file],
                             cfg.repo_path)
    except (OSError, ValueError, RuntimeError, TimeoutError):
        return ""
    if len(diff) <= 12000:
        return diff
    quote = issue.get("quote") or ""
    offset = diff.find(quote) if quote else -1
    start = max(0, offset - 5000)
    return "部分差异（已截断）\n" + diff[start:start + 12000]


async def discuss(backend, prompt):
    environment = env()
    if backend == "codeagent":
        executable = tool("codeagent")
        path = Path(executable[0])
        if os.name == "nt" and path.suffix.lower() in (".bat", ".cmd"):
            for directory in (path.parent / "bin", path.parent):
                if (directory / "codeagentcli.exe").is_file():
                    executable = [str(directory / "codeagentcli.exe")]
                    cert = directory.parent / "custom" / "cert.pem"
                    if cert.is_file():
                        environment.update(NODE_EXTRA_CA_CERTS=str(cert), SSL_CERT_FILE=str(cert))
                    break
        command = [*executable, "--bare", "--disable-update", "--tools", "", "--print",
                   "--output-format", "json"]
    elif backend == "codex":
        command = [*tool("codex"), "exec", "--sandbox", "read-only", "--skip-git-repo-check",
                   "-c", 'approval_policy="never"', "-"]
    else:
        raise ValueError("尚未接入该 CLI。")
    # Never run an interactive agent in the user's checkout.
    with tempfile.TemporaryDirectory(prefix="frontier-ask-") as cwd:
        output = await capture(command, cwd, prompt, timeout=180, environment=environment)
    if backend == "codeagent":
        wrapper = json.loads(output)
        if wrapper.get("is_error"):
            raise RuntimeError()
        output = wrapper.get("result")
    if not isinstance(output, str) or not output.strip():
        raise RuntimeError()
    return output.strip()
