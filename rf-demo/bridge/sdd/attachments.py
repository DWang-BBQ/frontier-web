"""Extract readable requirement text in memory. No paths, macros or external resources."""
from io import BytesIO
from zipfile import ZipFile

from fastapi import HTTPException, Request
from starlette.concurrency import run_in_threadpool


MAX_BYTES = 8 * 1024 * 1024
MAX_CHARS = 64000
FORMATS = ("docx", "xlsx", "pdf")


def _word(source):
    from docx import Document
    from docx.table import Table

    for block in Document(source).iter_inner_content():
        if isinstance(block, Table):
            for row in block.rows:
                yield "\t".join(cell.text.strip() for cell in row.cells)
        else:
            yield block.text


def _sheets(source):
    from openpyxl import load_workbook

    book = load_workbook(source, read_only=True, data_only=False, keep_links=False)
    try:
        for sheet in book.worksheets:
            if sheet.sheet_state != "visible":
                continue
            if (sheet.max_column or 0) > 512 or (sheet.max_row or 0) > 20000:
                raise HTTPException(400, "表格范围过大，请只导出需求所在区域。")
            first = True
            for row in sheet.iter_rows(values_only=True):
                cells = "\t".join("" if v is None else str(v) for v in row).rstrip()
                if cells.strip():
                    if first:
                        yield "工作表 · " + sheet.title
                        first = False
                    yield cells
    finally:
        book.close()


def _pdf(source):
    from pypdf import PdfReader

    reader = PdfReader(source)
    if reader.is_encrypted:
        raise HTTPException(400, "请先解密 PDF 再上传。")
    if len(reader.pages) > 100:
        raise HTTPException(400, "PDF 超过 100 页，请只导出需求所在页面。")
    for page in reader.pages:
        yield page.extract_text()


def extract(kind, content):
    stream = BytesIO(content)
    try:
        if kind in ("docx", "xlsx"):
            with ZipFile(stream) as archive:
                members = archive.infolist()
                if len(members) > 1500 or sum(m.file_size for m in members) > 32 * 1024 * 1024:
                    raise HTTPException(400, "文档展开后过大，请精简后再上传。")
            stream.seek(0)
        elif not content.startswith(b"%PDF-"):
            raise HTTPException(400, "无法识别 PDF，请确认文件格式。")
        chunks = []
        length = 0
        for block in {"docx": _word, "xlsx": _sheets, "pdf": _pdf}[kind](stream):
            line = block.replace("\x00", "").rstrip()
            if not line.strip():
                continue
            length += len(line) + int(bool(chunks))
            if length > MAX_CHARS:
                raise HTTPException(400, "文档文字超过 64,000 字，请精简后再上传。")
            chunks.append(line)
        if not chunks:
            raise HTTPException(400, "没有提取到正文。扫描件请先识别为文字。")
        return {"text": "\n".join(chunks)}
    except HTTPException:
        raise
    except ImportError as exc:
        raise HTTPException(503, "本机缺少文档解析组件，请更新 bridge/requirements.txt 中的依赖。") from exc
    except Exception as exc:
        raise HTTPException(400, "无法读取文档，请检查文件格式、加密状态或另存为文本。") from exc


async def extract_attachment(request: Request, kind: str):
    if kind not in FORMATS:
        raise HTTPException(400, "请选择 DOCX、XLSX 或文字版 PDF。")
    data = bytearray()
    async for part in request.stream():
        if len(data) + len(part) > MAX_BYTES:
            raise HTTPException(413, "单个文件不得超过 8 MB。")
        data.extend(part)
    return await run_in_threadpool(extract, kind, bytes(data))
