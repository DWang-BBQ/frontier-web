"""Adapter boundary for the existing Linux coverage job. No command is configured yet."""

from dataclasses import dataclass


@dataclass(frozen=True)
class CoverageResult:
    run_id: str
    commit_sha: str
    files: list[dict]  # DtFileCoverage in src/dt/model.ts
    rules: list[dict]  # R2 (lines), R3 (branches), with the project's thresholds


async def collect(*, host, code_root, project, run_id, branch, commit_sha, log) -> CoverageResult | None:
    """Return None until the production trigger and report format are available."""
    return None


def uncollected_rules():
    return [
        {"id": rule_id, "label": label, "actual": "未采集", "threshold": "不阻断",
         "passed": None, "blocking": False, "note": "本次没有覆盖率数据，未参与门禁判定。"}
        for rule_id, label in (("R2", "增量行覆盖率"), ("R3", "增量分支覆盖率"))
    ]


async def attach(report, remote, log):
    if report["verdict"] != "PASS":
        return
    result = await collect(
        **remote, project=report["project"], run_id=report["id"],
        branch=report["branch"], commit_sha=report["commit_sha"], log=log,
    )
    if result is None:
        return
    if (result.run_id, result.commit_sha) != (report["id"], report["commit_sha"]):
        raise ValueError("覆盖率报告与本次 DT 的运行编号或提交版本不一致。")
    rules = {r["id"]: r for r in result.rules}
    if not result.files or len(result.rules) != 2 or set(rules) != {"R2", "R3"}:
        raise ValueError("覆盖率报告缺少文件明细或行、分支覆盖率判定。")
    report["coverage"] = result.files
    report["rules"] = [rules.get(r["id"], r) for r in report["rules"]]
    if any(r["blocking"] and r["passed"] is not True for r in result.rules):
        report["verdict"] = "BLOCK"
        report["summary"] += "增量覆盖率未达到项目门限。"
