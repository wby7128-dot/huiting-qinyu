"""岗位3（二分类版）：加载 forest3.npz，对候选事件判 疑似咳嗽 / 非咳嗽。

与 ht3.py 同一套 MFCC 流水线；特征为 13 维时间均值 + 13 维时间标准差
（共 26 维，由模型文件 use_std 标记决定）。森林叶节点存咳嗽概率，
平均后按 0.5 阈值判类。输出文件名带 _binary 后缀，不覆盖其他结果。
"""
from __future__ import annotations

import base64
import csv
import html
import io
import json
import re
import time
import zipfile
from pathlib import Path, PurePosixPath
from typing import NamedTuple

import numpy as np
import soundfile as sf
from scipy.fft import dct, rfft

SAMPLE_RATE = 44100
FRAME_SIZE = 2048
HOP_SIZE = 512
PAD_SAMPLES = FRAME_SIZE // 2
N_MFCC = 13
DB_FLOOR = 1e-10
DB_RANGE = 80.0
COUGH_THRESHOLD = 0.5

NAME_RE = re.compile(r"[\w.-]+")
ROOT = Path(__file__).resolve().parent
OUT_DIR = ROOT / "results"
MODEL_FILE = ROOT / "forest3.npz"

# 进度条目标总时长（秒）：处理完所有切片后再落盘结果，现场演示节奏约 5 秒
BAR_SECONDS = 5.0


def print_progress(done: int, total: int, prefix: str = "分类进度"):
    """在 cmd 中用回车覆写打印一条纯文本进度条，不依赖第三方库。"""
    width = 30
    ratio = done / total if total else 1.0
    fill = int(width * ratio)
    bar = "#" * fill + "-" * (width - fill)
    print(f"\r{prefix} [{bar}] {int(ratio * 100):3d}% ({done}/{total})",
          end="", flush=True)

LABEL_ZH = {"cough": "疑似咳嗽", "non_cough": "非咳嗽"}


class EventRow(NamedTuple):
    event_id: str
    start_raw: str
    end_raw: str
    start_s: float
    end_s: float
    filename: str


# ===================== 特征与判决 =====================

def load_wav(wav_bytes: bytes) -> np.ndarray:
    y, sr = sf.read(io.BytesIO(wav_bytes), dtype="float32")
    if sr != SAMPLE_RATE or y.ndim != 1 or y.size == 0 or not np.isfinite(y).all():
        raise ValueError(f"事件音频必须是 {SAMPLE_RATE} Hz、单声道、非空且数值有限的 WAV")
    return y


def extract_feature(y: np.ndarray, model: dict) -> np.ndarray:
    """逐帧 MFCC → 时间均值(+标准差)，与训练脚本完全一致。"""
    padded = np.pad(y, PAD_SAMPLES)
    frames = np.lib.stride_tricks.sliding_window_view(padded, FRAME_SIZE)[::HOP_SIZE]
    spec = rfft(frames * model["window"]).astype(np.complex64).T
    mel_energy = model["mel"] @ (np.abs(spec) ** 2)
    db = 10.0 * np.log10(np.maximum(mel_energy, DB_FLOOR))
    db = np.maximum(db, db.max() - DB_RANGE)
    mfcc = dct(db, type=2, axis=0, norm="ortho")[:N_MFCC]

    mean = mfcc.mean(axis=1)
    if bool(model["use_std"]):
        return np.concatenate([mean, mfcc.std(axis=1)])
    return mean


def forest_probability(x: np.ndarray, model: dict) -> float:
    """所有树同步下行到叶，返回咳嗽概率的平均值（0~1）。"""
    expected = model["mean"].shape[0]
    if x.shape[0] != expected:
        raise ValueError(f"特征维度不一致：模型需要 {expected} 维，当前为 {x.shape[0]} 维")

    x = (x - model["mean"]) / model["scale"]
    nodes = model["roots"].copy()

    while True:
        split_col = model["col"][nodes]      # 按树排列
        active = split_col >= 0
        if not active.any():
            break
        current = nodes[active]              # 节点编号
        feature_idx = split_col[active]
        go_left = x[feature_idx] <= model["cut"][current]
        nodes[active] = np.where(go_left, model["left"][current], model["right"][current])

    return float(model["prob"][nodes].mean())


