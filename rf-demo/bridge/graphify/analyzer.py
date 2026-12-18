"""Graphify graph.json normalizer, zero-dependency static code analyzer, and graph query engine."""
import ast
import html
import json
import math
import re
from collections import Counter, defaultdict, deque
from pathlib import Path

from . import functions

FILES = ("graph.json", "GRAPH_REPORT.md", "graph.html")
CONFIDENCES = ("EXTRACTED", "INFERRED", "AMBIGUOUS")
SKIP_DIRS = {
    ".git", ".hg", ".svn", "node_modules", "dist", "dist-ssr", "build", "out",
    ".venv", "venv", "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache",
    ".review", ".sdd", ".graphify", "graphify-out", ".fbr_cache", "target", "vendor",
}
CODE_EXTS = {
    ".c": "c", ".h": "c", ".cpp": "cpp", ".cc": "cpp", ".cxx": "cpp", ".hpp": "cpp",
    ".py": "python",
    ".ts": "typescript", ".tsx": "typescript", ".js": "javascript", ".jsx": "javascript", ".mjs": "javascript",
    ".md": "doc",
}
MAX_FILE_BYTES = 256 * 1024
MAX_CANVAS_NODES = 120
LAYOUT_VERSION = 3

_C_INCLUDE_RE = re.compile(r'^\s*#\s*include\s*"([^"]+)"', re.MULTILINE)
_C_FUNC_RE = re.compile(
    r'(?:^|(?<=[};]))[ \t]*(?:static\s+|inline\s+|extern\s+|const\s+|unsigned\s+|signed\s+|struct\s+\w+\s+|enum\s+\w+\s+)*'
    r'[A-Za-z_]\w*(?:\s*\*+\s*|\s+)([A-Za-z_]\w*)\s*\([^;{}]*\)\s*\{',
    re.MULTILINE,
)
_C_CALL_RE = re.compile(r'\b([A-Za-z_]\w{2,})\s*\(')
_C_KEYWORDS = {
    "if", "for", "while", "switch", "return", "sizeof", "typeof", "defined", "else",
    "case", "break", "continue", "goto", "struct", "union", "enum", "typedef",
    "printf", "fprintf", "snprintf", "memcpy", "memset", "strlen", "strcmp", "malloc", "free",
}
_GENERIC_CALLS = {
    "get", "set", "all", "now", "run", "add", "put", "pop", "log", "map", "keys", "items", "values",
    "save", "load", "open", "read", "write", "close", "start", "stop", "clear", "reset", "init",
    "main", "test", "parse", "check", "query", "fetch", "detail", "cancel", "launch", "router",
    "create", "update", "delete", "render", "format", "filter", "select", "submit", "handle",
    "resolve", "reject", "notify", "copy", "trim", "split", "join", "push", "find", "sort",
    "snapshot", "status", "health", "report", "summary", "export", "import", "build", "error",
}
_LANG_FAMILY = {
    "c": "c", "cpp": "c", "python": "python", "typescript": "js", "javascript": "js", "doc": "doc",
}
_TS_IMPORT_RE = re.compile(
    r'''(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]'''
)
_TS_SYMBOL_RE = re.compile(
    r'^\s*(?:export\s+)?(?:async\s+)?(?:function|class|interface|type)\s+([A-Za-z_]\w*)',
    re.MULTILINE,
)
_TS_CONST_FN_RE = re.compile(r'^\s*export\s+const\s+([A-Za-z_]\w*)\s*=', re.MULTILINE)


def _norm_conf(value):
    text = str(value or "").strip().upper()
    if text in CONFIDENCES:
        return text
    if text in ("HIGH", "DIRECT", "STATIC", "AST"):
        return "EXTRACTED"
    if text in ("LOW", "UNCERTAIN", "SPECULATIVE"):
        return "AMBIGUOUS"
    return "INFERRED"


def _top_group(source_file):
    parts = [p for p in str(source_file or "").replace("\\", "/").split("/") if p and p != "."]
    if not parts:
        return "root"
    if len(parts) == 1:
        return "docs" if parts[0].lower().endswith(".md") else "root"
    if len(parts) >= 4 and parts[1] in ("src", "bridge", "lib", "pkg", "app"):
        return "/".join(parts[1:3])
    if len(parts) >= 3 and parts[0] in ("src", "bridge", "lib", "pkg", "app", "rf-demo"):
        return "/".join(parts[:2])
    return parts[0]


def _safe_rel(path: Path, root: Path):
    return path.resolve().relative_to(root.resolve()).as_posix()


def _parse_python(tree):
    imports, symbols, calls = [], [], []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                imports.append(alias.name)
        elif isinstance(node, ast.ImportFrom):
            prefix = "." * node.level + (node.module or "")
            if prefix:
                imports.append(prefix)
            for alias in node.names:
                if alias.name != "*":
                    imports.append((prefix + "." if prefix and not prefix.endswith(".") else prefix) + alias.name)
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            if not node.name.startswith("__"):
                symbols.append((node.name, getattr(node, "lineno", 1)))
        elif isinstance(node, ast.Call):
            if isinstance(node.func, ast.Name):
                calls.append(node.func.id)
            elif isinstance(node.func, ast.Attribute):
                calls.append(node.func.attr)
    return imports, symbols[:16], calls


def _parse_ts(text):
    imports = _TS_IMPORT_RE.findall(text)
    symbols = []
    for pattern in (_TS_SYMBOL_RE, _TS_CONST_FN_RE):
        for match in pattern.finditer(text):
            line = text.count("\n", 0, match.start()) + 1
            symbols.append((match.group(1), line))
    calls = [name for name in _C_CALL_RE.findall(text) if name not in _C_KEYWORDS]
    return imports, symbols[:16], calls


