"""本地联调服务。仅监听本机，使用同源网页。"""
from flask import Flask, request, send_from_directory, abort
from pathlib import Path
import csv, json, uuid, re, shutil
from threading import Lock
import soundfile as sf
from preprocess import process, NAMES
from classifier import MODEL, feature, predict
from flask_socketio import SocketIO
from command_center import create_command_center

ROOT = Path(__file__).resolve().parent
DATA = ROOT / 'runs'
app = Flask(__name__,static_folder=None)
app.config['MAX_CONTENT_LENGTH'] = 24*1024*1024
app.json.ensure_ascii = False
lock = Lock()
socketio = SocketIO(app, async_mode='threading')
cc_bp = create_command_center(ROOT / 'command_center.sqlite3', socketio)
app.register_blueprint(cc_bp)

@app.get('/command-center')
def command_center_page():
    return send_from_directory(ROOT/'ui', 'command-center.html')

@app.get('/')
def home():
    if (ROOT/'ui'/'index.html').is_file():
        return send_from_directory(ROOT/'ui','index.html')
    return send_from_directory(ROOT,'index.html')

@app.get('/demo')
def demo_home():
    return send_from_directory(ROOT,'index.html')

@app.get('/samples/<path:name>')
def samples(name):
    return send_from_directory(ROOT/'samples',name)

@app.get('/ui/<path:name>')
def ui(name):
    return send_from_directory(ROOT/'ui',name)

@app.get('/<path:name>')
def ui_asset(name):
    if (ROOT/'ui'/name).is_file():
        return send_from_directory(ROOT/'ui',name)
    abort(404)

@app.get('/api/health')
def health():
    return dict(model='rf_final', trees=len(MODEL['roots']), features=13)

@app.errorhandler(413)
def size_error(e):
    return {'error':'上传请求超过24 MB，请截短录音'},413

@app.post('/api/preprocess')
def preprocess():
    f=request.files.get('file')
    if not f or not f.filename.lower().endswith('.wav'):
        return {'error':'请选择 WAV 文件，表单字段名为 file'},400
    name=re.sub(r'[^\w-]','_',Path(f.filename).stem)[:48] or 'demo'
    key=uuid.uuid4().hex
    folder=DATA/key
    folder.mkdir(parents=True)
    src=folder/(name+'.wav')
    try:
        f.save(src)
        info=sf.info(src)
        if info.format!='WAV' or info.channels!=1 or info.samplerate!=44100 or not 1<info.duration<=60:
            raise ValueError('联调版支持 44.1 kHz 单声道 WAV，时长大于1秒且不超过60秒')
        out=folder/'audio'
        with lock:
            process(src,out)
        base='/files/'+key+'/audio/'
        with (out/'segments.csv').open(encoding='utf-8-sig') as h:
            events=[dict(r,start_s=float(r['start_s']),end_s=float(r['end_s']),audio=base+r['filename']) for r in csv.DictReader(h)]
        result=dict(job_id=key,recording=name,duration=info.duration,count=len(events),events=events,
                    stages=[base+n+'.wav' for n in NAMES],compare=base+'compare.png',
                    endpoints=base+'events.png',segments=base+'segments.csv',
                    package='/files/'+key+'/'+name+'_to3.zip')
        (folder/'meta.json').write_text(json.dumps(result),encoding='utf8')
        try:
            cc_bp.update_pipeline_state(2, {
                'job_id': key, 'recording': name, 'duration': round(info.duration, 2),
                'count': len(events), 'compare': result['compare'], 'endpoints': result['endpoints'],
                'stages': result['stages'], 'segments': result['segments'], 'package': result['package']
            })
            cc_bp.record_live_event(
                actor='2号 · 信号处理',
                kind='preprocess.done',
                message=f'四阶段降噪与端点切片完成：{name} 实测切出 {len(events)} 段候选声音事件，已交棒 3 号分类',
                severity='warning' if len(events) >= 25 else 'info',
                task_id='live-task-2',
                task_title='2号 · 降噪与候选切片',
                task_owner='2号 · 信号处理',
                task_status='done',
                task_priority='high',
                task_desc=f'录音 {name}（{info.duration:.1f}s）四阶段降噪完成，实测切出 {len(events)} 段候选切片。',
                payload={'job_id': key, 'recording': name, 'count': len(events)}
            )
            cc_bp.record_live_event(
                actor='3号 · 声学算法',
                kind='classify.ready',
                message=f'已接收 2 号交接任务（{name} · {len(events)} 段切片），准备运行 rf_final 模型分类',
                severity='info',
                task_id='live-task-3',
                task_title='3号 · 咳嗽事件分类',
                task_owner='3号 · 声学算法',
                task_status='active',
                task_priority='high',
                task_desc=f'已接收 {name} 的 {len(events)} 段候选切片，等待执行 13 维 MFCC 分类。',
                payload={'job_id': key}
            )
        except Exception:
            pass
        return result
    except (ValueError,RuntimeError,AssertionError) as e:
        shutil.rmtree(folder,ignore_errors=True)
        return {'error':str(e) or '请检查音频文件'},400

