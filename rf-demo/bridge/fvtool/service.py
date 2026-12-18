"""Local FVTool state store (immutable design snapshots) and FastAPI router."""
from __future__ import annotations

import json
import sqlite3
import threading
import time
import uuid
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from .analyzer import analyze_filter, evaluate_points
from .capabilities import get_capabilities
from .core_math import (
    absolute_complex_bandpass_bands,
    real_prototype_bands,
    shifted_prototype_bands,
    validate_positive_finite,
)
from .designer import _resolve_complex_geometry, design_filter
from .io_codec import export_design, filter_from_dict, filter_to_dict, import_filter
from .metrics import measure_filter
from .schema import (
    FrequencyBand,
    FvtoolError,
    SCHEMA_VERSION,
    engine_versions,
    sanitize_for_json,
)


def _now_ms() -> int:
    return int(time.time() * 1000)


class FvtoolBody(BaseModel):
    model_config = ConfigDict(extra="forbid")


class DesignRequest(FvtoolBody):
    schema_version: str = Field(default=SCHEMA_VERSION, max_length=32)
    request_id: str | None = Field(default=None, max_length=128)
    name: str | None = Field(default=None, max_length=120)
    mode: str = Field(default="A")
    structure: str
    coefficient_type: str = Field(default="real")
    response: str
    method: str
    fs_hz: Any = None
    taps: Any = None
    total_order: Any = None
    edges_hz: dict[str, Any] = Field(default_factory=dict)
    shift_hz: Any = None
    complex_band_mode: str = Field(default="auto")
    algorithm_options: dict[str, Any] = Field(default_factory=dict)
    search_options: dict[str, Any] = Field(default_factory=dict)
    targets: dict[str, Any] = Field(default_factory=dict)
    include_analysis: bool = Field(default=False)
    analysis_options: dict[str, Any] = Field(default_factory=dict)


class AnalyzeRequest(FvtoolBody):
    schema_version: str = Field(default=SCHEMA_VERSION, max_length=32)
    request_id: str | None = Field(default=None, max_length=128)
    design_id: str | None = Field(default=None, max_length=64)
    filter: dict[str, Any] | None = None
    fs_hz: Any = None
    views: list[str] | None = None
    frequency_range: str | None = None
    num_points: int = Field(default=2048)
    impulse_samples: int | None = None
    swept_sine_options: dict[str, Any] = Field(default_factory=dict)


class MeasureRequest(FvtoolBody):
    schema_version: str = Field(default=SCHEMA_VERSION, max_length=32)
    request_id: str | None = Field(default=None, max_length=128)
    design_id: str | None = Field(default=None, max_length=64)
    filter: dict[str, Any] | None = None
    fs_hz: Any = None
    response: str | None = None
    edges_hz: dict[str, Any] | None = None
    shift_hz: float | None = None
    complex_band_mode: str = Field(default="auto")
    bands: list[dict[str, Any]] | None = None
    targets: dict[str, Any] | None = None
    evaluate_points: dict[str, Any] | None = None


class ExportRequest(FvtoolBody):
    schema_version: str = Field(default=SCHEMA_VERSION, max_length=32)
    design_id: str = Field(min_length=1, max_length=64)
    format: str = Field(default="json")


class ImportRequest(FvtoolBody):
    schema_version: str = Field(default=SCHEMA_VERSION, max_length=32)
    request_id: str | None = Field(default=None, max_length=128)
    format: str = Field(default="json")
    name: str | None = Field(default=None, max_length=120)
    content: Any = None
    snapshot: dict[str, Any] | None = None
    fs_hz: Any = None
    structure: str | None = None
    coefficient_type: str | None = None
    b_real: list[Any] | None = None
    b_imag: list[Any] | None = None
    a_real: list[Any] | None = None
    a_imag: list[Any] | None = None
    sections: list[Any] | None = None
    gain_real: Any = None
    gain_imag: Any = None


