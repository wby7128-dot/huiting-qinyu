"""从 SmartEars 基础集随机抽取 20 个样本（仅 Healthy / Sick，不含 None），按 input 现有 to3 包格式打成 zip。

健康与咳嗽两类的条数随机分配，合计 20 条；顺序也随机打乱。

输出：
  input/Base_to3.zip
    └─ Base/segments.csv        事件编号、起止时间、文件名（与原 segments.csv 同列）
    └─ Base/Base_0001.wav ...   直接沿用基础集原始 WAV 字节，格式不变
  input/base_sample_manifest.csv  事件编号 ↔ 基础集来源类别/文件名（备查，不参与推理）

原 input 下的旧 *_to3.zip 会被清空后替换。
"""
from __future__ import annotations

import csv
import io
import random
import zipfile
from collections import Counter
from pathlib import Path

import soundfile as sf

ROOT = Path(__file__).resolve().parent


DATASET_DIR = ROOT / "dataset"


def _find_base_zip() -> Path:
    """在 dataset 专属文件夹查找基础集压缩包（*.zip），找不到再提示。"""
    zips = sorted(DATASET_DIR.glob("*.zip"))
    if not zips:
        raise SystemExit("未在 dataset 文件夹找到基础集压缩包，请将 SmartEars 数据集 zip 放入 HT3\\dataset。")
    return zips[0]


BASE_ZIP = _find_base_zip()
INPUT_DIR = ROOT / "input"
N_SAMPLES = 20
RECORDING = "Base"


def main():
    if not BASE_ZIP.exists():
        raise SystemExit(f"找不到基础集压缩包：{BASE_ZIP}")

    with zipfile.ZipFile(BASE_ZIP) as zf:
        wavs = sorted(n for n in zf.namelist() if n.lower().endswith(".wav"))
    healthy = [n for n in wavs if n.split("/")[-2] == "Healthy"]
    sick = [n for n in wavs if n.split("/")[-2] == "Sick"]  # 咳嗽类，None 不抽取
    rng = random.Random()  # 每次运行使用系统随机种子，样本与两类比例都不固定
    n_healthy = rng.randint(1, N_SAMPLES - 1)  # 两类条数随机，且各自非空
    n_sick = N_SAMPLES - n_healthy
    picked = rng.sample(healthy, n_healthy) + rng.sample(sick, n_sick)
    rng.shuffle(picked)  # 混合顺序，不按类别分组

    # 清空旧的 input 包，避免推理脚本读到旧样本
    INPUT_DIR.mkdir(exist_ok=True)
    for old in INPUT_DIR.glob("*_to3.zip"):
        old.unlink()

    rows, manifest, entries = [], [], []
    with zipfile.ZipFile(BASE_ZIP) as zf:
        for i, name in enumerate(picked, 1):
            event_id = f"{RECORDING}_{i:04d}"
            filename = f"{event_id}.wav"
            raw = zf.read(name)
            info = sf.info(io.BytesIO(raw))
            base_class = name.split("/")[-2]
            rows.append({
                "event_id": event_id,
                "start_s": "0.0",
                "end_s": f"{info.duration:.6f}".rstrip("0").rstrip("."),
                "filename": filename,
            })
            manifest.append({
                "event_id": event_id,
                "base_class": base_class,
                "source_name": name.split("/")[-1],
            })
            entries.append((filename, raw))

    # segments.csv（保持与原包完全相同的列顺序）
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=["event_id", "start_s", "end_s", "filename"])
    w.writeheader()
    w.writerows(rows)
    csv_text = buf.getvalue()

    out_zip = INPUT_DIR / f"{RECORDING}_to3.zip"
    with zipfile.ZipFile(out_zip, "w", zipfile.ZIP_DEFLATED) as zout:
        zout.writestr(f"{RECORDING}/segments.csv", csv_text)
        for filename, raw in entries:
            zout.writestr(f"{RECORDING}/{filename}", raw)

    with (INPUT_DIR / "base_sample_manifest.csv").open("w", encoding="utf-8-sig", newline="") as f:
        mw = csv.DictWriter(f, fieldnames=["event_id", "base_class", "source_name"])
        mw.writeheader()
        mw.writerows(manifest)

    cls = Counter(r["base_class"] for r in manifest)
    print(f"已生成 {out_zip.name}：{len(rows)} 条样本，类别分布 {dict(cls)}")


if __name__ == "__main__":
    main()
