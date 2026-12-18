// The lab stage: the emulated phone's hardware around the browser stand-in,
// with the platform and scenario choice. On a narrow screen (a real phone) the
// hardware and emulated system bars are dropped and the screen fills the window.
import { PHONE_VIEWPORT, PLATFORMS, platformFrom, type Platform } from "../../shared/platforms.ts";
import type { SetCards, SyncReply } from "../../shared/protocol.ts";
import { AUTH_MODES, authModeFrom, FAULTS, faultFrom, SHOP_CHECKOUT_PARAM, SHOP_FAULT_PARAM, type AuthMode, type Fault } from "../../shared/lab-controls.ts";
import { originFor, type Site } from "../../shared/sites.ts";
import { ACCOUNT_TYPE_NAMES, DEFAULT_SCENARIO, FUNDING_TYPE_NAMES, SCENARIOS, scenarioFrom, WALLET_SITES, WALLETS, type Instrument, type ScenarioId, type WalletSite } from "../../shared/wallets.ts";
import { startInspector } from "./inspector.ts";
import "./stage.css";

const BEZEL = 12;
const narrow = matchMedia("(max-width: 600px)");
const wrap = document.querySelector<HTMLElement>(".device-wrap")!;
const device = document.querySelector<HTMLElement>(".device")!;
const screen = document.querySelector<HTMLIFrameElement>(".screen")!;
const choices = document.querySelector<HTMLElement>(".platforms")!;

for (const a of document.querySelectorAll<HTMLAnchorElement>("a[data-site]")) {
	a.href = `${originFor(a.dataset.site as Site, location.origin)}/`;
	a.target = "_blank";
}

const SCENARIO_KEY = "dcpm-lab:scenario";
const SYNC_TIMEOUT_MS = 15_000;
const scenarioChoices = document.querySelector<HTMLElement>(".scenarios")!;
const scenarioInfo = document.querySelector<HTMLElement>(".scenario-info")!;
const preparing = document.querySelector<HTMLElement>(".preparing")!;
const syncFrames = document.querySelector<HTMLElement>(".sync-frames")!;
const inspector = startInspector(document.querySelector<HTMLElement>(".inspector")!);

const AUTH_KEY = "dcpm-lab:auth";
const FAULT_KEY = "dcpm-lab:fault";
const authChoices = document.querySelector<HTMLElement>(".auth-modes")!;
const faultChoice = document.querySelector<HTMLSelectElement>(".faults")!;
const query = new URLSearchParams(location.search);

let platform = platformFrom(query.get("platform"));
let scenario: ScenarioId = scenarioFrom(query.get("scenario")) ?? scenarioFrom(localStorage.getItem(SCENARIO_KEY)) ?? DEFAULT_SCENARIO;
let auth: AuthMode = authModeFrom(query.get("auth")) ?? authModeFrom(localStorage.getItem(AUTH_KEY)) ?? "wallet";
let fault: Fault = faultFrom(query.get("fault")) ?? faultFrom(localStorage.getItem(FAULT_KEY)) ?? "none";
/** Faults the shop plays out; access-denied is the wallets'. */
const SHOP_FAULTS: Fault[] = ["decline", "timeout", "amount"];

function load(): void {
	const url = new URL("/", originFor("browser", location.origin));
	url.searchParams.set("platform", platform);
	if (narrow.matches) url.searchParams.set("bars", "0");
	if (auth === "browser") url.searchParams.set("auth", auth);
	// Pass the shop's URL on, so a link into the stage can open another page in the tab.
	const shopOrigin = originFor("shop", location.origin);
	const tab = new URL(new URLSearchParams(location.search).get("url") ?? "/", shopOrigin);
	if (tab.origin === shopOrigin && SCENARIOS[scenario].checkout !== "card") tab.searchParams.set(SHOP_CHECKOUT_PARAM, SCENARIOS[scenario].checkout);
	if (tab.origin === shopOrigin && SHOP_FAULTS.includes(fault)) tab.searchParams.set(SHOP_FAULT_PARAM, fault);
	if (tab.href !== `${shopOrigin}/`) url.searchParams.set("url", tab.href);
	inspector.clear();
	screen.src = url.href;
	device.dataset.platform = platform;
	for (const button of choices.querySelectorAll<HTMLButtonElement>("button")) {
		button.setAttribute("aria-checked", String(button.value === platform));
	}
}

function setParam(name: string, value: string): void {
	const url = new URL(location.href);
	url.searchParams.set(name, value);
	history.replaceState(null, "", url);
}

function choose(next: Platform): void {
	if (next === platform) return;
	platform = next;
	setParam("platform", platform);
	load();
}

/** Tells one wallet which instruments it holds; the wallet then syncs its records to the browser. */
function setInstruments(wallet: WalletSite, instrumentIds: string[]): Promise<void> {
	const walletOrigin = originFor(wallet, location.origin);
	const frame = document.createElement("iframe");
	frame.src = `${walletOrigin}/sync/`;
	return new Promise<void>((resolve, reject) => {
		const timer = setTimeout(() => {
			frame.remove();
			reject(new Error(`${WALLETS[wallet].name} did not answer.`));
		}, SYNC_TIMEOUT_MS);
		frame.addEventListener(
			"load",
			() => {
				const channel = new MessageChannel();
				channel.port1.onmessage = (e: MessageEvent<SyncReply>) => {
					clearTimeout(timer);
					channel.port1.close();
					frame.remove();
					if (e.data.ok) resolve();
					else reject(new Error(e.data.error));
				};
				const message: SetCards = { type: "dcpm:set-cards", instrumentIds, cancelReply: fault === "access-denied" ? "access_denied" : "cancelled" };
				frame.contentWindow!.postMessage(message, walletOrigin, [channel.port2]);
			},
			{ once: true },
		);
		syncFrames.append(frame);
	});
}