def _resolve_import(src_rel, raw_imp, lang, file_set, by_basename, by_stem):
    src_path = Path(src_rel)
    if lang in ("c", "cpp"):
        norm = raw_imp.replace("\\", "/").lstrip("./")
        candidate = (src_path.parent / norm).as_posix()
        if candidate in file_set:
            return candidate
        if norm in file_set:
            return norm
        base = Path(norm).name
        if base in by_basename:
            return by_basename[base][0]
        return None

    if lang in ("typescript", "javascript"):
        if not raw_imp.startswith("."):
            return None
        base_dir = src_path.parent
        joined = Path(base_dir / raw_imp)
        parts = []
        for part in joined.parts:
            if part == "..":
                if parts:
                    parts.pop()
            elif part != ".":
                parts.append(part)
        stem = "/".join(parts)
        for suffix in ("", ".ts", ".tsx", ".js", ".jsx", ".mjs", "/index.ts", "/index.tsx", "/index.js"):
            cand = stem + suffix
            if cand in file_set:
                return cand
        return None

    if lang == "python":
        dots = len(raw_imp) - len(raw_imp.lstrip("."))
        rest = raw_imp[dots:]
        if dots:
            parent = src_path.parent
            for _ in range(dots - 1):
                parent = parent.parent
            rel = "/".join(p for p in (*parent.parts, *rest.split(".")) if p and p != ".")
        else:
            rel = rest.replace(".", "/")
        for cand in (rel + ".py", rel + "/__init__.py"):
            if cand in file_set:
                return cand
            # Also match repo subdirectories like rf-demo/bridge/...
            for f in file_set:
                if f.endswith("/" + cand):
                    return f
        tail = rest.split(".")[-1] if rest else ""
        if tail and tail in by_stem and len(by_stem[tail]) == 1:
            return by_stem[tail][0]
    return None


def build_static_graph(scan_root: Path, repo_root: Path, max_files=400):
    """Build a Graphify-compatible node-link graph via stdlib AST + static code analysis."""
    scan_root = scan_root.resolve()
    repo_root = repo_root.resolve()
    collected = []
    for path in sorted(scan_root.rglob("*")):
        if len(collected) >= max_files:
            break
        if path.is_symlink() or not path.is_file():
            continue
        try:
            rel_obj = path.resolve().relative_to(repo_root)
        except ValueError:
            continue
        if any(part in SKIP_DIRS or part.startswith(".") for part in rel_obj.parts):
            continue
        ext = path.suffix.lower()
        if ext not in CODE_EXTS:
            continue
        try:
            if path.stat().st_size > MAX_FILE_BYTES:
                continue
        except OSError:
            continue
        collected.append((rel_obj.as_posix(), path, CODE_EXTS[ext]))

    file_set = {rel for rel, _, _ in collected}
    by_basename = defaultdict(list)
    by_stem = defaultdict(list)
    for rel, _, _ in collected:
        p = Path(rel)
        by_basename[p.name].append(rel)
        by_stem[p.stem].append(rel)

    parsed = {}
    symbol_owner = defaultdict(list)
    for rel, full, lang in collected:
        try:
            text = full.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        definitions = []
        if lang == "python":
            try:
                tree = ast.parse(text)
            except SyntaxError:
                tree = ast.Module(body=[], type_ignores=[])
            imports, symbols, calls = _parse_python(tree)
            definitions = list(functions.python_definitions(tree))
        elif lang in ("c", "cpp"):
            definitions = list(functions.braced_definitions(text, _C_FUNC_RE))
            imports = _C_INCLUDE_RE.findall(text)
            symbols = [(name, line) for name, line, _, _ in definitions]
            calls = []
        elif lang in ("typescript", "javascript"):
            imports, symbols, calls = _parse_ts(text)
            definitions = list(functions.braced_definitions(text))
        else:
            imports, symbols, calls = [], [], []
        parsed[rel] = {
            "functions": definitions, "lang": lang, "imports": imports, "symbols": symbols,
            "calls": calls, "text": text if lang == "doc" else "",
        }
        for sym, line in symbols:
            symbol_owner[sym].append((rel, line))

    nodes = []
    for rel, _, lang in collected:
        if rel not in parsed:
            continue
        info = parsed[rel]
        first_sym = info["symbols"][0][0] if info["symbols"] else ""
        first_line = info["symbols"][0][1] if info["symbols"] else 1
        nodes.append({
            "id": rel,
            "label": Path(rel).name,
            "file_type": "document" if lang == "doc" else "code",
            "language": lang,
            "source_file": rel,
            "source_location": f"L{first_line}" if info["symbols"] else "",
            "symbol": first_sym,
            "symbols": [s for s, _ in info["symbols"][:8]],
            "note": _summarize_file(rel, lang, info["symbols"], len(info["imports"])),
        })

    calls = functions.static_calls(parsed, _LANG_FAMILY)
    edge_map = {}

    def add_edge(src, dst, relation, confidence, weight=1):
        if src == dst or src not in parsed or dst not in parsed:
            return
        key = (src, dst, relation)
        prev = edge_map.get(key)
        if not prev:
            edge_map[key] = {
                "source": src, "target": dst, "relation": relation,
                "confidence": confidence, "weight": weight,
            }
        else:
            prev["weight"] += weight
            if confidence == "EXTRACTED":
                prev["confidence"] = "EXTRACTED"

    owners_by_id = {n["id"]: n["source_file"] for n in calls["nodes"]}
    for edge in calls["links"]:
        src, dst = owners_by_id[edge["source"]], owners_by_id[edge["target"]]
        if parsed[src]["lang"] in ("c", "cpp"):
            add_edge(src, dst, "calls", edge["confidence"], edge["weight"])

    # 1. Explicit imports / includes
    for rel, info in parsed.items():
        lang = info["lang"]
        for imp in info["imports"]:
            target = _resolve_import(rel, imp, lang, file_set, by_basename, by_stem)
            if target:
                add_edge(rel, target, "imports_from", "EXTRACTED", 2)

        # 2. Cross-file symbol calls (same language family only, excluding generic helpers)
        seen_calls = Counter(info["calls"])
        my_family = _LANG_FAMILY.get(lang, lang)
        for sym, count in seen_calls.items():
            if len(sym) < 5 or sym.lower() in _GENERIC_CALLS:
                continue
            owners = [(t, ln) for t, ln in symbol_owner.get(sym, []) if _LANG_FAMILY.get(parsed[t]["lang"], "") == my_family]
            if not owners or len(owners) > 2:
                continue
            conf = "EXTRACTED" if len(owners) == 1 else "INFERRED"
            for target, _ in owners:
                if target != rel:
                    add_edge(rel, target, "calls", conf, min(count, 5))

        # 3. Doc -> code references
        if lang == "doc" and info["text"]:
            body = info["text"]
            for other_rel, other_info in parsed.items():
                if other_info["lang"] == "doc":
                    continue
                fname = Path(other_rel).name
                if other_rel in body or (len(fname) > 6 and fname in body):
                    add_edge(rel, other_rel, "documents", "EXTRACTED", 1)
                elif any(len(sym) >= 6 and sym in body for sym, _ in other_info["symbols"][:5]):
                    add_edge(rel, other_rel, "references", "INFERRED", 1)

    return {
        "directed": True,
        "multigraph": False,
        "graph": {"generator": "frontier-static-ast", "root": _safe_rel(scan_root, repo_root) or "."},
        "nodes": nodes,
        "links": list(edge_map.values()),
        "call_graph": calls,
    }