class FvtoolStore:
    """SQLite-backed immutable filter design store with active search cancellation."""

    def __init__(self, home: Path | str) -> None:
        self.home = Path(home).resolve()
        self.home.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.db = sqlite3.connect(self.home / "fvtool.sqlite", check_same_thread=False)
        self._lock = threading.Lock()
        self._cancel_events: dict[str, threading.Event] = {}
        with self.db:
            self.db.execute(
                "CREATE TABLE IF NOT EXISTS designs (id TEXT PRIMARY KEY, created INTEGER NOT NULL, data TEXT NOT NULL)"
            )

    def save_immutable(self, record: dict[str, Any]) -> dict[str, Any]:
        clean = sanitize_for_json(record)
        uid = clean["design_id"]
        created = int(clean["created_at"])
        encoded = json.dumps(clean, ensure_ascii=False)
        with self._lock:
            with self.db:
                self.db.execute("INSERT INTO designs (id, created, data) VALUES (?, ?, ?)", (uid, created, encoded))
        return clean

    def get(self, design_id: str) -> dict[str, Any]:
        with self._lock:
            row = self.db.execute("SELECT data FROM designs WHERE id = ?", (design_id,)).fetchone()
        if not row:
            raise FvtoolError(f"找不到设计快照：{design_id}", code="DESIGN_NOT_FOUND", status_code=404)
        return json.loads(row[0])

    def list_designs(self, limit: int = 50) -> list[dict[str, Any]]:
        with self._lock:
            rows = self.db.execute(
                "SELECT data FROM designs ORDER BY created DESC LIMIT ?",
                (max(1, min(limit, 200)),),
            ).fetchall()
        summaries = []
        for (raw,) in rows:
            item = json.loads(raw)
            flt = item.get("filter") or {}
            meas = item.get("measurement") or {}
            summaries.append(
                {
                    "design_id": item["design_id"],
                    "name": item.get("name", ""),
                    "created_at": item.get("created_at"),
                    "source": item.get("source", "design"),
                    "structure": flt.get("structure"),
                    "coefficient_type": flt.get("coefficient_type"),
                    "fs_hz": flt.get("fs_hz"),
                    "taps": flt.get("taps"),
                    "order": flt.get("order"),
                    "sos_sections": flt.get("sos_sections"),
                    "verdict": meas.get("verdict"),
                    "verdict_label": meas.get("verdict_label"),
                }
            )
        return summaries

    def register_request(self, request_id: str) -> threading.Event:
        ev = threading.Event()
        with self._lock:
            self._cancel_events[request_id] = ev
        return ev

    def unregister_request(self, request_id: str) -> None:
        with self._lock:
            self._cancel_events.pop(request_id, None)

    def cancel_request(self, request_id: str) -> bool:
        with self._lock:
            ev = self._cancel_events.get(request_id)
            if ev is not None:
                ev.set()
                return True
            return False

    def close(self) -> None:
        with self._lock:
            for ev in self._cancel_events.values():
                ev.set()
            self.db.close()

    # ------------------------------------------------------------------
    # High-level synchronous operations (run via threadpool from routes)
    # ------------------------------------------------------------------

    def run_design(self, body: DesignRequest) -> dict[str, Any]:
        req_id = body.request_id or uuid.uuid4().hex
        cancel_ev = self.register_request(req_id)
        try:
            spec = body.model_dump(exclude={"include_analysis", "analysis_options", "schema_version", "request_id", "name"})
            out = design_filter(spec, cancel_event=cancel_ev)
            flt = out["filter"]
            flt_dict = filter_to_dict(flt)
            design_id = uuid.uuid4().hex
            default_name = (
                f"{body.structure.upper()} {body.method} {body.response} "
                f"({'L=' + str(flt_dict['taps']) if flt.structure == 'fir' else 'N=' + str(flt_dict['order'])})"
            )
            record = {
                "schema_version": SCHEMA_VERSION,
                "design_id": design_id,
                "request_id": req_id,
                "name": body.name or default_name,
                "source": "design",
                "created_at": _now_ms(),
                "request": spec,
                "resolved_params": out["resolved_params"],
                "filter": flt_dict,
                "targets": out["measurement"]["targets"],
                "measurement": out["measurement"],
                "search_record": out["search_record"],
                "warnings": out["warnings"],
                "engine": out["engine"],
            }
            saved = self.save_immutable(record)
            if body.include_analysis:
                opts = body.analysis_options or {}
                saved = {
                    **saved,
                    "analysis": sanitize_for_json(
                        analyze_filter(
                            flt,
                            views=opts.get("views"),
                            frequency_range=opts.get("frequency_range"),
                            num_points=int(opts.get("num_points", 2048)),
                            impulse_samples=opts.get("impulse_samples"),
                            swept_sine_options=opts.get("swept_sine_options"),
                            resolved_params=out["resolved_params"],
                        )
                    ),
                }
            return saved
        finally:
            self.unregister_request(req_id)

    def _resolve_filter_for_query(
        self,
        design_id: str | None,
        filter_payload: dict[str, Any] | None,
        fs_override: float | None,
    ) -> tuple[Any, dict[str, Any] | None]:
        if design_id:
            rec = self.get(design_id)
            flt = filter_from_dict(rec["filter"], fs_override=fs_override, source=rec.get("source", "design"))
            return flt, rec
        if filter_payload is not None:
            flt = filter_from_dict(filter_payload, fs_override=fs_override, source="inline")
            return flt, None
        raise FvtoolError("请提供 design_id 或 filter 系数对象。", code="MISSING_FILTER_REF", field="design_id")

    def run_analyze(self, body: AnalyzeRequest) -> dict[str, Any]:
        flt, rec = self._resolve_filter_for_query(body.design_id, body.filter, body.fs_hz)
        analysis = analyze_filter(
            flt,
            views=body.views,
            frequency_range=body.frequency_range,
            num_points=body.num_points,
            impulse_samples=body.impulse_samples,
            swept_sine_options=body.swept_sine_options,
            resolved_params=rec.get("resolved_params") if rec else None,
        )
        return sanitize_for_json(
            {
                "schema_version": SCHEMA_VERSION,
                "request_id": body.request_id,
                "design_id": body.design_id,
                "analysis": analysis,
            }
        )

    def run_measure(self, body: MeasureRequest) -> dict[str, Any]:
        flt, rec = self._resolve_filter_for_query(body.design_id, body.filter, body.fs_hz)

        bands: list[FrequencyBand] = []
        nominal_tw = None

        if body.bands is not None:
            for item in body.bands:
                if not isinstance(item, dict) or not all(k in item for k in ("kind", "f_start_hz", "f_end_hz")):
                    raise FvtoolError("自定义频带格式非法。", code="INVALID_BANDS", field="bands")
                bands.append(
                    FrequencyBand(
                        kind=item["kind"],
                        band_id=str(item.get("band_id") or ("PB" if item["kind"] == "passband" else "SB")),
                        f_start_hz=float(item["f_start_hz"]),
                        f_end_hz=float(item["f_end_hz"]),
                    )
                )
        elif body.response and body.edges_hz:
            if flt.fs_hz is None:
                raise FvtoolError("按物理频带边缘测量需要提供采样率 Fs。", code="MISSING_FS", field="fs_hz")
            geom = _resolve_complex_geometry(
                structure=flt.structure,
                coefficient_type=flt.coefficient_type,
                response=body.response,
                method="complex_ls" if flt.is_complex else "equiripple",
                edges_raw=body.edges_hz,
                shift_hz_raw=body.shift_hz,
                complex_band_mode=body.complex_band_mode,
                fs_hz=flt.fs_hz,
            )
            bands = geom["bands"]
            nominal_tw = geom["nominal_transition_widths_hz"]
        elif rec and isinstance(rec.get("resolved_params"), dict) and isinstance(rec["resolved_params"].get("bands"), list):
            for b in rec["resolved_params"]["bands"]:
                bands.append(
                    FrequencyBand(
                        kind=b["kind"],
                        band_id=str(b["band_id"]),
                        f_start_hz=float(b["f_start_hz"]),
                        f_end_hz=float(b["f_end_hz"]),
                    )
                )

        targets = body.targets if body.targets is not None else (rec.get("targets") if rec else None)
        measurement = measure_filter(flt, bands=bands, targets=targets, nominal_tw=nominal_tw)

        point_eval = None
        if body.evaluate_points is not None:
            point_eval = evaluate_points(
                flt,
                freqs_hz=body.evaluate_points.get("freqs_hz"),
                freqs_norm=body.evaluate_points.get("freqs_norm"),
            )

        return sanitize_for_json(
            {
                "schema_version": SCHEMA_VERSION,
                "request_id": body.request_id,
                "design_id": body.design_id,
                "measurement": measurement,
                "points": point_eval,
            }
        )

    def run_export(self, body: ExportRequest) -> dict[str, Any]:
        rec = self.get(body.design_id)
        return sanitize_for_json(export_design(rec, fmt=body.format))

    def run_import(self, body: ImportRequest) -> dict[str, Any]:
        payload = body.model_dump(exclude_none=True, exclude={"schema_version", "request_id"})
        imported = import_filter(payload)
        flt = imported["filter"]
        flt_dict = filter_to_dict(flt)
        design_id = uuid.uuid4().hex
        record = {
            "schema_version": SCHEMA_VERSION,
            "design_id": design_id,
            "request_id": body.request_id,
            "name": imported["name"],
            "source": flt.source,
            "created_at": _now_ms(),
            "request": imported["request"],
            "resolved_params": imported["resolved_params"],
            "filter": flt_dict,
            "targets": imported["targets"],
            "measurement": imported["measurement"],
            "search_record": None,
            "validation_info": imported["validation_info"],
            "warnings": imported["warnings"],
            "engine": imported["engine"],
        }
        return self.save_immutable(record)


