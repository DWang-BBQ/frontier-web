"""Independent high-resolution measurement, local extremum refinement, and acceptance verification."""
from __future__ import annotations

import math
from typing import Any

import numpy as np

from .core_math import (
    DB_EPS,
    detect_fir_linear_phase,
    effective_filter_order,
    eval_freqz,
    eval_freqz_uniform_fft,
    eval_group_delay,
    extract_zeros_poles,
    filter_sos_count,
    filter_taps,
)
from .schema import FilterModel, FrequencyBand, float_or_none

DEFAULT_VERIFY_HALF_AXIS_POINTS = 65537
PASS_EPS_DB = 1e-9


def _mag_db(H: np.ndarray) -> np.ndarray:
    mag = np.abs(H)
    out = np.full(mag.size, np.nan, dtype=np.float64)
    fin = np.isfinite(mag)
    out[fin] = 20.0 * np.log10(np.maximum(mag[fin], DB_EPS))
    return out


def _local_extrema_indices(values: np.ndarray, *, find_max: bool, top_k: int = 8) -> list[int]:
    n = values.size
    if n == 0:
        return []
    if n <= 2:
        return list(range(n))
    cand: list[int] = [0, n - 1]
    mid = values[1:-1]
    left = values[:-2]
    right = values[2:]
    if find_max:
        mask = (mid >= left) & (mid >= right)
    else:
        mask = (mid <= left) & (mid <= right)
    idxs = np.flatnonzero(mask) + 1
    if idxs.size > 0:
        order = np.argsort(values[idxs])
        picked = idxs[order[-top_k:]] if find_max else idxs[order[:top_k]]
        cand.extend(int(i) for i in picked)
    # Also guarantee overall argmax/argmin is included
    overall = int(np.argmax(values) if find_max else np.argmin(values))
    cand.append(overall)
    return sorted(set(cand))


def _evaluate_band_metrics(
    band: FrequencyBand,
    freqs_hz: np.ndarray,
    gains_db: np.ndarray,
    *,
    apass_db: float | None,
    astop_db: float | None,
    target_gain_db: float,
    check_abs_gain: bool,
    abs_gain_tol_db: float | None,
) -> dict[str, Any]:
    valid = np.isfinite(gains_db)
    if not np.any(valid):
        return {
            "band_id": band.band_id,
            "kind": band.kind,
            "f_start_hz": float(band.f_start_hz),
            "f_end_hz": float(band.f_end_hz),
            "valid": False,
            "status": "indeterminate",
        }
    f_v = freqs_hz[valid]
    g_v = gains_db[valid]
    idx_max = int(np.argmax(g_v))
    idx_min = int(np.argmin(g_v))
    g_max = float(g_v[idx_max])
    g_min = float(g_v[idx_min])
    f_max = float(f_v[idx_max])
    f_min = float(f_v[idx_min])

    if band.kind == "passband":
        ripple = g_max - g_min
        abs_err = max(abs(g_max - target_gain_db), abs(g_min - target_gain_db))
        abs_err_freq = f_max if abs(g_max - target_gain_db) >= abs(g_min - target_gain_db) else f_min

        ripple_margin = (apass_db - ripple) if apass_db is not None else None
        if apass_db is None:
            ripple_status = "unset"
        else:
            ripple_status = "pass" if ripple <= apass_db + PASS_EPS_DB else "fail"

        eff_abs_tol = abs_gain_tol_db if abs_gain_tol_db is not None else apass_db
        if not check_abs_gain:
            abs_status = "disabled"
            abs_margin = None
        elif eff_abs_tol is None:
            abs_status = "unset"
            abs_margin = None
        else:
            abs_margin = eff_abs_tol - abs_err
            abs_status = "pass" if abs_err <= eff_abs_tol + PASS_EPS_DB else "fail"

        statuses = [s for s in (ripple_status, abs_status) if s in ("pass", "fail")]
        if not statuses:
            band_status = "unset"
        elif all(s == "pass" for s in statuses):
            band_status = "pass"
        else:
            band_status = "fail"

        return {
            "band_id": band.band_id,
            "kind": "passband",
            "f_start_hz": float(band.f_start_hz),
            "f_end_hz": float(band.f_end_hz),
            "valid": True,
            "sample_count": int(f_v.size),
            "gain_min_db": g_min,
            "gain_min_freq_hz": f_min,
            "gain_max_db": g_max,
            "gain_max_freq_hz": f_max,
            "ripple_db": ripple,
            "ripple_target_db": apass_db,
            "ripple_margin_db": ripple_margin,
            "ripple_status": ripple_status,
            "target_gain_db": target_gain_db,
            "abs_gain_error_db": abs_err,
            "abs_gain_error_freq_hz": abs_err_freq,
            "abs_gain_tol_db": eff_abs_tol if check_abs_gain else None,
            "abs_gain_margin_db": abs_margin,
            "abs_gain_status": abs_status,
            "status": band_status,
        }

    # Stopband
    atten = -g_max
    atten_margin = (atten - astop_db) if astop_db is not None else None
    if astop_db is None:
        sb_status = "unset"
    else:
        sb_status = "pass" if atten >= astop_db - PASS_EPS_DB else "fail"

    return {
        "band_id": band.band_id,
        "kind": "stopband",
        "f_start_hz": float(band.f_start_hz),
        "f_end_hz": float(band.f_end_hz),
        "valid": True,
        "sample_count": int(f_v.size),
        "max_gain_db": g_max,
        "attenuation_db": atten,
        "worst_freq_hz": f_max,
        "attenuation_target_db": astop_db,
        "attenuation_margin_db": atten_margin,
        "status": sb_status,
    }


