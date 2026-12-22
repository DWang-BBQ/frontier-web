"""Remote Linux DT runner and GTest JSON conversion."""

import asyncio
import json
import os
import re
import shlex
import subprocess
import time
from collections import deque
from pathlib import Path

from .. import runner as base_runner
from . import coverage as dt_coverage

BRANCH = re.compile(r"^(?!/)(?!.*(?:\.\.|//|\@\{|\s))[A-Za-z0-9._/-]+(?<!/)(?<!\.lock)$")
MAX_OUTPUT = 8 * 1024 * 1024
SHA = re.compile(r"[a-fA-F0-9]{40}")
DIRTY_MARKER = "FRONTIER_DT_WORKTREE_DIRTY"


def validate_branch(branch):
    branch = (branch or "").strip()
    if not branch or len(branch) > 200 or not BRANCH.fullmatch(branch):
        raise ValueError("分支名不合法，请输入 Git 支持的远端分支名。")
    if branch.startswith("-") or branch.endswith(".lock"):
        raise ValueError("分支名不合法，请输入 Git 支持的远端分支名。")
    return branch


def ssh_command(host, script, timeout=7200):
    if not host or host.startswith("-") or any(c.isspace() for c in host) or "@" not in host:
        raise ValueError("请检查远端 Linux 主机配置。")
    return ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", host, script], timeout


def build_script(code_root, branch, report_path, jobs=8, *, commit_sha=None):
    root = str(code_root)
    if not root.strip("/") or not root.startswith("/") or ".." in root.split("/"):
        raise ValueError("请检查远端代码根目录配置。")
    branch = validate_branch(branch)
    report = str(report_path)
    if not report.startswith("/tmp/") or ".." in report.split("/"):
        raise ValueError("远端报告路径不合法。")
    test_dir = shlex.quote(root + "/Test/dt")
    if SHA.fullmatch(branch):
        commit_sha = branch.lower()
    if commit_sha is not None and not SHA.fullmatch(commit_sha):
        raise ValueError("远端提交 SHA 不合法。")
    # Run in the existing checkout. Never switch branches or discard edits.
    guards = []
    if not SHA.fullmatch(branch):
        guards.append('test "$(git rev-parse --abbrev-ref HEAD)" = ' + shlex.quote(branch))
    if commit_sha:
        guards.append('test "$(git rev-parse HEAD)" = ' + commit_sha)
    return " ".join([
        "set -eu;",
        f"cd {test_dir};",
        # Also protect the build across bridge instances and interrupted SSH sessions.
        "command -v flock >/dev/null || { echo '远端缺少 flock，未启动构建。' >&2; exit 2; };",
        "exec 9<.; flock -n 9 || { echo '远端 DT 工作区正忙。' >&2; exit 75; };",
        "check_revision() {",
        " && ".join(guards) + " || { echo '远端分支或提交已变化。' >&2; exit 76; };",
        """changes=$(git status --porcelain --untracked-files=normal -- :/ ':(top,exclude)Test/dt/build' ':(top,exclude)Test/build');""",
        f"""if [ -n "$changes" ]; then printf '\\n{DIRTY_MARKER}\\n'; fi;""",
        "}; check_revision;",
        "rm -rf build; mkdir build; cd build;",
        f"cmake ..; make taihang_test -j{int(jobs)};",
        "test -x ./deplibs/taihang_test;",
        "rc=0;",
        f"./deplibs/taihang_test --gtest_output=json:{shlex.quote(report)} || rc=$?;",
        'cd ..; check_revision; exit "$rc"',
    ])


def _case_status(item):
    if not isinstance(item, dict) or not item.get("name"):
        raise ValueError("GTest 用例缺少名称，无法确认执行结果。")
    failures = item.get("failures") or []
    if failures or item.get("errors") or item.get("result") == "FAILED":
        return "failed"
    if item.get("result") in ("SKIPPED", "SUPPRESSED") or item.get("status") == "NOTRUN":
        return "skipped"
    if item.get("status") == "RUN" and item.get("result") == "COMPLETED":
        return "passed"
    raise ValueError(f"GTest 用例 {item['name']} 缺少有效执行状态，无法放行。")


