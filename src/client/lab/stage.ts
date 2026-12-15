// The lab stage: the emulated phone's hardware around the browser stand-in,
// with the platform and scenario choice. On a narrow screen (a real phone) the
// hardware and emulated system bars are dropped and the screen fills the window.
import { PHONE_VIEWPORT, PLATFORMS, platformFrom, type Platform } from "../../shared/platforms.ts";
import type { SetCards, SyncReply } from "../../shared/protocol.ts";
import { originFor, type Site } from "../../shared/sites.ts";
import { DEFAULT_SCENARIO, NETWORK_NAMES, SCENARIOS, scenarioFrom, WALLET_SITES, WALLETS, type ScenarioId, type WalletSite } from "../../shared/wallets.ts";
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

let platform = platformFrom(new URLSearchParams(location.search).get("platform"));
let scenario: ScenarioId = scenarioFrom(new URLSearchParams(location.search).get("scenario")) ?? scenarioFrom(localStorage.getItem(SCENARIO_KEY)) ?? DEFAULT_SCENARIO;

function load(): void {
	const url = new URL("/", originFor("browser", location.origin));
	url.searchParams.set("platform", platform);
	if (narrow.matches) url.searchParams.set("bars", "0");
	// Pass the shop's URL on, so a link into the stage can open another page in the tab.
	const tab = new URLSearchParams(location.search).get("url");
	if (tab) url.searchParams.set("url", tab);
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

/** Tells one wallet which cards it holds; the wallet then syncs its records to the browser. */
function setCards(wallet: WalletSite, cardIds: string[]): Promise<void> {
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
				const message: SetCards = { type: "dcpm:set-cards", cardIds };
				frame.contentWindow!.postMessage(message, walletOrigin, [channel.port2]);
			},
			{ once: true },
		);
		syncFrames.append(frame);
	});
}

function describeScenario(): void {
	const s = SCENARIOS[scenario];
	const holdings = WALLET_SITES.map((w) => {
		const cards = s.cards[w].map((c) => `${NETWORK_NAMES[c.network]} ${c.last4}`).join(", ");
		return `<li><strong>${WALLETS[w].name}:</strong> ${cards || "no cards"}</li>`;
	}).join("");
	scenarioInfo.innerHTML = `<p>${s.shows}</p><ul class="holdings">${holdings}</ul>`;
	for (const button of scenarioChoices.querySelectorAll<HTMLButtonElement>("button")) {
		button.setAttribute("aria-checked", String(button.value === scenario));
	}
}

/** Sets up the scenario in every wallet, then reloads the phone so checkout starts fresh. */
async function applyScenario(): Promise<void> {
	describeScenario();
	preparing.hidden = false;
	preparing.textContent = "Setting up the scenario…";
	scenarioChoices.querySelectorAll("button").forEach((b) => (b.disabled = true));
	try {
		const cards = SCENARIOS[scenario].cards;
		await Promise.all(WALLET_SITES.map((w) => setCards(w, cards[w].map((c) => c.id))));
		localStorage.setItem(SCENARIO_KEY, scenario);
		preparing.hidden = true;
		load();
	} catch (e) {
		preparing.textContent = `Could not set up the scenario: ${(e as Error).message}`;
	} finally {
		scenarioChoices.querySelectorAll("button").forEach((b) => (b.disabled = false));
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