def _refine_band_grid(
    flt: FilterModel,
    band: FrequencyBand,
    base_f: np.ndarray,
    base_g: np.ndarray,
    fs_eff: float,
    pole_freqs_hz: list[float],
) -> tuple[np.ndarray, np.ndarray]:
    """Perform narrowband densification, high-Q pole probing, and 2-stage local extremum zoom."""
    f_lo, f_hi = band.f_start_hz, band.f_end_hz
    extra_freqs: list[np.ndarray] = []

    # 1. Narrowband densification
    if base_f.size < 512 and f_hi > f_lo:
        extra_freqs.append(np.linspace(f_lo, f_hi, 2049, dtype=np.float64))

    # 2. High-Q IIR pole neighborhood probing
    for fp, radius in pole_freqs_hz:
        if f_lo <= fp <= f_hi and radius > 0.8:
            bw = max(1.0 - radius, 1e-6) * fs_eff / math.pi
            lo = max(f_lo, fp - 2.0 * bw)
            hi = min(f_hi, fp + 2.0 * bw)
            if hi > lo:
                extra_freqs.append(np.linspace(lo, hi, 257, dtype=np.float64))

    if extra_freqs:
        add_f = np.unique(np.concatenate(extra_freqs))
        add_g = _mag_db(eval_freqz(flt, 2.0 * math.pi * add_f / fs_eff))
        all_f = np.concatenate([base_f, add_f])
        all_g = np.concatenate([base_g, add_g])
        order = np.argsort(all_f)
        all_f, all_g = all_f[order], all_g[order]
    else:
        all_f, all_g = base_f, base_g

    if all_f.size < 2:
        return all_f, all_g

    # 3. Two-stage local zoom around candidate extrema
    cur_f, cur_g = all_f, all_g
    for stage_pts in (65, 33):
        valid_idx = np.flatnonzero(np.isfinite(cur_g))
        if valid_idx.size < 2:
            break
        vf = cur_f[valid_idx]
        vg = cur_g[valid_idx]
        cand_idxs = _local_extrema_indices(vg, find_max=True, top_k=8)
        if band.kind == "passband":
            cand_idxs = sorted(set(cand_idxs + _local_extrema_indices(vg, find_max=False, top_k=8)))

        zoom_chunks: list[np.ndarray] = []
        for ci in cand_idxs:
            lo = vf[max(0, ci - 1)]
            hi = vf[min(vf.size - 1, ci + 1)]
            lo = max(f_lo, lo)
            hi = min(f_hi, hi)
            if hi - lo > 1e-15 * fs_eff:
                zoom_chunks.append(np.linspace(lo, hi, stage_pts, dtype=np.float64))
        if not zoom_chunks:
            break
        zf = np.unique(np.concatenate(zoom_chunks))
        zg = _mag_db(eval_freqz(flt, 2.0 * math.pi * zf / fs_eff))
        cur_f = np.concatenate([cur_f, zf])
        cur_g = np.concatenate([cur_g, zg])
        order = np.argsort(cur_f)
        cur_f, cur_g = cur_f[order], cur_g[order]

    return cur_f, cur_g