def _ms(value):
    try:
        return max(0, int(round(float(str(value).strip().removesuffix("s")) * 1000)))
    except (TypeError, ValueError, OverflowError):
        return 0


def _validate_counts(source, total, failed):
    for key, expected in (("tests", total), ("failures", failed), ("errors", 0)):
        if key in source and (type(source[key]) is not int or source[key] != expected):
            raise ValueError(f"GTest 报告的 {key} 与用例明细不符或存在执行错误，无法放行。")


def parse_gtest_report(raw, *, run_id, project, branch, commit_sha, task_id, started, duration_ms, logs,
                       exit_code=0, workspace_dirty=False):
    try:
        data = json.loads(raw)
        suites_raw = data["testsuites"]
        if not isinstance(suites_raw, list):
            raise TypeError
    except (ValueError, TypeError, KeyError) as exc:
        raise ValueError("远端 GTest JSON 报告无效。") from exc

    suites = []
    cases = []
    for suite_raw in suites_raw:
        if not isinstance(suite_raw, dict) or not isinstance(suite_raw.get("testsuite"), list):
            raise ValueError("GTest 报告缺少套件用例明细，无法放行。")
        suite_id = str(suite_raw.get("name") or "dt")
        suite_cases = []
        for item in suite_raw.get("testsuite") or []:
            status = _case_status(item)
            case_id = f"{suite_id}.{item.get('name', 'unknown')}"
            failures = item.get("failures") or []
            failure_text = "\n".join(str(f.get("failure", "")).strip() for f in failures if f.get("failure")).strip()
            suite_cases.append({
                "id": case_id,
                "title": str(item.get("name") or "unnamed"),
                "suite": suite_id,
                "kind": "normal",
                "status": status,
                "duration_ms": _ms(item.get("time")),
                "file": str(item.get("file") or ""),
                "line": max(0, item["line"]) if isinstance(item.get("line"), int) else 0,
                "ac_ids": [],
                "cp_ids": [],
                "chip": "remote-linux",
                "precondition": "远端 Linux 环境编译 taihang_test。",
                "trigger": f"执行 GTest 用例 {case_id}。",
                "expected": "测试断言全部通过。",
                "actual": failure_text if status == "failed" else ("测试通过。" if status == "passed" else "按 GTest 策略跳过。"),
                "observation": f"{case_id} GTest result",
                "log_excerpt": failure_text or None,
            })
        counts = {status: sum(c["status"] == status for c in suite_cases) for status in ("passed", "failed", "skipped")}
        _validate_counts(suite_raw, len(suite_cases), counts["failed"])
        suites.append({
            "id": suite_id,
            "label": suite_id,
            "module": "Test/dt",
            "chips": ["remote-linux"],
            "duration_ms": _ms(suite_raw.get("time")),
            **counts,
        })
        cases.extend(suite_cases)

    passed = sum(s["passed"] for s in suites)
    failed = sum(s["failed"] for s in suites)
    skipped = sum(s["skipped"] for s in suites)
    total = passed + failed + skipped
    _validate_counts(data, total, failed)
    if total <= 0:
        raise ValueError("远端 DT 未执行任何用例。")
    executed = passed + failed
    # A normal assertion failure exits with 1. Keep its case evidence without
    # treating it as an infrastructure failure or ignoring abnormal exits.
    normal_exit = exit_code == 0 or (exit_code == 1 and failed > 0)
    summary = f"远端 Linux 共 {total} 条 DT 用例，{passed} 条通过，{failed} 条失败，{skipped} 条跳过。"
    if not executed:
        summary += "没有实际执行的用例，无法放行。"
    if not normal_exit:
        summary += f"远端执行异常，退出码 {exit_code}。"
    if workspace_dirty:
        summary += "工作区含未提交改动，结果仅供自测。"
    rules = [
        {"id": "R1", "label": "DT 用例执行", "actual": f"{passed} 通过 / {failed} 失败 / {skipped} 跳过", "threshold": "至少执行 1 条且零失败", "passed": passed > 0 and failed == 0, "blocking": True, "note": "跳过和禁用的用例不计入实际执行数。"},
        *dt_coverage.uncollected_rules(),
        {"id": "R4", "label": "远端 Linux 构建与回归", "actual": f"退出码 {exit_code}", "threshold": "构建成功且进程正常结束", "passed": normal_exit, "blocking": True, "note": "异常退出时，即使已生成 GTest 报告也无法放行。"},
        {"id": "R5", "label": "提交版本核验", "actual": "存在未提交改动" if workspace_dirty else commit_sha[:8], "threshold": "工作区干净且版本一致", "passed": not workspace_dirty, "blocking": True, "note": "构建前和回归后核对工作区状态。"},
    ]
    verdict = "BLOCK" if any(r["blocking"] and not r["passed"] for r in rules) else "PASS"
    return {
        "id": run_id,
        "task_id": task_id,
        "project": project,
        "title": f"{branch[:8] if SHA.fullmatch(branch) else branch} · 全量 DT 回归",
        "branch": branch,
        "commit_sha": commit_sha,
        "exit_code": exit_code,
        "workspace_dirty": workspace_dirty,
        "suite": "full",
        "verdict": verdict,
        "summary": summary,
        "started": started,
        "duration_ms": max(1, int(duration_ms)),
        "chips": ["remote-linux"],
        "suites": suites,
        "rules": rules,
        "cases": cases,
        "coverage": [],
        "logs": logs,
    }


