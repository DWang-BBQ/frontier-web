"""FVTool floating-point analysis suite: frequency, phase, delays, time-domain, ZP, coefficients, info, and swept-sine."""
from __future__ import annotations

import math
from typing import Any

import numpy as np

from .core_math import (
    DB_EPS,
    detect_fir_linear_phase,
    effective_filter_order,
    eval_freqz,
    eval_group_delay,
    eval_phase_delay,
    eval_zero_phase,
    extract_zeros_poles,
    filter_sos_count,
    filter_taps,
    time_domain_filter,
    unwrap_phase_with_reference,
)
from .schema import (
    FilterModel,
    FvtoolError,
    array_to_json_list,
    engine_versions,
    float_or_none,
    is_finite_number,
)

ALL_ANALYSIS_VIEWS = (
    "magnitude",
    "phase",
    "magnitude_phase",
    "zero_phase",
    "group_delay",
    "phase_delay",
    "impulse",
    "step",
    "zero_pole",
    "coefficients",
    "info",
    "swept_sine",
)

FREQ_DOMAIN_VIEWS = {"magnitude", "phase", "magnitude_phase", "zero_phase", "group_delay", "phase_delay"}


def _build_frequency_grid(
    frequency_range: str,
    num_points: int,
    fs_hz: float | None,
) -> tuple[np.ndarray, np.ndarray, np.ndarray | None]:
    if frequency_range not in ("single_sided", "full", "centered"):
        raise FvtoolError(
            f"不支持的频率轴范围：{frequency_range}（支持 single_sided、full、centered）。",
            code="INVALID_FREQ_RANGE",
            field="frequency_range",
        )
    if not isinstance(num_points, int) or isinstance(num_points, bool) or num_points < 16 or num_points > 32768:
        raise FvtoolError("分析点数 num_points 必须为 16 到 32768 之间的整数。", code="INVALID_NUM_POINTS", field="num_points")

    if frequency_range == "single_sided":
        w = np.linspace(0.0, math.pi, num_points, dtype=np.float64)
    elif frequency_range == "full":
        w = np.linspace(0.0, 2.0 * math.pi, num_points, endpoint=False, dtype=np.float64)
    else:
        w = np.linspace(-math.pi, math.pi, num_points, dtype=np.float64)

    norm = w / math.pi  # Normalized so Fs/2 == 1.0 (units: ×π rad/sample)
    freqs_hz = (w * fs_hz / (2.0 * math.pi)) if fs_hz is not None else None
    return w, norm, freqs_hz


def _serialize_coefficients(flt: FilterModel) -> dict[str, Any]:
    if flt.structure == "fir":
        assert flt.b is not None
        b = np.asarray(flt.b)
        b_re = np.asarray(b.real, dtype=np.float64)
        b_im = np.asarray(b.imag, dtype=np.float64) if np.iscomplexobj(b) else np.zeros(b.size, dtype=np.float64)
        rows = [
            {"index": int(i), "real": float(b_re[i]), "imag": float(b_im[i])}
            for i in range(b.size)
        ]
        return {
            "structure": "fir",
            "coefficient_type": flt.coefficient_type,
            "z_power_order": "ascending_negative",
            "taps": int(b.size),
            "order": max(0, int(b.size) - 1),
            "b_real": b_re.tolist(),
            "b_imag": b_im.tolist(),
            "rows": rows,
        }

    assert flt.sos is not None
    sos = np.asarray(flt.sos)
    is_cplx = np.iscomplexobj(sos)
    sections = []
    for i in range(sos.shape[0]):
        row = sos[i]
        re = row.real
        im = row.imag if is_cplx else np.zeros(6, dtype=np.float64)
        sections.append(
            {
                "section": int(i + 1),
                "b0_re": float(re[0]),
                "b0_im": float(im[0]),
                "b1_re": float(re[1]),
                "b1_im": float(im[1]),
                "b2_re": float(re[2]),
                "b2_im": float(im[2]),
                "a0_re": float(re[3]),
                "a0_im": float(im[3]),
                "a1_re": float(re[4]),
                "a1_im": float(im[4]),
                "a2_re": float(re[5]),
                "a2_im": float(im[5]),
            }
        )
    return {
        "structure": "iir",
        "coefficient_type": flt.coefficient_type,
        "z_power_order": "ascending_negative",
        "sos_sections": int(sos.shape[0]),
        "order": effective_filter_order(flt),
        "gain_real": float(flt.gain.real),
        "gain_imag": float(flt.gain.imag),
        "sections": sections,
    }


