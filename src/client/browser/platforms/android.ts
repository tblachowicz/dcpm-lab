// A generic Android phone with a Chrome-style browser: status bar with a
// punch-hole camera, toolbar with the site's host, gesture navigation bar.
// No product logos (DESIGN.md, "Phone emulation").
import "@fontsource-variable/roboto";
import "./android.css";
import { publicOrigin } from "../../../shared/sites.ts";
import type { PhoneScreen } from "./screen.ts";

const ICONS = {
	signal: `<svg viewBox="0 0 24 24"><path fill="currentColor" d="M2 22 22 2v20z"/></svg>`,
	wifi: `<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 21 1 9.5a15.5 15.5 0 0 1 22 0z"/></svg>`,
	battery: `<svg viewBox="0 0 24 24"><path fill="currentColor" d="M9 2h6v2h2a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h2z"/></svg>`,
	home: `<svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M4 10.5 12 4l8 6.5V20h-5v-6H9v6H4z"/></svg>`,
	tune: `<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 8h9M17 8h3M4 16h3M11 16h9"/><circle cx="15" cy="8" r="2"/><circle cx="9" cy="16" r="2"/></g></svg>`,
	more: `<svg viewBox="0 0 24 24"><g fill="currentColor"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></g></svg>`,
};

function clock(): string {
	return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function renderAndroid(root: HTMLElement, options: { url: URL; showBars: boolean }): PhoneScreen {
	root.className = `android-screen${options.showBars ? "" : " no-bars"}`;
	root.innerHTML = `
		<div class="status-bar" aria-hidden="true">
			<span class="time"></span><span class="camera"></span>
			<span class="status-icons">${ICONS.signal}${ICONS.wifi}${ICONS.battery}</span>
		</div>
		<div class="toolbar" role="toolbar" aria-label="Browser toolbar">
			<button class="tool" aria-label="Home" tabindex="-1">${ICONS.home}</button>
			<div class="omnibox"><span class="site-info" aria-label="Connection is secure">${ICONS.tune}</span><span class="host"></span></div>
			<button class="tool tabs" aria-label="1 open tab" tabindex="-1"><span>1</span></button>
			<button class="tool" aria-label="More options" tabindex="-1">${ICONS.more}</button>
		</div>
		<iframe class="tab" title="Web page"></iframe>
		<div class="sheet-layer"></div>
		<div class="system-layer"></div>
		<div class="nav-bar" aria-hidden="true"><span class="pill"></span></div>`;

	const time = root.querySelector<HTMLElement>(".time")!;
	time.textContent = clock();
	setInterval(() => (time.textContent = clock()), 15_000);
	root.querySelector(".host")!.textContent = new URL(publicOrigin(options.url.origin)).host;

	const tab = root.querySelector<HTMLIFrameElement>(".tab")!;
	tab.src = options.url.href;
	return { tab, sheetLayer: root.querySelector(".sheet-layer")!, systemLayer: root.querySelector(".system-layer")! };
}
