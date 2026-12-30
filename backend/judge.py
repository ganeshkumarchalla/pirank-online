import ast
import concurrent.futures
import hashlib
import json
import math
import os
import re
import subprocess
import sys
import tempfile
import threading
import time

_EVAL_CACHE = {}
_EVAL_CACHE_LOCK = threading.Lock()
_EVAL_CACHE_TTL = 180.0
_EXEC_SEMAPHORE = threading.BoundedSemaphore(8)


class JudgeBusyError(Exception):
    pass


def _is_cacheable_code(code: str) -> bool:
    low = code.lower()
    return not any(tok in low for tok in ('open(', 'random', 'time', 'datetime'))

MAX_CODE_CHARS = 16_384
MAX_STDIN_CHARS = 16_384
MAX_AST_NODES = 2_500

SAFE_STDLIB_MODULES = {
    "math", "cmath", "random", "string", "re", "collections", "itertools",
    "functools", "statistics", "decimal", "fractions", "datetime",
    "time", "json", "csv", "copy", "heapq", "bisect", "array", "textwrap",
    "abc", "enum", "dataclasses", "typing", "numbers",
}

BLOCKED_ATTRS = {
    "system", "popen", "execv", "execl", "spawn", "fork", "kill",
    "unlink", "rmdir", "rmtree", "chdir", "chmod", "chown",
    "symlink", "link", "mknod", "read_text", "write_text", "read_bytes", "write_bytes", "format_map",
}

SAFE_OOP_DUNDERS = {
    "__init__", "__str__", "__repr__", "__len__", "__bool__", "__hash__",
    "__eq__", "__ne__", "__lt__", "__le__", "__gt__", "__ge__",
    "__add__", "__sub__", "__mul__", "__truediv__", "__floordiv__", "__mod__", "__pow__",
    "__radd__", "__rsub__", "__rmul__", "__iadd__", "__isub__",
    "__contains__", "__iter__", "__next__", "__getitem__", "__setitem__", "__delitem__",
    "__call__", "__enter__", "__exit__",
}

BLOCKED_PRIVATE_ATTRS = {
    "_getframe", "_frame", "_module", "_builtins", "_globals", "_locals",
    "_loader", "_spec", "_io", "_posixsubprocess", "_winapi", "_imp",
}

BLOCKED_DUNDERS = {
    "__class__", "__bases__", "__base__", "__mro__", "__subclasses__",
    "__globals__", "__builtins__", "__dict__", "__code__", "__closure__",
    "__func__", "__self__", "__import__", "__loader__", "__spec__",
    "__package__", "__file__", "__cached__", "__getattribute__",
    "__setattr__", "__delattr__", "__reduce__", "__reduce_ex__",
    "__getstate__", "__setstate__", "__weakref__", "__qualname__",
}

BLOCKED_BUILTINS = {
    "__import__", "__builtins__", "eval", "exec", "compile",
    "globals", "locals", "vars", "getattr", "setattr", "delattr",
    "breakpoint", "memoryview",
}

_FORMAT_INTROSPECT_RE = re.compile(
    r"\{[^}]*(?:\.__[a-zA-Z0-9_]+__|\.(?:gi_frame|cr_frame|ag_frame|f_globals|f_builtins|f_locals|func_globals|im_func)\b)"
)


