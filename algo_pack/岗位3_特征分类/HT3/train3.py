"""用 SmartEars 数据集训练二分类随机森林：cough(疑似咳嗽) / non_cough(非咳嗽)。

标签映射：Sick → cough(正类)；Healthy、None → non_cough(负类)。
特征与现有管线完全一致：44.1kHz 单声道 → 2048/512 分帧 → 加窗 rfft
→ 梅尔滤波(128) → 对数 dB(80dB 截断) → DCT-II 取前 13 维。
窗函数与梅尔矩阵直接复用 forest.npz，保证特征空间一致。

对比两种特征方案（13 维时间均值 / 26 维均值+标准差），按录音分组
做 80/20 划分防止同一段录音的切片同时出现在训练和测试集，
选 macro-F1 更高者，用全部数据重训后导出 forest3.npz。
"""
from __future__ import annotations

import io
import re
import zipfile
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.fft import dct, rfft
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix, f1_score
from sklearn.preprocessing import StandardScaler

ROOT = Path(__file__).resolve().parent


DATASET_DIR = ROOT / "dataset"


def _find_dataset_zip() -> Path:
    """在 dataset 专属文件夹查找基础集压缩包（*.zip），找不到再提示。"""
    zips = sorted(DATASET_DIR.glob("*.zip"))
    if not zips:
        raise SystemExit("未在 dataset 文件夹找到基础集压缩包，请将 SmartEars 数据集 zip 放入 HT3\\dataset。")
    return zips[0]


DATASET_ZIP = _find_dataset_zip()

SAMPLE_RATE = 44100
FRAME_SIZE = 2048
HOP_SIZE = 512
PAD_SAMPLES = FRAME_SIZE // 2
N_MFCC = 13
DB_FLOOR = 1e-10
DB_RANGE = 80.0
SEED = 42

CLASSES = ["non_cough", "cough"]            # 导出顺序固定，下标 1 为正类 cough
FOLDER2LABEL = {"Healthy": 0, "Sick": 1, "None": 0}


def mfcc_frames(y: np.ndarray, window: np.ndarray, mel: np.ndarray) -> np.ndarray:
    """返回 (13, 帧数) 的逐帧 MFCC，计算步骤与 ht3.extract_mfcc 完全一致。"""
    padded = np.pad(y, PAD_SAMPLES)
    frames = np.lib.stride_tricks.sliding_window_view(padded, FRAME_SIZE)[::HOP_SIZE]
    spec = rfft(frames * window).astype(np.complex64).T
    mel_energy = mel @ (np.abs(spec) ** 2)
    db = 10.0 * np.log10(np.maximum(mel_energy, DB_FLOOR))
    db = np.maximum(db, db.max() - DB_RANGE)
    return dct(db, type=2, axis=0, norm="ortho")[:N_MFCC]


def recording_group(filename: str) -> str:
    """去掉切片后缀 -N，同一条原始录音的切片归为一组。"""
    return re.sub(r"-\d+$", "", Path(filename).stem)


def group_split(y, groups, train_frac=0.8):
    """每个类别内部按录音组 80/20 划分，组不跨集，类别比例保持。"""
    rng = np.random.default_rng(SEED)
    groups = np.asarray(groups)
    train_idx, test_idx = [], []
    for c in np.unique(y):
        idx = np.where(y == c)[0]
        uniq = np.unique(groups[idx])
        rng.shuffle(uniq)
        train_groups = set(uniq[: int(len(uniq) * train_frac)])
        for i in idx:
            (train_idx if groups[i] in train_groups else test_idx).append(i)
    return np.array(train_idx), np.array(test_idx)


def make_forest() -> RandomForestClassifier:
    return RandomForestClassifier(
        n_estimators=200,
        min_samples_leaf=2,
        max_features="sqrt",
        n_jobs=-1,
        random_state=SEED,
    )


