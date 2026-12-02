"""10-min TD/RH/WS/WD at a point, inverse-distance interpolation of the nearest IMS stations -> Excel."""
import json, math, os, socket, sys, time
import requests, urllib3.util.connection as c
import numpy as np, pandas as pd
c.allowed_gai_family = lambda: socket.AF_INET
LAT, LON = 31.350620, 35.013926
IDS = [28, 349, 29]                                   # Shani, Nevatim, Arad
T0, T1 = pd.Timestamp('2026-11-30 20:00'), pd.Timestamp('2026-12-01 05:00')
CH = ['TD', 'RH', 'WS', 'WD']
S = requests.Session(); S.headers['Authorization'] = 'ApiToken ' + os.environ['IMS_TOKEN']
st = {s['stationId']: s for s in json.load(open('_local/stations.json', encoding='utf-8'))}


def get(path):
    for i in range(3):
        try:
            r = S.get('https://api.ims.gov.il/v1/envista/' + path, timeout=60)
            if r.status_code == 200: return r.json()
            err = r.status_code
        except requests.RequestException as e: err = type(e).__name__
        time.sleep(3 * (i + 1))
    sys.exit(f'{path} failed ({err})')


def km(s):
    l = s['location']; return math.hypot((l['latitude'] - LAT) * 111.0, (l['longitude'] - LON) * 111.0 * math.cos(math.radians(LAT)))


frames, raw_dt = {}, None
for sid in IDS:
    j = get(f'stations/{sid}/data?from=2026/11/30&to=2026/12/02')
    rows = []
    for rec in j['data']:
        r = {'t': rec['datetime']}
        for ch in rec['channels']:
            if ch['name'] in CH: r[ch['name']] = ch['value'] if ch.get('valid', True) else None
        rows.append(r)
    df = pd.DataFrame(rows); raw_dt = raw_dt or df['t'].iloc[0]
    df['t'] = pd.to_datetime(df['t'], utc=True).dt.tz_convert('Asia/Jerusalem').dt.tz_localize(None)
    frames[sid] = df.set_index('t').sort_index().loc[T0:T1]
print('sample raw datetime from API:', raw_dt)

idx = pd.date_range(T0, T1, freq='10min')
w = {sid: 1 / km(st[sid]) ** 2 for sid in IDS}
out = pd.DataFrame(index=idx)
per = {sid: frames[sid].reindex(idx) for sid in IDS}


def idw(vals):                                         # vals: {sid: Series}; weights renormalised over available stations
    num = sum(vals[s].fillna(0) * w[s] * vals[s].notna() for s in IDS)
    den = sum(w[s] * vals[s].notna() for s in IDS)
    return (num / den).where(den > 0)


out['Temperature (°C)'] = idw({s: per[s]['TD'] for s in IDS})
out['Relative humidity (%)'] = idw({s: per[s]['RH'] for s in IDS})
out['Wind speed (m/s)'] = idw({s: per[s]['WS'] for s in IDS})
u = {s: -per[s]['WS'] * np.sin(np.radians(per[s]['WD'])) for s in IDS}    # direction wind comes FROM
v = {s: -per[s]['WS'] * np.cos(np.radians(per[s]['WD'])) for s in IDS}
U, V = idw(u), idw(v)
out['Wind direction (°)'] = (np.degrees(np.arctan2(-U, -V)) % 360).where((U ** 2 + V ** 2) > 1e-9)
out['Stations used'] = [sum(1 for s in IDS if not per[s].loc[t, CH].isna().all()) for t in idx]
out.index.name = 'Date and time (Israel local)'

info = pd.DataFrame([{'ID': s, 'Name': st[s]['name'], 'Lat': st[s]['location']['latitude'], 'Lon': st[s]['location']['longitude'],
                      'Distance (km)': round(km(st[s]), 1), 'IDW weight (%)': round(100 * w[s] / sum(w.values()), 1)} for s in IDS])
with pd.ExcelWriter('_local/point_31.3506_35.0139_30Nov-1Dec2026.xlsx', engine='openpyxl') as x:
    out.round(2).reset_index().to_excel(x, sheet_name='Interpolated', index=False)
    info.to_excel(x, sheet_name='Stations', index=False)
    for s in IDS:
        d = per[s].rename(columns={'TD': 'Temperature (°C)', 'RH': 'RH (%)', 'WS': 'Wind speed (m/s)', 'WD': 'Wind dir (°)'})
        d.index.name = 'Date and time'; d.reset_index().to_excel(x, sheet_name=st[s]['name'][:31], index=False)
print(info.to_string(index=False)); print(out.describe().round(2).to_string()); print('rows', len(out), 'missing per column:\n', out.isna().sum().to_string())
print(out.head(3).to_string())
