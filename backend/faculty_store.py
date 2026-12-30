import os, re, json, ast, hmac, hashlib, time, zipfile, io, threading, zlib, urllib.request, urllib.error
import xml.etree.ElementTree as ET
try:
    from defusedxml import ElementTree as _DefusedET  # type: ignore
except ImportError:
    _DefusedET = None


def _safe_xml_fromstring(data: bytes):
    """Parse Office XML safely, blocking DTD/entity expansion (XXE)."""
    low = data.lower()
    if b"<!doctype" in low or b"<!entity" in low:
        raise ValueError("Unsafe XML declaration rejected.")
    if _DefusedET is not None:
        return _DefusedET.fromstring(data)
    return ET.fromstring(data)  # nosec B314 - DTD/ENTITY rejected above
from concurrent.futures import ThreadPoolExecutor, as_completed

_RAW_FAC_SECRET = (os.environ.get("PYRANK_DB_SECRET") or os.environ.get("PYRANK_AES_KEY") or os.environ.get("SESSION_SECRET") or os.environ.get("FLASK_SECRET_KEY") or "").strip()
FACULTY_SECRET = hashlib.sha256(("pirank-fac-v2:" + _RAW_FAC_SECRET).encode()).hexdigest()
_MAX_DECOMPRESSED_BYTES = 10 * 1024 * 1024
FACULTY_PASSWORD = (os.environ.get("FACULTY_PASSWORD") or "").strip()
FACULTY_ACCOUNTS = {
    "faculty01": {"id": "FACULTY01", "name": "Faculty Admin", "email": "faculty@mbu.asia", "role": "faculty"},
    "faculty@mbu.asia": {"id": "FACULTY01", "name": "Faculty Admin", "email": "faculty@mbu.asia", "role": "faculty"},
}

_LOCK = threading.Lock()
_TMP_FILE = os.path.join(os.environ.get("TMPDIR") or os.environ.get("TEMP") or "/tmp", "pyrank_faculty_data.json")
_BLOB_PREFIX = "fac_state_"
_STATE = {"exams": [], "submissions": []}
_LAST_SYNC_TS = 0.0
_SYNC_TTL_SEC = 1.5


def _blob_token() -> str:
    return (os.environ.get("BLOB_READ_WRITE_TOKEN") or "").strip()


def _blob_list_latest(tok: str) -> list[dict]:
    req = urllib.request.Request(
        f"https://blob.vercel-storage.com/?prefix={_BLOB_PREFIX}&limit=25",
        headers={"Authorization": f"Bearer {tok}", "x-api-version": "12", "User-Agent": "PiRank-Faculty/1.0"},
    )
    with urllib.request.urlopen(req, timeout=4.0) as resp:
        blobs = json.loads(resp.read().decode("utf-8")).get("blobs", [])
    blobs.sort(key=lambda b: b.get("pathname", ""), reverse=True)
    return blobs


def _blob_delete_urls(tok: str, urls: list[str]):
    if not urls:
        return
    try:
        req = urllib.request.Request(
            "https://blob.vercel-storage.com/delete",
            data=json.dumps({"urls": urls}).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {tok}",
                "x-api-version": "12",
                "content-type": "application/json",
                "User-Agent": "PiRank-Faculty/1.0",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=4.0) as resp:
            resp.read()
    except Exception:
        pass


