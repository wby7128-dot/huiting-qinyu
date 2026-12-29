from pathlib import Path
import csv, shutil
import numpy as np
from scipy import signal
import soundfile as sf
from endpoint import short_time_energy, zero_crossing_rate, double_threshold_endpoint_detection
from charts import draw

ROOT = Path(__file__).resolve().parent

PASS = (1000, 6000)
STOP = (1500, 6000)  # 沿用原批量脚本，范围较宽，检查是否也削弱目标声
HIGH, LOW = 0.5, 0.2
SUB = 1.0   # 谱减强度，比较0.5和1.0
NAMES = ['00_input','01_bandpass','02_bandstop','03_wiener','04_subtract']

def wiener(x, sr):
    """原批量维纳脚本的判决引导增益。修正重叠加窗、尾段和除零。"""
    n = 2*int(sr*0.01)
    hop = n//2
    win = np.hamming(n)
    frames = np.lib.stride_tricks.sliding_window_view(x[:int(sr*.12)],n)[::hop]
    noise = np.mean(abs(np.fft.fft(frames*win))**2,axis=0)
    inp = np.pad(x,(hop,n))
    acc = np.zeros_like(inp)
    weight = np.zeros_like(inp)
    last = 1.0
    for pos in range(0,len(x)+hop,hop):
        sl = slice(pos,pos+n)
        spec = np.fft.fft(inp[sl]*win)
        power = abs(spec)**2
        post = power / np.maximum(noise,1e-16)
        prior = .99*last + .01*np.maximum(post-1,0)
        gain = np.sqrt(prior/(1+prior))
        last = gain**2*post
        if np.mean(post*prior/(1+prior)-np.log1p(prior)) < .2:
            noise = .99*noise + .01*power
        acc[sl] += np.fft.ifft(spec*gain).real
        weight[sl] += win
    return (acc/np.maximum(weight,1e-12))[hop:hop+len(x)]

def subtract(x,sr):
    """前1秒估计背景幅度谱，保留相位。"""
    def stft(a):
        return signal.stft(a,fs=sr,nperseg=512,noverlap=256)[2]
    z = stft(x)
    noise = abs(stft(x[:sr])).mean(axis=1,keepdims=True)
    clean = np.maximum(abs(z)-SUB*noise,0)*np.exp(1j*np.angle(z))
    return signal.istft(clean,fs=sr,nperseg=512,noverlap=256)[1][:len(x)]

def process(file, out):
    x,sr = sf.read(file)
    assert sr==44100 and x.ndim==1 and len(x)>sr, '需使用44.1 kHz单声道，时长超过1秒'
    assert HIGH>LOW>0 and SUB>=0

    out.mkdir(exist_ok=True,parents=True)
    def save(i,y):
        if len(y)!=len(x) or not np.isfinite(y).all() or abs(y).max()>1: raise ValueError("音频超幅，请降低录音增益后再试")
        sf.write(out/(NAMES[i]+'.wav'),y,sr,subtype='PCM_24')
        print(file.stem,NAMES[i],flush=True)
    save(0,x)
    # 1. 带通，削弱频带两侧的干扰
    a = signal.sosfilt(signal.butter(2,PASS,fs=sr,btype='bandpass',output='sos'),x)
    save(1,a)
    # 2. 带阻，观察被抑制的频带与保留的声音
    b = signal.sosfilt(signal.butter(4,STOP,fs=sr,btype='bandstop',output='sos'),a)
    save(2,b)
    # 3. 维纳滤波
    c = wiener(b,sr)
    save(3,c)
    # 4. 谱减法
    save(4,subtract(c,sr))
    y,sr = sf.read(out/'04_subtract.wav')
    # 5. 提取候选事件。尚未识别咳嗽。
    hop=512
    energy=short_time_energy(y,1024,hop)
    zcr=zero_crossing_rate(y,1024,hop)
    hi,lo=energy.mean()*HIGH,energy.mean()*LOW
    pairs=double_threshold_endpoint_detection(energy,zcr,hi,lo,zcr.mean())
    events=[(i*hop,j*hop) for i,j in pairs if j>i]
    with (out/'segments.csv').open('w',newline='',encoding='utf-8-sig') as f:
        w=csv.writer(f)
        w.writerow(['event_id','start_s','end_s','filename'])
        for k,(s,e) in enumerate(events,1):
            eid=f'{file.stem}_{k:04d}'
            sf.write(out/(eid+'.wav'),y[s:e],sr,subtype='PCM_24')
            w.writerow([eid,round(s/sr,6),round(e/sr,6),eid+'.wav'])
    print('候选事件',len(events))
    # 仅打包本轮列入清单的文件，防止改参数后混入旧切片
    import zipfile
    with zipfile.ZipFile(out.parent/(file.stem+'_to3.zip'),'w',zipfile.ZIP_DEFLATED) as z:
        for p in [out/'segments.csv']+[out/f'{file.stem}_{i:04d}.wav' for i in range(1,len(events)+1)]:
            z.write(p,file.stem+'/'+p.name)
    draw(out,[x,a,b,c,y],sr,events,energy,zcr,hi,lo)