def check_safety(code: str) -> str | None:
    if not isinstance(code, str):
        return "Invalid source code payload."
    if len(code) > MAX_CODE_CHARS:
        return f"Code exceeds maximum allowed size ({MAX_CODE_CHARS} characters)."
    if "\x00" in code:
        return "Null bytes are not allowed in source code."

    try:
        tree = ast.parse(code)
    except SyntaxError as exc:
        return f"SyntaxError on line {exc.lineno}: {exc.msg}"

    node_count = 0
    for node in ast.walk(tree):
        node_count += 1
        if node_count > MAX_AST_NODES:
            return "Program complexity exceeds sandbox AST limit."

        if isinstance(node, ast.Import):
            for alias in node.names:
                parts = alias.name.split(".")
                root = parts[0]
                if root not in SAFE_STDLIB_MODULES:
                    return f"Module '{alias.name}' is restricted in the practice sandbox."
                if any(p.startswith("_") or p in ("os", "sys", "subprocess", "builtins", "shutil", "socket") for p in parts[1:]):
                    return f"Submodule '{alias.name}' is restricted in the practice sandbox."
        elif isinstance(node, ast.ImportFrom):
            mod_parts = (node.module or "").split(".")
            root = mod_parts[0]
            if not root or root not in SAFE_STDLIB_MODULES:
                return f"Importing from '{node.module}' is restricted in the practice sandbox."
            if any(p.startswith("_") or p in ("os", "sys", "subprocess", "builtins", "shutil", "socket") for p in mod_parts[1:]):
                return f"Importing from '{node.module}' is restricted in the practice sandbox."
            for alias in node.names:
                if alias.name == "*" or alias.name.startswith("_") or alias.name in ("os", "sys", "subprocess", "builtins", "modules"):
                    return f"Importing '{alias.name}' from '{node.module}' is disabled in the security sandbox."
        elif isinstance(node, ast.Name):
            if node.id in BLOCKED_BUILTINS or (node.id.startswith("__") and node.id.endswith("__") and node.id not in ("__name__",)):
                return f"Built-in '{node.id}' is disabled in the security sandbox."
        elif isinstance(node, ast.Attribute):
            is_dunder = node.attr.startswith("__") and node.attr.endswith("__")
            if (
                node.attr in BLOCKED_DUNDERS
                or (is_dunder and node.attr not in SAFE_OOP_DUNDERS)
                or node.attr in BLOCKED_PRIVATE_ATTRS
                or node.attr in ("sys", "os", "modules", "builtins", "gi_frame", "f_builtins", "f_globals", "f_locals", "cr_frame", "ag_frame", "func_globals", "im_func")
            ):
                return f"Private or introspection attribute '.{node.attr}' is disabled in the security sandbox."
            if node.attr in BLOCKED_ATTRS:
                return f"Method '.{node.attr}()' is restricted in the security sandbox."
        elif isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "format":
            if not (isinstance(node.func.value, ast.Constant) and isinstance(node.func.value.value, str)):
                return "Dynamic str.format() calls are disabled in the security sandbox."
            if re.search(r"\{[^}:!]*(?:\.|\[)", node.func.value.value):
                return "Attribute/subscript traversal inside str.format() is disabled in the security sandbox."
        elif isinstance(node, ast.Constant) and isinstance(node.value, str):
            low = node.value.lower()
            if "/proc/" in low or "/etc/" in low or "/var/task" in low:
                return "Restricted system path literal detected in sandbox."
            if "{" in node.value and _FORMAT_INTROSPECT_RE.search(node.value):
                return "Format-string introspection is disabled in the security sandbox."
    return None


def _build_clean_env() -> dict[str, str]:
    env = {
        "PYTHONIOENCODING": "utf-8",
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTHONNOUSERSITE": "1",
    }
    if os.name == "nt":
        for k in ("SYSTEMROOT", "WINDIR"):
            if os.environ.get(k):
                env[k] = os.environ[k]
    return env


def _normalize_lines(text: str) -> list[str]:
    lines = [line.strip() for line in text.replace("\r\n", "\n").split("\n")]
    while lines and lines[-1] == "":
        lines.pop()
    return lines


def _line_matches(actual: str, expected: str, mode: str) -> bool:
    if actual == expected:
        return True
    if mode in ("numeric", "flexible"):
        try:
            a_val = float(actual)
            e_val = float(expected)
            return math.isclose(a_val, e_val, rel_tol=1e-3, abs_tol=1e-3)
        except ValueError:
            pass
    if mode == "flexible":
        norm_a = " ".join(actual.replace(",", ", ").split()).lower()
        norm_e = " ".join(expected.replace(",", ", ").split()).lower()
        if norm_a == norm_e:
            return True
    return False


def outputs_match(actual_text: str, expected_text: str, mode: str = "flexible") -> bool:
    a_lines = _normalize_lines(actual_text)
    e_lines = _normalize_lines(expected_text)
    if len(a_lines) != len(e_lines):
        return False
    return all(_line_matches(a, e, mode) for a, e in zip(a_lines, e_lines))


_AUDIT_HOOK_CODE = (
    "    _stdlib_roots = tuple(p for p in (_rp(_sys.prefix), _rp(_sys.base_prefix)) if p)\n"
    "    _blocked_events = {'os.system', 'os.popen', 'os.spawn', 'os.exec', 'os.fork', 'os.kill', 'subprocess.Popen', 'socket.connect', 'socket.getaddrinfo', 'socket.socket', 'ctypes.dlopen', 'ctypes.dlsym', 'http.client.connect', 'urllib.Request'}\n"
    "    _audit_active = [False]\n"
    "    def _sandbox_audit(event, args):\n"
    "        if not _audit_active[0]:\n"
    "            return\n"
    "        if event in _blocked_events or event.startswith(('winreg.', 'subprocess.', 'ctypes.')):\n"
    "            raise PermissionError(f'Sandbox blocked restricted runtime operation: {event}')\n"
    "        if event == 'open' and args:\n"
    "            _path = args[0]\n"
    "            _mode = str(args[1]) if len(args) > 1 and args[1] is not None else 'r'\n"
    "            if isinstance(_path, (str, bytes)):\n"
    "                try:\n"
    "                    _pstr = _path.decode('utf-8', 'ignore') if isinstance(_path, bytes) else _path\n"
    "                    _rpath = _rp(_pstr)\n"
    "                except Exception:\n"
    "                    raise PermissionError('Sandbox blocked invalid file path.')\n"
    "                if _dn(_rpath) == _sdir:\n"
    "                    _bn = _os.path.basename(_rpath).lower()\n"
    "                    if _bn in ('solution.py', '_runner.py', '_cases.json', '_batch.json'):\n"
    "                        raise PermissionError('Access to sandbox runner script is blocked.')\n"
    "                    return\n"
    "                if all(c not in _mode for c in ('w', 'a', 'x', '+')) and any(_rpath.startswith(r) for r in _stdlib_roots):\n"
    "                    return\n"
    "                raise PermissionError('Sandbox blocked file access outside workspace directory.')\n"
    "    if hasattr(_sys, 'addaudithook'):\n"
    "        _sys.addaudithook(_sandbox_audit)\n"
)