def remote_failure_report(*, run_id, project, branch, commit_sha, started, duration_ms, message, tail, task_id="", exit_code=None):
    message = " ".join((message or "远端构建或执行失败。").split())[:500]
    is_crash = any("segmentation fault" in line.lower() for line in tail)
    title = "taihang_test 进程段错误" if is_crash else "远端构建或执行失败"
    logs = [
        {"time": time.strftime("%H:%M:%S"), "level": "ERROR", "stage": "远端执行", "message": title},
        *[
            {"time": time.strftime("%H:%M:%S"), "level": "ERROR" if "fail" in line.lower() or "error" in line.lower() else "INFO", "stage": "远端输出", "message": line[:1000]}
            for line in tail[-50:]
        ],
    ]
    return {
        "id": run_id,
        "task_id": task_id,
        "project": project,
        "title": f"{branch[:8] if SHA.fullmatch(branch) else branch} · {title}",
        "branch": branch,
        "commit_sha": commit_sha,
        "exit_code": exit_code,
        "suite": "full",
        "verdict": "BLOCK",
        "summary": f"{title}，未生成 GTest JSON 报告，本次 DT 门禁阻断。原因：{message}",
        "started": started,
        "duration_ms": max(1, int(duration_ms)),
        "chips": ["remote-linux"],
        "suites": [{
            "id": "RemoteExecution", "label": "远端执行", "module": "Test/dt",
            "chips": ["remote-linux"], "duration_ms": max(1, int(duration_ms)),
            "passed": 0, "failed": 1, "skipped": 0,
        }],
        "rules": [
            {"id": "R1", "label": "DT 用例零失败", "actual": "0 通过 / 1 失败 / 0 跳过", "threshold": "0 失败", "passed": False, "blocking": True, "note": "远端执行异常中断，无法确认用例结果。"},
            *dt_coverage.uncollected_rules(),
            {"id": "R4", "label": "远端 Linux 构建与回归", "actual": title, "threshold": "构建成功且可执行", "passed": False, "blocking": True, "note": message},
        ],
        "cases": [{
            "id": "RemoteExecution.AbnormalExit", "title": title, "suite": "RemoteExecution",
            "kind": "abnormal", "status": "failed", "duration_ms": max(1, int(duration_ms)),
            "file": "Test/dt/build", "line": 0, "ac_ids": [], "cp_ids": [],
            "chip": "remote-linux", "precondition": "远端 Linux 环境编译 taihang_test。",
            "trigger": "clean build 后执行 Test/dt/build/deplibs/taihang_test。",
            "expected": "taihang_test 正常结束并生成 GTest JSON 报告。",
            "actual": message,
            "observation": "远端进程退出码与最后输出",
            "log_excerpt": "\n".join(tail[-50:]) or None,
        }],
        "coverage": [],
        "logs": logs,
    }


