"""复核切片落地：把 HTML 复核页导出的 *_reviewed.csv 拆成切片，按标签放进 training_data/<类别>/。

数据飞轮第 2 步（feedback.bat 会先跑本脚本，再跑 feedback.py 重训）：
  1. 在 ht3_3class.py 生成的人工复核页里逐条回听，判错的点「错误」并选正确类别；
  2. 点「导出复核结果 CSV」得到 <录音名>_reviewed.csv（含 judgment / label / wav_b64 三列）；
  3. 本脚本读取这些 CSV：label 有值按 label，否则按 prediction（默认正确），
     把 wav_b64 解码成 WAV 落到 training_data/cough/ 或 training_data/non_cough/；
  4. feedback.py 读取 training_data 下的切片，并入基础集重训 forest3.npz。

幂等：目标文件夹里已存在同名切片则跳过，重复运行不会重复计数。
改类：同一事件在旧一轮复核里落在另一类文件夹时，本次以最新复核为准把它移过来，
      旧文件先备份到 training_data/_conflict/，保证同一切片不会同时出现在两类。
CSV 里带 base64 长字段，读取前必须先放开 csv 字段上限。
"""
from __future__ import annotations

import base64
import binascii
import csv
import io
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parent
TRAIN_DIR = ROOT / "training_data"
CONFLICT_DIR = TRAIN_DIR / "_conflict"
LABELS = ("cough", "non_cough")
SAMPLE_RATE = 44100
EXPORT_SUFFIX = "_reviewed.csv"

# 复核页导出的 CSV 默认落在浏览器下载目录，也要能直接读到
SEARCH_DIRS = [
    TRAIN_DIR,
    ROOT / "results",
    ROOT,
    Path.home() / "Downloads",
]


def find_review_csvs() -> list[Path]:
    """在各候选目录里找 *_reviewed.csv，按修改时间从旧到新处理，同名只取最新一份。"""
    found: dict[str, Path] = {}
    for d in SEARCH_DIRS:
        if not d.is_dir():
            continue
        for p in d.glob(f"*{EXPORT_SUFFIX}"):
            key = p.name.lower()
            if key not in found or p.stat().st_mtime > found[key].stat().st_mtime:
                found[key] = p
    return sorted(found.values(), key=lambda p: p.stat().st_mtime)


def target_label(row: dict) -> str:
    """判错取人工选的 label；默认正确取 prediction。都非法时返回空串。"""
    if (row.get("judgment") or "").strip() == "bad":
        lab = (row.get("label") or "").strip()
        if lab in LABELS:
            return lab
    pred = (row.get("prediction") or "").strip()
    return pred if pred in LABELS else ""


def decode_wav(b64: str) -> bytes | None:
    b64 = (b64 or "").strip()
    if not b64:
        return None
    try:
        raw = base64.b64decode(b64, validate=False)
    except (binascii.Error, ValueError):
        return None
    try:
        y, sr = sf.read(io.BytesIO(raw), dtype="float32")
    except Exception:
        return None
    if sr != SAMPLE_RATE or y.ndim != 1 or y.size == 0 or not np.isfinite(y).all():
        return None
    return raw


def main() -> int:
    csv.field_size_limit(min(sys.maxsize, 2**31 - 1))

    csvs = find_review_csvs()
    if not csvs:
        print("未找到 *_reviewed.csv。请先在复核页点「导出复核结果 CSV」，")
        print("再把它放到 training_data / results / 工程根目录 / 浏览器下载目录之一。")
        return 1

    print(f"发现 {len(csvs)} 份复核 CSV：")
    for p in csvs:
        print("  -", p)

    seen: set[tuple[str, str]] = set()
    added = {lab: 0 for lab in LABELS}
    moved = {lab: 0 for lab in LABELS}
    skipped_exist = 0
    skipped_dup = 0
    skipped_bad = 0
    total_rows = 0

    for path in csvs:
        with path.open("r", encoding="utf-8-sig", newline="") as f:
            rows = list(csv.DictReader(f))
        print(f"\n[{path.name}] 共 {len(rows)} 条")
        for row in rows:
            total_rows += 1
            eid = (row.get("event_id") or "").strip() or (row.get("filename") or "").strip()
            key = ((row.get("recording") or "").strip(), eid)
            if key in seen:
                skipped_dup += 1
                continue
            seen.add(key)

            lab = target_label(row)
            if not lab:
                skipped_bad += 1
                print(f"  ! 跳过 {eid}：judgment/label 无法确定类别")
                continue

            name = (row.get("filename") or "").strip() or f"{eid}.wav"
            if not name.lower().endswith(".wav"):
                name += ".wav"
            dest = TRAIN_DIR / lab / name
            if dest.exists():
                skipped_exist += 1
                continue

            raw = decode_wav(row.get("wav_b64", ""))
            if raw is None:
                skipped_bad += 1
                print(f"  ! 跳过 {eid}：wav_b64 为空、损坏或不是 44.1kHz 单声道")
                continue

            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(raw)

            # 同一切片曾在另一类文件夹里：以本次复核为准移走旧的，先备份防误删
            other = TRAIN_DIR / ("non_cough" if lab == "cough" else "cough") / name
            if other.exists():
                CONFLICT_DIR.mkdir(parents=True, exist_ok=True)
                backup = CONFLICT_DIR / f"{other.parent.name}__{name}"
                other.replace(backup)
                moved[lab] += 1
                print(f"  ~ {eid} 改类 {other.parent.name} -> {lab}（旧的备份为 _conflict/{backup.name}）")
            else:
                added[lab] += 1
                print(f"  + {lab}/{name}")

    print("\n落地结果：")
    for lab in LABELS:
        n = len(list((TRAIN_DIR / lab).glob("*.wav"))) if (TRAIN_DIR / lab).is_dir() else 0
        print(f"  training_data/{lab}: 本次新增 {added[lab]} 条、改类 {moved[lab]} 条，目录现有 {n} 条")
    print(f"  读取 {total_rows} 行；已存在跳过 {skipped_exist}；重复跳过 {skipped_dup}；无效跳过 {skipped_bad}")

    # 同一事件同时出现在两类文件夹说明数据有矛盾，提示人工确认
    both = []
    for lab in LABELS:
        d = TRAIN_DIR / lab
        if d.is_dir():
            both_hit = [p.name for p in d.glob("*.wav")
                        if (TRAIN_DIR / ("non_cough" if lab == "cough" else "cough") / p.name).exists()]
            both.extend(f"{lab}/{n}" for n in both_hit)
    if both:
        print("\n[注意] 这些切片仍同时存在于两类，可能是手工放进去的，请在训练前确认标签：")
        for b in sorted(both):
            print("  ", b)

    if sum(added.values()) + sum(moved.values()) == 0:
        print("\n本次没有新增切片（可能都已收集过）。继续用现有 training_data 重训即可。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