def _summarize_bands(
    passband_results: list[dict[str, Any]],
    stopband_results: list[dict[str, Any]],
    *,
    is_stable: bool,
    has_targets: bool,
) -> tuple[dict[str, Any], str]:
    valid_pb = [b for b in passband_results if b.get("valid")]
    valid_sb = [b for b in stopband_results if b.get("valid")]

    worst_ripple = max((b["ripple_db"] for b in valid_pb), default=None)
    worst_ripple_margins = [b["ripple_margin_db"] for b in valid_pb if b.get("ripple_margin_db") is not None]
    worst_ripple_margin = min(worst_ripple_margins) if worst_ripple_margins else None

    worst_abs_err = max((b["abs_gain_error_db"] for b in valid_pb), default=None)
    worst_abs_margins = [b["abs_gain_margin_db"] for b in valid_pb if b.get("abs_gain_margin_db") is not None]
    worst_abs_margin = min(worst_abs_margins) if worst_abs_margins else None

    if valid_sb:
        worst_sb = min(valid_sb, key=lambda b: b["attenuation_db"])
        min_atten = worst_sb["attenuation_db"]
        worst_sb_freq = worst_sb["worst_freq_hz"]
        worst_sb_gain = worst_sb["max_gain_db"]
    else:
        min_atten = None
        worst_sb_freq = None
        worst_sb_gain = None
    sb_margins = [b["attenuation_margin_db"] for b in valid_sb if b.get("attenuation_margin_db") is not None]
    min_atten_margin = min(sb_margins) if sb_margins else None

    all_bands = passband_results + stopband_results
    if not all_bands:
        verdict = "unset"
    elif any(not b.get("valid") for b in all_bands):
        verdict = "indeterminate"
    elif not is_stable:
        verdict = "fail"
    elif not has_targets:
        verdict = "unset"
    else:
        statuses = [b["status"] for b in all_bands if b["status"] in ("pass", "fail")]
        if not statuses:
            verdict = "unset"
        elif all(s == "pass" for s in statuses):
            verdict = "pass"
        else:
            verdict = "fail"

    summary = {
        "worst_passband_ripple_db": float_or_none(worst_ripple),
        "worst_passband_ripple_margin_db": float_or_none(worst_ripple_margin),
        "worst_passband_abs_gain_error_db": float_or_none(worst_abs_err),
        "worst_passband_abs_gain_margin_db": float_or_none(worst_abs_margin),
        "min_stopband_attenuation_db": float_or_none(min_atten),
        "min_stopband_attenuation_margin_db": float_or_none(min_atten_margin),
        "worst_stopband_freq_hz": float_or_none(worst_sb_freq),
        "worst_stopband_gain_db": float_or_none(worst_sb_gain),
    }
    return summary, verdict