def _summarize_file(rel, lang, symbols, import_count):
    if lang == "doc":
        return "项目文档 / 特性知识条目。"
    if symbols:
        head = "、".join(s for s, _ in symbols[:3])
        extra = f" 等 {len(symbols)} 个符号" if len(symbols) > 3 else ""
        return f"定义 {head}{extra}，静态解析到 {import_count} 处依赖引入。"
    return f"{lang.upper()} 源码文件，静态解析到 {import_count} 处依赖引入。"


def _assign_communities(nodes, edges):
    """Preserve explicit community IDs/names from graphifyy when present; otherwise run directory-seeded clustering."""
    has_explicit = any(n.get("community") is not None for n in nodes)
    if has_explicit:
        labels = {}
        explicit_names = {}
        for n in nodes:
            cid = str(n.get("community") if n.get("community") is not None else "misc")
            n["community"] = cid
            cname = str(n.pop("community_name", "") or "").strip()
            if cname and not cname.lower().startswith("community "):
                explicit_names.setdefault(cid, Counter())[cname] += 1
            labels.setdefault(cid, Counter())
            labels[cid][_top_group(n["source_file"]) or cid] += 1
        result = {}
        for cid, cnt in labels.items():
            if cid in explicit_names:
                result[cid] = explicit_names[cid].most_common(1)[0][0]
            elif cid.isdigit():
                result[cid] = f"社区 {cid} · {cnt.most_common(1)[0][0]}"
            else:
                result[cid] = cid
        return result

    # Seed from top-level folder so embedded/frontend modules stay semantically cohesive.
    groups = {}
    adj = defaultdict(list)
    for e in edges:
        adj[e["source"]].append((e["target"], e["weight"]))
        adj[e["target"]].append((e["source"], e["weight"]))
    for n in nodes:
        groups[n["id"]] = _top_group(n["source_file"]) or n["file_type"]

    # Collapse singleton groups into strongest connected neighbor when available.
    counts = Counter(groups.values())
    for n in nodes:
        nid = n["id"]
        if counts[groups[nid]] == 1 and adj[nid]:
            nbr_votes = Counter()
            for nbr, w in adj[nid]:
                if counts[groups[nbr]] > 1:
                    nbr_votes[groups[nbr]] += w
            if nbr_votes:
                groups[nid] = nbr_votes.most_common(1)[0][0]

    unique = sorted(set(groups.values()))
    id_map = {name: f"c{idx}" for idx, name in enumerate(unique)}
    for n in nodes:
        n["community"] = id_map[groups[n["id"]]]
    return {cid: name for name, cid in id_map.items()}


def _layout_nodes(nodes, edges, comm_order):
    """Deterministic community-clustered 2D layout with generous spacing (1280 x 820 canvas)."""
    if not nodes:
        return
    width, height = 1280.0, 820.0
    by_comm = defaultdict(list)
    for n in nodes:
        by_comm[n["community"]].append(n)
    active_comms = [c for c in comm_order if by_comm[c]]
    count = max(1, len(active_comms))

    # Arrange community centers in an airy Swiss grid
    cols = max(1, min(4, math.ceil(math.sqrt(count * 1.35))))
    rows = math.ceil(count / cols)
    centers = {}
    for idx, cid in enumerate(active_comms):
        r, c = divmod(idx, cols)
        cx = (c + 0.5) * (width / cols)
        cy = (r + 0.5) * (height / rows)
        centers[cid] = (cx, cy)

    # Sort each community by degree descending (hub in center, peers spaced cleanly around)
    pos = {}
    for cid in active_comms:
        members = sorted(by_comm[cid], key=lambda item: (-item["degree"], item["label"]))
        cx, cy = centers[cid]
        rx = min(175.0, (width / cols) * 0.37)
        ry = min(130.0, (height / rows) * 0.35)
        for i, node in enumerate(members):
            if i == 0 and len(members) > 2:
                pos[node["id"]] = [cx, cy]
            else:
                ring = i if len(members) <= 2 else i - 1
                total = len(members) if len(members) <= 2 else len(members) - 1
                angle = -math.pi / 2 + (2 * math.pi * ring) / max(1, total)
                scale = 0.68 + 0.32 * ((ring % 2) * 0.85) if total > 6 else 1.0
                pos[node["id"]] = [cx + math.cos(angle) * rx * scale, cy + math.sin(angle) * ry * scale]

    ids = [n["id"] for n in nodes]
    if len(ids) <= 130:
        for _ in range(26):
            disp = {nid: [0.0, 0.0] for nid in ids}
            for i in range(len(ids)):
                a = ids[i]
                ax, ay = pos[a]
                for j in range(i + 1, len(ids)):
                    b = ids[j]
                    dx = ax - pos[b][0]
                    dy = ay - pos[b][1]
                    dist = math.hypot(dx, dy) or 0.1
                    min_dist = 104.0
                    if dist < min_dist:
                        push = (min_dist - dist) * 0.30
                        ux, uy = dx / dist, dy / dist
                        disp[a][0] += ux * push
                        disp[a][1] += uy * push
                        disp[b][0] -= ux * push
                        disp[b][1] -= uy * push
            for n in nodes:
                nid = n["id"]
                cx, cy = centers[n["community"]]
                disp[nid][0] += (cx - pos[nid][0]) * 0.035
                disp[nid][1] += (cy - pos[nid][1]) * 0.035
                pos[nid][0] = max(86.0, min(width - 86.0, pos[nid][0] + disp[nid][0]))
                pos[nid][1] = max(64.0, min(height - 64.0, pos[nid][1] + disp[nid][1]))

    for n in nodes:
        n["x"] = round(pos[n["id"]][0], 1)
        n["y"] = round(pos[n["id"]][1], 1)


