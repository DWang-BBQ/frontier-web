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

BRANCH = re.compile(r"^(?!/)(?!.*(?:\.\.|//|\@\{|\s))[A-Za-z0-9._/-]+(?<!/)(?<!\.lock)$")
MAX_OUTPUT = 8 * 1024 * 1024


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


def build_script(code_root, branch, report_path, jobs=8):
    root = str(code_root)
    if not root.startswith("/") or ".." in root.split("/"):
        raise ValueError("请检查远端代码根目录配置。")
    branch = validate_branch(branch)
    report = str(report_path)
    if not report.startswith("/tmp/") or ".." in report.split("/"):
        raise ValueError("远端报告路径不合法。")
    test_dir = shlex.quote(root + "/Test/dt")
    return " ".join([
        "set -eu;",
        f"cd {test_dir};",
        'test "$(git rev-parse --abbrev-ref HEAD)" = ' + shlex.quote(branch) + ";",
        "rm -rf build; mkdir build; cd build;",
        f"cmake .. && make taihang_test -j{int(jobs)};",
        "test -x ./deplibs/taihang_test;",
        f"./deplibs/taihang_test --gtest_output=json:{shlex.quote(report)}",
    ])


def _case_status(item):
    failures = item.get("failures") or []
    if failures or item.get("result") == "FAILED":
        return "failed"
    if item.get("result") == "SKIPPED" or item.get("status") == "NOTRUN":
        return "skipped"
    return "passed"


def _ms(value):
    try:
        return max(0, int(round(float(value) * 1000)))
    except (TypeError, ValueError):
        return 0


def parse_gtest_report(raw, *, run_id, project, branch, commit_sha, task_id, started, duration_ms, logs):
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
                "file": f"Test/dt/{suite_id}.cpp",
                "line": 0,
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
        if not suite_cases:
            counts = {
                "passed": max(0, int(suite_raw.get("tests", 0)) - int(suite_raw.get("failures", 0))),
                "failed": max(0, int(suite_raw.get("failures", 0))),
                "skipped": 0,
            }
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
    if total <= 0:
        raise ValueError("远端 DT 未执行任何用例。")
    verdict = "PASS" if failed == 0 else "BLOCK"
    summary = f"远端 Linux 执行 {total} 条 DT 用例，{passed} 条通过，{failed} 条失败，{skipped} 条跳过。"
    rules = [
        {"id": "R1", "label": "DT 用例零失败", "actual": f"{passed} 通过 / {failed} 失败 / {skipped} 跳过", "threshold": "0 失败", "passed": failed == 0, "blocking": True, "note": "taihang_test 全量 GTest 回归结果"},
        {"id": "R2", "label": "增量行覆盖率", "actual": "未采集", "threshold": "不阻断", "passed": True, "blocking": False, "note": "当前 GTest JSON 不包含覆盖率数据，覆盖率门禁待接入 gcov。"},
        {"id": "R3", "label": "增量分支覆盖率", "actual": "未采集", "threshold": "不阻断", "passed": True, "blocking": False, "note": "当前 GTest JSON 不包含覆盖率数据，覆盖率门禁待接入 gcov。"},
        {"id": "R4", "label": "远端 Linux 构建与回归", "actual": "taihang_test 构建并执行", "threshold": "构建成功且可执行", "passed": True, "blocking": True, "note": "clean build 后执行 Test/dt/build/deplibs/taihang_test"},
    ]
    return {
        "id": run_id,
        "task_id": task_id,
        "project": project,
        "title": f"{branch} · 全量 DT 回归",
        "branch": branch,
        "commit_sha": commit_sha,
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


def remote_failure_report(*, run_id, project, branch, commit_sha, started, duration_ms, message, tail, task_id=""):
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
        "title": f"{branch} · {title}",
        "branch": branch,
        "commit_sha": commit_sha,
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
            {"id": "R2", "label": "增量行覆盖率", "actual": "未采集", "threshold": "不阻断", "passed": True, "blocking": False, "note": "当前 GTest JSON 不包含覆盖率数据，覆盖率门禁待接入 gcov。"},
            {"id": "R3", "label": "增量分支覆盖率", "actual": "未采集", "threshold": "不阻断", "passed": True, "blocking": False, "note": "当前 GTest JSON 不包含覆盖率数据，覆盖率门禁待接入 gcov。"},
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
        f"git rev-parse --verify --quiet {shlex.quote(branch)}^{{commit}} >/dev/null; "
        'printf "commit=%s\\n" "$(git rev-parse HEAD)"'
    )
    code, out, err, tail = await remote_capture(host, check, timeout=60)
    if code != 0:
        raise ValueError("远端分支不存在，或远端代码目录不可用。")
    commit = next((line.split("=", 1)[1].strip() for line in out.splitlines() if line.startswith("commit=")), "")
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise ValueError("无法读取远端当前提交。")

    log("clean build taihang_test")
    started = time.monotonic()
    script = build_script(code_root, branch, report_path)
    code, out, err, tail = await remote_capture(host, script, log=log, timeout=7200)
    duration = int((time.monotonic() - started) * 1000)

    code, raw, _, _ = await remote_capture(host, f"cat {shlex.quote(report_path)}", timeout=60)
    if code == 0 and raw.strip():
        log("读取 GTest JSON 门禁结果")
    else:
        message = next((line for line in reversed(err.splitlines()) if line.strip()), "远端没有生成 GTest JSON 报告。")
        log("远端执行异常，生成阻断报告")
        return remote_failure_report(
            run_id=run_id, project=target_project, branch=branch, commit_sha=commit,
            started=int(time.time() * 1000 - duration), duration_ms=duration,
            message=message, tail=tail, task_id=task_id,
        )
    base_log_time = time.strftime("%H:%M:%S")
    logs = [
        {"time": base_log_time, "level": "INFO", "stage": "远端执行", "message": f"{branch} @ {commit[:8]} · clean build taihang_test"},
        *[
            {"time": base_log_time, "level": "ERROR" if "fail" in line.lower() else "INFO", "stage": "远端输出", "message": line}
            for line in tail[-30:]
        ],
    ]
    return parse_gtest_report(
        raw, run_id=run_id, project=target_project, branch=branch, commit_sha=commit,
        task_id=task_id, started=int(time.time() * 1000 - duration), duration_ms=duration, logs=logs,
    )
