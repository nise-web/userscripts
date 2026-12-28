// ==UserScript==
// @name         KHInsider Bulk Album DL
// @namespace    khinsider-bulk
// @version      0.1.0
// @description  KHInsiderのアルバムページに「Download All (MP3)」ボタンを追加し、全曲を一括ダウンロードする
// @match        https://downloads.khinsider.com/game-soundtracks/album/*
// @updateURL    https://raw.githubusercontent.com/nise-web/userscripts/main/khinsider-bulk.user.js
// @downloadURL  https://raw.githubusercontent.com/nise-web/userscripts/main/khinsider-bulk.user.js
// @grant        GM_download
// @connect      vgmtreasurechest.com
// @connect      downloads.khinsider.com
// @noframes
// ==/UserScript==

(function() {
    'use strict';

    function init() {
        if (!document.querySelector('.album-track-title a[href$=".mp3"]')) {
            setTimeout(init, 1000); return;
        }

        const btn = document.createElement('button');
        btn.id = 'khi-btn';
        btn.textContent = '⬇ Download All (MP3)';
        btn.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:99999;padding:14px 28px;background:#c0392b;color:#fff;border:none;border-radius:10px;font-size:15px;font-weight:bold;cursor:pointer;box-shadow:0 4px 15px rgba(0,0,0,0.4);';
        btn.onclick = startDL;
        document.body.appendChild(btn);

        const prog = document.createElement('div');
        prog.id = 'khi-prog';
        prog.style.cssText = 'position:fixed;bottom:70px;right:20px;z-index:99999;padding:8px 16px;background:#2c3e50;color:#ecf0f1;border-radius:6px;font-size:13px;display:none;';
        document.body.appendChild(prog);
    }

    function getTracksFromPacker() {
        // ページ内packer JSをevalしてtracks配列を取得
        const scripts = [...document.querySelectorAll('script')];
        for (const s of scripts) {
            if (!s.textContent.includes('eval(function(p,a,c,k,e,d)')) continue;
            const start = s.textContent.indexOf('eval(');
            const expr = s.textContent.slice(start + 5, s.textContent.lastIndexOf(')'));
            try {
                const decoded = eval('(' + expr + ')');
                // tracks=[...] をデプスカウントで切り出す
                const idx = decoded.indexOf('tracks=');
                if (idx < 0) continue;
                const arrStart = decoded.indexOf('[', idx);
                let depth = 0, inStr = false, esc = false;
                for (let i = arrStart; i < decoded.length; i++) {
                    const c = decoded[i];
                    if (esc) { esc = false; continue; }
                    if (c === '\\' && inStr) { esc = true; continue; }
                    if (c === '"' && !esc) { inStr = !inStr; continue; }
                    if (inStr) continue;
                    if (c === '[') depth++;
                    else if (c === ']') { depth--; if (depth === 0) {
                        const arrStr = decoded.slice(arrStart, i + 1).replace(/,\s*]/g, ']');
                        return JSON.parse(arrStr);
                    }}
                }
            } catch(e) { console.error('packer decode error:', e); }
        }
        return null;
    }

    function getTracksFromDOM() {
        const seen = new Set(), tracks = [];
        document.querySelectorAll('.album-track-title a[href$=".mp3"]').forEach(a => {
            if (!seen.has(a.href)) {
                seen.add(a.href);
                tracks.push({ file: a.href.replace(/^https?:\/\/[^/]+\//, ''), name: decodeURIComponent(decodeURIComponent(a.href.split('/').pop())) });
            }
        });
        return tracks;
    }

    function startDL() {
        // packerから取得（vgmtreasurechestの直接パス）→ fallback DOM
        let tracks = getTracksFromPacker();
        if (!tracks) tracks = getTracksFromDOM();
        if (!tracks.length) return alert('No tracks found');

        const btn = document.getElementById('khi-btn');
        const prog = document.getElementById('khi-prog');
        btn.disabled = true;
        prog.style.display = 'block';

        let i = 0;
        function next() {
            if (i >= tracks.length) {
                btn.textContent = `✓ Done (${tracks.length} files)`;
                btn.style.background = '#27ae60';
                prog.textContent = 'All downloaded!';
                return;
            }

            const t = tracks[i];
            // packer由来なら vgmtreasurechest.com/soundtracks/.../<hash>/<file>
            // DOM由来なら /game-soundtracks/album/.../<file>.mp3 (詳細ページに飛ぶ)
            let url, name;
            if (t.file && t.file.includes('vgmtreasurechest.com')) {
                url = 'https://' + t.file;
                name = decodeURIComponent(t.file.split('/').pop());
            } else if (t.name) {
                // DOM fallback: hrefから直接mp3ファイル名を復元
                url = t.url || ('https://downloads.khinsider.com/' + t.file);
                name = t.name;
            } else {
                url = 'https://' + t.file;
                name = decodeURIComponent(t.file.split('/').pop());
            }

            btn.textContent = `[${i+1}/${tracks.length}]`;
            prog.textContent = name;

            if (typeof GM_download !== 'undefined') {
                GM_download({
                    url, name,
                    onload: () => { i++; setTimeout(next, 600); },
                    onerror: () => { console.error('FAIL:', name); i++; setTimeout(next, 600); },
                    ontimeout: () => { console.error('TIMEOUT:', name); i++; setTimeout(next, 600); }
                });
            } else {
                const a = document.createElement('a');
                a.href = url; a.download = name;
                a.style.display = 'none';
                document.body.appendChild(a); a.click();
                setTimeout(() => document.body.removeChild(a), 100);
                i++; setTimeout(next, 600);
            }
        }
        next();
    }

    init();
})();