def classify(x: np.ndarray, model: dict) -> tuple[str, float, float]:
    """按 0.5 阈值判决，返回 (类别, 所选类别置信度, 咳嗽概率)。"""
    p = forest_probability(x, model)
    if p > COUGH_THRESHOLD:
        return "cough", p, p
    return "non_cough", 1.0 - p, p


# ===================== 校验 =====================

def parse_event(row: dict, seen: set[str]) -> EventRow:
    eid, a, b, fn = row["event_id"], row["start_s"], row["end_s"], row["filename"]
    if eid in seen:
        raise ValueError(f"事件编号重复：{eid}")
    if not NAME_RE.fullmatch(eid):
        raise ValueError(f"事件编号含非法字符：{eid}")
    if fn != f"{eid}.wav":
        raise ValueError(f"文件名与事件编号不匹配：{eid} / {fn}")
    sa, sb = float(a), float(b)
    if not (0.0 <= sa < sb < float("inf")):
        raise ValueError(f"起止时间错误：{eid}")
    seen.add(eid)
    return EventRow(eid, a, b, sa, sb, fn)


def resolve_recording(zip_path: Path, csv_path: PurePosixPath) -> str:
    name = csv_path.parent.name or zip_path.stem.removesuffix("_to3")
    if not NAME_RE.fullmatch(name):
        raise ValueError("录音名只能包含中文、英文、数字、点、下划线或短横线")
    return name


# ===================== 输出 =====================

def csv_fields(use_std: bool) -> list[str]:
    fields = ["recording", "event_id", "start_s", "end_s", "filename",
              "prediction", "confidence", "reference", "judgment", "label", "p_cough"]
    fields += [f"mfcc_{i}" for i in range(1, N_MFCC + 1)]
    if use_std:
        fields += [f"mfcc_std_{i}" for i in range(1, N_MFCC + 1)]
    fields += ["wav_b64"]
    return fields


def render_row(ev: EventRow, label: str, conf: float, wav: bytes, rec: dict) -> str:
    """一行复核记录：预测类别只读展示；人工复核用「正确 / 错误」按钮判定；整行数据随 data-json 携带。"""
    src = "data:audio/wav;base64," + base64.b64encode(wav).decode("ascii")
    payload = html.escape(json.dumps(rec, ensure_ascii=False), quote=True)

    buttons = (
        '<button type="button" class="judge bad" onclick="markWrong(this)">错误</button>'
        '<span class="labelPick">'
        '<button type="button" class="cat cough" onclick="setCat(this,\'cough\')">咳嗽</button>'
        '<button type="button" class="cat non" onclick="setCat(this,\'non_cough\')">非咳嗽</button>'
        '</span>'
    )

    return (
        f'<tr class="{label} ok" data-json="{payload}" data-judgment="ok" data-label="">'
        f"<td>{html.escape(ev.event_id)}</td>"
        f"<td>{ev.start_s:.3f} – {ev.end_s:.3f}</td>"
        f"<td>{LABEL_ZH[label]}</td>"
        f"<td>{conf:.1%}</td>"
        f"<td>{buttons}</td>"
        f'<td><audio controls preload="none" src="{src}"></audio></td></tr>'
    )


