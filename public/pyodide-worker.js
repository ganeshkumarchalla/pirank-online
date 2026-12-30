importScripts("https://cdn.jsdelivr.net/pyodide/v0.27.2/full/pyodide.js");

let pyodideReady = null;
let runnerFn = null;
let replResetFn = null;
let scriptReplFn = null;
let debugTraceFn = null;

const MAX_CODE_CHARS = 50000;

async function getPyodide() {
  if (!pyodideReady) {
    pyodideReady = (async () => {
      const py = await loadPyodide({ indexURL: "https://cdn.jsdelivr.net/pyodide/v0.27.2/full/" });
      await py.runPythonAsync(`
import sys, io, traceback, code, types, json, builtins

_BLOCKED_MODS = frozenset({
    "js", "pyodide", "pyodide_js", "pyodide_ffi", "micropip",
    "ctypes", "cffi", "subprocess", "socket", "ssl", "urllib",
    "http", "requests", "httpx", "aiohttp", "ftplib", "smtplib",
    "webbrowser", "multiprocessing", "signal", "pty", "fcntl",
    "resource", "shutil", "importlib",
})
_MAX_OUT_BYTES = 65536
_REAL_IMPORT = builtins.__import__

def _is_blocked_mod(name):
    if not isinstance(name, str):
        return False
    root = name.split(".", 1)[0].strip()
    return root in _BLOCKED_MODS

def _safe_import(name, globals=None, locals=None, fromlist=(), level=0):
    if _is_blocked_mod(name):
        raise ImportError(f"Module '{name}' is disabled in the browser sandbox.")
    if fromlist:
        for sub in fromlist:
            if isinstance(sub, str) and _is_blocked_mod(sub):
                raise ImportError(f"Module '{sub}' is disabled in the browser sandbox.")
    return _REAL_IMPORT(name, globals, locals, fromlist, level)

class _NeedsInput(SystemExit):
    def __init__(self, prompt=""):
        super().__init__(prompt)
        self.prompt = str(prompt or "")

class _CappedIO(io.StringIO):
    def __init__(self, limit=_MAX_OUT_BYTES):
        super().__init__()
        self._limit = limit
        self._used = 0
        self._cut = False
    def write(self, s):
        if self._cut:
            return 0
        rem = self._limit - self._used
        if rem <= 0:
            self._cut = True
            super().write("\\n... [output truncated at 64 KB]\\n")
            return 0
        txt = str(s)
        if len(txt) > rem:
            super().write(txt[:rem] + "\\n... [output truncated at 64 KB]\\n")
            self._used = self._limit
            self._cut = True
            return rem
        self._used += len(txt)
        return super().write(txt)

def _sandbox_builtins(custom_input=None):
    b = dict(builtins.__dict__)
    b["__import__"] = _safe_import
    if custom_input is not None:
        b["input"] = custom_input
    for bad in ("breakpoint", "exit", "quit"):
        b.pop(bad, None)
    return b

def _new_ns(custom_input=None):
    return {"__name__": "__main__", "__builtins__": _sandbox_builtins(custom_input)}

def __pirank_exec__(code_str, stdin_str):
    sys.stdin = io.StringIO(str(stdin_str or "")[:65536])
    _out = _CappedIO()
    _err = _CappedIO()
    _old_o, _old_e = sys.stdout, sys.stderr
    sys.stdout = _out
    sys.stderr = _err
    ok = True
    err_type = ""
    try:
        if len(code_str or "") > 50000:
            raise ValueError("Code exceeds 50,000 character limit.")
        _it = code.InteractiveInterpreter(_new_ns())
        _it.runcode(compile(code_str, "<solution>", "exec"))
        if _err.getvalue():
            ok = False
            err_type = "Error"
    except Exception as exc:
        ok = False
        err_type = type(exc).__name__
        traceback.print_exc(file=_err)
    finally:
        sys.stdout = _old_o
        sys.stderr = _old_e
    return ok, _out.getvalue(), _err.getvalue(), err_type

def __pirank_repl_reset__():
    return sys.version.split()[0]

def __pirank_script_eval__(code_str, inputs_json="[]", interactive=True):
    try:
        ans = json.loads(inputs_json or "[]")
        if not isinstance(ans, list):
            ans = []
    except Exception:
        ans = []
    pos = [0]
    _out = _CappedIO()
    _err = _CappedIO()
    _old_out, _old_err = sys.stdout, sys.stderr

    def _tty_input(prompt=""):
        p_str = str(prompt or "")
        if pos[0] < len(ans):
            val = str(ans[pos[0]])
            pos[0] += 1
            _out.write(p_str + val + "\\n")
            return val
        if interactive:
            raise _NeedsInput(p_str)
        raise EOFError("EOF when reading a line")

    interp = code.InteractiveInterpreter(_new_ns(_tty_input))
    sys.stdout = _out
    sys.stderr = _err
    ok = True
    err_type = ""
    needs_input = False
    prompt_out = ""
    try:
        if len(code_str or "") > 50000:
            raise ValueError("Code exceeds 50,000 character limit.")
        code_obj = compile(code_str or "", "<workspace>", "exec")
        interp.runcode(code_obj)
        if _err.getvalue():
            ok = False
            err_type = "Error"
    except _NeedsInput as ni:
        needs_input = True
        prompt_out = ni.prompt
        ok = True
    except BaseException as exc:
        ok = False
        err_type = type(exc).__name__
        traceback.print_exc(file=_err)
    finally:
        sys.stdout = _old_out
        sys.stderr = _old_err
    return json.dumps({
        "ok": ok,
        "stdout": _out.getvalue(),
        "stderr": _err.getvalue(),
        "error_type": err_type,
        "py_version": sys.version.split()[0],
        "needs_input": needs_input,
        "prompt": prompt_out,
    })

def __pirank_debug_trace__(code_str, stdin_str="", max_steps=300):
    interp = code.InteractiveInterpreter(_new_ns())
    sys.stdin = io.StringIO(str(stdin_str or "")[:65536])
    _out = _CappedIO()
    _err = _CappedIO()
    _old_out, _old_err, _old_trace = sys.stdout, sys.stderr, sys.gettrace()
    steps = []
    truncated = [False]

    def _tracer(frame, event, arg):
        if frame.f_code.co_filename == "<workspace>" and event == "line":
            if len(steps) >= max_steps:
                truncated[0] = True
                return None
            locs = {}
            for k, v in list(frame.f_locals.items())[:24]:
                if k.startswith("__") or isinstance(v, (types.ModuleType, types.FunctionType)):
                    continue
                try:
                    sval = repr(v)
                    if len(sval) > 80:
                        sval = sval[:77] + "..."
                    locs[str(k)] = sval
                except Exception:
                    locs[str(k)] = "<unprintable>"
            steps.append({
                "line": int(frame.f_lineno),
                "locals": locs,
                "stdout": _out.getvalue()[:4000],
            })
        return _tracer

    ok = True
    err_type = ""
    sys.stdout = _out
    sys.stderr = _err
    try:
        if len(code_str or "") > 50000:
            raise ValueError("Code exceeds 50,000 character limit.")
        code_obj = compile(code_str or "", "<workspace>", "exec")
        sys.settrace(_tracer)
        interp.runcode(code_obj)
        if _err.getvalue():
            ok = False
            err_type = "Error"
    except BaseException as exc:
        ok = False
        err_type = type(exc).__name__
        traceback.print_exc(file=_err)
    finally:
        sys.settrace(_old_trace)
        sys.stdout = _old_out
        sys.stderr = _old_err
    return json.dumps({
        "ok": ok,
        "stdout": _out.getvalue(),
        "stderr": _err.getvalue(),
        "error_type": err_type,
        "py_version": sys.version.split()[0],
        "steps": steps,
        "truncated": bool(truncated[0]),
    })
`);
      runnerFn = py.globals.get("__pirank_exec__");
      replResetFn = py.globals.get("__pirank_repl_reset__");
      scriptReplFn = py.globals.get("__pirank_script_eval__");
      debugTraceFn = py.globals.get("__pirank_debug_trace__");
      return py;
    })();
  }
  return pyodideReady;
}

