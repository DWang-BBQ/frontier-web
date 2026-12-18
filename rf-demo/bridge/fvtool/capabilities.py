"""Capability catalog, parameter visibility, parity rules, and disabled reasons."""
from __future__ import annotations

from typing import Any

from .schema import ENGINE_VERSION, SCHEMA_VERSION, FvtoolError

STRUCTURES = ("fir", "iir")
COEFFICIENT_TYPES = ("real", "complex")
RESPONSES = ("lowpass", "highpass", "bandpass", "bandstop")
FIR_METHODS = ("equiripple", "least_squares", "window", "complex_ls")
IIR_METHODS = ("butterworth", "cheby1", "cheby2", "elliptic")
ALL_METHODS = FIR_METHODS + IIR_METHODS

WINDOWS: tuple[dict[str, Any], ...] = (
    {"id": "rectangular", "label": "矩形窗 (Rectangular)", "params": []},
    {"id": "hann", "label": "Hann 窗", "params": []},
    {"id": "hamming", "label": "Hamming 窗", "params": []},
    {"id": "blackman", "label": "Blackman 窗", "params": []},
    {"id": "blackmanharris", "label": "Blackman-Harris 窗", "params": []},
    {
        "id": "kaiser",
        "label": "Kaiser 窗",
        "params": [
            {
                "name": "beta",
                "label": "Kaiser β",
                "type": "number",
                "min": 0.0,
                "max": 30.0,
                "default": 5.65,
                "mode_b_auto_rule": "未显式指定时按 kaiser_beta(Astop) 计算并记录",
            }
        ],
    },
    {
        "id": "chebwin",
        "label": "Dolph-Chebyshev 窗",
        "params": [
            {
                "name": "sidelobe_attenuation_db",
                "label": "窗旁瓣衰减 (dB)",
                "type": "number",
                "min": 20.0,
                "max": 200.0,
                "default": 60.0,
                "note": "窗旁瓣衰减与最终滤波器阻带衰减分列显示",
                "mode_b_auto_rule": "未显式指定时默认按 Astop 设定并记录",
            }
        ],
    },
)

EDGE_DEFINITIONS: dict[str, list[dict[str, str]]] = {
    "lowpass": [
        {"key": "fpass", "label": "通带截止频率 (Fpass)", "short": "Fpass"},
        {"key": "fstop", "label": "阻带起始频率 (Fstop)", "short": "Fstop"},
    ],
    "highpass": [
        {"key": "fstop", "label": "阻带截止频率 (Fstop)", "short": "Fstop"},
        {"key": "fpass", "label": "通带起始频率 (Fpass)", "short": "Fpass"},
    ],
    "bandpass": [
        {"key": "fstop1", "label": "下阻带截止频率 (Fstop1)", "short": "Fstop1"},
        {"key": "fpass1", "label": "下通带边缘频率 (Fpass1)", "short": "Fpass1"},
        {"key": "fpass2", "label": "上通带边缘频率 (Fpass2)", "short": "Fpass2"},
        {"key": "fstop2", "label": "上阻带起始频率 (Fstop2)", "short": "Fstop2"},
    ],
    "bandstop": [
        {"key": "fpass1", "label": "下通带截止频率 (Fpass1)", "short": "Fpass1"},
        {"key": "fstop1", "label": "下阻带边缘频率 (Fstop1)", "short": "Fstop1"},
        {"key": "fstop2", "label": "上阻带边缘频率 (Fstop2)", "short": "Fstop2"},
        {"key": "fpass2", "label": "上通带起始频率 (Fpass2)", "short": "Fpass2"},
    ],
}

METHOD_LABELS: dict[str, str] = {
    "equiripple": "等纹波 (Remez / Parks-McClellan)",
    "least_squares": "最小二乘 (FIRLS)",
    "window": "窗函数法 (Window)",
    "complex_ls": "复数最小二乘 (Complex LS)",
    "butterworth": "Butterworth",
    "cheby1": "Chebyshev I",
    "cheby2": "Chebyshev II",
    "elliptic": "Elliptic (Cauer)",
}

DEFAULT_FIR_SEARCH_RANGE = {"min_taps": 3, "max_taps": 257}
DEFAULT_IIR_SEARCH_RANGE = {"min_order": 1, "max_order": 32}