def _load(force: bool = False):
    global _LAST_SYNC_TS
    now = time.monotonic()
    if not force and _LAST_SYNC_TS > 0 and (now - _LAST_SYNC_TS) < _SYNC_TTL_SEC:
        return
    tok = _blob_token()
    loaded = False
    if tok:
        try:
            blobs = _blob_list_latest(tok)
            if not blobs:
                loaded = True
            else:
                req = urllib.request.Request(
                    blobs[0]["url"],
                    headers={"Authorization": f"Bearer {tok}", "User-Agent": "PiRank-Faculty/1.0"},
                )
                with urllib.request.urlopen(req, timeout=4.0) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                    if isinstance(data, dict):
                        with _LOCK:
                            _STATE["exams"] = data.get("exams", [])
                            _STATE["submissions"] = data.get("submissions", [])
                        loaded = True
        except Exception:
            pass
    if not loaded:
        try:
            if os.path.exists(_TMP_FILE):
                with open(_TMP_FILE, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    if isinstance(data, dict):
                        with _LOCK:
                            _STATE["exams"] = data.get("exams", [])
                            _STATE["submissions"] = data.get("submissions", [])
        except Exception:
            pass
    _LAST_SYNC_TS = time.monotonic()


def _save():
    global _LAST_SYNC_TS
    with _LOCK:
        payload = json.dumps(_STATE, ensure_ascii=False).encode("utf-8")
    try:
        with open(_TMP_FILE, "wb") as f:
            f.write(payload)
    except Exception:
        pass
    tok = _blob_token()
    if tok:
        try:
            pname = f"{_BLOB_PREFIX}{int(time.time() * 1000)}.json"
            req = urllib.request.Request(
                f"https://blob.vercel-storage.com/?pathname={pname}",
                data=payload,
                headers={
                    "Authorization": f"Bearer {tok}",
                    "x-api-version": "12",
                    "x-add-random-suffix": "0",
                    "x-allow-overwrite": "1",
                    "x-vercel-blob-access": "private",
                    "content-type": "application/json",
                    "User-Agent": "PiRank-Faculty/1.0",
                },
                method="PUT",
            )
            with urllib.request.urlopen(req, timeout=6.0) as resp:
                resp.read()
            # Prune older snapshots in background so store stays tiny
            old_blobs = _blob_list_latest(tok)[2:]
            if old_blobs:
                _blob_delete_urls(tok, [b["url"] for b in old_blobs])
        except Exception:
            pass
    _LAST_SYNC_TS = time.monotonic()


_load(force=True)


def _fac_secret_ok() -> bool:
    return bool(_RAW_FAC_SECRET)


def make_faculty_token(fac_id: str) -> str:
    if not _fac_secret_ok():
        raise RuntimeError("Faculty signing secret is not configured.")
    exp = int(time.time()) + 86400 * 7
    payload = f"fac:{fac_id}:{exp}"
    sig = hmac.new(FACULTY_SECRET.encode(), payload.encode(), hashlib.sha256).hexdigest()[:24]
    return f"{payload}:{sig}"


def verify_faculty_token(token: str):
    if not token or not token.startswith("fac:"):
        return None
    parts = token.split(":")
    if len(parts) != 4:
        return None
    _, fac_id, exp_s, sig = parts
    try:
        if int(exp_s) < int(time.time()):
            return None
    except Exception:
        return None
    payload = f"fac:{fac_id}:{exp_s}"
    if not _fac_secret_ok():
        return None
    expected = hmac.new(FACULTY_SECRET.encode(), payload.encode(), hashlib.sha256).hexdigest()[:24]
    if not hmac.compare_digest(sig, expected):
        return None
    return FACULTY_ACCOUNTS.get(fac_id.lower()) or {"id": fac_id, "name": "Faculty Admin", "email": "faculty@mbu.asia", "role": "faculty"}


def authenticate_faculty(identifier: str, password: str):
    if not FACULTY_PASSWORD or not _fac_secret_ok():
        return None, None
    acc = FACULTY_ACCOUNTS.get((identifier or "").strip().lower())
    if not acc or not hmac.compare_digest(str(password or "").encode(), FACULTY_PASSWORD.encode()):
        return None, None
    return acc, make_faculty_token(acc["id"])


def _unescape_pdf_str(s: str) -> str:
    return (
        s.replace("\\n", "\n")
         .replace("\\r", "\n")
         .replace("\\t", " ")
         .replace("\\(", "(")
         .replace("\\)", ")")
         .replace("\\\\", "\\")
    )


def _extract_pdf_text(raw_bytes: bytes) -> str:
    lines: list[str] = []
    try:
        for m in re.finditer(rb"stream\r?\n(.*?)\r?\nendstream", raw_bytes, re.DOTALL):
            blob = m.group(1)
            try:
                _zd = zlib.decompressobj()
                blob = _zd.decompress(blob, 2 * 1024 * 1024)
            except Exception:
                pass
            text_stream = blob.decode("latin-1", errors="ignore")
            cur_line: list[str] = []
            token_re = re.compile(
                r"\[((?:[^\[\]]|\([^()]*\))*)\]\s*TJ"
                r"|\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj"
                r"|\b(T\*|TD|Td|TL|ET)\b"
            )
            for tm in token_re.finditer(text_stream):
                if tm.group(1) is not None:
                    arr_parts = re.findall(r"\(([^()\\]*(?:\\.[^()\\]*)*)\)|(-?\d+(?:\.\d+)?)", tm.group(1))
                    buf = []
                    for s_part, num_part in arr_parts:
                        if s_part:
                            buf.append(_unescape_pdf_str(s_part))
                        elif num_part:
                            try:
                                if float(num_part) < -180:
                                    buf.append(" ")
                            except Exception:
                                pass
                    seg = "".join(buf)
                    if seg:
                        cur_line.append(seg)
                elif tm.group(2) is not None:
                    seg = _unescape_pdf_str(tm.group(2))
                    if seg:
                        cur_line.append(seg)
                elif tm.group(3):
                    joined = "".join(cur_line).strip()
                    if joined:
                        lines.append(joined)
                    cur_line = []
            if cur_line:
                joined = "".join(cur_line).strip()
                if joined:
                    lines.append(joined)
    except Exception:
        pass
    return "\n".join(lines)


def extract_text_from_upload(filename: str, raw_bytes: bytes) -> str:
    name = (filename or "").lower()
    if not raw_bytes:
        return ""
    if name.endswith(".docx"):
        try:
            with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
                xml_name = "word/document.xml" if "word/document.xml" in zf.namelist() else next((n for n in zf.namelist() if n.endswith(".xml") and "document" in n), "")
                if xml_name:
                    with zf.open(xml_name) as _xf:
                        _xb = _xf.read(_MAX_DECOMPRESSED_BYTES + 1)
                    if len(_xb) > _MAX_DECOMPRESSED_BYTES:
                        raise ValueError("Document exceeds decompressed safety limit.")
                    root = _safe_xml_fromstring(_xb)
                    lines = []
                    num_counters: dict[str, int] = {}
                    for p in root.iter():
                        if p.tag.endswith("}p"):
                            texts = []
                            for node in p.iter():
                                if node.tag.endswith("}t") and node.text:
                                    texts.append(node.text)
                                elif node.tag.endswith("}br"):
                                    texts.append("\n")
                                elif node.tag.endswith("}tab"):
                                    texts.append("  ")
                            line_str = "".join(texts).strip()
                            if not line_str:
                                continue
                            num_pr = None
                            for child in p:
                                if child.tag.endswith("}pPr"):
                                    for sub in child:
                                        if sub.tag.endswith("}numPr"):
                                            num_pr = sub
                                            break
                            if num_pr is not None and not re.match(r"^(?:Q\d+|\d+[\.\):]|[A-Da-d][\.\)])", line_str):
                                ilvl, num_id = "0", "0"
                                for sub in num_pr:
                                    for k, v in sub.attrib.items():
                                        if k.endswith("}val") or k == "val":
                                            if sub.tag.endswith("}ilvl"):
                                                ilvl = v
                                            elif sub.tag.endswith("}numId"):
                                                num_id = v
                                key = f"{num_id}:{ilvl}"
                                num_counters[key] = num_counters.get(key, 0) + 1
                                idx_val = num_counters[key]
                                if ilvl == "0":
                                    num_counters[f"{num_id}:1"] = 0
                                    line_str = f"{idx_val}. {line_str}"
                                elif ilvl == "1" and 1 <= idx_val <= 4:
                                    line_str = f"{'ABCD'[idx_val - 1]}) {line_str}"
                            lines.append(line_str)
                    if lines:
                        return "\n".join(lines)
        except ValueError:
            raise
        except Exception:
            pass
    if name.endswith(".pptx"):
        try:
            lines = []
            total_read = 0
            with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
                slides = sorted([n for n in zf.namelist() if n.startswith("ppt/slides/slide") and n.endswith(".xml")])
                for s in slides:
                    with zf.open(s) as _sf:
                        _sb = _sf.read(_MAX_DECOMPRESSED_BYTES - total_read + 1)
                    total_read += len(_sb)
                    if total_read > _MAX_DECOMPRESSED_BYTES:
                        raise ValueError("Presentation exceeds decompressed safety limit.")
                    root = _safe_xml_fromstring(_sb)
                    for p in root.iter():
                        if p.tag.endswith("}p"):
                            texts = [t.text for t in p.iter() if t.tag.endswith("}t") and t.text]
                            if texts:
                                lines.append("".join(texts))
            if lines:
                return "\n".join(lines)
        except ValueError:
            raise
        except Exception:
            pass
    if name.endswith(".xlsx"):
        try:
            lines = []
            with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
                if "xl/sharedStrings.xml" in zf.namelist():
                    with zf.open("xl/sharedStrings.xml") as _xf:
                        _xb = _xf.read(_MAX_DECOMPRESSED_BYTES + 1)
                    if len(_xb) > _MAX_DECOMPRESSED_BYTES:
                        raise ValueError("Spreadsheet exceeds decompressed safety limit.")
                    root = _safe_xml_fromstring(_xb)
                    for si in root.iter():
                        if si.tag.endswith("}si"):
                            texts = [t.text for t in si.iter() if t.tag.endswith("}t") and t.text]
                            if texts:
                                lines.append(" ".join(texts))
            if lines:
                return "\n".join(lines)
        except ValueError:
            raise
        except Exception:
            pass
    if name.endswith(".pdf"):
        pdf_txt = _extract_pdf_text(raw_bytes)
        if pdf_txt.strip():
            return pdf_txt
    if b"\x00" in raw_bytes[:512]:
        ascii_runs = re.findall(rb"[ -~\r\n\t]{4,}", raw_bytes)
        if ascii_runs:
            return "\n".join(r.decode("latin-1", errors="ignore") for r in ascii_runs)
    return raw_bytes.decode("utf-8", errors="replace")


def _norm_opts(raw_opts) -> dict:
    keys = ["A", "B", "C", "D"]
    if isinstance(raw_opts, dict):
        return {k: str(raw_opts.get(k, f"Option {k}")).strip() for k in keys}
    lst = list(raw_opts) if isinstance(raw_opts, (list, tuple)) else []
    while len(lst) < 4:
        lst.append(f"Option {keys[len(lst)]}")
    return {keys[idx]: str(lst[idx]).strip() for idx in range(4)}


def _match_answer_to_letter(raw_ans: str, opts_dict: dict) -> str | None:
    s = (raw_ans or "").strip()
    if not s:
        return None
    m = re.match(r"^\(?([A-Da-d])\)?(?:[\.\)\:\s]|$)", s)
    if m:
        return m.group(1).upper()
    s_low = s.lower().strip("`'\" .")
    for k, v in opts_dict.items():
        if v.lower().strip("`'\" .") == s_low:
            return k
    for k, v in opts_dict.items():
        if s_low and len(s_low) >= 2 and s_low in v.lower():
            return k
    return None


def _fast_eval_safe_expr(code: str) -> str | None:
    """Ultra-fast (<0.5ms) in-process safe AST evaluator for simple Python expressions / print(...)."""
    src = (code or "").strip()
    if not src or len(src) > 300:
        return None
    try:
        tree = ast.parse(src, mode="exec")
    except SyntaxError:
        return None
    if len(tree.body) != 1:
        return None
    stmt = tree.body[0]
    if not isinstance(stmt, ast.Expr):
        return None
    expr = stmt.value
    if isinstance(expr, ast.Call) and isinstance(expr.func, ast.Name) and expr.func.id == "print" and not expr.keywords:
        if len(expr.args) == 1:
            expr = expr.args[0]
        else:
            return None
    allowed_nodes = (
        ast.Constant, ast.List, ast.Tuple, ast.Dict, ast.Set,
        ast.BinOp, ast.UnaryOp, ast.BoolOp, ast.Compare, ast.Subscript, ast.Slice,
        ast.Add, ast.Sub, ast.Mult, ast.Div, ast.FloorDiv, ast.Mod, ast.Pow,
        ast.USub, ast.UAdd, ast.Not, ast.And, ast.Or,
        ast.Eq, ast.NotEq, ast.Lt, ast.LtE, ast.Gt, ast.GtE, ast.In, ast.NotIn,
        ast.Call, ast.Name, ast.Load,
    )
    safe_funcs = {"len": len, "abs": abs, "min": min, "max": max, "sum": sum, "sorted": sorted, "int": int, "float": float, "str": str, "bool": bool, "list": list, "tuple": tuple, "set": set, "round": round, "type": lambda x: type(x).__name__}
    for node in ast.walk(expr):
        if not isinstance(node, allowed_nodes):
            return None
        if isinstance(node, ast.Name) and node.id not in safe_funcs:
            return None
        if isinstance(node, ast.Call) and not (isinstance(node.func, ast.Name) and node.func.id in safe_funcs):
            return None
        if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Pow):
            if not (isinstance(node.right, ast.Constant) and isinstance(node.right.value, (int, float)) and abs(node.right.value) <= 100):
                return None
    def _eval_node(n):
        if isinstance(n, ast.Constant):
            return n.value
        if isinstance(n, ast.List):
            return [_eval_node(e) for e in n.elts]
        if isinstance(n, ast.Tuple):
            return tuple(_eval_node(e) for e in n.elts)
        if isinstance(n, ast.Set):
            return {_eval_node(e) for e in n.elts}
        if isinstance(n, ast.Dict):
            return {_eval_node(k): _eval_node(v) for k, v in zip(n.keys, n.values)}
        if isinstance(n, ast.UnaryOp):
            v = _eval_node(n.operand)
            if isinstance(n.op, ast.USub): return -v
            if isinstance(n.op, ast.UAdd): return +v
            if isinstance(n.op, ast.Not): return not v
        if isinstance(n, ast.BinOp):
            l, r = _eval_node(n.left), _eval_node(n.right)
            if isinstance(n.op, ast.Add): return l + r
            if isinstance(n.op, ast.Sub): return l - r
            if isinstance(n.op, ast.Mult): return l * r
            if isinstance(n.op, ast.Div): return l / r
            if isinstance(n.op, ast.FloorDiv): return l // r
            if isinstance(n.op, ast.Mod): return l % r
            if isinstance(n.op, ast.Pow):
                if not isinstance(r, (int, float)) or abs(r) > 100:
                    raise ValueError("Exponent out of range")
                return l ** r
        if isinstance(n, ast.BoolOp):
            if isinstance(n.op, ast.And):
                res = True
                for val_n in n.values:
                    res = _eval_node(val_n)
                    if not res: return res
                return res
            if isinstance(n.op, ast.Or):
                res = False
                for val_n in n.values:
                    res = _eval_node(val_n)
                    if res: return res
                return res
        if isinstance(n, ast.Compare):
            left = _eval_node(n.left)
            for op, comp in zip(n.ops, n.comparators):
                right = _eval_node(comp)
                if isinstance(op, ast.Eq): ok = left == right
                elif isinstance(op, ast.NotEq): ok = left != right
                elif isinstance(op, ast.Lt): ok = left < right
                elif isinstance(op, ast.LtE): ok = left <= right
                elif isinstance(op, ast.Gt): ok = left > right
                elif isinstance(op, ast.GtE): ok = left >= right
                elif isinstance(op, ast.In): ok = left in right
                elif isinstance(op, ast.NotIn): ok = left not in right
                else: raise ValueError("Unsupported comparison")
                if not ok: return False
                left = right
            return True
        if isinstance(n, ast.Subscript):
            obj = _eval_node(n.value)
            if isinstance(n.slice, ast.Slice):
                lo = _eval_node(n.slice.lower) if n.slice.lower is not None else None
                hi = _eval_node(n.slice.upper) if n.slice.upper is not None else None
                st = _eval_node(n.slice.step) if n.slice.step is not None else None
                return obj[lo:hi:st]
            return obj[_eval_node(n.slice)]
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id in safe_funcs and not n.keywords:
            return safe_funcs[n.func.id](*[_eval_node(a) for a in n.args])
        if isinstance(n, ast.Name) and n.id in safe_funcs:
            return safe_funcs[n.id]
        raise ValueError("Unsupported AST node")

    try:
        return str(_eval_node(expr))
    except Exception:
        return None