def _aggregate_symbol_graph(raw_nodes, raw_links, has_functions=False):
    """Collapse fine-grained AST symbol graphs (e.g. graphifyy 1000+ nodes) into file-level architecture."""
    files_seen = defaultdict(list)
    node_to_file = {}
    for item in raw_nodes:
        if not isinstance(item, dict):
            continue
        nid = str(item.get("id") if item.get("id") is not None else item.get("name") or "").strip()
        sf = str(item.get("source_file") or item.get("file") or item.get("path") or "").replace("\\", "/").strip()
        if nid and sf:
            files_seen[sf].append(item)
            node_to_file[nid] = sf

    # Explicit symbol graphs also need a file view for small projects.
    if not files_seen or (not has_functions and (len(raw_nodes) <= 40 or len(raw_nodes) <= len(files_seen) * 1.4)):
        return None

    # Count symbol-level degrees so each file keeps its most important symbols first
    sym_deg = Counter()
    for item in raw_links:
        if not isinstance(item, dict):
            continue
        s = item.get("source")
        t = item.get("target")
        s = s.get("id") if isinstance(s, dict) else s
        t = t.get("id") if isinstance(t, dict) else t
        if s:
            sym_deg[str(s)] += 1
        if t:
            sym_deg[str(t)] += 1

    agg_nodes = []
    for sf, items in sorted(files_seen.items()):
        fname = Path(sf).name
        sym_items = []
        for it in items:
            lbl = str(it.get("label") or it.get("name") or "").strip()
            nid = str(it.get("id") or "").strip()
            if lbl and lbl != fname and not lbl.endswith(Path(sf).suffix):
                sym_items.append((sym_deg[nid], lbl, str(it.get("source_location") or "")))
        sym_items.sort(key=lambda x: (-x[0], x[1]))
        symbols = []
        seen_sym = set()
        first_loc = ""
        for _, lbl, loc in sym_items:
            clean = lbl.rstrip("()")
            if clean not in seen_sym:
                seen_sym.add(clean)
                symbols.append(clean)
                if not first_loc and loc:
                    first_loc = loc
        lang = CODE_EXTS.get(Path(sf).suffix.lower(), str(items[0].get("file_type") or "code").lower())
        file_type = "document" if lang == "doc" else "code"
        head = "、".join(symbols[:4])
        extra = f" 等 {len(symbols)} 个符号" if len(symbols) > 4 else ""
        note = f"聚合自 {len(items)} 个 AST 节点；核心符号：{head}{extra}。" if symbols else f"聚合自 {len(items)} 个 AST 节点。"
        clusters = Counter(str(i.get("community") if i.get("community") is not None else i["cluster"])
                           for i in items if i.get("community") is not None or i.get("cluster") is not None)
        cluster = clusters.most_common(1)[0][0] if clusters else None
        names = Counter(str(i["community_name"]) for i in items if i.get("community_name")
                        and str(i.get("community", i.get("cluster"))) == cluster)
        agg_nodes.append({
            "community": cluster,
            "community_name": names.most_common(1)[0][0] if names else "",
            "id": sf,
            "label": fname,
            "file_type": file_type,
            "language": lang,
            "source_file": sf,
            "source_location": first_loc,
            "symbol": symbols[0] if symbols else "",
            "symbols": symbols[:14],
            "note": note,
            "symbol_count": len(items),
        })

    rel_rank = {"calls": 4, "imports_from": 3, "documents": 2, "references": 1, "depends_on": 0}
    conf_rank = {"EXTRACTED": 3, "INFERRED": 2, "AMBIGUOUS": 1}
    merged = {}
    for item in raw_links:
        if not isinstance(item, dict):
            continue
        s = item.get("source")
        t = item.get("target")
        s = str(s.get("id") if isinstance(s, dict) else (s or "")).strip()
        t = str(t.get("id") if isinstance(t, dict) else (t or "")).strip()
        sf = node_to_file.get(s)
        tf = node_to_file.get(t)
        if not sf or not tf or sf == tf:
            continue
        rel = str(item.get("relation") or item.get("label") or "calls").strip()
        conf = _norm_conf(item.get("confidence"))
        w = item.get("weight", 1)
        w = int(w) if isinstance(w, (int, float)) and w > 0 else 1
        pair = (sf, tf)
        prev = merged.get(pair)
        if not prev:
            merged[pair] = {"source": sf, "target": tf, "relation": rel, "confidence": conf, "weight": w}
        else:
            prev["weight"] += w
            if conf_rank.get(conf, 0) > conf_rank.get(prev["confidence"], 0):
                prev["confidence"] = conf
            if rel_rank.get(rel, 0) > rel_rank.get(prev["relation"], 0):
                prev["relation"] = rel

    return agg_nodes, list(merged.values())


