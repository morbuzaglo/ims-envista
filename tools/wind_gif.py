"""Animated GIF: IMS wind (speed colour + direction arrows) over Israel, 30.11.26 20:00 - 01.12.26 05:00, 10 min steps."""
import json, os, socket, sys, time, urllib.request
import requests, urllib3.util.connection as c
import numpy as np, pandas as pd
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.collections import LineCollection
from PIL import Image
c.allowed_gai_family = lambda: socket.AF_INET
T0, T1 = pd.Timestamp('2026-11-30 20:00'), pd.Timestamp('2026-12-01 05:00')
S = requests.Session(); S.headers['Authorization'] = 'ApiToken ' + os.environ['IMS_TOKEN']
st = [s for s in json.load(open('_local/stations.json', encoding='utf-8')) if s.get('active') and s.get('timebase') == 10
      and s.get('location', {}).get('latitude') and {'WS', 'WD'} <= {m['name'] for m in s['monitors']}]
print(len(st), 'stations with wind')
CACHE = '_local/wind_cache.json'
data = json.load(open(CACHE)) if os.path.exists(CACHE) else {}
for s in st:
    k = str(s['stationId'])
    if k in data: continue
    for i in range(3):
        try:
            r = S.get(f"https://api.ims.gov.il/v1/envista/stations/{k}/data?from=2026/11/30&to=2026/12/02", timeout=60)
            if r.status_code == 200: break
        except requests.RequestException: pass
        time.sleep(3)
    else:
        print('fail', k); continue
    rows = []
    for rec in r.json()['data']:
        row = {'t': rec['datetime']}
        for ch in rec['channels']:
            if ch['name'] in ('WS', 'WD', 'WSmax') and ch.get('valid', True): row[ch['name']] = ch['value']
        rows.append(row)
    data[k] = rows
json.dump(data, open(CACHE, 'w'))

dfs = {}
for s in st:
    rows = data.get(str(s['stationId']))
    if not rows: continue
    d = pd.DataFrame(rows); d['t'] = pd.to_datetime(d['t'], utc=True).dt.tz_convert('Asia/Jerusalem').dt.tz_localize(None)
    dfs[s['stationId']] = d.set_index('t').sort_index().reindex(pd.date_range(T0, T1, freq='10min'))

# Israel outline (public-domain world borders, for context only)
if not os.path.exists('_local/world.geo.json'):
    urllib.request.urlretrieve('https://raw.githubusercontent.com/johan/world.geo.json/master/countries/ISR.geo.json', '_local/world.geo.json')
geo = json.load(open('_local/world.geo.json'))
geom = geo['features'][0]['geometry']
polys = geom['coordinates'] if geom['type'] == 'MultiPolygon' else [geom['coordinates']]

lon = np.array([s['location']['longitude'] for s in st if s['stationId'] in dfs])
lat = np.array([s['location']['latitude'] for s in st if s['stationId'] in dfs])
ids = [s['stationId'] for s in st if s['stationId'] in dfs]
norm = plt.Normalize(0, 10); cmap = plt.get_cmap('turbo')
frames = []
for t in pd.date_range(T0, T1, freq='10min'):
    ws = np.array([dfs[i].loc[t, 'WS'] if 'WS' in dfs[i] else np.nan for i in ids], float)
    wd = np.array([dfs[i].loc[t, 'WD'] if 'WD' in dfs[i] else np.nan for i in ids], float)
    gust = np.array([dfs[i].loc[t, 'WSmax'] if 'WSmax' in dfs[i] else np.nan for i in ids], float)
    ok = ~np.isnan(ws) & ~np.isnan(wd)
    fig, ax = plt.subplots(figsize=(4.6, 8.0), dpi=100); fig.patch.set_facecolor('#0f1722'); ax.set_facecolor('#16212f')
    for p in polys:
        for ring in p:
            a = np.array(ring); ax.plot(a[:, 0], a[:, 1], color='#7d8da1', lw=0.8)
    ax.plot([34.2, 35.9], [29.5, 29.5], alpha=0)
    ax.scatter(lon[~ok], lat[~ok], s=8, c='#556', marker='x', lw=0.6)   # stations with no valid wind
    g = ok & ~np.isnan(gust)
    ax.scatter(lon[g], lat[g], s=(gust[g] * 9) ** 1.0 + 4, facecolors='none', edgecolors='#ffffff', lw=0.4, alpha=0.45)  # ring size = gust
    # arrows point where the wind blows TO; length fixed, colour = speed
    th = np.radians(wd[ok] + 180.0); L = 0.1
    u, v = np.sin(th) * L, np.cos(th) * L * 1.0
    q = ax.quiver(lon[ok], lat[ok], u, v, ws[ok], cmap=cmap, norm=norm, angles='xy', scale_units='xy', scale=1, width=0.006, headwidth=3.8, headlength=4.5, pivot='mid')
    ax.set_xlim(34.15, 35.95); ax.set_ylim(29.45, 33.45); ax.set_aspect(1 / np.cos(np.radians(31.5)))
    ax.set_xticks([]); ax.set_yticks([])
    for sp in ax.spines.values(): sp.set_visible(False)
    cb = fig.colorbar(plt.cm.ScalarMappable(norm=norm, cmap=cmap), ax=ax, fraction=0.05, pad=0.02); cb.set_label('Wind speed (m/s)', color='w'); cb.ax.tick_params(colors='w')
    ax.set_title(f'IMS wind  {t:%d.%m.%Y %H:%M}', color='w', fontsize=13)
    ax.text(0.02, 0.015, f'{ok.sum()} stations · arrow = direction wind blows to\nring size = gust · x = no valid wind', transform=ax.transAxes, color='#b8c4d2', fontsize=7)
    fig.tight_layout(); fig.canvas.draw()
    frames.append(Image.frombuffer('RGBA', fig.canvas.get_width_height(), fig.canvas.buffer_rgba()).convert('P', palette=Image.ADAPTIVE).copy()); plt.close(fig)
frames[0].save('_local/wind_israel_30Nov.gif', save_all=True, append_images=frames[1:], duration=300, loop=0, optimize=True)
print('frames', len(frames), os.path.getsize('_local/wind_israel_30Nov.gif') // 1024, 'KB')
