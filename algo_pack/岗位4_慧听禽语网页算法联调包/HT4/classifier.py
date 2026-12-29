"""岗位3：加载已训练的随机森林，对岗位2的候选事件进行分类。"""
from pathlib import Path, PurePosixPath
import io
import numpy as np
import soundfile as sf
from scipy.fft import rfft, dct

ROOT = Path(__file__).resolve().parent
OUT = ROOT / 'results'

def feature(data, model):
    """按训练时的参数提取13维MFCC时间均值。"""
    y, sr = sf.read(io.BytesIO(data), dtype='float32')
    if sr != 44100 or y.ndim != 1 or not len(y) or not np.isfinite(y).all():
        raise ValueError('需要岗位2导出的非空、单声道、44100 Hz WAV 切片')
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(y,1024),2048)[::512]
    spec = rfft(frames * model['window']).astype('complex64').T
    mel = model['mel'] @ (abs(spec)**2)
    db = 10 * np.log10(np.maximum(mel,1e-10))
    db = np.maximum(db,db.max()-80)
    return dct(db,type=2,axis=0,norm='ortho')[:13].mean(axis=1)

def predict(x, model):
    # 复用训练集的标准化参数，不在现场重新拟合。
    x = x.copy()
    x -= model['mean']
    x /= model['scale']
    # 每棵树从根节点沿左右分支走到叶节点，平均各树给出的咳嗽概率。
    nodes = model['roots'].copy()
    while True:
        active = model['col'][nodes] >= 0
        if not active.any():
            break
        n = nodes[active]
        go_left = x[model['col'][n]] <= model['cut'][n]
        nodes[active] = np.where(go_left,model['left'][n],model['right'][n])
    p = float(model['prob'][nodes].mean())
    return ('cough',p) if p > 0.5 else ('non_cough',1-p)


with np.load(ROOT/'rf_final.npz',allow_pickle=False) as f:
    MODEL=dict(f)
