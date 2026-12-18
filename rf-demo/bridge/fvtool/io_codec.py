"""Reproducible JSON snapshot and interchangeable CSV / BA / SOS / FIR export & import codec."""
from __future__ import annotations

import csv
import io
import json
import math
from typing import Any

import numpy as np

from .core_math import (
    complex_ba_to_sos,
    effective_filter_order,
    eval_freqz,
    validate_and_normalize_sos,
    validate_positive_finite,
)
from .metrics import measure_filter
from .schema import (
    FilterModel,
    FrequencyBand,
    FvtoolError,
    SCHEMA_VERSION,
    engine_versions,
    is_finite_number,
    sanitize_for_json,
)


def filter_to_dict(flt: FilterModel) -> dict[str, Any]:
    """Serialize FilterModel in exact double precision (ascending powers of z^-1)."""
    if flt.structure == "fir":
        assert flt.b is not None
        b = np.asarray(flt.b)
        b_re = np.asarray(b.real, dtype=np.float64).tolist()
        b_im = (
            np.asarray(b.imag, dtype=np.float64).tolist()
            if np.iscomplexobj(b)
            else [0.0] * int(b.size)
        )
        return {
            "structure": "fir",
            "coefficient_type": flt.coefficient_type,
            "fs_hz": flt.fs_hz,
            "z_power_order": "ascending_negative",
            "taps": int(b.size),
            "order": max(0, int(b.size) - 1),
            "b_real": b_re,
            "b_imag": b_im,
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
        "fs_hz": flt.fs_hz,
        "z_power_order": "ascending_negative",
        "sos_sections": int(sos.shape[0]),
        "order": effective_filter_order(flt),
        "gain_real": float(flt.gain.real),
        "gain_imag": float(flt.gain.imag),
        "sections": sections,
    }


def _parse_real_imag_arrays(
    re_raw: Any,
    im_raw: Any,
    field_prefix: str,
) -> tuple[np.ndarray, bool]:
    if not isinstance(re_raw, list) or len(re_raw) == 0:
        raise FvtoolError(f"{field_prefix}_real 必须为非空数组。", code="INVALID_COEFFS", field=f"{field_prefix}_real")
    if not all(is_finite_number(v) for v in re_raw):
        raise FvtoolError(f"{field_prefix}_real 包含非有限值（NaN/Inf）。", code="NON_FINITE_COEFF", field=f"{field_prefix}_real")
    re = np.asarray([float(v) for v in re_raw], dtype=np.float64)

    if im_raw is None:
        return re, False
    if not isinstance(im_raw, list) or len(im_raw) != len(re_raw):
        raise FvtoolError(
            f"{field_prefix}_imag 必须与 {field_prefix}_real 等长。",
            code="MISMATCHED_ARRAY_LENGTH",
            field=f"{field_prefix}_imag",
        )
    if not all(is_finite_number(v) for v in im_raw):
        raise FvtoolError(f"{field_prefix}_imag 包含非有限值（NaN/Inf）。", code="NON_FINITE_COEFF", field=f"{field_prefix}_imag")
    im = np.asarray([float(v) for v in im_raw], dtype=np.float64)
    has_imag = bool(np.any(np.abs(im) > 0.0))
    if has_imag:
        return re + 1j * im, True
    return re, False


def _parse_optional_fs(fs_raw: Any) -> float | None:
    if fs_raw is None or fs_raw == "":
        return None
    return validate_positive_finite(fs_raw, "fs_hz", "采样率 Fs")


