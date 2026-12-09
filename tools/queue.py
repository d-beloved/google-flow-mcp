#!/usr/bin/env python3
"""ITOW clip queue. Data lives in outputs/queue/queue.json (not in git).
Run from the outputs/ folder:
  python3 ../tools/queue.py status
  python3 ../tools/queue.py plan [budget]       # clips to run today, post-date order
  python3 ../tools/queue.py mark <batch_id>     # record a finished clip batch
  python3 ../tools/queue.py post_stills <ep>    # copy reused stills (S06 -> S50 ...)
  python3 ../tools/queue.py finals <ep>         # build <ep>/final/ (NN.jpg, NN_video.mp4, thumbnail.jpg)
"""
import json, sys, os, shutil, datetime, re
Q = 'queue/queue.json'
COST = {4: 12, 6: 10, 8: 10}  # Dec 2026: Omni 1.2 Flash 4s = 12; Veo 3.1 - Lite 8s = 10

def load(): return json.load(open(Q))
def save(q): json.dump(q, open(Q, 'w'), indent=1)
def today(): return (datetime.datetime.utcnow() + datetime.timedelta(hours=1)).strftime('%Y-%m-%d')  # Lagos
def ep_of(q, eid): return next(e for e in q['episodes'] if e['id'] == eid)
def clips_manifest(e): return json.load(open('manifests/' + e['clips_manifest']))
def stills_manifest(e): return json.load(open('manifests/' + e['stills_manifest']))

def status(q):
    for e in q['episodes']:
        c = {}
        for v in e.get('clips', {}).values(): c[v['status']] = c.get(v['status'], 0) + 1
        m = clips_manifest(e)
        left = sum(COST[i['duration']] for i in m['items'] if i['label'] not in e.get('clips', {}) and not i.get('extra'))
        pend = len([i for i in m['items'] if i['label'] not in e.get('clips', {}) and not i.get('extra')])
        if pend: c['pending'] = pend
        print(f"{e['id']:<22} post {e['post']}  stills {e.get('stills_status','pending'):<8} clips {c}  credits left {left}")
    print('spent today:', q['spent'].get(today(), 0), '| reserve left:', q.get('reserve_left'))

def plan(q, budget=None):
    budget = int(budget) if budget else q.get('daily_budget', 50) - q['spent'].get(today(), 0)
    out = []
    for e in sorted(q['episodes'], key=lambda e: e['post']):
        if e.get('stills_status') != 'done': continue
        m = clips_manifest(e); pick = []; cr = 0
        for i in m['items']:
            if i.get('extra') or i['label'] in e.get('clips', {}): continue
            c = COST[i['duration']]
            if c <= budget: pick.append(i['label']); budget -= c; cr += c
        if pick: out.append({'episode': e['id'], 'file': 'outputs/manifests/' + e['clips_manifest'], 'only': pick, 'credits': cr})
    print(json.dumps({'date': today(), 'batches': out, 'unspent_after': budget}, indent=1))

def mark(q, bid):
    b = json.load(open(f'batches/{bid}.json'))
    e = ep_of(q, b['name']); e.setdefault('clips', {}); spent = 0
    for i in b['items']:
        if i.get('type') != 'video': continue
        err = i.get('error') or ''
        if i['status'] == 'done':
            e['clips'][i['label']] = {'status': 'done', 'date': today()}; spent += COST[i.get('duration', 4)]
        elif re.search(r'violate|policies|policy', err):
            e['clips'][i['label']] = {'status': 'blocked', 'date': today(), 'note': err[:120]}
        else:
            e['clips'][i['label']] = {'status': 'failed', 'date': today(), 'note': err[:120]}
    q['spent'][today()] = q['spent'].get(today(), 0) + spent
    save(q); print(json.dumps({e['id']: e['clips'], 'spent_today': q['spent'][today()]}, indent=1))

def post_stills(q, eid):
    e = ep_of(q, eid); d = eid
    for op in e.get('post_stills', []):
        src, dst = f"{d}/{op['from']}.jpg", f"{d}/{op['to']}.jpg"
        if os.path.exists(src): shutil.copy2(src, dst); print('copy', op['from'], '->', op['to'])
        else: print('MISSING source', src)
    need = [f"S{n:02d}" for n in range(1, e['scenes'] + 1)]
    miss = [s for s in need if not os.path.exists(f"{d}/{s}.jpg")]
    print('missing stills:', miss or 'none')

def finals(q, eid):
    e = ep_of(q, eid); d = eid; f = f'{d}/final'; os.makedirs(f, exist_ok=True)
    for n in range(1, e['scenes'] + 1):
        s = f'{d}/S{n:02d}.jpg'
        if os.path.exists(s): shutil.copy2(s, f'{f}/{n:02d}.jpg')
    m = clips_manifest(e); missing = []
    for i in m['items']:
        st = e.get('clips', {}).get(i['label'], {}).get('status')
        src = f"{d}/{i['label']}.mp4"; n = int(i['start_frame_label'][1:])
        if st == 'done' and os.path.exists(src): shutil.copy2(src, f'{f}/{n:02d}_video.mp4')
        elif st != 'blocked': missing.append((i['label'], st))
    th = [x for x in os.listdir(d) if x.startswith('thumb') and x.endswith('.jpg')]
    if th: shutil.copy2(f'{d}/{sorted(th)[0]}', f'{f}/thumbnail.jpg')
    print(json.dumps({'final': sorted(os.listdir(f))[-5:], 'count': len(os.listdir(f)), 'clips_missing': missing}, indent=1))

if __name__ == '__main__':
    q = load(); cmd = sys.argv[1]; a = sys.argv[2:]
    {'status': lambda: status(q), 'plan': lambda: plan(q, *a), 'mark': lambda: mark(q, a[0]),
     'post_stills': lambda: post_stills(q, a[0]), 'finals': lambda: finals(q, a[0])}[cmd]()
