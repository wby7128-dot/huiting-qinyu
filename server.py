# -*- coding: utf-8 -*-
"""
慧听禽语 · 局域网轻量中转服务（纯标准库，免安装第三方依赖）

职责：
  1. 托管 public/ 静态页面（后台 index.html / 前台大屏 screen.html）
  2. 接收后台采集端上报的四路麦克风电平/波形（POST /api/mic），经 SSE 实时推送给前台大屏
  3. 接收后台分类结果（POST /api/result），缓存并经 SSE 推送给前台；前台也可轮询 GET /api/state
  4. 种子结果来自 public/snapshot/bundle.json，保证首次打开大屏即有演示数据

启动：
  python server.py            # 默认 0.0.0.0:8088，局域网内大屏用本机 IP 访问
  python server.py 9000      # 指定端口
"""
import csv
import json
import queue
import shutil
import subprocess
import threading
from pathlib import Path
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from http.server import SimpleHTTPRequestHandler

ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / "public"
PORT = int(__import__("sys").argv[1]) if len(__import__("sys").argv) > 1 else 8088

# HT3 第三步（二分类）工程目录：按钮按下后真实运行其 bat 分类脚本
HT3_DIR = Path(r"C:\Users\54bob\Desktop\HT3")
HT3_BAT = HT3_DIR / "bat" / "ht3class.bat"
HT3_RESULTS = HT3_DIR / "results"
PUBLIC_REPORTS = PUBLIC / "reports"

# ---------- 内存状态 ----------
state_lock = threading.Lock()
latest_mic = {"type": "mic-levels", "ts": 0, "channels": []}
latest_result = {"type": "result", "ts": 0, "classify": None, "preprocess": None}
subscribers = []  # list[queue.Queue]


def seed_result():
    """用快照 bundle.json 作为初始结果，避免大屏首次打开为空。"""
    global latest_result
    snap = PUBLIC / "snapshot" / "bundle.json"
    try:
        bundle = json.loads(snap.read_text(encoding="utf-8"))
        latest_result = {
            "type": "result",
            "ts": datetime.now().timestamp(),
            "classify": bundle.get("classify"),
            "preprocess": bundle.get("preprocess"),
        }
    except Exception:
        pass


def broadcast(payload):
    """向所有 SSE 订阅者推送一条消息。"""
    dead = []
    for q in subscribers:
        try:
            q.put_nowait(payload)
        except queue.Full:
            dead.append(q)
    for q in dead:
        try:
            subscribers.remove(q)
        except ValueError:
            pass


def _run_classify_bat():
    """真实运行 HT3 的 ht3class.bat（二分类推理），合并采集标准输出/错误。"""
    log_lines = []
    exit_code = 1
    if not HT3_BAT.exists():
        return 1, [f"[启动失败] 未找到分类脚本：{HT3_BAT}"]
    env = dict(__import__("os").environ)
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUTF8"] = "1"
    try:
        proc = subprocess.Popen(
            ["cmd", "/c", str(HT3_BAT)],
            cwd=str(HT3_DIR),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            env=env,
        )
        try:
            for line in proc.stdout:
                log_lines.append(line.rstrip())
            proc.wait(timeout=90)
            exit_code = proc.returncode
        except subprocess.TimeoutExpired:
            proc.kill()
            log_lines.append("[超时] 分类进程运行超过 90 秒，已终止。")
            exit_code = 124
    except Exception as e:
        log_lines.append(f"[启动失败] {e}")
        exit_code = 1
    return exit_code, log_lines