def filter_from_dict(data: dict[str, Any], *, fs_override: Any = None, source: str = "import") -> FilterModel:
    """Reconstruct and strictly validate FilterModel from canonical dict."""
    if not isinstance(data, dict):
        raise FvtoolError("滤波器系数对象格式非法。", code="INVALID_FILTER_DATA")

    # Guard against accidental import of decimated chart curves
    if "structure" not in data and ("magnitude" in data or "frequency_axis" in data):
        raise FvtoolError("图表显示数据不能作为滤波器系数导入，请导入系数文件或完整设计快照。", code="CHART_DATA_NOT_COEFFS")

    structure = data.get("structure")
    fs_hz = _parse_optional_fs(fs_override if fs_override is not None else data.get("fs_hz"))
    decl_ctype = data.get("coefficient_type")

    if structure == "fir":
        arr, has_imag = _parse_real_imag_arrays(data.get("b_real"), data.get("b_imag"), "b")
        if has_imag and decl_ctype == "real":
            raise FvtoolError(
                "系数包含非零虚部，不能按实系数导入或静默截掉虚部，请使用复系数模式。",
                code="IMAGINARY_PART_PRESENT",
                field="coefficient_type",
            )
        is_cplx = has_imag or (decl_ctype == "complex")
        b = arr.astype(np.complex128 if is_cplx else np.float64)
        return FilterModel(
            structure="fir",
            coefficient_type="complex" if is_cplx else "real",
            fs_hz=fs_hz,
            b=b,
            source=source,
        )

    if structure == "iir":
        sections = data.get("sections")
        if not isinstance(sections, list) or len(sections) == 0:
            raise FvtoolError("IIR SOS 必须包含至少一个二阶节。", code="INVALID_SOS", field="sections")

        gain_re = data.get("gain_real", 1.0)
        gain_im = data.get("gain_imag", 0.0)
        if not is_finite_number(gain_re) or not is_finite_number(gain_im):
            raise FvtoolError("SOS 增益包含非有限值。", code="NON_FINITE_GAIN", field="gain")
        gain = complex(float(gain_re), float(gain_im))

        rows = []
        any_imag = abs(gain.imag) > 0.0
        for idx, sec in enumerate(sections):
            if isinstance(sec, dict):
                vals = []
                for key in ("b0", "b1", "b2", "a0", "a1", "a2"):
                    re_v = sec.get(f"{key}_re", sec.get(key))
                    im_v = sec.get(f"{key}_im", 0.0)
                    if not is_finite_number(re_v) or not is_finite_number(im_v):
                        raise FvtoolError(
                            f"SOS 第 {idx + 1} 节系数 {key} 包含非有限值。",
                            code="NON_FINITE_COEFF",
                            field=f"sections[{idx}].{key}",
                        )
                    rv, iv = float(re_v), float(im_v)
                    if abs(iv) > 0.0:
                        any_imag = True
                    vals.append(complex(rv, iv))
                rows.append(vals)
            elif isinstance(sec, list) and len(sec) == 6:
                if not all(is_finite_number(v) for v in sec):
                    raise FvtoolError(f"SOS 第 {idx + 1} 节包含非有限值。", code="NON_FINITE_COEFF", field=f"sections[{idx}]")
                rows.append([complex(float(v), 0.0) for v in sec])
            else:
                raise FvtoolError(f"SOS 第 {idx + 1} 节格式非法。", code="INVALID_SOS", field=f"sections[{idx}]")

        if any_imag and decl_ctype == "real":
            raise FvtoolError(
                "SOS 系数或总增益包含非零虚部，不能按实系数导入或静默截掉虚部，请使用复系数模式。",
                code="IMAGINARY_PART_PRESENT",
                field="coefficient_type",
            )
        force_cplx = any_imag or (decl_ctype == "complex")
        cplx_sos = np.asarray(rows, dtype=np.complex128)
        raw_sos = cplx_sos if force_cplx else np.asarray(cplx_sos.real, dtype=np.float64)
        sos_norm, gain_norm, coeff_type = validate_and_normalize_sos(raw_sos, gain, force_complex=force_cplx)
        return FilterModel(
            structure="iir",
            coefficient_type=coeff_type,
            fs_hz=fs_hz,
            sos=sos_norm,
            gain=gain_norm,
            source=source,
        )

    raise FvtoolError(f"不支持或缺失滤波器结构：{structure}", code="INVALID_STRUCTURE", field="structure")