_LIMITED_STRINGIO_CODE = (
    "class _LimitedStringIO:\n"
    "    def __init__(self, max_chars=65536, hard_limit=262144):\n"
    "        self._parts = []\n"
    "        self._kept = 0\n"
    "        self._total = 0\n"
    "        self._max = max_chars\n"
    "        self._hard = hard_limit\n"
    "    def write(self, s):\n"
    "        if not isinstance(s, str): s = str(s)\n"
    "        n = len(s)\n"
    "        self._total += n\n"
    "        if self._total > self._hard:\n"
    "            raise RuntimeError('Output Limit Exceeded (max 256 KB).')\n"
    "        if self._kept < self._max:\n"
    "            rem = self._max - self._kept\n"
    "            self._parts.append(s[:rem])\n"
    "            self._kept += min(n, rem)\n"
    "        return n\n"
    "    def flush(self):\n"
    "        pass\n"
    "    def getvalue(self):\n"
    "        return ''.join(self._parts)\n"
)


def run_single(code: str, stdin_text: str, timeout_sec: float = 2.0) -> dict:
    safety_err = check_safety(code)
    if safety_err:
        return {
            "ok": False,
            "stdout": "",
            "stderr": safety_err,
            "runtime_ms": 0,
            "error_type": "SandboxError",
        }

    if not isinstance(stdin_text, str):
        stdin_text = str(stdin_text or "")
    if len(stdin_text) > MAX_STDIN_CHARS:
        stdin_text = stdin_text[:MAX_STDIN_CHARS]

    cpu_sec = max(2, int(math.ceil(timeout_sec)) + 1)
    harness = (
        "def _setup_sandbox():\n"
        "    import builtins as _b, os as _os, sys as _sys\n"
        "    if hasattr(_sys, 'set_int_max_str_digits'):\n"
        "        _sys.set_int_max_str_digits(4300)\n"
        "    try:\n"
        "        import signal as _sig\n"
        "        if hasattr(_sig, 'SIGXFSZ'):\n"
        "            _sig.signal(_sig.SIGXFSZ, _sig.SIG_IGN)\n"
        "    except Exception:\n"
        "        pass\n"
        "    try:\n"
        "        import resource as _r\n"
        f"        _r.setrlimit(_r.RLIMIT_CPU, ({cpu_sec}, {cpu_sec}))\n"
        "        _r.setrlimit(_r.RLIMIT_FSIZE, (1048576, 1048576))\n"
        "        _r.setrlimit(_r.RLIMIT_NOFILE, (64, 64))\n"
        "        _r.setrlimit(_r.RLIMIT_DATA, (200 * 1024 * 1024, 200 * 1024 * 1024))\n"
        "        _r.setrlimit(_r.RLIMIT_AS, (512 * 1024 * 1024, 512 * 1024 * 1024))\n"
        "    except Exception:\n"
        "        pass\n"
        "    _orig_in, _orig_open = _b.input, _b.open\n"
        "    _rp, _pj, _dn = _os.path.realpath, _os.path.join, _os.path.dirname\n"
        "    _sdir = _rp(_os.getcwd())\n"
        "    def _quiet_input(prompt=''):\n"
        "        return _orig_in('')\n"
        "    def _safe_open(file, mode='r', *args, **kwargs):\n"
        "        if not isinstance(file, str) or '/' in file or '\\\\' in file or ':' in file or '..' in file:\n"
        "            raise PermissionError('Sandbox only allows plain filenames inside the workspace directory.')\n"
        "        if file.strip().lower() == 'solution.py':\n"
        "            raise PermissionError('Access to sandbox runner script is blocked.')\n"
        "        target = _rp(_pj(_sdir, file))\n"
        "        if _dn(target) != _sdir:\n"
        "            raise PermissionError('Directory traversal outside sandbox is blocked.')\n"
        "        return _orig_open(target, mode, *args, **kwargs)\n"
        "    _b.input = _quiet_input\n"
        "    _b.open = _safe_open\n"
        "    _orig_stdout = _sys.stdout\n"
        "    class _BoundedStdout:\n"
        "        def __init__(self): self._tot = 0; self._kept = 0\n"
        "        def write(self, s):\n"
        "            if not isinstance(s, str): s = str(s)\n"
            "            n = len(s); self._tot += n\n"
        "            if self._tot > 262144: raise RuntimeError('Output Limit Exceeded (max 256 KB).')\n"
        "            if self._kept < 65536:\n"
        "                chunk = s[:65536 - self._kept]; self._kept += len(chunk); _orig_stdout.write(chunk)\n"
        "            return n\n"
        "        def flush(self): _orig_stdout.flush()\n"
        "        @property\n"
        "        def encoding(self): return getattr(_orig_stdout, 'encoding', 'utf-8')\n"
        "    _sys.stdout = _BoundedStdout()\n"
        + _AUDIT_HOOK_CODE +
        "    _audit_active[0] = True\n"
        "_setup_sandbox()\n"
        "del _setup_sandbox\n"
        "__name__ = '__main__'\n"
    )
    line_offset = harness.count("\n") + 1

    if not _EXEC_SEMAPHORE.acquire(timeout=4.0):
        return {
            "ok": False,
            "stdout": "",
            "stderr": "Execution queue is temporarily busy. Please retry in a few seconds.",
            "runtime_ms": 0,
            "error_type": "BusyError",
        }
    try:
        with tempfile.TemporaryDirectory() as tmpdir:
            prog_path = os.path.join(tmpdir, "solution.py")
            with open(prog_path, "w", encoding="utf-8") as f:
                f.write(harness + "\n" + code)

            start = time.perf_counter()
            try:
                proc = subprocess.run(
                    [sys.executable, "-I", "-S", prog_path],
                    input=stdin_text,
                    capture_output=True,
                    text=True,
                    cwd=tmpdir,
                    env=_build_clean_env(),
                    timeout=timeout_sec,
                )
                elapsed_ms = int((time.perf_counter() - start) * 1000)
                stdout = (proc.stdout or "")[:32768]
                stderr = (proc.stderr or "")[:16384]
                if proc.returncode != 0:
                    friendly = _clean_traceback(stderr, prog_path, offset=line_offset)
                    return {
                        "ok": False,
                        "stdout": stdout,
                        "stderr": friendly,
                        "runtime_ms": elapsed_ms,
                        "error_type": "RuntimeError",
                    }
                return {
                    "ok": True,
                    "stdout": stdout,
                    "stderr": "",
                    "runtime_ms": elapsed_ms,
                    "error_type": None,
                }
            except subprocess.TimeoutExpired:
                return {
                    "ok": False,
                    "stdout": "",
                    "stderr": f"Time Limit Exceeded ({timeout_sec:.1f}s). Check for an infinite loop or missing loop update.",
                    "runtime_ms": int(timeout_sec * 1000),
                    "error_type": "Timeout",
                }
    finally:
        _EXEC_SEMAPHORE.release()


