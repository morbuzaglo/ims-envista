"""Download IMS Envista observations to Excel.
Token is read from env var IMS_TOKEN (never printed or stored).

  python ims_download.py --list [--find "bet dagan"]
  python ims_download.py --stations "Bet Dagan,Jerusalem Centre" --channels "TD,RH,Rain" \
        --from 2026-10-01 --to 2026-10-31 --res 10min|hour|day [--ids 54,23] [--out file.xlsx]

--stations: name fragments (asks to choose if several match; use --ids to skip). --channels: names or substrings.
"""
import argparse, os, sys, time, socket, re
from datetime import date, datetime, timedelta
import requests, urllib3.util.connection as u3c
import pandas as pd

u3c.allowed_gai_family = lambda: socket.AF_INET          # the server has no IPv6: force IPv4
BASE = 'https://api.ims.gov.il/v1/envista/'
TOKEN = os.environ.get('IMS_TOKEN')
if not TOKEN:
    sys.exit('IMS_TOKEN is not set. Set it (PowerShell: setx IMS_TOKEN "<token>", then open a new terminal).')
S = requests.Session(); S.headers['Authorization'] = 'ApiToken ' + TOKEN


def get(path, tries=3):
    for i in range(tries):
        try:
            r = S.get(BASE + path, timeout=60)
            if r.status_code == 200: return r.json()
            err = f'HTTP {r.status_code}'
        except requests.RequestException as e:
            err = type(e).__name__
        if i < tries - 1: time.sleep(3 * (i + 1))
    raise RuntimeError(f'{path}: failed after {tries} tries ({err})')


def month_ranges(d0, d1):
    cur = d0.replace(day=1)
    while cur <= d1:
        nxt = (cur.replace(day=28) + timedelta(days=4)).replace(day=1)
        yield max(cur, d0), min(nxt - timedelta(days=1), d1)
        cur = nxt


def pick(stations, frag):
    f = frag.lower().strip()
    return [s for s in stations if f in str(s.get('name', '')).lower() or f in str(s.get('shortName', '')).lower()]


def fetch_station(sid, d0, d1):
    rows = []
    for a, b in month_ranges(d0, d1):
        j = get(f"stations/{sid}/data?from={a:%Y/%m/%d}&to={b + timedelta(days=1):%Y/%m/%d}")
        for rec in j.get('data', []):
            row = {'datetime': rec['datetime']}
            for c in rec.get('channels', []):
                row[c['name']] = c.get('value') if c.get('valid', True) and c.get('value') is not None else None
            rows.append(row)
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--list', action='store_true'); ap.add_argument('--find')
    ap.add_argument('--stations'); ap.add_argument('--ids'); ap.add_argument('--channels')
    ap.add_argument('--from', dest='d0'); ap.add_argument('--to', dest='d1')
    ap.add_argument('--res', default='10min', choices=['10min', 'hour', 'day']); ap.add_argument('--out')
    a = ap.parse_args()
    stations = get('stations')
    if a.list:
        for s in stations:
            if a.find and not pick([s], a.find): continue
            print(s['stationId'], s.get('name'), '|', ', '.join(c['name'] for c in (s.get('monitors') or s.get('channels') or [])))
        return
    ids = []
    if a.ids: ids = [int(x) for x in a.ids.split(',')]
    else:
        for frag in a.stations.split(','):
            m = pick(stations, frag)
            if not m: sys.exit(f'No station matches "{frag}".')
            if len(m) > 1:
                print(f'SEVERAL stations match "{frag}":'); [print(' ', s['stationId'], s['name']) for s in m]
                sys.exit('Pick one and re-run with --ids.')
            ids.append(m[0]['stationId'])
    by_id = {s['stationId']: s for s in stations}
    d0 = datetime.strptime(a.d0, '%Y-%m-%d').date(); d1 = datetime.strptime(a.d1, '%Y-%m-%d').date()
    want = [w.strip().lower() for w in a.channels.split(',')]
    out = a.out or f'ims_{a.d0}_{a.d1}_{a.res}.xlsx'
    sheets, summary = {}, []
    for sid in ids:
        st = by_id[sid]; print('Downloading', sid, st['name'], flush=True)
        df = pd.DataFrame(fetch_station(sid, d0, d1))
        if df.empty: summary.append((st['name'], 0, '-', '-', 'no data')); continue
        df['datetime'] = pd.to_datetime(df['datetime'], utc=True).dt.tz_convert('Asia/Jerusalem').dt.tz_localize(None)
        cols = [c for c in df.columns if c != 'datetime' and any(w == c.lower() or w in c.lower() for w in want)]
        df = df[['datetime'] + cols].set_index('datetime').sort_index()
        units = {c['name']: c.get('units', '') for c in (st.get('monitors') or st.get('channels') or [])}
        if a.res != 'day' and a.res != '10min' or a.res == 'day':
            rule = 'h' if a.res == 'hour' else 'D'
            agg = {c: ('sum' if re.search('rain', c, re.I) else 'mean') for c in cols}
            df = df.resample(rule).agg(agg)
        df = df.rename(columns={c: f'{c} ({units[c]})' if units.get(c) else c for c in cols}).reset_index()
        df.insert(1, 'תחנה', st['name']); df = df.rename(columns={'datetime': 'תאריך ושעה'})
        sheets[re.sub(r'[\\/*?:\[\]]', '_', st['name'])[:31]] = df
        step = {'10min': timedelta(minutes=10), 'hour': timedelta(hours=1), 'day': timedelta(days=1)}[a.res]
        gaps = int(((df['תאריך ושעה'].diff() > step * 1.5).sum()))
        summary.append((st['name'], len(df), df['תאריך ושעה'].min(), df['תאריך ושעה'].max(), f'{gaps} time gaps'))
    meta = pd.DataFrame([{'מזהה': sid, 'שם': by_id[sid]['name'], 'קו רוחב': (by_id[sid].get('location') or {}).get('latitude'),
                          'קו אורך': (by_id[sid].get('location') or {}).get('longitude')} for sid in ids])
    with pd.ExcelWriter(out, engine='openpyxl') as w:
        meta.to_excel(w, sheet_name='תחנות', index=False)
        for n, d in sheets.items(): d.to_excel(w, sheet_name=n, index=False)
    print('\nSaved', os.path.abspath(out))
    for r in summary: print(' ', *r)


main()