def export_design(record: dict[str, Any], fmt: str = "json") -> dict[str, Any]:
    """Export an immutable design record to reproducible JSON snapshot or interchangeable CSV."""
    design_id = record["design_id"]
    name = record.get("name") or f"filter_{design_id[:8]}"
    flt_dict = record["filter"]
    safe_stem = "".join(c if c.isalnum() or c in "-_." else "_" for c in name).strip("_") or "filter"

    if fmt == "json":
        snapshot = sanitize_for_json(
            {
                "schema_version": SCHEMA_VERSION,
                "export_type": "design_snapshot",
                "design_id": design_id,
                "name": name,
                "created_at": record.get("created_at"),
                "engine": record.get("engine") or engine_versions(),
                "request": record.get("request"),
                "resolved_params": record.get("resolved_params"),
                "filter": flt_dict,
                "targets": record.get("targets"),
                "measurement": record.get("measurement"),
                "search_record": record.get("search_record"),
                "warnings": record.get("warnings", []),
            }
        )
        content = json.dumps(snapshot, ensure_ascii=False, indent=2)
        return {
            "design_id": design_id,
            "format": "json",
            "filename": f"{safe_stem}_{design_id[:8]}.fvtool.json",
            "mime_type": "application/json",
            "content": content,
            "snapshot": snapshot,
        }

    if fmt == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf, lineterminator="\n")
        fs_hz = flt_dict.get("fs_hz")
        ctype = flt_dict.get("coefficient_type", "real")

        if flt_dict["structure"] == "fir":
            buf.write("# format=fvtool_fir_v1\n")
            buf.write(f"# design_id={design_id}\n")
            if fs_hz is not None:
                buf.write(f"# fs_hz={repr(float(fs_hz))}\n")
            buf.write(f"# coefficient_type={ctype}\n")
            buf.write("# z_power_order=ascending_negative\n")
            writer.writerow(["index", "real", "imag"])
            b_re = flt_dict["b_real"]
            b_im = flt_dict["b_imag"]
            for i in range(len(b_re)):
                writer.writerow([i, repr(float(b_re[i])), repr(float(b_im[i]))])
        else:
            buf.write("# format=fvtool_sos_v1\n")
            buf.write(f"# design_id={design_id}\n")
            if fs_hz is not None:
                buf.write(f"# fs_hz={repr(float(fs_hz))}\n")
            buf.write(f"# coefficient_type={ctype}\n")
            buf.write(f"# gain_real={repr(float(flt_dict.get('gain_real', 1.0)))}\n")
            buf.write(f"# gain_imag={repr(float(flt_dict.get('gain_imag', 0.0)))}\n")
            buf.write("# z_power_order=ascending_negative\n")
            writer.writerow(
                [
                    "section",
                    "b0_re",
                    "b0_im",
                    "b1_re",
                    "b1_im",
                    "b2_re",
                    "b2_im",
                    "a0_re",
                    "a0_im",
                    "a1_re",
                    "a1_im",
                    "a2_re",
                    "a2_im",
                ]
            )
            for sec in flt_dict["sections"]:
                writer.writerow(
                    [
                        sec["section"],
                        repr(float(sec["b0_re"])),
                        repr(float(sec["b0_im"])),
                        repr(float(sec["b1_re"])),
                        repr(float(sec["b1_im"])),
                        repr(float(sec["b2_re"])),
                        repr(float(sec["b2_im"])),
                        repr(float(sec["a0_re"])),
                        repr(float(sec["a0_im"])),
                        repr(float(sec["a1_re"])),
                        repr(float(sec["a1_im"])),
                        repr(float(sec["a2_re"])),
                        repr(float(sec["a2_im"])),
                    ]
                )
        return {
            "design_id": design_id,
            "format": "csv",
            "filename": f"{safe_stem}_{design_id[:8]}.csv",
            "mime_type": "text/csv; charset=utf-8",
            "content": buf.getvalue(),
        }

    raise FvtoolError(f"不支持的导出格式：{fmt}（仅支持 json 或 csv）。", code="INVALID_EXPORT_FORMAT", field="format")


def _parse_csv_float(token: str, line_no: int, col_name: str) -> float:
    try:
        val = float(token.strip())
    except ValueError as exc:
        raise FvtoolError(
            f"CSV 第 {line_no} 行列 {col_name} 无法解析为数值：{token!r}",
            code="CSV_PARSE_ERROR",
            field="content",
        ) from exc
    if not math.isfinite(val):
        raise FvtoolError(
            f"CSV 第 {line_no} 行列 {col_name} 包含非有限数值（NaN/Inf）。",
            code="NON_FINITE_COEFF",
            field="content",
        )
    return val


