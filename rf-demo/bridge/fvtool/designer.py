"""Mode A & Mode B floating-point filter design engine (FIR & IIR, Real & Complex)."""
from __future__ import annotations

import math
import threading
import warnings as py_warnings
from typing import Any, Callable

import numpy as np
from scipy import linalg, signal

from .capabilities import (
    COEFFICIENT_TYPES,
    DEFAULT_FIR_SEARCH_RANGE,
    DEFAULT_IIR_SEARCH_RANGE,
    EDGE_DEFINITIONS,
    FIR_METHODS,
    IIR_METHODS,
    RESPONSES,
    STRUCTURES,
    WINDOWS,
    fir_parity_constraint,
    iir_order_constraint,
)
from .core_math import (
    DB_EPS,
    absolute_complex_bandpass_bands,
    compute_error_tolerances,
    effective_filter_order,
    eval_freqz,
    eval_freqz_uniform_fft,
    extract_zeros_poles,
    nominal_transition_widths,
    real_prototype_bands,
    shift_filter_frequency,
    shifted_prototype_bands,
    validate_and_normalize_sos,
    validate_positive_finite,
)
from .metrics import coarse_screen_fir, measure_filter
from .schema import (
    FilterModel,
    FrequencyBand,
    FvtoolError,
    engine_versions,
    float_or_none,
    is_finite_number,
)

VALID_WINDOW_IDS = {w["id"] for w in WINDOWS}
BUTTER_3DB_DB = 10.0 * math.log10(2.0)  # 3.010299956639812 dB


# ---------------------------------------------------------------------------
# Edge & specification validation
# ---------------------------------------------------------------------------


def _validate_standard_edges(
    response: str,
    edges_raw: dict[str, Any],
    fs_hz: float,
) -> dict[str, float]:
    """Validate strictly increasing real prototype edges inside (0, fs_hz / 2) without auto-sorting."""
    if not isinstance(edges_raw, dict):
        raise FvtoolError("edges_hz 必须为对象。", code="INVALID_EDGES", field="edges_hz")
    nyq = 0.5 * fs_hz
    defs = EDGE_DEFINITIONS[response]
    parsed: dict[str, float] = {}
    ordered_vals: list[tuple[str, float]] = []

    for item in defs:
        key = item["key"]
        if key not in edges_raw or edges_raw[key] is None:
            raise FvtoolError(
                f"缺少频带边缘参数 {item['short']}。",
                code="MISSING_EDGE",
                field=f"edges_hz.{key}",
            )
        raw_v = edges_raw[key]
        if not is_finite_number(raw_v):
            raise FvtoolError(
                f"{item['short']} 必须为有限数值。",
                code="INVALID_EDGE",
                field=f"edges_hz.{key}",
            )
        val = float(raw_v)
        if val <= 0.0 or val >= nyq:
            raise FvtoolError(
                f"{item['short']} ({val:g} Hz) 必须严格位于 (0, Fs/2={nyq:g} Hz) 之间。",
                code="EDGE_OUT_OF_RANGE",
                field=f"edges_hz.{key}",
            )
        parsed[key] = val
        ordered_vals.append((key, val))

    for idx in range(1, len(ordered_vals)):
        prev_k, prev_v = ordered_vals[idx - 1]
        cur_k, cur_v = ordered_vals[idx]
        if cur_v == prev_v:
            raise FvtoolError(
                f"频带边缘 {prev_k} 与 {cur_k} 不能重合（当前均为 {cur_v:g} Hz）。",
                code="EDGE_DUPLICATE",
                field=f"edges_hz.{cur_k}",
            )
        if cur_v < prev_v:
            raise FvtoolError(
                f"频带边缘必须严格递增：{cur_k} ({cur_v:g} Hz) 小于前一项 {prev_k} ({prev_v:g} Hz)。请修正输入，系统不会自动重排。",
                code="EDGE_OUT_OF_ORDER",
                field=f"edges_hz.{cur_k}",
            )
    return parsed


def _validate_absolute_complex_bandpass_edges(
    edges_raw: dict[str, Any],
    fs_hz: float,
) -> dict[str, float]:
    """Validate 4 signed edges for a single complex bandpass filter (no auto-sorting)."""
    if not isinstance(edges_raw, dict):
        raise FvtoolError("edges_hz 必须为对象。", code="INVALID_EDGES", field="edges_hz")
    keys = ("fstop1", "fpass1", "fpass2", "fstop2")
    parsed: dict[str, float] = {}
    half = 0.5 * fs_hz

    for k in keys:
        if k not in edges_raw or edges_raw[k] is None:
            raise FvtoolError(f"缺少复带通边缘 {k}。", code="MISSING_EDGE", field=f"edges_hz.{k}")
        if not is_finite_number(edges_raw[k]):
            raise FvtoolError(f"复带通边缘 {k} 必须为有限数值。", code="INVALID_EDGE", field=f"edges_hz.{k}")
        val = float(edges_raw[k])
        # Allow [-Fs/2, +Fs/2] or unwrapped intervals up to (-Fs, +Fs) as long as total span < Fs
        if abs(val) > fs_hz:
            raise FvtoolError(
                f"复带通边缘 {k} ({val:g} Hz) 超出有效采样周期范围 [-Fs, Fs]。",
                code="EDGE_OUT_OF_RANGE",
                field=f"edges_hz.{k}",
            )
        parsed[k] = val

    for idx in range(1, len(keys)):
        pk, ck = keys[idx - 1], keys[idx]
        if parsed[ck] == parsed[pk]:
            raise FvtoolError(
                f"复带通边缘 {pk} 与 {ck} 不能重合。",
                code="EDGE_DUPLICATE",
                field=f"edges_hz.{ck}",
            )
        if parsed[ck] < parsed[pk]:
            raise FvtoolError(
                f"复带通边缘必须严格递增：{ck} ({parsed[ck]:g} Hz) 小于 {pk} ({parsed[pk]:g} Hz)。",
                code="EDGE_OUT_OF_ORDER",
                field=f"edges_hz.{ck}",
            )

    if parsed["fstop2"] - parsed["fstop1"] >= fs_hz - 1e-12 * fs_hz:
        raise FvtoolError(
            f"复带通总跨度 Fstop2 - Fstop1 ({parsed['fstop2'] - parsed['fstop1']:g} Hz) 必须严格小于 Fs ({fs_hz:g} Hz)，以留出有效阻带。",
            code="EDGE_SPAN_TOO_WIDE",
            field="edges_hz.fstop2",
        )
    if parsed["fpass1"] < -half - 1e-12 * fs_hz and parsed["fpass2"] > half + 1e-12 * fs_hz:
        raise FvtoolError("通带宽度超出采样率。", code="EDGE_OUT_OF_RANGE", field="edges_hz.fpass2")
    return parsed


def _resolve_complex_geometry(
    *,
    structure: str,
    coefficient_type: str,
    response: str,
    method: str,
    edges_raw: dict[str, Any],
    shift_hz_raw: Any,
    complex_band_mode: str,
    fs_hz: float,
) -> dict[str, Any]:
    """Resolve prototype edges, shift_hz, and full evaluation bands for real or complex design."""
    if coefficient_type == "real":
        edges = _validate_standard_edges(response, edges_raw, fs_hz)
        bands = real_prototype_bands(response, edges, fs_hz)
        tw = nominal_transition_widths(response, edges)
        return {
            "strategy": "real_standard",
            "effective_complex_band_mode": "real",
            "edges_hz": edges,
            "prototype_response": response,
            "prototype_edges_hz": edges,
            "shift_hz": 0.0,
            "bands": bands,
            "nominal_transition_widths_hz": tw,
        }

    # Complex filter
    if complex_band_mode not in ("auto", "prototype_shift", "absolute_bandpass"):
        raise FvtoolError(
            f"不支持的复频带模式：{complex_band_mode}",
            code="INVALID_COMPLEX_BAND_MODE",
            field="complex_band_mode",
        )

    use_abs_bp = False
    if complex_band_mode == "absolute_bandpass":
        if response != "bandpass":
            raise FvtoolError(
                "绝对四边缘复带通模式仅适用于 bandpass 响应类型。",
                code="INVALID_COMPLEX_BAND_MODE",
                field="response",
            )
        use_abs_bp = True
    elif complex_band_mode == "auto":
        if response == "bandpass" and shift_hz_raw is None:
            use_abs_bp = True

    if use_abs_bp:
        edges = _validate_absolute_complex_bandpass_edges(edges_raw, fs_hz)
        left_tw = edges["fpass1"] - edges["fstop1"]
        right_tw = edges["fstop2"] - edges["fpass2"]
        is_symmetric = abs(left_tw - right_tw) <= 1e-9 * fs_hz
        bands = absolute_complex_bandpass_bands(edges, fs_hz)
        tw = nominal_transition_widths("bandpass", edges, is_absolute_complex_bp=True)

        if method == "complex_ls":
            return {
                "strategy": "direct_complex_ls",
                "effective_complex_band_mode": "absolute_bandpass",
                "edges_hz": edges,
                "prototype_response": None,
                "prototype_edges_hz": None,
                "shift_hz": 0.5 * (edges["fpass1"] + edges["fpass2"]),
                "is_symmetric_transition": is_symmetric,
                "bands": bands,
                "nominal_transition_widths_hz": tw,
            }

        if not is_symmetric:
            hint = (
                "复数最小二乘 (complex_ls)"
                if structure == "fir"
                else "FIR 复数最小二乘 (complex_ls)（V1 复 IIR 仅支持对称原型频移）"
            )
            raise FvtoolError(
                f"当前复带通左右过渡带宽度不等（左 {left_tw:g} Hz，右 {right_tw:g} Hz）。"
                f"所选方法 {method} 仅支持对称原型频移，不会自动平均左右边缘；请切换为 {hint} 或将左右过渡带调整为对称。",
                code="ASYMMETRIC_COMPLEX_BANDPASS_UNSUPPORTED",
                field="method",
                details={"left_tw_hz": left_tw, "right_tw_hz": right_tw, "suggested_method": "complex_ls"},
            )

        f0 = 0.5 * (edges["fpass1"] + edges["fpass2"])
        proto_fpass = 0.5 * (edges["fpass2"] - edges["fpass1"])
        proto_fstop = 0.5 * (edges["fstop2"] - edges["fstop1"])
        proto_edges = {"fpass": proto_fpass, "fstop": proto_fstop}
        # Double-check prototype validity (guaranteed by fstop2 - fstop1 < fs_hz, verify explicitly)
        _validate_standard_edges("lowpass", proto_edges, fs_hz)
        return {
            "strategy": "prototype_shift",
            "effective_complex_band_mode": "absolute_bandpass",
            "edges_hz": edges,
            "prototype_response": "lowpass",
            "prototype_edges_hz": proto_edges,
            "shift_hz": f0,
            "is_symmetric_transition": True,
            "bands": bands,
            "nominal_transition_widths_hz": tw,
        }

    # Complex prototype + shift_hz
    if shift_hz_raw is None:
        shift_hz = 0.0
    else:
        if not is_finite_number(shift_hz_raw):
            raise FvtoolError("中心频移 shift_hz 必须为有限数值。", code="INVALID_SHIFT", field="shift_hz")
        shift_hz = float(shift_hz_raw)
    proto_edges = _validate_standard_edges(response, edges_raw, fs_hz)
    bands = shifted_prototype_bands(response, proto_edges, shift_hz, fs_hz)
    tw = nominal_transition_widths(response, proto_edges)
    strategy = "direct_complex_ls" if method == "complex_ls" else "prototype_shift"
    return {
        "strategy": strategy,
        "effective_complex_band_mode": "prototype_shift",
        "edges_hz": proto_edges,
        "prototype_response": response,
        "prototype_edges_hz": proto_edges,
        "shift_hz": shift_hz,
        "bands": bands,
        "nominal_transition_widths_hz": tw,
    }


