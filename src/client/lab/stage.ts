// The lab stage: the emulated phone's hardware around the browser stand-in,
// with the platform choice. On a narrow screen (a real phone) the hardware and
// emulated system bars are dropped and the screen fills the window.
import { PHONE_VIEWPORT, PLATFORMS, platformFrom, type Platform } from "../../shared/platforms.ts";
import { originFor, type Site } from "../../shared/sites.ts";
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

let platform = platformFrom(new URLSearchParams(location.search).get("platform"));

function load(): void {
	const url = new URL("/", originFor("browser", location.origin));
	url.searchParams.set("platform", platform);
	if (narrow.matches) url.searchParams.set("bars", "0");
	// Pass the shop's URL on, so a link into the stage can open another page in the tab.
	const tab = new URLSearchParams(location.search).get("url");
	if (tab) url.searchParams.set("url", tab);
	screen.src = url.href;
	device.dataset.platform = platform;
	for (const button of choices.querySelectorAll<HTMLButtonElement>("button")) {
		button.setAttribute("aria-checked", String(button.value === platform));
	}
}

function choose(next: Platform): void {
	if (next === platform) return;
	platform = next;
	const url = new URL(location.href);
	url.searchParams.set("platform", platform);
	history.replaceState(null, "", url);
	load();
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
	const scale = Math.min(1, (innerHeight - 32) / height, (innerWidth - 360) / width);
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
load();
