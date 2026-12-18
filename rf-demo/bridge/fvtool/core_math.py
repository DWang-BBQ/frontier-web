"""Core double-precision DSP math: frequency response, analytic delays, roots, SOS algebra, and complex band wrapping."""
from __future__ import annotations

import math
from typing import Any

import numpy as np
from scipy import signal

from .schema import FilterModel, FrequencyBand, FvtoolError, is_finite_number

ZERO_TOL_REL = 1e-13
STABILITY_EPS = 1e-12
RESPONSE_ZERO_REL = 1e-10
DB_EPS = 1e-300


def poly_degree(coeffs: np.ndarray, rel_tol: float = ZERO_TOL_REL) -> int:
    """Highest power index k of z^-k with non-negligible magnitude."""
    arr = np.asarray(coeffs)
    if arr.size == 0:
        return 0
    mags = np.abs(arr)
    peak = float(np.max(mags))
    if peak == 0.0 or not math.isfinite(peak):
        return 0
    thresh = peak * rel_tol
    nz = np.flatnonzero(mags > thresh)
    return int(nz[-1]) if nz.size > 0 else 0


def validate_and_normalize_sos(
    sos: np.ndarray,
    gain: complex = 1.0 + 0.0j,
    *,
    force_complex: bool = False,
) -> tuple[np.ndarray, complex, str]:
    """Validate SOS array (K, 6), reject a0 == 0 or non-finite entries, and normalize each section by a0.

    Returns `(normalized_sos, gain, coefficient_type)` preserving section order.
    """
    arr = np.asarray(sos)
    if arr.ndim != 2 or arr.shape[1] != 6 or arr.shape[0] < 1:
        raise FvtoolError("SOS 系数必须为非空的 K×6 二维数组。", code="INVALID_SOS", field="sos")
    if not (np.all(np.isfinite(arr.real)) and np.all(np.isfinite(arr.imag))):
        raise FvtoolError("SOS 系数包含 NaN 或 Inf。", code="NON_FINITE_COEFF", field="sos")
    g = complex(gain)
    if not (math.isfinite(g.real) and math.isfinite(g.imag)):
        raise FvtoolError("SOS 总增益包含 NaN 或 Inf。", code="NON_FINITE_GAIN", field="gain")

    is_cplx = force_complex or bool(np.any(np.abs(arr.imag) > 0.0)) or abs(g.imag) > 0.0
    out = arr.astype(np.complex128 if is_cplx else np.float64, copy=True)

    for idx in range(out.shape[0]):
        a0 = out[idx, 3]
        if abs(a0) == 0.0:
            raise FvtoolError(
                f"SOS 第 {idx + 1} 节分母首项 a0 不能为 0。",
                code="ZERO_A0",
                field=f"sos[{idx}].a0",
            )
        if a0 != 1.0:
            out[idx, :] = out[idx, :] / a0
        # Ensure exact unit a0 after division
        out[idx, 3] = 1.0 + 0.0j if is_cplx else 1.0

    coeff_type = "complex" if is_cplx else "real"
    return out, (g if is_cplx else complex(g.real, 0.0)), coeff_type


def effective_filter_order(flt: FilterModel) -> int:
    """Compute true transfer-function order without miscounting SOS zero-padding across sections."""
    if flt.structure == "fir":
        assert flt.b is not None
        return max(0, int(flt.b.size) - 1)
    assert flt.sos is not None
    num_order = sum(poly_degree(row[:3]) for row in flt.sos)
    den_order = sum(poly_degree(row[3:]) for row in flt.sos)
    return max(num_order, den_order)


def filter_taps(flt: FilterModel) -> int | None:
    if flt.structure == "fir" and flt.b is not None:
        return int(flt.b.size)
    return None


def filter_sos_count(flt: FilterModel) -> int | None:
    if flt.structure == "iir" and flt.sos is not None:
        return int(flt.sos.shape[0])
    return None


def shift_filter_frequency(flt: FilterModel, shift_hz: float, fs_hz: float) -> FilterModel:
    """Apply exact frequency shift H_shift(e^{jw}) = H_proto(e^{j(w - w0)}) to FIR or SOS IIR."""
    w0 = 2.0 * math.pi * (shift_hz / fs_hz)
    if flt.structure == "fir":
        assert flt.b is not None
        k = np.arange(flt.b.size, dtype=np.float64)
        b_shifted = flt.b.astype(np.complex128) * np.exp(1j * w0 * k)
        return FilterModel(
            structure="fir",
            coefficient_type="complex",
            fs_hz=fs_hz,
            b=b_shifted,
            source=flt.source,
            metadata={**flt.metadata, "shift_hz": float(shift_hz)},
        )
    assert flt.sos is not None
    k3 = np.array([0.0, 1.0, 2.0], dtype=np.float64)
    rot = np.exp(1j * w0 * k3)
    sos_shifted = flt.sos.astype(np.complex128, copy=True)
    sos_shifted[:, :3] *= rot
    sos_shifted[:, 3:] *= rot
    return FilterModel(
        structure="iir",
        coefficient_type="complex",
        fs_hz=fs_hz,
        sos=sos_shifted,
        gain=complex(flt.gain),
        source=flt.source,
        metadata={**flt.metadata, "shift_hz": float(shift_hz)},
    )