# ---------------------------------------------------------------------------
# FIR kernel implementations
# ---------------------------------------------------------------------------


def _design_fir_equiripple_real(
    taps: int,
    response: str,
    edges_hz: dict[str, float],
    fs_hz: float,
    *,
    w_stop_over_w_pass: float,
    grid_density: int = 32,
    maxiter: int = 50,
) -> np.ndarray:
    nyq = 0.5 * fs_hz
    if response == "lowpass":
        bands = [0.0, edges_hz["fpass"], edges_hz["fstop"], nyq]
        desired = [1.0, 0.0]
        weight = [1.0, w_stop_over_w_pass]
    elif response == "highpass":
        bands = [0.0, edges_hz["fstop"], edges_hz["fpass"], nyq]
        desired = [0.0, 1.0]
        weight = [w_stop_over_w_pass, 1.0]
    elif response == "bandpass":
        bands = [0.0, edges_hz["fstop1"], edges_hz["fpass1"], edges_hz["fpass2"], edges_hz["fstop2"], nyq]
        desired = [0.0, 1.0, 0.0]
        weight = [w_stop_over_w_pass, 1.0, w_stop_over_w_pass]
    elif response == "bandstop":
        bands = [0.0, edges_hz["fpass1"], edges_hz["fstop1"], edges_hz["fstop2"], edges_hz["fpass2"], nyq]
        desired = [1.0, 0.0, 1.0]
        weight = [1.0, w_stop_over_w_pass, 1.0]
    else:
        raise FvtoolError(f"不支持的响应类型：{response}", code="INVALID_RESPONSE", field="response")

    h = signal.remez(
        taps,
        bands=bands,
        desired=desired,
        weight=weight,
        fs=fs_hz,
        grid_density=grid_density,
        maxiter=maxiter,
    )
    if not np.all(np.isfinite(h)):
        raise ValueError("Remez 算法产生非有限系数。")
    return np.asarray(h, dtype=np.float64)


def _design_fir_least_squares_real(
    taps: int,
    response: str,
    edges_hz: dict[str, float],
    fs_hz: float,
    *,
    w_stop_over_w_pass: float,
) -> np.ndarray:
    nyq = 0.5 * fs_hz
    if response == "lowpass":
        bands = [0.0, edges_hz["fpass"], edges_hz["fstop"], nyq]
        desired = [1.0, 1.0, 0.0, 0.0]
        weight = [1.0, w_stop_over_w_pass]
    elif response == "highpass":
        bands = [0.0, edges_hz["fstop"], edges_hz["fpass"], nyq]
        desired = [0.0, 0.0, 1.0, 1.0]
        weight = [w_stop_over_w_pass, 1.0]
    elif response == "bandpass":
        bands = [0.0, edges_hz["fstop1"], edges_hz["fpass1"], edges_hz["fpass2"], edges_hz["fstop2"], nyq]
        desired = [0.0, 0.0, 1.0, 1.0, 0.0, 0.0]
        weight = [w_stop_over_w_pass, 1.0, w_stop_over_w_pass]
    elif response == "bandstop":
        bands = [0.0, edges_hz["fpass1"], edges_hz["fstop1"], edges_hz["fstop2"], edges_hz["fpass2"], nyq]
        desired = [1.0, 1.0, 0.0, 0.0, 1.0, 1.0]
        weight = [1.0, w_stop_over_w_pass, 1.0]
    else:
        raise FvtoolError(f"不支持的响应类型：{response}", code="INVALID_RESPONSE", field="response")

    h = signal.firls(taps, bands=bands, desired=desired, weight=weight, fs=fs_hz)
    if not np.all(np.isfinite(h)):
        raise ValueError("FIRLS 求解产生非有限系数。")
    return np.asarray(h, dtype=np.float64)


def _resolve_window_spec(
    window_name: str,
    window_params: dict[str, Any],
    *,
    mode: str,
    astop_db: float | None,
    auto_from_astop: bool = False,
) -> tuple[Any, dict[str, Any]]:
    if window_name not in VALID_WINDOW_IDS:
        raise FvtoolError(f"不支持的窗函数：{window_name}", code="INVALID_WINDOW", field="algorithm_options.window")

    resolved: dict[str, Any] = {"window": window_name}
    if window_name == "rectangular":
        return "boxcar", resolved
    if window_name in ("hann", "hamming", "blackman", "blackmanharris"):
        return window_name, resolved

    use_auto = (mode == "B" or auto_from_astop) and (astop_db is not None)
    if window_name == "kaiser":
        beta_raw = window_params.get("beta")
        if beta_raw is not None:
            if not is_finite_number(beta_raw) or float(beta_raw) < 0.0:
                raise FvtoolError("Kaiser 窗参数 beta 必须为非负有限数。", code="INVALID_WINDOW_PARAM", field="algorithm_options.window_params.beta")
            beta = float(beta_raw)
            resolved["beta"] = beta
            resolved["beta_source"] = "user"
        elif use_auto:
            assert astop_db is not None
            beta = float(signal.kaiser_beta(astop_db))
            resolved["beta"] = beta
            resolved["beta_source"] = "kaiser_beta(Astop)"
        else:
            beta = 5.65
            resolved["beta"] = beta
            resolved["beta_source"] = "default"
        return ("kaiser", beta), resolved

    if window_name == "chebwin":
        at_raw = window_params.get("sidelobe_attenuation_db")
        if at_raw is None:
            at_raw = window_params.get("at")
        if at_raw is not None:
            at = validate_positive_finite(at_raw, "algorithm_options.window_params.sidelobe_attenuation_db", "Dolph-Chebyshev 窗旁瓣衰减")
            resolved["sidelobe_attenuation_db"] = at
            resolved["sidelobe_source"] = "user"
        elif use_auto:
            assert astop_db is not None
            at = float(max(astop_db, 20.0))
            resolved["sidelobe_attenuation_db"] = at
            resolved["sidelobe_source"] = "astop_db"
        else:
            at = 60.0
            resolved["sidelobe_attenuation_db"] = at
            resolved["sidelobe_source"] = "default"
        return ("chebwin", at), resolved

    raise FvtoolError(f"不支持的窗函数：{window_name}", code="INVALID_WINDOW", field="algorithm_options.window")


def _design_fir_window_real(
    taps: int,
    response: str,
    edges_hz: dict[str, float],
    fs_hz: float,
    *,
    win_spec: Any,
    custom_cutoff_hz: Any = None,
) -> tuple[np.ndarray, list[float]]:
    if custom_cutoff_hz is not None:
        cutoffs = [float(c) for c in (custom_cutoff_hz if isinstance(custom_cutoff_hz, (list, tuple)) else [custom_cutoff_hz])]
    elif response == "lowpass":
        cutoffs = [0.5 * (edges_hz["fpass"] + edges_hz["fstop"])]
    elif response == "highpass":
        cutoffs = [0.5 * (edges_hz["fstop"] + edges_hz["fpass"])]
    elif response == "bandpass":
        cutoffs = [0.5 * (edges_hz["fstop1"] + edges_hz["fpass1"]), 0.5 * (edges_hz["fpass2"] + edges_hz["fstop2"])]
    elif response == "bandstop":
        cutoffs = [0.5 * (edges_hz["fpass1"] + edges_hz["fstop1"]), 0.5 * (edges_hz["fstop2"] + edges_hz["fpass2"])]
    else:
        raise FvtoolError(f"不支持的响应类型：{response}", code="INVALID_RESPONSE", field="response")

    nyq = 0.5 * fs_hz
    if any(not math.isfinite(c) or c <= 0.0 or c >= nyq for c in cutoffs):
        raise FvtoolError("窗函数截止频率必须严格位于 (0, Fs/2) 之间。", code="INVALID_CUTOFF", field="algorithm_options.cutoff_hz")

    pass_zero = response  # SciPy accepts 'lowpass', 'highpass', 'bandpass', 'bandstop'
    with py_warnings.catch_warnings():
        py_warnings.simplefilter("ignore")
        h = signal.firwin(
            taps,
            cutoff=cutoffs if len(cutoffs) > 1 else cutoffs[0],
            window=win_spec,
            pass_zero=pass_zero,
            scale=True,
            fs=fs_hz,
        )
    if not np.all(np.isfinite(h)):
        raise ValueError("窗函数设计产生非有限系数。")
    return np.asarray(h, dtype=np.float64), cutoffs


def design_fir_complex_ls(
    taps: int,
    bands: list[FrequencyBand],
    fs_hz: float,
    *,
    w_stop_over_w_pass: float,
    target_delay_samples: float | None = None,
    target_passband_gain_linear: float = 1.0,
) -> tuple[np.ndarray, dict[str, Any]]:
    """Exact closed-form Hermitian-Toeplitz complex least-squares FIR solver.

    Minimizes sum_m W_m * integral_{w1}^{w2} |H(e^{jw}) - D_m(w)|^2 dw/(2*pi)
    where D_m(w) = G * exp(-j * w * tau) on passbands and 0 on stopbands.
    """
    tau = 0.5 * (taps - 1) if target_delay_samples is None else float(target_delay_samples)
    L = int(taps)
    idx = np.arange(L, dtype=np.float64)
    # Toeplitz first column lags delta = 0, 1, ..., L-1
    lags = np.arange(L, dtype=np.float64)
    q_col = np.zeros(L, dtype=np.complex128)
    rhs = np.zeros(L, dtype=np.complex128)

    for band in bands:
        w1 = 2.0 * math.pi * (band.f_start_hz / fs_hz)
        w2 = 2.0 * math.pi * (band.f_end_hz / fs_hz)
        bw = w2 - w1
        if bw <= 0.0:
            continue
        wc = 0.5 * (w1 + w2)
        wt = 1.0 if band.kind == "passband" else float(w_stop_over_w_pass)
        scale = wt * (bw / (2.0 * math.pi))
        # np.sinc(x) = sin(pi*x)/(pi*x) -> integral = (bw/2pi) * exp(j*wc*delta) * sinc(bw*delta/(2*pi))
        q_col += scale * np.exp(1j * wc * lags) * np.sinc((bw / (2.0 * math.pi)) * lags)
        if band.kind == "passband":
            d_tau = idx - tau
            rhs += (scale * target_passband_gain_linear) * np.exp(1j * wc * d_tau) * np.sinc(
                (bw / (2.0 * math.pi)) * d_tau
            )

    Q = linalg.toeplitz(q_col, np.conj(q_col))
    # Guarantee exact Hermitian symmetry
    Q = 0.5 * (Q + Q.conj().T)

    solver_note = "cholesky_hermitian"
    try:
        h = linalg.solve(Q, rhs, assume_a="pos")
    except linalg.LinAlgError:
        h, *_ = linalg.lstsq(Q, rhs)
        solver_note = "lstsq_fallback"

    if not np.all(np.isfinite(h.real)) or not np.all(np.isfinite(h.imag)):
        raise ValueError("复数最小二乘求解产生非有限系数。")

    return np.asarray(h, dtype=np.complex128), {
        "target_delay_samples": tau,
        "w_stop_over_w_pass": float(w_stop_over_w_pass),
        "solver": solver_note,
    }


