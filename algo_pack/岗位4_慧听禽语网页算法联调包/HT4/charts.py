from pathlib import Path
import numpy as np, soundfile as sf
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from scipy.signal import stft
def draw(out,signals,sr,events,en,zcr,hi,lo):
    plt.rcParams.update({'font.sans-serif':['Microsoft YaHei','SimHei','DejaVu Sans'],'axes.unicode_minus':False,'font.size':12,'axes.spines.top':False,'axes.spines.right':False,'text.color':'#16394a'})
    names=['输入录音','带通滤波后','带阻滤波后','维纳滤波后','谱减法后']
    duration=len(signals[0])/sr
    fig,axes=plt.subplots(5,1,figsize=(13,9),sharex=True,layout='constrained')
    fig.suptitle(out.name+'    四阶段降噪对照    /    同一时段、同一色标',fontsize=18)
    for a,x,n in zip(axes,signals,names):
        f,t,z=stft(x,sr,nperseg=1024,noverlap=768)
        k=f<=8000
        im=a.imshow(20*np.log10(abs(z[k])+1e-10),aspect='auto',origin='lower',extent=[0,duration,0,f[k][-1]/1000],cmap='magma',vmin=-105,vmax=-35)
        a.set_ylabel(n+'\n频率 (kHz)')
    fig.colorbar(im,ax=axes,label='短时频谱幅度 (dB)')
    axes[-1].set_xlabel('选段内时间（秒）')
    fig.savefig(out/'compare.png',dpi=130);plt.close(fig)
    fig,a=plt.subplots(4,1,figsize=(13,8),sharex=True,layout='constrained')
    fig.suptitle(out.name+'    前 6 秒端点检测    /    橙色区间为候选事件',fontsize=18)
    t=np.arange(sr*6)/sr
    for ax,x,n in [(a[0],signals[0],'输入波形'),(a[1],signals[-1],'四步后波形')]:
        ax.plot(t,x[:len(t)],lw=.5,color='#007c72');ax.set_ylabel(n)
    for ax,x,n in [(a[2],en,'短时能量'),(a[3],zcr,'过零率')]:
        ts=np.arange(len(x))*512/sr
        ax.plot(ts[ts<6],x[ts<6],color='#13588a');ax.set_ylabel(n)
    for v,c,s in [(hi,'#ce3434','高门限'),(lo,'#008060','低门限')]:
        a[2].axhline(v,color=c,ls='--',label=s)
    a[2].legend(loc='upper right')
    a[3].axhline(zcr.mean(),ls='--',color='#ce3434')
    for i,(b,e) in enumerate(events):
        if b>=6*sr:break
        for ax in a[1:]:ax.axvspan(b/sr,e/sr,color='#f2981f',alpha=.25)
        a[1].text((b+e)/2/sr,.9,str(i+1),transform=a[1].get_xaxis_transform(),ha='center',fontsize=10)
    a[-1].set(xlim=(0,6),xlabel='选段内时间（秒） · 波形纵轴独立缩放，幅度请读刻度')
    fig.savefig(out/'events.png',dpi=130);plt.close(fig)
    # 同一增益放大供试听，绝不用于分类
    g=.8/max(max(abs(x).max() for x in signals),1e-10)
    sf.write(out/'listen.wav',np.concatenate([np.r_[x[:6*sr]*g,np.zeros(sr)] for x in signals]),sr)
