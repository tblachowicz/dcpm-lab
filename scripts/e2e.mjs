// End-to-end smoke test of scenario 1 in a real Chrome, on the lab stage's
// emulated Android phone: shop -> payment sheet -> wallet -> fingerprint -> paid.
//
//   node scripts/e2e.mjs [lab-url] [screenshot-dir]
//
// Uses the locally installed Chrome (set CHROME_PATH to override).
import { mkdirSync } from "node:fs";
import puppeteer from "puppeteer-core";

const labUrl = process.argv[2] ?? "http://dcpm-lab.localhost:5173/";
const shots = process.argv[3];
const executablePath = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
if (shots) mkdirSync(shots, { recursive: true });

// Tall enough that the stage shows the phone unscaled: puppeteer misplaces
// clicks inside frames nested in a CSS-scaled frame.
const browser = await puppeteer.launch({ executablePath, headless: true, defaultViewport: { width: 1280, height: 1000 } });
const problems = [];
let step = 0;

async function shot(page, name) {
	if (shots) await page.screenshot({ path: `${shots}/${String(++step).padStart(2, "0")}-${name}.png` });
}

async function frameAt(page, match) {
	const deadline = Date.now() + 10_000;
	while (Date.now() < deadline) {
		// URL.parse returns null for a frame that has not navigated yet.
		const frame = page.frames().find((f) => {
			const url = URL.parse(f.url());
			return url !== null && match(url);
		});
		if (frame) return frame;
		await new Promise((r) => setTimeout(r, 100));
	}
	throw new Error(`No frame for ${match}`);
}

/** Waits for finite animations (sheets sliding in) to finish, so clicks land where things end up. */
async function settled(frame) {
	await frame.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity));
}

const page = await browser.newPage();
try {
	page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));
	page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));

	await page.goto(labUrl, { waitUntil: "networkidle0" });
	const phone = await frameAt(page, (u) => u.hostname.startsWith("browser."));
	const shop = await frameAt(page, (u) => u.hostname.startsWith("shop."));
	await shop.waitForSelector("#buy");
	await shot(page, "shop");
	await shop.click("#buy");

	await phone.waitForSelector("input[name=instrument]");
	await settled(phone);
	await shot(page, "sheet-open");
	await phone.click("label.instrument");
	await phone.waitForSelector('[data-key="pay"]:not([disabled])');
	await shot(page, "card-selected");
	await phone.click('[data-key="pay"]');

	const wallet = await frameAt(page, (u) => u.pathname.startsWith("/present/"));
	await wallet.waitForSelector('[data-action="confirm"]', { timeout: 15_000 });
	await settled(wallet);
	await shot(page, "wallet-approval");
	await wallet.click('[data-action="confirm"]');
	await wallet.waitForSelector(".fingerprint");
	await settled(wallet);
	await shot(page, "wallet-fingerprint");
	await wallet.click(".fingerprint");

	await shop.waitForFunction(() => document.getElementById("result")?.textContent?.length > 0, { timeout: 20_000 });
	await new Promise((r) => setTimeout(r, 1500));
	await shot(page, "result");
	const result = await shop.$eval("#result", (el) => el.textContent);
	const log = await shop.$$eval("#log > li > strong", (els) => els.map((e) => e.textContent).reverse());
	console.log(`Result: ${result}`);
	console.log(`Merchant console: ${log.join(" -> ")}`);
	if (!result?.startsWith("Paid")) problems.push(`unexpected result: ${result}`);
	// The shop server's verdict on the SD-JWT VC presentation.
	const completion = await shop.$$eval("#log > li", (items) =>
		items.find((li) => li.querySelector("strong")?.textContent === "server: /api/complete")?.querySelector("pre")?.textContent,
	);
	console.log(`Server: ${completion}`);
	const outcome = JSON.parse(completion ?? "{}");
	const failedChecks = Object.entries(outcome.checks ?? {}).filter(([, ok]) => !ok).map(([name]) => name);
	if (outcome.status !== "paid" || failedChecks.length || outcome.disclosed?.network !== "mastercard" || outcome.disclosed?.last4 !== "4444" || "art" in (outcome.disclosed ?? {})) {
		problems.push(`unexpected verification: failed checks [${failedChecks.join(", ")}], disclosed ${JSON.stringify(outcome.disclosed)}`);
	}
} catch (e) {
	problems.push(`failed: ${e.message}`);
	await shot(page, "failure").catch(() => {});
	for (const frame of page.frames()) {
		const text = await frame.evaluate(() => document.body?.innerText ?? "").catch(() => "");
		problems.push(`  frame ${frame.url()}: ${text.replace(/\s+/g, " ").trim().slice(0, 300)}`);
	}
} finally {
	await browser.close();
}

if (problems.length) {
	console.error(problems.join("\n"));
	process.exit(1);
}
console.log("OK");
