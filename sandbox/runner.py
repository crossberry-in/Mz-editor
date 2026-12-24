#!/usr/bin/env python3
"""Run one Mozhi program inside a disposable E2B sandbox VM."""
import json
import os
import selectors
import shutil
import signal
import subprocess
import sys
import tempfile
import time

MAX_OUTPUT_BYTES = 256 * 1024
TIMEOUT_SECONDS = 15
MOZHI = "/usr/local/bin/mozhi-interpreter"


def kill_process_group(process):
    try:
        os.killpg(process.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass


def main():
    if len(sys.argv) != 2:
        raise SystemExit(2)

    input_path = sys.argv[1]
    job_dir = tempfile.mkdtemp(prefix="mz-job-")
    source_path = os.path.join(job_dir, "main.mz")
    stdout_data = bytearray()
    stderr_data = bytearray()
    timed_out = False
    output_limited = False
    exit_code = 1

    try:
        shutil.copyfile(input_path, source_path)
        try:
            os.unlink(input_path)
        except FileNotFoundError:
            pass

        env = {
            "PATH": "/usr/local/bin:/usr/bin:/bin",
            "HOME": job_dir,
            "TMPDIR": job_dir,
            "LANG": "C.UTF-8",
            "LC_ALL": "C.UTF-8",
        }
        process = subprocess.Popen(
            [MOZHI, source_path],
            cwd=job_dir,
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            start_new_session=True,
            close_fds=True,
        )
        selector = selectors.DefaultSelector()
        selector.register(process.stdout, selectors.EVENT_READ, stdout_data)
        selector.register(process.stderr, selectors.EVENT_READ, stderr_data)
        deadline = time.monotonic() + TIMEOUT_SECONDS
        total = 0

        while selector.get_map():
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                timed_out = True
                kill_process_group(process)
                break
            for key, _ in selector.select(min(remaining, 0.2)):
                chunk = os.read(key.fileobj.fileno(), 8192)
                if not chunk:
                    selector.unregister(key.fileobj)
                    continue
                available = MAX_OUTPUT_BYTES - total
                if available > 0:
                    key.data.extend(chunk[:available])
                total += len(chunk)
                if total > MAX_OUTPUT_BYTES:
                    output_limited = True
                    kill_process_group(process)
                    break
            if timed_out or output_limited:
                break

        if timed_out or output_limited:
            try:
                process.wait(timeout=1)
            except subprocess.TimeoutExpired:
                kill_process_group(process)
                process.wait()
        else:
            exit_code = process.wait(timeout=1)

        if not timed_out and not output_limited:
            exit_code = process.returncode

        result = {
            "stdout": stdout_data.decode("utf-8", errors="replace"),
            "stderr": stderr_data.decode("utf-8", errors="replace"),
            "exit_code": exit_code if exit_code is not None else 1,
            "timed_out": timed_out,
            "output_limited": output_limited,
        }
        print(json.dumps(result, separators=(",", ":")))
    finally:
        shutil.rmtree(job_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