def _error_response(exc: FvtoolError, request_id: str | None = None) -> JSONResponse:
    payload: dict[str, Any] = {
        "detail": exc.message,
        "error": exc.to_dict(),
    }
    if request_id:
        payload["request_id"] = request_id
    return JSONResponse(payload, status_code=exc.status_code)


def router() -> APIRouter:
    api = APIRouter(prefix="/api/fvtool")

    @api.get("/capabilities")
    async def capabilities(
        structure: str = Query(default="fir"),
        coefficient_type: str = Query(default="real"),
        response: str = Query(default="lowpass"),
    ):
        try:
            return get_capabilities(structure=structure, coefficient_type=coefficient_type, response=response)
        except FvtoolError as exc:
            return _error_response(exc)

    @api.get("/designs")
    async def list_designs(request: Request, limit: int = Query(default=50, ge=1, le=200)):
        return {"schema_version": SCHEMA_VERSION, "designs": request.app.state.fvtool.list_designs(limit=limit)}

    @api.get("/designs/{design_id}")
    async def get_design(request: Request, design_id: str):
        try:
            return request.app.state.fvtool.get(design_id)
        except FvtoolError as exc:
            return _error_response(exc)

    @api.post("/design")
    async def design(request: Request, body: DesignRequest):
        try:
            return await run_in_threadpool(request.app.state.fvtool.run_design, body)
        except FvtoolError as exc:
            return _error_response(exc, request_id=body.request_id)

    @api.post("/requests/{request_id}/cancel")
    async def cancel_request(request: Request, request_id: str):
        cancelled = request.app.state.fvtool.cancel_request(request_id)
        return {"request_id": request_id, "cancelled": cancelled}

    @api.post("/analyze")
    async def analyze(request: Request, body: AnalyzeRequest):
        try:
            return await run_in_threadpool(request.app.state.fvtool.run_analyze, body)
        except FvtoolError as exc:
            return _error_response(exc, request_id=body.request_id)

    @api.post("/measure")
    async def measure(request: Request, body: MeasureRequest):
        try:
            return await run_in_threadpool(request.app.state.fvtool.run_measure, body)
        except FvtoolError as exc:
            return _error_response(exc, request_id=body.request_id)

    @api.post("/export")
    async def export_snapshot(request: Request, body: ExportRequest):
        try:
            return await run_in_threadpool(request.app.state.fvtool.run_export, body)
        except FvtoolError as exc:
            return _error_response(exc)

    @api.post("/import")
    async def import_coeffs(request: Request, body: ImportRequest):
        try:
            return await run_in_threadpool(request.app.state.fvtool.run_import, body)
        except FvtoolError as exc:
            return _error_response(exc, request_id=body.request_id)

    return api