const shortName = (i: Instrument) =>
	i.kind === "card" ? `${i.bank} ${FUNDING_TYPE_NAMES[i.fundingType].toLowerCase()} card ${i.last4}` : `${i.bank} ${ACCOUNT_TYPE_NAMES[i.accountType].toLowerCase()} account ${i.last4}`;

function describeScenario(): void {
	const s = SCENARIOS[scenario];
	const holdings = WALLET_SITES.map((w) => {
		const held = s.instruments[w].map(shortName).join(", ");
		return `<li><strong>${WALLETS[w].name}:</strong> ${held || "no cards"}</li>`;
	}).join("");
	scenarioInfo.innerHTML = `<p>${s.shows}</p><ul class="holdings">${holdings}</ul>`;
	for (const button of scenarioChoices.querySelectorAll<HTMLButtonElement>("button")) {
		button.setAttribute("aria-checked", String(button.value === scenario));
	}
	for (const button of authChoices.querySelectorAll<HTMLButtonElement>("button")) {
		button.setAttribute("aria-checked", String(button.value === auth));
	}
	document.querySelector(".auth-info")!.textContent = AUTH_MODES[auth].detail;
	faultChoice.value = fault;
	document.querySelector(".fault-info")!.textContent = FAULTS[fault].detail;
}

const controls = () => [...scenarioChoices.querySelectorAll("button"), ...authChoices.querySelectorAll("button"), faultChoice];

/** Sets up the scenario and lab controls in every wallet, then reloads the phone so checkout starts fresh. */
async function applyScenario(): Promise<void> {
	describeScenario();
	preparing.hidden = false;
	preparing.textContent = "Setting up the scenario…";
	controls().forEach((c) => (c.disabled = true));
	try {
		const held = SCENARIOS[scenario].instruments;
		await Promise.all(WALLET_SITES.map((w) => setInstruments(w, held[w].map((i) => i.id))));
		localStorage.setItem(SCENARIO_KEY, scenario);
		localStorage.setItem(AUTH_KEY, auth);
		localStorage.setItem(FAULT_KEY, fault);
		preparing.hidden = true;
		load();
	} catch (e) {
		preparing.textContent = `Could not set up the scenario: ${(e as Error).message}`;
	} finally {
		controls().forEach((c) => (c.disabled = false));
	}
}

for (const s of Object.values(SCENARIOS)) {
	const button = document.createElement("button");
	button.type = "button";
	button.role = "radio";
	button.value = s.id;
	button.innerHTML = `<span class="number">${s.id}</span><span>${s.title}</span>`;
	button.addEventListener("click", () => {
		if (s.id === scenario) return;
		scenario = s.id;
		setParam("scenario", scenario);
		void applyScenario();
	});
	scenarioChoices.append(button);
}

// The title goes home and starts over: the remembered scenario and lab controls
// are forgotten, so the stage loads with the defaults, sets up the wallets
// again and opens a fresh phone with an empty inspector.
document.querySelector(".home")!.addEventListener("click", () => {
	for (const key of [SCENARIO_KEY, AUTH_KEY, FAULT_KEY]) localStorage.removeItem(key);
});

for (const [id, mode] of Object.entries(AUTH_MODES) as [AuthMode, (typeof AUTH_MODES)[AuthMode]][]) {
	const button = document.createElement("button");
	button.type = "button";
	button.role = "radio";
	button.value = id;
	button.innerHTML = `<span>${mode.title}</span>${mode.note ? `<span class="muted">${mode.note}</span>` : ""}`;
	button.addEventListener("click", () => {
		if (id === auth) return;
		auth = id;
		setParam("auth", auth);
		void applyScenario();
	});
	authChoices.append(button);
}

for (const [id, f] of Object.entries(FAULTS) as [Fault, (typeof FAULTS)[Fault]][]) {
	faultChoice.append(new Option(f.title, id));
}
faultChoice.addEventListener("change", () => {
	fault = faultFrom(faultChoice.value) ?? "none";
	setParam("fault", fault);
	void applyScenario();
});

for (const info of Object.values(PLATFORMS)) {
	const button = document.createElement("button");
	button.type = "button";
	button.role = "radio";
	button.value = info.id;
	button.dataset.platform = info.id;
	button.innerHTML = `<span>${info.os}</span><span class="muted">${info.browser}${info.available ? "" : " · planned"}</span>`;
	button.addEventListener("click", () => choose(info.id));
	choices.append(button);
}

/** Scales the phone to fit the window; the screen keeps its CSS viewport. */
function fit(): void {
	if (narrow.matches) {
		wrap.style.removeProperty("--scale");
		return;
	}
	const width = PHONE_VIEWPORT.width + 2 * BEZEL;
	const height = PHONE_VIEWPORT.height + 2 * BEZEL;
	// Room left beside the panel (300px), the inspector (440px, or below the phone on a smaller window) and the gaps.
	const beside = innerWidth >= 1150 ? 300 + 440 + 2 * 32 + 48 : 300 + 40 + 48;
	const scale = Math.min(1, (innerHeight - 32) / height, (innerWidth - beside) / width);
	wrap.style.setProperty("--scale", String(Math.max(0.5, scale)));
}

wrap.style.setProperty("--screen-w", `${PHONE_VIEWPORT.width}px`);
wrap.style.setProperty("--screen-h", `${PHONE_VIEWPORT.height}px`);
wrap.style.setProperty("--bezel", `${BEZEL}px`);
addEventListener("resize", fit);
narrow.addEventListener("change", () => {
	fit();
	load();
});
fit();
void applyScenario();
