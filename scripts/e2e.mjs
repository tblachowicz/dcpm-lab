// End-to-end smoke test in a real Chrome, on the lab stage's emulated Android
// phone: shop -> payment sheet -> wallet -> fingerprint -> paid, per scenario.
//
//   node scripts/e2e.mjs [lab-url] [screenshot-dir] [cases, e.g. 1,3,1c]
//
// Uses the locally installed Chrome (set CHROME_PATH to override).
import { mkdirSync } from "node:fs";
import puppeteer from "puppeteer-core";

const labUrl = process.argv[2] ?? "http://dcpm-lab.localhost:5173/";
const shots = process.argv[3] || undefined;
const only = (process.argv[4] ?? "1,2,3,4,1c").split(",");
const executablePath = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
if (shots) mkdirSync(shots, { recursive: true });

const MASTERCARD = { wallet: "green-wallet", id: "card-mc-4444", network: "mastercard", last4: "4444" };
const VISA_GREEN = { wallet: "green-wallet", id: "card-visa-1111", network: "visa", last4: "1111" };
const VISA_ORANGE = { ...VISA_GREEN, wallet: "orange-wallet" };

/**
 * Test cases: the scenario, how many cards the sheet lists, and either the cards
 * the test taps in order (the last one pays) or how the user leaves the sheet.
 */
const CASES = {
	1: { scenario: "1", listed: 1, taps: [MASTERCARD] },
	2: { scenario: "2", listed: 2, taps: [MASTERCARD, VISA_GREEN] },
	3: { scenario: "3", listed: 2, taps: [VISA_ORANGE] },
	// No cards: follow the sheet's guidance into Green Wallet, then pay another way.
	4: { scenario: "4", listed: 0, leave: "add-green-wallet" },
	// Cards, but the user cancels: the merchant must see exactly what it sees in case 4.
	"1c": { scenario: "1", listed: 1, leave: "cancel" },
};
const cancelled = {};

// Tall enough that the stage shows the phone unscaled: puppeteer misplaces
// clicks inside frames nested in a CSS-scaled frame.
const browser = await puppeteer.launch({ executablePath, headless: true, defaultViewport: { width: 1280, height: 1000 } });
const problems = [];

async function frameAt(page, match) {
	const deadline = Date.now() + 15_000;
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

/**
 * Like frameAt, but waits until the frame shows `selector`, looking the frame
 * up again on each try: a frame found early may still hold its initial document.
 */
async function frameWith(page, match, selector) {
	const deadline = Date.now() + 15_000;
	while (Date.now() < deadline) {
		for (const frame of page.frames()) {
			const url = URL.parse(frame.url());
			if (url && match(url) && (await frame.$(selector).catch(() => null))) return frame;
		}
		await new Promise((r) => setTimeout(r, 100));
	}
	throw new Error(`No frame for ${match} showing ${selector}`);
}

/** Waits for finite animations (sheets sliding in) to finish, so clicks land where things end up. */
async function settled(frame) {
	await frame.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity));
}

/** The merchant console's entries, oldest first: { title, detail }. */
async function merchantConsole(shop) {
	const entries = await shop.$$eval("#log > li", (items) =>
		items.map((li) => ({ title: li.querySelector("strong")?.textContent, detail: li.querySelector("pre")?.textContent })),
	);
	return entries.reverse().map((e) => ({ title: e.title, detail: e.detail ? JSON.parse(e.detail) : undefined }));
}