def eval_freqz(flt: FilterModel, w_rad: np.ndarray) -> np.ndarray:
    """Evaluate exact complex frequency response H(e^{jw}) at arbitrary angular frequencies w_rad."""
    w = np.asarray(w_rad, dtype=np.float64)
    if w.size == 0:
        return np.empty(0, dtype=np.complex128)

    if flt.structure == "fir":
        assert flt.b is not None
        b = np.asarray(flt.b)
        L = b.size
        # Chunked vectorized evaluation keeps peak RAM tiny while running at BLAS speed.
        chunk = 16384
        k = np.arange(L, dtype=np.float64)
        out = np.empty(w.size, dtype=np.complex128)
        for start in range(0, w.size, chunk):
            w_blk = w[start : start + chunk]
            # exp(-j * w_blk[:, None] * k[None, :]) @ b
            basis = np.exp(-1j * np.outer(w_blk, k))
            out[start : start + chunk] = basis @ b
        return out

    assert flt.sos is not None
    z1 = np.exp(-1j * w)
    z2 = z1 * z1
    H = np.full(w.size, complex(flt.gain), dtype=np.complex128)
    for row in flt.sos:
        b0, b1, b2, a0, a1, a2 = row
        num = b0 + b1 * z1 + b2 * z2
        den = a0 + a1 * z1 + a2 * z2
        with np.errstate(divide="ignore", invalid="ignore"):
            H = H * (num / den)
    return H


