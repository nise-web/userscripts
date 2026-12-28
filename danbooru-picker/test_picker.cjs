const assert = require("node:assert");
const picker = require("../danbooru-picker.user.js");

function makeMemoryStorage(initial = {}, { failSet = false, failGet = false } = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) {
      if (failGet) throw new Error("SecurityError");
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      if (failSet) throw new Error("QuotaExceededError");
      map.set(k, String(v));
    },
    _dump: () => Object.fromEntries(map),
  };
}

// 1. ストレージ読み込み・移行・破損保護
{
  // 空ストレージ: 移行フラグは立たない
  const sEmpty = makeMemoryStorage();
  const rEmpty = picker.loadStore(sEmpty);
  assert.strictEqual(rEmpty.migrated, false);
  assert.strictEqual(rEmpty.corruptedRaw, null);
  assert.deepStrictEqual(rEmpty.store, { current: "デフォルト", folders: { デフォルト: {} } });

  // v1 -> v2 移行
  const sV1 = makeMemoryStorage({
    [picker.KEY_V1]: JSON.stringify({
      "12345": { tags: "a", thumb: "https://cdn.donmai.us/1.jpg", picked_at: "2026-12-16T00:00:00Z" },
      bad_id: { tags: "should be dropped" },
    }),
  });
  const rV1 = picker.loadStore(sV1);
  assert.strictEqual(rV1.migrated, true);
  assert.strictEqual(rV1.corruptedRaw, null);
  assert.deepStrictEqual(Object.keys(rV1.store.folders["デフォルト"]), ["12345"]);

  // 破損 v2 JSON は corruptedRaw として報告し、黙って v1 へフォールバックして消さない
  const corruptStr = "{broken json";
  const sCorrupt = makeMemoryStorage({
    [picker.KEY]: corruptStr,
    [picker.KEY_V1]: JSON.stringify({ "999": { tags: "old" } }),
  });
  const rCorrupt = picker.loadStore(sCorrupt);
  assert.strictEqual(rCorrupt.corruptedRaw, corruptStr);
  assert.strictEqual(rCorrupt.migrated, false);
  assert.strictEqual(sCorrupt.getItem(picker.KEY), corruptStr); // 上書きされていない

  // folders が配列や文字列の異常な v2 も破損扱い
  const sBadShape = makeMemoryStorage({ [picker.KEY]: JSON.stringify({ current: "x", folders: [] }) });
  assert.notStrictEqual(picker.loadStore(sBadShape).corruptedRaw, null);

  // QuotaExceededError 時に例外を投げず { ok: false } を返す
  const sFull = makeMemoryStorage({}, { failSet: true });
  const saveRes = picker.saveStore(sFull, rEmpty.store);
  assert.strictEqual(saveRes.ok, false);
  assert.ok(saveRes.error instanceof Error);

  // localStorage 自体がブロックされている場合
  const sBlocked = makeMemoryStorage({}, { failGet: true });
  assert.strictEqual(picker.loadStore(sBlocked).storageError, true);
}

// 2. プロトタイプ汚染対策・ID/URL/ファイル名サニタイズ
{
  assert.strictEqual(picker.isSafeFolderName("__proto__"), false);
  assert.strictEqual(picker.isSafeFolderName("constructor"), false);
  assert.strictEqual(picker.isSafeFolderName("prototype"), false);
  assert.strictEqual(picker.isSafeFolderName("   "), false);
  assert.strictEqual(picker.isSafeFolderName("toString"), true); // Object.hasOwn で安全に扱える
  assert.strictEqual(picker.isSafeFolderName("harukix"), true);

  assert.strictEqual(picker.isValidPostId("123456"), true);
  assert.strictEqual(picker.isValidPostId("0"), false);
  assert.strictEqual(picker.isValidPostId("-5"), false);
  assert.strictEqual(picker.isValidPostId("123abc"), false);
  assert.strictEqual(picker.isValidPostId('1"><img src=x onerror=alert(1)>'), false);

  assert.strictEqual(picker.sanitizeThumbUrl("https://cdn.donmai.us/180x180/a.jpg"), "https://cdn.donmai.us/180x180/a.jpg");
  assert.strictEqual(picker.sanitizeThumbUrl("/data/preview/a.jpg"), "/data/preview/a.jpg");
  assert.strictEqual(picker.sanitizeThumbUrl("//evil.example/a.jpg"), "");
  assert.strictEqual(picker.sanitizeThumbUrl("javascript:alert(1)"), "");
  assert.strictEqual(picker.sanitizeThumbUrl('"><script>alert(1)</script>'), "");

  assert.strictEqual(picker.sanitizeFilenameSegment(".."), "_");
  assert.strictEqual(picker.sanitizeFilenameSegment("a/b:c*d"), "a_b_c_d");
}

