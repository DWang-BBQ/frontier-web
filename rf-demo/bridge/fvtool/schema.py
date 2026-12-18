"""Schemas, constants, structured errors, and JSON-safe numeric helpers for FVTool."""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Literal

import numpy as np
import scipy

SCHEMA_VERSION = "fvtool.v1"
ENGINE_VERSION = "1.0.0"

Structure = Literal["fir", "iir"]
CoefficientType = Literal["real", "complex"]
ResponseType = Literal["lowpass", "highpass", "bandpass", "bandstop"]
DesignMode = Literal["A", "B"]
FirMethod = Literal["equiripple", "least_squares", "window", "complex_ls"]
IirMethod = Literal["butterworth", "cheby1", "cheby2", "elliptic"]
FilterMethod = Literal[
    "equiripple",
    "least_squares",
    "window",
    "complex_ls",
    "butterworth",
    "cheby1",
    "cheby2",
    "elliptic",
]
WindowName = Literal[
    "rectangular",
    "hann",
    "hamming",
    "blackman",
    "blackmanharris",
    "kaiser",
    "chebwin",
]
FrequencyRangeMode = Literal["single_sided", "full", "centered"]
ComplexBandMode = Literal["auto", "prototype_shift", "absolute_bandpass"]


class FvtoolError(Exception):
    """Structured error carrying machine-readable code and optional field pointer."""

    def __init__(
        self,
        message: str,
        *,
        code: str = "INVALID_INPUT",
        field: str | None = None,
        status_code: int = 400,
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.code = code
        self.field = field
        self.status_code = status_code
        self.details = details or {}

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "code": self.code,
            "message": self.message,
        }
        if self.field:
            payload["field"] = self.field
        if self.details:
            payload["details"] = sanitize_for_json(self.details)
        return payload


@dataclass(frozen=True)
class FrequencyBand:
    """Single contiguous frequency interval in Hz (or normalized rad/pi when fs_hz is None)."""

    kind: Literal["passband", "stopband"]
    band_id: str
    f_start_hz: float
    f_end_hz: float

    def to_dict(self) -> dict[str, Any]:
        return {
            "kind": self.kind,
            "band_id": self.band_id,
            "f_start_hz": float(self.f_start_hz),
            "f_end_hz": float(self.f_end_hz),
        }


@dataclass
class FilterModel:
    """Canonical double-precision floating-point representation of a FIR or IIR filter.

    - FIR stores `b` (1D float64 or complex128) in ascending powers of z^-1.
    - IIR stores `sos` (2D shape (K, 6) float64 or complex128, rows [b0, b1, b2, a0, a1, a2])
      with section order preserved and an overall scalar `gain` (float or complex).
    """

    structure: Structure
    coefficient_type: CoefficientType
    fs_hz: float | None = None
    b: np.ndarray | None = None
    sos: np.ndarray | None = None
    gain: complex = 1.0 + 0.0j
    source: str = "design"
    metadata: dict[str, Any] = field(default_factory=dict)

    @property
    def is_complex(self) -> bool:
        return self.coefficient_type == "complex"


def engine_versions() -> dict[str, str]:
    return {
        "schema_version": SCHEMA_VERSION,
        "engine_version": ENGINE_VERSION,
        "numpy_version": np.__version__,
        "scipy_version": scipy.__version__,
    }


def is_finite_number(value: Any) -> bool:
    if isinstance(value, bool):
        return False
    if isinstance(value, (int, float, np.integer, np.floating)):
        return math.isfinite(float(value))
    return False


def float_or_none(value: Any) -> float | None:
    if value is None:
        return None
    val = float(value)
    return val if math.isfinite(val) else None


def array_to_json_list(arr: np.ndarray) -> list[float | None]:
    """Convert a 1D float array to a JSON-safe list (non-finite entries become None)."""
    out: list[float | None] = []
    for v in np.asarray(arr, dtype=np.float64).tolist():
        out.append(v if math.isfinite(v) else None)
    return out


def sanitize_for_json(obj: Any) -> Any:
    """Recursively replace non-finite floats / numpy scalars with JSON-safe values."""
    if obj is None or isinstance(obj, (str, bool, int)):
        return obj
    if isinstance(obj, (float, np.floating)):
        v = float(obj)
        return v if math.isfinite(v) else None
    if isinstance(obj, np.integer):
        return int(obj)
    if isinstance(obj, (complex, np.complexfloating)):
        return {
            "real": float_or_none(obj.real),
            "imag": float_or_none(obj.imag),
        }
    if isinstance(obj, np.ndarray):
        if np.iscomplexobj(obj):
            return {
                "real": sanitize_for_json(obj.real.tolist()),
                "imag": sanitize_for_json(obj.imag.tolist()),
            }
        return sanitize_for_json(obj.tolist())
    if isinstance(obj, dict):
        return {str(k): sanitize_for_json(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [sanitize_for_json(v) for v in obj]
    return obj
