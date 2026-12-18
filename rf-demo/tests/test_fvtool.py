"""Comprehensive tests for FVTool backend DSP engine & FastAPI service (T01–T12)."""
from __future__ import annotations

import json
import math
import tempfile
import threading
import unittest
from contextlib import ExitStack
from pathlib import Path

import numpy as np
from fastapi.testclient import TestClient
from scipy import signal

from bridge.fvtool import (
    FvtoolError,
    analyze_filter,
    design_filter,
    evaluate_points,
    export_design,
    get_capabilities,
    import_filter,
    measure_filter,
    run_swept_sine_verification,
)
from bridge.fvtool.core_math import effective_filter_order, eval_freqz
from bridge.fvtool.io_codec import compare_filter_responses, filter_from_dict, filter_to_dict
from bridge.service import create_app

FS_RF = 368.64e6
HEADERS = {"X-Frontier": "fvtool"}
API = "/api/fvtool"


class FvtoolCoreTest(unittest.TestCase):
    def test_capabilities_matrix_and_constraints(self):
        cap_fir_hp = get_capabilities("fir", "real", "highpass")
        methods = {m["id"]: m for m in cap_fir_hp["methods"]}
        self.assertEqual(methods["equiripple"]["parity"], "odd")
        self.assertIn("奈奎斯特", methods["equiripple"]["parity_reason"])
        self.assertEqual(methods["least_squares"]["parity"], "odd")
        self.assertFalse(methods["complex_ls"]["enabled"])

        cap_fir_cplx = get_capabilities("fir", "complex", "bandpass")
        methods_c = {m["id"]: m for m in cap_fir_cplx["methods"]}
        self.assertTrue(methods_c["complex_ls"]["enabled"])
        self.assertTrue(methods_c["complex_ls"]["supports_asymmetric_complex_bandpass"])
        self.assertFalse(methods_c["equiripple"]["supports_asymmetric_complex_bandpass"])
        self.assertEqual(cap_fir_cplx["complex_options"]["default_frequency_range"], "centered")

        cap_iir_bp = get_capabilities("iir", "real", "bandpass")
        methods_iir = {m["id"]: m for m in cap_iir_bp["methods"]}
        self.assertEqual(methods_iir["butterworth"]["order_parity"], "even")
        self.assertEqual(methods_iir["elliptic"]["min_total_order"], 2)

    def test_t01_mode_a_real_fir_equiripple_lowpass(self):
        res = design_filter(
            {
                "mode": "A",
                "structure": "fir",
                "coefficient_type": "real",
                "response": "lowpass",
                "method": "equiripple",
                "fs_hz": FS_RF,
                "taps": 65,
                "edges_hz": {"fpass": 90e6, "fstop": 110e6},
                "algorithm_options": {"w_stop_over_w_pass": 5.7564},
            }
        )
        flt = res["filter"]
        meas = res["measurement"]
        self.assertEqual(res["resolved_params"]["order"], 64)
        self.assertEqual(meas["structure_info"]["taps"], 65)
        self.assertEqual(meas["structure_info"]["order"], 64)
        self.assertAlmostEqual(meas["group_delay"]["mean_samples"], 32.0, places=6)
        self.assertAlmostEqual(meas["group_delay"]["mean_ns"], 32.0 * 1e9 / FS_RF, places=2)
        self.assertAlmostEqual(meas["group_delay"]["mean_ns"], 86.81, delta=0.02)
        self.assertAlmostEqual(meas["summary"]["worst_passband_ripple_db"], 0.0315, delta=0.002)
        self.assertAlmostEqual(meas["summary"]["min_stopband_attenuation_db"], 70.03, delta=0.15)
        # No acceptance targets passed -> verdict must be unset
        self.assertEqual(meas["verdict"], "unset")

        # Zero-phase view available for Type I linear-phase FIR
        ana = analyze_filter(flt, views=["magnitude", "zero_phase", "group_delay", "phase_delay"])
        self.assertTrue(ana["zero_phase"]["available"])
        self.assertEqual(ana["zero_phase"]["fir_type"], "Type I")
        # Phase delay at DC must be None
        self.assertIsNone(ana["phase_delay"]["samples"][0])

    def test_t02_mode_a_insufficient_taps_preserves_result_and_reports_gap(self):
        res = design_filter(
            {
                "mode": "A",
                "structure": "fir",
                "coefficient_type": "real",
                "response": "lowpass",
                "method": "equiripple",
                "fs_hz": FS_RF,
                "taps": 21,
                "edges_hz": {"fpass": 90e6, "fstop": 110e6},
                "algorithm_options": {"w_stop_over_w_pass": 5.7564},
                "targets": {"apass_db": 0.1, "astop_db": 60.0},
            }
        )
        meas = res["measurement"]
        self.assertEqual(res["resolved_params"]["taps"], 21)
        self.assertEqual(meas["verdict"], "fail")
        self.assertEqual(meas["verdict_label"], "未通过")
        self.assertLess(meas["summary"]["min_stopband_attenuation_margin_db"], 0.0)
        self.assertLess(meas["summary"]["worst_passband_ripple_margin_db"], 0.0)

    def test_t03_mode_b_fir_auto_order_equiripple_firls_and_windows(self):
        base = {
            "mode": "B",
            "structure": "fir",
            "coefficient_type": "real",
            "response": "lowpass",
            "fs_hz": FS_RF,
            "edges_hz": {"fpass": 90e6, "fstop": 110e6},
            "targets": {"apass_db": 0.1, "astop_db": 60.0},
        }
        # 1. Equiripple allowing both odd & even taps -> 52 taps
        r_eq = design_filter({**base, "method": "equiripple"})
        self.assertEqual(r_eq["measurement"]["verdict"], "pass")
        self.assertEqual(r_eq["resolved_params"]["taps"], 52)
        self.assertTrue(r_eq["search_record"]["minimality_confirmed"])
        # Confirm shorter legal candidate (51) fails
        r_51 = design_filter(
            {
                **base,
                "mode": "A",
                "method": "equiripple",
                "taps": 51,
                "algorithm_options": {"w_stop_over_w_pass": r_eq["search_record"]["w_stop_over_w_pass"]},
            }
        )
        self.assertEqual(r_51["measurement"]["verdict"], "fail")

        # 2. Equiripple with chip odd-only allowed_taps -> 53 taps
        r_odd = design_filter(
            {
                **base,
                "method": "equiripple",
                "search_options": {"allowed_taps": list(range(3, 129, 2))},
            }
        )
        self.assertEqual(r_odd["measurement"]["verdict"], "pass")
        self.assertEqual(r_odd["resolved_params"]["taps"], 53)

        # 3. Odd-only FIRLS -> ~67 taps, and 65 fails
        r_ls = design_filter({**base, "method": "least_squares"})
        self.assertEqual(r_ls["measurement"]["verdict"], "pass")
        self.assertEqual(r_ls["resolved_params"]["taps"], 67)
        self.assertEqual(r_ls["search_record"]["weight_rule"], "(delta_p / delta_s)^2")

        # 4. Window method: Kaiser succeeds; Hamming honestly reports no solution in range
        r_kaiser = design_filter({**base, "method": "window", "algorithm_options": {"window": "kaiser"}})
        self.assertEqual(r_kaiser["measurement"]["verdict"], "pass")
        self.assertGreater(r_kaiser["resolved_params"]["beta"], 5.0)
        with self.assertRaises(FvtoolError) as ctx:
            design_filter(
                {
                    **base,
                    "method": "window",
                    "algorithm_options": {"window": "hamming"},
                    "search_options": {"min_taps": 3, "max_taps": 129},
                }
            )
        self.assertEqual(ctx.exception.code, "NO_SOLUTION_IN_RANGE")

        # 5. Window method: Chebwin succeeds and keeps sidelobe separate from measured stopband
        r_cheb = design_filter({**base, "method": "window", "algorithm_options": {"window": "chebwin"}})
        self.assertEqual(r_cheb["measurement"]["verdict"], "pass")
        self.assertIn("sidelobe_attenuation_db", r_cheb["resolved_params"])

    def test_t04_illegal_even_taps_highpass_bandstop_and_firls(self):
        for resp, edges in [
            ("highpass", {"fstop": 80e6, "fpass": 100e6}),
            ("bandstop", {"fpass1": 40e6, "fstop1": 60e6, "fstop2": 100e6, "fpass2": 120e6}),
        ]:
            with self.assertRaises(FvtoolError) as ctx:
                design_filter(
                    {
                        "mode": "A",
                        "structure": "fir",
                        "coefficient_type": "real",
                        "response": resp,
                        "method": "equiripple",
                        "fs_hz": FS_RF,
                        "taps": 64,
                        "edges_hz": edges,
                    }
                )
            self.assertEqual(ctx.exception.code, "ILLEGAL_EVEN_TAPS")
            self.assertEqual(ctx.exception.field, "taps")

        with self.assertRaises(FvtoolError) as ctx_ls:
            design_filter(
                {
                    "mode": "A",
                    "structure": "fir",
                    "coefficient_type": "real",
                    "response": "lowpass",
                    "method": "least_squares",
                    "fs_hz": FS_RF,
                    "taps": 64,
                    "edges_hz": {"fpass": 90e6, "fstop": 110e6},
                }
            )
        self.assertEqual(ctx_ls.exception.code, "ILLEGAL_EVEN_TAPS")

    def test_t05_complex_fir_single_bandpass_symmetric_and_asymmetric(self):
        # Symmetric single complex bandpass via equiripple prototype shift
        res_eq = design_filter(
            {
                "mode": "A",
                "structure": "fir",
                "coefficient_type": "complex",
                "response": "bandpass",
                "method": "equiripple",
                "fs_hz": FS_RF,
                "taps": 65,
                "edges_hz": {"fstop1": 10e6, "fpass1": 30e6, "fpass2": 70e6, "fstop2": 90e6},
                "algorithm_options": {"w_stop_over_w_pass": 5.7564},
                "targets": {"apass_db": 0.1, "astop_db": 60.0},
            }
        )
        flt = res_eq["filter"]
        self.assertEqual(res_eq["resolved_params"]["shift_hz"], 50e6)
        self.assertEqual(res_eq["resolved_params"]["prototype_response"], "lowpass")
        self.assertEqual(res_eq["measurement"]["verdict"], "pass")
        # Verify +50 MHz passes and -50 MHz is suppressed (no mirror passband!)
        pts = evaluate_points(flt, freqs_hz=[50e6, -50e6])["points"]
        self.assertAlmostEqual(pts[0]["magnitude_db"], 0.0, delta=0.05)
        self.assertLess(pts[1]["magnitude_db"], -65.0)
        # Coefficients and time-domain impulse retain non-zero imaginary part
        self.assertGreater(float(np.max(np.abs(flt.b.imag))), 1e-3)
        ana = analyze_filter(flt, views=["impulse", "zero_phase"])
        self.assertTrue(ana["impulse"]["is_complex"])
        self.assertGreater(max(abs(v) for v in ana["impulse"]["imag"]), 1e-3)
        self.assertFalse(ana["zero_phase"]["available"])

        # Asymmetric complex bandpass: prototype-shift method must reject without averaging
        asym_edges = {"fstop1": 20e6, "fpass1": 30e6, "fpass2": 70e6, "fstop2": 100e6}
        with self.assertRaises(FvtoolError) as ctx_asym:
            design_filter(
                {
                    "mode": "A",
                    "structure": "fir",
                    "coefficient_type": "complex",
                    "response": "bandpass",
                    "method": "equiripple",
                    "fs_hz": FS_RF,
                    "taps": 65,
                    "edges_hz": asym_edges,
                }
            )
        self.assertEqual(ctx_asym.exception.code, "ASYMMETRIC_COMPLEX_BANDPASS_UNSUPPORTED")

        # Asymmetric complex bandpass with complex_ls succeeds in both Mode A and Mode B
        res_cls = design_filter(
            {
                "mode": "B",
                "structure": "fir",
                "coefficient_type": "complex",
                "response": "bandpass",
                "method": "complex_ls",
                "fs_hz": FS_RF,
                "edges_hz": asym_edges,
                "targets": {"apass_db": 0.2, "astop_db": 50.0},
                "search_options": {"min_taps": 21, "max_taps": 151},
            }
        )
        self.assertEqual(res_cls["measurement"]["verdict"], "pass")
        pts_cls = evaluate_points(res_cls["filter"], freqs_hz=[50e6, -50e6])["points"]
        self.assertAlmostEqual(pts_cls[0]["magnitude_db"], 0.0, delta=0.2)
        self.assertLess(pts_cls[1]["magnitude_db"], -50.0)

        # Complex Nyquist wrap-around test (shift near +Fs/2)
        res_wrap = design_filter(
            {
                "mode": "A",
                "structure": "fir",
                "coefficient_type": "complex",
                "response": "lowpass",
                "method": "equiripple",
                "fs_hz": FS_RF,
                "taps": 65,
                "edges_hz": {"fpass": 30e6, "fstop": 50e6},
                "shift_hz": 170e6,
                "complex_band_mode": "prototype_shift",
                "targets": {"apass_db": 0.2, "astop_db": 50.0},
            }
        )
        # Wrapped passband must split across +/-184.32 MHz into 2 segments
        self.assertEqual(len(res_wrap["measurement"]["passbands"]), 2)
        self.assertEqual(res_wrap["measurement"]["verdict"], "pass")

    def test_t06_all_four_iir_methods_and_four_responses_mode_a_and_b(self):
        configs = {
            "lowpass": {"fpass": 60e6, "fstop": 100e6},
            "highpass": {"fstop": 60e6, "fpass": 100e6},
            "bandpass": {"fstop1": 35e6, "fpass1": 55e6, "fpass2": 105e6, "fstop2": 125e6},
            "bandstop": {"fpass1": 35e6, "fstop1": 55e6, "fstop2": 105e6, "fpass2": 125e6},
        }
        for method in ("butterworth", "cheby1", "cheby2", "elliptic"):
            for resp, edges in configs.items():
                # Mode A with total_order = 8
                res_a = design_filter(
                    {
                        "mode": "A",
                        "structure": "iir",
                        "coefficient_type": "real",
                        "response": resp,
                        "method": method,
                        "fs_hz": FS_RF,
                        "total_order": 8,
                        "edges_hz": edges,
                        "targets": {"apass_db": 0.5, "astop_db": 40.0},
                    }
                )
                self.assertEqual(res_a["resolved_params"]["total_order"], 8, f"Mode A {method}/{resp}")
                self.assertEqual(res_a["measurement"]["structure_info"]["order"], 8)
                self.assertTrue(res_a["measurement"]["structure_info"]["is_stable"])
                self.assertLess(res_a["measurement"]["structure_info"]["max_pole_radius"], 1.0 - 1e-12)

                # Verify Butterworth Mode A bilinear prewarping hits exact -0.5 dB at passband edge
                if method == "butterworth":
                    pb_edge = edges["fpass"] if resp in ("lowpass", "highpass") else edges["fpass1"]
                    pt = evaluate_points(res_a["filter"], freqs_hz=[pb_edge])["points"][0]
                    self.assertAlmostEqual(pt["magnitude_db"], -0.5, places=5)

                # Mode B auto-order + independent SOS verification
                res_b = design_filter(
                    {
                        "mode": "B",
                        "structure": "iir",
                        "coefficient_type": "real",
                        "response": resp,
                        "method": method,
                        "fs_hz": FS_RF,
                        "edges_hz": edges,
                        "targets": {"apass_db": 0.5, "astop_db": 40.0},
                        "search_options": {"max_order": 32},
                    }
                )
                self.assertEqual(res_b["measurement"]["verdict"], "pass", f"Mode B {method}/{resp}")
                self.assertTrue(res_b["measurement"]["structure_info"]["is_stable"])
                self.assertLess(res_b["measurement"]["structure_info"]["max_pole_radius"], 1.0 - 1e-12)
                if resp in ("bandpass", "bandstop"):
                    self.assertEqual(res_b["resolved_params"]["total_order"] % 2, 0)

        # Odd total order rejected for IIR bandpass
        with self.assertRaises(FvtoolError) as ctx_odd:
            design_filter(
                {
                    "mode": "A",
                    "structure": "iir",
                    "coefficient_type": "real",
                    "response": "bandpass",
                    "method": "elliptic",
                    "fs_hz": FS_RF,
                    "total_order": 7,
                    "edges_hz": configs["bandpass"],
                    "targets": {"apass_db": 0.5, "astop_db": 40.0},
                }
            )
        self.assertEqual(ctx_odd.exception.code, "ILLEGAL_ODD_IIR_ORDER")

        # Complex IIR symmetric bandpass via prototype shift
        res_ciir = design_filter(
            {
                "mode": "B",
                "structure": "iir",
                "coefficient_type": "complex",
                "response": "bandpass",
                "method": "elliptic",
                "fs_hz": FS_RF,
                "edges_hz": {"fstop1": 10e6, "fpass1": 30e6, "fpass2": 70e6, "fstop2": 90e6},
                "targets": {"apass_db": 0.2, "astop_db": 60.0},
            }
        )
        self.assertEqual(res_ciir["measurement"]["verdict"], "pass")
        pts_ci = evaluate_points(res_ciir["filter"], freqs_hz=[50e6, -50e6])["points"]
        self.assertAlmostEqual(pts_ci[0]["magnitude_db"], 0.0, delta=0.25)
        self.assertLess(pts_ci[1]["magnitude_db"], -60.0)

    def test_t07_ba_import_pure_delay_and_complex_pole(self):
        # 1. 2-sample pure delay: b = [0, 0, 1], a = [1]
        imp_delay = import_filter({"format": "ba", "b_real": [0.0, 0.0, 1.0], "a_real": [1.0], "fs_hz": 100e6})
        flt_d = imp_delay["filter"]
        self.assertEqual(flt_d.structure, "fir")
        self.assertEqual(effective_filter_order(flt_d), 2)
        ana_d = analyze_filter(flt_d, views=["magnitude", "group_delay", "phase_delay"], num_points=129)
        self.assertTrue(all(abs(v - 2.0) < 1e-9 for v in ana_d["group_delay"]["samples"]))
        self.assertIsNone(ana_d["phase_delay"]["samples"][0])  # undefined at DC
        self.assertTrue(all(abs(v - 2.0) < 1e-9 for v in ana_d["phase_delay"]["samples"][1:]))
        # No fabricated verdict
        self.assertEqual(imp_delay["measurement"]["verdict"], "unset")

        # 2. First-order complex pole at z = +0.5j: b = [1], a = [1, -0.5j]
        imp_c = import_filter(
            {
                "format": "ba",
                "b_real": [1.0],
                "a_real": [1.0, 0.0],
                "a_imag": [0.0, -0.5],
                "fs_hz": 100e6,
            }
        )
        flt_c = imp_c["filter"]
        self.assertEqual(flt_c.structure, "iir")
        self.assertTrue(flt_c.is_complex)
        self.assertEqual(effective_filter_order(flt_c), 1)
        ana_c = analyze_filter(flt_c, views=["zero_pole", "impulse", "magnitude"], frequency_range="centered", num_points=257)
        self.assertAlmostEqual(ana_c["zero_pole"]["max_pole_radius"], 0.5, places=9)
        self.assertTrue(ana_c["zero_pole"]["is_stable"])
        poles = ana_c["zero_pole"]["poles"]
        self.assertEqual(len(poles), 1)
        self.assertAlmostEqual(poles[0]["real"], 0.0, places=9)
        self.assertAlmostEqual(poles[0]["imag"], 0.5, places=9)
        # Check impulse response h[n] = (0.5j)^n -> 1, 0.5j, -0.25, -0.125j
        self.assertAlmostEqual(ana_c["impulse"]["real"][0], 1.0, places=9)
        self.assertAlmostEqual(ana_c["impulse"]["imag"][1], 0.5, places=9)
        self.assertAlmostEqual(ana_c["impulse"]["real"][2], -0.25, places=9)
        self.assertAlmostEqual(ana_c["impulse"]["imag"][3], -0.125, places=9)
        # Check asymmetric positive vs negative frequency (+25 MHz -> w=+pi/2: |H|=2; -25 MHz -> w=-pi/2: |H|=2/3)
        pts = evaluate_points(flt_c, freqs_hz=[25e6, -25e6])["points"]
        self.assertAlmostEqual(pts[0]["magnitude_linear"], 2.0, places=9)
        self.assertAlmostEqual(pts[1]["magnitude_linear"], 2.0 / 3.0, places=9)

    def test_t08_odd_order_iir_sos_roundtrip_order_and_freqz(self):
        # 5th-order Butterworth has zero-padding distributed across different SOS sections (a2=0 in sec 0, b2=0 in sec 2)
        res = design_filter(
            {
                "mode": "A",
                "structure": "iir",
                "coefficient_type": "real",
                "response": "lowpass",
                "method": "butterworth",
                "fs_hz": 100e6,
                "total_order": 5,
                "edges_hz": {"fpass": 15e6, "fstop": 30e6},
            }
        )
        flt_orig = res["filter"]
        self.assertEqual(flt_orig.sos.shape[0], 3)
        self.assertEqual(effective_filter_order(flt_orig), 5)

        rec = {
            "design_id": "testodd5",
            "name": "butter5",
            "filter": filter_to_dict(flt_orig),
            "resolved_params": res["resolved_params"],
            "measurement": res["measurement"],
        }
        # Export to CSV and JSON, re-import both
        exp_csv = export_design(rec, "csv")
        imp_csv = import_filter({"format": "csv", "content": exp_csv["content"]})
        self.assertEqual(effective_filter_order(imp_csv["filter"]), 5)
        self.assertEqual(imp_csv["validation_info"]["effective_order"], 5)
        diff_csv = compare_filter_responses(flt_orig, imp_csv["filter"])
        self.assertLess(diff_csv["max_relative_diff"], 1e-13)

        exp_json = export_design(rec, "json")
        imp_json = import_filter({"format": "json", "content": exp_json["content"]})
        self.assertEqual(effective_filter_order(imp_json["filter"]), 5)
        diff_json = compare_filter_responses(flt_orig, imp_json["filter"])
        self.assertLess(diff_json["max_relative_diff"], 1e-13)

        # Also test direct BA -> SOS conversion of odd-order filter
        b, a = signal.butter(5, 15e6, fs=100e6, output="ba")
        imp_ba = import_filter({"format": "ba", "b_real": b.tolist(), "a_real": a.tolist(), "fs_hz": 100e6})
        self.assertEqual(effective_filter_order(imp_ba["filter"]), 5)
        w = np.linspace(0, math.pi, 1024)
        _, h_ref = signal.freqz(b, a, worN=w)
        h_imp = eval_freqz(imp_ba["filter"], w)
        self.assertLess(float(np.max(np.abs(h_ref - h_imp))), 1e-11)

    def test_t10_search_cap_non_convergent_injection_and_cancellation(self):
        base = {
            "mode": "B",
            "structure": "fir",
            "coefficient_type": "real",
            "response": "lowpass",
            "method": "equiripple",
            "fs_hz": FS_RF,
            "edges_hz": {"fpass": 90e6, "fstop": 110e6},
            "targets": {"apass_db": 0.1, "astop_db": 60.0},
        }
        # 1. Search cap 21 -> NO_SOLUTION_IN_RANGE
        with self.assertRaises(FvtoolError) as ctx:
            design_filter({**base, "search_options": {"min_taps": 3, "max_taps": 21}})
        self.assertEqual(ctx.exception.code, "NO_SOLUTION_IN_RANGE")
        self.assertTrue(len(ctx.exception.details["suggestions"]) >= 1)

        # 2. Inject non-convergence at L=50 -> skips L=50, finds L=52, marks minimality_confirmed=False
        def fail_at_50(L: int):
            if L == 50:
                raise ValueError("Simulated Remez non-convergence at L=50")

        res = design_filter({**base, "search_options": {"min_taps": 48, "max_taps": 60}}, candidate_hook=fail_at_50)
        self.assertEqual(res["resolved_params"]["taps"], 52)
        self.assertFalse(res["search_record"]["minimality_confirmed"])
        self.assertEqual([x["taps"] for x in res["search_record"]["skipped_non_convergent"]], [50])
        self.assertTrue(any("最小性未确认" in w for w in res["warnings"]))

        # 3. Cancellation stops cleanly
        ev = threading.Event()
        ev.set()
        with self.assertRaises(FvtoolError) as ctx_cancel:
            design_filter({**base, "search_options": {"min_taps": 3, "max_taps": 100}}, cancel_event=ev)
        self.assertEqual(ctx_cancel.exception.code, "CANCELLED")

    def test_swept_sine_verification_fir_iir_and_unconverged_warning(self):
        # Complex FIR
        res_fir = design_filter(
            {
                "mode": "A",
                "structure": "fir",
                "coefficient_type": "complex",
                "response": "bandpass",
                "method": "equiripple",
                "fs_hz": FS_RF,
                "taps": 41,
                "edges_hz": {"fstop1": 10e6, "fpass1": 30e6, "fpass2": 70e6, "fstop2": 90e6},
            }
        )
        sw_fir = run_swept_sine_verification(res_fir["filter"], num_tones=17)
        self.assertEqual(sw_fir["source"], "time_domain_swept_sine")
        self.assertTrue(sw_fir["all_converged"])
        self.assertLess(sw_fir["summary"]["max_complex_error"], 1e-12)

        # Stable IIR
        res_iir = design_filter(
            {
                "mode": "A",
                "structure": "iir",
                "coefficient_type": "real",
                "response": "lowpass",
                "method": "elliptic",
                "fs_hz": 100e6,
                "total_order": 4,
                "edges_hz": {"fpass": 20e6, "fstop": 30e6},
                "targets": {"apass_db": 0.5, "astop_db": 45.0},
            }
        )
        sw_iir = run_swept_sine_verification(res_iir["filter"], num_tones=15)
        self.assertTrue(sw_iir["all_converged"])
        self.assertLess(sw_iir["summary"]["max_complex_error"], 1e-7)

        # Unconverged warning when IIR pole is very close to unit circle and max_sim_samples is tight
        imp_hiq = import_filter({"format": "ba", "b_real": [0.001], "a_real": [1.0, -0.999], "fs_hz": 100e6})
        sw_hiq = run_swept_sine_verification(imp_hiq["filter"], num_tones=5, max_sim_samples=256)
        self.assertFalse(sw_hiq["all_converged"])
        self.assertEqual(sw_hiq["status"], "unconverged_warning")
        self.assertIsNotNone(sw_hiq["warning"])

    def test_missing_fs_normalized_only_and_b_to_a_reproduction(self):
        # Import without Fs -> normalized-only allowed; physical freqs_hz rejected cleanly
        imp = import_filter({"format": "fir", "b_real": [0.25, 0.5, 0.25]})
        flt = imp["filter"]
        self.assertIsNone(flt.fs_hz)
        ana = analyze_filter(flt, views=["magnitude", "group_delay"])
        self.assertTrue(ana["normalized_only"])
        self.assertIsNone(ana["frequency_axis"]["freqs_hz"])
        self.assertEqual(ana["frequency_axis"]["normalized_unit"], "×π rad/sample")
        self.assertAlmostEqual(ana["frequency_axis"]["freqs_norm"][-1], 1.0, places=9)
        with self.assertRaises(FvtoolError) as ctx:
            evaluate_points(flt, freqs_hz=[10e6])
        self.assertEqual(ctx.exception.code, "MISSING_FS")
        # Normalized point eval works
        pt = evaluate_points(flt, freqs_norm=[0.0, 1.0])["points"]
        self.assertAlmostEqual(pt[0]["magnitude_linear"], 1.0, places=9)
        self.assertAlmostEqual(pt[1]["magnitude_linear"], 0.0, places=9)

        # Mode B IIR -> reproduce exact coefficients in Mode A via critical_frequencies_hz
        res_b = design_filter(
            {
                "mode": "B",
                "structure": "iir",
                "coefficient_type": "real",
                "response": "lowpass",
                "method": "butterworth",
                "fs_hz": 100e6,
                "edges_hz": {"fpass": 20e6, "fstop": 35e6},
                "targets": {"apass_db": 0.5, "astop_db": 40.0},
            }
        )
        res_a = design_filter(
            {
                "mode": "A",
                "structure": "iir",
                "coefficient_type": "real",
                "response": "lowpass",
                "method": "butterworth",
                "fs_hz": 100e6,
                "total_order": res_b["resolved_params"]["total_order"],
                "edges_hz": {"fpass": 20e6, "fstop": 35e6},
                "algorithm_options": {
                    "critical_frequencies_hz": res_b["resolved_params"]["critical_frequencies_hz"],
                },
                "targets": {"apass_db": 0.5, "astop_db": 40.0},
            }
        )
        diff = compare_filter_responses(res_b["filter"], res_a["filter"])
        self.assertLess(diff["max_relative_diff"], 1e-14)

    def test_all_seven_windows_and_all_four_fir_responses(self):
        edges_by_resp = {
            "lowpass": {"fpass": 60e6, "fstop": 100e6},
            "highpass": {"fstop": 60e6, "fpass": 100e6},
            "bandpass": {"fstop1": 35e6, "fpass1": 55e6, "fpass2": 105e6, "fstop2": 125e6},
            "bandstop": {"fpass1": 35e6, "fstop1": 55e6, "fstop2": 105e6, "fpass2": 125e6},
        }
        for win in ("rectangular", "hann", "hamming", "blackman", "blackmanharris", "kaiser", "chebwin"):
            res = design_filter(
                {
                    "mode": "A",
                    "structure": "fir",
                    "coefficient_type": "real",
                    "response": "lowpass",
                    "method": "window",
                    "fs_hz": FS_RF,
                    "taps": 51,
                    "edges_hz": edges_by_resp["lowpass"],
                    "algorithm_options": {"window": win},
                }
            )
            self.assertEqual(res["resolved_params"]["window"], win)
            self.assertEqual(res["resolved_params"]["taps"], 51)

        for method in ("equiripple", "least_squares", "window"):
            for resp, edges in edges_by_resp.items():
                res = design_filter(
                    {
                        "mode": "A",
                        "structure": "fir",
                        "coefficient_type": "real",
                        "response": resp,
                        "method": method,
                        "fs_hz": FS_RF,
                        "taps": 65,
                        "edges_hz": edges,
                        "targets": {"apass_db": 0.5, "astop_db": 40.0},
                    }
                )
                self.assertEqual(res["measurement"]["verdict"], "pass", f"FIR {method}/{resp}")

    def test_high_order_fir_zp_warning_complex_ba_higher_order_and_unstable_swept_sine(self):
        # High-order FIR (L=81 > 64) triggers zero-pole numerical sensitivity warning
        res_hi = design_filter(
            {
                "mode": "A",
                "structure": "fir",
                "coefficient_type": "real",
                "response": "lowpass",
                "method": "window",
                "fs_hz": FS_RF,
                "taps": 81,
                "edges_hz": {"fpass": 80e6, "fstop": 100e6},
                "algorithm_options": {"window": "hamming"},
            }
        )
        ana_zp = analyze_filter(res_hi["filter"], views=["zero_pole"])
        self.assertTrue(ana_zp["zero_pole"]["numerical_sensitivity_warning"])
        self.assertTrue(len(ana_zp["zero_pole"]["warnings"]) >= 1)

        # 3rd-order complex BA -> SOS conversion matches exact rational response
        poles = [0.6 * np.exp(1j * 0.4), 0.7 * np.exp(-1j * 1.1), 0.4 * np.exp(1j * 2.2)]
        zeros = [0.9 * np.exp(1j * 2.5), 0.8 * np.exp(-1j * 2.0)]
        b_c = 0.5 * np.poly(zeros)
        a_c = np.poly(poles)
        imp = import_filter(
            {
                "format": "ba",
                "b_real": b_c.real.tolist(),
                "b_imag": b_c.imag.tolist(),
                "a_real": a_c.real.tolist(),
                "a_imag": a_c.imag.tolist(),
                "fs_hz": 100e6,
            }
        )
        flt = imp["filter"]
        self.assertEqual(flt.structure, "iir")
        self.assertTrue(flt.is_complex)
        self.assertEqual(effective_filter_order(flt), 3)
        w = np.linspace(-math.pi, math.pi, 513)
        z_inv = np.exp(-1j * w)
        h_ref = np.polyval(b_c[::-1], z_inv) / np.polyval(a_c[::-1], z_inv)
        h_got = eval_freqz(flt, w)
        self.assertLess(float(np.max(np.abs(h_ref - h_got))), 1e-11)

        # Unstable IIR swept-sine verification reports unstable status clearly
        imp_unst = import_filter({"format": "ba", "b_real": [1.0], "a_real": [1.0, -1.2], "fs_hz": 100e6})
        sw_u = run_swept_sine_verification(imp_unst["filter"], num_tones=5)
        self.assertEqual(sw_u["status"], "unstable")
        self.assertFalse(sw_u["is_stable"])
        self.assertFalse(sw_u["all_converged"])

    def test_borderline_refinement_flip_detection(self):
        # Construct an ultra-narrow resonant IIR whose peak lies strictly between coarse base grid points,
        # and verify refinement catches the peak and flags borderline_review when threshold sits between base & refined.
        r = 0.9995
        # Pick an angle strictly halfway between two bins of n_half=65 -> w = 15.5 * pi / 64
        w_peak = 15.5 * math.pi / 64.0
        a = np.poly([r * np.exp(1j * w_peak), r * np.exp(-1j * w_peak)]).real
        b = np.array([1.0 - r])
        imp = import_filter({"format": "ba", "b_real": b.tolist(), "a_real": a.tolist(), "fs_hz": 100e6})
        flt = imp["filter"]
        from bridge.fvtool.schema import FrequencyBand

        band = FrequencyBand("stopband", "SB1", 0.0, 50e6)
        m_base = measure_filter(flt, [band], n_half=65, refine=False)
        m_ref = measure_filter(flt, [band], n_half=65, refine=True)
        base_att = m_base["summary"]["min_stopband_attenuation_db"]
        ref_att = m_ref["summary"]["min_stopband_attenuation_db"]
        # Refined grid must catch the sharper peak (lower attenuation than coarse grid)
        self.assertLess(ref_att, base_att - 1.0)
        mid_target = 0.5 * (base_att + ref_att)
        m_flip = measure_filter(flt, [band], targets={"astop_db": mid_target}, n_half=65, refine=True)
        self.assertTrue(m_flip["borderline_review"])
        self.assertEqual(m_flip["verdict"], "borderline")
        self.assertEqual(m_flip["verdict_label"], "边界待复核")

    def test_mode_a_matlab_fixed_order_constrain_astop_and_apass_tradeoffs(self):
        edges = {"fpass": 135e6, "fstop": 155e6}

        # 1. Fixed L=45 FIR Equiripple: increasing Astop trades passband ripple monotonically
        eq_results = []
        for astop in (50.0, 60.0, 70.0):
            r = design_filter(
                {
                    "mode": "A",
                    "structure": "fir",
                    "coefficient_type": "real",
                    "response": "lowpass",
                    "method": "equiripple",
                    "fs_hz": FS_RF,
                    "taps": 45,
                    "edges_hz": edges,
                    "algorithm_options": {"fixed_order_strategy": "constrain_astop"},
                    "targets": {"astop_db": astop},
                }
            )
            self.assertEqual(r["resolved_params"]["taps"], 45)
            self.assertEqual(r["resolved_params"]["fixed_order_strategy"], "constrain_astop")
            meas_as = r["measurement"]["summary"]["min_stopband_attenuation_db"]
            meas_rp = r["measurement"]["summary"]["worst_passband_ripple_db"]
            self.assertGreaterEqual(meas_as, astop - 0.05)
            eq_results.append((meas_as, meas_rp))
        self.assertLess(eq_results[0][1], eq_results[1][1])
        self.assertLess(eq_results[1][1], eq_results[2][1])

        # 2. Fixed L=45 FIRLS: increasing Astop trades passband ripple
        r_ls45 = design_filter(
            {
                "mode": "A",
                "structure": "fir",
                "coefficient_type": "real",
                "response": "lowpass",
                "method": "least_squares",
                "fs_hz": FS_RF,
                "taps": 45,
                "edges_hz": edges,
                "algorithm_options": {"fixed_order_strategy": "constrain_astop"},
                "targets": {"astop_db": 45.0},
            }
        )
        r_ls60 = design_filter(
            {
                "mode": "A",
                "structure": "fir",
                "coefficient_type": "real",
                "response": "lowpass",
                "method": "least_squares",
                "fs_hz": FS_RF,
                "taps": 45,
                "edges_hz": edges,
                "algorithm_options": {"fixed_order_strategy": "constrain_astop"},
                "targets": {"astop_db": 60.0},
            }
        )
        self.assertGreaterEqual(r_ls45["measurement"]["summary"]["min_stopband_attenuation_db"], 44.95)
        self.assertGreaterEqual(r_ls60["measurement"]["summary"]["min_stopband_attenuation_db"], 59.95)
        self.assertGreater(
            r_ls60["measurement"]["summary"]["worst_passband_ripple_db"],
            r_ls45["measurement"]["summary"]["worst_passband_ripple_db"],
        )

        # 3. Fixed L=45 FIR Window (Hann & Kaiser): shifting cutoff inward achieves Astop by sacrificing passband droop
        for win, a1, a2 in (("hann", 40.0, 52.0), ("kaiser", 45.0, 62.0), ("chebwin", 45.0, 65.0)):
            r1 = design_filter(
                {
                    "mode": "A",
                    "structure": "fir",
                    "coefficient_type": "real",
                    "response": "lowpass",
                    "method": "window",
                    "fs_hz": FS_RF,
                    "taps": 45,
                    "edges_hz": edges,
                    "algorithm_options": {"window": win, "fixed_order_strategy": "constrain_astop"},
                    "targets": {"astop_db": a1},
                }
            )
            r2 = design_filter(
                {
                    "mode": "A",
                    "structure": "fir",
                    "coefficient_type": "real",
                    "response": "lowpass",
                    "method": "window",
                    "fs_hz": FS_RF,
                    "taps": 45,
                    "edges_hz": edges,
                    "algorithm_options": {"window": win, "fixed_order_strategy": "constrain_astop"},
                    "targets": {"astop_db": a2},
                }
            )
            self.assertGreaterEqual(r1["measurement"]["summary"]["min_stopband_attenuation_db"], a1 - 0.1, win)
            self.assertGreaterEqual(r2["measurement"]["summary"]["min_stopband_attenuation_db"], a2 - 0.1, win)
            self.assertLess(r2["resolved_params"]["cutoff_hz"][0], r1["resolved_params"]["cutoff_hz"][0], win)

        # 4. Fixed L=45 constrain_apass (MATLAB N,Fp,Fst,Ap): tighter Apass -> lower stopband attenuation
        r_ap_tight = design_filter(
            {
                "mode": "A",
                "structure": "fir",
                "coefficient_type": "real",
                "response": "lowpass",
                "method": "equiripple",
                "fs_hz": FS_RF,
                "taps": 45,
                "edges_hz": edges,
                "algorithm_options": {"fixed_order_strategy": "constrain_apass"},
                "targets": {"apass_db": 0.05},
            }
        )
        r_ap_loose = design_filter(
            {
                "mode": "A",
                "structure": "fir",
                "coefficient_type": "real",
                "response": "lowpass",
                "method": "equiripple",
                "fs_hz": FS_RF,
                "taps": 45,
                "edges_hz": edges,
                "algorithm_options": {"fixed_order_strategy": "constrain_apass"},
                "targets": {"apass_db": 0.5},
            }
        )
        self.assertLessEqual(r_ap_tight["measurement"]["summary"]["worst_passband_ripple_db"], 0.051)
        self.assertLessEqual(r_ap_loose["measurement"]["summary"]["worst_passband_ripple_db"], 0.501)
        self.assertGreater(
            r_ap_loose["measurement"]["summary"]["min_stopband_attenuation_db"],
            r_ap_tight["measurement"]["summary"]["min_stopband_attenuation_db"] + 5.0,
        )

        # 5. Fixed N=6 IIR Butterworth & Chebyshev I constrain_astop
        for method in ("butterworth", "cheby1"):
            r_iir = design_filter(
                {
                    "mode": "A",
                    "structure": "iir",
                    "coefficient_type": "real",
                    "response": "lowpass",
                    "method": method,
                    "fs_hz": FS_RF,
                    "total_order": 6,
                    "edges_hz": edges,
                    "algorithm_options": {"fixed_order_strategy": "constrain_astop"},
                    "targets": {"astop_db": 55.0},
                }
            )
            self.assertEqual(r_iir["resolved_params"]["total_order"], 6)
            self.assertGreaterEqual(r_iir["measurement"]["summary"]["min_stopband_attenuation_db"], 54.9, method)


