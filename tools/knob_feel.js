// node tools/knob_feel.js [lockId] : turns each of the four dials on a phone-sized page in headless Chrome and
// reports how far the dial row moves on screen while turning (should be 0) and how long each turn step blocks the page.
// CPU=4 slows the page's CPU about to a phone's. Read-only: no wallet, nothing is signed. Needs playwright-core on NODE_PATH (see tools/smoke.js).
const http = require("http"), fs = require("fs"), path = require("path");
let chromium; try { chromium = require("playwright").chromium; } catch (e) { chromium = require("playwright-core").chromium; }
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const { ethers } = require("../vendor/ethers-6.13.4.umd.min.js");
const ROOT = path.join(__dirname, ".."), LOCK = Number(process.argv[2] || 697);
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };
const server = http.createServer((q, s) => {
  let p = decodeURIComponent(q.url.split("?")[0]); if (p === "/") p = "/index.html";
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(s);
});
(async () => {
  await new Promise(ok => server.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  // the owner lookup is cached: the RPC's rate limit is shared with the live scanner on this Mac
  const cache = `/tmp/fp_owner_${LOCK}.txt`;
  const owner = fs.existsSync(cache) ? fs.readFileSync(cache, "utf8").trim() : await new ethers.Contract("0xbf7977e1521e9a3032bf7243ee4712f311f13915", ["function ownerOf(uint256) view returns (address)"], new ethers.JsonRpcProvider("https://mainnet.base.org", 8453, { staticNetwork: true })).ownerOf(LOCK);
  fs.writeFileSync(cache, owner);
  const browser = await chromium.launch(fs.existsSync(CHROME) ? { executablePath: CHROME } : {});
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: false })).newPage();
  const errs = []; page.on("pageerror", e => errs.push(e.message));
  await page.addInitScript(() => { try { localStorage.setItem("fp:safety", "1"); } catch (e) {} });   // skip the first-visit safety sheet
  await page.goto(base + "/?addr=" + owner);
  await page.waitForSelector("#legs details.pool", { timeout: 90000 });
  await page.waitForSelector("#rank .rtab", { timeout: 60000 });
  await page.evaluate(() => { const d = document.getElementById("dial"); window.scrollTo(0, d.getBoundingClientRect().top + scrollY - 200); });
  if (process.env.CPU) await (await page.context().newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: Number(process.env.CPU) });   // CPU=4 ~ a phone
  // long tasks while turning
  await page.evaluate(() => { window.__lt = []; new PerformanceObserver(l => l.getEntries().forEach(e => window.__lt.push(e.duration))).observe({ entryTypes: ["longtask"] }); });
  let worst = 0, fail = 0;
  for (const k of ["n", "memory", "caution", "streams"]) {
    const box = await page.locator("#k-" + k).boundingBox(), cx = box.x + box.width / 2, cy = box.y + box.height / 2, R = 22;
    const top0 = await page.evaluate(() => document.getElementById("dial").getBoundingClientRect().top);
    let drift = 0; const seen = new Set();
    const at = a => [cx + R * Math.sin(a * Math.PI / 180), cy - R * Math.cos(a * Math.PI / 180)];
    await page.mouse.move(...at(-90)); await page.mouse.down();
    for (const [from, to] of [[-90, 120], [120, -120], [-120, 0]]) {
      for (let i = 1; i <= 40; i++) {
        await page.mouse.move(...at(from + (to - from) * i / 40));
        const t = await page.evaluate(() => document.getElementById("dial").getBoundingClientRect().top);
        drift = Math.max(drift, Math.abs(t - top0));
        if (i % 10 === 0) seen.add(await page.$eval("#v-" + k, e => e.textContent));
      }
    }
    await page.mouse.up(); await page.waitForTimeout(400);
    const v = await page.$eval("#v-" + k, e => e.textContent);
    console.log(`${k.padEnd(8)} dial row moved up to ${drift.toFixed(0)}px while turning · ends at "${v}" · passed ${[...seen].join(", ")}`);
    worst = Math.max(worst, drift); if (drift > 1) fail++;
  }
  const lt = await page.evaluate(() => window.__lt);
  console.log(`long tasks while turning: ${lt.length} · longest ${lt.length ? Math.max(...lt).toFixed(0) : 0}ms · total ${lt.reduce((a, b) => a + b, 0).toFixed(0)}ms`);
  if (errs.length) console.log("page errors: " + errs.join(" | "));
  await browser.close(); server.close();
  process.exit(fail || errs.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