// 3. JSON 書き出し互換性（make_classifier.py / build_dataset.py 向け）
{
  const payload = picker.buildExportPayload("harukix", {
    "200": { tags: "t2", thumb: "https://cdn.donmai.us/2.jpg", picked_at: "2026-12-16T01:00:00Z" },
    "50": { tags: "t1", thumb: "https://cdn.donmai.us/1.jpg", picked_at: "2026-12-16T00:00:00Z" },
    invalid: { tags: "bad" },
  }, "2026-12-20T00:00:00.000Z");
  assert.strictEqual(payload.folder, "harukix");
  assert.strictEqual(payload.count, 2);
  assert.deepStrictEqual(payload.ids, [50, 200]);
  assert.deepStrictEqual(payload.posts.map((p) => p.id), [50, 200]);
}

// 4. 重複・差分検出と間引き
{
  const entries = {
    // 同一 md5 ペア
    "10": { md5: "aaa", image_width: 1000, image_height: 1000, file_size: 100, picked_at: "2026-12-01T00:00:00Z" },
    "11": { md5: "aaa", image_width: 2000, image_height: 2000, file_size: 200, picked_at: "2026-12-02T00:00:00Z" },
    // 親(999)が候補にいなくても、同じ parent_id を持つ兄弟(20, 21)はまとまる
    "20": { md5: "bbb", parent_id: 999, image_width: 1200, image_height: 1600, file_size: 300, picked_at: "2026-12-01T00:00:00Z" },
    "21": { md5: "ccc", parent_id: 999, image_width: 1200, image_height: 1600, file_size: 500, picked_at: "2026-12-02T00:00:00Z" },
    // 縦横比が大きく異なるペア(30: 横長16:9, 31: 縦長9:16)は dHash が近くても誤結合しない
    "30": { md5: "ddd", image_width: 1920, image_height: 1080, file_size: 400, picked_at: "2026-12-01T00:00:00Z" },
    "31": { md5: "eee", image_width: 1080, image_height: 1920, file_size: 400, picked_at: "2026-12-01T00:00:00Z" },
    // 縦横比が近く dHash 距離<=6 のペア(40, 41)はまとまる
    "40": { md5: "fff", image_width: 1000, image_height: 1400, file_size: 400, picked_at: "2026-12-01T00:00:00Z" },
    "41": { md5: "ggg", image_width: 1020, image_height: 1400, file_size: 350, picked_at: "2026-12-02T00:00:00Z" },
    // md5 欠損（削除済み等）の別画像は誤結合しない
    "50": { image_width: 800, image_height: 800, picked_at: "2026-12-01T00:00:00Z" },
    "51": { image_width: 800, image_height: 800, picked_at: "2026-12-02T00:00:00Z" },
  };
  const hashes = {
    "30": [0b101010, 0b1111],
    "31": [0b101010, 0b1111], // dist=0 だが縦横比 3.16x 違い
    "40": [0b11001100, 0b10101],
    "41": [0b11001101, 0b10100], // dist=2, 縦横比ほぼ同じ
  };
  const ids = Object.keys(entries);
  const alive = new Set(ids);
  const { groupList, groupOf } = picker.buildDedupGroups(ids, (id) => entries[id], hashes, (id) => alive.has(id));

  assert.strictEqual(groupList.length, 3); // (10,11), (20,21), (40,41) の3組
  assert.strictEqual(groupOf["11"].keep, true); // 解像度大
  assert.strictEqual(groupOf["21"].keep, true); // 同解像度→file_size大
  assert.strictEqual(groupOf["41"].keep, true); // 1020x1400 > 1000x1400
  assert.strictEqual(groupOf["30"], undefined); // 縦横比違いは未結合
  assert.strictEqual(groupOf["50"], undefined); // md5欠損は未結合

  const targets = picker.selectThinTargets(groupList, groupOf, (id) => alive.has(id), (id) => entries[id]);
  assert.deepStrictEqual(targets.sort(), ["10", "20", "40"]);

  // keep候補(21)を手動却下した場合、残存が1枚(20)だけになるので間引き対象から外れる
  alive.delete("21");
  const targetsAfterManual = picker.selectThinTargets(groupList, groupOf, (id) => alive.has(id), (id) => entries[id]);
  assert.deepStrictEqual(targetsAfterManual.sort(), ["10", "40"]);
}

// 5. 大量候補（3,000件）の性能確認
{
  const many = {};
  const hashes = {};
  const ids = [];
  for (let i = 1; i <= 3000; i++) {
    const id = String(1000000 + i);
    ids.push(id);
    many[id] = { tags: "tag_a tag_b", thumb: `https://cdn.donmai.us/${i}.jpg`, picked_at: "2026-12-20T00:00:00Z", md5: `m${i}` };
    hashes[id] = [i * 2654435761 >>> 0, (i * 2246822519) >>> 0];
  }
  const t0 = Date.now();
  const payload = picker.buildExportPayload("perf", many);
  const { groupList } = picker.buildDedupGroups(ids, (id) => many[id], hashes, () => true);
  const elapsed = Date.now() - t0;
  assert.strictEqual(payload.count, 3000);
  assert.ok(elapsed < 2000, `3000件処理が遅すぎる: ${elapsed}ms`);
  console.log(`picker tests passed (3000 items dedup+export: ${elapsed}ms, groups=${groupList.length})`);
}
