// 神戸屋のブランド（神戸屋キッチンなど）の駐車場あり店舗を公式の店舗一覧から取得し、
// 他チェーンと同じ列構成の CSV / GeoJSON / KML に出力する。
//
// 店舗一覧 (www.kobeya.co.jp/locations) は全ブランド・全店舗を 1 ページに載せているので、
// data-brand でブランドを選び、住所が東京都で「駐車場」欄が「有」の店舗を抽出する。
// 駅ビル・百貨店内の店舗が多く、駐車場は入居ビルのもの（「有（アトレ駐車場）」など）。
//
// 店舗一覧に座標がないため、住所を国土地理院の住所検索 API で座標に変換する（番地レベル）。
//
// 使い方: node scrapers/scrape_kobeya.mjs [kobeya_kitchen ...]   (既定: 全ブランド)
// 出力:   stores/<brand>/tokyo_parking.{csv,geojson,kml}
import { brandArgs, cityOf, httpGet, httpGetJson, mapsUrl, nfkc, outPath, run, sleep, sortBy, squash, stripTags, writeOutputs } from "./export_util.mjs";

const LIST_URL = "https://www.kobeya.co.jp/locations";
const PREFECTURE = "東京都";
const WAIT_SEC = 1;
const GSI_URL = "https://msearch.gsi.go.jp/address-search/AddressSearch?q=";

// slug: [店舗一覧の data-brand, チェーン名]
const BRANDS = {
  kobeya_kitchen: ["神戸屋キッチン", "神戸屋キッチン"],
};

const text = (html) => nfkc(squash(stripTags(html ?? "", " ")));

/** 店舗一覧の 1 店舗分（アコーディオン 1 つ）を読む */
function parseItem(html) {
  const brand = html.match(/data-brand="([^"]+)"/)?.[1];
  const name = text(html.match(/c-accordion-item__text">(.*?)<\/span>\s*<span class="c-accordion-item__toggle/s)?.[1]);
  const rows = {};
  for (const [, k, v] of html.matchAll(/<span class="p-result__row-text">(.*?)<\/span>\s*<\/dt>\s*<dd>(.*?)<\/dd>/gs)) {
    rows[text(k)] = v;
  }
  const address = text(rows["住所"]?.match(/<span>(.*?)<\/span>/s)?.[1]).replace(/(?<=\d)[ー−―‐](?=\d)/g, "-");
  const labels = [...html.matchAll(/c-cat-label[^"]*"><span>(.*?)<\/span>/g)].map((m) => text(m[1]));
  return { brand, name, address, labels, rows: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, text(v)])) };
}

async function geocode(address) {
  // 建物名・階数を除いた番地までで検索する
  const q = address.replace(/^(.*?\d+(?:-\d+)*).*$/, "$1");
  const res = await httpGetJson(GSI_URL + encodeURIComponent(q));
  if (!res.length) throw new Error(`座標が見つかりません: ${address}`);
  const [lng, lat] = res[0].geometry.coordinates;
  return [lat, lng];
}

async function main() {
  const html = await httpGet(LIST_URL);
  const items = html.split(/<div\s+class="c-accordion-item c-accordion-item--locations"/).slice(1).map(parseItem);

  for (const slug of brandArgs(BRANDS)) {
    const [dataBrand, chain] = BRANDS[slug];
    const shops = items.filter((s) => s.brand === dataBrand && s.address.startsWith(PREFECTURE));
    const parking = shops.filter((s) => (s.rows["駐車場"] || "").startsWith("有"));
    console.log(`${PREFECTURE}: ${chain}全${shops.length}店舗のうち駐車場あり${parking.length}店舗`);

    const rows = [];
    for (const s of parking) {
      await sleep(WAIT_SEC);
      const [lat, lng] = await geocode(s.address);
      console.log(`  ${s.name} ${lat},${lng}`);
      const r = s.rows;
      rows.push({
        id: `${slug}_${s.name.replace(/^.*?\s/, "").replace(/\s+/g, "_")}`,
        chain,
        name: s.name,
        prefecture: PREFECTURE,
        city: cityOf(s.address, PREFECTURE),
        postal_code: "", // 公式データに項目なし
        address: s.address,
        phone: r["TEL"] || "",
        latitude: lat,
        longitude: lng,
        hours: (r["営業時間"] || "").replace(/(?<=\d)\s*[~〜～]\s*(?=\d)/g, "-").replace(/\s*\/\s*/g, " / "),
        parking: true,
        is_24h: false,
        drive_thru: false,
        kids_menu: "", // 公式データに項目なし
        table_seats: "", // 公式データに項目なし
        // ラベルがある店舗で「店内飲食」がなければテイクアウトのみ（ラベルなしは不明として扱う）
        takeout_only: s.labels.length ? !s.labels.includes("店内飲食") : "",
        facilities: [`駐車場: ${r["駐車場"]}`, ...s.labels, r["決済方法"] && `決済: ${r["決済方法"]}`].filter(Boolean).join(" / "),
        official_url: `${LIST_URL}?brand=${encodeURIComponent(dataBrand)}`,
        google_maps_url: mapsUrl(lat, lng),
      });
    }
    writeOutputs(sortBy(rows, (r) => r.address), outPath(slug), `${chain} ${PREFECTURE} 駐車場あり店舗`);
  }
}

run(main);