# ---------------------------------------------------------------------------
# IIR kernel implementations
# ---------------------------------------------------------------------------


def _butterworth_critical_frequencies(
    proto_order: int,
    response: str,
    edges_hz: dict[str, float],
    fs_hz: float,
    apass_db: float,
) -> float | list[float]:
    """Compute exact bilinear-prewarped -3 dB cutoff frequency(ies) so passband edge hits -apass_db."""
    eps_sq = 10.0 ** (apass_db / 10.0) - 1.0
    if eps_sq <= 0.0:
        raise FvtoolError("Butterworth 通带允许损耗 Apass 必须大于 0 dB。", code="INVALID_APASS", field="targets.apass_db")
    scale = eps_sq ** (1.0 / (2.0 * proto_order))

    if response == "lowpass":
        wp = math.tan(math.pi * edges_hz["fpass"] / fs_hz)
        wc = wp / scale
        return (fs_hz / math.pi) * math.atan(wc)

    if response == "highpass":
        wp = math.tan(math.pi * edges_hz["fpass"] / fs_hz)
        wc = wp * scale
        return (fs_hz / math.pi) * math.atan(wc)

    if response in ("bandpass", "bandstop"):
        w1 = math.tan(math.pi * edges_hz["fpass1"] / fs_hz)
        w2 = math.tan(math.pi * edges_hz["fpass2"] / fs_hz)
        w0_sq = w1 * w2
        bp = w2 - w1
        bc = (bp / scale) if response == "bandpass" else (bp * scale)
        disc = math.sqrt(bc * bc + 4.0 * w0_sq)
        wc1 = 0.5 * (-bc + disc)
        wc2 = 0.5 * (bc + disc)
        return [(fs_hz / math.pi) * math.atan(wc1), (fs_hz / math.pi) * math.atan(wc2)]

    raise FvtoolError(f"不支持的响应类型：{response}", code="INVALID_RESPONSE", field="response")


def _butterworth_stopband_critical_frequencies(
    proto_order: int,
    response: str,
    edges_hz: dict[str, float],
    fs_hz: float,
    astop_db: float,
) -> float | list[float]:
    """Compute exact bilinear-prewarped -3 dB cutoff frequency(ies) so stopband edge hits -astop_db."""
    eps_sq = 10.0 ** (astop_db / 10.0) - 1.0
    if eps_sq <= 0.0:
        raise FvtoolError("Butterworth 阻带衰减 Astop 必须大于 0 dB。", code="INVALID_ASTOP", field="targets.astop_db")
    scale = eps_sq ** (1.0 / (2.0 * proto_order))

    if response == "lowpass":
        ws = math.tan(math.pi * edges_hz["fstop"] / fs_hz)
        wc = ws / scale
        return (fs_hz / math.pi) * math.atan(wc)

    if response == "highpass":
        ws = math.tan(math.pi * edges_hz["fstop"] / fs_hz)
        wc = ws * scale
        return (fs_hz / math.pi) * math.atan(wc)

    if response in ("bandpass", "bandstop"):
        w1 = math.tan(math.pi * edges_hz["fstop1"] / fs_hz)
        w2 = math.tan(math.pi * edges_hz["fstop2"] / fs_hz)
        w0_sq = w1 * w2
        bs = w2 - w1
        bc = (bs / scale) if response == "bandpass" else (bs * scale)
        disc = math.sqrt(bc * bc + 4.0 * w0_sq)
        wc1 = 0.5 * (-bc + disc)
        wc2 = 0.5 * (bc + disc)
        return [(fs_hz / math.pi) * math.atan(wc1), (fs_hz / math.pi) * math.atan(wc2)]

    raise FvtoolError(f"不支持的响应类型：{response}", code="INVALID_RESPONSE", field="response")


# ---------------------------------------------------------------------------
# MATLAB-style fixed-order constrained solvers (N,Fp,Fst,Ast & N,Fp,Fst,Ap)
# ---------------------------------------------------------------------------


def _fast_band_stats(
    flt: FilterModel,
    bands: list[FrequencyBand],
    fs_hz: float,
    *,
    n_half: int = 2049,
) -> tuple[float, float, float]:
    """Return `(worst_pb_ripple_db, worst_pb_abs_err_db, min_sb_atten_db)` on fast grid + exact edges."""
    two_sided = flt.is_complex or any(b.f_start_hz < 0.0 for b in bands)
    w_base, H_base = eval_freqz_uniform_fft(flt, n_half, two_sided=two_sided)
    f_base = w_base * fs_hz / (2.0 * math.pi)
    edge_list = sorted({val for b in bands for val in (b.f_start_hz, b.f_end_hz)})
    f_edges = np.array(edge_list, dtype=np.float64)
    H_edges = eval_freqz(flt, 2.0 * math.pi * f_edges / fs_hz)

    all_f = np.concatenate([f_base, f_edges])
    all_H = np.concatenate([H_base, H_edges])
    all_g = 20.0 * np.log10(np.maximum(np.abs(all_H), DB_EPS))

    worst_rip = 0.0
    worst_abs = 0.0
    min_att = math.inf
    eps = 1e-12 * fs_hz
    for b in bands:
        mask = (all_f >= b.f_start_hz - eps) & (all_f <= b.f_end_hz + eps)
        g = all_g[mask]
        if g.size == 0 or not np.all(np.isfinite(g)):
            return math.inf, math.inf, -math.inf
        g_max = float(np.max(g))
        g_min = float(np.min(g))
        if b.kind == "passband":
            worst_rip = max(worst_rip, g_max - g_min)
            worst_abs = max(worst_abs, abs(g_max), abs(g_min))
        else:
            min_att = min(min_att, -g_max)
    return worst_rip, worst_abs, min_att


def _solve_fir_weight_constrained(
    taps: int,
    method: str,
    geom: dict[str, Any],
    fs_hz: float,
    *,
    strategy: str,
    target_db: float,
    check_abs_gain: bool,
    grid_density: int,
    maxiter: int,
    target_delay_samples: float | None,
    candidate_hook: Callable[[int], None] | None,
) -> tuple[FilterModel, dict[str, Any], list[str]]:
    """Solve for optimal Wstop/Wpass at fixed L to satisfy Astop (sacrifice passband) or Apass (sacrifice stopband)."""
    u_min = -4.0 if method == "equiripple" else -6.0
    u_max = 5.5 if method == "equiripple" else 8.5

    def evaluate_u(u: float) -> tuple[FilterModel, dict[str, Any], float, float, float] | None:
        w = 10.0 ** u
        try:
            flt, extra = _build_fir_candidate(
                taps,
                method,
                geom,
                fs_hz,
                w_stop_over_w_pass=w,
                grid_density=grid_density,
                maxiter=maxiter,
                target_delay_samples=target_delay_samples,
                candidate_hook=candidate_hook,
            )
            rip, abs_e, att = _fast_band_stats(flt, geom["bands"], fs_hz)
            if not (math.isfinite(rip) and math.isfinite(att)):
                return None
            return flt, extra, rip, abs_e, att
        except Exception:
            return None

    # Coarse log-spaced scan to bracket the transition cleanly without assuming convergence at extreme weights
    scan_us = np.linspace(u_min, u_max, 11)
    samples: list[tuple[float, FilterModel, dict[str, Any], float, float, float]] = []
    for u in scan_us:
        res = evaluate_u(float(u))
        if res is not None:
            samples.append((float(u), *res))

    if not samples:
        raise ValueError(f"{method} 在固定抽头 L={taps} 下无法收敛。")

    notes: list[str] = []
    if strategy == "constrain_astop":
        goal = target_db + 0.06  # tiny cushion so 65537-pt independent check clears cleanly
        passing = [s for s in samples if s[5] >= goal]
        if not passing:
            # Target exceeds physical/numerical ceiling at this L: return maximum achievable Astop
            best = max(samples, key=lambda s: s[5])
            _, flt, extra, rip, _, att = best
            notes.append(
                f"固定抽头 L={taps} 下，即使最大化阻带权重牺牲通带，实测最高阻带抑制约 {att:.2f} dB（通带纹波 {rip:.2f} dB），"
                f"仍低于目标 {target_db:g} dB；建议增加抽头数 L 或改用 B 模式自动定阶。"
            )
            extra = {
                **extra,
                "fixed_order_strategy": "constrain_astop",
                "tradeoff_note": notes[-1],
                "target_reached": False,
            }
            return flt, extra, notes

        # Find tightest bracket [u_lo, u_hi] where u_hi is the smallest weight achieving >= goal
        hi_idx = next(i for i, s in enumerate(samples) if s[5] >= goal)
        if hi_idx == 0:
            best = samples[0]
            _, flt, extra, rip, _, att = best
        else:
            lo = samples[hi_idx - 1]
            hi = samples[hi_idx]
            u_lo, u_hi = lo[0], hi[0]
            best_hi = hi
            for _ in range(14):
                u_mid = 0.5 * (u_lo + u_hi)
                mid = evaluate_u(u_mid)
                if mid is None:
                    u_lo = u_mid
                    continue
                if mid[4] >= goal:
                    u_hi = u_mid
                    best_hi = (u_mid, *mid)
                    if mid[4] - target_db <= 0.12:
                        break
                else:
                    u_lo = u_mid
            _, flt, extra, rip, _, att = best_hi

        tradeoff = (
            f"固定抽头 L={taps} 保阻带 (N,Fp,Fst,Ast={target_db:g} dB)：自动求解权重 Wstop/Wpass={extra['w_stop_over_w_pass']:.4g}，"
            f"实测阻带 {att:.2f} dB，通带纹波 {rip:.3f} dB。"
        )
        extra = {
            **extra,
            "fixed_order_strategy": "constrain_astop",
            "tradeoff_note": tradeoff,
            "target_reached": True,
        }
        return flt, extra, notes

    # strategy == "constrain_apass": maximize stopband attenuation while keeping passband <= target_db
    goal = max(target_db - 0.002, target_db * 0.98)

    def pb_ok(rip: float, abs_e: float) -> bool:
        return rip <= goal and (not check_abs_gain or abs_e <= goal)

    ok_samples = [s for s in samples if pb_ok(s[3], s[4])]
    if not ok_samples:
        best = min(samples, key=lambda s: s[3])
        _, flt, extra, rip, _, att = best
        notes.append(
            f"固定抽头 L={taps} 下，即使最大化通带权重牺牲阻带，通带纹波最低约 {rip:.3f} dB（阻带 {att:.2f} dB），"
            f"仍高于目标 Apass={target_db:g} dB；建议增加抽头数 L。"
        )
        extra = {
            **extra,
            "fixed_order_strategy": "constrain_apass",
            "tradeoff_note": notes[-1],
            "target_reached": False,
        }
        return flt, extra, notes

    # Find largest u in samples where pb_ok is True
    lo_idx = max(i for i, s in enumerate(samples) if pb_ok(s[3], s[4]))
    if lo_idx == len(samples) - 1:
        best_lo = samples[lo_idx]
        _, flt, extra, rip, _, att = best_lo
    else:
        u_lo = samples[lo_idx][0]
        u_hi = samples[lo_idx + 1][0]
        best_lo = samples[lo_idx]
        for _ in range(14):
            u_mid = 0.5 * (u_lo + u_hi)
            mid = evaluate_u(u_mid)
            if mid is None:
                u_hi = u_mid
                continue
            if pb_ok(mid[2], mid[3]):
                u_lo = u_mid
                best_lo = (u_mid, *mid)
            else:
                u_hi = u_mid
        _, flt, extra, rip, _, att = best_lo

    tradeoff = (
        f"固定抽头 L={taps} 保通带 (N,Fp,Fst,Ap={target_db:g} dB)：自动求解权重 Wstop/Wpass={extra['w_stop_over_w_pass']:.4g}，"
        f"实测通带纹波 {rip:.3f} dB，阻带抑制 {att:.2f} dB。"
    )
    extra = {
        **extra,
        "fixed_order_strategy": "constrain_apass",
        "tradeoff_note": tradeoff,
        "target_reached": True,
    }
    return flt, extra, notes