def _clean_traceback(raw_stderr: str, prog_path: str, offset: int) -> str:
    lines = []
    for line in raw_stderr.splitlines():
        if prog_path in line or "solution.py" in line:
            m = re.search(r"line (\d+)", line)
            if m:
                adj = max(1, int(m.group(1)) - offset)
                line = re.sub(r"line \d+", f"line {adj}", line)
            line = line.replace(prog_path, "solution.py")
        lines.append(line)
    out = "\n".join(lines).strip()
    if "EOFError" in out:
        out += "\n\nTip: Your program called input() more times than lines provided in Input."
    return out


def _run_batch(code: str, stdins: list[str], total_timeout: float = 4.0) -> list[dict] | None:
    safety_err = check_safety(code)
    if safety_err:
        return [
            {"ok": False, "stdout": "", "stderr": safety_err, "runtime_ms": 0, "error_type": "SandboxError"}
            for _ in stdins
        ]

    runner = (
        "def _runner_main():\n"
        "    import builtins as _b, io as _io, json as _json, os as _os, sys as _sys, time as _time, traceback as _tb\n"
        "    if hasattr(_sys, 'set_int_max_str_digits'):\n"
        "        _sys.set_int_max_str_digits(4300)\n"
        "    try:\n"
        "        import signal as _sig\n"
        "        if hasattr(_sig, 'SIGXFSZ'):\n"
        "            _sig.signal(_sig.SIGXFSZ, _sig.SIG_IGN)\n"
        "    except Exception:\n"
        "        _sig = None\n"
        "    class _CaseTimeout(Exception): pass\n"
        "    if _sig and hasattr(_sig, 'SIGALRM'):\n"
        "        def _on_alarm(s, f): raise _CaseTimeout('Time Limit Exceeded (1.5s).')\n"
        "        _sig.signal(_sig.SIGALRM, _on_alarm)\n"
        "    try:\n"
        "        import resource as _r\n"
        "        _r.setrlimit(_r.RLIMIT_CPU, (4, 4))\n"
        "        _r.setrlimit(_r.RLIMIT_FSIZE, (1048576, 1048576))\n"
        "        _r.setrlimit(_r.RLIMIT_NOFILE, (64, 64))\n"
        "        _r.setrlimit(_r.RLIMIT_DATA, (200 * 1024 * 1024, 200 * 1024 * 1024))\n"
        "        _r.setrlimit(_r.RLIMIT_AS, (512 * 1024 * 1024, 512 * 1024 * 1024))\n"
        "    except Exception:\n"
        "        pass\n"
        + "\n".join("    " + ln for ln in _LIMITED_STRINGIO_CODE.splitlines()) + "\n"
        "    _orig_open = _b.open\n"
        "    _rp, _pj, _dn = _os.path.realpath, _os.path.join, _os.path.dirname\n"
        "    _sdir = _rp(_os.getcwd())\n"
        "    def _quiet_input(prompt=''):\n"
        "        line = _sys.stdin.readline()\n"
        "        if line == '': raise EOFError('EOF when reading a line')\n"
        "        return line.rstrip('\\r\\n')\n"
        "    def _safe_open(file, mode='r', *args, **kwargs):\n"
        "        if not isinstance(file, str) or '/' in file or '\\\\' in file or ':' in file or '..' in file:\n"
        "            raise PermissionError('Sandbox only allows plain filenames inside the workspace directory.')\n"
        "        if file.strip().lower() in ('solution.py', '_runner.py', '_cases.json'):\n"
        "            raise PermissionError('Access to sandbox runner script is blocked.')\n"
        "        target = _rp(_pj(_sdir, file))\n"
        "        if _dn(target) != _sdir:\n"
        "            raise PermissionError('Directory traversal outside sandbox is blocked.')\n"
        "        return _orig_open(target, mode, *args, **kwargs)\n"
        "    with _orig_open('_cases.json', 'r', encoding='utf-8') as _f:\n"
        "        _payload = _json.load(_f)\n"
        "    _src = _payload['code']\n"
        "    _ins = _payload['stdins']\n"
        "    _b.input = _quiet_input\n"
        "    _b.open = _safe_open\n"
        + _AUDIT_HOOK_CODE +
        "    try:\n"
        "        _co = _b.compile(_src, 'solution.py', 'exec')\n"
        "    except Exception:\n"
        "        _err = _tb.format_exc()\n"
        "        print(_json.dumps([{'ok': False, 'stdout': '', 'stderr': _err, 'runtime_ms': 0, 'error_type': 'SyntaxError'} for _ in _ins]))\n"
        "        return\n"
        "    _results = []\n"
        "    _real_stdin, _real_stdout = _sys.stdin, _sys.stdout\n"
        "    _aborted_err = None\n"
        "    for _sin in _ins:\n"
        "        if _aborted_err is not None:\n"
        "            _results.append({'ok': False, 'stdout': '', 'stderr': _aborted_err['stderr'], 'runtime_ms': _aborted_err['ms'], 'error_type': _aborted_err['etype']})\n"
        "            continue\n"
        "        _buf = _LimitedStringIO()\n"
        "        _sys.stdin = _io.StringIO(_sin if isinstance(_sin, str) else str(_sin or ''))\n"
        "        _sys.stdout = _buf\n"
        "        _t0 = _time.perf_counter()\n"
        "        _ok = True; _err_txt = ''; _etype = None\n"
        "        try:\n"
        "            if _sig and hasattr(_sig, 'setitimer'):\n"
        "                _sig.setitimer(_sig.ITIMER_REAL, 1.5)\n"
        "            _audit_active[0] = True\n"
        "            exec(_co, {'__name__': '__main__'})\n"
        "        except SystemExit:\n"
        "            pass\n"
        "        except _CaseTimeout:\n"
        "            _ok = False\n"
        "            _err_txt = 'Time Limit Exceeded (1.5s). Check for an infinite loop or missing loop update.'\n"
        "            _etype = 'Timeout'\n"
        "            _aborted_err = {'stderr': _err_txt, 'ms': 1500, 'etype': 'Timeout'}\n"
        "        except Exception as _ex:\n"
        "            _ok = False\n"
        "            _err_txt = _tb.format_exc()\n"
        "            _etype = 'RuntimeError'\n"
        "            if 'Output Limit Exceeded' in str(_ex):\n"
        "                _aborted_err = {'stderr': _err_txt, 'ms': 0, 'etype': 'RuntimeError'}\n"
        "        finally:\n"
        "            _audit_active[0] = False\n"
        "            if _sig and hasattr(_sig, 'setitimer'):\n"
        "                _sig.setitimer(_sig.ITIMER_REAL, 0)\n"
        "            _ms = int((_time.perf_counter() - _t0) * 1000)\n"
        "            _sys.stdin, _sys.stdout = _real_stdin, _real_stdout\n"
        "            try:\n"
        "                for _fn in _os.listdir('.'):\n"
        "                    if _fn not in ('_runner.py', '_cases.json') and _os.path.isfile(_fn):\n"
        "                        _os.remove(_fn)\n"
        "            except Exception:\n"
        "                pass\n"
        "        _results.append({'ok': _ok, 'stdout': _buf.getvalue()[:32768], 'stderr': _err_txt[:16384], 'runtime_ms': _ms, 'error_type': _etype})\n"
        "    print(_json.dumps(_results))\n"
        "_runner_main()\n"
    )

    if not _EXEC_SEMAPHORE.acquire(timeout=4.0):
        return [
            {"ok": False, "stdout": "", "stderr": "Execution queue is temporarily busy. Please retry.", "runtime_ms": 0, "error_type": "BusyError"}
            for _ in stdins
        ]
    try:
        with tempfile.TemporaryDirectory() as tmpdir:
            runner_path = os.path.join(tmpdir, "_runner.py")
            cases_path = os.path.join(tmpdir, "_cases.json")
            with open(runner_path, "w", encoding="utf-8") as f:
                f.write(runner)
            with open(cases_path, "w", encoding="utf-8") as f:
                json.dump({"code": code, "stdins": [(s[:MAX_STDIN_CHARS] if isinstance(s, str) else str(s or "")) for s in stdins]}, f)
            try:
                proc = subprocess.run(
                    [sys.executable, "-I", "-S", runner_path],
                    capture_output=True,
                    text=True,
                    cwd=tmpdir,
                    env=_build_clean_env(),
                    timeout=total_timeout,
                )
                if proc.returncode == 0 and proc.stdout.strip():
                    parsed = json.loads(proc.stdout.strip().splitlines()[-1])
                    if isinstance(parsed, list) and len(parsed) == len(stdins):
                        for item in parsed:
                            if item.get("stderr"):
                                item["stderr"] = _clean_traceback(item["stderr"], "solution.py", offset=0)
                        return parsed
            except subprocess.TimeoutExpired:
                return [
                    {
                        "ok": False,
                        "stdout": "",
                        "stderr": f"Time Limit Exceeded ({total_timeout:.1f}s). Check for an infinite loop or missing loop update.",
                        "runtime_ms": int(total_timeout * 1000),
                        "error_type": "Timeout",
                    }
                    for _ in stdins
                ]
            except Exception:
                return None
    finally:
        _EXEC_SEMAPHORE.release()
    return None