def fir_parity_constraint(
    coefficient_type: str,
    response: str,
    method: str,
    *,
    complex_band_mode: str = "auto",
) -> tuple[str, str | None]:
    """Return `(parity, reason)` where parity is `'odd'` or `'any'`."""
    if method == "complex_ls":
        return "any", None
    if method == "least_squares":
        return "odd", "SciPy FIRLS 实现仅支持奇数抽头数。"
    # For complex absolute bandpass via prototype shift, prototype is lowpass -> any parity is legal
    effective_proto_response = (
        "lowpass"
        if coefficient_type == "complex" and response == "bandpass" and complex_band_mode in ("auto", "absolute_bandpass")
        else response
    )
    if effective_proto_response in ("highpass", "bandstop"):
        return (
            "odd",
            "对称偶长度实原型 FIR 在奈奎斯特频率处存在固有零点，高通与带阻设计须使用奇数抽头。",
        )
    return "any", None


def iir_order_constraint(response: str, *, complex_band_mode: str = "auto", coefficient_type: str = "real") -> tuple[str, int, str | None]:
    """Return `(parity, min_order, reason)` for total IIR order."""
    effective_proto_response = (
        "lowpass"
        if coefficient_type == "complex" and response == "bandpass" and complex_band_mode in ("auto", "absolute_bandpass")
        else response
    )
    if effective_proto_response in ("bandpass", "bandstop"):
        return (
            "even",
            2,
            "带通与带阻 IIR 由实原型变换生成，实际总阶数必须为偶数（原型阶数为总阶数的一半）。",
        )
    return "any", 1, None


def _method_entry(structure: str, coefficient_type: str, response: str, method: str) -> dict[str, Any]:
    enabled = True
    disabled_reason: str | None = None

    if structure == "fir" and method not in FIR_METHODS:
        enabled = False
        disabled_reason = "该算法仅适用于 IIR 结构。"
    elif structure == "iir" and method not in IIR_METHODS:
        enabled = False
        disabled_reason = "该算法仅适用于 FIR 结构。"
    elif method == "complex_ls" and coefficient_type != "complex":
        enabled = False
        disabled_reason = "复数最小二乘仅用于复系数 FIR，实系数请选用最小二乘 (FIRLS)。"

    entry: dict[str, Any] = {
        "id": method,
        "label": METHOD_LABELS[method],
        "structure": "fir" if method in FIR_METHODS else "iir",
        "enabled": enabled,
        "disabled_reason": disabled_reason,
    }

    if not enabled:
        return entry

    if structure == "fir":
        parity, parity_reason = fir_parity_constraint(coefficient_type, response, method)
        entry["parity"] = parity
        entry["parity_reason"] = parity_reason
        entry["min_taps"] = 3
        entry["default_search_range"] = dict(DEFAULT_FIR_SEARCH_RANGE)
        entry["supports_asymmetric_complex_bandpass"] = method == "complex_ls"
        entry["complex_strategy"] = "direct_complex_integral" if method == "complex_ls" else "prototype_shift"
        entry["mode_a_design_inputs"] = ["taps", "edges_hz"]
        entry["mode_a_acceptance_targets"] = ["apass_db", "astop_db"]
        if method in ("equiripple", "least_squares", "complex_ls"):
            entry["mode_a_design_inputs"].append("w_stop_over_w_pass")
        if method == "window":
            entry["mode_a_design_inputs"].extend(["window", "window_params"])
            entry["windows"] = list(WINDOWS)
        if method == "complex_ls":
            entry["mode_a_design_inputs"].append("target_delay_samples")
        entry["mode_b_required_targets"] = ["apass_db", "astop_db"]
    else:
        order_parity, min_order, order_reason = iir_order_constraint(response, coefficient_type=coefficient_type)
        entry["order_parity"] = order_parity
        entry["order_parity_reason"] = order_reason
        entry["min_total_order"] = min_order
        entry["default_search_range"] = {
            "min_order": min_order,
            "max_order": DEFAULT_IIR_SEARCH_RANGE["max_order"],
        }
        entry["supports_asymmetric_complex_bandpass"] = False
        entry["complex_strategy"] = "prototype_shift"
        if method == "butterworth":
            entry["mode_a_design_inputs"] = ["total_order", "passband_edges_hz", "apass_db"]
            entry["mode_a_acceptance_targets"] = ["apass_db", "astop_db"]
            entry["apass_role_mode_a"] = "design_input_optional_default_3db"
            entry["astop_role_mode_a"] = "acceptance_target"
        elif method == "cheby1":
            entry["mode_a_design_inputs"] = ["total_order", "passband_edges_hz", "apass_db"]
            entry["mode_a_acceptance_targets"] = ["apass_db", "astop_db"]
            entry["apass_role_mode_a"] = "design_input_required"
            entry["astop_role_mode_a"] = "acceptance_target"
        elif method == "cheby2":
            entry["mode_a_design_inputs"] = ["total_order", "stopband_edges_hz", "astop_db"]
            entry["mode_a_acceptance_targets"] = ["apass_db", "astop_db"]
            entry["apass_role_mode_a"] = "acceptance_target"
            entry["astop_role_mode_a"] = "design_input_required"
        elif method == "elliptic":
            entry["mode_a_design_inputs"] = ["total_order", "passband_edges_hz", "apass_db", "astop_db"]
            entry["mode_a_acceptance_targets"] = ["apass_db", "astop_db"]
            entry["apass_role_mode_a"] = "design_input_required"
            entry["astop_role_mode_a"] = "design_input_required"
        entry["mode_b_required_targets"] = ["apass_db", "astop_db"]

    return entry