def _extract_python_snippet(q_text: str) -> str:
    pm = re.search(r"(print\([^\n]+\))", q_text)
    if pm:
        return pm.group(1).strip()
    lines = q_text.splitlines()
    if len(lines) >= 2:
        body = "\n".join(lines[1:]).strip()
        if any(tok in body for tok in ("print(", "def ", "for ", "while ", "if ", "==", "+=", "-=")):
            return body
    return ""


def _auto_solve_python_mcq(q_text: str, opts_dict: dict, allow_subprocess: bool = True) -> tuple[str | None, str]:
    code_candidate = _extract_python_snippet(q_text)
    if not code_candidate:
        return None, ""
    fast_out = _fast_eval_safe_expr(code_candidate)
    if fast_out is not None:
        matched = _match_answer_to_letter(fast_out, opts_dict)
        if matched:
            return matched, f"Auto-verified via Python evaluator: output is `{fast_out}`."
    if not allow_subprocess:
        return None, ""
    try:
        from backend import judge
        if judge.check_safety(code_candidate):
            return None, ""
        r = judge.run_single(code_candidate, "", timeout_sec=0.6)
        if r.get("ok"):
            out = (r.get("stdout") or "").strip()
            if out:
                matched = _match_answer_to_letter(out, opts_dict)
                if matched:
                    return matched, f"Auto-verified via Python runtime: output is `{out}`."
        elif r.get("error_type"):
            for k, v in opts_dict.items():
                if "error" in v.lower() or r["error_type"].lower() in v.lower():
                    return k, f"Auto-verified: raises {r['error_type']}."
    except Exception:
        pass
    return None, ""