def evaluate_problem(code: str, problem: dict, sample_only: bool = False) -> dict:
    cases = problem["test_cases"]
    if sample_only:
        cases = [c for c in cases if c.get("is_sample", True)]
        if not cases:
            cases = problem["test_cases"][:1]

    mode = problem.get("compare_mode", "flexible")
    can_cache = isinstance(code, str) and len(code) <= MAX_CODE_CHARS and _is_cacheable_code(code)
    cache_key = None
    if can_cache:
        cache_key = (problem.get("id", ""), hashlib.sha256(code.encode("utf-8")).hexdigest(), bool(sample_only), mode)
        now = time.monotonic()
        with _EVAL_CACHE_LOCK:
            hit = _EVAL_CACHE.get(cache_key)
            if hit and (now - hit[0]) < _EVAL_CACHE_TTL:
                return dict(hit[1])

    stdins = [tc["stdin"] for tc in cases]
    batch_res = _run_batch(code, stdins) if len(cases) > 1 else [run_single(code, stdins[0])]
    if batch_res is None:
        batch_res = [run_single(code, tc["stdin"]) for tc in cases]

    results = []
    passed = 0
    total_ms = 0
    busy_error = False

    for idx, (tc, res) in enumerate(zip(cases, batch_res)):
        if res.get("error_type") == "BusyError":
            busy_error = True
        total_ms += res["runtime_ms"]
        is_match = res["ok"] and outputs_match(res["stdout"], tc["expected"], mode=mode)
        if is_match:
            passed += 1
        results.append(
            {
                "index": idx,
                "label": tc.get("label", f"Test Case {idx}"),
                "is_sample": tc.get("is_sample", True),
                "passed": is_match,
                "stdin": tc["stdin"] if tc.get("is_sample", True) else "(Hidden Test Input)",
                "expected": tc["expected"] if tc.get("is_sample", True) else "(Hidden Expected Output)",
                "actual": res["stdout"].strip() if tc.get("is_sample", True) else ("Matched Expected Output" if is_match else "Output mismatch"),
                "stderr": res["stderr"],
                "runtime_ms": res["runtime_ms"],
            }
        )

    out = {
        "passed": passed,
        "total": len(cases),
        "accepted": passed == len(cases) and len(cases) > 0,
        "total_runtime_ms": total_ms,
        "results": results,
        "busy": busy_error,
    }
    if cache_key is not None and not busy_error:
        with _EVAL_CACHE_LOCK:
            if len(_EVAL_CACHE) > 512:
                _EVAL_CACHE.clear()
            _EVAL_CACHE[cache_key] = (time.monotonic(), out)
    return out