def get_capabilities(
    structure: str = "fir",
    coefficient_type: str = "real",
    response: str = "lowpass",
) -> dict[str, Any]:
    """Return full capability descriptor for the selected structure/coefficient/response."""
    if structure not in STRUCTURES:
        raise FvtoolError(f"不支持的滤波器结构：{structure}", code="INVALID_STRUCTURE", field="structure")
    if coefficient_type not in COEFFICIENT_TYPES:
        raise FvtoolError(f"不支持的系数类型：{coefficient_type}", code="INVALID_COEFFICIENT_TYPE", field="coefficient_type")
    if response not in RESPONSES:
        raise FvtoolError(f"不支持的响应类型：{response}", code="INVALID_RESPONSE", field="response")

    methods = [
        _method_entry(structure, coefficient_type, response, m)
        for m in (FIR_METHODS if structure == "fir" else IIR_METHODS)
    ]

    complex_options: dict[str, Any] = {
        "enabled": coefficient_type == "complex",
        "default_frequency_range": "centered" if coefficient_type == "complex" else "single_sided",
        "supports_prototype_shift": coefficient_type == "complex",
        "supports_absolute_bandpass": coefficient_type == "complex" and response == "bandpass",
        "supports_asymmetric_absolute_bandpass": coefficient_type == "complex" and structure == "fir",
        "asymmetric_note": (
            "非对称复带通仅支持复数最小二乘 (complex_ls)；其余方法仅支持对称原型频移，不会自动平均左右过渡带。"
            if coefficient_type == "complex"
            else None
        ),
    }

    return {
        "schema_version": SCHEMA_VERSION,
        "engine_version": ENGINE_VERSION,
        "query": {
            "structure": structure,
            "coefficient_type": coefficient_type,
            "response": response,
        },
        "structures": [
            {"id": "fir", "label": "FIR", "mode_a_label": "固定抽头数 (L)"},
            {"id": "iir", "label": "IIR (SOS)", "mode_a_label": "固定总阶数 (N)"},
        ],
        "coefficient_types": [
            {"id": "real", "label": "实系数 (Real)", "default_axis": "single_sided"},
            {"id": "complex", "label": "复系数 (Complex)", "default_axis": "centered"},
        ],
        "responses": [
            {"id": "lowpass", "label": "低通 (Lowpass)"},
            {"id": "highpass", "label": "高通 (Highpass)"},
            {"id": "bandpass", "label": "带通 (Bandpass)"},
            {"id": "bandstop", "label": "带阻 (Bandstop)"},
        ],
        "frequency_units": ["Hz", "kHz", "MHz", "GHz"],
        "normalized_axis_unit": "×π rad/sample",
        "edges": EDGE_DEFINITIONS[response],
        "methods": methods,
        "windows": list(WINDOWS),
        "complex_options": complex_options,
        "analysis_views": [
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
        ],
        "defaults": {
            "display_points": 2048,
            "verification_half_axis_points": 65537,
            "fir_search_range": dict(DEFAULT_FIR_SEARCH_RANGE),
            "iir_search_range": dict(DEFAULT_IIR_SEARCH_RANGE),
            "target_passband_gain_db": 0.0,
            "check_abs_passband_gain": True,
        },
    }
