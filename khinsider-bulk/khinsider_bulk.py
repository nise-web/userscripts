#!/usr/bin/env python3
"""
KHInsider アルバム一括DL
Usage: khinsider_bulk.py <album_url> [output_dir]
"""
import sys, os, re, time, json
from urllib.parse import unquote
from playwright.sync_api import sync_playwright

UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36'

def extract_tracks(decoded):
    """tracks=[...] をデプスカウントで正確に切り出す"""
    idx = decoded.find('tracks=')
    if idx < 0: return None
    arr_start = decoded.find('[', idx)
    depth = 0; in_string = False; escape_next = False
    for i in range(arr_start, len(decoded)):
        c = decoded[i]
        if escape_next: escape_next = False; continue
        if c == '\\' and in_string: escape_next = True; continue
        if c == '"' and not escape_next: in_string = not in_string; continue
        if in_string: continue
        if c == '[': depth += 1
        elif c == ']':
            depth -= 1
            if depth == 0: return decoded[arr_start:i+1]
    return None

def get_tracks(album_url):
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, args=['--disable-blink-features=AutomationControlled', '--no-sandbox'])
        ctx = b.new_context(user_agent=UA, viewport={'width': 1366, 'height': 768})
        pg = ctx.new_page()
        pg.goto(album_url, timeout=60000, wait_until='domcontentloaded')
        for _ in range(30):
            if 'Just a moment' not in pg.title(): break
            time.sleep(2)
        title = pg.title()
        if 'Just a moment' in title:
            raise RuntimeError(f'CF challenge not passed: {title}')
        decoded = pg.evaluate("""() => {
            const scripts = [...document.querySelectorAll('script')].map(s => s.textContent);
            for (const s of scripts) {
                if (s.includes('eval(function(p,a,c,k,e,d)')) {
                    const start = s.indexOf('eval(');
                    const expr = s.slice(start + 5, s.lastIndexOf(')'));
                    try { return eval('(' + expr + ')'); } catch(e) { return 'ERR:' + e.message; }
                }
            }
            return null;
        }""")
        b.close()

    if not decoded or decoded.startswith('ERR'):
        raise RuntimeError(f'packer decode failed: {decoded}')
    arr = extract_tracks(decoded)
    if not arr:
        raise RuntimeError('tracks array not found')
    return json.loads(re.sub(r',\s*]', ']', arr))

def main():
    if len(sys.argv) < 2:
        print(__doc__); sys.exit(1)
    album_url = sys.argv[1]
    slug = album_url.rstrip('/').split('/')[-1]
    outdir = sys.argv[2] if len(sys.argv) > 2 else slug
    os.makedirs(outdir, exist_ok=True)

    print(f'Album: {album_url}')
    tracks = get_tracks(album_url)
    print(f'Tracks: {len(tracks)}')

    import requests
    s = requests.Session()
    s.headers.update({'User-Agent': UA, 'Referer': 'https://downloads.khinsider.com/'})

    ok = fail = 0
    for i, t in enumerate(tracks, 1):
        fname = unquote(t['file'].split('/')[-1])
        url = 'https://' + t['file']
        path = os.path.join(outdir, fname)
        print(f'[{i}/{len(tracks)}] {fname}')
        try:
            r = s.get(url, timeout=120)
            if r.status_code == 200 and (r.content[:3] == b'ID3' or r.content[0] == 0xFF):
                with open(path, 'wb') as f: f.write(r.content)
                print(f'   OK {len(r.content)} bytes'); ok += 1
            else:
                print(f'   FAIL http={r.status_code} type={r.headers.get("content-type")}'); fail += 1
        except Exception as e:
            print(f'   ERROR {e}'); fail += 1
        time.sleep(0.3)

    print(f'\nDone: {ok} ok, {fail} fail -> {outdir}/')

if __name__ == '__main__':
    main()