def normalize_graph(raw, repo_name="", engine="static-ast", source_note="", report_md=""):
    """Normalize raw graphify-out/graph.json (or static graph) into the workbench contract."""
    if not isinstance(raw, dict):
        raise ValueError("graph.json 不是合法的 JSON 对象。")
    raw_nodes = raw.get("nodes")
    raw_links = raw.get("links") if isinstance(raw.get("links"), list) else raw.get("edges")
    if not isinstance(raw_nodes, list) or not isinstance(raw_links, list):
        raise ValueError("graph.json 缺少 nodes 或 links 数组。")

    # The file projection discards same-file edges and merges unrelated callers.
    # Capture the symbol graph before that projection and before the canvas limit.
    explicit = raw.get("call_graph")
    if isinstance(explicit, dict) and isinstance(explicit.get("nodes"), list) and isinstance(explicit.get("links"), list):
        calls = functions.call_graph(explicit["nodes"], explicit["links"], _norm_conf)
    else:
        calls = functions.call_graph(raw_nodes, raw_links, _norm_conf)
    raw_node_count = len(raw_nodes)
    raw_edge_count = len(raw_links)
    aggregated = _aggregate_symbol_graph(raw_nodes, raw_links, has_functions=bool(
        not explicit and calls["nodes"] and all(n["source_file"] for n in calls["nodes"])
    ))
    is_aggregated = aggregated is not None
    if aggregated is not None:
        raw_nodes, raw_links = aggregated

    nodes = []
    seen = set()
    for idx, item in enumerate(raw_nodes):
        if not isinstance(item, dict):
            continue
        nid = str(item.get("id") if item.get("id") is not None else item.get("name") or f"n{idx}").strip()
        if not nid or nid in seen:
            continue
        seen.add(nid)
        source_file = str(item.get("source_file") or item.get("file") or item.get("path") or (nid if "/" in nid or "." in nid else "")).replace("\\", "/")
        label = str(item.get("label") or item.get("name") or (Path(source_file).name if source_file else nid)).strip()
        file_type = str(item.get("file_type") or item.get("type") or item.get("kind") or "code").strip().lower()
        language = str(item.get("language") or CODE_EXTS.get(Path(source_file).suffix.lower(), file_type)).strip().lower()
        symbols = [str(s) for s in (item.get("symbols") or []) if str(s).strip()][:14]
        symbol = str(item.get("symbol") or (symbols[0] if symbols else "")).strip()
        nodes.append({
            "id": nid,
            "label": label,
            "file_type": file_type,
            "language": language,
            "source_file": source_file,
            "source_location": str(item.get("source_location") or item.get("line") or "").strip(),
            "community": item.get("community") if item.get("community") is not None else item.get("cluster"),
            "community_name": str(item.get("community_name") or "").strip(),
            "symbol": symbol,
            "symbols": symbols,
            "symbol_count": int(item.get("symbol_count") or len(symbols)),
            "note": str(item.get("note") or item.get("summary") or item.get("description") or "").strip(),
            "in_degree": 0,
            "out_degree": 0,
            "degree": 0,
            "x": 640.0,
            "y": 410.0,
        })

    # Disambiguate duplicate short labels while preserving symbol names from real graphifyy AST graphs
    label_counts = Counter(n["label"] for n in nodes)
    for n in nodes:
        if label_counts[n["label"]] > 1 and n["source_file"]:
            parts = [p for p in n["source_file"].split("/") if p]
            if parts and n["label"] == parts[-1] and len(parts) >= 2:
                n["label"] = "/".join(parts[-2:])
            elif parts:
                n["label"] = f"{n['label']} ({Path(parts[-1]).stem})"

    edges = []
    edge_seen = set()
    for item in raw_links:
        if not isinstance(item, dict):
            continue
        src = item.get("source")
        dst = item.get("target")
        if isinstance(src, dict):
            src = src.get("id")
        if isinstance(dst, dict):
            dst = dst.get("id")
        src, dst = str(src or "").strip(), str(dst or "").strip()
        if not src or not dst or src == dst or src not in seen or dst not in seen:
            continue
        relation = str(item.get("relation") or item.get("label") or item.get("type") or "depends_on").strip()
        confidence = _norm_conf(item.get("confidence"))
        weight = item.get("weight", 1)
        weight = int(weight) if isinstance(weight, (int, float)) and weight > 0 else 1
        key = (src, dst, relation)
        if key in edge_seen:
            continue
        edge_seen.add(key)
        edges.append({
            "source": src,
            "target": dst,
            "relation": relation,
            "confidence": confidence,
            "weight": weight,
        })

    node_map = {n["id"]: n for n in nodes}
    for e in edges:
        node_map[e["source"]]["out_degree"] += 1
        node_map[e["target"]]["in_degree"] += 1
    for n in nodes:
        n["degree"] = n["in_degree"] + n["out_degree"]

    comm_labels = _assign_communities(nodes, edges)
    by_file = {n["source_file"]: n for n in nodes if n["source_file"]}
    function_files = {}
    for fn in calls["nodes"]:
        owner = by_file.get(fn["source_file"])
        if not is_aggregated:
            owner = node_map.get(fn["id"], owner)
        fn["community"] = owner["community"] if owner else "misc"
        if owner:
            function_files[fn["id"]] = owner["id"]
    calls["community_labels"] = comm_labels

    # Rank files by call participation, independent of imports and raw fan-in.
    incoming, outgoing, internal = Counter(), Counter(), Counter()
    pairs = ((function_files.get(e["source"]), function_files.get(e["target"])) for e in calls["edges"])
    if not calls["edges"]:
        pairs = ((e["source"], e["target"]) for e in edges if e["relation"] == "calls")
    for src, dst in pairs:
        if src in node_map and dst in node_map:
            incoming[dst] += 1
            outgoing[src] += 1
            if node_map[src]["community"] == node_map[dst]["community"]:
                internal[src] += 1
    for n in nodes:
        nid = n["id"]
        n["call_score"] = (2 * min(internal[nid], 5) + min(outgoing[nid], 5)
                           + int(bool(incoming[nid])) + 3 * int(bool(outgoing[nid] and incoming[nid])))
        n["shared"] = not outgoing[nid] and (incoming[nid] >= 4 or
                       (not incoming[nid] and Path(n["source_file"]).suffix.lower() in (".h", ".hpp")))

    def priority(n):
        return (n["shared"], -n["call_score"], -n["degree"], n["label"])

    total_nodes = len(nodes)
    truncated = 0
    if len(nodes) > MAX_CANVAS_NODES:
        nodes.sort(key=priority)
        truncated = len(nodes) - MAX_CANVAS_NODES
        nodes = nodes[:MAX_CANVAS_NODES]
        keep = {n["id"] for n in nodes}
        edges = [e for e in edges if e["source"] in keep and e["target"] in keep]
        node_map = {n["id"]: n for n in nodes}

    comm_nodes = defaultdict(list)
    for n in nodes:
        comm_nodes[n["community"]].append(n)
    comm_order = sorted(comm_nodes.keys(), key=lambda c: (-len(comm_nodes[c]), comm_labels.get(c, c)))
    _layout_nodes(nodes, edges, comm_order)

    communities = []
    for cid in comm_order:
        members = sorted(comm_nodes[cid], key=priority)
        mids = {m["id"] for m in members}
        internal = sum(1 for e in edges if e["source"] in mids and e["target"] in mids)
        external = sum(1 for e in edges if (e["source"] in mids) ^ (e["target"] in mids))
        out_comms = Counter()
        for e in edges:
            if e["source"] in mids and e["target"] not in mids:
                out_comms[node_map[e["target"]]["community"]] += 1
        cohesion = round(internal / max(1, internal + external), 2)
        communities.append({
            "id": cid,
            "label": comm_labels.get(cid, cid),
            "count": len(members),
            "cohesion": cohesion,
            "top_nodes": [m["id"] for m in members[:5]],
            "depends_on": [
                {"id": target_cid, "label": comm_labels.get(target_cid, target_cid), "count": cnt}
                for target_cid, cnt in out_comms.most_common(4)
            ],
        })

    god_nodes = [
        {
            "id": n["id"],
            "label": n["label"],
            "source_file": n["source_file"],
            "community": n["community"],
            "degree": n["degree"],
            "in_degree": n["in_degree"],
            "out_degree": n["out_degree"],
        }
        for n in sorted(nodes, key=priority)[:8]
    ]

    bridges = []
    for e in edges:
        sc = node_map[e["source"]]["community"]
        tc = node_map[e["target"]]["community"]
        if sc != tc:
            score = e["weight"] + (2 if e["confidence"] != "EXTRACTED" else 0)
            bridges.append({
                "source": e["source"],
                "target": e["target"],
                "source_label": node_map[e["source"]]["label"],
                "target_label": node_map[e["target"]]["label"],
                "source_community": comm_labels.get(sc, sc),
                "target_community": comm_labels.get(tc, tc),
                "relation": e["relation"],
                "confidence": e["confidence"],
                "score": score,
            })
    bridges.sort(key=lambda b: (-b["score"], b["source_label"], b["target_label"]))
    bridges = [{k: v for k, v in b.items() if k != "score"} for b in bridges[:12]]

    conf_counts = {c: 0 for c in CONFIDENCES}
    for e in edges:
        conf_counts[e["confidence"]] = conf_counts.get(e["confidence"], 0) + 1
    languages = dict(Counter(n["language"] for n in nodes if n["language"]).most_common(6))
    unique_files = len({n["source_file"] for n in nodes if n["source_file"]})

    result = {
        "layout_version": LAYOUT_VERSION,
        "repo": repo_name,
        "engine": engine,
        "source_note": (
            f"{source_note}（已将 {raw_node_count} 个 AST 符号聚合为 {len(nodes)} 个文件模块以便阅读，原始全量图谱保留在 graph.json）"
            if is_aggregated else source_note
        ),
        "truncated": truncated,
        "aggregated": is_aggregated,
        "call_graph": calls,
        "stats": {
            "nodes": len(nodes),
            "total_nodes": total_nodes,
            "raw_nodes": raw_node_count,
            "raw_edges": raw_edge_count,
            "edges": len(edges),
            "communities": len(communities),
            "files": unique_files,
            "languages": languages,
            "confidence": conf_counts,
        },
        "communities": communities,
        "god_nodes": god_nodes,
        "bridges": bridges,
        "nodes": nodes,
        "edges": edges,
    }
    report = report_md.strip() if report_md and report_md.strip() else render_report_md(result)
    result["report_md"] = report
    return result