def _extract_inline_marks(text: str) -> tuple[str, int | None]:
    patterns = [
        r"\s*[\(\[]\s*(\d{1,3})\s*(?:marks?|m|pts?|points?)\s*[\)\]]\s*$",
        r"\s*[\-—:]\s*(\d{1,3})\s*(?:marks?|pts?|points?)\s*$",
    ]
    for pat in patterns:
        m = re.search(pat, text, re.IGNORECASE)
        if m:
            val = max(1, min(100, int(m.group(1))))
            cleaned = (text[:m.start()] + text[m.end():]).strip()
            return cleaned, val
    return text, None


def _extract_section_marks_each(line: str) -> int | None:
    m_mul = re.search(r"\d+\s*[x×\*]\s*(\d{1,3})\s*(?:=\s*\d+)?\s*(?:marks?|m)\b", line, re.IGNORECASE)
    if m_mul:
        return max(1, min(100, int(m_mul.group(1))))
    m_each = re.search(r"(\d{1,3})\s*(?:marks?|m|pts?|points?)\s*(?:each|per\s+question)\b", line, re.IGNORECASE)
    if m_each:
        return max(1, min(100, int(m_each.group(1))))
    return None


def _extract_answer_key_map(text: str) -> dict[int, str]:
    key_map: dict[int, str] = {}
    m = re.search(r"(?im)^(?:#+\s*)?answer\s*key\b.*$", text)
    if not m:
        return key_map
    tail = text[m.start():]
    for km in re.finditer(r"\b(?:Q\s*)?(\d{1,3})\s*[\.\)\-:]\s*\(?([A-Da-d])\)?\b", tail):
        key_map[int(km.group(1))] = km.group(2).upper()
    return key_map


