// A generic iPhone with a Safari-style browser: status bar around a Dynamic
// Island, the address bar in a toolbar at the bottom, home indicator. No
// product logos (DESIGN.md, "Phone emulation").
import "./ios.css";
import { publicOrigin } from "../../../shared/sites.ts";
import type { PhoneScreen } from "./screen.ts";

const ICONS = {
	signal: `<svg viewBox="0 0 24 24"><path fill="currentColor" d="M2 16h3v5H2zM8 12h3v9H8zM14 8h3v13h-3zM20 3h3v18h-3z"/></svg>`,
	wifi: `<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 20.5 8.5 17a5 5 0 0 1 7 0zM5.6 14.1a9 9 0 0 1 12.8 0l2.3-2.3a12.3 12.3 0 0 0-17.4 0zM.8 9.3a16 16 0 0 1 22.4 0l1-1a17.5 17.5 0 0 0-24.4 0z"/></svg>`,
	battery: `<svg viewBox="0 0 30 24"><rect x="1" y="6" width="25" height="12" rx="3.5" fill="none" stroke="currentColor" stroke-opacity="0.4" stroke-width="1.4"/><rect x="3" y="8" width="21" height="8" rx="2" fill="currentColor"/><path fill="currentColor" fill-opacity="0.4" d="M28 10v4a2.3 2.3 0 0 0 0-4z"/></svg>`,
	back: `<svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="m14.5 5-7 7 7 7"/></svg>`,
	lock: `<svg viewBox="0 0 24 24"><path fill="currentColor" d="M7 10V8a5 5 0 0 1 10 0v2h.5A1.5 1.5 0 0 1 19 11.5v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 18.500v-7A1.500 1.500 0 0 1 6.500 10zm2 0h6V8a3 3 0 0 0-6 0z"/></svg>`,
	more: `<svg viewBox="0 0 24 24"><g fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></g></svg>`,
};

function clock(): string {
	return new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]M$/i, "");
}

export function renderIos(root: HTMLElement, options: { url: URL; showBars: boolean }): PhoneScreen {
	root.className = `ios-screen${options.showBars ? "" : " no-bars"}`;
	root.innerHTML = `
		<div class="status-bar" aria-hidden="true">
			<span class="time"></span><span class="island"></span>
			<span class="status-icons">${ICONS.signal}${ICONS.wifi}${ICONS.battery}</span>
		</div>
		<iframe class="tab" title="Web page"></iframe>
		<div class="toolbar" role="toolbar" aria-label="Browser toolbar">
			<button class="tool" aria-label="Back" tabindex="-1" disabled>${ICONS.back}</button>
			<div class="address"><span class="site-info" aria-label="Connection is secure">${ICONS.lock}</span><span class="host"></span></div>
			<button class="tool" aria-label="More options" tabindex="-1">${ICONS.more}</button>
		</div>
		<div class="sheet-layer"></div>
		<div class="system-layer"></div>
		<div class="home-indicator" aria-hidden="true"></div>`;

	const time = root.querySelector<HTMLElement>(".time")!;
	time.textContent = clock();
	setInterval(() => (time.textContent = clock()), 15_000);
	root.querySelector(".host")!.textContent = new URL(publicOrigin(options.url.origin)).host;

	const tab = root.querySelector<HTMLIFrameElement>(".tab")!;
	tab.src = options.url.href;
	return { tab, sheetLayer: root.querySelector(".sheet-layer")!, systemLayer: root.querySelector(".system-layer")! };
}