def export_forest(rf, scaler, window, mel, use_std, path: Path):
    """展平成与 forest.npz 相同的数组结构；prob 为 1 维咳嗽概率（叶节点）。"""
    roots, cols, cuts, lefts, rights, probs = [], [], [], [], [], []
    offset = 0
    for est in rf.estimators_:
        t = est.tree_
        n = t.node_count
        roots.append(offset)
        cols.append(t.feature)                      # 叶节点为 -2
        cuts.append(t.threshold)
        lefts.append(np.where(t.children_left >= 0, t.children_left + offset, -1))
        rights.append(np.where(t.children_right >= 0, t.children_right + offset, -1))
        v = t.value.reshape(n, -1)                   # (n, 2)，列序与 CLASSES 一致
        row_sum = v.sum(axis=1)
        cough_prob = v[:, 1] / np.maximum(row_sum, 1e-12)
        probs.append(cough_prob)
        offset += n

    np.savez(
        path,
        window=window,
        mel=mel,
        mean=scaler.mean_,
        scale=scaler.scale_,
        roots=np.array(roots, dtype=np.int64),
        col=np.concatenate(cols).astype(np.int64),
        cut=np.concatenate(cuts),
        left=np.concatenate(lefts).astype(np.int64),
        right=np.concatenate(rights).astype(np.int64),
        prob=np.concatenate(probs),                 # 1 维：咳嗽概率
        classes=np.array(CLASSES),
        use_std=np.array(use_std),
        n_mfcc=np.array(N_MFCC),
    )
    print(f"已导出 {path.name}：{len(roots)} 棵树，{offset} 个节点，"
          f"特征 {scaler.mean_.shape[0]} 维（use_std={use_std}）")


def main():
    # 窗函数和梅尔矩阵保存在模型文件里；原 forest.npz 缺失时回退到当前 forest3.npz
    ref_model = "forest.npz" if (ROOT / "forest.npz").exists() else "forest3.npz"
    with np.load(ROOT / ref_model, allow_pickle=False) as saved:
        window = saved["window"]
        mel = saved["mel"]

    means, stds, labels, groups = [], [], [], []
    with zipfile.ZipFile(DATASET_ZIP) as zf:
        wavs = sorted(n for n in zf.namelist() if n.lower().endswith(".wav"))
        for i, name in enumerate(wavs):
            folder = name.split("/")[1]
            y, sr = sf.read(io.BytesIO(zf.read(name)), dtype="float32")
            if sr != SAMPLE_RATE or y.ndim != 1 or y.size == 0:
                raise ValueError(f"音频格式不符：{name}")
            m = mfcc_frames(y, window, mel)
            means.append(m.mean(axis=1))
            stds.append(m.std(axis=1))
            labels.append(FOLDER2LABEL[folder])
            groups.append(recording_group(name.rsplit("/", 1)[-1]))
            if (i + 1) % 1000 == 0:
                print(f"特征提取 {i + 1}/{len(wavs)}")

    x_mean = np.asarray(means)
    x_full = np.hstack([x_mean, np.asarray(stds)])
    y = np.asarray(labels)
    print("类别分布：", {CLASSES[c]: int((y == c).sum()) for c in range(2)})
    print("录音组数：", len(set(groups)))

    tr, te = group_split(y, groups)
    print(f"训练 {len(tr)} 条 / 测试 {len(te)} 条（按录音组划分，组不跨集）")

    report_lines = []
    results = {}
    for tag, X, use_std in [("mfcc13_mean", x_mean, False),
                            ("mfcc26_mean_std", x_full, True)]:
        scaler = StandardScaler().fit(X[tr])
        rf = make_forest().fit(scaler.transform(X[tr]), y[tr])
        pred = rf.predict(scaler.transform(X[te]))
        acc = accuracy_score(y[te], pred)
        f1 = f1_score(y[te], pred, average="macro")
        results[tag] = (acc, f1, use_std)
        line = f"{tag}: 准确率={acc:.4f}  macro-F1={f1:.4f}"
        print(line)
        report_lines.append(line)

    best = max(results, key=lambda k: results[k][1])
    use_std = results[best][2]
    X = x_full if use_std else x_mean
    print(f"\n选用方案：{best}，用全部 {len(y)} 条重训最终模型")

    scaler = StandardScaler().fit(X)
    rf = make_forest().fit(scaler.transform(X), y)

    # 最终模型在独立测试集上的表现（用同一划分重训一次仅用于报告）
    rf_eval = make_forest().fit(scaler.transform(X[tr]), y[tr])
    pred = rf_eval.predict(scaler.transform(X[te]))
    report_lines.append(f"\n最终方案 {best} 的独立测试集评估：")
    report_lines.append(classification_report(y[te], pred, target_names=CLASSES, digits=4))
    cm = confusion_matrix(y[te], pred)
    report_lines.append("混淆矩阵（行=真实，列=预测，顺序 non_cough/cough）：")
    report_lines.append(str(cm))
    print("\n".join(report_lines[-6:]))

    export_forest(rf, scaler, window, mel, use_std, ROOT / "forest3.npz")
    (ROOT / "training_report.txt").write_text("\n".join(report_lines), encoding="utf-8")
    print("训练报告已写入 training_report.txt")


if __name__ == "__main__":
    main()
