from app import app,ROOT
import io
c=app.test_client()
assert c.get('/api/health').json['trees']==100
assert c.post('/api/preprocess').status_code==400
assert c.post('/api/preprocess',data={'file':(io.BytesIO(b'broken'),'test.wav')}).status_code==400
for name,n in [('H2D1',20),('H2D7',49)]:
    with (ROOT/'samples'/(name+'.wav')).open('rb') as f:
        p=c.post('/api/preprocess',data={'file':(f,name+'.wav')})
    assert p.status_code==200,p.data
    d=p.json
    r=c.post('/api/classify/'+d['job_id']).json
    assert r['total']==d['count']==n
    for path in [d['compare'],d['endpoints'],d['segments'],d['package'],*d['stages'],r['csv'],*[e['audio'] for e in r['events']]]:
        with c.get(path) as a:
            assert a.status_code==200 and a.data
    print(name,n,r['cough'],r['non_cough'],'OK')
