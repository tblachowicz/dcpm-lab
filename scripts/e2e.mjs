// End-to-end smoke test in a real Chrome, on the lab stage's emulated Android
// phone: shop -> payment sheet -> wallet -> fingerprint -> paid, per scenario,
// and each lab control.
//
//   node scripts/e2e.mjs [lab-url] [screenshot-dir] [cases, e.g. 1,3,1c]
//
// Uses the locally installed Chrome (set CHROME_PATH to override).
import { mkdirSync } from "node:fs";
import puppeteer from "puppeteer-core";

const labUrl = process.argv[2] ?? "http://dcpm-lab.localhost:5173/";
const shots = process.argv[3] || undefined;
const only = (process.argv[4] ?? "1,2,3,4,2c,5a-card,5a-bank,5b-card,5b-bank,browser-auth,decline,amount,wallet-cancel,access-denied,timeout,home").split(",");
const executablePath = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
if (shots) mkdirSync(shots, { recursive: true });

const BLUE_DEBIT = { wallet: "yellow-wallet", id: "card-blue-debit-4444", credentialId: "urn:uuid:6f1c2a9e-4b7d-4a51-9c3e-2d8f5b0a7e14", kind: "card", bank: "Blue Bank", fundingType: "debit", last4: "4444" };
const PURPLE_YELLOW = { wallet: "yellow-wallet", id: "card-purple-credit-1111", credentialId: "urn:uuid:c83d5f07-1e92-4b6a-a4d8-7f20b9e361cb", kind: "card", bank: "Purple Bank", fundingType: "credit", last4: "1111" };
const PURPLE_ORANGE = { ...PURPLE_YELLOW, wallet: "orange-wallet" };
const CHECKING = { wallet: "yellow-wallet", id: "bank-chk-6789", kind: "bank", bank: "Blue Bank", accountType: "checking", last4: "6789" };

/** What the merchant learns about each kind at paymentmethodchange, and the claims it asks for. */
const QUERY_ID = { card: "card", bank: "bank" };
const expectedMetadata = (i) => (i.kind === "card" ? { fundingType: i.fundingType, instrumentType: "card" } : { instrumentType: "bank-transfer", accountType: i.accountType });
const expectedDisclosed = (i) => (i.kind === "card" ? { credential_id: i.credentialId } : { bank: i.bank, last4: i.last4 });
/** Same keys and values, in any order. */
const sorted = (o) => Object.entries(o ?? {}).sort(([x], [y]) => x.localeCompare(y));
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const keptBack = (i) => (i.kind === "card" ? "network" : "account_type, art");

/**
 * Test cases: the scenario, how many cards the sheet lists, and the cards the
 * test taps in order (the last one pays); a sheet with one instrument selects it
 * itself and has nothing to tap. With no taps, the user cancels the sheet. Lab controls: auth (who verifies the user) and fault; `after` says
 * what happens once the user taps Pay, if not a payment.
 */
const CASES = {
	1: { scenario: "1", listed: 1, taps: [BLUE_DEBIT] },
	2: { scenario: "2", listed: 2, taps: [BLUE_DEBIT, PURPLE_YELLOW] },
	3: { scenario: "3", listed: 2, taps: [PURPLE_ORANGE] },
	// No matching card: the empty sheet, where the user can only cancel.
	4: { scenario: "4", listed: 0, taps: [] },
	// Cards, but the user cancels without choosing: the merchant must see exactly what it sees in case 4.
	"2c": { scenario: "2", listed: 2, taps: [] },
	// Card and bank account. Cards are $2.00 cheaper; the total follows the last tap.
	"5a-card": { scenario: "5a", listed: 2, taps: [BLUE_DEBIT], total: "20.50" },
	"5a-bank": { scenario: "5a", listed: 2, taps: [BLUE_DEBIT, CHECKING], total: "22.50" },
	"5b-card": { scenario: "5b", button: "card", listed: 1, taps: [BLUE_DEBIT], total: "20.50" },
	"5b-bank": { scenario: "5b", button: "bank", listed: 1, taps: [CHECKING], total: "22.50" },
	// Lab controls.
	"browser-auth": { scenario: "1", listed: 1, taps: [BLUE_DEBIT], auth: "browser" },
	decline: { scenario: "1", listed: 1, taps: [BLUE_DEBIT], fault: "decline", after: "declined" },
	amount: { scenario: "1", listed: 1, taps: [BLUE_DEBIT], fault: "amount", after: "security-error" },
	"wallet-cancel": { scenario: "1", listed: 1, taps: [BLUE_DEBIT], after: "wallet-cancel" },
	"access-denied": { scenario: "1", listed: 1, taps: [BLUE_DEBIT], fault: "access-denied", after: "wallet-cancel" },
	timeout: { scenario: "1", listed: 1, taps: [BLUE_DEBIT], fault: "timeout", after: "timeout" },
};