def _parse_csv_text(text: str, *, fs_override: Any = None, structure_hint: str | None = None) -> tuple[FilterModel, dict[str, Any]]:
    if not isinstance(text, str) or not text.strip():
        raise FvtoolError("CSV 内容不能为空。", code="EMPTY_CSV", field="content")

    meta: dict[str, str] = {}
    data_lines: list[tuple[int, str]] = []
    for line_no, raw_line in enumerate(text.splitlines(), start=1):
        stripped = raw_line.strip()
        if not stripped:
            continue
        if stripped.startswith("#"):
            body = stripped[1:].strip()
            if "=" in body:
                k, v = body.split("=", 1)
                meta[k.strip().lower()] = v.strip()
            continue
        data_lines.append((line_no, stripped))

    if not data_lines:
        raise FvtoolError("CSV 中未找到有效系数数据行。", code="EMPTY_CSV", field="content")

    meta_fs = _parse_csv_float(meta["fs_hz"], 0, "fs_hz") if "fs_hz" in meta else None
    fs_hz = _parse_optional_fs(fs_override if fs_override is not None else meta_fs)
    decl_ctype = meta.get("coefficient_type")

    first_row = next(csv.reader([data_lines[0][1]]))
    header_lower = [c.strip().lower() for c in first_row]
    has_header = any(any(ch.isalpha() for ch in cell) for cell in header_lower)

    rows_start = 1 if has_header else 0
    parsed_rows = [(ln, next(csv.reader([line]))) for ln, line in data_lines[rows_start:]]
    if not parsed_rows:
        raise FvtoolError("CSV 只有表头，缺少系数数据行。", code="EMPTY_CSV", field="content")

    # Decide FIR vs SOS
    fmt_tag = meta.get("format", "").lower()
    is_sos = (
        "sos" in fmt_tag
        or structure_hint == "iir"
        or (has_header and ("b0" in header_lower or "b0_re" in header_lower or "a0" in header_lower or "a0_re" in header_lower))
        or (not has_header and len(parsed_rows[0][1]) in (6, 7, 12, 13))
    )

    if is_sos:
        gain_re = _parse_csv_float(meta["gain_real"], 0, "gain_real") if "gain_real" in meta else 1.0
        gain_im = _parse_csv_float(meta["gain_imag"], 0, "gain_imag") if "gain_imag" in meta else 0.0
        sections = []
        for ln, cols in parsed_rows:
            if has_header:
                col_map = {header_lower[i]: cols[i] for i in range(min(len(header_lower), len(cols)))}
                if "b0_re" in col_map:
                    sec = {}
                    for k in ("b0", "b1", "b2", "a0", "a1", "a2"):
                        sec[f"{k}_re"] = _parse_csv_float(col_map.get(f"{k}_re", "0"), ln, f"{k}_re")
                        sec[f"{k}_im"] = _parse_csv_float(col_map.get(f"{k}_im", "0"), ln, f"{k}_im")
                    sections.append(sec)
                elif "b0" in col_map:
                    sec = {}
                    for k in ("b0", "b1", "b2", "a0", "a1", "a2"):
                        sec[f"{k}_re"] = _parse_csv_float(col_map[k], ln, k)
                        sec[f"{k}_im"] = 0.0
                    sections.append(sec)
                else:
                    raise FvtoolError("无法识别 SOS CSV 表头列。", code="CSV_HEADER_ERROR", field="content")
            else:
                n_cols = len(cols)
                if n_cols == 6:
                    vals = [_parse_csv_float(cols[i], ln, f"col{i}") for i in range(6)]
                    sections.append(vals)
                elif n_cols == 7:
                    vals = [_parse_csv_float(cols[i], ln, f"col{i}") for i in range(1, 7)]
                    sections.append(vals)
                elif n_cols in (12, 13):
                    off = 1 if n_cols == 13 else 0
                    keys = ("b0", "b1", "b2", "a0", "a1", "a2")
                    sec = {}
                    for idx_k, k in enumerate(keys):
                        sec[f"{k}_re"] = _parse_csv_float(cols[off + 2 * idx_k], ln, f"{k}_re")
                        sec[f"{k}_im"] = _parse_csv_float(cols[off + 2 * idx_k + 1], ln, f"{k}_im")
                    sections.append(sec)
                else:
                    raise FvtoolError(f"SOS CSV 第 {ln} 行列数异常（{n_cols} 列）。", code="CSV_PARSE_ERROR", field="content")

        flt = filter_from_dict(
            {
                "structure": "iir",
                "coefficient_type": decl_ctype,
                "fs_hz": fs_hz,
                "gain_real": gain_re,
                "gain_imag": gain_im,
                "sections": sections,
            },
            source="import_csv",
        )
        return flt, {"detected_format": "csv_sos", "meta": meta}

    # FIR CSV
    b_re: list[float] = []
    b_im: list[float] = []
    for ln, cols in parsed_rows:
        if has_header:
            col_map = {header_lower[i]: cols[i] for i in range(min(len(header_lower), len(cols)))}
            re_key = next((k for k in ("real", "re", "b_re", "b", "coeff", "value") if k in col_map), None)
            im_key = next((k for k in ("imag", "im", "b_im") if k in col_map), None)
            if re_key is None:
                raise FvtoolError("无法识别 FIR CSV 表头（需要 real/re/b 列）。", code="CSV_HEADER_ERROR", field="content")
            b_re.append(_parse_csv_float(col_map[re_key], ln, re_key))
            b_im.append(_parse_csv_float(col_map[im_key], ln, im_key) if im_key is not None else 0.0)
        else:
            n_cols = len(cols)
            if n_cols == 1:
                b_re.append(_parse_csv_float(cols[0], ln, "real"))
                b_im.append(0.0)
            elif n_cols == 2:
                b_re.append(_parse_csv_float(cols[0], ln, "real"))
                b_im.append(_parse_csv_float(cols[1], ln, "imag"))
            elif n_cols >= 3:
                b_re.append(_parse_csv_float(cols[1], ln, "real"))
                b_im.append(_parse_csv_float(cols[2], ln, "imag"))
            else:
                raise FvtoolError(f"FIR CSV 第 {ln} 行格式非法。", code="CSV_PARSE_ERROR", field="content")

    flt = filter_from_dict(
        {
            "structure": "fir",
            "coefficient_type": decl_ctype,
            "fs_hz": fs_hz,
            "b_real": b_re,
            "b_imag": b_im,
        },
        source="import_csv",
    )
    return flt, {"detected_format": "csv_fir", "meta": meta}