def _window_cutoff_for_param(
    response: str,
    edges_hz: dict[str, float],
    fs_hz: float,
    s: float,
) -> list[float]:
    """Map scalar s in [-1, +1] to window cutoff(s): s=0 is midpoint, s>0 shifts into passband (deeper stopband), s<0 shifts into stopband (flatter passband)."""
    nyq = 0.5 * fs_hz
    eps = 1e-4 * fs_hz

    if response == "lowpass":
        fp, fs_e = edges_hz["fpass"], edges_hz["fstop"]
        mid = 0.5 * (fp + fs_e)
        if s >= 0.0:
            fc = mid - s * (mid - max(0.08 * fp, eps))
        else:
            fc = mid + (-s) * (min(0.5 * (fs_e + nyq), nyq - eps) - mid)
        return [float(np.clip(fc, eps, nyq - eps))]

    if response == "highpass":
        fs_e, fp = edges_hz["fstop"], edges_hz["fpass"]
        mid = 0.5 * (fs_e + fp)
        if s >= 0.0:
            fc = mid + s * (min(fp + 0.92 * (nyq - fp), nyq - eps) - mid)
        else:
            fc = mid - (-s) * (mid - max(0.5 * fs_e, eps))
        return [float(np.clip(fc, eps, nyq - eps))]

    if response == "bandpass":
        fs1, fp1, fp2, fs2 = edges_hz["fstop1"], edges_hz["fpass1"], edges_hz["fpass2"], edges_hz["fstop2"]
        m1, m2 = 0.5 * (fs1 + fp1), 0.5 * (fp2 + fs2)
        center = 0.5 * (fp1 + fp2)
        if s >= 0.0:
            # Narrow passband toward center -> deeper stopband
            c1 = m1 + s * (center - eps - m1)
            c2 = m2 - s * (m2 - (center + eps))
        else:
            # Widen passband toward stopband -> flatter passband
            c1 = m1 - (-s) * (m1 - max(0.5 * fs1, eps))
            c2 = m2 + (-s) * (min(0.5 * (fs2 + nyq), nyq - eps) - m2)
        c1 = float(np.clip(c1, eps, center - eps))
        c2 = float(np.clip(c2, center + eps, nyq - eps))
        return [c1, c2]

    if response == "bandstop":
        fp1, fs1, fs2, fp2 = edges_hz["fpass1"], edges_hz["fstop1"], edges_hz["fstop2"], edges_hz["fpass2"]
        m1, m2 = 0.5 * (fp1 + fs1), 0.5 * (fs2 + fp2)
        center = 0.5 * (fs1 + fs2)
        if s >= 0.0:
            # Widen stopband notch into passbands -> deeper stopband
            c1 = m1 - s * (m1 - max(0.08 * fp1, eps))
            c2 = m2 + s * (min(fp2 + 0.92 * (nyq - fp2), nyq - eps) - m2)
        else:
            # Narrow stopband notch toward center -> flatter passband
            c1 = m1 + (-s) * (center - eps - m1)
            c2 = m2 - (-s) * (m2 - (center + eps))
        c1 = float(np.clip(c1, eps, center - eps))
        c2 = float(np.clip(c2, center + eps, nyq - eps))
        return [c1, c2]

    raise FvtoolError(f"不支持的响应类型：{response}", code="INVALID_RESPONSE", field="response")


def _solve_fir_window_constrained(
    taps: int,
    geom: dict[str, Any],
    fs_hz: float,
    *,
    win_spec: Any,
    win_resolved: dict[str, Any],
    strategy: str,
    target_db: float,
    check_abs_gain: bool,
    candidate_hook: Callable[[int], None] | None,
) -> tuple[FilterModel, dict[str, Any], list[str]]:
    """Shift window cutoff inward (constrain_astop, sacrificing passband droop) or outward (constrain_apass)."""
    proto_resp = geom["prototype_response"]
    proto_edges = geom["prototype_edges_hz"]

    def eval_s(s: float) -> tuple[FilterModel, dict[str, Any], float, float, float] | None:
        cutoffs = _window_cutoff_for_param(proto_resp, proto_edges, fs_hz, s)
        try:
            flt, extra = _build_fir_candidate(
                taps,
                "window",
                geom,
                fs_hz,
                w_stop_over_w_pass=1.0,
                win_spec=win_spec,
                custom_cutoff_hz=cutoffs,
                candidate_hook=candidate_hook,
            )
            rip, abs_e, att = _fast_band_stats(flt, geom["bands"], fs_hz)
            if not (math.isfinite(rip) and math.isfinite(att)):
                return None
            return flt, extra, rip, abs_e, att
        except Exception:
            return None

    notes: list[str] = []
    if strategy == "constrain_astop":
        goal = target_db + 0.06
        # Scan from s=0 (midpoint) toward s=0.92 (shifted into passband)
        s_grid = np.linspace(0.0, 0.92, 24)
        samples = []
        for s in s_grid:
            res = eval_s(float(s))
            if res is not None:
                samples.append((float(s), *res))
        if not samples:
            raise ValueError("窗函数约束求解失败。")

        passing = [x for x in samples if x[5] >= goal]
        if not passing:
            best = max(samples, key=lambda x: x[5])
            _, flt, extra, rip, _, att = best
            notes.append(
                f"固定抽头 L={taps} 的 {win_resolved['window']} 窗已将截止点内移以压低阻带，最高阻带抑制约 {att:.2f} dB"
                f"（通带边缘滚降 {rip:.2f} dB），受该窗旁瓣上限限制仍低于 {target_db:g} dB；建议换用 Kaiser/Chebwin/等纹波或增加抽头数。"
            )
            extra = {
                **extra,
                "fixed_order_strategy": "constrain_astop",
                "tradeoff_note": notes[-1],
                "target_reached": False,
            }
            return flt, extra, notes

        hi_idx = next(i for i, x in enumerate(samples) if x[5] >= goal)
        if hi_idx == 0:
            _, flt, extra, rip, _, att = samples[0]
        else:
            s_lo = samples[hi_idx - 1][0]
            s_hi = samples[hi_idx][0]
            best_hi = samples[hi_idx]
            for _ in range(14):
                s_mid = 0.5 * (s_lo + s_hi)
                mid = eval_s(s_mid)
                if mid is None:
                    s_lo = s_mid
                    continue
                if mid[4] >= goal:
                    s_hi = s_mid
                    best_hi = (s_mid, *mid)
                    if mid[4] - target_db <= 0.12:
                        break
                else:
                    s_lo = s_mid
            _, flt, extra, rip, _, att = best_hi

        fc_str = ", ".join(f"{c / 1e6:.3f} MHz" for c in extra["cutoff_hz"])
        tradeoff = (
            f"固定抽头 L={taps} 窗函数保阻带 ({win_resolved['window']}, Ast={target_db:g} dB)：截止点调整至 {fc_str}，"
            f"实测阻带 {att:.2f} dB，通带滚降/纹波 {rip:.2f} dB。"
        )
        extra = {
            **extra,
            "fixed_order_strategy": "constrain_astop",
            "tradeoff_note": tradeoff,
            "target_reached": True,
        }
        return flt, extra, notes

    # strategy == "constrain_apass": scan from s=0 toward s=-0.92 (widening passband, sacrificing stopband)
    goal = max(target_db - 0.002, target_db * 0.98)

    def pb_ok(rip: float, abs_e: float) -> bool:
        return rip <= goal and (not check_abs_gain or abs_e <= goal)

    s_grid = np.linspace(0.0, -0.92, 24)
    samples = []
    for s in s_grid:
        res = eval_s(float(s))
        if res is not None:
            samples.append((float(s), *res))
    if not samples:
        raise ValueError("窗函数保通带求解失败。")

    ok_list = [x for x in samples if pb_ok(x[3], x[4])]
    if not ok_list:
        best = min(samples, key=lambda x: x[3])
        _, flt, extra, rip, _, att = best
        notes.append(
            f"固定抽头 L={taps} 的 {win_resolved['window']} 窗通带最低纹波约 {rip:.3f} dB（阻带 {att:.2f} dB），高于目标 Apass={target_db:g} dB。"
        )
        extra = {**extra, "fixed_order_strategy": "constrain_apass", "tradeoff_note": notes[-1], "target_reached": False}
        return flt, extra, notes

    hi_idx = next(i for i, x in enumerate(samples) if pb_ok(x[3], x[4]))
    if hi_idx == 0:
        _, flt, extra, rip, _, att = samples[0]
    else:
        s_bad = samples[hi_idx - 1][0]
        s_ok = samples[hi_idx][0]
        best_ok = samples[hi_idx]
        for _ in range(14):
            s_mid = 0.5 * (s_bad + s_ok)
            mid = eval_s(s_mid)
            if mid is not None and pb_ok(mid[2], mid[3]):
                s_ok = s_mid
                best_ok = (s_mid, *mid)
            else:
                s_bad = s_mid
        _, flt, extra, rip, _, att = best_ok

    fc_str = ", ".join(f"{c / 1e6:.3f} MHz" for c in extra["cutoff_hz"])
    tradeoff = (
        f"固定抽头 L={taps} 窗函数保通带 ({win_resolved['window']}, Ap={target_db:g} dB)：截止点调整至 {fc_str}，"
        f"实测通带纹波 {rip:.3f} dB，阻带 {att:.2f} dB。"
    )
    extra = {**extra, "fixed_order_strategy": "constrain_apass", "tradeoff_note": tradeoff, "target_reached": True}
    return flt, extra, notes


