import json, html
j = json.load(open('_local/stations.json', encoding='utf-8'))
out = ['<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>IMS stations</name>']
for s in j:
    l = s.get('location') or {}
    if l.get('latitude') is None: continue
    ch = ', '.join(f"{m['name']} ({m.get('units') or ''})" for m in s.get('monitors', []) if m.get('active', True))
    d = f"ID {s['stationId']} | {'active' if s.get('active') else 'inactive'} | {s.get('timebase')} min<br>{ch}"
    out.append(f"<Placemark><name>{html.escape(s['name'])}</name><description><![CDATA[{d}]]></description><Point><coordinates>{l['longitude']},{l['latitude']},0</coordinates></Point></Placemark>")
out.append('</Document></kml>')
open('_local/ims-stations.kml', 'w', encoding='utf-8').write(''.join(out)); print(len(out) - 2, 'placemarks')
