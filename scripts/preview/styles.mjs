// Every dock style and every glass preset, one strip each, on a colourful wallpaper and at two
// screen scales (100% and 150%): the same settings must look the same on both.
//
//   node scripts/preview/styles.mjs [--out <folder>]
//
// Prints the contact sheets it wrote.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT, browser, build, serve, settingsWith, sleep } from "./lib.mjs";

const i = process.argv.indexOf("--out");
const out = i > 0 ? process.argv[i + 1] : join(tmpdir(), "freedock-styles");
const WIDGETS = ["start", "apps", "weather", "time", "date", "media", "cpu", "volume"];

// The style ids and the presets come from the app's own table, so a new one shows up here.
const src = readFileSync(join(ROOT, "src", "lib", "styles.ts"), "utf8");
const styles = [...src.matchAll(/\{ id: "([a-z]+)", name: "([^"]+)"/g)].map((m) => ({ name: `style-${m[1]}`, label: m[2], look: { style: m[1] } }));
const presets = [...src.matchAll(/\{ name: "([A-Za-z]+)", hint: "[^"]*", set: (\{[^}]+\}) \}/g)].map((m) => ({
  name: `preset-${m[1].toLowerCase()}`,
  label: `Liquid glass, ${m[1]} preset`,
  look: { style: "glass", ...Function(`return (${m[2]})`)() },
}));
const looks = [...styles, ...presets];
if (!styles.length || !presets.length) throw new Error("no styles or presets found in src/lib/styles.ts");

mkdirSync(out, { recursive: true });
const dir = build();
for (const l of looks) writeFileSync(join(dir, `settings-${l.name}.json`), JSON.stringify(settingsWith(WIDGETS, { accent: "#bf5af2", ...l.look })));
const site = await serve(dir);
const sheets = [];
try {
  for (const scale of [1, 1.5]) {
    const page = await browser({ width: 1000, height: 64, scale });
    const shots = [];
    try {
      for (const l of looks) {
        await page.size(1000, 64);
        await page.open(`${site.url}/?set=${l.name}&wall=scene`, 1500);
        const file = `${l.name}@${scale}.png`;
        await page.shot(join(out, file));
        shots.push({ file, label: l.label });
      }
      const sheet = join(out, `sheet@${scale}.html`);
      // Shown at the same size in CSS px whatever the scale, so the two sheets can be laid side by side.
      writeFileSync(
        sheet,
        `<!doctype html><meta charset="utf-8"><body style="margin:0;padding:12px;background:#22252e;font:13px system-ui;color:#fff">
        <h3 style="margin:0 0 8px">freedock styles and glass presets at ${scale * 100}%</h3>
        ${shots.map((s) => `<figure style="margin:0 0 10px"><figcaption>${s.label}</figcaption><img src="${s.file}" style="display:block;width:1000px"></figure>`).join("")}
        </body>`,
      );
      await page.size(1030, 600);
      await page.open(`file:///${sheet.replace(/\\/g, "/")}`, 400);
      const h = await page.eval("document.documentElement.scrollHeight");
      await page.size(1030, Math.min(h, 8000));
      await sleep(300);
      const png = join(out, `sheet@${scale}.png`);
      await page.shot(png);
      sheets.push(png);
    } finally {
      page.close();
    }
    await sleep(800);
  }
} finally {
  site.close();
}
console.log(sheets.join("\n"));
