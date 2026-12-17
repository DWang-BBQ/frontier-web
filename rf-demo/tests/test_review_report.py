"""Synthetic reproduction of a mixed-confidence, two-platform review."""
import json
import unittest

from bridge import reports


def platform_report():
    directory = "src/radio/maps/platform_a/components/parameters/"
    return {
        "execution_status": "completed",
        "risk_level": "MEDIUM",
        "merge_recommendation": {"recommendation": "NEEDS_REVIEW", "risk_score": 18},
        "performance": {"backend_fallback": {"active_backend": "codeagent", "fallback_triggered": True}},
        "pending_issue_ids": ["ISS-001"],
        "issues": [
            {"issue_id": "ISS-001", "severity": "major", "confidence": 0.5, "scenario_id": "SCN-002",
             "reason": "Confirm whether both platforms need the new mapping",
             "verification": {"verdict": "uncertain", "publish_suppressed": True},
             "location": {"file": directory + "mapping.c", "source_line": 371}},
            {"issue_id": "ISS-002", "severity": "minor", "confidence": 0.65, "scenario_id": "SCN-001",
             "reason": "Confirm how the band selects a parameter",
             "verification": {"verdict": "skipped"},
             "location": {"file": directory + "selector.c", "source_line": 2080,
                          "binding_status": "exact", "code_quote": "return is_active(channel);"}},
        ],
        "behaviors": [
            {"behavior_id": "BHV-001", "scenario_id": "SCN-001", "before": "default", "after": "indexed"},
            {"behavior_id": "BHV-002", "scenario_id": "SCN-002", "before": "symmetric", "after": "A only"},
        ],
        "ut_coverage_summary": {
            "profile_scenarios": 8, "disposed_profile_scenarios": 3,
            "missing_profile_scenarios": ["stop", "transition", "timeout", "conflict", "idle"],
            "required_scenarios": 3, "covered_required_scenarios": 3,
            "suggested_scenarios": ["SCN-001", "SCN-002", "SCN-003"], "existing_covered_scenarios": [],
        },
    }


class ReportTest(unittest.TestCase):
    def test_scope_distinguishes_citations_suggestions_and_missing_checks(self):
        view = reports.normalize(platform_report())
        self.assertEqual((view["riskLevel"], view["riskScore"]), ("MEDIUM", 18))
        self.assertTrue(view["fallbackTriggered"])
        coverage = view["coverage"]
        self.assertEqual(coverage["checks"], [3, 8])
        self.assertEqual(coverage["required"], [3, 3])
        self.assertEqual(len(coverage["missing"]), 5)
        self.assertEqual((coverage["suggested"], coverage["cited"]), (3, 0))

    def test_missing_metrics_do_not_become_zeroes(self):
        view = reports.normalize({"merge_recommendation": {"risk_score": 0},
                                  "ut_coverage_summary": {"profile_scenarios": 8}})
        self.assertEqual(view["riskScore"], 0)
        self.assertFalse(view["coverage"])
        self.assertIsNone(reports.normalize({})["riskScore"])

    def test_manual_and_skipped_are_distinct_and_not_matched_by_order(self):
        data = platform_report()
        first, second = reports.normalize(data)["issues"]
        self.assertEqual((first["pending"], first["verdict"], first["confidence"]), (True, "uncertain", 0.5))
        self.assertEqual((second["pending"], second["verdict"], second["confidence"]), (False, "skipped", 0.65))
        self.assertEqual((first["line"], second["line"]), (371, 2080))
        self.assertEqual((first["behaviors"], second["behaviors"]), (["BHV-002"], ["BHV-001"]))
        self.assertEqual(second["quote"], "return is_active(channel);")
        del data["pending_issue_ids"]
        del data["issues"][0]["scenario_id"]
        first = reports.normalize(data)["issues"][0]
        self.assertTrue(first["pending"])
        self.assertEqual(first["behaviors"], [])

    def test_discussion_includes_only_the_linked_scenario(self):
        data = platform_report()
        run = dict(project="demo/radio", iid=1, base="a", head="b", status="completed")
        for mode in ("ask", "plan"):
            prompt = reports.discussion_prompt(run, data, "ISS-001", mode, "Why?", [], "")
            evidence = json.loads(prompt.splitlines()[1])
            self.assertEqual(evidence["issue"]["issue_id"], "ISS-001")
            self.assertEqual([b["id"] for b in evidence["behaviors"]], ["BHV-002"])
            self.assertNotIn("ISS-002", prompt)
