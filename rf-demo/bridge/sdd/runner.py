"""Git branch/diff isolation and real Codex CLI execution for SDD."""
import asyncio
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path

from .. import runner
from . import schema as sdd_schema

BRANCH_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._/-]{1,95}$")
FEATURE_EXTS = {".md", ".markdown", ".txt", ".yaml", ".yml", ".json"}


def list_feature_docs(cfg, limit=100):
    repo = Path(cfg.repo_path).resolve()
    rel = (cfg.feature_dir or "docs/feature").strip().strip("/\\")
    if not rel or ".." in Path(rel).parts:
        return [], False
    root = (repo / rel).resolve()
    if not root.is_dir() or (root != repo and repo not in root.parents):
        return [], False
    docs = []
    for path in sorted(root.rglob("*")):
        if path.is_file() and path.suffix.lower() in FEATURE_EXTS:
            docs.append(path.relative_to(repo).as_posix())
            if len(docs) >= limit:
                break
    return docs, True


def valid_branch_name(name):
    if not name or not BRANCH_RE.fullmatch(name):
        return False
    if ".." in name or "//" in name or "@{" in name or name.endswith(("/", ".", ".lock")):
        return False
    return not any(part.startswith(".") for part in name.split("/"))


def default_branch_name(task_id, uid):
    prefix = re.sub(r"[^a-z0-9-]+", "-", (task_id or "task").lower()).strip("-") or "task"
    return f"sdd/{prefix}-{uid[:6]}"