/** The inspector's steps once the user has tapped Pay, for each `after`. */
const AFTER_PAY = {
	declined: ["authorize", "declined", "returned", "rejected"],
	"security-error": ["authorize", "sign", "signed", "respond", "validated", "rejected"],
	timeout: ["authorize", "sign", "returned", "rejected"],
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

/** The inspector's rows on the lab stage, in order. */
async function inspectorSteps(page) {
	return page.$$eval(".inspector .row", (rows) => rows.map((r) => r.dataset.step));
}

/** The steps a paying checkout reports, with one methodchange/update pair per card tapped. */
function payingSteps(taps, browserAuth = false) {
	return [
		"pr.created",
		"sheet.opened",
		...taps.flatMap(() => ["methodchange", "update"]),
		...(browserAuth ? ["ua.authenticated"] : []),
		"authorize",
		"sign",
		"signed",
		"respond",
		"validated",
		"invoke",
		"wallet.verified",
		...(browserAuth ? ["wallet.attestation"] : []),
		"wallet.approved",
		"wallet.presented",
		"wallet.response",
		"accept",
		"complete",
		"server.verified",
		"server.result",
		"completed",
	];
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

/** The title refreshes the page, keeping the scenario and lab controls. */
async function home(page) {
	const fail = (message) => problems.push(`case home: ${message}`);
	const url = new URL(labUrl);
	url.searchParams.set("scenario", "3");
	await page.goto(url.href, { waitUntil: "networkidle0" });
	await page.waitForSelector(".panel .home");
	const title = await page.$eval(".panel .home", (el) => el.textContent);
	if (title !== "DCPM Lab" || (await page.title()) !== "DCPM Lab") fail(`title is "${title}" / "${await page.title()}"`);
	await page.evaluate(() => (window.stale = true));
	await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0" }), page.click(".panel .home")]);
	if (await page.evaluate(() => window.stale)) fail("the page did not reload");
	if (new URL(page.url()).searchParams.get("scenario") !== "3") fail(`reloaded as ${page.url()}`);
	console.log(`Case home: ${title} reloads ${new URL(page.url()).search}`);
}

async function run(id, page) {
	if (id === "home") return home(page);
	const scenario = CASES[id];
	const fail = (message) => problems.push(`case ${id}: ${message}`);
	let step = 0;
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: `${shots}/s${id}-${String(++step).padStart(2, "0")}-${name}.png` });
	};

	const url = new URL(labUrl);
	url.searchParams.set("scenario", scenario.scenario);
	url.searchParams.set("auth", scenario.auth ?? "wallet");
	url.searchParams.set("fault", scenario.fault ?? "none");
	await page.goto(url.href, { waitUntil: "networkidle0" });
	const phone = await frameAt(page, (u) => u.hostname.startsWith("browser.") && u.pathname === "/");
	const shop = await frameAt(page, (u) => u.hostname.startsWith("shop."));
	const buyButton = scenario.button ? `#buttons button[data-offer="${scenario.button}"]` : "#buttons button";
	await shop.waitForSelector(buyButton);
	await shot("shop");
	await shop.click(buyButton);

	await phone.waitForSelector(".sheet");
	await settled(phone);
	const listed = await phone.$$eval(".sheet [data-instrument]", (rows) => rows.map((r) => r.dataset.instrument));
	if (listed.length !== scenario.listed) fail(`sheet lists ${listed.length} cards, expected ${scenario.listed}`);
	await shot("sheet-open");
	// One instrument is shown as it is, with nothing to choose.
	const radios = (await phone.$$("input[name=instrument]")).length;
	if (radios !== (scenario.listed > 1 ? scenario.listed : 0)) fail(`${radios} radio buttons for ${scenario.listed} instruments`);
	if (scenario.listed === 1) await phone.waitForSelector('[data-key="pay"]:not([disabled])');

	if (scenario.taps.length === 0) {
		if (scenario.listed === 0) {
			if (!(await phone.$(".empty"))) fail("the empty sheet is not shown");
			// Spec: with no matching instrument, "the user can only cancel".
			if (await phone.$('[data-key="pay"]')) fail("the empty sheet offers Pay");
		}
		await phone.click('[data-key="cancel"]');
		await shop.waitForFunction(() => document.getElementById("result")?.textContent?.length > 0, { timeout: 10_000 });
		const result = await shop.$eval("#result", (el) => el.textContent);
		const log = await merchantConsole(shop);
		console.log(`Case ${id}: ${result} (${log.map((e) => e.title).join(" -> ")})`);
		if (result !== "Checkout cancelled.") fail(`unexpected result: ${result}`);
		if (!log.some((e) => e.title === "show() rejected: AbortError")) fail("show() did not reject with AbortError");
		cancelled[id] = log;
		const steps = await inspectorSteps(page);
		const selection = scenario.listed === 1 ? "methodchange,update," : "";
		if (steps.join() !== `pr.created,sheet.opened,${selection}rejected`) fail(`inspector shows ${steps.join(" -> ")}`);
		return;
	}

	for (const card of scenario.listed > 1 ? scenario.taps : []) {
		await phone.click(`label.instrument[data-instrument="instrument-${card.wallet}-${card.id}"]`);
		await phone.waitForSelector('[data-key="pay"]:not([disabled])');
	}
	await shot("card-selected");
	await phone.click('[data-key="pay"]');
	if (scenario.after) return afterPay(id, scenario, page, phone, shop, fail, shot);

	if (scenario.auth === "browser") {
		// The browser's own fingerprint prompt, at Pay.
		await phone.waitForSelector(".biometric .fingerprint");
		await settled(phone);
		await shot("browser-fingerprint");
		await phone.click(".biometric .fingerprint");
	}

	const paying = scenario.taps.at(-1);
	const wallet = await frameAt(page, (u) => u.pathname.startsWith("/present/"));
	if (!new URL(wallet.url()).hostname.startsWith(`${paying.wallet}.`)) fail(`the request went to ${wallet.url()}, expected ${paying.wallet}`);
	await wallet.waitForSelector('[data-action="confirm"]', { timeout: 15_000 });
	await settled(wallet);
	await shot("wallet-approval");
	if (scenario.auth === "browser") {
		// The wallet verified the browser's attestation: it shows so, and asks for no fingerprint.
		if (!(await wallet.$(".verified-by"))) fail("the wallet does not say the browser verified the user");
		await wallet.click('[data-action="confirm"]');
	} else {
		await wallet.click('[data-action="confirm"]');
		await wallet.waitForSelector(".fingerprint");
		await settled(wallet);
		await shot("wallet-fingerprint");
		await wallet.click(".fingerprint");
	}

	await shop.waitForFunction(() => document.getElementById("result")?.textContent?.length > 0, { timeout: 20_000 });
	await new Promise((r) => setTimeout(r, 1500));
	await shot("result");
	const result = await shop.$eval("#result", (el) => el.textContent);
	const log = await merchantConsole(shop);
	console.log(`Case ${id}: ${result} (${log.map((e) => e.title).join(" -> ")})`);
	if (!result?.startsWith("Paid")) fail(`unexpected result: ${result}`);

	// Each selection gets a fresh handle, the query id it matched and coarse metadata; the total follows the last one.
	const changes = log.filter((e) => e.title === "paymentmethodchange").map((e) => e.detail);
	const handles = new Set(changes.map((c) => c.instrumentHandle));
	if (changes.length !== scenario.taps.length || handles.size !== changes.length) fail(`expected ${scenario.taps.length} selections with distinct handles`);
	changes.forEach((c, i) => {
		const tapped = scenario.taps[i];
		if (c.type !== QUERY_ID[tapped.kind]) fail(`paymentmethodchange type ${c.type} for a ${tapped.kind}`);
		if (!same(c.metadata, expectedMetadata(tapped))) fail(`paymentmethodchange metadata ${JSON.stringify(c.metadata)} for ${tapped.id}`);
	});
	const total = scenario.total ?? "22.50";
	const authorized = log.find((e) => e.title === "paymentauthorize")?.detail?.total;
	if (authorized?.value !== total) fail(`authorized total ${JSON.stringify(authorized)}, expected ${total}`);
	if (result !== `Paid $${total}. Thank you!`) fail(`result "${result}", expected Paid $${total}`);

	// The shop server's verdict on the SD-JWT VC presentation.
	const outcome = log.find((e) => e.title === "server: /api/complete")?.detail ?? {};
	const failedChecks = Object.entries(outcome.checks ?? {})
		.filter(([, ok]) => !ok)
		.map(([name]) => name);
	const disclosed = outcome.disclosed ?? {};
	if (outcome.status !== "paid" || failedChecks.length) fail(`verification failed: [${failedChecks.join(", ")}]`);
	if (!same(disclosed, expectedDisclosed(paying))) fail(`disclosed ${JSON.stringify(disclosed)}`);
	if (outcome.amount?.value !== total || outcome.paidWith !== QUERY_ID[paying.kind]) fail(`server says paid ${JSON.stringify(outcome.amount)} with ${outcome.paidWith}`);

	// The inspector: every step, in order, filed under the right lanes.
	await page.waitForFunction(() => document.querySelector('.inspector .row[data-step="completed"]'), { timeout: 5_000 }).catch(() => {});
	const steps = await inspectorSteps(page);
	const expected = payingSteps(scenario.taps, scenario.auth === "browser");
	if (steps.join() !== expected.join()) fail(`inspector shows ${steps.join(" -> ")}\n  expected ${expected.join(" -> ")}`);
	const walletLane = await page.$eval('.inspector [data-lane="wallet"]', (el) => el.textContent);
	const walletName = paying.wallet === "yellow-wallet" ? "Yellow Wallet" : "Orange Wallet";
	if (walletLane !== walletName) fail(`inspector's wallet lane is "${walletLane}", expected ${walletName}`);
	await page.click('.inspector .row[data-step="server.verified"]');
	const verifiedDetails = await page.$eval(".inspector .details", (el) => el.textContent);
	if (Object.entries(expectedDisclosed(paying)).some(([k, v]) => !verifiedDetails.includes(`${k}: ${v}`)) || !verifiedDetails.includes("Key binding JWT")) {
		fail("inspector does not show the server's decoded presentation");
	}
	await page.click('.inspector .row[data-step="wallet.presented"]');
	if (!(await page.$eval(".inspector .details", (el) => el.textContent)).includes(`Claims kept back: ${keptBack(paying)}`)) fail("inspector does not show the claims kept back");
	await shot("inspector");

	// A page can only report its own lanes: the shop cannot speak for the wallet or the browser.
	if (id === "1") {
		const before = (await inspectorSteps(page)).length;
		await shop.evaluate(() => {
			const lab = location.origin.replace("//shop.", "//");
			window.top.postMessage({ type: "dcpm:trace", step: "wallet.presented", data: { presentation: "forged" } }, lab);
			window.top.postMessage({ type: "dcpm:trace", step: "sheet.opened", data: {} }, lab);
		});
		await new Promise((r) => setTimeout(r, 500));
		if ((await inspectorSteps(page)).length !== before) fail("the inspector filed steps the shop reported for another party");
	}
}