getPyodide().catch(() => {});

self.onmessage = async (e) => {
  const { id, action, code, stdin, inputs } = e.data || {};
  const t0 = performance.now();
  if (typeof code === "string" && code.length > MAX_CODE_CHARS) {
    self.postMessage({
      id,
      ok: false,
      stdout: "",
      stderr: "Code exceeds 50,000 character safety limit.",
      error_type: "ValueError",
      runtime_ms: 0,
    });
    return;
  }
  try {
    await getPyodide();
    if (action === "repl_reset") {
      const ver = String(replResetFn() || "");
      self.postMessage({ id, ok: true, py_version: ver, runtime_ms: Math.round(performance.now() - t0) });
      return;
    }
    if (action === "debug_trace") {
      const jsonStr = String(debugTraceFn(code || "", stdin || "", 300) || "{}");
      const parsed = JSON.parse(jsonStr);
      parsed.id = id;
      parsed.runtime_ms = Math.round(performance.now() - t0);
      self.postMessage(parsed);
      return;
    }
    if (action === "script") {
      const arr = Array.isArray(inputs) ? inputs.slice(0, 200) : [];
      const jsonStr = String(scriptReplFn(code || "", JSON.stringify(arr), true) || "{}");
      const parsed = JSON.parse(jsonStr);
      parsed.id = id;
      parsed.runtime_ms = Math.round(performance.now() - t0);
      self.postMessage(parsed);
      return;
    }
    const resProxy = runnerFn(code, stdin || "");
    const [ok, stdout, stderr, error_type] = resProxy.toJs();
    if (resProxy && typeof resProxy.destroy === "function") resProxy.destroy();
    self.postMessage({
      id,
      ok: Boolean(ok),
      stdout: stdout || "",
      stderr: stderr || "",
      error_type: error_type || "",
      runtime_ms: Math.round(performance.now() - t0),
    });
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      stdout: "",
      stderr: err && err.message ? err.message : String(err),
      error_type: "PyodideError",
      runtime_ms: Math.round(performance.now() - t0),
    });
  }
};