async function run(id, page) {
	const scenario = CASES[id];
	const fail = (message) => problems.push(`case ${id}: ${message}`);
	let step = 0;
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: `${shots}/s${id}-${String(++step).padStart(2, "0")}-${name}.png` });
	};

	const url = new URL(labUrl);
	url.searchParams.set("scenario", scenario.scenario);
	await page.goto(url.href, { waitUntil: "networkidle0" });
	const phone = await frameAt(page, (u) => u.hostname.startsWith("browser.") && u.pathname === "/");
	const shop = await frameAt(page, (u) => u.hostname.startsWith("shop."));
	await shop.waitForSelector("#buy");
	await shot("shop");
	await shop.click("#buy");

	await phone.waitForSelector(".sheet");
	await settled(phone);
	const listed = await phone.$$eval("input[name=instrument]", (inputs) => inputs.map((i) => i.dataset.key));
	if (listed.length !== scenario.listed) fail(`sheet lists ${listed.length} cards, expected ${scenario.listed}`);
	await shot("sheet-open");

	if (scenario.leave) {
		if (scenario.listed === 0) {
			if (!(await phone.$(".empty"))) fail("the empty sheet is not shown");
			if (await phone.$('[data-key="pay"]')) fail("the empty sheet offers Pay");
		}
		await phone.click(`[data-key="${scenario.leave}"]`);
		if (scenario.leave.startsWith("add-")) {
			const app = await frameWith(page, (u) => u.searchParams.get("app") === "1", ".back");
			if (!new URL(app.url()).hostname.startsWith(`${scenario.leave.slice(4)}.`)) fail(`opened ${app.url()}`);
			await settled(phone);
			await shot("wallet-app");
			await app.click(".back");
			await phone.waitForFunction(() => !document.querySelector(".app-frame"));
		}
		await shop.waitForFunction(() => document.getElementById("result")?.textContent?.length > 0, { timeout: 10_000 });
		const result = await shop.$eval("#result", (el) => el.textContent);
		const log = await merchantConsole(shop);
		console.log(`Case ${id}: ${result} (${log.map((e) => e.title).join(" -> ")})`);
		if (result !== "Checkout cancelled.") fail(`unexpected result: ${result}`);
		if (!log.some((e) => e.title === "show() rejected: AbortError")) fail("show() did not reject with AbortError");
		cancelled[id] = log;

		// Fallback 4a: the merchant offers another way to pay to everyone who cancelled.
		await shop.click("#pay-another-way");
		await shop.waitForSelector("#card-form:not([hidden])");
		await shot("pay-another-way");
		await shop.click('#card-form button[type="submit"]');
		const paid = await shop.$eval("#result", (el) => el.textContent);
		console.log(`Case ${id}: ${paid}`);
		if (!paid?.startsWith("Paid") || !paid.includes("stub")) fail(`unexpected fallback result: ${paid}`);
		return;
	}

	for (const card of scenario.taps) {
		await phone.click(`label.instrument:has([data-key="instrument-${card.wallet}-${card.id}"])`);
		await phone.waitForSelector('[data-key="pay"]:not([disabled])');
	}
	await shot("card-selected");
	await phone.click('[data-key="pay"]');

	const paying = scenario.taps.at(-1);
	const wallet = await frameAt(page, (u) => u.pathname.startsWith("/present/"));
	if (!new URL(wallet.url()).hostname.startsWith(`${paying.wallet}.`)) fail(`the request went to ${wallet.url()}, expected ${paying.wallet}`);
	await wallet.waitForSelector('[data-action="confirm"]', { timeout: 15_000 });
	await settled(wallet);
	await shot("wallet-approval");
	await wallet.click('[data-action="confirm"]');
	await wallet.waitForSelector(".fingerprint");
	await settled(wallet);
	await shot("wallet-fingerprint");
	await wallet.click(".fingerprint");

	await shop.waitForFunction(() => document.getElementById("result")?.textContent?.length > 0, { timeout: 20_000 });
	await new Promise((r) => setTimeout(r, 1500));
	await shot("result");
	const result = await shop.$eval("#result", (el) => el.textContent);
	const log = await merchantConsole(shop);
	console.log(`Case ${id}: ${result} (${log.map((e) => e.title).join(" -> ")})`);
	if (!result?.startsWith("Paid")) fail(`unexpected result: ${result}`);

	// Each selection gets a fresh handle and reports the card's network; the price never changes.
	const changes = log.filter((e) => e.title === "paymentmethodchange").map((e) => e.detail);
	const handles = new Set(changes.map((c) => c.instrumentHandle));
	if (changes.length !== scenario.taps.length || handles.size !== changes.length) fail(`expected ${scenario.taps.length} selections with distinct handles`);
	if (changes.some((c, i) => c.metadata?.network !== scenario.taps[i].network)) fail("paymentmethodchange metadata does not match the cards tapped");
	const authorized = log.find((e) => e.title === "paymentauthorize")?.detail?.total;
	if (authorized?.value !== "22.50") fail(`authorized total ${JSON.stringify(authorized)}`);

	// The shop server's verdict on the SD-JWT VC presentation.
	const outcome = log.find((e) => e.title === "server: /api/complete")?.detail ?? {};
	const failedChecks = Object.entries(outcome.checks ?? {})
		.filter(([, ok]) => !ok)
		.map(([name]) => name);
	const disclosed = outcome.disclosed ?? {};
	if (outcome.status !== "paid" || failedChecks.length) fail(`verification failed: [${failedChecks.join(", ")}]`);
	if (disclosed.network !== paying.network || disclosed.last4 !== paying.last4 || "art" in disclosed) fail(`disclosed ${JSON.stringify(disclosed)}`);
}

const page = await browser.newPage();
page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
try {
	for (const id of only) {
		try {
			await run(id, page);
		} catch (e) {
			problems.push(`case ${id} failed: ${e.message}`);
			if (shots) await page.screenshot({ path: `${shots}/s${id}-failure.png` }).catch(() => {});
			for (const frame of page.frames()) {
				const text = await frame.evaluate(() => document.body?.innerText ?? "").catch(() => "");
				problems.push(`  frame ${frame.url()}: ${text.replace(/\s+/g, " ").trim().slice(0, 300)}`);
			}
		}
	}
	// Anti-enumeration: a user with no card and one who cancels look the same to the merchant.
	if (cancelled["4"] && cancelled["1c"] && JSON.stringify(cancelled["4"]) !== JSON.stringify(cancelled["1c"])) {
		problems.push(`the merchant can tell "no card" from "cancelled":\n${JSON.stringify(cancelled["4"])}\n${JSON.stringify(cancelled["1c"])}`);
	}
} finally {
	await browser.close();
}

if (problems.length) {
	console.error(problems.join("\n"));
	process.exit(1);
}
console.log("OK");