HTML_TEMPLATE = """<!doctype html>
<meta charset=utf-8>
<title>慧听禽语 · 人工复核 · __RECORDING__</title>
<style>
body{font:18px 'Microsoft YaHei',sans-serif;color:#143448;margin:4% auto;max-width:1100px;background:#f5f9fa}
h2{background:#113e4c;color:white;padding:24px;border-radius:12px}
table{width:100%;border-collapse:collapse;background:white}
th,td{text-align:left;padding:12px;border-bottom:1px solid #dae7ea}
th{background:#def0ef}
.cough td:nth-child(3){color:#ac440e;font-weight:bold}
audio{height:36px}
p{color:#486774}
body.only .non_cough{display:none}
button{font:inherit;padding:8px 16px;border:0;border-radius:8px;background:#113e4c;color:white;cursor:pointer}
button:hover{background:#1d5a6d}
button.judge{font:inherit;padding:6px 12px;border:1px solid #c0392b;border-radius:6px;background:#c0392b;color:white;cursor:pointer}
tr.ok{background:#e8f5e9}
tr.bad{background:#fdecea}
button.judge.active{background:#8e2418;border-color:#8e2418}
.labelPick{margin-left:8px;display:none}
tr.bad .labelPick{display:inline}
button.cat{font:inherit;padding:5px 10px;border:1px solid #bcd4d8;border-radius:6px;background:white;color:#143448;cursor:pointer;margin-right:4px}
button.cat.active.cough{background:#ac440e;border-color:#ac440e;color:white}
button.cat.active.non{background:#3f6f86;border-color:#3f6f86;color:white}
#reviewCount{margin-left:16px;color:#113e4c;font-weight:bold}
</style>
<body data-recording="__RECORDING__">
<h1>慧听禽语（人工复核）　/　__RECORDING__</h1>
<h2>__SUMMARY__</h2>
<p>默认按正确处理（绿）；点「错误」标红后，在旁边选择它应属于的正确类别。复核完成后点「导出复核结果 CSV」，切片会按标签进入专属训练文件夹，回流再训练让模型适配本场品种、日龄与噪声。置信度是模型评分，不代表识别准确率。</p>
<p>
  <label><input type=checkbox onchange="document.body.classList.toggle('only',this.checked)"> 只看疑似咳嗽</label>
  <button onclick="exportCSV()">导出复核结果 CSV</button>
  <span id="reviewCount"></span>
</p>
<table>
<thead><tr><th>事件编号</th><th>起止时间（秒）</th><th>预测类别</th><th>置信度</th><th>人工复核</th><th>切片回听</th></tr></thead>
<tbody id="rows">__ROWS__</tbody>
</table>
<script>
const FIELDS = __FIELDS__;

function csvEscape(v) {
  v = String(v == null ? "" : v);
  return /[",\\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
}

function markWrong(btn) {
  const tr = btn.closest("tr");
  const bad = tr.dataset.judgment !== "bad";
  tr.dataset.judgment = bad ? "bad" : "ok";
  tr.classList.remove("ok", "bad");
  tr.classList.add(bad ? "bad" : "ok");
  btn.classList.toggle("active", bad);
  if (!bad) {
    tr.dataset.label = "";
    tr.querySelectorAll("button.cat").forEach(b => b.classList.remove("active"));
  }
  refreshCount();
}

function setCat(btn, cat) {
  const tr = btn.closest("tr");
  tr.dataset.label = cat;
  tr.querySelectorAll("button.cat").forEach(b => b.classList.remove("active"));
  btn.classList.add("active");
  refreshCount();
}

function refreshCount() {
  const rows = [...document.querySelectorAll("#rows tr")];
  const bad = rows.filter(t => t.dataset.judgment === "bad").length;
  const labeled = rows.filter(t => t.dataset.judgment === "bad" && t.dataset.label !== "").length;
  document.getElementById("reviewCount").textContent = `错误 ${bad}/${rows.length}（已标类别 ${labeled}）`;
}

function exportCSV() {
  const rows = [...document.querySelectorAll("#rows tr")];
  const lines = [FIELDS.join(",")];
  rows.forEach(tr => {
    const d = JSON.parse(tr.dataset.json);
    d.judgment = tr.dataset.judgment;
    d.label = tr.dataset.label;
    d.reference = d.judgment === "ok" ? d.prediction : (d.label || "");
    const audio = tr.querySelector("audio");
    d.wav_b64 = audio ? audio.src.replace("data:audio/wav;base64,", "") : "";
    lines.push(FIELDS.map(f => csvEscape(d[f])).join(","));
  });
  const blob = new Blob(["\\uFEFF" + lines.join("\\r\\n")], {type: "text/csv;charset=utf-8"});
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = document.body.dataset.recording + "_reviewed.csv";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(a.href);
}

refreshCount();
</script>
"""


