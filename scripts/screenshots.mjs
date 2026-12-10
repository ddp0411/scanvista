// Dev helper: screenshots of key pages at laptop (1366x768) and phone size.
// node scripts/screenshots.mjs <out-dir> <device-id>
import { chromium } from "@playwright/test";
const base = "http://localhost:3000";
const out = process.argv[2];
const dev = process.argv[3];
const browser = await chromium.launch();
for (const [w, h, tag, scheme] of [[1366, 768, "laptop", "light"], [390, 844, "phone", "dark"]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: scheme });
  const page = await ctx.newPage();
  await page.goto(base + "/login");
  await page.fill("#email", "admin@example.com");
  await page.fill("#password", "admin12345");
  await page.click("button[type=submit]");
  await page.waitForURL(base + "/");
  const pages = tag === "laptop"
    ? ["/", `/devices/${dev}`, `/devices/${dev}/trends`, `/devices/${dev}/export`, "/alarms", "/settings/devices", `/settings/devices/${dev}/channels`, "/settings/notifications"]
    : ["/", `/devices/${dev}`, `/devices/${dev}/trends`];
  for (const p of pages) {
    await page.goto(base + p);
    await page.waitForTimeout(p.includes("trends") ? 6000 : 3500);
    const name = `${tag}_${p.replace(/[^a-z]+/gi, "_").replace(/_[0-9a-f]{8}.*?(?=_|$)/, "") || "home"}.png`;
    await page.screenshot({ path: `${out}/${name}`, fullPage: false });
    console.log("shot", name);
  }
  await ctx.close();
}
await browser.close();