def _run_multi_batch(tasks: list[dict], total_timeout: float = 8.0) -> list[list[dict] | None]:
    """Execute multiple coding problems inside one isolated -I -S Python subprocess with NDJSON checkpointing."""
    if not tasks:
        return []
    runner = (
        "def _runner_main():\n"
        "    import builtins as _b, io as _io, json as _json, os as _os, sys as _sys, time as _time, traceback as _tb\n"
        "    if hasattr(_sys, 'set_int_max_str_digits'):\n"
        "        _sys.set_int_max_str_digits(4300)\n"
        "    try:\n"
        "        import signal as _sig\n"
        "        if hasattr(_sig, 'SIGXFSZ'):\n"
        "            _sig.signal(_sig.SIGXFSZ, _sig.SIG_IGN)\n"
        "    except Exception:\n"
        "        _sig = None\n"
        "    class _CaseTimeout(Exception): pass\n"
        "    if _sig and hasattr(_sig, 'SIGALRM'):\n"
        "        def _on_alarm(s, f): raise _CaseTimeout('Time Limit Exceeded')\n"
        "        _sig.signal(_sig.SIGALRM, _on_alarm)\n"
        "    try:\n"
        "        import resource as _r\n"
        "        _r.setrlimit(_r.RLIMIT_CPU, (7, 7))\n"
        "        _r.setrlimit(_r.RLIMIT_FSIZE, (1048576, 1048576))\n"
        "        _r.setrlimit(_r.RLIMIT_NOFILE, (64, 64))\n"
        "        _r.setrlimit(_r.RLIMIT_DATA, (200 * 1024 * 1024, 200 * 1024 * 1024))\n"
        "        _r.setrlimit(_r.RLIMIT_AS, (512 * 1024 * 1024, 512 * 1024 * 1024))\n"
        "    except Exception:\n"
        "        pass\n"
        + "\n".join("    " + ln for ln in _LIMITED_STRINGIO_CODE.splitlines()) + "\n"
        "    _orig_open = _b.open\n"
        "    _rp, _pj, _dn = _os.path.realpath, _os.path.join, _os.path.dirname\n"
        "    _sdir = _rp(_os.getcwd())\n"
        "    def _quiet_input(prompt=''):\n"
        "        line = _sys.stdin.readline()\n"
        "        if line == '': raise EOFError('EOF when reading a line')\n"
        "        return line.rstrip('\\r\\n')\n"
        "    def _safe_open(file, mode='r', *args, **kwargs):\n"
        "        if not isinstance(file, str) or '/' in file or '\\\\' in file or ':' in file or '..' in file:\n"
        "            raise PermissionError('Sandbox only allows plain filenames inside the workspace directory.')\n"
        "        if file.strip().lower() in ('solution.py', '_runner.py', '_batch.json'):\n"
        "            raise PermissionError('Access to sandbox runner script is blocked.')\n"
        "        target = _rp(_pj(_sdir, file))\n"
        "        if _dn(target) != _sdir:\n"
        "            raise PermissionError('Directory traversal outside sandbox is blocked.')\n"
        "        return _orig_open(target, mode, *args, **kwargs)\n"
        "    with _orig_open('_batch.json', 'r', encoding='utf-8') as _f:\n"
        "        _tasks = _json.load(_f)\n"
        "    _b.input = _quiet_input\n"
        "    _b.open = _safe_open\n"
        + _AUDIT_HOOK_CODE +
        "    _real_stdin, _real_stdout = _sys.stdin, _sys.stdout\n"
        "    for _tidx, _t in enumerate(_tasks):\n"
        "        _ins = _t['stdins']\n"
        "        try:\n"
        "            _co = _b.compile(_t['code'], 'solution.py', 'exec')\n"
        "        except Exception:\n"
        "            _res = [{'ok': False, 'stdout': ''} for _ in _ins]\n"
        "            _real_stdout.write(_json.dumps({'i': _tidx, 'res': _res}, separators=(',', ':')) + '\\n')\n"
        "            _real_stdout.flush()\n"
        "            continue\n"
        "        _prob_res = []\n"
        "        _aborted = False\n"
        "        for _sin in _ins:\n"
        "            if _aborted:\n"
        "                _prob_res.append({'ok': False, 'stdout': ''})\n"
        "                continue\n"
        "            _buf = _LimitedStringIO()\n"
        "            _sys.stdin = _io.StringIO(_sin if isinstance(_sin, str) else str(_sin or ''))\n"
        "            _sys.stdout = _buf\n"
        "            _ok = True\n"
        "            try:\n"
        "                if _sig and hasattr(_sig, 'setitimer'):\n"
        "                    _sig.setitimer(_sig.ITIMER_REAL, 1.4)\n"
        "                _audit_active[0] = True\n"
        "                exec(_co, {'__name__': '__main__'})\n"
        "            except SystemExit:\n"
        "                pass\n"
        "            except _CaseTimeout:\n"
        "                _ok = False\n"
        "                _aborted = True\n"
        "            except Exception as _ex:\n"
        "                _ok = False\n"
        "                if 'Output Limit Exceeded' in str(_ex):\n"
        "                    _aborted = True\n"
        "            finally:\n"
        "                _audit_active[0] = False\n"
        "                if _sig and hasattr(_sig, 'setitimer'):\n"
        "                    _sig.setitimer(_sig.ITIMER_REAL, 0)\n"
        "                _sys.stdin, _sys.stdout = _real_stdin, _real_stdout\n"
        "                try:\n"
        "                    for _fn in _os.listdir('.'):\n"
        "                        if _fn not in ('_runner.py', '_batch.json') and _os.path.isfile(_fn):\n"
        "                            _os.remove(_fn)\n"
        "                except Exception:\n"
        "                    pass\n"
        "            _prob_res.append({'ok': _ok, 'stdout': _buf.getvalue()[:32768]})\n"
        "        _real_stdout.write(_json.dumps({'i': _tidx, 'res': _prob_res}, separators=(',', ':')) + '\\n')\n"
        "        _real_stdout.flush()\n"
        "_runner_main()\n"
    )
    payload = [
        {"code": t["code"], "stdins": [(s[:MAX_STDIN_CHARS] if isinstance(s, str) else str(s or "")) for s in t["stdins"]]}
        for t in tasks
    ]
    out: list[list[dict] | None] = [None] * len(tasks)

    def _parse_ndjson(raw_out: str | bytes | None):
        if not raw_out:
            return
        txt = raw_out.decode("utf-8", errors="replace") if isinstance(raw_out, bytes) else raw_out
        for ln in txt.splitlines():
            ln = ln.strip()
            if not ln:
                continue
            try:
                obj = json.loads(ln)
                idx = obj.get("i")
                if isinstance(idx, int) and 0 <= idx < len(out) and isinstance(obj.get("res"), list):
                    out[idx] = obj["res"]
            except Exception:
                pass

    if not _EXEC_SEMAPHORE.acquire(timeout=4.0):
        raise JudgeBusyError('Execution queue is temporarily busy. Please retry in a few seconds.')
    try:
        with tempfile.TemporaryDirectory() as tmpdir:
            runner_path = os.path.join(tmpdir, "_runner.py")
            batch_path = os.path.join(tmpdir, "_batch.json")
            with open(runner_path, "w", encoding="utf-8") as f:
                f.write(runner)
            with open(batch_path, "w", encoding="utf-8") as f:
                json.dump(payload, f, separators=(",", ":"))
            try:
                per_proc_timeout = min(total_timeout, max(3.0, 2.2 * len(tasks)))
                proc = subprocess.run(
                    [sys.executable, "-I", "-S", runner_path],
                    capture_output=True,
                    text=True,
                    cwd=tmpdir,
                    env=_build_clean_env(),
                    timeout=per_proc_timeout,
                )
                _parse_ndjson(proc.stdout)
            except subprocess.TimeoutExpired as exc:
                _parse_ndjson(exc.stdout)
                for i in range(len(out)):
                    if out[i] is None:
                        out[i] = [{"ok": False, "stdout": ""} for _ in tasks[i]["stdins"]]
                        break
            except Exception:
                pass
    finally:
        _EXEC_SEMAPHORE.release()
    return out