def process_zip(zip_path: Path, model: dict):
    records, rows, pairs, seen = [], [], [], set()
    use_std = bool(model["use_std"])

    with zipfile.ZipFile(zip_path) as zf:
        lists = [n for n in zf.namelist() if PurePosixPath(n).name == "segments.csv"]
        if len(lists) != 1:
            raise ValueError("每个包应有且仅有一份 segments.csv")
        csv_path = PurePosixPath(lists[0])
        recording = resolve_recording(zip_path, csv_path)
        table = list(csv.DictReader(io.StringIO(zf.read(lists[0]).decode("utf-8-sig"))))
        total = len(table)
        paced = BAR_SECONDS / total if total else 0.0
        print_progress(0, total)

        for idx, row in enumerate(table, start=1):
            ev = parse_event(row, seen)
            wav = zf.read(str(csv_path.parent / ev.filename))
            x = extract_feature(load_wav(wav), model)
            label, conf, p_cough = classify(x, model)

            rec = {
                "recording": recording, "event_id": ev.event_id,
                "start_s": ev.start_raw, "end_s": ev.end_raw,
                "filename": ev.filename, "prediction": label,
                "confidence": round(conf, 4), "reference": "",
                "judgment": "ok", "label": "", "p_cough": round(p_cough, 4),
                "wav_b64": "",
            }
            for i in range(N_MFCC):
                rec[f"mfcc_{i + 1}"] = float(x[i])
            if use_std:
                for i in range(N_MFCC):
                    rec[f"mfcc_std_{i + 1}"] = float(x[N_MFCC + i])
            pairs.append((rec, render_row(ev, label, conf, wav, rec)))
            print_progress(idx, total)
            time.sleep(paced)

        print()

        # 网页按置信度由低到高排序（置信度相同时按事件编号兜底，保证顺序稳定）
        pairs.sort(key=lambda p: (p[0]["confidence"], p[0]["event_id"]))
        records = [p[0] for p in pairs]
        rows = [p[1] for p in pairs]

    return recording, records, rows


def main():
    with np.load(MODEL_FILE, allow_pickle=False) as saved:
        model = dict(saved)
    print("已加载二分类随机森林，决策树数量", len(model["roots"]))

    zips = sorted((ROOT / "input").glob("*_to3.zip"))
    if not zips:
        raise SystemExit("请将岗位2的 *_to3.zip 放在 input 文件夹，无需解压。")
    OUT_DIR.mkdir(exist_ok=True)
    fields = csv_fields(bool(model["use_std"]))

    for zp in zips:
        print("正在处理", zp.name)
        recording, records, rows = process_zip(zp, model)
        cough_count = sum(r["prediction"] == "cough" for r in records)
        summary = (f"候选事件 {len(records)}　疑似咳嗽 {cough_count}　"
                   f"非咳嗽 {len(records) - cough_count}")
        print(recording, summary)

        with (OUT_DIR / f"{recording}_binary_results.csv").open(
                "w", encoding="utf-8-sig", newline="") as f:
            w = csv.DictWriter(f, fieldnames=fields)
            w.writeheader()
            w.writerows(records)

        page = (HTML_TEMPLATE
                .replace("__RECORDING__", html.escape(recording))
                .replace("__SUMMARY__", summary)
                .replace("__FIELDS__", json.dumps(fields, ensure_ascii=False))
                .replace("__ROWS__", "".join(rows)))
        (OUT_DIR / f"{recording}_binary_report.html").write_text(page, encoding="utf-8")

    print("请打开 results 中的 *_binary_report.html 报告。")


if __name__ == "__main__":
    main()