def _measure_passband_group_delay(
    flt: FilterModel,
    passbands: list[FrequencyBand],
    fs_eff: float,
) -> dict[str, Any]:
    if not passbands:
        return {
            "available": False,
            "valid_coverage_ratio": 0.0,
            "has_invalid_points": False,
            "mean_samples": None,
            "min_samples": None,
            "max_samples": None,
            "peak_to_peak_samples": None,
            "mean_ns": None,
            "peak_to_peak_ns": None,
            "per_band": [],
        }

    all_gd: list[np.ndarray] = []
    total_pts = 0
    valid_pts = 0
    per_band = []

    for pb in passbands:
        n_pts = 1025
        f_grid = np.linspace(pb.f_start_hz, pb.f_end_hz, n_pts, dtype=np.float64)
        w_grid = 2.0 * math.pi * f_grid / fs_eff
        gd, mask = eval_group_delay(flt, w_grid)
        total_pts += n_pts
        n_v = int(np.sum(mask))
        valid_pts += n_v
        if n_v > 0:
            gd_v = gd[mask]
            all_gd.append(gd_v)
            mean_s = float(np.mean(gd_v))
            min_s = float(np.min(gd_v))
            max_s = float(np.max(gd_v))
            pp_s = max_s - min_s
            scale_ns = (1e9 / flt.fs_hz) if flt.fs_hz else None
            per_band.append(
                {
                    "band_id": pb.band_id,
                    "f_start_hz": float(pb.f_start_hz),
                    "f_end_hz": float(pb.f_end_hz),
                    "valid_points": n_v,
                    "total_points": n_pts,
                    "valid_coverage_ratio": n_v / n_pts,
                    "mean_samples": mean_s,
                    "min_samples": min_s,
                    "max_samples": max_s,
                    "peak_to_peak_samples": pp_s,
                    "mean_ns": mean_s * scale_ns if scale_ns is not None else None,
                    "peak_to_peak_ns": pp_s * scale_ns if scale_ns is not None else None,
                }
            )
        else:
            per_band.append(
                {
                    "band_id": pb.band_id,
                    "f_start_hz": float(pb.f_start_hz),
                    "f_end_hz": float(pb.f_end_hz),
                    "valid_points": 0,
                    "total_points": n_pts,
                    "valid_coverage_ratio": 0.0,
                    "mean_samples": None,
                    "min_samples": None,
                    "max_samples": None,
                    "peak_to_peak_samples": None,
                    "mean_ns": None,
                    "peak_to_peak_ns": None,
                }
            )

    if not all_gd:
        return {
            "available": False,
            "valid_coverage_ratio": 0.0,
            "has_invalid_points": total_pts > 0,
            "mean_samples": None,
            "min_samples": None,
            "max_samples": None,
            "peak_to_peak_samples": None,
            "mean_ns": None,
            "peak_to_peak_ns": None,
            "per_band": per_band,
        }

    merged = np.concatenate(all_gd)
    mean_s = float(np.mean(merged))
    min_s = float(np.min(merged))
    max_s = float(np.max(merged))
    pp_s = max_s - min_s
    scale_ns = (1e9 / flt.fs_hz) if flt.fs_hz else None
    return {
        "available": True,
        "valid_coverage_ratio": valid_pts / total_pts if total_pts > 0 else 0.0,
        "has_invalid_points": valid_pts < total_pts,
        "valid_points": valid_pts,
        "total_points": total_pts,
        "mean_samples": mean_s,
        "min_samples": min_s,
        "max_samples": max_s,
        "peak_to_peak_samples": pp_s,
        "mean_ns": mean_s * scale_ns if scale_ns is not None else None,
        "peak_to_peak_ns": pp_s * scale_ns if scale_ns is not None else None,
        "per_band": per_band,
    }


def coarse_screen_fir(
    flt: FilterModel,
    bands: list[FrequencyBand],
    *,
    apass_db: float,
    astop_db: float,
    target_gain_db: float = 0.0,
    check_abs_gain: bool = True,
    abs_gain_tol_db: float | None = None,
    n_half: int = 1025,
) -> tuple[bool, dict[str, float | None]]:
    """Fast mathematically lossless coarse screen for Mode B FIR search.

    Because the coarse grid is a subset of the true domain, any ripple > apass_db or
    attenuation < astop_db observed here guarantees the filter cannot pass full verification.
    """
    fs_eff = flt.fs_hz if flt.fs_hz is not None else 2.0
    two_sided = flt.is_complex
    w_base, H_base = eval_freqz_uniform_fft(flt, n_half, two_sided=two_sided)
    f_base = w_base * fs_eff / (2.0 * math.pi)

    # Always include exact band edges in coarse screen
    edge_list = sorted({val for b in bands for val in (b.f_start_hz, b.f_end_hz)})
    f_edges = np.array(edge_list, dtype=np.float64)
    H_edges = eval_freqz(flt, 2.0 * math.pi * f_edges / fs_eff)

    all_f = np.concatenate([f_base, f_edges])
    all_g = _mag_db(np.concatenate([H_base, H_edges]))

    eff_abs_tol = abs_gain_tol_db if abs_gain_tol_db is not None else apass_db
    worst_ripple = 0.0
    worst_abs_err = 0.0
    min_atten = math.inf
    passed = True

    for band in bands:
        mask = (all_f >= band.f_start_hz - 1e-12 * fs_eff) & (all_f <= band.f_end_hz + 1e-12 * fs_eff)
        g_seg = all_g[mask]
        if g_seg.size == 0 or not np.all(np.isfinite(g_seg)):
            return False, {"coarse_ripple_db": None, "coarse_astop_db": None}
        g_max = float(np.max(g_seg))
        g_min = float(np.min(g_seg))
        if band.kind == "passband":
            rip = g_max - g_min
            err = max(abs(g_max - target_gain_db), abs(g_min - target_gain_db))
            worst_ripple = max(worst_ripple, rip)
            worst_abs_err = max(worst_abs_err, err)
            if rip > apass_db + PASS_EPS_DB:
                passed = False
            if check_abs_gain and err > eff_abs_tol + PASS_EPS_DB:
                passed = False
        else:
            att = -g_max
            min_atten = min(min_atten, att)
            if att < astop_db - PASS_EPS_DB:
                passed = False

    return passed, {
        "coarse_ripple_db": float_or_none(worst_ripple),
        "coarse_abs_gain_error_db": float_or_none(worst_abs_err),
        "coarse_astop_db": float_or_none(min_atten if math.isfinite(min_atten) else None),
    }