def evaluate_mock_coding_batch(submissions: list[dict]) -> list[dict]:
    """Grade all attempted mock coding submissions in a single sandbox subprocess with safe parallel fallback."""
    reviews = [None] * len(submissions)
    safe_tasks = []
    task_indices = []

    for i, sub in enumerate(submissions):
        prob = sub["problem"]
        weight = int(sub["weight"])
        total = len(prob["test_cases"])
        if not sub["attempted"] or check_safety(sub["code"]):
            reviews[i] = {
                "id": sub["id"],
                "title": sub["title"],
                "passed": 0,
                "total": total,
                "marks_earned": 0,
                "marks_max": weight,
                "accepted": False,
            }
            continue
        safe_tasks.append({
            "code": sub["code"],
            "stdins": [tc["stdin"] for tc in prob["test_cases"]],
        })
        task_indices.append(i)

    if safe_tasks:
        batch_outputs = _run_multi_batch(safe_tasks)
        missing_positions = [pos for pos in range(len(safe_tasks)) if batch_outputs[pos] is None]
        if missing_positions:
            def _run_missing(pos):
                s_idx = task_indices[pos]
                sub = submissions[s_idx]
                res = _run_batch(sub["code"], [tc["stdin"] for tc in sub["problem"]["test_cases"]], total_timeout=2.5)
                if res and any(r.get("error_type") == "BusyError" for r in res):
                    raise JudgeBusyError('Execution queue is temporarily busy. Please retry in a few seconds.')
                if res is None:
                    res = [{"ok": False, "stdout": ""} for _ in sub["problem"]["test_cases"]]
                return pos, res

            with concurrent.futures.ThreadPoolExecutor(max_workers=min(4, len(missing_positions))) as pool:
                for pos, res in pool.map(_run_missing, missing_positions):
                    batch_outputs[pos] = res

        for task_pos, sub_idx in enumerate(task_indices):
            sub = submissions[sub_idx]
            prob = sub["problem"]
            weight = int(sub["weight"])
            cases = prob["test_cases"]
            mode = prob.get("compare_mode", "flexible")
            case_res = batch_outputs[task_pos] or []
            passed = sum(
                1
                for tc, r in zip(cases, case_res)
                if r.get("ok") and outputs_match(r.get("stdout", ""), tc["expected"], mode=mode)
            )
            total = len(cases)
            accepted = (passed == total and total > 0)
            earned = weight if accepted else (round(weight * passed / total) if total else 0)
            reviews[sub_idx] = {
                "id": sub["id"],
                "title": sub["title"],
                "passed": passed,
                "total": total,
                "marks_earned": earned,
                "marks_max": weight,
                "accepted": accepted,
            }
    return reviews