def import_filter(payload: dict[str, Any]) -> dict[str, Any]:
    """Import filter from JSON snapshot, CSV text, BA transfer function, SOS sections, or FIR taps.

    Does NOT fabricate specs/verdicts when missing. Missing fs_hz is allowed for normalized-only analysis.
    """
    if not isinstance(payload, dict):
        raise FvtoolError("导入请求体必须为对象。", code="INVALID_IMPORT")

    fmt = str(payload.get("format", "json")).lower()
    fs_override = payload.get("fs_hz")
    name = payload.get("name")
    original_request = None
    resolved_params = None
    targets = None
    bands: list[FrequencyBand] = []
    warnings: list[str] = []
    validation_info: dict[str, Any] = {"format": fmt}

    if fmt == "json":
        raw_content = payload.get("content") if "content" in payload else payload.get("snapshot")
        if isinstance(raw_content, str):
            try:
                obj = json.loads(raw_content)
            except json.JSONDecodeError as exc:
                raise FvtoolError(f"JSON 解析失败：{exc}", code="JSON_PARSE_ERROR", field="content") from exc
        elif isinstance(raw_content, dict):
            obj = raw_content
        else:
            raise FvtoolError("JSON 导入需要提供 content 字符串或 snapshot 对象。", code="MISSING_CONTENT", field="content")

        if "filter" in obj and isinstance(obj["filter"], dict):
            flt = filter_from_dict(obj["filter"], fs_override=fs_override, source="import_json")
            original_request = obj.get("request")
            resolved_params = obj.get("resolved_params")
            targets = obj.get("targets")
            name = name or obj.get("name")
            if isinstance(resolved_params, dict) and isinstance(resolved_params.get("bands"), list):
                for b in resolved_params["bands"]:
                    if all(k in b for k in ("kind", "band_id", "f_start_hz", "f_end_hz")):
                        bands.append(
                            FrequencyBand(
                                kind=b["kind"],
                                band_id=str(b["band_id"]),
                                f_start_hz=float(b["f_start_hz"]),
                                f_end_hz=float(b["f_end_hz"]),
                            )
                        )
        else:
            flt = filter_from_dict(obj, fs_override=fs_override, source="import_json")
        validation_info["detected_format"] = "json_snapshot" if "filter" in obj else "json_filter"

    elif fmt == "csv":
        flt, csv_info = _parse_csv_text(
            payload.get("content", ""),
            fs_override=fs_override,
            structure_hint=payload.get("structure"),
        )
        validation_info.update(csv_info)

    elif fmt == "ba":
        fs_hz = _parse_optional_fs(fs_override)
        b_arr, b_cplx = _parse_real_imag_arrays(payload.get("b_real"), payload.get("b_imag"), "b")
        a_re_raw = payload.get("a_real")
        a_im_raw = payload.get("a_imag")
        if a_re_raw is None:
            a_arr = np.array([1.0], dtype=np.float64)
            a_cplx = False
        else:
            a_arr, a_cplx = _parse_real_imag_arrays(a_re_raw, a_im_raw, "a")

        if abs(a_arr[0]) == 0.0:
            raise FvtoolError("传递函数分母首项 a[0] 不能为 0。", code="ZERO_A0", field="a_real")

        is_cplx = b_cplx or a_cplx or (payload.get("coefficient_type") == "complex")
        has_feedback = a_arr.size > 1 and bool(np.any(np.abs(a_arr[1:]) > 0.0))

        if not has_feedback:
            b_norm = (b_arr / a_arr[0]).astype(np.complex128 if is_cplx else np.float64)
            flt = FilterModel(
                structure="fir",
                coefficient_type="complex" if is_cplx else "real",
                fs_hz=fs_hz,
                b=b_norm,
                source="import_ba",
            )
            validation_info["converted_to"] = "fir"
        else:
            b_in = b_arr.astype(np.complex128 if is_cplx else np.float64)
            a_in = a_arr.astype(np.complex128 if is_cplx else np.float64)
            sos_raw, gain = complex_ba_to_sos(b_in, a_in)
            sos_norm, gain_norm, ctype = validate_and_normalize_sos(sos_raw, gain, force_complex=is_cplx)
            flt = FilterModel(
                structure="iir",
                coefficient_type=ctype,
                fs_hz=fs_hz,
                sos=sos_norm,
                gain=gain_norm,
                source="import_ba",
            )
            validation_info["converted_to"] = "iir_sos"

    elif fmt == "fir":
        flt = filter_from_dict(
            {
                "structure": "fir",
                "coefficient_type": payload.get("coefficient_type"),
                "fs_hz": fs_override,
                "b_real": payload.get("b_real"),
                "b_imag": payload.get("b_imag"),
            },
            source="import_fir",
        )
        validation_info["detected_format"] = "fir_direct"

    elif fmt == "sos":
        flt = filter_from_dict(
            {
                "structure": "iir",
                "coefficient_type": payload.get("coefficient_type"),
                "fs_hz": fs_override,
                "gain_real": payload.get("gain_real", 1.0),
                "gain_imag": payload.get("gain_imag", 0.0),
                "sections": payload.get("sections"),
            },
            source="import_sos",
        )
        validation_info["detected_format"] = "sos_direct"

    else:
        raise FvtoolError(f"不支持的导入格式：{fmt}（支持 json、csv、ba、fir、sos）。", code="INVALID_IMPORT_FORMAT", field="format")

    if flt.fs_hz is None:
        warnings.append("未提供采样率 Fs，当前仅支持归一化频率（×π rad/sample）分析；补齐 Fs 后可查看物理频率与时延（ns）。")

    meas = measure_filter(
        flt,
        bands=bands,
        targets=targets if bands else None,
        nominal_tw=None,
    )
    warnings.extend(w for w in meas["warnings"] if w not in warnings)

    validation_info.update(
        {
            "structure": flt.structure,
            "coefficient_type": flt.coefficient_type,
            "normalized_only": flt.fs_hz is None,
            "effective_order": effective_filter_order(flt),
            "taps": int(flt.b.size) if flt.b is not None else None,
            "sos_sections": int(flt.sos.shape[0]) if flt.sos is not None else None,
            "has_specs": bool(bands and targets),
        }
    )

    return {
        "name": name or f"导入滤波器 ({flt.structure.upper()})",
        "filter": flt,
        "request": original_request,
        "resolved_params": resolved_params,
        "targets": targets,
        "measurement": meas,
        "validation_info": validation_info,
        "warnings": warnings,
        "engine": engine_versions(),
    }


def compare_filter_responses(
    flt_a: FilterModel,
    flt_b: FilterModel,
    *,
    num_points: int = 2048,
) -> dict[str, float]:
    """Compare complex frequency responses of two filters on identical full [-pi, pi] vector (round-trip check)."""
    w = np.linspace(-math.pi, math.pi, num_points, dtype=np.float64)
    ha = eval_freqz(flt_a, w)
    hb = eval_freqz(flt_b, w)
    diff = np.abs(ha - hb)
    peak = max(float(np.max(np.abs(ha))), 1e-15)
    return {
        "max_complex_diff": float(np.max(diff)),
        "max_relative_diff": float(np.max(diff) / peak),
    }