def _design_iir_prototype(
    method: str,
    proto_order: int,
    response: str,
    edges_hz: dict[str, float],
    fs_hz: float,
    *,
    apass_db: float | None,
    astop_db: float | None,
    critical_frequencies_override: Any = None,
    butter_anchor_stopband: bool = False,
) -> tuple[np.ndarray, dict[str, Any]]:
    btype = response  # 'lowpass', 'highpass', 'bandpass', 'bandstop'

    def _edge_pair(kind: str) -> float | list[float]:
        if kind == "pass":
            return edges_hz["fpass"] if response in ("lowpass", "highpass") else [edges_hz["fpass1"], edges_hz["fpass2"]]
        return edges_hz["fstop"] if response in ("lowpass", "highpass") else [edges_hz["fstop1"], edges_hz["fstop2"]]

    resolved: dict[str, Any] = {"prototype_order": proto_order}

    if critical_frequencies_override is not None:
        wn = critical_frequencies_override
        resolved["critical_frequencies_source"] = "override"
    elif method == "butterworth":
        if butter_anchor_stopband and astop_db is not None:
            wn = _butterworth_stopband_critical_frequencies(proto_order, response, edges_hz, fs_hz, astop_db)
            resolved["design_astop_db"] = astop_db
            resolved["critical_frequencies_source"] = "bilinear_prewarped_stopband_edge"
        else:
            eff_apass = apass_db if apass_db is not None else BUTTER_3DB_DB
            wn = _butterworth_critical_frequencies(proto_order, response, edges_hz, fs_hz, eff_apass)
            resolved["design_apass_db"] = eff_apass
            resolved["critical_frequencies_source"] = "bilinear_prewarped_passband_edge"
    elif method == "cheby1":
        if apass_db is None:
            raise FvtoolError("Chebyshev I 设计需要通带纹波 Apass (dB)。", code="MISSING_APASS", field="targets.apass_db")
        wn = _edge_pair("pass")
        resolved["design_apass_db"] = apass_db
    elif method == "cheby2":
        if astop_db is None:
            raise FvtoolError("Chebyshev II 设计需要阻带衰减 Astop (dB)。", code="MISSING_ASTOP", field="targets.astop_db")
        wn = _edge_pair("stop")
        resolved["design_astop_db"] = astop_db
    elif method == "elliptic":
        if apass_db is None:
            raise FvtoolError("Elliptic 设计需要通带纹波 Apass (dB)。", code="MISSING_APASS", field="targets.apass_db")
        if astop_db is None:
            raise FvtoolError("Elliptic 设计需要阻带衰减 Astop (dB)。", code="MISSING_ASTOP", field="targets.astop_db")
        wn = _edge_pair("pass")
        resolved["design_apass_db"] = apass_db
        resolved["design_astop_db"] = astop_db
    else:
        raise FvtoolError(f"不支持的 IIR 算法：{method}", code="INVALID_METHOD", field="method")

    wn_list = [float(x) for x in wn] if isinstance(wn, (list, tuple, np.ndarray)) else [float(wn)]
    nyq = 0.5 * fs_hz
    if any(not math.isfinite(x) or x <= 0.0 or x >= nyq for x in wn_list):
        raise ValueError(f"计算得到的 IIR 临界频率超出 (0, Fs/2) 范围：{wn_list}")

    wn_arg = wn_list if len(wn_list) > 1 else wn_list[0]
    resolved["critical_frequencies_hz"] = wn_list

    if method == "butterworth":
        sos = signal.butter(proto_order, Wn=wn_arg, btype=btype, output="sos", fs=fs_hz)
    elif method == "cheby1":
        assert apass_db is not None
        sos = signal.cheby1(proto_order, rp=apass_db, Wn=wn_arg, btype=btype, output="sos", fs=fs_hz)
    elif method == "cheby2":
        assert astop_db is not None
        sos = signal.cheby2(proto_order, rs=astop_db, Wn=wn_arg, btype=btype, output="sos", fs=fs_hz)
    elif method == "elliptic":
        assert apass_db is not None and astop_db is not None
        sos = signal.ellip(proto_order, rp=apass_db, rs=astop_db, Wn=wn_arg, btype=btype, output="sos", fs=fs_hz)
    else:
        raise FvtoolError(f"不支持的 IIR 算法：{method}", code="INVALID_METHOD", field="method")

    sos_norm, _, _ = validate_and_normalize_sos(sos, 1.0)
    return sos_norm, resolved


def _iir_ord_estimate(
    method: str,
    response: str,
    edges_hz: dict[str, float],
    fs_hz: float,
    apass_db: float,
    astop_db: float,
) -> tuple[int, Any]:
    if response in ("lowpass", "highpass"):
        wp: Any = edges_hz["fpass"]
        ws: Any = edges_hz["fstop"]
    else:
        wp = [edges_hz["fpass1"], edges_hz["fpass2"]]
        ws = [edges_hz["fstop1"], edges_hz["fstop2"]]

    if method == "butterworth":
        n_proto, wn = signal.buttord(wp, ws, gpass=apass_db, gstop=astop_db, fs=fs_hz)
    elif method == "cheby1":
        n_proto, wn = signal.cheb1ord(wp, ws, gpass=apass_db, gstop=astop_db, fs=fs_hz)
    elif method == "cheby2":
        n_proto, wn = signal.cheb2ord(wp, ws, gpass=apass_db, gstop=astop_db, fs=fs_hz)
    elif method == "elliptic":
        n_proto, wn = signal.ellipord(wp, ws, gpass=apass_db, gstop=astop_db, fs=fs_hz)
    else:
        raise FvtoolError(f"不支持的 IIR 算法：{method}", code="INVALID_METHOD", field="method")

    return int(n_proto), wn


# ---------------------------------------------------------------------------
# Unified Mode A & Mode B entry point
# ---------------------------------------------------------------------------


def _build_fir_candidate(
    taps: int,
    method: str,
    geom: dict[str, Any],
    fs_hz: float,
    *,
    w_stop_over_w_pass: float,
    win_spec: Any = None,
    custom_cutoff_hz: Any = None,
    grid_density: int = 32,
    maxiter: int = 50,
    target_delay_samples: float | None = None,
    candidate_hook: Callable[[int], None] | None = None,
) -> tuple[FilterModel, dict[str, Any]]:
    """Design a single FIR candidate of length `taps` (real or complex)."""
    if candidate_hook is not None:
        candidate_hook(taps)

    if geom["strategy"] == "direct_complex_ls":
        h_cplx, extra = design_fir_complex_ls(
            taps,
            geom["bands"],
            fs_hz,
            w_stop_over_w_pass=w_stop_over_w_pass,
            target_delay_samples=target_delay_samples,
        )
        flt = FilterModel(
            structure="fir",
            coefficient_type="complex",
            fs_hz=fs_hz,
            b=h_cplx,
            source="design",
            metadata={"method": "complex_ls"},
        )
        return flt, extra

    proto_resp = geom["prototype_response"]
    proto_edges = geom["prototype_edges_hz"]
    extra_params: dict[str, Any] = {}

    if method == "equiripple":
        h_real = _design_fir_equiripple_real(
            taps,
            proto_resp,
            proto_edges,
            fs_hz,
            w_stop_over_w_pass=w_stop_over_w_pass,
            grid_density=grid_density,
            maxiter=maxiter,
        )
        extra_params = {
            "w_stop_over_w_pass": float(w_stop_over_w_pass),
            "grid_density": int(grid_density),
            "maxiter": int(maxiter),
        }
    elif method == "least_squares":
        h_real = _design_fir_least_squares_real(
            taps,
            proto_resp,
            proto_edges,
            fs_hz,
            w_stop_over_w_pass=w_stop_over_w_pass,
        )
        extra_params = {"w_stop_over_w_pass": float(w_stop_over_w_pass)}
    elif method == "window":
        h_real, cutoffs = _design_fir_window_real(
            taps,
            proto_resp,
            proto_edges,
            fs_hz,
            win_spec=win_spec,
            custom_cutoff_hz=custom_cutoff_hz,
        )
        extra_params = {"cutoff_hz": cutoffs}
    else:
        raise FvtoolError(f"不支持的 FIR 算法：{method}", code="INVALID_METHOD", field="method")

    proto_flt = FilterModel(
        structure="fir",
        coefficient_type="real",
        fs_hz=fs_hz,
        b=h_real,
        source="design",
        metadata={"method": method},
    )
    if geom["strategy"] == "prototype_shift":
        shifted = shift_filter_frequency(proto_flt, geom["shift_hz"], fs_hz)
        extra_params["shift_hz"] = float(geom["shift_hz"])
        return shifted, extra_params
    return proto_flt, extra_params


def _parse_targets(targets_raw: dict[str, Any] | None, *, required_apass: bool, required_astop: bool) -> dict[str, Any]:
    raw = targets_raw or {}
    if not isinstance(raw, dict):
        raise FvtoolError("targets 必须为对象。", code="INVALID_TARGETS", field="targets")

    apass = raw.get("apass_db")
    astop = raw.get("astop_db")
    if apass is not None:
        apass = validate_positive_finite(apass, "targets.apass_db", "通带纹波 Apass")
    elif required_apass:
        raise FvtoolError("当前模式/算法要求填写通带纹波 Apass (dB)。", code="MISSING_APASS", field="targets.apass_db")

    if astop is not None:
        astop = validate_positive_finite(astop, "targets.astop_db", "阻带衰减 Astop")
    elif required_astop:
        raise FvtoolError("当前模式/算法要求填写阻带衰减 Astop (dB)。", code="MISSING_ASTOP", field="targets.astop_db")

    target_gain_db = raw.get("target_passband_gain_db", 0.0)
    if not is_finite_number(target_gain_db):
        raise FvtoolError("目标通带增益必须为有限数值。", code="INVALID_TARGET_GAIN", field="targets.target_passband_gain_db")
    target_gain_db = float(target_gain_db)

    check_abs = bool(raw.get("check_abs_passband_gain", True))
    abs_tol = raw.get("abs_passband_gain_tol_db")
    if abs_tol is not None:
        abs_tol = validate_positive_finite(abs_tol, "targets.abs_passband_gain_tol_db", "通带绝对增益偏差容限")

    return {
        "apass_db": apass,
        "astop_db": astop,
        "target_passband_gain_db": target_gain_db,
        "check_abs_passband_gain": check_abs,
        "abs_passband_gain_tol_db": abs_tol,
    }