def job_folder(key):
    if not re.fullmatch('[0-9a-f]{32}',key) or not (DATA/key/'meta.json').is_file():
        abort(404)
    return DATA/key

@app.get('/files/<key>/<path:name>')
def files(key,name):
    return send_from_directory(job_folder(key),name)

@app.post('/api/classify/<key>')
def classify(key):
    folder=job_folder(key)
    data=json.loads((folder/'meta.json').read_text(encoding='utf8'))
    rows=data['events']
    for row in rows:
        x=feature((folder/'audio'/row['filename']).read_bytes(),MODEL)
        label,score=predict(x,MODEL)
        row.update(prediction=label,confidence=round(score,4),mfcc=x.tolist())
    count=sum(r['prediction']=='cough' for r in rows)
    fields=['event_id','start_s','end_s','filename','prediction','confidence']
    with lock, (folder/'results.csv').open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f)
        w.writerow(['recording',*fields,'reference']+['mfcc_'+str(i) for i in range(1,14)])
        for r in rows:
            w.writerow([data['recording'],*[r[k] for k in fields],'',*r['mfcc']])
    res = dict(job_id=key,recording=data['recording'],model='rf_final',total=len(rows),
               cough=count,non_cough=len(rows)-count,events=rows,csv='/files/'+key+'/results.csv')
    try:
        cough_list = sorted(
            [dict(event_id=r['event_id'], start_s=r['start_s'], end_s=r['end_s'],
                  confidence=r['confidence'], audio=r['audio'], mfcc=r['mfcc'][:3])
             for r in rows if r['prediction'] == 'cough'],
            key=lambda x: x['confidence']
        )
        cc_bp.update_pipeline_state(3, {
            'model': 'rf_final', 'total': len(rows), 'cough': count,
            'non_cough': len(rows) - count, 'csv': res['csv'], 'cough_events': cough_list
        })
        cc_bp.record_live_event(
            actor='3号 · 声学算法',
            kind='classify.done',
            message=f'rf_final 真实分类完成：{data["recording"]} 共 {len(rows)} 段候选，检出 {count} 段疑似咳嗽 / {len(rows)-count} 段非咳嗽',
            severity='high' if count >= 5 else ('warning' if count > 0 else 'info'),
            task_id='live-task-3',
            task_title='3号 · 咳嗽事件分类',
            task_owner='3号 · 声学算法',
            task_status='done',
            task_priority='high',
            task_desc=f'rf_final 推理完成：候选 {len(rows)} 段，疑似咳嗽 {count} 段，非咳嗽 {len(rows)-count} 段。',
            payload={'job_id': key, 'total': len(rows), 'cough': count}
        )
        if count >= 5:
            cc_bp.record_live_event(
                actor='4号 · 决策中枢',
                kind='risk.alert',
                message=f'🚨 疑似病鸡高危预警：{data["recording"]} 检出 {count} 次有效疑似咳嗽（超红线 5 次），建议立即隔离对应分区并优先采用分区局部给药（省 70% 药费）！',
                severity='critical',
                task_id='live-task-4',
                task_title='4号 · 风险汇总与处置建议',
                task_owner='4号 · 决策中枢',
                task_status='active',
                task_priority='urgent',
                task_desc=f'已触发高危预警（{count} 次疑似咳嗽），待 1 号听音复核与现场隔离处置。',
                payload={'job_id': key, 'cough': count, 'threshold': 5}
            )
        else:
            cc_bp.record_live_event(
                actor='4号 · 决策中枢',
                kind='summary.ready',
                message=f'4 号中枢已汇总 {data["recording"]} 推理结果：疑似咳嗽 {count} 次，当前鸡群平稳。',
                severity='info',
                task_id='live-task-4',
                task_title='4号 · 风险汇总与处置建议',
                task_owner='4号 · 决策中枢',
                task_status='done',
                task_priority='normal',
                task_desc=f'本次巡检疑似咳嗽 {count} 次，未触及高危红线。',
                payload={'job_id': key, 'cough': count}
            )
    except Exception:
        pass
    return res

if __name__=='__main__':
    print('请在浏览器打开 http://127.0.0.1:5050/')
    socketio.run(app, host='127.0.0.1', port=5050, debug=False, allow_unsafe_werkzeug=True)

