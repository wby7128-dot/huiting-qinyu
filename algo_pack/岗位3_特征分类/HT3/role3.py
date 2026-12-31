"""岗位3：加载已训练的随机森林，对岗位2的候选事件进行分类。"""
from pathlib import Path, PurePosixPath
import csv, io, zipfile, re, html, base64
import numpy as np
import soundfile as sf
from scipy.fft import rfft, dct

ROOT = Path(__file__).resolve().parent
OUT = ROOT / 'results'
#提特征
def feature(data, model):
    """按训练时的参数提取13维MFCC时间均值。"""
    y, sr = sf.read(io.BytesIO(data), dtype='float32')
    if sr != 44100 or y.ndim != 1 or not len(y) or not np.isfinite(y).all():
        raise ValueError('需要岗位2导出的非空、单声道、44100 Hz WAV 切片')
    # frames = np.lib.stride_tricks.sliding_window_view(np.pad(y,1024),2048)[::512]
    # spec = rfft(frames * model['window']).astype('complex64').T
    # mel = model['mel'] @ (abs(spec)**2)
    # db = 10 * np.log10(np.maximum(mel,1e-10))
    # db = np.maximum(db,db.max()-80)
    # return dct(db,type=2,axis=0,norm='ortho')[:13].mean(axis=1)
    

#判决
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

def classify(path, model):
    with zipfile.ZipFile(path) as z:
        lists = [p for p in z.namelist() if PurePosixPath(p).name=='segments.csv']
        if len(lists)!=1:
            raise ValueError('每个包应有一份 segments.csv')
        folder = PurePosixPath(lists[0]).parent
        name = folder.name or path.stem.removesuffix('_to3')
        if not re.fullmatch(r'[\w.-]+',name):
            raise ValueError('录音名请使用中文、英文、数字、点、下划线或短横线')
        table = csv.DictReader(io.StringIO(z.read(lists[0]).decode('utf-8-sig')))
        records, lines, seen = [], [], set()
        for r in table:
            eid, a, b, file = [r[k] for k in ('event_id','start_s','end_s','filename')]
            if eid in seen or file != eid+'.wav' or not re.fullmatch(r'[\w.-]+',eid):
                raise ValueError('事件编号重复或文件名不匹配，请检查 '+eid)
            seen.add(eid)
            if not 0 <= float(a) < float(b) < float('inf'):
                raise ValueError('起止时间错误 '+eid)
            wav = z.read(str(folder/file))
            x = feature(wav,model)
            label, score = predict(x,model)
            records.append([name,eid,a,b,file,label,round(score,4),'',*x])
            text = '疑似咳嗽' if label=='cough' else '非咳嗽'
            src = base64.b64encode(wav).decode()
            lines.append(f'<tr class="{label}"><td>{eid}<td>{float(a):.3f} – {float(b):.3f}<td>{text}<td>{score:.1%}<td><audio controls preload="none" src="data:audio/wav;base64,{src}"></audio></tr>')
    count = sum(r[5]=='cough' for r in records)
    summary = f'候选事件 {len(records)}　疑似咳嗽 {count}　非咳嗽 {len(records)-count}'
    print(name, summary)
    with (OUT/f'{name}_results.csv').open('w',encoding='utf-8-sig',newline='') as f:
        w = csv.writer(f)
        w.writerow(['recording','event_id','start_s','end_s','filename','prediction','confidence','reference']+['mfcc_'+str(i) for i in range(1,14)])
        w.writerows(records)
    page = f"""<!doctype html><meta charset=utf-8><title>慧听禽语 · {name}</title>
<style>body{{font:18px 'Microsoft YaHei',sans-serif;color:#143448;margin:4% auto;max-width:1100px;background:#f5f9fa}}h2{{background:#113e4c;color:white;padding:24px;border-radius:12px}}table{{width:100%;border-collapse:collapse;background:white}}th,td{{text-align:left;padding:12px;border-bottom:1px solid #dae7ea}}th{{background:#def0ef}}.cough td:nth-child(3){{color:#ac440e;font-weight:bold}}audio{{height:36px}}p{{color:#486774}}body.only .non_cough{{display:none}}</style>
<h1>慧听禽语　/　{name}</h1><h2>{summary}</h2>
<p>13 维 MFCC · 随机森林练习模型　｜　置信度为模型对所选类别的评分，不代表识别准确率。请回听复核。</p>
<p><label><input type=checkbox onchange="document.body.classList.toggle('only',this.checked)"> 只看疑似咳嗽</label></p>
<table><tr><th>事件编号<th>起止时间（秒）<th>预测类别<th>置信度<th>切片回听</tr>{''.join(lines)}</table>"""
    (OUT/f'{name}_report.html').write_text(page,encoding='utf8')

if __name__=='__main__':
    with np.load(ROOT/'forest.npz',allow_pickle=False) as saved:
        model = dict(saved)
    print('已加载随机森林，决策树数量',len(model['roots']))
    files = sorted((ROOT/'input').glob('*_to3.zip'))
    if not files:
        raise SystemExit('请将岗位2的 *_to3.zip 放在 input 文件夹，无需解压。')
    OUT.mkdir(exist_ok=True)
    for path in files:
        print('正在处理',path.name)
        classify(path,model)
    print('请打开 results 中的 HTML 报告。')