async def _git(args, cwd, timeout=30, check=True):
    proc = await asyncio.create_subprocess_exec(
        *runner.tool("git"), *args, cwd=cwd, env=runner.env(),
        start_new_session=os.name != "nt", stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    try:
        out, err = await asyncio.wait_for(proc.communicate(), timeout)
        text = out.decode("utf-8", "replace").strip()
        err_text = err.decode("utf-8", "replace").strip()
        if check and proc.returncode:
            raise RuntimeError(err_text or f"git {' '.join(args)} failed")
        return proc.returncode, text, err_text
    finally:
        await runner.stop(proc)


async def git_base_info(repo_path, preferred_base=""):
    """Inspect repository HEAD / base branch without mutating anything."""
    base = (preferred_base or "").strip()
    if not base:
        code, current, _ = await _git(["branch", "--show-current"], repo_path, check=False)
        base = current if code == 0 and current else "HEAD"
    code, sha, _ = await _git(["rev-parse", "--verify", f"{base}^{{commit}}"], repo_path, check=False)
    if code != 0 or not runner.SHA.fullmatch(sha):
        raise ValueError(f"无法解析基线版本 `{base}`，请检查仓库提交记录或基线分支名。")
    return base, sha


async def check_branch_ready(repo_path, mode, base_branch, branch):
    if not valid_branch_name(branch):
        raise ValueError("分支名不合法，请使用字母、数字及 / - _ . 组合。")
    _, base_sha = await git_base_info(repo_path, base_branch)
    code, _, _ = await _git(["show-ref", "--verify", f"refs/heads/{branch}"], repo_path, check=False)
    if code == 0:
        raise ValueError(f"分支 `{branch}` 已存在，请更换分支名。")
    if mode == "repo":
        _, status, _ = await _git(["status", "--porcelain"], repo_path)
        if status:
            raise ValueError("主仓库当前存在未提交修改，请先提交/暂存后再落盘代码，或勾选 worktree 模式。")
    return base_sha


async def prepare_branch(repo_path, mode, base_branch, branch, folder):
    """Create the target branch before Step 3 coding (main repo by default, worktree optional)."""
    base_sha = await check_branch_ready(repo_path, mode, base_branch, branch)

    if mode == "worktree":
        wt = (Path(folder) / "worktree").resolve()
        if wt.exists():
            raise ValueError("运行目录已存在 worktree，请重新发起或更换目录。")
        try:
            await _git(["worktree", "add", "-b", branch, str(wt), base_sha], repo_path, timeout=60)
        except RuntimeError as exc:
            raise ValueError(f"创建 worktree 分支失败：{exc}") from exc
        return str(wt), base_sha, str(wt)

    try:
        await _git(["checkout", "-b", branch, base_sha], repo_path, timeout=60)
    except RuntimeError as exc:
        raise ValueError(f"在主仓库创建并切换分支失败：{exc}") from exc
    return repo_path, base_sha, None


async def verify_branch(workdir, expected_branch):
    if not Path(workdir).is_dir():
        raise ValueError("代码工作目录不存在，无法继续修订。")
    _, current, _ = await _git(["branch", "--show-current"], workdir)
    if current != expected_branch:
        raise ValueError(f"当前目录位于分支 `{current or 'detached'}`，请切回 `{expected_branch}` 后再继续。")


def _in_scope(path, allowed_paths):
    if not allowed_paths:
        return True
    norm = path.replace("\\", "/").lstrip("./")
    for raw in allowed_paths:
        target = raw.replace("\\", "/").lstrip("./")
        if not target:
            continue
        if target.endswith("/") and norm.startswith(target):
            return True
        if norm == target:
            return True
    return False


def _untracked_diff(workdir, rel_path, max_bytes=120_000):
    full = Path(workdir) / rel_path
    try:
        raw = full.read_bytes()
    except OSError:
        return 0, ""
    if b"\x00" in raw[:4096]:
        return 0, f"diff --git a/{rel_path} b/{rel_path}\nnew file\nBinary file {rel_path} added\n"
    text = raw[:max_bytes].decode("utf-8", "replace")
    lines = text.splitlines()
    body = "\n".join("+" + line for line in lines)
    header = f"diff --git a/{rel_path} b/{rel_path}\nnew file\n--- /dev/null\n+++ b/{rel_path}\n@@ -0,0 +1,{len(lines)} @@\n"
    return len(lines), header + body + ("\n...（新文件内容已截断）\n" if len(raw) > max_bytes else "\n")


async def collect_git_facts(workdir, base_sha, branch, allowed_paths, folder):
    """Independently compute real git diff & scope-guard verification from the branch."""
    _, numstat_out, _ = await _git(["diff", "--numstat", "--no-ext-diff", base_sha], workdir, check=False)
    _, name_status_out, _ = await _git(["diff", "--name-status", "--no-ext-diff", base_sha], workdir, check=False)
    _, diff_out, _ = await _git(["diff", "--no-ext-diff", "--no-textconv", base_sha], workdir, check=False)
    _, untracked_out, _ = await _git(["ls-files", "--others", "--exclude-standard"], workdir, check=False)

    statuses = {}
    for line in name_status_out.splitlines():
        parts = line.split("\t")
        if len(parts) >= 2:
            statuses[parts[-1].replace("\\", "/")] = parts[0][:1]

    stats = {}
    for line in numstat_out.splitlines():
        parts = line.split("\t")
        if len(parts) >= 3:
            added = int(parts[0]) if parts[0].isdigit() else 0
            deleted = int(parts[1]) if parts[1].isdigit() else 0
            stats[parts[-1].replace("\\", "/")] = (added, deleted)

    files = []
    seen = set()
    for path, status in statuses.items():
        seen.add(path)
        added, deleted = stats.get(path, (0, 0))
        files.append({
            "path": path,
            "status": status,
            "added": added,
            "deleted": deleted,
            "in_scope": _in_scope(path, allowed_paths),
        })

    extra_diffs = []
    for raw_path in untracked_out.splitlines():
        path = raw_path.strip().replace("\\", "/")
        if not path or path in seen:
            continue
        added, patch = _untracked_diff(workdir, path)
        if patch:
            extra_diffs.append(patch)
        files.append({
            "path": path,
            "status": "A",
            "added": added,
            "deleted": 0,
            "in_scope": _in_scope(path, allowed_paths),
        })

    full_diff = "\n".join(part for part in (diff_out, *extra_diffs) if part).strip()
    (Path(folder) / "changes.diff").write_text(full_diff + ("\n" if full_diff else ""), encoding="utf-8")
    out_of_scope = [f["path"] for f in files if not f["in_scope"]]
    return {
        "branch": branch,
        "base_sha": base_sha,
        "changed_files": files,
        "out_of_scope_files": out_of_scope,
        "diff_file": "changes.diff",
    }, full_diff


def parse_codex_event(line):
    """Map codex exec --json JSONL lines into concise, safe progress updates."""
    text = (line or "").strip()
    if not text:
        return None
    try:
        ev = json.loads(text)
    except ValueError:
        return None
    if not isinstance(ev, dict):
        return None
    kind = str(ev.get("type") or "")
    item = ev.get("item") if isinstance(ev.get("item"), dict) else {}
    item_type = str(item.get("type") or "")

    if kind == "thread.started":
        return "已启动 Codex 会话"
    if kind == "turn.started":
        return "Codex 分析上下文中"
    if item_type == "command_execution":
        cmd = str(item.get("command") or "").strip()
        if cmd:
            short = cmd.splitlines()[0][:64]
            return f"执行命令 · {short}"
        return "执行仓库检查命令"
    if item_type == "file_change":
        changes = item.get("changes") or []
        if isinstance(changes, list) and changes:
            first = changes[0].get("path") if isinstance(changes[0], dict) else ""
            if first:
                return f"更新文件 · {Path(str(first)).name}"
        return "写入代码变更"
    if item_type == "reasoning":
        return "梳理分析与设计结构"
    if kind == "turn.completed":
        return "整理结构化产物"
    return None


def _extract_json_payload(raw_text):
    text = (raw_text or "").strip()
    if not text:
        raise ValueError("Codex 未输出结构化内容。")
    try:
        return json.loads(text)
    except ValueError:
        # Handle fenced JSON if an older CLI version wraps output.
        match = re.search(r"```(?:json)?\s*(\{[\s\S]*\})\s*```", text)
        if match:
            return json.loads(match.group(1))
        raise ValueError("无法解析 Codex 返回的 JSON 结构。")


async def run_codex_step(step, workdir, folder, prompt, log, timeout=1800):
    """Execute Codex CLI with strict --output-schema and JSONL event streaming."""
    sandbox = "workspace-write" if step == "code" else "read-only"
    folder = Path(folder)
    schema_file = folder / f".schema-{step}.json"
    out_file = folder / f".out-{step}.json"
    schema_file.write_text(json.dumps(sdd_schema.SCHEMAS[step], ensure_ascii=False), encoding="utf-8")
    if out_file.exists():
        out_file.unlink()

    command = [
        *runner.tool("codex"), "exec",
        "--sandbox", sandbox,
        "--skip-git-repo-check",
        "-c", 'approval_policy="never"',
        "--output-schema", str(schema_file),
        "--output-last-message", str(out_file),
        "--json", "-",
    ]
    proc = await asyncio.create_subprocess_exec(
        *command, cwd=workdir, env=runner.env(),
        start_new_session=os.name != "nt",
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        limit=2 * 1024 * 1024,
    )
    last_agent_text = ""
    raw_lines = []
    try:
        assert proc.stdin is not None and proc.stdout is not None and proc.stderr is not None
        proc.stdin.write(prompt.encode("utf-8"))
        await proc.stdin.drain()
        proc.stdin.close()

        async def drain_stderr():
            return (await proc.stderr.read()).decode("utf-8", "replace")

        stderr_task = asyncio.create_task(drain_stderr())
        try:
            async with asyncio.timeout(timeout):
                async for raw in proc.stdout:
                    line = raw.decode("utf-8", "replace").strip()
                    if not line:
                        continue
                    raw_lines.append(line)
                    stage = parse_codex_event(line)
                    if stage:
                        log(stage)
                    try:
                        ev = json.loads(line)
                        item = ev.get("item") if isinstance(ev, dict) else None
                        if isinstance(item, dict) and item.get("type") == "agent_message" and item.get("text"):
                            last_agent_text = str(item["text"])
                    except ValueError:
                        pass
                code = await proc.wait()
                err_text = await stderr_task
        except Exception:
            stderr_task.cancel()
            await asyncio.gather(stderr_task, return_exceptions=True)
            raise

        # Keep full diagnostic log inside the run directory only.
        log_file = folder / f"codex-{step}.log"
        log_file.write_text("\n".join(raw_lines[-200:]) + ("\n---STDERR---\n" + err_text if err_text else ""), encoding="utf-8")

        if code != 0:
            raise RuntimeError(f"Codex 退出码异常（{code}），请查看运行目录日志。")

        if out_file.is_file():
            payload = _extract_json_payload(out_file.read_text(encoding="utf-8"))
        elif last_agent_text:
            payload = _extract_json_payload(last_agent_text)
        else:
            raise ValueError("Codex 未生成结构化产物文件。")
        return sdd_schema.normalize_step(step, payload)
    finally:
        await runner.stop(proc)


async def run_codex_ask(prompt, timeout=180):
    """Read-only Q&A against Codex in an isolated temporary directory."""
    command = [
        *runner.tool("codex"), "exec",
        "--sandbox", "read-only",
        "--skip-git-repo-check",
        "-c", 'approval_policy="never"',
        "-",
    ]
    with tempfile.TemporaryDirectory(prefix="frontier-sdd-ask-") as cwd:
        output = await runner.capture(command, cwd, prompt, timeout=timeout)
    if not output:
        raise RuntimeError("Codex 未返回有效答复。")
    return output
