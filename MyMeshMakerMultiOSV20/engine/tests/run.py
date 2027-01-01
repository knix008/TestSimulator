"""Runs the engine's tests, one process per file and a few at a time, and
prints them in the same fixed columns as the web tests.

    python engine/tests/run.py [test_tasks test_meshops …]
"""

import concurrent.futures as cf
import glob
import json
import os
import subprocess
import sys
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
WIDTH = 92
COLOR = sys.stdout.isatty() and not os.environ.get("NO_COLOR") or os.environ.get("FORCE_COLOR", "0") != "0"
STYLE = {"pass": "30;42", "fail": "97;41", "skip": "30;43", "name": "1;36", "dim": "2", "red": "31"}


def paint(style, text):
    return f"\x1b[{STYLE[style]}m{text}\x1b[0m" if COLOR else text


class Result(unittest.TestResult):
    def __init__(self):
        super().__init__()
        self.rows = []

    def startTest(self, test):
        super().startTest(test)
        self.began = time.time()

    def _add(self, test, state, note=""):
        name = str(getattr(test, "_testMethodName", test)).removeprefix("test_").replace("_", " ")
        self.rows.append([state, time.time() - getattr(self, "began", time.time()), f"{type(test).__name__} › {name}", note])

    def addSuccess(self, test):
        self._add(test, "pass")

    def addFailure(self, test, err):
        self._add(test, "fail", self._exc_info_to_string(err, test))

    def addError(self, test, err):
        # A library of the engine this Python lacks is no failure of ours.
        if isinstance(err[1], ModuleNotFoundError) and not str(err[1].name).startswith("mymeshmaker"):
            return self._add(test, "skip", str(err[1]))
        self.addFailure(test, err)

    def addSkip(self, test, reason):
        self._add(test, "skip", reason)

    def addSubTest(self, test, subtest, err):
        if err is not None:
            self._add(test, "fail", f"{subtest}\n" + self._exc_info_to_string(err, test))


def one(module):
    """In the child: run one file, its rows as JSON after a marker."""
    sys.path[:0] = [ROOT, HERE]
    result = Result()
    unittest.defaultTestLoader.loadTestsFromName(module).run(result)
    print("\n@@ROWS@@" + json.dumps(result.rows), flush=True)


def child(module):
    began = time.time()
    p = subprocess.run([sys.executable, os.path.abspath(__file__), "--one", module], capture_output=True, text=True, encoding="utf-8",
                       errors="replace", env={**os.environ, "PYTHONPATH": ROOT, "PYTHONIOENCODING": "utf-8"})
    _, mark, tail = p.stdout.rpartition("@@ROWS@@")
    rows = json.loads(tail.splitlines()[0]) if mark else [["fail", 0, "the file did not run", p.stderr[-2000:]]]
    return module, time.time() - began, rows


def wrap(text):
    lines = [""]
    for word in text.split(" "):
        if lines[-1] and len(lines[-1]) + 1 + len(word) > WIDTH:
            lines.append(word)
        else:
            lines[-1] = f"{lines[-1]} {word}".strip()
    return lines


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    wanted = sys.argv[1:] or sorted(os.path.basename(f)[:-3] for f in glob.glob(os.path.join(HERE, "test_*.py")))
    count = {"pass": 0, "fail": 0, "skip": 0}
    began = time.time()
    with cf.ThreadPoolExecutor(max(1, min(4, (os.cpu_count() or 2) // 4))) as pool:
        for module, took, rows in pool.map(child, wanted):
            state = "fail" if any(r[0] == "fail" for r in rows) else "pass" if any(r[0] == "pass" for r in rows) else "skip"
            print(f"{paint(state, f' {state.upper()} ')} {took:6.1f}s  {paint('name', module + '.py')}")
            for s, secs, name, note in rows:
                count[s] += 1
                first, *rest = wrap(name)
                print(f"{paint(s, f' {s.upper()} ')} {paint('dim', f'{secs:6.1f}s')}    {first}")
                for more in rest:
                    print(" " * 18 + more)
                if s == "fail":
                    print("\n".join(" " * 18 + paint("red", x) for x in note.rstrip().splitlines()[-12:]))
    print(paint("dim", "─" * 72))
    for label, value in (("Files", len(wanted)), ("Passed", count["pass"]), ("Failed", count["fail"]), ("Skipped", count["skip"]), ("Time", f"{time.time() - began:.1f}s")):
        print(f"{label:9s}{value!s:>7}")
    sys.exit(1 if count["fail"] else 0)


if __name__ == "__main__":
    one(sys.argv[2]) if sys.argv[1:2] == ["--one"] else main()