async def remote_capture(host, script, log=None, timeout=7200):
    command, timeout = ssh_command(host, script, timeout)
    try:
        proc = await asyncio.create_subprocess_exec(
            *command, cwd=str(Path(__file__).parents[2]), env=base_runner.env(),
            start_new_session=os.name != "nt", stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, limit=MAX_OUTPUT,
        )
    except FileNotFoundError as exc:
        raise ValueError("本机未找到 ssh 命令，无法连接远端 Linux。") from exc
    tail = deque(maxlen=200)
    try:
        assert proc.stdout is not None and proc.stderr is not None

        async def drain(stream):
            chunks = []
            size = 0
            async for raw in stream:
                size += len(raw)
                if size > MAX_OUTPUT:
                    raise ValueError("远端输出超过大小限制。")
                chunks.append(raw)
                line = raw.decode("utf-8", "replace").strip()
                if line:
                    tail.append(line[:1000])
                    if log and any(word in line.lower() for word in ("cmake", "make", "test", "fail")):
                        log(line[:1000])
            return b"".join(chunks)

        async with asyncio.timeout(timeout):
            out, err = await asyncio.gather(drain(proc.stdout), drain(proc.stderr))
            code = await proc.wait()
        return code, out.decode("utf-8", "replace"), err.decode("utf-8", "replace"), list(tail)
    finally:
        await base_runner.stop(proc)


async def run_remote_dt(host, code_root, branch, run_id, log=lambda stage: None, project="", task_id=""):
    branch = validate_branch(branch)
    target_project = project or branch
    report_path = f"/tmp/frontier-dt-{run_id.removeprefix('dt-')}.json"
    log("连接远端 Linux 并校验当前分支")
    check = (
        f"set -eu; cd {shlex.quote(str(code_root))}; "
        'printf "commit=%s\\n" "$(git rev-parse HEAD)"'
    )
    code, out, _, _ = await remote_capture(host, check, timeout=60)
    if code != 0:
        raise ValueError("远端分支不存在，或远端代码目录不可用。")
    commit = next((line.split("=", 1)[1].strip() for line in out.splitlines() if line.startswith("commit=")), "")
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise ValueError("无法读取远端当前提交。")
    if SHA.fullmatch(branch) and branch.lower() != commit:
        raise ValueError("远端当前提交与指定 SHA 不一致，未启动构建。")

    log("clean build taihang_test")
    started = time.monotonic()
    script = build_script(code_root, branch, report_path, commit_sha=commit)
    exit_code, out, err, tail = await remote_capture(host, script, log=log, timeout=7200)
    duration = int((time.monotonic() - started) * 1000)
    if exit_code == 76 and "远端分支或提交已变化。" in err:
        raise ValueError("远端分支或提交与本次 DT 不一致，请核对当前版本后重试。")
    if exit_code == 75 and "远端 DT 工作区正忙。" in err:
        raise ValueError("远端 DT 工作区正忙，请等待其他构建完成后重试。")

    read_code, raw, _, _ = await remote_capture(host, f"cat {shlex.quote(report_path)}", timeout=60)
    if read_code == 0 and raw.strip():
        log("读取 GTest JSON 门禁结果")
    else:
        message = next((line for line in reversed(err.splitlines()) if line.strip()), "远端没有生成 GTest JSON 报告。")
        log("远端执行异常，生成阻断报告")
        return remote_failure_report(
            run_id=run_id, project=target_project, branch=branch, commit_sha=commit,
            started=int(time.time() * 1000 - duration), duration_ms=duration,
            message=message, tail=tail, task_id=task_id, exit_code=exit_code,
        )
    base_log_time = time.strftime("%H:%M:%S")
    logs = [
        {"time": base_log_time, "level": "INFO", "stage": "远端执行", "message": f"{branch} @ {commit[:8]} · clean build taihang_test"},
        *[
            {"time": base_log_time, "level": "ERROR" if "fail" in line.lower() else "INFO", "stage": "远端输出", "message": line}
            for line in tail[-30:] if line != DIRTY_MARKER
        ],
    ]
    return parse_gtest_report(
        raw, run_id=run_id, project=target_project, branch=branch, commit_sha=commit,
        task_id=task_id, started=int(time.time() * 1000 - duration), duration_ms=duration, logs=logs,
        exit_code=exit_code, workspace_dirty=DIRTY_MARKER in out.splitlines(),
    )