def _default_time_length(flt: FilterModel, max_pole_radius: float) -> tuple[int, bool]:
    if flt.structure == "fir":
        assert flt.b is not None
        return max(int(flt.b.size), 1), False
    # IIR: truncated impulse/step length estimated from pole radius
    if 0.0 < max_pole_radius < 1.0 - 1e-12:
        # Settling to ~1e-4 amplitude
        est = int(math.ceil(math.log(1e-4) / math.log(max_pole_radius))) + 16
        return int(min(max(est, 64), 512)), True
    return 128, True


def _compute_time_responses(
    flt: FilterModel,
    *,
    num_samples: int | None,
    max_pole_radius: float,
    want_impulse: bool,
    want_step: bool,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    default_len, default_truncated = _default_time_length(flt, max_pole_radius)
    if num_samples is None:
        n_len = default_len
        is_truncated = default_truncated
    else:
        if not isinstance(num_samples, int) or isinstance(num_samples, bool) or num_samples < 1 or num_samples > 16384:
            raise FvtoolError("时域样点数 impulse_samples 必须在 1 到 16384 之间。", code="INVALID_TIME_LENGTH", field="impulse_samples")
        n_len = num_samples
        is_truncated = (flt.structure == "iir") or (flt.structure == "fir" and flt.b is not None and n_len < flt.b.size)

    n_idx = np.arange(n_len, dtype=np.int64)
    time_ns = (n_idx.astype(np.float64) * 1e9 / flt.fs_hz).tolist() if flt.fs_hz else None

    imp_out = None
    step_out = None

    dtype = np.complex128 if flt.is_complex else np.float64
    if want_impulse:
        delta = np.zeros(n_len, dtype=dtype)
        delta[0] = 1.0
        y_imp = time_domain_filter(flt, delta)
        y_re = np.asarray(y_imp.real, dtype=np.float64)
        y_im = np.asarray(y_imp.imag, dtype=np.float64) if np.iscomplexobj(y_imp) else np.zeros(n_len, dtype=np.float64)
        imp_out = {
            "n": n_idx.tolist(),
            "time_ns": time_ns,
            "real": array_to_json_list(y_re),
            "imag": array_to_json_list(y_im),
            "magnitude": array_to_json_list(np.abs(y_imp)),
            "is_complex": flt.is_complex,
            "truncation_length": n_len,
            "is_truncated": is_truncated,
        }

    if want_step:
        ones = np.ones(n_len, dtype=dtype)
        y_step = time_domain_filter(flt, ones)
        y_re = np.asarray(y_step.real, dtype=np.float64)
        y_im = np.asarray(y_step.imag, dtype=np.float64) if np.iscomplexobj(y_step) else np.zeros(n_len, dtype=np.float64)
        step_out = {
            "n": n_idx.tolist(),
            "time_ns": time_ns,
            "real": array_to_json_list(y_re),
            "imag": array_to_json_list(y_im),
            "magnitude": array_to_json_list(np.abs(y_step)),
            "is_complex": flt.is_complex,
            "truncation_length": n_len,
            "is_truncated": is_truncated,
        }

    return imp_out, step_out


def run_swept_sine_verification(
    flt: FilterModel,
    *,
    freqs_hz: list[float] | None = None,
    freqs_norm: list[float] | None = None,
    num_tones: int = 33,
    frequency_range: str | None = None,
    steady_samples: int = 64,
    max_sim_samples: int = 16384,
    convergence_tol: float = 1e-5,
) -> dict[str, Any]:
    """Verify theoretical H(f) via complex single-tone time-domain steady-state simulation.

    - FIR: removes exact initial transient of length L-1 samples.
    - IIR: checks stability, estimates settling length from max pole radius, compares consecutive
      steady-state windows, and warns explicitly if unstable or unconverged within max_sim_samples.
    """
    if steady_samples < 8 or steady_samples > 4096:
        raise FvtoolError("稳态采样窗口 steady_samples 必须在 8 到 4096 之间。", code="INVALID_OPTION")
    if max_sim_samples < 64 or max_sim_samples > 200000:
        raise FvtoolError("最大仿真长度 max_sim_samples 必须在 64 到 200000 之间。", code="INVALID_OPTION")

    zp = extract_zeros_poles(flt)
    max_r = zp["max_pole_radius"]
    is_stable = zp["is_stable"]

    if freqs_hz is not None:
        if flt.fs_hz is None:
            raise FvtoolError("未提供采样率 Fs 时，扫频核验请使用归一化频率 freqs_norm。", code="MISSING_FS", field="freqs_hz")
        f_arr = np.asarray([float(x) for x in freqs_hz], dtype=np.float64)
        if f_arr.size == 0 or not np.all(np.isfinite(f_arr)):
            raise FvtoolError("扫频频点列表非法。", code="INVALID_FREQS", field="freqs_hz")
        w_tones = 2.0 * math.pi * f_arr / flt.fs_hz
    elif freqs_norm is not None:
        fn_arr = np.asarray([float(x) for x in freqs_norm], dtype=np.float64)
        if fn_arr.size == 0 or not np.all(np.isfinite(fn_arr)):
            raise FvtoolError("归一化扫频频点列表非法。", code="INVALID_FREQS", field="freqs_norm")
        w_tones = fn_arr * math.pi
    else:
        if not isinstance(num_tones, int) or isinstance(num_tones, bool) or num_tones < 3 or num_tones > 256:
            raise FvtoolError("扫频频点数 num_tones 必须在 3 到 256 之间。", code="INVALID_OPTION")
        rng = frequency_range or ("centered" if flt.is_complex else "single_sided")
        if rng == "single_sided":
            w_tones = np.linspace(0.0, math.pi, num_tones, dtype=np.float64)
        elif rng == "full":
            w_tones = np.linspace(0.0, 2.0 * math.pi, num_tones, endpoint=False, dtype=np.float64)
        else:
            w_tones = np.linspace(-math.pi, math.pi, num_tones, dtype=np.float64)

    H_theory = eval_freqz(flt, w_tones)

    if flt.structure == "iir" and not is_stable:
        return {
            "source": "time_domain_swept_sine",
            "theory_source": "analytic_freqz",
            "status": "unstable",
            "all_converged": False,
            "is_stable": False,
            "max_pole_radius": max_r,
            "stability_criterion": "max_pole_radius < 1 - 1e-12",
            "convergence_criterion": f"|H_win2 - H_win1| / max(|H_win2|, 1e-12) < {convergence_tol:g}",
            "warning": f"滤波器不稳定（最大极点半径 {max_r:.6f} >= 1），无法获得稳态扫频响应。",
            "tones": [],
            "summary": {"max_complex_error": None, "max_mag_error_db": None, "unconverged_count": int(w_tones.size)},
        }

    # Determine transient & total simulation length
    if flt.structure == "fir":
        assert flt.b is not None
        transient_removed = max(0, int(flt.b.size) - 1)
        sim_len = transient_removed + steady_samples
        iir_settled_est = transient_removed
    else:
        if max_r > 0.0:
            # Target 1e-9 residual transient
            req_settle = int(math.ceil(math.log(1e-9) / math.log(max_r)))
        else:
            req_settle = 16
        iir_settled_est = req_settle
        transient_removed = min(max(req_settle, 32), max(32, max_sim_samples - 2 * steady_samples))
        sim_len = transient_removed + 2 * steady_samples

    n_vec = np.arange(sim_len, dtype=np.float64)
    tones_out: list[dict[str, Any]] = []
    max_cplx_err = 0.0
    max_mag_err_db = 0.0
    unconverged_count = 0

    for idx, w in enumerate(w_tones):
        tone = np.exp(1j * w * n_vec)
        y = time_domain_filter(flt, tone)
        demod = y * np.exp(-1j * w * n_vec)

        if flt.structure == "fir":
            seg = demod[transient_removed:]
            h_sim = complex(np.mean(seg))
            conv_delta = float(np.max(np.abs(seg - h_sim)))
            converged = bool(math.isfinite(conv_delta) and conv_delta <= max(convergence_tol, 1e-9))
        else:
            win1 = demod[transient_removed : transient_removed + steady_samples]
            win2 = demod[transient_removed + steady_samples : transient_removed + 2 * steady_samples]
            h1 = complex(np.mean(win1))
            h2 = complex(np.mean(win2))
            h_sim = h2
            denom = max(abs(h2), 1e-12)
            conv_delta = float(abs(h2 - h1) / denom)
            win_spread = float(np.std(win2) / denom)
            # When response has a deep stopband zero (|H_theory| < 1e-10), absolute difference is more meaningful
            abs_delta = float(abs(h2 - h1))
            converged = bool(
                math.isfinite(conv_delta)
                and ((conv_delta < convergence_tol and win_spread < 10.0 * convergence_tol) or abs_delta < 1e-11)
            )

        if not converged:
            unconverged_count += 1

        h_th = complex(H_theory[idx])
        cplx_err = float(abs(h_sim - h_th))
        mag_sim_db = float(20.0 * math.log10(max(abs(h_sim), DB_EPS)))
        mag_th_db = float(20.0 * math.log10(max(abs(h_th), DB_EPS)))
        # Only report dB mismatch when signal is above -200 dB noise floor
        mag_err_db = abs(mag_sim_db - mag_th_db) if max(abs(h_sim), abs(h_th)) > 1e-10 else 0.0
        phase_sim = math.atan2(h_sim.imag, h_sim.real)
        phase_th = math.atan2(h_th.imag, h_th.real)
        phase_diff = math.atan2(math.sin(phase_sim - phase_th), math.cos(phase_sim - phase_th))

        max_cplx_err = max(max_cplx_err, cplx_err)
        max_mag_err_db = max(max_mag_err_db, mag_err_db)

        tones_out.append(
            {
                "freq_norm": float(w / math.pi),
                "freq_hz": float(w * flt.fs_hz / (2.0 * math.pi)) if flt.fs_hz is not None else None,
                "h_sim_real": float_or_none(h_sim.real),
                "h_sim_imag": float_or_none(h_sim.imag),
                "h_theory_real": float_or_none(h_th.real),
                "h_theory_imag": float_or_none(h_th.imag),
                "mag_sim_db": float_or_none(mag_sim_db),
                "mag_theory_db": float_or_none(mag_th_db),
                "complex_error_abs": float_or_none(cplx_err),
                "mag_error_db": float_or_none(mag_err_db),
                "phase_error_deg": float_or_none(math.degrees(phase_diff)),
                "convergence_delta": float_or_none(conv_delta),
                "converged": converged,
            }
        )

    all_converged = unconverged_count == 0
    warning = None
    if not all_converged:
        warning = (
            f"有 {unconverged_count}/{len(tones_out)} 个频点在最大仿真长度 ({sim_len} 样点，估计需 {iir_settled_est} 样点) 内未完全收敛到稳态，误差可能包含残余瞬态。"
        )

    return {
        "source": "time_domain_swept_sine",
        "theory_source": "analytic_freqz",
        "status": "ok" if all_converged else "unconverged_warning",
        "all_converged": all_converged,
        "is_stable": is_stable,
        "max_pole_radius": max_r,
        "transient_samples_removed": int(transient_removed),
        "steady_samples": int(steady_samples),
        "total_sim_samples": int(sim_len),
        "estimated_settle_samples": int(iir_settled_est),
        "stability_criterion": "FIR 恒稳定" if flt.structure == "fir" else "max_pole_radius < 1 - 1e-12",
        "convergence_criterion": (
            f"去除前 {transient_removed} 点瞬态后复解调残差 <= {convergence_tol:g}"
            if flt.structure == "fir"
            else f"相邻两段 {steady_samples} 点稳态窗口相对变化 < {convergence_tol:g}"
        ),
        "warning": warning,
        "tones": tones_out,
        "summary": {
            "tone_count": len(tones_out),
            "unconverged_count": int(unconverged_count),
            "max_complex_error": float_or_none(max_cplx_err),
            "max_mag_error_db": float_or_none(max_mag_err_db),
        },
    }


def analyze_filter(
    flt: FilterModel,
    *,
    views: list[str] | None = None,
    frequency_range: str | None = None,
    num_points: int = 2048,
    impulse_samples: int | None = None,
    swept_sine_options: dict[str, Any] | None = None,
    resolved_params: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Compute requested FVTool floating-point analysis views without re-designing the filter."""
    if views is None:
        req_views = ["magnitude", "phase", "zero_phase", "group_delay", "phase_delay", "impulse", "step", "zero_pole", "coefficients", "info"]
    else:
        invalid = [v for v in views if v not in ALL_ANALYSIS_VIEWS]
        if invalid:
            raise FvtoolError(f"不支持的分析视图：{', '.join(invalid)}", code="INVALID_ANALYSIS_VIEW", field="views")
        req_views = list(views)

    view_set = set(req_views)
    freq_range = frequency_range or ("centered" if flt.is_complex else "single_sided")
    zp = extract_zeros_poles(flt)
    phase_info = detect_fir_linear_phase(flt)

    result: dict[str, Any] = {
        "normalized_only": flt.fs_hz is None,
        "fs_hz": flt.fs_hz,
        "frequency_range": freq_range,
        "normalized_axis_unit": "×π rad/sample",
        "views": req_views,
    }

    # Frequency-domain views
    if view_set & FREQ_DOMAIN_VIEWS:
        w, norm, freqs_hz = _build_frequency_grid(freq_range, num_points, flt.fs_hz)
        H = eval_freqz(flt, w)
        mag_lin = np.abs(H)
        mag_sq = mag_lin * mag_lin
        mag_db = np.where(np.isfinite(mag_lin), 20.0 * np.log10(np.maximum(mag_lin, DB_EPS)), np.nan)

        result["frequency_axis"] = {
            "range": freq_range,
            "num_points": num_points,
            "normalized_unit": "×π rad/sample",
            "freqs_norm": array_to_json_list(norm),
            "freqs_hz": array_to_json_list(freqs_hz) if freqs_hz is not None else None,
        }

        if view_set & {"magnitude", "magnitude_phase"}:
            result["magnitude"] = {
                "h_real": array_to_json_list(H.real),
                "h_imag": array_to_json_list(H.imag),
                "linear": array_to_json_list(mag_lin),
                "squared": array_to_json_list(mag_sq),
                "db": array_to_json_list(mag_db),
            }

        wrapped = unwrapped = unwrap_ref = None
        if view_set & {"phase", "magnitude_phase", "phase_delay"}:
            wrapped, unwrapped, unwrap_ref = unwrap_phase_with_reference(w, H)
            unwrap_ref["freq_hz"] = (
                float(unwrap_ref["freq_rad"] * flt.fs_hz / (2.0 * math.pi)) if flt.fs_hz is not None else None
            )

        if view_set & {"phase", "magnitude_phase"}:
            assert wrapped is not None and unwrapped is not None and unwrap_ref is not None
            result["phase"] = {
                "wrapped_rad": array_to_json_list(wrapped),
                "wrapped_deg": array_to_json_list(np.degrees(wrapped)),
                "unwrapped_rad": array_to_json_list(unwrapped),
                "unwrapped_deg": array_to_json_list(np.degrees(unwrapped)),
                "unwrap_reference": unwrap_ref,
            }

        if "zero_phase" in view_set:
            zp_resp = eval_zero_phase(flt, w, H)
            result["zero_phase"] = {
                "available": zp_resp["available"],
                "reason": zp_resp["reason"],
                "fir_type": zp_resp["fir_type"],
                "compensation_delay_samples": zp_resp.get("compensation_delay_samples"),
                "amplitude": array_to_json_list(zp_resp["amplitude"]) if zp_resp["available"] else None,
            }

        if "group_delay" in view_set:
            gd, gd_valid = eval_group_delay(flt, w)
            gd_ns = (gd * 1e9 / flt.fs_hz) if flt.fs_hz is not None else None
            result["group_delay"] = {
                "samples": array_to_json_list(gd),
                "ns": array_to_json_list(gd_ns) if gd_ns is not None else None,
                "valid": gd_valid.tolist(),
                "invalid_count": int(np.sum(~gd_valid)),
            }

        if "phase_delay" in view_set:
            assert unwrapped is not None and unwrap_ref is not None
            pd, pd_valid = eval_phase_delay(w, H, unwrapped)
            pd_ns = (pd * 1e9 / flt.fs_hz) if flt.fs_hz is not None else None
            result["phase_delay"] = {
                "samples": array_to_json_list(pd),
                "ns": array_to_json_list(pd_ns) if pd_ns is not None else None,
                "valid": pd_valid.tolist(),
                "invalid_count": int(np.sum(~pd_valid)),
                "unwrap_reference": unwrap_ref,
                "dc_undefined_note": "直流处（ω=0）及响应零点处相位时延无定义，已留空断线。",
            }

    # Time-domain views
    if "impulse" in view_set or "step" in view_set:
        imp_out, step_out = _compute_time_responses(
            flt,
            num_samples=impulse_samples,
            max_pole_radius=zp["max_pole_radius"],
            want_impulse="impulse" in view_set,
            want_step="step" in view_set,
        )
        if imp_out is not None:
            result["impulse"] = imp_out
        if step_out is not None:
            result["step"] = step_out

    # Zero-pole view
    if "zero_pole" in view_set:
        result["zero_pole"] = {
            "zeros": zp["zeros"],
            "poles": zp["poles"],
            "zero_count": len(zp["raw_zeros"]),
            "pole_count": len(zp["raw_poles"]),
            "max_pole_radius": zp["max_pole_radius"],
            "stability_margin": zp["stability_margin"],
            "is_stable": zp["is_stable"],
            "numerical_sensitivity_warning": zp["numerical_sensitivity_warning"],
            "warnings": zp["warnings"],
        }

    # Coefficients view
    if "coefficients" in view_set:
        result["coefficients"] = _serialize_coefficients(flt)

    # Filter info view
    if "info" in view_set:
        result["info"] = {
            "structure": flt.structure,
            "coefficient_type": flt.coefficient_type,
            "source": flt.source,
            "fs_hz": flt.fs_hz,
            "normalized_only": flt.fs_hz is None,
            "taps": filter_taps(flt),
            "order": effective_filter_order(flt),
            "sos_sections": filter_sos_count(flt),
            "phase_property": phase_info["label"],
            "fir_type": phase_info.get("fir_type"),
            "nominal_group_delay_samples": phase_info.get("nominal_group_delay_samples"),
            "nominal_group_delay_ns": (
                phase_info["nominal_group_delay_samples"] * 1e9 / flt.fs_hz
                if phase_info.get("nominal_group_delay_samples") is not None and flt.fs_hz
                else None
            ),
            "max_pole_radius": zp["max_pole_radius"],
            "is_stable": zp["is_stable"],
            "resolved_params": resolved_params,
            "engine": engine_versions(),
        }

    # Floating-point swept-sine verification view
    if "swept_sine" in view_set:
        opts = swept_sine_options or {}
        result["swept_sine"] = run_swept_sine_verification(
            flt,
            freqs_hz=opts.get("freqs_hz"),
            freqs_norm=opts.get("freqs_norm"),
            num_tones=int(opts.get("num_tones", 33)),
            frequency_range=opts.get("frequency_range") or freq_range,
            steady_samples=int(opts.get("steady_samples", 64)),
            max_sim_samples=int(opts.get("max_sim_samples", 16384)),
            convergence_tol=float(opts.get("convergence_tol", 1e-5)),
        )

    return result


def evaluate_points(
    flt: FilterModel,
    *,
    freqs_hz: list[float] | None = None,
    freqs_norm: list[float] | None = None,
) -> dict[str, Any]:
    """Direct exact response evaluation at arbitrary frequency points (for M1/M2 cursor numeric inputs)."""
    if freqs_hz is not None and freqs_norm is not None:
        raise FvtoolError("请只提供 freqs_hz 或 freqs_norm 其中之一。", code="AMBIGUOUS_FREQ_INPUT")
    if freqs_hz is None and freqs_norm is None:
        raise FvtoolError("请提供 freqs_hz 或 freqs_norm。", code="MISSING_FREQ_INPUT")

    if freqs_hz is not None:
        if flt.fs_hz is None:
            raise FvtoolError("当前滤波器缺少采样率 Fs，无法按物理频率求值，请使用归一化频率 freqs_norm。", code="MISSING_FS", field="freqs_hz")
        if not isinstance(freqs_hz, list) or not freqs_hz or not all(is_finite_number(v) for v in freqs_hz):
            raise FvtoolError("freqs_hz 必须为非空有限数值列表。", code="INVALID_FREQS", field="freqs_hz")
        f_hz_arr = np.asarray([float(v) for v in freqs_hz], dtype=np.float64)
        w = 2.0 * math.pi * f_hz_arr / flt.fs_hz
        f_norm_arr = w / math.pi
    else:
        assert freqs_norm is not None
        if not isinstance(freqs_norm, list) or not freqs_norm or not all(is_finite_number(v) for v in freqs_norm):
            raise FvtoolError("freqs_norm 必须为非空有限数值列表。", code="INVALID_FREQS", field="freqs_norm")
        f_norm_arr = np.asarray([float(v) for v in freqs_norm], dtype=np.float64)
        w = f_norm_arr * math.pi
        f_hz_arr = (w * flt.fs_hz / (2.0 * math.pi)) if flt.fs_hz is not None else None

    H = eval_freqz(flt, w)
    gd, gd_valid = eval_group_delay(flt, w)
    mag_lin = np.abs(H)
    mag_sq = mag_lin * mag_lin
    mag_db = np.where(np.isfinite(mag_lin), 20.0 * np.log10(np.maximum(mag_lin, DB_EPS)), np.nan)
    phase_rad = np.angle(H)

    points = []
    for i in range(w.size):
        gd_s = float(gd[i]) if gd_valid[i] else None
        gd_ns = (gd_s * 1e9 / flt.fs_hz) if (gd_s is not None and flt.fs_hz is not None) else None
        points.append(
            {
                "reading_source": "direct_eval",
                "freq_hz": float(f_hz_arr[i]) if f_hz_arr is not None else None,
                "freq_norm": float(f_norm_arr[i]),
                "h_real": float_or_none(H[i].real),
                "h_imag": float_or_none(H[i].imag),
                "magnitude_linear": float_or_none(mag_lin[i]),
                "magnitude_squared": float_or_none(mag_sq[i]),
                "magnitude_db": float_or_none(mag_db[i]),
                "phase_wrapped_rad": float_or_none(phase_rad[i]),
                "phase_wrapped_deg": float_or_none(math.degrees(float(phase_rad[i]))),
                "group_delay_samples": gd_s,
                "group_delay_ns": gd_ns,
                "group_delay_valid": bool(gd_valid[i]),
            }
        )

    delta = None
    if len(points) == 2:
        p1, p2 = points[0], points[1]
        delta = {
            "delta_freq_hz": (p2["freq_hz"] - p1["freq_hz"])
            if (p1["freq_hz"] is not None and p2["freq_hz"] is not None)
            else None,
            "delta_freq_norm": p2["freq_norm"] - p1["freq_norm"],
            "delta_magnitude_db": (p2["magnitude_db"] - p1["magnitude_db"])
            if (p1["magnitude_db"] is not None and p2["magnitude_db"] is not None)
            else None,
            "delta_group_delay_samples": (p2["group_delay_samples"] - p1["group_delay_samples"])
            if (p1["group_delay_samples"] is not None and p2["group_delay_samples"] is not None)
            else None,
            "delta_group_delay_ns": (p2["group_delay_ns"] - p1["group_delay_ns"])
            if (p1["group_delay_ns"] is not None and p2["group_delay_ns"] is not None)
            else None,
        }

    return {
        "reading_source": "direct_eval",
        "fs_hz": flt.fs_hz,
        "points": points,
        "delta": delta,
    }
