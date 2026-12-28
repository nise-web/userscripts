#!/usr/bin/env python3
"""採用JSONからLoRA学習データセットを作る（fetch_danbooru.py の手動選別版）。

usage: build_dataset.py <adopted.json> --trigger "xxx style" --out <dir>
       [--name xxx] [--repeats 10] [--include-explicit]
- 原寸を <out>/raw、jpg変換＋Danbooruタグのキャプションを <out>/img、
  学習用コピーを <out>/train/<repeats>_<name> に置く
- 削除・凍結・動画・file_urlなしはスキップして報告。rating:e は既定で除外
"""
import argparse, io, json, pathlib, re, time, urllib.request

UA = {"User-Agent": "sharo-lora-dataset/1.0 (personal use)"}

def get(url, binary=False):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=60) as f:
        return f.read() if binary else json.load(f)

ap = argparse.ArgumentParser()
ap.add_argument("adopted")
ap.add_argument("--trigger", required=True)
ap.add_argument("--out", required=True)
ap.add_argument("--name", default=None, help="trainフォルダ名の後半（既定: トリガー先頭語）")
ap.add_argument("--repeats", type=int, default=10)
ap.add_argument("--include-explicit", action="store_true")
args = ap.parse_args()

data = json.loads(pathlib.Path(args.adopted).read_text())
ids = data["ids"] if isinstance(data, dict) else data
name = args.name or re.sub(r"[^A-Za-z0-9_-]", "", args.trigger.split()[0])
root = pathlib.Path(args.out)
train_dir = root / "train" / f"{args.repeats}_{name}"
for d in [root / "raw", root / "img", train_dir]:
    d.mkdir(parents=True, exist_ok=True)

from PIL import Image
manifest, skipped = [], []
for pid in ids:
    p = get(f"https://danbooru.donmai.us/posts/{pid}.json")
    reason = None
    if p.get("is_deleted") or p.get("is_banned"):
        reason = "deleted/banned"
    elif p.get("file_ext") not in ("jpg", "png"):
        reason = f"ext={p.get('file_ext')}"
    elif not p.get("file_url"):
        reason = "no file_url"
    elif p.get("rating") == "e" and not args.include_explicit:
        reason = "rating:e"
    if reason:
        skipped.append((pid, reason))
        print(f"skip {pid}: {reason}")
        continue

    n = f"{len(manifest) + 1:02d}"
    raw = get(p["file_url"], binary=True)
    (root / "raw" / f"{n}.{p['file_ext']}").write_bytes(raw)
    Image.open(io.BytesIO(raw)).convert("RGB").save(root / "img" / f"{n}.jpg", quality=95)
    tags = []
    for field in ("tag_string_copyright", "tag_string_character", "tag_string_general"):
        tags += p.get(field, "").split()
    cap = args.trigger + ", " + ", ".join(t.replace("_", " ") for t in tags)
    (root / "img" / f"{n}.txt").write_text(cap)
    manifest.append({"file": n, "post_id": pid, "rating": p.get("rating"),
                     "source": p.get("source", ""), "file_url": p["file_url"],
                     "size": [p.get("image_width"), p.get("image_height")]})
    print(n, "post", pid, "rating", p.get("rating"),
          f"{p.get('image_width')}x{p.get('image_height')}", flush=True)
    time.sleep(0.4)

for f in (root / "img").glob("*"):
    (train_dir / f.name).write_bytes(f.read_bytes())
(root / "manifest.json").write_text(json.dumps(manifest, indent=1, ensure_ascii=False))
print(f"DATASET_DONE {len(manifest)} images, skipped {len(skipped)} -> {train_dir}")