def render_report_md(graph):
    """Deterministic Graphify-style GRAPH_REPORT.md renderer."""
    st = graph["stats"]
    lines = [
        f"# Graphify 架构报告 · {graph.get('repo') or '未命名仓库'}",
        "",
        f"- 引擎：`{graph['engine']}` ｜ {graph.get('source_note') or '本地静态构图'}",
        f"- 规模：{st['nodes']} 个节点 · {st['edges']} 条关系 · {st['communities']} 个社区 · {st['files']} 个源文件",
        f"- 关系置信度：源码确证 (EXTRACTED) {st['confidence']['EXTRACTED']} · 语义推断 (INFERRED) {st['confidence']['INFERRED']} · 待确认 (AMBIGUOUS) {st['confidence']['AMBIGUOUS']}",
        "",
        "## 1. 核心模块（优先考虑组内调用和上下游衔接）",
        "",
    ]
    if graph["god_nodes"]:
        lines += ["| 节点 | 文件路径 | 入度（被引用） | 出度（依赖） | 总度数 |", "| --- | --- | --- | --- | --- |"]
        for g in graph["god_nodes"]:
            lines.append(f"| `{g['label']}` | `{g['source_file'] or '—'}` | {g['in_degree']} | {g['out_degree']} | {g['degree']} |")
        lines.append("")
    else:
        lines += ["暂无枢纽节点。", ""]

    lines += ["## 2. 模块社区（Communities）", ""]
    for c in graph["communities"]:
        top = "、".join(f"`{Path(x).name}`" for x in c["top_nodes"])
        lines.append(f"- **{c['label']}**（{c['count']} 节点 · 内聚度 {int(c['cohesion'] * 100)}%）：{top or '—'}")
    lines.append("")

    if graph["bridges"]:
        lines += ["## 3. 跨社区耦合桥梁（Cross-Community Bridges）", ""]
        for b in graph["bridges"][:10]:
            lines.append(
                f"- `{b['source_label']}`（{b['source_community']}） → `{b['target_label']}`（{b['target_community']}）"
                f" · `{b['relation']}` [{b['confidence']}]"
            )
        lines.append("")

    lines += ["## 4. 建议进一步排查的问题", ""]
    if graph["god_nodes"]:
        top = graph["god_nodes"][0]
        lines.append(f"- 修改 `{top['label']}`（入度 {top['in_degree']}）前，是否已通过 DT 门禁覆盖全部上游调用方？")
    if graph["bridges"]:
        b0 = graph["bridges"][0]
        lines.append(f"- `{b0['source_label']}` 与 `{b0['target_label']}` 存在跨社区依赖（`{b0['relation']}`），是否存在解耦或接口收口空间？")
    if not graph["god_nodes"] and not graph["bridges"]:
        lines.append("- 当前子目录模块耦合度较低，可直接按文件展开查阅。")
    return "\n".join(lines).strip() + "\n"


