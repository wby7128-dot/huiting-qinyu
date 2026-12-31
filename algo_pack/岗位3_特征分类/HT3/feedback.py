"""复核标签回流：读取 training_data 文件夹里的人工复核切片，并入 SmartEars 基础集重训 forest3.npz。

数据飞轮闭环：
  1. 在 HTML 复核页逐条回听，判错时改选正确类别，导出 *_reviewed.csv；
  2. collect_review.py 把 CSV 里的切片按标签落地到 training_data/<类别>/；
  3. 本脚本读取 training_data 切片，提取与基础集一致的 MFCC 特征，并入训练集重训；
  4. 旧模型自动备份为 forest3_prev.npz。

评估仍在 SmartEars 原始按录音组留出的测试集上进行；复核切片全部进入训练集，不参与留出划分。
"""
from __future__ import annotations

import io
import zipfile
from pathlib import Path

import numpy as np
import soundfile as sf
from sklearn.metrics import (
    accuracy_score,
    classification_report,
    confusion_matrix,
    f1_score,
)
from sklearn.preprocessing import StandardScaler

import train3 as base

ROOT = Path(__file__).resolve().parent
REVIEW_DIR = ROOT / "training_data"
REVIEW_LABELS = {"cough": 1, "non_cough": 0}


def load_review_slices(window: np.ndarray, mel: np.ndarray) -> tuple[np.ndarray, np.ndarray, list[str]]:
    """读取 review_train/<类别>/*.wav，返回 (特征矩阵, 标签, 组名)。"""
    X, y, groups = [], [], []
    for folder, val in REVIEW_LABELS.items():
        d = REVIEW_DIR / folder
        if not d.exists():
            continue
        for f in sorted(d.glob("*.wav")):
            yv, sr = sf.read(f, dtype="float32")
            if sr != base.SAMPLE_RATE or yv.ndim != 1 or yv.size == 0:
                continue
            m = base.mfcc_frames(yv, window, mel)
            X.append(np.concatenate([m.mean(axis=1), m.std(axis=1)]))
            y.append(val)
            groups.append(f"rev_{f.stem}")

    if not X:
        raise SystemExit("review_train 下没有切片；请先在复核页导出 CSV 并运行 collect_review.py。")
    return np.asarray(X), np.asarray(y), groups


def extract_base_features() -> tuple[np.ndarray, np.ndarray, list[str], np.ndarray, np.ndarray]:
    """按 train3 同一管线从 SmartEars 压缩包提取 26 维特征，返回 (X, y, 录音组, 窗函数, 梅尔矩阵)。"""
    # 窗函数和梅尔矩阵保存在模型文件里；原 forest.npz 缺失时回退到当前 forest3.npz
    ref_model = "forest.npz" if (ROOT / "forest.npz").exists() else "forest3.npz"
    with np.load(ROOT / ref_model, allow_pickle=False) as saved:
        window, mel = saved["window"], saved["mel"]

    means, stds, labels, groups = [], [], [], []
    with zipfile.ZipFile(base.DATASET_ZIP) as zf:
        wavs = sorted(n for n in zf.namelist() if n.lower().endswith(".wav"))
        for i, name in enumerate(wavs):
            folder = name.split("/")[1]
            y, sr = sf.read(io.BytesIO(zf.read(name)), dtype="float32")
            if sr != base.SAMPLE_RATE or y.ndim != 1 or y.size == 0:
                raise ValueError(f"音频格式不符：{name}")
            m = base.mfcc_frames(y, window, mel)
            means.append(m.mean(axis=1))
            stds.append(m.std(axis=1))
            labels.append(base.FOLDER2LABEL[folder])
            groups.append(base.recording_group(name.rsplit("/", 1)[-1]))
            if (i + 1) % 1000 == 0:
                print(f"基础集特征提取 {i + 1}/{len(wavs)}")

    X = np.hstack([np.asarray(means), np.asarray(stds)])
    return X, np.asarray(labels), groups, window, mel


def main():
    x_base, y_base, groups_base, window, mel = extract_base_features()
    x_rev, y_rev, groups_rev = load_review_slices(window, mel)

    print(f"复核回流切片：{len(x_rev)} 条（cough={int((y_rev == 1).sum())}，"
          f"non_cough={int((y_rev == 0).sum())}）")
    if x_rev.shape[1] != x_base.shape[1]:
        raise ValueError(f"复核特征 {x_rev.shape[1]} 维与基础集 {x_base.shape[1]} 维不一致")

    X = np.vstack([x_base, x_rev])
    y = np.concatenate([y_base, y_rev])

    # 留出划分只基于基础集分组；复核切片下标整体并入训练集
    tr, te = base.group_split(y_base, groups_base)
    rev_idx = np.arange(len(y_base), len(y))
    tr_all = np.concatenate([tr, rev_idx])

    # 回流模型：基础训练集 + 复核切片
    scaler = StandardScaler().fit(X[tr_all])
    rf = base.make_forest().fit(scaler.transform(X[tr_all]), y[tr_all])

    pred = rf.predict(scaler.transform(X[te]))
    acc = accuracy_score(y_base[te], pred)
    f1 = f1_score(y_base[te], pred, average="macro")
    print(f"\n回流后独立测试集：准确率={acc:.4f}  macro-F1={f1:.4f}")
    print(classification_report(y_base[te], pred, target_names=base.CLASSES, digits=4))
    print("混淆矩阵（行=真实，列=预测，顺序 non_cough/cough）：")
    print(confusion_matrix(y_base[te], pred))

    # 备份旧模型，再用 基础集+复核切片 全量重训并导出
    old = ROOT / "forest3.npz"
    if old.exists():
        (ROOT / "forest3_prev.npz").write_bytes(old.read_bytes())
        print("\n旧模型已备份为 forest3_prev.npz")

    scaler_all = StandardScaler().fit(X)
    rf_all = base.make_forest().fit(scaler_all.transform(X), y)
    base.export_forest(rf_all, scaler_all, window=window, mel=mel, use_std=True, path=old)
    print("新模型已导出 forest3.npz")


if __name__ == "__main__":
    main()