def _classify_exam_type(mcqs: list, pseudo: list, coding: list) -> str:
    has_m, has_p, has_c = bool(mcqs), bool(pseudo), bool(coding)
    if has_m and has_p and has_c:
        return "Full Hybrid Assessment"
    if has_m and has_c:
        return "MCQ + Coding Assessment"
    if has_c and not has_m and not has_p:
        return "Coding Assessment"
    if has_p and not has_m and not has_c:
        return "Pseudocode Assessment"
    if has_m and has_p:
        return "MCQ + Pseudocode Assessment"
    return "MCQ Assessment"


def _normalize_exam(obj: dict, fallback_title: str) -> dict:
    _load()
    exam_id = str(obj.get("id") or f"FAC-{len(_STATE['exams']) + 1:02d}")
    mcqs = []
    for idx, q in enumerate(obj.get("mcqs") or []):
        if not isinstance(q, dict):
            continue
        opts = _norm_opts(q.get("options"))
        ans_raw = q.get("ans") if q.get("ans") in ("A", "B", "C", "D") else ("ABCD"[int(q.get("answer", 0)) % 4] if isinstance(q.get("answer"), int) else _match_answer_to_letter(str(q.get("answer") or ""), opts) or "A")
        mcqs.append({
            "id": str(q.get("id") or f"{exam_id}-M{idx+1}"),
            "part": int(q.get("part") or 1),
            "topic": str(q.get("topic") or "Python"),
            "marks": max(1, min(50, int(q.get("marks") or 1))),
            "q": str(q.get("q") or q.get("question") or f"Question {idx+1}"),
            "options": opts,
            "ans": ans_raw,
            "explanation": str(q.get("explanation") or ""),
        })
    pseudocode = []
    for idx, q in enumerate(obj.get("pseudocode") or []):
        if not isinstance(q, dict):
            continue
        opts = _norm_opts(q.get("options"))
        ans_raw = q.get("ans") if q.get("ans") in ("A", "B", "C", "D") else ("ABCD"[int(q.get("answer", 0)) % 4] if isinstance(q.get("answer"), int) else _match_answer_to_letter(str(q.get("answer") or ""), opts) or "A")
        pseudocode.append({
            "id": str(q.get("id") or f"{exam_id}-P{idx+1}"),
            "part": int(q.get("part") or 1),
            "topic": str(q.get("topic") or "Pseudocode"),
            "marks": max(1, min(50, int(q.get("marks") or 1))),
            "q": str(q.get("q") or q.get("question") or f"Pseudocode {idx+1}"),
            "options": opts,
            "ans": ans_raw,
            "explanation": str(q.get("explanation") or ""),
        })
    coding = []
    for idx, c in enumerate(obj.get("coding") or []):
        if not isinstance(c, dict):
            continue
        raw_samples = c.get("samples") or [{"label": "Sample 1", "stdin": c.get("input", ""), "expected": c.get("output", "")}]
        norm_samples = []
        for si, s in enumerate(raw_samples):
            if isinstance(s, dict):
                norm_samples.append({
                    "label": str(s.get("label") or f"Sample {si+1}"),
                    "stdin": str(s.get("stdin") if s.get("stdin") is not None else s.get("input", "")),
                    "expected": str(s.get("expected") if s.get("expected") is not None else s.get("output", "")),
                })
        coding.append({
            "id": str(c.get("id") or f"{exam_id}-C{idx+1}"),
            "part": int(c.get("part") or 1),
            "part_title": str(c.get("part_title") or "Python Coding"),
            "difficulty": str(c.get("difficulty") or "Medium"),
            "exam_marks": max(1, min(100, int(c.get("exam_marks") or c.get("marks") or 10))),
            "title": str(c.get("title") or f"Coding Q{idx+1}")[:80],
            "prompt": str(c.get("prompt") or c.get("description") or ""),
            "input_format": str(c.get("input_format") or "Standard input"),
            "constraints": str(c.get("constraints") or "Time limit: 2.5 seconds"),
            "output_format": str(c.get("output_format") or "Standard output"),
            "samples": norm_samples or [{"label": "Sample 1", "stdin": "", "expected": ""}],
            "solution_code": str(c.get("solution_code") or ""),
            "hidden": c.get("hidden") or [],
        })
    exam_type = str(obj.get("exam_type") or _classify_exam_type(mcqs, pseudocode, coding))
    total_marks = sum(q["marks"] for q in mcqs) + sum(q["marks"] for q in pseudocode) + sum(c["exam_marks"] for c in coding)
    return {
        "id": exam_id,
        "title": str(obj.get("title") or fallback_title),
        "exam_type": exam_type,
        "subtitle": f"{exam_type} · {len(mcqs)} MCQ · {len(pseudocode)} Pseudo · {len(coding)} Code · {total_marks} Marks",
        "difficulty": str(obj.get("difficulty") or "Assessment"),
        "duration_min": max(5, min(180, int(obj.get("duration_min") or 45))),
        "total_marks": total_marks,
        "published": bool(obj.get("published", True)),
        "topics": obj.get("topics") or ["Python", "Assessment"],
        "is_faculty": True,
        "roll_from": str(obj.get("roll_from") or "").strip().upper(),
        "roll_to": str(obj.get("roll_to") or "").strip().upper(),
        "mcqs": mcqs,
        "pseudocode": pseudocode,
        "coding": coding,
        "created_at": int(obj.get("created_at") or time.time()),
    }