/** What follows Pay under a fault, or when the user cancels in the wallet. */
async function afterPay(id, scenario, page, phone, shop, fail, shot) {
	const sheetMessage = () => phone.$eval(".sheet .status", (el) => el.textContent);
	const waitForMessage = async (text, timeout) => {
		await phone.waitForFunction((t) => document.querySelector(".sheet .status")?.textContent?.includes(t), { timeout }, text);
		await shot("sheet-message");
	};
	let expected = AFTER_PAY[scenario.after];

	if (scenario.after === "declined") {
		// Spec: decline() shows the merchant's reason and returns the sheet to ready.
		await waitForMessage("Unable to process payment. Please try again.", 10_000);
	} else if (scenario.after === "timeout") {
		// The browser's 30-second authorization timeout.
		await waitForMessage("took too long", 40_000);
	} else if (scenario.after === "wallet-cancel") {
		const wallet = await frameAt(page, (u) => u.pathname.startsWith("/present/"));
		await wallet.waitForSelector('[data-action="cancel"]', { timeout: 15_000 });
		await settled(wallet);
		await wallet.click('[data-action="cancel"]');
		await waitForMessage("Payment cancelled in Yellow Wallet", 10_000);
		const walletAnswer = scenario.fault === "access-denied" ? "wallet.response" : "wallet.cancelled";
		expected = ["authorize", "sign", "signed", "respond", "validated", "invoke", "wallet.verified", walletAnswer, "returned", "rejected"];
	}

	if (scenario.after === "security-error") {
		// Spec: a signed amount that differs from the total closes the sheet with a SecurityError; no wallet is called.
		await shop.waitForFunction(() => document.getElementById("result")?.textContent?.length > 0, { timeout: 15_000 });
		if (page.frames().some((f) => URL.parse(f.url())?.pathname.startsWith("/present/"))) fail("a wallet was called");
	} else {
		if (!(await phone.$('[data-key="pay"]:not([disabled])'))) fail(`Pay is not enabled again after "${await sheetMessage()}"`);
		await phone.click('[data-key="cancel"]');
		await shop.waitForFunction(() => document.getElementById("result")?.textContent?.length > 0, { timeout: 10_000 });
	}

	const result = await shop.$eval("#result", (el) => el.textContent);
	const log = await merchantConsole(shop);
	console.log(`Case ${id}: ${result} (${log.map((e) => e.title).join(" -> ")})`);
	const wanted = scenario.after === "security-error" ? "Payment failed (SecurityError)." : "Checkout cancelled.";
	if (result !== wanted) fail(`unexpected result: ${result}, expected ${wanted}`);
	cancelled[id] = log;

	await page.waitForFunction(() => document.querySelector('.inspector .row[data-step="rejected"]'), { timeout: 5_000 }).catch(() => {});
	const steps = await inspectorSteps(page);
	const all = ["pr.created", "sheet.opened", "methodchange", "update", ...expected];
	if (steps.join() !== all.join()) fail(`inspector shows ${steps.join(" -> ")}\n  expected ${all.join(" -> ")}`);
	await shot("inspector");
}