def eval_freqz_uniform_fft(flt: FilterModel, n_half: int, *, two_sided: bool) -> tuple[np.ndarray, np.ndarray]:
    """Fast exact evaluation on uniform half-axis [0, pi] (n_half points) or centered [-pi, pi] (2*n_half-1 points).

    Uses FFT for FIR (exact power-of-two grid) and direct SOS evaluation for IIR.
    """
    n_fft = 2 * (n_half - 1)
    if flt.structure == "fir":
        assert flt.b is not None
        b = np.asarray(flt.b)
        if b.size <= n_fft:
            H_full = np.fft.fft(b, n=n_fft)
            if not two_sided:
                w = np.linspace(0.0, math.pi, n_half, dtype=np.float64)
                return w, H_full[:n_half]
            # Centered [-pi, pi] inclusive: index n_fft//2 is -pi (and also +pi!)
            H_neg_to_pos = np.concatenate([H_full[n_fft // 2 :], H_full[: n_fft // 2 + 1]])
            w = np.linspace(-math.pi, math.pi, 2 * n_half - 1, dtype=np.float64)
            return w, H_neg_to_pos
    # Fallback / IIR path
    if not two_sided:
        w = np.linspace(0.0, math.pi, n_half, dtype=np.float64)
    else:
        w = np.linspace(-math.pi, math.pi, 2 * n_half - 1, dtype=np.float64)
    return w, eval_freqz(flt, w)


def eval_group_delay(flt: FilterModel, w_rad: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Exact analytic group delay in samples for real/complex FIR and SOS IIR.

    Uses tau_g(w) = sum_sec [ Re(R_b(w)/B(w)) - Re(R_a(w)/A(w)) ], where R_p(w) = sum_k k*p_k*e^{-jwk}.
    Returns `(gd_samples, valid_mask)`. Invalid points (near response zeros or unit-circle poles)
    have `valid_mask[i] == False` and `gd_samples[i] = np.nan`.
    """
    w = np.asarray(w_rad, dtype=np.float64)
    if w.size == 0:
        return np.empty(0, dtype=np.float64), np.empty(0, dtype=bool)

    if flt.structure == "fir":
        assert flt.b is not None
        b = np.asarray(flt.b)
        k = np.arange(b.size, dtype=np.float64)
        kb = k * b
        chunk = 16384
        B = np.empty(w.size, dtype=np.complex128)
        RB = np.empty(w.size, dtype=np.complex128)
        for start in range(0, w.size, chunk):
            w_blk = w[start : start + chunk]
            basis = np.exp(-1j * np.outer(w_blk, k))
            B[start : start + chunk] = basis @ b
            RB[start : start + chunk] = basis @ kb
        mag = np.abs(B)
        peak = float(np.max(mag)) if mag.size else 0.0
        tol = max(peak * RESPONSE_ZERO_REL, 1e-14)
        valid = np.isfinite(mag) & (mag > tol)
        gd = np.full(w.size, np.nan, dtype=np.float64)
        with np.errstate(divide="ignore", invalid="ignore"):
            gd[valid] = np.real(RB[valid] / B[valid])
        valid &= np.isfinite(gd)
        gd[~valid] = np.nan
        return gd, valid

    assert flt.sos is not None
    z1 = np.exp(-1j * w)
    z2 = z1 * z1
    gd = np.zeros(w.size, dtype=np.float64)
    valid = np.ones(w.size, dtype=bool)
    for row in flt.sos:
        b0, b1, b2, a0, a1, a2 = row
        B = b0 + b1 * z1 + b2 * z2
        RB = b1 * z1 + 2.0 * b2 * z2
        A = a0 + a1 * z1 + a2 * z2
        RA = a1 * z1 + 2.0 * a2 * z2

        mag_b = np.abs(B)
        mag_a = np.abs(A)
        b_peak = max(float(np.max(mag_b)), abs(b0) + abs(b1) + abs(b2), 1e-15)
        a_peak = max(float(np.max(mag_a)), abs(a0) + abs(a1) + abs(a2), 1e-15)
        sec_valid = (mag_b > b_peak * RESPONSE_ZERO_REL) & (mag_a > a_peak * RESPONSE_ZERO_REL)
        valid &= sec_valid
        with np.errstate(divide="ignore", invalid="ignore"):
            term = np.real(RB / B) - np.real(RA / A)
        gd = np.where(valid, gd + term, np.nan)
    valid &= np.isfinite(gd)
    gd[~valid] = np.nan
    return gd, valid


def unwrap_phase_with_reference(
    w_rad: np.ndarray,
    H: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, dict[str, Any]]:
    """Compute wrapped and unwrapped phase (radians), anchored cleanly near w=0 (or strongest valid point)."""
    wrapped = np.angle(H)
    if w_rad.size == 0:
        return wrapped, wrapped.copy(), {"freq_norm": 0.0, "phase_rad": 0.0, "strategy": "empty"}

    mag = np.abs(H)
    peak = float(np.max(mag)) if mag.size else 0.0
    # Anchor at w closest to 0 if |H| is nonzero there; else anchor at highest-magnitude point.
    zero_idx = int(np.argmin(np.abs(w_rad)))
    if peak > 0.0 and mag[zero_idx] > peak * 1e-8:
        anchor_idx = zero_idx
        strategy = "dc_anchor" if abs(w_rad[zero_idx]) < 1e-12 else "nearest_dc_anchor"
    else:
        anchor_idx = int(np.argmax(mag))
        strategy = "peak_magnitude_anchor"

    unwrapped = np.empty_like(wrapped)
    # Unwrap forward from anchor_idx and backward from anchor_idx so anchor phase is exact.
    forward = np.unwrap(wrapped[anchor_idx:])
    unwrapped[anchor_idx:] = forward
    if anchor_idx > 0:
        backward = np.unwrap(wrapped[anchor_idx::-1])[::-1]
        unwrapped[: anchor_idx + 1] = backward

    ref = {
        "anchor_index": anchor_idx,
        "freq_rad": float(w_rad[anchor_idx]),
        "freq_norm": float(w_rad[anchor_idx] / math.pi),
        "phase_rad": float(unwrapped[anchor_idx]),
        "strategy": strategy,
    }
    return wrapped, unwrapped, ref


def eval_phase_delay(
    w_rad: np.ndarray,
    H: np.ndarray,
    unwrapped_phase_rad: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    """Phase delay tau_p(w) = -phi_unwrapped(w) / w in samples. Undefined at DC and response zeros."""
    w = np.asarray(w_rad, dtype=np.float64)
    mag = np.abs(H)
    peak = float(np.max(mag)) if mag.size else 0.0
    tol = max(peak * RESPONSE_ZERO_REL, 1e-14)
    valid = (np.abs(w) > 1e-12) & np.isfinite(mag) & (mag > tol) & np.isfinite(unwrapped_phase_rad)
    pd = np.full(w.size, np.nan, dtype=np.float64)
    with np.errstate(divide="ignore", invalid="ignore"):
        pd[valid] = -unwrapped_phase_rad[valid] / w[valid]
    valid &= np.isfinite(pd)
    pd[~valid] = np.nan
    return pd, valid


def detect_fir_linear_phase(flt: FilterModel) -> dict[str, Any]:
    """Classify FIR linear-phase symmetry type (Type I–IV) for real FIR, or shifted/general complex."""
    if flt.structure != "fir" or flt.b is None:
        return {
            "is_linear_phase": False,
            "zero_phase_defined": False,
            "fir_type": None,
            "label": "非线性相位 (IIR)",
            "nominal_group_delay_samples": None,
        }

    b = np.asarray(flt.b)
    L = b.size
    if L == 0:
        return {
            "is_linear_phase": False,
            "zero_phase_defined": False,
            "fir_type": None,
            "label": "空滤波器",
            "nominal_group_delay_samples": None,
        }

    peak = float(np.max(np.abs(b)))
    tol = max(peak * 1e-8, 1e-12)
    is_essentially_real = (not flt.is_complex) or (float(np.max(np.abs(b.imag))) <= tol)

    if is_essentially_real:
        br = b.real
        even_err = float(np.max(np.abs(br - br[::-1])))
        odd_err = float(np.max(np.abs(br + br[::-1])))
        if even_err <= tol:
            fir_type = "Type I" if L % 2 == 1 else "Type II"
            return {
                "is_linear_phase": True,
                "zero_phase_defined": True,
                "fir_type": fir_type,
                "symmetry": "even",
                "label": f"{fir_type} 偶对称线性相位 FIR",
                "nominal_group_delay_samples": 0.5 * (L - 1),
            }
        if odd_err <= tol:
            fir_type = "Type III" if L % 2 == 1 else "Type IV"
            return {
                "is_linear_phase": True,
                "zero_phase_defined": True,
                "fir_type": fir_type,
                "symmetry": "odd",
                "label": f"{fir_type} 奇反对称线性相位 FIR",
                "nominal_group_delay_samples": 0.5 * (L - 1),
            }
        # Special case: pure delay (single nonzero tap at index d)
        nz = np.flatnonzero(np.abs(br) > tol)
        if nz.size == 1:
            d = int(nz[0])
            return {
                "is_linear_phase": True,
                "zero_phase_defined": True,
                "fir_type": "Pure Delay",
                "symmetry": "impulse",
                "label": f"纯延迟 FIR ({d} 样点)",
                "nominal_group_delay_samples": float(d),
            }
        return {
            "is_linear_phase": False,
            "zero_phase_defined": False,
            "fir_type": None,
            "label": "非线性相位实 FIR",
            "nominal_group_delay_samples": None,
        }

    # Complex FIR: check if conjugate-symmetric or prototype-shifted linear phase
    if "shift_hz" in flt.metadata and flt.fs_hz:
        return {
            "is_linear_phase": False,
            "zero_phase_defined": False,
            "fir_type": "Frequency-Shifted Linear Phase",
            "label": "频移复 FIR（通带群时延以实测为准）",
            "nominal_group_delay_samples": None,
        }
    return {
        "is_linear_phase": False,
        "zero_phase_defined": False,
        "fir_type": None,
        "label": "一般复系数 FIR（群时延以实测为准）",
        "nominal_group_delay_samples": None,
    }


def eval_zero_phase(flt: FilterModel, w_rad: np.ndarray, H: np.ndarray) -> dict[str, Any]:
    """Compute signed zero-phase amplitude response ONLY when phase compensation is mathematically defined."""
    info = detect_fir_linear_phase(flt)
    if not info["zero_phase_defined"]:
        return {
            "available": False,
            "reason": "仅对具有明确线性相位补偿定义的实对称/反对称 FIR 开放零相位视图。",
            "fir_type": info.get("fir_type"),
            "amplitude": None,
        }
    delay = float(info["nominal_group_delay_samples"])
    comp = H * np.exp(1j * w_rad * delay)
    if info.get("symmetry") == "odd":
        comp = comp * (-1j)
    amp = np.real(comp)
    return {
        "available": True,
        "reason": None,
        "fir_type": info["fir_type"],
        "compensation_delay_samples": delay,
        "amplitude": amp,
    }


def _quadratic_roots(c0: complex, c1: complex, c2: complex) -> list[complex]:
    """Roots of c0*z^2 + c1*z + c2 = 0 (descending powers of z, i.e., c0 + c1 z^-1 + c2 z^-2 = 0)."""
    peak = max(abs(c0), abs(c1), abs(c2))
    if peak == 0.0:
        return []
    tol = peak * ZERO_TOL_REL
    # Strip trailing zeros (roots at z=0 are tracked separately only if needed, wait:
    # c0 + c1 z^-1 + c2 z^-2 = (c0 z^2 + c1 z + c2) / z^2.
    # For a 1st-order section [c0, c1, 0], the actual rational factor is (c0 z + c1) / z,
    # NOT z^2! So trailing exact zero is padding, NOT a root at z=0!)
    if abs(c2) <= tol:
        if abs(c1) <= tol:
            return []
        if abs(c0) <= tol:
            # c1 z^-1 = 0 -> no finite nonzero root, pole/zero at 0 handled by degree difference
            return []
        return [complex(-c1 / c0)]
    if abs(c0) <= tol:
        if abs(c1) <= tol:
            return []
        return [complex(-c2 / c1)]
    disc = np.sqrt(complex(c1 * c1 - 4.0 * c0 * c2))
    r1 = (-c1 + disc) / (2.0 * c0)
    r2 = (-c1 - disc) / (2.0 * c0)
    return [complex(r1), complex(r2)]


def extract_zeros_poles(flt: FilterModel) -> dict[str, Any]:
    """Extract zeros, poles, multiplicities, max pole radius, and stability without expanding SOS."""
    zeros: list[complex] = []
    poles: list[complex] = []
    warnings: list[str] = []
    sensitivity_warning = False

    if flt.structure == "fir":
        assert flt.b is not None
        b = np.asarray(flt.b)
        L = b.size
        if L > 64:
            sensitivity_warning = True
            warnings.append(
                f"高阶 FIR（L={L}）多项式求根对双精度浮点舍入高度敏感，零点图仅供参考，频响计算不依赖求根结果。"
            )
        # Polynomial in z: b[0]*z^{L-1} + ... + b[L-1] = 0; poles are (L-1) poles at origin.
        deg = poly_degree(b)
        if deg > 0:
            # Find first non-negligible coefficient to avoid np.roots dropping leading zeros silently
            peak = float(np.max(np.abs(b)))
            nz = np.flatnonzero(np.abs(b) > peak * ZERO_TOL_REL)
            if nz.size > 0:
                first_nz = int(nz[0])
                last_nz = int(nz[-1])
                trimmed = b[first_nz : last_nz + 1]
                if trimmed.size > 1:
                    roots = np.roots(trimmed)
                    zeros.extend(complex(r) for r in roots)
                # Trailing zeros after last_nz? No, poly is b[0] z^{deg} + ... + b[deg] -> trailing zeros after last_nz
                # correspond to factors of z, i.e., zeros at z=0 if L-1 > last_nz.
                # Actually in z^-1: sum_{k=0}^{L-1} b[k] z^{-k} = z^{-last_nz} * sum_{k=first_nz}^{last_nz} b[k] z^{last_nz-k}
                # So denominator has last_nz poles at z=0!
                poles.extend([0.0 + 0.0j] * last_nz)
        max_pole_radius = 0.0
        is_stable = True
    else:
        assert flt.sos is not None
        total_p_pow = 0
        for row in flt.sos:
            b0, b1, b2, a0, a1, a2 = row
            sec_z = _quadratic_roots(b0, b1, b2)
            sec_p = _quadratic_roots(a0, a1, a2)
            zeros.extend(sec_z)
            poles.extend(sec_p)
            deg_b = poly_degree(row[:3])
            deg_a = poly_degree(row[3:])
            # B(z)/A(z) = (P_b(z)/P_a(z)) * z^{deg_a - deg_b}:
            # net positive (deg_b - deg_a) -> poles at z=0; negative -> zeros at z=0.
            total_p_pow += deg_b - deg_a
        if total_p_pow > 0:
            poles.extend([0.0 + 0.0j] * total_p_pow)
        elif total_p_pow < 0:
            zeros.extend([0.0 + 0.0j] * (-total_p_pow))

        max_pole_radius = max((abs(p) for p in poles), default=0.0)
        is_stable = bool(math.isfinite(max_pole_radius) and max_pole_radius < 1.0 - STABILITY_EPS)

    return {
        "zeros": _cluster_roots(zeros),
        "poles": _cluster_roots(poles),
        "raw_zeros": zeros,
        "raw_poles": poles,
        "max_pole_radius": float(max_pole_radius),
        "stability_margin": float(1.0 - max_pole_radius),
        "is_stable": is_stable,
        "numerical_sensitivity_warning": sensitivity_warning,
        "warnings": warnings,
    }


def _cluster_roots(roots: list[complex], tol: float = 1e-6) -> list[dict[str, Any]]:
    clusters: list[tuple[complex, int]] = []
    for r in roots:
        if not (math.isfinite(r.real) and math.isfinite(r.imag)):
            continue
        matched = False
        for idx, (center, count) in enumerate(clusters):
            if abs(r - center) <= tol * max(1.0, abs(center)):
                new_center = (center * count + r) / (count + 1)
                clusters[idx] = (new_center, count + 1)
                matched = True
                break
        if not matched:
            clusters.append((r, 1))
    result = []
    for center, mult in clusters:
        result.append(
            {
                "real": float(center.real),
                "imag": float(center.imag),
                "radius": float(abs(center)),
                "angle_rad": float(math.atan2(center.imag, center.real)),
                "multiplicity": int(mult),
            }
        )
    result.sort(key=lambda item: (-item["radius"], item["angle_rad"]))
    return result


def time_domain_filter(flt: FilterModel, x: np.ndarray) -> np.ndarray:
    """Filter signal x through FIR or SOS IIR in double precision (supports real & complex)."""
    sig = np.asarray(x, dtype=np.complex128 if (flt.is_complex or np.iscomplexobj(x)) else np.float64)
    if flt.structure == "fir":
        assert flt.b is not None
        return signal.lfilter(flt.b, np.array([1.0]), sig)
    assert flt.sos is not None
    y = signal.sosfilt(flt.sos, sig)
    if flt.gain != 1.0:
        y = y * flt.gain
    return y


def complex_ba_to_sos(b: np.ndarray, a: np.ndarray) -> tuple[np.ndarray, complex]:
    """Convert arbitrary real or complex transfer function B(z)/A(z) to canonical SOS + gain.

    For real coefficients, delegates to `scipy.signal.tf2sos` (preserving exact SciPy pairing).
    For complex coefficients, roots numerator and denominator and pairs into 2nd/1st-order complex sections.
    """
    b = np.asarray(b)
    a = np.asarray(a)
    if b.size == 0 or a.size == 0:
        raise FvtoolError("分子和分母系数数组不能为空。", code="EMPTY_COEFFS", field="b")
    if abs(a[0]) == 0.0:
        raise FvtoolError("分母首项 a[0] 不能为 0。", code="ZERO_A0", field="a")
    b = b / a[0]
    a = a / a[0]

    # Trim trailing exact zeros on a and b? Keep careful track of degree:
    # For real BA, use SciPy tf2sos if degree(a) >= 1
    is_cplx = bool(np.any(np.abs(b.imag) > 0.0) or np.any(np.abs(a.imag) > 0.0))
    if not is_cplx:
        br = np.asarray(b.real, dtype=np.float64)
        ar = np.asarray(a.real, dtype=np.float64)
        deg_a = poly_degree(ar)
        deg_b = poly_degree(br)
        ar_t = ar[: deg_a + 1]
        br_t = br[: deg_b + 1]
        if deg_a == 0:
            # Pure FIR or constant
            return np.array([[br_t[0], br_t[1] if br_t.size > 1 else 0.0, br_t[2] if br_t.size > 2 else 0.0, 1.0, 0.0, 0.0]], dtype=np.float64), 1.0 + 0.0j
        if deg_a <= 2 and deg_b <= 2:
            row = np.zeros(6, dtype=np.float64)
            row[: br_t.size] = br_t
            row[3 : 3 + ar_t.size] = ar_t
            return row.reshape(1, 6), 1.0 + 0.0j
        sos = signal.tf2sos(br_t, ar_t)
        return sos, 1.0 + 0.0j

    # Complex BA -> SOS
    bc = np.asarray(b, dtype=np.complex128)
    ac = np.asarray(a, dtype=np.complex128)
    deg_a = poly_degree(ac)
    deg_b = poly_degree(bc)
    ac_t = ac[: deg_a + 1]
    bc_t = bc[: deg_b + 1]

    if deg_a <= 2 and deg_b <= 2:
        row = np.zeros(6, dtype=np.complex128)
        row[: bc_t.size] = bc_t
        row[3 : 3 + ac_t.size] = ac_t
        return row.reshape(1, 6), 1.0 + 0.0j

    # General higher-order complex BA: factor numerator and denominator
    peak_b = float(np.max(np.abs(bc_t)))
    nz_b = np.flatnonzero(np.abs(bc_t) > peak_b * ZERO_TOL_REL)
    if nz_b.size == 0:
        return np.array([[0.0, 0.0, 0.0, 1.0, 0.0, 0.0]], dtype=np.complex128), 1.0 + 0.0j

    lead_zeros_b = int(nz_b[0])
    gain = complex(bc_t[lead_zeros_b])
    z_roots = list(np.roots(bc_t[lead_zeros_b:])) if (bc_t.size - lead_zeros_b) > 1 else []
    p_roots = list(np.roots(ac_t)) if ac_t.size > 1 else []

    # Sort poles by radius descending and pair nearest zeros for numerical stability
    p_roots.sort(key=lambda r: (-abs(r), math.atan2(r.imag, r.real)))
    z_pool = list(z_roots)

    sections: list[np.ndarray] = []
    # Add pure delay sections if numerator has leading zeros
    remaining_delay = lead_zeros_b
    while remaining_delay > 0:
        d = min(2, remaining_delay)
        row = np.zeros(6, dtype=np.complex128)
        row[d] = 1.0
        row[3] = 1.0
        sections.append(row)
        remaining_delay -= d

    def pop_nearest_zero(target: complex) -> complex | None:
        if not z_pool:
            return None
        idx = min(range(len(z_pool)), key=lambda i: abs(z_pool[i] - target))
        return z_pool.pop(idx)

    idx = 0
    while idx < len(p_roots):
        if idx + 1 < len(p_roots):
            p1, p2 = p_roots[idx], p_roots[idx + 1]
            idx += 2
            a_sec = np.poly([p1, p2])  # [1, -(p1+p2), p1*p2]
            z1 = pop_nearest_zero(p1)
            z2 = pop_nearest_zero(p2)
            z_list = [z for z in (z1, z2) if z is not None]
        else:
            p1 = p_roots[idx]
            idx += 1
            a_sec = np.poly([p1])  # [1, -p1]
            z1 = pop_nearest_zero(p1)
            z_list = [z1] if z1 is not None else []
        b_sec = np.poly(z_list) if z_list else np.array([1.0 + 0.0j])
        row = np.zeros(6, dtype=np.complex128)
        row[: b_sec.size] = b_sec
        row[3 : 3 + a_sec.size] = a_sec
        sections.append(row)

    while z_pool:
        chunk_z = [z_pool.pop(0)]
        if z_pool:
            chunk_z.append(z_pool.pop(0))
        b_sec = np.poly(chunk_z)
        row = np.zeros(6, dtype=np.complex128)
        row[: b_sec.size] = b_sec
        row[3] = 1.0
        sections.append(row)

    if not sections:
        sections.append(np.array([1.0, 0.0, 0.0, 1.0, 0.0, 0.0], dtype=np.complex128))
    return np.vstack(sections), gain


# ---------------------------------------------------------------------------
# Frequency band interval algebra (real positive half-axis + complex circular)
# ---------------------------------------------------------------------------


def wrap_interval_to_centered(start_hz: float, end_hz: float, fs_hz: float) -> list[tuple[float, float]]:
    """Wrap a circular interval [start_hz, end_hz] (with 0 < end-start < fs_hz) into segments in [-fs/2, +fs/2]."""
    half = 0.5 * fs_hz
    span = end_hz - start_hz
    if span <= 0.0:
        return []
    if span >= fs_hz - 1e-12 * fs_hz:
        return [(-half, half)]
    # Map start into [-half, half)
    s = ((start_hz + half) % fs_hz) - half
    e = s + span
    if e <= half + 1e-12 * fs_hz:
        return [(max(-half, s), min(half, e))]
    # Crosses +half -> split into [s, half] and [-half, e - fs_hz]
    segs: list[tuple[float, float]] = []
    if half - s > 1e-12 * fs_hz:
        segs.append((s, half))
    rem = e - fs_hz
    if rem - (-half) > 1e-12 * fs_hz:
        segs.append((-half, rem))
    return segs


def real_prototype_bands(response: str, edges_hz: dict[str, float], fs_hz: float) -> list[FrequencyBand]:
    """Build passband/stopband intervals on [0, fs/2] for a standard real prototype."""
    nyq = 0.5 * fs_hz
    if response == "lowpass":
        return [
            FrequencyBand("passband", "PB1", 0.0, edges_hz["fpass"]),
            FrequencyBand("stopband", "SB1", edges_hz["fstop"], nyq),
        ]
    if response == "highpass":
        return [
            FrequencyBand("stopband", "SB1", 0.0, edges_hz["fstop"]),
            FrequencyBand("passband", "PB1", edges_hz["fpass"], nyq),
        ]
    if response == "bandpass":
        return [
            FrequencyBand("stopband", "SB1", 0.0, edges_hz["fstop1"]),
            FrequencyBand("passband", "PB1", edges_hz["fpass1"], edges_hz["fpass2"]),
            FrequencyBand("stopband", "SB2", edges_hz["fstop2"], nyq),
        ]
    if response == "bandstop":
        return [
            FrequencyBand("passband", "PB1", 0.0, edges_hz["fpass1"]),
            FrequencyBand("stopband", "SB1", edges_hz["fstop1"], edges_hz["fstop2"]),
            FrequencyBand("passband", "PB2", edges_hz["fpass2"], nyq),
        ]
    raise FvtoolError(f"不支持的响应类型：{response}", code="INVALID_RESPONSE", field="response")


def shifted_prototype_bands(
    response: str,
    proto_edges_hz: dict[str, float],
    shift_hz: float,
    fs_hz: float,
) -> list[FrequencyBand]:
    """Build two-sided [-Fs/2, +Fs/2] bands for a real prototype shifted by shift_hz (wrapping across ±Fs/2)."""
    # First represent the real prototype's symmetric circular arcs before shifting:
    arcs: list[tuple[str, float, float]] = []
    if response == "lowpass":
        fp, fs_e = proto_edges_hz["fpass"], proto_edges_hz["fstop"]
        arcs = [
            ("passband", -fp, fp),
            ("stopband", fs_e, fs_hz - fs_e),
        ]
    elif response == "highpass":
        fs_e, fp = proto_edges_hz["fstop"], proto_edges_hz["fpass"]
        arcs = [
            ("stopband", -fs_e, fs_e),
            ("passband", fp, fs_hz - fp),
        ]
    elif response == "bandpass":
        fs1, fp1, fp2, fs2 = (
            proto_edges_hz["fstop1"],
            proto_edges_hz["fpass1"],
            proto_edges_hz["fpass2"],
            proto_edges_hz["fstop2"],
        )
        arcs = [
            ("stopband", -fs1, fs1),
            ("passband", fp1, fp2),
            ("passband", -fp2, -fp1),
            ("stopband", fs2, fs_hz - fs2),
        ]
    elif response == "bandstop":
        fp1, fs1, fs2, fp2 = (
            proto_edges_hz["fpass1"],
            proto_edges_hz["fstop1"],
            proto_edges_hz["fstop2"],
            proto_edges_hz["fpass2"],
        )
        arcs = [
            ("passband", -fp1, fp1),
            ("stopband", fs1, fs2),
            ("stopband", -fs2, -fs1),
            ("passband", fp2, fs_hz - fp2),
        ]
    else:
        raise FvtoolError(f"不支持的响应类型：{response}", code="INVALID_RESPONSE", field="response")

    pb_raw: list[tuple[float, float]] = []
    sb_raw: list[tuple[float, float]] = []
    for kind, a, b in arcs:
        for seg_a, seg_b in wrap_interval_to_centered(a + shift_hz, b + shift_hz, fs_hz):
            if kind == "passband":
                pb_raw.append((seg_a, seg_b))
            else:
                sb_raw.append((seg_a, seg_b))

    pb_raw.sort(key=lambda pair: pair[0])
    sb_raw.sort(key=lambda pair: pair[0])
    bands: list[FrequencyBand] = []
    for idx, (a, b) in enumerate(pb_raw, start=1):
        bands.append(FrequencyBand("passband", f"PB{idx}", a, b))
    for idx, (a, b) in enumerate(sb_raw, start=1):
        bands.append(FrequencyBand("stopband", f"SB{idx}", a, b))
    bands.sort(key=lambda item: item.f_start_hz)
    return bands


def absolute_complex_bandpass_bands(edges_hz: dict[str, float], fs_hz: float) -> list[FrequencyBand]:
    """Build two-sided [-Fs/2, +Fs/2] bands for a single complex bandpass (no mirror passband)."""
    fs1 = edges_hz["fstop1"]
    fp1 = edges_hz["fpass1"]
    fp2 = edges_hz["fpass2"]
    fs2 = edges_hz["fstop2"]

    pb_segs = wrap_interval_to_centered(fp1, fp2, fs_hz)
    # Stopband is everything from fs2 around the circle to fs1 + fs_hz
    sb_segs = wrap_interval_to_centered(fs2, fs1 + fs_hz, fs_hz)
    pb_segs.sort(key=lambda p: p[0])
    sb_segs.sort(key=lambda p: p[0])
    bands: list[FrequencyBand] = []
    for idx, (a, b) in enumerate(pb_segs, start=1):
        bands.append(FrequencyBand("passband", f"PB{idx}", a, b))
    for idx, (a, b) in enumerate(sb_segs, start=1):
        bands.append(FrequencyBand("stopband", f"SB{idx}", a, b))
    bands.sort(key=lambda item: item.f_start_hz)
    return bands


def nominal_transition_widths(
    response: str,
    edges_hz: dict[str, float],
    *,
    is_absolute_complex_bp: bool = False,
) -> list[dict[str, Any]]:
    """Compute nominal transition bandwidths directly from band edges."""
    if response == "lowpass":
        return [{"name": "TW1", "width_hz": float(edges_hz["fstop"] - edges_hz["fpass"])}]
    if response == "highpass":
        return [{"name": "TW1", "width_hz": float(edges_hz["fpass"] - edges_hz["fstop"])}]
    if response == "bandpass" or is_absolute_complex_bp:
        return [
            {"name": "TW1 (下过渡带)", "width_hz": float(edges_hz["fpass1"] - edges_hz["fstop1"])},
            {"name": "TW2 (上过渡带)", "width_hz": float(edges_hz["fstop2"] - edges_hz["fpass2"])},
        ]
    if response == "bandstop":
        return [
            {"name": "TW1 (下过渡带)", "width_hz": float(edges_hz["fstop1"] - edges_hz["fpass1"])},
            {"name": "TW2 (上过渡带)", "width_hz": float(edges_hz["fpass2"] - edges_hz["fstop2"])},
        ]
    return []


def compute_error_tolerances(apass_db: float, astop_db: float) -> tuple[float, float]:
    """Compute linear tolerances delta_p and delta_s for 0 dB passband target."""
    k = 10.0 ** (apass_db / 20.0)
    delta_p = (k - 1.0) / (k + 1.0)
    delta_s = 10.0 ** (-astop_db / 20.0)
    return float(delta_p), float(delta_s)


def validate_positive_finite(value: Any, field_name: str, label: str) -> float:
    if not is_finite_number(value):
        raise FvtoolError(f"{label} 必须为有限数值。", code="INVALID_NUMBER", field=field_name)
    val = float(value)
    if val <= 0.0:
        raise FvtoolError(f"{label} 必须大于 0。", code="NON_POSITIVE", field=field_name)
    return val