def parse_exam_document(filename: str, text: str) -> dict:
    _load()
    base_title = os.path.splitext(os.path.basename(filename or "Faculty Assessment"))[0].replace("_", " ").strip() or "Faculty Python Assessment"
    stripped = (text or "").strip()
    if stripped.startswith("{"):
        try:
            obj = json.loads(stripped)
            if isinstance(obj, dict) and (obj.get("mcqs") or obj.get("coding") or obj.get("pseudocode")):
                return _normalize_exam(obj, base_title)
        except Exception:
            pass

    answer_key_map = _extract_answer_key_map(stripped)
    ak_match = re.search(r"(?im)^(?:#+\s*)?answer\s*key\b.*$", stripped)
    body_text = stripped[:ak_match.start()].strip() if ak_match else stripped

    title = base_title
    duration_min = 45
    roll_from, roll_to = "", ""
    mcqs, pseudocode, coding = [], [], []
    section = "mcq"
    section_marks_mcq = 1
    section_marks_pseudo = 1
    section_marks_coding = 10
    exam_id = f"FAC-{len(_STATE['exams']) + 1:02d}"
    q_counter = 0

    pending_mcq_evals: list[tuple[dict, str, dict]] = []
    pending_code_evals: list[tuple[dict, str, str]] = []

    lines = [ln.rstrip() for ln in body_text.splitlines()]
    i = 0
    while i < len(lines):
        ln = lines[i].strip()
        low = ln.lower()
        if not ln:
            i += 1
            continue
        if low.startswith(("title:", "exam:", "exam title:", "assessment:")):
            title = ln.split(":", 1)[1].strip() or title
            i += 1
            continue
        if low.startswith(("duration:", "time:", "time limit:")):
            m = re.search(r"(\d+)", ln)
            if m:
                val = int(m.group(1))
                if "hour" in low or "hr" in low:
                    val *= 60
                duration_min = max(5, min(180, val))
            i += 1
            continue
        if low.startswith(("from roll:", "roll from:", "start roll:")):
            roll_from = ln.split(":", 1)[1].strip().upper()
            i += 1
            continue
        if low.startswith(("to roll:", "roll to:", "end roll:")):
            roll_to = ln.split(":", 1)[1].strip().upper()
            i += 1
            continue
        if ("section b" in low or "part b" in low) or ("pseudocode" in low and ("section" in low or "part" in low or ln.startswith("#"))):
            section = "pseudo"
            sm = _extract_section_marks_each(ln)
            if sm:
                section_marks_pseudo = sm
            i += 1
            continue
        if ("section c" in low or "part c" in low) or ("coding" in low and ("section" in low or "part" in low or ln.startswith("#"))):
            section = "coding"
            sm = _extract_section_marks_each(ln)
            if sm:
                section_marks_coding = sm
            i += 1
            continue
        if ("section a" in low or "part a" in low) or ("mcq" in low and ("section" in low or "part" in low or ln.startswith("#"))):
            section = "mcq"
            sm = _extract_section_marks_each(ln)
            if sm:
                section_marks_mcq = sm
            i += 1
            continue

        qm = re.match(r"^(?:Q(?:uestion)?\s*\.?\s*(\d+)|(\d+))[\.\):]\s*(.+)$", ln, re.IGNORECASE)
        if qm:
            q_num = int(qm.group(1) or qm.group(2) or (q_counter + 1))
            q_counter += 1
            raw_q_head = qm.group(3).strip()
            q_head_clean, inline_marks = _extract_inline_marks(raw_q_head)
            q_text = q_head_clean
            opts_map = {}
            ans_raw = ""
            marked_correct = None
            explanation = ""
            inp, out = "", ""
            explicit_marks = inline_marks
            sol_lines = []
            in_sol = False

            j = i + 1
            while j < len(lines):
                nxt = lines[j].strip()
                nxt_low = nxt.lower()
                if not nxt:
                    if in_sol:
                        sol_lines.append("")
                    j += 1
                    continue
                if re.match(r"^(?:Q(?:uestion)?\s*\.?\s*\d+|\d+)[\.\):]\s+", nxt, re.IGNORECASE) or nxt_low.startswith(("section ", "part ", "# section", "# part")):
                    break
                if nxt.startswith("```"):
                    in_sol = not in_sol
                    j += 1
                    continue
                if in_sol:
                    sol_lines.append(lines[j])
                    j += 1
                    continue

                inline_opts = re.findall(
                    r"(?:^|\s)(\*?\(?[A-Da-d]\)?[\.\)])\s+(.+?)(?=\s+\*?\(?[A-Da-d]\)?[\.\)]\s+|$)",
                    nxt,
                )
                if len(inline_opts) >= 2:
                    for tag, val in inline_opts:
                        ltr = re.search(r"[A-Da-d]", tag).group(0).upper()
                        clean_val = val.strip()
                        if tag.startswith("*") or clean_val.startswith("*") or clean_val.endswith("*") or "(correct)" in clean_val.lower() or "[correct]" in clean_val.lower():
                            marked_correct = ltr
                            clean_val = re.sub(r"(?i)\s*[\(\[]correct[\)\]]", "", clean_val).strip("*").strip()
                        opts_map[ltr] = clean_val
                    j += 1
                    continue

                om = re.match(r"^(\*?)\(?([A-Da-d])\)?[\.\):]\s*(.+)$", nxt)
                if om:
                    ltr = om.group(2).upper()
                    clean_val = om.group(3).strip()
                    if om.group(1) == "*" or clean_val.startswith("*") or clean_val.endswith("*") or "(correct)" in clean_val.lower() or "[correct]" in clean_val.lower():
                        marked_correct = ltr
                        clean_val = re.sub(r"(?i)\s*[\(\[]correct[\)\]]", "", clean_val).strip("*").strip()
                    opts_map[ltr] = clean_val
                elif nxt_low.startswith(("answer:", "ans:", "correct:", "correct answer:", "key:")):
                    ans_raw = nxt.split(":", 1)[1].strip()
                elif nxt_low.startswith(("explanation:", "exp:", "reason:")):
                    explanation = nxt.split(":", 1)[1].strip()
                elif nxt_low.startswith(("input:", "sample input:")):
                    inp = nxt.split(":", 1)[1].strip()
                elif nxt_low.startswith(("output:", "sample output:", "expected output:")):
                    out = nxt.split(":", 1)[1].strip()
                elif nxt_low.startswith(("marks:", "points:", "weightage:")):
                    mm = re.search(r"(\d+)", nxt)
                    if mm:
                        explicit_marks = max(1, min(100, int(mm.group(1))))
                elif nxt_low.startswith(("solution:", "code:")):
                    rem = nxt.split(":", 1)[1].strip()
                    if rem:
                        sol_lines.append(rem)
                    in_sol = True
                else:
                    if not opts_map:
                        clean_nxt, line_m = _extract_inline_marks(nxt)
                        if line_m and explicit_marks is None:
                            explicit_marks = line_m
                        q_text += "\n" + clean_nxt
                j += 1

            is_coding = (section == "coding") or (
                not opts_map and (
                    inp or out or sol_lines
                    or "write a python" in q_text.lower()
                    or "write a program" in q_text.lower()
                    or "write a function" in q_text.lower()
                    or "implement " in q_text.lower()
                )
            )
            if is_coding:
                sol_code = "\n".join(sol_lines).strip()
                c_marks = explicit_marks if explicit_marks is not None else section_marks_coding
                c_item = {
                    "id": f"{exam_id}-C{len(coding)+1}",
                    "part": 1,
                    "part_title": "Python Coding",
                    "difficulty": "Medium",
                    "exam_marks": c_marks,
                    "title": q_text.splitlines()[0][:80],
                    "prompt": q_text,
                    "input_format": "Standard input",
                    "constraints": "Time limit: 2.5 seconds",
                    "output_format": "Standard output",
                    "samples": [{"label": "Sample 1", "stdin": inp, "expected": out}],
                    "solution_code": sol_code,
                    "hidden": [],
                }
                coding.append(c_item)
                if sol_code and not out:
                    pending_code_evals.append((c_item, sol_code, inp))
            else:
                opts_dict = _norm_opts(opts_map if opts_map else ["True", "False", "Error", "None"])
                resolved_ans = marked_correct or _match_answer_to_letter(ans_raw, opts_dict) or answer_key_map.get(q_num)
                needs_subproc = False
                if not resolved_ans:
                    auto_ans, auto_exp = _auto_solve_python_mcq(q_text, opts_dict, allow_subprocess=False)
                    if auto_ans:
                        resolved_ans = auto_ans
                        if not explanation:
                            explanation = auto_exp
                    elif _extract_python_snippet(q_text):
                        needs_subproc = True
                q_marks = explicit_marks if explicit_marks is not None else (section_marks_pseudo if section == "pseudo" else section_marks_mcq)
                item = {
                    "id": f"{exam_id}-{'P' if section == 'pseudo' else 'M'}{(len(pseudocode) if section == 'pseudo' else len(mcqs)) + 1}",
                    "part": 1,
                    "topic": "Pseudocode" if section == "pseudo" else "Python",
                    "marks": q_marks,
                    "q": q_text,
                    "options": opts_dict,
                    "ans": resolved_ans or "A",
                    "explanation": explanation,
                }
                if needs_subproc:
                    pending_mcq_evals.append((item, q_text, opts_dict))
                if section == "pseudo":
                    pseudocode.append(item)
                else:
                    mcqs.append(item)
            i = j
            continue
        i += 1

    if pending_mcq_evals or pending_code_evals:
        deadline = time.monotonic() + 2.5
        def _eval_mcq(entry):
            it, qt, od = entry
            if time.monotonic() > deadline:
                return
            ans, exp = _auto_solve_python_mcq(qt, od, allow_subprocess=True)
            if ans:
                it["ans"] = ans
                if not it.get("explanation") and exp:
                    it["explanation"] = exp

        def _eval_code(entry):
            cit, scode, sinp = entry
            if time.monotonic() > deadline:
                return
            try:
                from backend import judge
                if not judge.check_safety(scode):
                    rr = judge.run_single(scode, sinp + ("\n" if sinp else ""), timeout_sec=0.8)
                    if rr.get("ok"):
                        cit["samples"][0]["expected"] = (rr.get("stdout") or "").strip()
            except Exception:
                pass

        with ThreadPoolExecutor(max_workers=6) as pool:
            futs = [pool.submit(_eval_mcq, e) for e in pending_mcq_evals[:12]]
            futs += [pool.submit(_eval_code, e) for e in pending_code_evals[:6]]
            try:
                for f in as_completed(futs, timeout=2.8):
                    try:
                        f.result()
                    except Exception:
                        pass
            except Exception:
                pass

    if not mcqs and not pseudocode and not coding and body_text:
        coding.append({
            "id": f"{exam_id}-C1",
            "part": 1,
            "part_title": "Python Coding",
            "difficulty": "Medium",
            "exam_marks": section_marks_coding,
            "title": title[:80],
            "prompt": body_text[:6000],
            "input_format": "As described in instructions",
            "constraints": "Time limit: 2.5 seconds",
            "output_format": "As described in instructions",
            "samples": [{"label": "Sample 1", "stdin": "", "expected": ""}],
            "solution_code": "",
            "hidden": [],
        })

    exam_type = _classify_exam_type(mcqs, pseudocode, coding)
    total_marks = sum(q["marks"] for q in mcqs) + sum(q["marks"] for q in pseudocode) + sum(c["exam_marks"] for c in coding)
    return {
        "id": exam_id,
        "title": title,
        "exam_type": exam_type,
        "subtitle": f"{exam_type} · {len(mcqs)} MCQ · {len(pseudocode)} Pseudo · {len(coding)} Code · {total_marks} Marks",
        "difficulty": "Assessment",
        "duration_min": duration_min,
        "total_marks": total_marks,
        "published": True,
        "topics": ["Python", exam_type],
        "is_faculty": True,
        "roll_from": roll_from,
        "roll_to": roll_to,
        "mcqs": mcqs,
        "pseudocode": pseudocode,
        "coding": coding,
        "created_at": int(time.time()),
    }