def design_filter(
    spec: dict[str, Any],
    *,
    cancel_event: threading.Event | None = None,
    candidate_hook: Callable[[int], None] | None = None,
) -> dict[str, Any]:
    """Design a FIR or IIR floating-point filter (Mode A or Mode B) and return full verified result.

    Raises `FvtoolError` on invalid input, illegal parity, unsupported asymmetric complex bandpass,
    algorithm failure, search exhaustion, instability, or cancellation.
    """
    if not isinstance(spec, dict):
        raise FvtoolError("设计请求体必须为对象。", code="INVALID_REQUEST")

    mode = spec.get("mode", "A")
    structure = spec.get("structure")
    coefficient_type = spec.get("coefficient_type", "real")
    response = spec.get("response")
    method = spec.get("method")
    complex_band_mode = spec.get("complex_band_mode", "auto")
    algo_opts = spec.get("algorithm_options") or {}
    search_opts = spec.get("search_options") or {}

    if mode not in ("A", "B"):
        raise FvtoolError(f"不支持的设计模式：{mode}（仅支持 A 或 B）。", code="INVALID_MODE", field="mode")
    if structure not in STRUCTURES:
        raise FvtoolError(f"不支持的滤波器结构：{structure}", code="INVALID_STRUCTURE", field="structure")
    if coefficient_type not in COEFFICIENT_TYPES:
        raise FvtoolError(f"不支持的系数类型：{coefficient_type}", code="INVALID_COEFFICIENT_TYPE", field="coefficient_type")
    if response not in RESPONSES:
        raise FvtoolError(f"不支持的响应类型：{response}", code="INVALID_RESPONSE", field="response")

    if structure == "fir" and method not in FIR_METHODS:
        raise FvtoolError(f"FIR 不支持算法：{method}", code="INVALID_METHOD", field="method")
    if structure == "iir" and method not in IIR_METHODS:
        raise FvtoolError(f"IIR 不支持算法：{method}", code="INVALID_METHOD", field="method")
    if method == "complex_ls" and coefficient_type != "complex":
        raise FvtoolError(
            "复数最小二乘仅用于复系数 FIR，实系数请改用 FIR 最小二乘 (least_squares)。",
            code="METHOD_REQUIRES_COMPLEX",
            field="method",
        )

    fs_hz = validate_positive_finite(spec.get("fs_hz"), "fs_hz", "采样率 Fs")

    geom = _resolve_complex_geometry(
        structure=structure,
        coefficient_type=coefficient_type,
        response=response,
        method=method,
        edges_raw=spec.get("edges_hz") or {},
        shift_hz_raw=spec.get("shift_hz"),
        complex_band_mode=complex_band_mode,
        fs_hz=fs_hz,
    )

    fixed_strategy = str(algo_opts.get("fixed_order_strategy", "manual"))
    if fixed_strategy not in ("manual", "constrain_astop", "constrain_apass"):
        raise FvtoolError(
            f"不支持的固定阶数约束策略：{fixed_strategy}（支持 manual、constrain_astop、constrain_apass）。",
            code="INVALID_OPTION",
            field="algorithm_options.fixed_order_strategy",
        )

    # Validate targets according to mode, strategy & method
    req_apass = (
        mode == "B"
        or (mode == "A" and fixed_strategy == "constrain_apass")
        or (
            mode == "A"
            and fixed_strategy == "manual"
            and structure == "iir"
            and method in ("cheby1", "elliptic")
        )
    )
    req_astop = (
        mode == "B"
        or (mode == "A" and fixed_strategy == "constrain_astop")
        or (
            mode == "A"
            and fixed_strategy == "manual"
            and structure == "iir"
            and method in ("cheby2", "elliptic")
        )
    )
    targets = _parse_targets(spec.get("targets"), required_apass=req_apass, required_astop=req_astop)

    # Separate design inputs for IIR in Mode A if caller passes explicit design_apass_db / design_astop_db
    design_apass = (
        validate_positive_finite(algo_opts["design_apass_db"], "algorithm_options.design_apass_db", "设计通带纹波")
        if algo_opts.get("design_apass_db") is not None
        else targets["apass_db"]
    )
    design_astop = (
        validate_positive_finite(algo_opts["design_astop_db"], "algorithm_options.design_astop_db", "设计阻带衰减")
        if algo_opts.get("design_astop_db") is not None
        else targets["astop_db"]
    )

    # ------------------------------------------------------------------
    # FIR DESIGN (Mode A & Mode B)
    # ------------------------------------------------------------------
    if structure == "fir":
        parity, parity_reason = fir_parity_constraint(
            coefficient_type,
            response,
            method,
            complex_band_mode=geom["effective_complex_band_mode"],
        )

        # Common algorithm options
        grid_density = int(algo_opts.get("grid_density", 32))
        if grid_density < 8 or grid_density > 256:
            raise FvtoolError("grid_density 必须在 8 到 256 之间。", code="INVALID_OPTION", field="algorithm_options.grid_density")
        maxiter = int(algo_opts.get("maxiter", 50))
        if maxiter < 5 or maxiter > 500:
            raise FvtoolError("maxiter 必须在 5 到 500 之间。", code="INVALID_OPTION", field="algorithm_options.maxiter")

        target_delay = algo_opts.get("target_delay_samples")
        if target_delay is not None:
            if not is_finite_number(target_delay):
                raise FvtoolError("目标群时延必须为有限数值。", code="INVALID_OPTION", field="algorithm_options.target_delay_samples")
            target_delay = float(target_delay)

        win_spec = None
        win_resolved: dict[str, Any] = {}
        if method == "window":
            win_name = algo_opts.get("window", "hamming")
            win_params = algo_opts.get("window_params") or {}
            win_spec, win_resolved = _resolve_window_spec(
                win_name,
                win_params,
                mode=mode,
                astop_db=design_astop,
                auto_from_astop=(mode == "A" and fixed_strategy == "constrain_astop"),
            )

        if mode == "A":
            taps_raw = spec.get("taps")
            if isinstance(taps_raw, bool) or not isinstance(taps_raw, (int, np.integer)):
                if is_finite_number(taps_raw) and float(taps_raw).is_integer():
                    taps = int(taps_raw)
                else:
                    raise FvtoolError("抽头数 L 必须为整数。", code="INVALID_TAPS", field="taps")
            else:
                taps = int(taps_raw)
            if taps < 3:
                raise FvtoolError("FIR 抽头数 L 必须大于等于 3。", code="INVALID_TAPS", field="taps")
            if parity == "odd" and taps % 2 == 0:
                raise FvtoolError(
                    f"非法偶数抽头数 L={taps}：{parity_reason}",
                    code="ILLEGAL_EVEN_TAPS",
                    field="taps",
                    details={"taps": taps, "required_parity": "odd"},
                )

            extra_warnings: list[str] = []
            try:
                if fixed_strategy in ("constrain_astop", "constrain_apass"):
                    target_val = design_astop if fixed_strategy == "constrain_astop" else design_apass
                    assert target_val is not None
                    if method in ("equiripple", "least_squares", "complex_ls"):
                        flt, extra, extra_warnings = _solve_fir_weight_constrained(
                            taps,
                            method,
                            geom,
                            fs_hz,
                            strategy=fixed_strategy,
                            target_db=target_val,
                            check_abs_gain=targets["check_abs_passband_gain"],
                            grid_density=grid_density,
                            maxiter=maxiter,
                            target_delay_samples=target_delay,
                            candidate_hook=candidate_hook,
                        )
                    else:
                        flt, extra, extra_warnings = _solve_fir_window_constrained(
                            taps,
                            geom,
                            fs_hz,
                            win_spec=win_spec,
                            win_resolved=win_resolved,
                            strategy=fixed_strategy,
                            target_db=target_val,
                            check_abs_gain=targets["check_abs_passband_gain"],
                            candidate_hook=candidate_hook,
                        )
                else:
                    w_ratio = 1.0
                    if method in ("equiripple", "least_squares", "complex_ls"):
                        w_raw = algo_opts.get("w_stop_over_w_pass", 1.0)
                        w_ratio = validate_positive_finite(
                            w_raw, "algorithm_options.w_stop_over_w_pass", "阻带/通带权重比 Wstop/Wpass"
                        )
                    flt, extra = _build_fir_candidate(
                        taps,
                        method,
                        geom,
                        fs_hz,
                        w_stop_over_w_pass=w_ratio,
                        win_spec=win_spec,
                        custom_cutoff_hz=algo_opts.get("cutoff_hz"),
                        grid_density=grid_density,
                        maxiter=maxiter,
                        target_delay_samples=target_delay,
                        candidate_hook=candidate_hook,
                    )
                    extra = {**extra, "fixed_order_strategy": "manual"}
            except FvtoolError:
                raise
            except Exception as exc:
                raise FvtoolError(
                    f"FIR 设计算法 ({method}, L={taps}) 未收敛或数值求解失败：{exc}",
                    code="ALGORITHM_NON_CONVERGENT",
                    status_code=422,
                    details={"taps": taps, "method": method, "cause": str(exc)},
                ) from exc

            meas = measure_filter(
                flt,
                geom["bands"],
                targets,
                nominal_tw=geom["nominal_transition_widths_hz"],
            )
            resolved_params = {
                "mode": "A",
                "structure": "fir",
                "coefficient_type": coefficient_type,
                "response": response,
                "method": method,
                "fs_hz": fs_hz,
                "taps": taps,
                "order": taps - 1,
                "complex_strategy": geom["strategy"],
                "effective_complex_band_mode": geom["effective_complex_band_mode"],
                "shift_hz": geom["shift_hz"],
                "prototype_response": geom["prototype_response"],
                "prototype_edges_hz": geom["prototype_edges_hz"],
                "edges_hz": geom["edges_hz"],
                "bands": [b.to_dict() for b in geom["bands"]],
                **win_resolved,
                **extra,
            }
            return {
                "filter": flt,
                "resolved_params": resolved_params,
                "measurement": meas,
                "search_record": None,
                "warnings": [*meas["warnings"], *extra_warnings],
                "engine": engine_versions(),
            }

        # Mode B FIR auto-order search
        assert targets["apass_db"] is not None and targets["astop_db"] is not None
        min_taps = int(search_opts.get("min_taps", DEFAULT_FIR_SEARCH_RANGE["min_taps"]))
        max_taps = int(search_opts.get("max_taps", DEFAULT_FIR_SEARCH_RANGE["max_taps"]))
        if min_taps < 3 or max_taps < min_taps or max_taps > 2049:
            raise FvtoolError(
                f"FIR 搜索范围 [{min_taps}, {max_taps}] 非法（要求 3 <= min_taps <= max_taps <= 2049）。",
                code="INVALID_SEARCH_RANGE",
                field="search_options",
            )

        allowed_raw = search_opts.get("allowed_taps")
        if allowed_raw is not None:
            if not isinstance(allowed_raw, list) or not allowed_raw:
                raise FvtoolError("allowed_taps 必须为非空整数列表。", code="INVALID_SEARCH_RANGE", field="search_options.allowed_taps")
            cands = sorted({int(x) for x in allowed_raw if min_taps <= int(x) <= max_taps})
            if parity == "odd":
                cands = [L for L in cands if L % 2 == 1]
        else:
            cands = [L for L in range(min_taps, max_taps + 1) if (parity == "any" or L % 2 == 1)]

        if not cands:
            raise FvtoolError(
                "搜索范围内不存在满足奇偶性约束的合法抽头数。",
                code="EMPTY_CANDIDATE_SET",
                field="search_options",
            )

        delta_p, delta_s = compute_error_tolerances(targets["apass_db"], targets["astop_db"])
        raw_ratio = delta_p / delta_s
        if method == "equiripple":
            w_ratio = raw_ratio
            weight_rule = "delta_p / delta_s"
        elif method in ("least_squares", "complex_ls"):
            w_ratio = raw_ratio * raw_ratio
            weight_rule = "(delta_p / delta_s)^2"
        else:
            w_ratio = 1.0
            weight_rule = "none"

        evaluated: list[dict[str, Any]] = []
        skipped_non_convergent: list[dict[str, Any]] = []
        best_failed: dict[str, Any] | None = None

        for L in cands:
            if cancel_event is not None and cancel_event.is_set():
                raise FvtoolError(
                    "自动定阶搜索已由用户取消。",
                    code="CANCELLED",
                    status_code=499,
                    details={"evaluated_count": len(evaluated), "skipped_non_convergent": skipped_non_convergent},
                )

            try:
                cand_flt, extra = _build_fir_candidate(
                    L,
                    method,
                    geom,
                    fs_hz,
                    w_stop_over_w_pass=w_ratio,
                    win_spec=win_spec,
                    grid_density=grid_density,
                    maxiter=maxiter,
                    target_delay_samples=target_delay,
                    candidate_hook=candidate_hook,
                )
            except Exception as exc:
                entry = {"taps": L, "status": "non_convergent", "reason": str(exc)}
                skipped_non_convergent.append(entry)
                evaluated.append(entry)
                continue

            # Mathematically lossless coarse screen
            coarse_ok, coarse_metrics = coarse_screen_fir(
                cand_flt,
                geom["bands"],
                apass_db=targets["apass_db"],
                astop_db=targets["astop_db"],
                target_gain_db=targets["target_passband_gain_db"],
                check_abs_gain=targets["check_abs_passband_gain"],
                abs_gain_tol_db=targets["abs_passband_gain_tol_db"],
            )
            if not coarse_ok:
                rec = {"taps": L, "status": "rejected_coarse", **coarse_metrics}
                evaluated.append(rec)
                # Track best candidate for helpful diagnostics if range exhausted
                best_failed = rec
                continue

            # Full independent verification
            meas = measure_filter(
                cand_flt,
                geom["bands"],
                targets,
                nominal_tw=geom["nominal_transition_widths_hz"],
            )
            if meas["verdict"] == "pass":
                minimality_confirmed = len(skipped_non_convergent) == 0
                warnings_list = list(meas["warnings"])
                if not minimality_confirmed:
                    warnings_list.append(
                        f"在 L={L} 之前存在 {len(skipped_non_convergent)} 个未收敛候选抽头数并已跳过，当前结果的最小性未确认。"
                    )
                evaluated.append(
                    {
                        "taps": L,
                        "status": "passed",
                        "ripple_db": meas["summary"]["worst_passband_ripple_db"],
                        "astop_db": meas["summary"]["min_stopband_attenuation_db"],
                    }
                )
                search_record = {
                    "scope_statement": "在所选算法、参数规则及搜索范围内首个通过独立复验的合法抽头数（不宣称跨算法全局最优）。",
                    "search_range": {"min_taps": min_taps, "max_taps": max_taps, "parity": parity},
                    "allowed_taps_custom": allowed_raw is not None,
                    "candidate_count": len(cands),
                    "evaluated_count": len(evaluated),
                    "selected_taps": L,
                    "selected_order": L - 1,
                    "minimality_confirmed": minimality_confirmed,
                    "skipped_non_convergent": skipped_non_convergent,
                    "weight_rule": weight_rule,
                    "delta_p": delta_p,
                    "delta_s": delta_s,
                    "w_stop_over_w_pass": w_ratio,
                    "trace": evaluated,
                }
                resolved_params = {
                    "mode": "B",
                    "structure": "fir",
                    "coefficient_type": coefficient_type,
                    "response": response,
                    "method": method,
                    "fs_hz": fs_hz,
                    "taps": L,
                    "order": L - 1,
                    "complex_strategy": geom["strategy"],
                    "effective_complex_band_mode": geom["effective_complex_band_mode"],
                    "shift_hz": geom["shift_hz"],
                    "prototype_response": geom["prototype_response"],
                    "prototype_edges_hz": geom["prototype_edges_hz"],
                    "edges_hz": geom["edges_hz"],
                    "bands": [b.to_dict() for b in geom["bands"]],
                    "weight_rule": weight_rule,
                    **win_resolved,
                    **extra,
                }
                return {
                    "filter": cand_flt,
                    "resolved_params": resolved_params,
                    "measurement": meas,
                    "search_record": search_record,
                    "warnings": warnings_list,
                    "engine": engine_versions(),
                }

            rec = {
                "taps": L,
                "status": "rejected_fine",
                "verdict": meas["verdict"],
                "ripple_db": meas["summary"]["worst_passband_ripple_db"],
                "astop_db": meas["summary"]["min_stopband_attenuation_db"],
            }
            evaluated.append(rec)
            best_failed = rec

        # Exhausted search range without solution
        suggestions = [
            f"提高最大搜索抽头数上限（当前 max_taps={max_taps}）",
            "加宽过渡带宽度或放宽 Apass / Astop 指标",
        ]
        if method == "window":
            suggestions.append("当前窗函数旁瓣可能无法达到目标阻带衰减，可尝试 Kaiser、Dolph-Chebyshev 或切换为等纹波 (equiripple)")
        elif method != "equiripple" and coefficient_type == "real":
            suggestions.append("可尝试切换为等纹波 (equiripple) 算法以减小抽头数")

        raise FvtoolError(
            f"在抽头范围 [{min_taps}, {max_taps}] 内未找到满足指标（Apass≤{targets['apass_db']:g} dB，Astop≥{targets['astop_db']:g} dB）的合法 {method} FIR 解。",
            code="NO_SOLUTION_IN_RANGE",
            status_code=422,
            details={
                "search_range": {"min_taps": min_taps, "max_taps": max_taps, "parity": parity},
                "evaluated_count": len(evaluated),
                "skipped_non_convergent": skipped_non_convergent,
                "last_candidate": best_failed,
                "suggestions": suggestions,
            },
        )

    # ------------------------------------------------------------------
    # IIR DESIGN (Mode A & Mode B)
    # ------------------------------------------------------------------
    proto_resp = geom["prototype_response"]
    proto_edges = geom["prototype_edges_hz"]
    order_parity, min_total_order, order_reason = iir_order_constraint(
        response,
        complex_band_mode=geom["effective_complex_band_mode"],
        coefficient_type=coefficient_type,
    )
    order_mult = 2 if proto_resp in ("bandpass", "bandstop") else 1

    if mode == "A":
        ord_raw = spec.get("total_order")
        if isinstance(ord_raw, bool) or not isinstance(ord_raw, (int, np.integer)):
            if is_finite_number(ord_raw) and float(ord_raw).is_integer():
                total_order = int(ord_raw)
            else:
                raise FvtoolError("IIR 总阶数必须为整数。", code="INVALID_ORDER", field="total_order")
        else:
            total_order = int(ord_raw)
        if total_order < min_total_order:
            raise FvtoolError(
                f"IIR 总阶数必须大于等于 {min_total_order}。",
                code="INVALID_ORDER",
                field="total_order",
            )
        if order_parity == "even" and total_order % 2 != 0:
            raise FvtoolError(
                f"非法奇数总阶数 N={total_order}：{order_reason}",
                code="ILLEGAL_ODD_IIR_ORDER",
                field="total_order",
                details={"total_order": total_order, "required_parity": "even"},
            )
        proto_order = total_order // order_mult

        extra_warnings = []
        try:
            if fixed_strategy == "constrain_astop" and algo_opts.get("critical_frequencies_hz") is None:
                assert design_astop is not None
                if method == "butterworth":
                    sos_proto, extra = _design_iir_prototype(
                        "butterworth",
                        proto_order,
                        proto_resp,
                        proto_edges,
                        fs_hz,
                        apass_db=design_apass,
                        astop_db=design_astop,
                        butter_anchor_stopband=True,
                    )
                    extra["fixed_order_strategy"] = "constrain_astop"
                    extra["tradeoff_note"] = (
                        f"固定 {total_order} 阶 Butterworth 保阻带：临界频率由阻带边缘 (Astop={design_astop:g} dB) 双线性预畸变求得。"
                    )
                elif method == "cheby2":
                    sos_proto, extra = _design_iir_prototype(
                        "cheby2",
                        proto_order,
                        proto_resp,
                        proto_edges,
                        fs_hz,
                        apass_db=design_apass,
                        astop_db=design_astop,
                    )
                    extra["fixed_order_strategy"] = "constrain_astop"
                    extra["tradeoff_note"] = f"固定 {total_order} 阶 Chebyshev II 按阻带边缘直接满足 Astop={design_astop:g} dB。"
                else:
                    # cheby1 or elliptic: solve passband ripple rp in [min_rp, 20 dB] so stopband reaches design_astop
                    rp_start = design_apass if (method == "elliptic" and design_apass is not None) else 0.01

                    def build_iir_rp(rp_val: float) -> tuple[np.ndarray, dict[str, Any], float, float]:
                        sp, ex = _design_iir_prototype(
                            method,
                            proto_order,
                            proto_resp,
                            proto_edges,
                            fs_hz,
                            apass_db=rp_val,
                            astop_db=design_astop,
                        )
                        pf = FilterModel(structure="iir", coefficient_type="real", fs_hz=fs_hz, sos=sp, gain=1.0 + 0.0j)
                        cf = shift_filter_frequency(pf, geom["shift_hz"], fs_hz) if geom["strategy"] == "prototype_shift" else pf
                        rip_m, _, att_m = _fast_band_stats(cf, geom["bands"], fs_hz)
                        return sp, ex, rip_m, att_m

                    rp_grid = np.geomspace(max(1e-3, min(rp_start, 0.05)), 18.0, 12)
                    cands_iir = []
                    for rv in rp_grid:
                        try:
                            cands_iir.append((float(rv), *build_iir_rp(float(rv))))
                        except Exception:
                            continue
                    if not cands_iir:
                        raise ValueError("IIR 保阻带求解失败。")
                    goal_att = design_astop + 0.02
                    ok_iir = [c for c in cands_iir if c[4] >= goal_att]
                    if not ok_iir:
                        best_c = max(cands_iir, key=lambda c: c[4])
                        _, sos_proto, extra, rip_m, att_m = best_c
                        extra_warnings.append(
                            f"固定 {total_order} 阶 {method} 即使放宽通带纹波至 {rip_m:.2f} dB，阻带最高约 {att_m:.2f} dB（低于 {design_astop:g} dB）。"
                        )
                    else:
                        hi_i = next(i for i, c in enumerate(cands_iir) if c[4] >= goal_att)
                        if hi_i == 0:
                            _, sos_proto, extra, rip_m, att_m = cands_iir[0]
                        else:
                            r_lo, r_hi = cands_iir[hi_i - 1][0], cands_iir[hi_i][0]
                            best_hi = cands_iir[hi_i]
                            for _ in range(14):
                                r_mid = math.sqrt(r_lo * r_hi)
                                try:
                                    sp, ex, rm, am = build_iir_rp(r_mid)
                                    if am >= goal_att:
                                        r_hi = r_mid
                                        best_hi = (r_mid, sp, ex, rm, am)
                                    else:
                                        r_lo = r_mid
                                except Exception:
                                    r_lo = r_mid
                            _, sos_proto, extra, rip_m, att_m = best_hi
                    extra["fixed_order_strategy"] = "constrain_astop"
                    extra["tradeoff_note"] = (
                        f"固定 {total_order} 阶 {method} 保阻带 (Ast={design_astop:g} dB)：自动求解通带纹波 rp={extra.get('design_apass_db', 0):.3f} dB，"
                        f"实测阻带 {att_m:.2f} dB。"
                    )
            else:
                sos_proto, extra = _design_iir_prototype(
                    method,
                    proto_order,
                    proto_resp,
                    proto_edges,
                    fs_hz,
                    apass_db=design_apass,
                    astop_db=design_astop,
                    critical_frequencies_override=algo_opts.get("critical_frequencies_hz"),
                )
                extra["fixed_order_strategy"] = fixed_strategy
        except FvtoolError:
            raise
        except Exception as exc:
            raise FvtoolError(
                f"IIR 设计 ({method}, N={total_order}) 数值求解失败：{exc}",
                code="ALGORITHM_NON_CONVERGENT",
                status_code=422,
                details={"total_order": total_order, "method": method, "cause": str(exc)},
            ) from exc

        proto_flt = FilterModel(
            structure="iir",
            coefficient_type="real",
            fs_hz=fs_hz,
            sos=sos_proto,
            gain=1.0 + 0.0j,
            source="design",
            metadata={"method": method},
        )
        flt = (
            shift_filter_frequency(proto_flt, geom["shift_hz"], fs_hz)
            if geom["strategy"] == "prototype_shift"
            else proto_flt
        )
        actual_order = effective_filter_order(flt)
        meas = measure_filter(
            flt,
            geom["bands"],
            targets,
            nominal_tw=geom["nominal_transition_widths_hz"],
        )
        resolved_params = {
            "mode": "A",
            "structure": "iir",
            "coefficient_type": coefficient_type,
            "response": response,
            "method": method,
            "fs_hz": fs_hz,
            "total_order": actual_order,
            "requested_total_order": total_order,
            "prototype_order": proto_order,
            "sos_sections": int(flt.sos.shape[0]) if flt.sos is not None else 0,
            "complex_strategy": geom["strategy"],
            "effective_complex_band_mode": geom["effective_complex_band_mode"],
            "shift_hz": geom["shift_hz"],
            "prototype_response": proto_resp,
            "prototype_edges_hz": proto_edges,
            "edges_hz": geom["edges_hz"],
            "bands": [b.to_dict() for b in geom["bands"]],
            **extra,
        }
        return {
            "filter": flt,
            "resolved_params": resolved_params,
            "measurement": meas,
            "search_record": None,
            "warnings": [*meas["warnings"], *extra_warnings],
            "engine": engine_versions(),
        }

    # Mode B IIR auto-order
    assert targets["apass_db"] is not None and targets["astop_db"] is not None
    max_total_order = int(search_opts.get("max_order", DEFAULT_IIR_SEARCH_RANGE["max_order"]))
    min_order_opt = int(search_opts.get("min_order", min_total_order))
    if max_total_order < min_total_order or max_total_order > 128:
        raise FvtoolError(
            f"IIR 最大阶数上限 {max_total_order} 非法（要求 {min_total_order} <= max_order <= 128）。",
            code="INVALID_SEARCH_RANGE",
            field="search_options.max_order",
        )

    try:
        est_proto_order, est_wn = _iir_ord_estimate(
            method, proto_resp, proto_edges, fs_hz, targets["apass_db"], targets["astop_db"]
        )
    except Exception as exc:
        raise FvtoolError(
            f"IIR 自动定阶估算失败：{exc}",
            code="ALGORITHM_NON_CONVERGENT",
            status_code=422,
            details={"method": method, "cause": str(exc)},
        ) from exc

    start_proto = max(est_proto_order, math.ceil(min_order_opt / order_mult))
    max_proto = max_total_order // order_mult

    if start_proto > max_proto:
        raise FvtoolError(
            f"所选 {method} IIR 估算所需总阶数 {start_proto * order_mult} 超过上限 {max_total_order}。",
            code="NO_SOLUTION_IN_RANGE",
            status_code=422,
            details={
                "estimated_prototype_order": est_proto_order,
                "estimated_total_order": est_proto_order * order_mult,
                "max_total_order": max_total_order,
                "suggestions": [
                    f"将最大总阶数上限提高至至少 {start_proto * order_mult}",
                    "切换为更陡峭的 Elliptic 或 Chebyshev I/II 滤波器",
                    "加宽过渡带或放宽指标",
                ],
            },
        )

    trace: list[dict[str, Any]] = []
    skipped_non_convergent = []

    for proto_order in range(start_proto, max_proto + 1):
        if cancel_event is not None and cancel_event.is_set():
            raise FvtoolError("自动定阶已取消。", code="CANCELLED", status_code=499)

        tot_ord = proto_order * order_mult
        wn_use = est_wn if proto_order == est_proto_order else None
        try:
            sos_proto, extra = _design_iir_prototype(
                method,
                proto_order,
                proto_resp,
                proto_edges,
                fs_hz,
                apass_db=targets["apass_db"],
                astop_db=targets["astop_db"],
                critical_frequencies_override=wn_use,
            )
            proto_flt = FilterModel(
                structure="iir",
                coefficient_type="real",
                fs_hz=fs_hz,
                sos=sos_proto,
                gain=1.0 + 0.0j,
                source="design",
                metadata={"method": method},
            )
            cand_flt = (
                shift_filter_frequency(proto_flt, geom["shift_hz"], fs_hz)
                if geom["strategy"] == "prototype_shift"
                else proto_flt
            )
        except Exception as exc:
            entry = {"total_order": tot_ord, "prototype_order": proto_order, "status": "non_convergent", "reason": str(exc)}
            skipped_non_convergent.append(entry)
            trace.append(entry)
            continue

        zp = extract_zeros_poles(cand_flt)
        if not zp["is_stable"]:
            trace.append(
                {
                    "total_order": tot_ord,
                    "prototype_order": proto_order,
                    "status": "unstable",
                    "max_pole_radius": zp["max_pole_radius"],
                }
            )
            continue

        meas = measure_filter(
            cand_flt,
            geom["bands"],
            targets,
            nominal_tw=geom["nominal_transition_widths_hz"],
        )
        if meas["verdict"] == "pass":
            actual_order = effective_filter_order(cand_flt)
            trace.append(
                {
                    "total_order": actual_order,
                    "prototype_order": proto_order,
                    "status": "passed",
                    "max_pole_radius": zp["max_pole_radius"],
                    "ripple_db": meas["summary"]["worst_passband_ripple_db"],
                    "astop_db": meas["summary"]["min_stopband_attenuation_db"],
                }
            )
            minimality_confirmed = len(skipped_non_convergent) == 0
            warnings_list = list(meas["warnings"])
            if not minimality_confirmed:
                warnings_list.append("更低阶候选出现数值异常并已跳过，最小阶数未确认。")

            search_record = {
                "scope_statement": "基于对应 IIR 定阶函数估算并经独立 SOS 复验与单位圆稳定性检查后通过的首个总阶数。",
                "ord_estimator": {"butterworth": "buttord", "cheby1": "cheb1ord", "cheby2": "cheb2ord", "elliptic": "ellipord"}[method],
                "estimated_prototype_order": est_proto_order,
                "estimated_total_order": est_proto_order * order_mult,
                "search_range": {"min_order": min_order_opt, "max_order": max_total_order, "order_parity": order_parity},
                "selected_prototype_order": proto_order,
                "selected_total_order": actual_order,
                "minimality_confirmed": minimality_confirmed,
                "skipped_non_convergent": skipped_non_convergent,
                "trace": trace,
            }
            resolved_params = {
                "mode": "B",
                "structure": "iir",
                "coefficient_type": coefficient_type,
                "response": response,
                "method": method,
                "fs_hz": fs_hz,
                "total_order": actual_order,
                "prototype_order": proto_order,
                "sos_sections": int(cand_flt.sos.shape[0]) if cand_flt.sos is not None else 0,
                "complex_strategy": geom["strategy"],
                "effective_complex_band_mode": geom["effective_complex_band_mode"],
                "shift_hz": geom["shift_hz"],
                "prototype_response": proto_resp,
                "prototype_edges_hz": proto_edges,
                "edges_hz": geom["edges_hz"],
                "bands": [b.to_dict() for b in geom["bands"]],
                **extra,
            }
            return {
                "filter": cand_flt,
                "resolved_params": resolved_params,
                "measurement": meas,
                "search_record": search_record,
                "warnings": warnings_list,
                "engine": engine_versions(),
            }

        trace.append(
            {
                "total_order": tot_ord,
                "prototype_order": proto_order,
                "status": "verification_failed",
                "verdict": meas["verdict"],
                "ripple_db": meas["summary"]["worst_passband_ripple_db"],
                "astop_db": meas["summary"]["min_stopband_attenuation_db"],
            }
        )

    raise FvtoolError(
        f"IIR ({method}) 在总阶数上限 {max_total_order} 内未能通过独立 SOS 复验与稳定性检查。",
        code="VERIFICATION_FAILED",
        status_code=422,
        details={
            "estimated_total_order": est_proto_order * order_mult,
            "max_total_order": max_total_order,
            "trace": trace,
            "suggestions": [
                "检查过渡带是否过窄导致高阶极点数值不稳定",
                "尝试提高阶数上限或切换为 Elliptic / FIR",
            ],
        },
    )