def _collect_classify_result():
    """读取 HT3 最新二分类结果 CSV，把报告 HTML 复制到 public/reports 供前台加载。"""
    events, summary = [], {"total": 0, "cough": 0, "non_cough": 0, "model": "rf_final"}
    report_rel = None
    if not HT3_RESULTS.exists():
        return {"report": report_rel, "events": events, "summary": summary}

    reports = sorted(HT3_RESULTS.glob("*_binary_report.html"), key=lambda p: p.stat().st_mtime)
    csvs = sorted(HT3_RESULTS.glob("*_binary_results.csv"), key=lambda p: p.stat().st_mtime)

    if reports:
        latest_report = reports[-1]
        PUBLIC_REPORTS.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(latest_report, PUBLIC_REPORTS / latest_report.name)
        report_rel = f"reports/{latest_report.name}"

    if csvs:
        try:
            with open(csvs[-1], encoding="utf-8-sig", newline="") as f:
                rows = list(csv.DictReader(f))
            cough = 0
            for row in rows:
                pred = (row.get("prediction") or "").strip()
                if pred == "cough":
                    cough += 1
                mfcc = []
                for i in range(1, 14):
                    raw = (row.get(f"mfcc_{i}") or "").strip()
                    try:
                        mfcc.append(float(raw) if raw else 0.0)
                    except ValueError:
                        mfcc.append(0.0)
                events.append({
                    "event_id": row.get("event_id", ""),
                    "start_s": float(row.get("start_s") or 0),
                    "end_s": float(row.get("end_s") or 0),
                    "prediction": pred,
                    "confidence": float(row.get("confidence") or 0),
                    "p_cough": float(row.get("p_cough") or 0),
                    "mfcc": mfcc,
                    "audio": "",
                })
            summary = {"total": len(rows), "cough": cough,
                       "non_cough": len(rows) - cough, "model": "rf_final"}
        except Exception as e:
            events, summary = [], {"total": 0, "cough": 0, "non_cough": 0, "model": "rf_final"}
    return {"report": report_rel, "events": events, "summary": summary}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(PUBLIC), **kwargs)

    def log_message(self, fmt, *args):
        pass  # 静默访问日志

    # ---------- 工具 ----------
    def _send_json(self, obj, status=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except Exception:
            return {}

    # ---------- GET ----------
    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/api/health":
            self._send_json({"ok": True, "model": "rf_final", "features": 13})
            return
        if path == "/api/state":
            with state_lock:
                self._send_json(latest_result)
            return
        if path == "/api/stream":
            self._sse_stream()
            return
        # 其余走静态文件
        super().do_GET()

    def _sse_stream(self):
        q = queue.Queue(maxsize=64)
        with state_lock:
            subscribers.append(q)

        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "keep-alive")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()

        def emit(payload):
            data = json.dumps(payload, ensure_ascii=False)
            self.wfile.write(f"data: {data}\n\n".encode("utf-8"))
            self.wfile.flush()

        # 订阅即推当前最新两路状态
        with state_lock:
            emit(latest_mic)
            emit(latest_result)

        try:
            while True:
                try:
                    payload = q.get(timeout=15)
                    emit(payload)
                except queue.Empty:
                    # 心跳，保持长连接
                    self.wfile.write(b": ping\n\n")
                    self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass
        finally:
            with state_lock:
                try:
                    subscribers.remove(q)
                except ValueError:
                    pass

    # ---------- POST ----------
    def do_POST(self):
        global latest_mic, latest_result
        path = self.path.split("?", 1)[0]
        body = self._read_json()
        if path == "/api/mic":
            channels = body.get("channels") or []
            with state_lock:
                latest_mic = {"type": "mic-levels", "ts": body.get("ts", 0), "channels": channels}
                broadcast(latest_mic)
            self._send_json({"ok": True})
            return
        if path == "/api/result":
            with state_lock:
                latest_result = {
                    "type": "result",
                    "ts": datetime.now().timestamp(),
                    "classify": body.get("classify"),
                    "preprocess": body.get("preprocess"),
                }
                broadcast(latest_result)
            self._send_json({"ok": True})
            return
        if path == "/api/run-classify":
            exit_code, log = _run_classify_bat()
            result = _collect_classify_result()
            self._send_json({"ok": exit_code == 0, "exit_code": exit_code,
                             "log": log, **result})
            return
        self._send_json({"error": "not found"}, 404)


def main():
    seed_result()
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"慧听禽语中转服务已启动: http://0.0.0.0:{PORT}/  （大屏用本机局域网 IP 访问）")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.shutdown()


if __name__ == "__main__":
    main()