def render_graph_html(graph):
    """Self-contained warm-paper interactive HTML export (matches Graphify's graph.html artifact)."""
    title = html.escape(f"Graphify · {graph.get('repo') or 'Knowledge Graph'}")
    payload = json.dumps(
        {
            "repo": graph.get("repo"),
            "stats": graph["stats"],
            "communities": graph["communities"],
            "nodes": graph["nodes"],
            "edges": graph["edges"],
        },
        ensure_ascii=False,
    ).replace("</", "<\\/")
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>{title}</title>
<style>
  body{{margin:0;background:#faf9f5;color:#191a18;font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}}
  header{{padding:16px 24px;border-bottom:1px solid #e5e4de;display:flex;justify-content:space-between;align-items:center;gap:12px}}
  header strong{{font-size:15px}} header small{{color:#6b6d66}}
  main{{display:grid;grid-template-columns:1fr 300px;height:calc(100vh - 57px)}}
  svg{{width:100%;height:100%;background:radial-gradient(#dad9d1 .8px,transparent 1px) 0 0/16px 16px,#faf9f5}}
  aside{{border-left:1px solid #e5e4de;padding:18px;overflow:auto;background:#f6f5f1}}
  code{{font:12px ui-monospace,Consolas,monospace;color:#52544e;word-break:break-all}}
  .node{{cursor:pointer}} .node text{{font-size:11px;fill:#2b2c29;pointer-events:none}}
  .edge{{stroke:#c9c8c0;stroke-width:1.2;fill:none}} .edge.hi{{stroke:#c44314;stroke-width:2}}
  .edge.inferred{{stroke-dasharray:4 3}}
</style>
</head>
<body>
<header><strong>{title}</strong><small id="meta"></small></header>
<main><svg id="cv" viewBox="0 0 1000 620"></svg><aside id="info"><p>点击任意节点查看依赖详情。</p></aside></main>
<script>
const G = {payload};
document.getElementById('meta').textContent = G.stats.nodes + ' 节点 · ' + G.stats.edges + ' 关系 · ' + G.stats.communities + ' 社区';
const svg = document.getElementById('cv'), info = document.getElementById('info');
const ns = 'http://www.w3.org/2000/svg', byId = Object.fromEntries(G.nodes.map(n => [n.id, n]));
const palette = ['#191a18','#c44314','#297052','#3759a8','#8b5c22','#6b4c9a'];
const cIdx = Object.fromEntries(G.communities.map((c, i) => [c.id, palette[i % palette.length]]));
const edgeEls = G.edges.map(e => {{
  const s = byId[e.source], t = byId[e.target], el = document.createElementNS(ns, 'line');
  el.setAttribute('x1', s.x); el.setAttribute('y1', s.y); el.setAttribute('x2', t.x); el.setAttribute('y2', t.y);
  el.setAttribute('class', 'edge' + (e.confidence !== 'EXTRACTED' ? ' inferred' : ''));
  svg.appendChild(el); return {{ e, el }};
}});
G.nodes.forEach(n => {{
  const g = document.createElementNS(ns, 'g'); g.setAttribute('class', 'node');
  const c = document.createElementNS(ns, 'circle');
  c.setAttribute('cx', n.x); c.setAttribute('cy', n.y); c.setAttribute('r', Math.min(14, 5 + n.degree * 1.1));
  c.setAttribute('fill', cIdx[n.community] || '#191a18'); c.setAttribute('fill-opacity', '0.88');
  const t = document.createElementNS(ns, 'text');
  t.setAttribute('x', n.x + 10); t.setAttribute('y', n.y + 4); t.textContent = n.label;
  g.append(c, t); svg.appendChild(g);
  g.addEventListener('click', () => {{
    edgeEls.forEach(({{ e, el }}) => el.classList.toggle('hi', e.source === n.id || e.target === n.id));
    const up = G.edges.filter(e => e.target === n.id).map(e => byId[e.source].label);
    const dn = G.edges.filter(e => e.source === n.id).map(e => byId[e.target].label);
    info.innerHTML = '<h3>' + n.label + '</h3><code>' + (n.source_file || n.id) + '</code><p>' + (n.note || '') +
      '</p><p><strong>上游 (' + up.length + ')</strong><br/>' + (up.join('、') || '无') +
      '</p><p><strong>下游 (' + dn.length + ')</strong><br/>' + (dn.join('、') || '无') + '</p>';
  }});
}});
</script>
</body>
</html>
"""


def query_graph(graph, kind, query="", source="", target="", depth=2, level="auto"):
    """Run deterministic BFS, shortest-path, or node-explain queries on normalized graph data."""
    calls = graph.get("call_graph", {"nodes": [], "edges": []})
    function_mode = level == "function"
    if level == "auto" and kind == "path":
        file_ids = {n["id"] for n in graph["nodes"] if n["id"] == n["source_file"]}
        names = {n["label"] for n in calls["nodes"]} | {n["id"] for n in calls["nodes"]}
        function_mode = any(ref not in file_ids and ref.removesuffix("()") in names for ref in (source, target))
    if function_mode:
        graph = calls
    nodes = {n["id"]: n for n in graph["nodes"]}
    edges = graph["edges"]
    out_adj = defaultdict(list)
    in_adj = defaultdict(list)
    undir = defaultdict(list)
    for e in edges:
        out_adj[e["source"]].append(e)
        in_adj[e["target"]].append(e)
        undir[e["source"]].append((e["target"], e))
        undir[e["target"]].append((e["source"], e))

    def resolve_node(ref):
        key = str(ref or "").strip()
        if not key:
            return None
        if key in nodes:
            return key
        if function_mode:
            matches = [nid for nid, n in nodes.items() if n["label"] == key.removesuffix("()")]
            if len(matches) > 1:
                raise ValueError("存在同名函数，请使用函数节点 ID。")
            return matches[0] if matches else None
        low = key.lower().rstrip("()")
        for nid, n in nodes.items():
            if n["label"].lower().rstrip("()") == low or n["source_file"].lower() == low:
                return nid
        for nid, n in nodes.items():
            if any(s.lower() == low for s in n.get("symbols", [])):
                return nid
        for nid, n in nodes.items():
            if low in n["label"].lower() or low in n["source_file"].lower() or any(low in s.lower() for s in n.get("symbols", [])):
                return nid
        return None

    if kind == "path":
        src = resolve_node(source)
        dst = resolve_node(target)
        if not src or not dst:
            raise ValueError("未找到指定的起点或终点节点。")
        if src == dst:
            return {"kind": "path", "found": True, "directed": True, "node_ids": [src], "edges": [],
                    "summary": f"起点与终点均为 {nodes[src]['label']}。"}

        def bfs_path(use_directed):
            q = deque([(src, [src], [])])
            visited = {src}
            while q:
                cur, path_nodes, path_edges = q.popleft()
                neighbors = [(e["target"], e) for e in out_adj[cur]] if use_directed else undir[cur]
                for nxt, edge in neighbors:
                    if nxt in visited:
                        continue
                    next_nodes = path_nodes + [nxt]
                    next_edges = path_edges + [edge]
                    if nxt == dst:
                        return next_nodes, next_edges
                    visited.add(nxt)
                    q.append((nxt, next_nodes, next_edges))
            return None, None

        p_nodes, p_edges = bfs_path(True)
        directed = True
        if not p_nodes and not function_mode:
            p_nodes, p_edges = bfs_path(False)
            directed = False
        if not p_nodes:
            return {
                "kind": "path", "found": False, "directed": False, "node_ids": [src, dst], "edges": [],
                "summary": f"{nodes[src]['label']} 与 {nodes[dst]['label']} 之间未找到有向调用链。" if function_mode else "暂无连通路径。",
            }
        chain = " → ".join(nodes[nid]["label"] for nid in p_nodes)
        note = "函数调用链" if function_mode else ("有向依赖链" if directed else "无向连通路径")
        return {
            "kind": "path", "found": True, "directed": directed, "node_ids": p_nodes, "edges": p_edges,
            "summary": f"共 {len(p_edges)} 跳（{note}）：{chain}",
        }

    if kind == "explain":
        nid = resolve_node(source or query)
        if not nid:
            raise ValueError("未找到要解析的节点。")
        node = nodes[nid]
        ups = [e["source"] for e in in_adj[nid]]
        downs = [e["target"] for e in out_adj[nid]]
        rel_edges = in_adj[nid] + out_adj[nid]
        return {
            "kind": "explain",
            "node_ids": [nid, *ups, *downs],
            "edges": rel_edges,
            "summary": (
                f"{node['label']}（{node['source_file'] or node['id']}）："
                f"入度 {len(ups)}（上游引用）、出度 {len(downs)}（下游依赖）。{node.get('note', '')}"
            ),
        }

    # Default: BFS keyword search + neighborhood expansion
    term = str(query or "").strip().lower()
    if not term:
        raise ValueError("请输入节点名、文件路径或符号关键词。")
    seeds = [
        nid for nid, n in nodes.items()
        if term in n["label"].lower()
        or term in n["source_file"].lower()
        or term in n.get("note", "").lower()
        or any(term in sym.lower() for sym in n.get("symbols", []))
    ]
    if not seeds:
        return {"kind": "bfs", "node_ids": [], "edges": [], "summary": f"图谱中未匹配到「{query}」。"}
    hop_limit = max(1, min(3, int(depth or 2)))
    visited = set(seeds)
    frontier = deque((s, 0) for s in seeds)
    while frontier:
        cur, dist = frontier.popleft()
        if dist >= hop_limit:
            continue
        for nxt, _ in undir[cur]:
            if nxt not in visited:
                visited.add(nxt)
                frontier.append((nxt, dist + 1))
    sub_edges = [e for e in edges if e["source"] in visited and e["target"] in visited]
    return {
        "kind": "bfs",
        "node_ids": list(visited),
        "edges": sub_edges,
        "summary": f"命中 {len(seeds)} 个核心节点，{hop_limit} 跳邻域共关联 {len(visited)} 个节点、{len(sub_edges)} 条关系。",
    }
