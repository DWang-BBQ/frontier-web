"""Direct function calls. Keep symbol identity independent of the file canvas."""
import ast
import re
from collections import Counter, defaultdict
from pathlib import PurePosixPath

# Mask comments, strings and preprocessor directives without moving line numbers.
_MASK = re.compile(r"""//[^\n]*|/\*[\s\S]*?\*/|^[ \t]*\#(?:\\\n|[^\n])*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`""", re.M)
_JS_DEF = re.compile(
    r"\bfunction\s+(\w+)\s*\([^;{}]*\)\s*(?::[^;{}]+)?\s*\{"
    r"|\b(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s+)?(?:\([^;{}]*\)|\w+)\s*=>\s*\{"
)
_CALL = re.compile(r"(?<![.>\w])([a-zA-Z_]\w*)\s*\(")


def braced_definitions(text, pattern=_JS_DEF):
    text = _MASK.sub(lambda m: re.sub(r"[^\n]", " ", m[0]), text)
    stack, ends = [], {}
    for m in re.finditer(r"[{}]", text):
        if m[0] == "{":
            stack.append(m.start())
        elif stack:
            ends[stack.pop()] = m.start()
    for m in pattern.finditer(text):
        start = m.end() - 1
        if start not in ends:
            continue
        name = next(g for g in m.groups() if g)
        if name in ("if", "switch", "while", "for", "catch"):
            continue
        body = text[m.end():ends[start]]
        # Nested JS closures have their own caller. Avoid attributing them to the parent.
        if pattern is _JS_DEF and ("=>" in body or "function " in body):
            body = ""
        yield name, text.count("\n", 0, m.start()) + 1, _CALL.findall(body), "static" in m[0].split()


def python_definitions(tree):
    for fn in ast.walk(tree):
        if not isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        calls = []
        pending = list(fn.body)
        while pending:
            node = pending.pop()
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)):
                continue
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
                calls.append(node.func.id)
            pending.extend(ast.iter_child_nodes(node))
        yield fn.name, fn.lineno, calls, False


def static_calls(parsed, families):
    nodes, links = [], []
    local, exported = defaultdict(list), defaultdict(list)
    for file, info in parsed.items():
        for index, (name, line, _, private) in enumerate(info["functions"]):
            uid = f"{file}:{line}:{index}"
            nodes.append({"id": uid, "label": name, "source_file": file, "source_location": f"L{line}", "kind": "function"})
            local[file, name].append(uid)
            if not private or PurePosixPath(file).suffix in (".h", ".hpp"):
                exported[families[info["lang"]], name].append(uid)
    for file, info in parsed.items():
        for index, (_, line, calls, _) in enumerate(info["functions"]):
            for name, count in Counter(calls).items():
                targets = local.get((file, name)) or exported.get((families[info["lang"]], name), [])
                # No speculative fan-out to multiple same-named functions.
                if len(targets) == 1:
                    links.append({"source": f"{file}:{line}:{index}", "target": targets[0],
                                  "relation": "calls", "weight": count, "confidence": "INFERRED"})
    return {"nodes": nodes, "links": links}


def _endpoint(value):
    if isinstance(value, dict):
        value = value.get("id")
    return str(value).strip() if value is not None else ""


def call_graph(raw_nodes, raw_links, normalize_confidence):
    """Use only calls with two symbol endpoints, never infer a pair from file-level symbols."""
    links, participants = [], set()
    for link in raw_links:
        if not isinstance(link, dict):
            continue
        relation = link.get("relation") or link.get("type") or link.get("label")
        if str(relation).lower() not in ("calls", "call"):
            continue
        src, dst = _endpoint(link.get("source")), _endpoint(link.get("target"))
        participants.update((src, dst))
        links.append((src, dst, link))

    nodes = {}
    for item in raw_nodes:
        if not isinstance(item, dict):
            continue
        uid = _endpoint(item.get("id", item.get("name")))
        file = str(item.get("source_file") or item.get("file") or item.get("path") or "").replace("\\", "/")
        label = str(item.get("label") or item.get("name") or item.get("symbol") or uid).strip()
        kind = str(item.get("kind") or item.get("type") or item.get("node_type") or "").lower()
        explicit = kind in ("function", "method", "function_definition", "function_declaration")
        if not uid or not label or kind in ("file", "module", "class", "document", "macro"):
            continue
        looks_like_file = uid == file or label in (file, PurePosixPath(file).name) or PurePosixPath(label).suffix.lower() in (
            ".h", ".hpp", ".c", ".cpp", ".cc", ".cxx", ".py", ".ts", ".js", ".tsx", ".jsx", ".mjs", ".md"
        )
        if not explicit and (uid not in participants or looks_like_file):
            continue
        nodes[uid] = {"id": uid, "label": label.removesuffix("()"), "source_file": file,
                      "source_location": str(item.get("source_location") or item.get("line") or "")}

    pairs = {}
    for src, dst, link in links:
        if src not in nodes or dst not in nodes:
            continue
        confidence = normalize_confidence(link.get("confidence"))
        weight = link.get("weight")
        weight = max(1, int(weight)) if isinstance(weight, (float, int)) and weight > 0 else 1
        prev = pairs.get((src, dst))
        if prev:
            prev["weight"] += weight
            if confidence == "EXTRACTED":
                prev["confidence"] = confidence
        else:
            pairs[src, dst] = {"source": src, "target": dst, "relation": "calls",
                               "confidence": confidence, "weight": weight}
    return {"nodes": list(nodes.values()), "edges": list(pairs.values())}