def save_faculty_exam(exam: dict):
    _load(force=True)
    with _LOCK:
        _STATE["exams"] = [e for e in _STATE["exams"] if e["id"] != exam["id"]]
        _STATE["exams"].insert(0, exam)
    _save()
    return exam


def delete_faculty_exam(exam_id: str) -> bool:
    _load(force=True)
    with _LOCK:
        before = len(_STATE["exams"])
        _STATE["exams"] = [e for e in _STATE["exams"] if e["id"] != exam_id]
        changed = len(_STATE["exams"]) < before
    if changed:
        _save()
    return changed


def toggle_faculty_exam_publish(exam_id: str):
    _load(force=True)
    target = None
    with _LOCK:
        for e in _STATE["exams"]:
            if e["id"] == exam_id:
                e["published"] = not bool(e.get("published", True))
                target = dict(e)
                break
    if target is not None:
        _save()
    return target


def list_faculty_exams():
    _load()
    with _LOCK:
        return list(_STATE["exams"])


def get_faculty_exam(exam_id: str):
    _load()
    with _LOCK:
        for ex in _STATE["exams"]:
            if ex["id"] == exam_id:
                return ex
    return None


def is_roll_allowed(roll_no: str, roll_from: str, roll_to: str) -> bool:
    rf = (roll_from or "").strip().upper()
    rt = (roll_to or "").strip().upper()
    if not rf and not rt:
        return True
    rn = (roll_no or "").strip().upper()
    if not rn:
        return False
    if rf and rt and rf > rt:
        rf, rt = rt, rf
    if rf and rn < rf:
        return False
    if rt and rn > rt:
        return False
    return True


def list_student_exams(roll_no: str):
    _load()
    with _LOCK:
        exams = list(_STATE["exams"])
    return [
        ex for ex in exams
        if ex.get("published", True) and is_roll_allowed(roll_no, ex.get("roll_from", ""), ex.get("roll_to", ""))
    ]


def record_faculty_submission(mock_id: str, user: dict, total_score: int, max_score: int, status: str):
    _load(force=True)
    with _LOCK:
        _STATE["submissions"].insert(0, {
            "mock_id": mock_id,
            "roll_number": user.get("roll_no") or user.get("roll_number") or user.get("username") or "",
            "name": user.get("full_name") or user.get("name") or "",
            "year": user.get("year") or "",
            "score": total_score,
            "max_score": max_score,
            "status": status,
            "submitted_at": int(time.time()),
        })
    _save()


def list_faculty_results(mock_id: str = ""):
    _load()
    with _LOCK:
        subs = list(_STATE["submissions"])
    if mock_id:
        return [s for s in subs if s["mock_id"] == mock_id]
    return subs