class FvtoolApiTest(unittest.TestCase):
    def setUp(self):
        scope = ExitStack()
        self.addCleanup(scope.close)
        self.root = Path(scope.enter_context(tempfile.TemporaryDirectory()))
        self.app = create_app(
            self.root / ".review",
            config={},
            sdd_home=self.root / ".sdd",
            graphify_home=self.root / ".graphify",
            fvtool_home=self.root / ".fvtool",
        )
        self.client = scope.enter_context(TestClient(self.app, base_url="http://127.0.0.1:8765"))

    def post(self, path: str, body: dict):
        return self.client.post(API + path, json=body, headers=HEADERS)

    def test_security_middleware_and_t09_validation_errors(self):
        # Missing X-Frontier header -> 403
        self.assertEqual(self.client.post(API + "/design", json={}).status_code, 403)
        # Evil origin -> 403
        self.assertEqual(self.client.get(API + "/capabilities", headers={"Origin": "https://evil.test"}).status_code, 403)
        # Extra field -> 422
        r_extra = self.post("/export", {"design_id": "abc", "format": "json", "extra": 1})
        self.assertEqual(r_extra.status_code, 422)

        # First create a valid design and keep its immutable ID
        good = self.post(
            "/design",
            {
                "request_id": "req-1",
                "mode": "A",
                "structure": "fir",
                "coefficient_type": "real",
                "response": "lowpass",
                "method": "equiripple",
                "fs_hz": FS_RF,
                "taps": 33,
                "edges_hz": {"fpass": 90e6, "fstop": 110e6},
            },
        )
        self.assertEqual(good.status_code, 200)
        good_id = good.json()["design_id"]

        # T09 invalid cases: reversed edges, out of range, duplicate, zero Fs, bad weight
        bad_cases = [
            ({"edges_hz": {"fpass": 110e6, "fstop": 90e6}}, "EDGE_OUT_OF_ORDER"),
            ({"edges_hz": {"fpass": 90e6, "fstop": 200e6}}, "EDGE_OUT_OF_RANGE"),
            ({"edges_hz": {"fpass": 90e6, "fstop": 90e6}}, "EDGE_DUPLICATE"),
            ({"fs_hz": 0}, "NON_POSITIVE"),
            ({"algorithm_options": {"w_stop_over_w_pass": -2.0}}, "NON_POSITIVE"),
        ]
        base = {
            "request_id": "req-bad",
            "mode": "A",
            "structure": "fir",
            "coefficient_type": "real",
            "response": "lowpass",
            "method": "equiripple",
            "fs_hz": FS_RF,
            "taps": 33,
            "edges_hz": {"fpass": 90e6, "fstop": 110e6},
        }
        for patch_body, expected_code in bad_cases:
            resp = self.post("/design", {**base, **patch_body})
            self.assertEqual(resp.status_code, 400, f"expected 400 for {expected_code}")
            data = resp.json()
            self.assertEqual(data["error"]["code"], expected_code)
            self.assertEqual(data["request_id"], "req-bad")

        # T09 import a0=0, non-finite coeffs, real-with-imag rejection, chart data rejection
        r_a0 = self.post("/import", {"format": "ba", "b_real": [1.0], "a_real": [0.0, 0.5], "fs_hz": 100e6})
        self.assertEqual(r_a0.status_code, 400)
        self.assertEqual(r_a0.json()["error"]["code"], "ZERO_A0")

        r_nan = self.post("/import", {"format": "csv", "content": "index,real,imag\n0,NaN,0\n"})
        self.assertEqual(r_nan.status_code, 400)
        self.assertEqual(r_nan.json()["error"]["code"], "NON_FINITE_COEFF")

        r_im = self.post(
            "/import",
            {"format": "fir", "coefficient_type": "real", "b_real": [1.0, 0.5], "b_imag": [0.0, 0.2]},
        )
        self.assertEqual(r_im.status_code, 400)
        self.assertEqual(r_im.json()["error"]["code"], "IMAGINARY_PART_PRESENT")

        r_chart = self.post("/import", {"format": "json", "snapshot": {"magnitude": {"db": [0, -10]}}})
        self.assertEqual(r_chart.status_code, 400)
        self.assertEqual(r_chart.json()["error"]["code"], "CHART_DATA_NOT_COEFFS")

        # Confirm previous good design is completely untouched
        fetched = self.client.get(f"{API}/designs/{good_id}")
        self.assertEqual(fetched.status_code, 200)
        self.assertEqual(fetched.json()["design_id"], good_id)

    def test_t11_t12_analyze_measure_cursor_and_export_import_roundtrip_via_http(self):
        # Capabilities endpoint
        cap = self.client.get(f"{API}/capabilities?structure=fir&coefficient_type=complex&response=bandpass")
        self.assertEqual(cap.status_code, 200)
        self.assertEqual(cap.json()["normalized_axis_unit"], "×π rad/sample")

        # Design complex FIR via HTTP
        d_resp = self.post(
            "/design",
            {
                "request_id": "req-t05",
                "name": "T05 Complex BP",
                "mode": "A",
                "structure": "fir",
                "coefficient_type": "complex",
                "response": "bandpass",
                "method": "equiripple",
                "fs_hz": FS_RF,
                "taps": 65,
                "edges_hz": {"fstop1": 10e6, "fpass1": 30e6, "fpass2": 70e6, "fstop2": 90e6},
                "algorithm_options": {"w_stop_over_w_pass": 5.7564},
                "targets": {"apass_db": 0.1, "astop_db": 60.0},
            },
        )
        self.assertEqual(d_resp.status_code, 200)
        d_data = d_resp.json()
        design_id = d_data["design_id"]
        self.assertEqual(d_data["request_id"], "req-t05")
        self.assertEqual(d_data["measurement"]["verdict"], "pass")

        # Switching display num_points (256 vs 4096) does not affect independent measurement
        a_256 = self.post("/analyze", {"design_id": design_id, "views": ["magnitude"], "num_points": 256})
        a_4096 = self.post("/analyze", {"design_id": design_id, "views": ["magnitude"], "num_points": 4096})
        self.assertEqual(a_256.status_code, 200)
        self.assertEqual(a_4096.status_code, 200)
        self.assertEqual(len(a_256.json()["analysis"]["magnitude"]["db"]), 256)
        self.assertEqual(len(a_4096.json()["analysis"]["magnitude"]["db"]), 4096)

        m_resp = self.post(
            "/measure",
            {
                "design_id": design_id,
                "evaluate_points": {"freqs_hz": [50e6, -50e6]},
            },
        )
        self.assertEqual(m_resp.status_code, 200)
        m_data = m_resp.json()
        self.assertAlmostEqual(
            m_data["measurement"]["summary"]["min_stopband_attenuation_db"],
            d_data["measurement"]["summary"]["min_stopband_attenuation_db"],
            places=10,
        )
        self.assertEqual(m_data["points"]["reading_source"], "direct_eval")
        self.assertAlmostEqual(m_data["points"]["delta"]["delta_freq_hz"], -100e6, places=3)

        # Export JSON & CSV, re-import both, and verify complex frequency response identity
        for fmt in ("json", "csv"):
            exp = self.post("/export", {"design_id": design_id, "format": fmt})
            self.assertEqual(exp.status_code, 200)
            imp = self.post("/import", {"format": fmt, "content": exp.json()["content"]})
            self.assertEqual(imp.status_code, 200)
            imp_data = imp.json()
            self.assertNotEqual(imp_data["design_id"], design_id)
            flt_a = filter_from_dict(d_data["filter"])
            flt_b = filter_from_dict(imp_data["filter"])
            diff = compare_filter_responses(flt_a, flt_b)
            self.assertLess(diff["max_relative_diff"], 1e-13)

        # List designs returns original + 2 imports
        lst = self.client.get(f"{API}/designs")
        self.assertEqual(lst.status_code, 200)
        self.assertEqual(len(lst.json()["designs"]), 3)


if __name__ == "__main__":
    unittest.main()