def measure_filter(
    flt: FilterModel,
    bands: list[FrequencyBand],
    targets: dict[str, Any] | None = None,
    *,
    n_half: int = DEFAULT_VERIFY_HALF_AXIS_POINTS,
    refine: bool = True,
    nominal_tw: list[dict[str, Any]] | None = None,
    include_group_delay: bool = True,
) -> dict[str, Any]:
    """Run independent high-resolution measurement & acceptance verdict for any FIR/IIR filter."""
    targets = targets or {}
    apass_db = float(targets["apass_db"]) if targets.get("apass_db") is not None else None
    astop_db = float(targets["astop_db"]) if targets.get("astop_db") is not None else None
    target_gain_db = float(targets.get("target_passband_gain_db", 0.0))
    check_abs_gain = bool(targets.get("check_abs_passband_gain", True))
    abs_gain_tol_db = (
        float(targets["abs_passband_gain_tol_db"])
        if targets.get("abs_passband_gain_tol_db") is not None
        else None
    )
    has_targets = (apass_db is not None) or (astop_db is not None) or (check_abs_gain and abs_gain_tol_db is not None)

    fs_eff = flt.fs_hz if flt.fs_hz is not None else 2.0
    zp = extract_zeros_poles(flt)
    is_stable = zp["is_stable"]
    phase_info = detect_fir_linear_phase(flt)

    structure_info = {
        "structure": flt.structure,
        "coefficient_type": flt.coefficient_type,
        "fs_hz": flt.fs_hz,
        "normalized_only": flt.fs_hz is None,
        "taps": filter_taps(flt),
        "order": effective_filter_order(flt),
        "sos_sections": filter_sos_count(flt),
        "nominal_transition_widths_hz": nominal_tw or [],
        "max_pole_radius": zp["max_pole_radius"],
        "stability_margin": zp["stability_margin"],
        "is_stable": is_stable,
        "phase_property": phase_info["label"],
        "fir_type": phase_info.get("fir_type"),
        "nominal_group_delay_samples": phase_info.get("nominal_group_delay_samples"),
        "nominal_group_delay_ns": (
            phase_info["nominal_group_delay_samples"] * 1e9 / flt.fs_hz
            if phase_info.get("nominal_group_delay_samples") is not None and flt.fs_hz
            else None
        ),
    }

    if not bands:
        return {
            "verdict": "unset",
            "verdict_label": "未设置",
            "borderline_review": False,
            "borderline_detail": None,
            "grid": {
                "independent_of_display": True,
                "half_axis_points": n_half,
                "two_sided": flt.is_complex,
                "refined": False,
            },
            "targets": {
                "apass_db": apass_db,
                "astop_db": astop_db,
                "target_passband_gain_db": target_gain_db,
                "check_abs_passband_gain": check_abs_gain,
                "abs_passband_gain_tol_db": abs_gain_tol_db if abs_gain_tol_db is not None else apass_db,
            },
            "passbands": [],
            "stopbands": [],
            "summary": _summarize_bands([], [], is_stable=is_stable, has_targets=False)[0],
            "group_delay": _measure_passband_group_delay(flt, [], fs_eff),
            "structure_info": structure_info,
            "warnings": list(zp["warnings"]),
        }

    # Step 1: Base uniform dense grid + exact band edges
    two_sided = flt.is_complex or any(b.f_start_hz < 0.0 for b in bands)
    w_base, H_base = eval_freqz_uniform_fft(flt, n_half, two_sided=two_sided)
    f_base = w_base * fs_eff / (2.0 * math.pi)
    g_base = _mag_db(H_base)

    edge_set = sorted({val for b in bands for val in (b.f_start_hz, b.f_end_hz)})
    f_edges = np.array(edge_set, dtype=np.float64)
    g_edges = _mag_db(eval_freqz(flt, 2.0 * math.pi * f_edges / fs_eff))

    merged_f = np.concatenate([f_base, f_edges])
    merged_g = np.concatenate([g_base, g_edges])
    ord_idx = np.argsort(merged_f)
    merged_f = merged_f[ord_idx]
    merged_g = merged_g[ord_idx]

    pole_freqs_hz: list[tuple[float, float]] = []
    if flt.structure == "iir":
        for p in zp["raw_poles"]:
            ang = math.atan2(p.imag, p.real)
            fp = ang * fs_eff / (2.0 * math.pi)
            r = abs(p)
            pole_freqs_hz.append((fp, r))
            if not two_sided and fp < 0.0:
                pole_freqs_hz.append((-fp, r))

    base_pb_results: list[dict[str, Any]] = []
    base_sb_results: list[dict[str, Any]] = []
    ref_pb_results: list[dict[str, Any]] = []
    ref_sb_results: list[dict[str, Any]] = []

    eps_f = 1e-12 * fs_eff
    for band in bands:
        lo_i = int(np.searchsorted(merged_f, band.f_start_hz - eps_f, side="left"))
        hi_i = int(np.searchsorted(merged_f, band.f_end_hz + eps_f, side="right"))
        bf = merged_f[lo_i:hi_i]
        bg = merged_g[lo_i:hi_i]
        base_m = _evaluate_band_metrics(
            band,
            bf,
            bg,
            apass_db=apass_db,
            astop_db=astop_db,
            target_gain_db=target_gain_db,
            check_abs_gain=check_abs_gain,
            abs_gain_tol_db=abs_gain_tol_db,
        )
        if band.kind == "passband":
            base_pb_results.append(base_m)
        else:
            base_sb_results.append(base_m)

        if refine:
            rf, rg = _refine_band_grid(flt, band, bf, bg, fs_eff, pole_freqs_hz)
            ref_m = _evaluate_band_metrics(
                band,
                rf,
                rg,
                apass_db=apass_db,
                astop_db=astop_db,
                target_gain_db=target_gain_db,
                check_abs_gain=check_abs_gain,
                abs_gain_tol_db=abs_gain_tol_db,
            )
        else:
            ref_m = base_m

        if band.kind == "passband":
            ref_pb_results.append(ref_m)
        else:
            ref_sb_results.append(ref_m)

    base_summary, base_verdict = _summarize_bands(
        base_pb_results, base_sb_results, is_stable=is_stable, has_targets=has_targets
    )
    ref_summary, ref_verdict = _summarize_bands(
        ref_pb_results, ref_sb_results, is_stable=is_stable, has_targets=has_targets
    )

    borderline = bool(
        refine
        and has_targets
        and base_verdict in ("pass", "fail")
        and ref_verdict in ("pass", "fail")
        and base_verdict != ref_verdict
    )
    final_verdict = "borderline" if borderline else ref_verdict

    verdict_labels = {
        "pass": "通过",
        "fail": "未通过",
        "unset": "未设置",
        "indeterminate": "不可判定",
        "borderline": "边界待复核",
    }

    borderline_detail = None
    warnings = list(zp["warnings"])
    if borderline:
        borderline_detail = {
            "base_verdict": base_verdict,
            "refined_verdict": ref_verdict,
            "base_summary": base_summary,
            "refined_summary": ref_summary,
        }
        warnings.append("局部加密网格复核后验收判定发生翻转（边界待复核），请检查临界极值频点与余量。")

    if not is_stable:
        warnings.append(
            f"滤波器极点超出或触及单位圆（最大极点半径 {zp['max_pole_radius']:.6f}），系统不稳定。"
        )

    passbands_only = [b for b in bands if b.kind == "passband"]
    gd_stats = (
        _measure_passband_group_delay(flt, passbands_only, fs_eff)
        if include_group_delay
        else {"available": False}
    )

    return {
        "verdict": final_verdict,
        "verdict_label": verdict_labels[final_verdict],
        "refined_verdict": ref_verdict,
        "borderline_review": borderline,
        "borderline_detail": borderline_detail,
        "grid": {
            "independent_of_display": True,
            "half_axis_points": n_half,
            "two_sided": two_sided,
            "exact_edges_included": True,
            "refined": refine,
        },
        "targets": {
            "apass_db": apass_db,
            "astop_db": astop_db,
            "target_passband_gain_db": target_gain_db,
            "check_abs_passband_gain": check_abs_gain,
            "abs_passband_gain_tol_db": (abs_gain_tol_db if abs_gain_tol_db is not None else apass_db)
            if check_abs_gain
            else None,
        },
        "passbands": ref_pb_results,
        "stopbands": ref_sb_results,
        "summary": ref_summary,
        "group_delay": gd_stats,
        "structure_info": structure_info,
        "warnings": warnings,
    }