/** The merchant console with what is fresh per checkout (handle, signed request) masked, to compare two checkouts. */
const comparable = (log) => JSON.stringify(log, (k, v) => (k === "instrumentHandle" || k === "request" ? `<${k}>` : v));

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
				// A frame can detach while we read it (the sheet closes); puppeteer then throws synchronously.
				let text = "";
				try {
					text = await frame.evaluate(() => document.body?.innerText ?? "");
				} catch {
					text = "(detached)";
				}
				problems.push(`  frame ${frame.url()}: ${text.replace(/\s+/g, " ").trim().slice(0, 300)}`);
			}
		}
	}
	// Spec failure table: "no instrument matches and the user cancels the empty
	// sheet" and "the user cancels" are indistinguishable to the merchant.
	if (cancelled["4"] && cancelled["2c"] && JSON.stringify(cancelled["4"]) !== JSON.stringify(cancelled["2c"])) {
		problems.push(`the merchant can tell "no card" from "cancelled":\n${JSON.stringify(cancelled["4"])}\n${JSON.stringify(cancelled["2c"])}`);
	}
	// Spec: a cancelled wallet ceremony and an OpenID4VP access_denied answer look the same to the merchant.
	if (cancelled["wallet-cancel"] && cancelled["access-denied"] && comparable(cancelled["wallet-cancel"]) !== comparable(cancelled["access-denied"])) {
		problems.push(`the merchant can tell a wallet cancel from access_denied:\n${comparable(cancelled["wallet-cancel"])}\n${comparable(cancelled["access-denied"])}`);
	}
} finally {
	await browser.close();
}

if (problems.length) {
	console.error(problems.join("\n"));
	process.exit(1);
}
console.log("OK");
