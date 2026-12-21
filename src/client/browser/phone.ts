// The emulated phone's screen, drawn by the browser stand-in: system bars,
// the browser's toolbar, the tab with the page, and layers over the tab for
// the payment sheet and over the whole screen for the wallet's prompt.
//
//   ?platform=android|ios   which phone to draw (iOS is a placeholder)
//   ?url=<lab page>         the page in the tab (default: the shop)
//   ?bars=0                 omit the emulated status and navigation bars (real phones)
import { platformFrom } from "../../shared/platforms.ts";
import { originFor, siteForHost } from "../../shared/sites.ts";
import { startSheet } from "./sheet.ts";

const params = new URLSearchParams(location.search);
const platform = platformFrom(params.get("platform"));
const showBars = params.get("bars") !== "0";
const phone = document.getElementById("phone")!;
document.documentElement.dataset.platform = platform;

/** Only lab pages may be loaded in the tab. */
function tabUrl(): URL {
	const fallback = new URL("/", originFor("shop", location.origin));
	try {
		const url = new URL(params.get("url") ?? "", location.origin);
		const site = siteForHost(url.hostname);
		if (site && site !== "browser" && url.origin === originFor(site, location.origin)) return url;
	} catch {
		// Use the fallback.
	}
	return fallback;
}

// Each platform's module brings its own look, so only the one in use is loaded.
// Keep the imports in separate functions: written as one conditional
// expression, the production build preloads the first one's CSS for both.
const RENDERERS = {
	android: async () => (await import("./platforms/android.ts")).renderAndroid,
	ios: async () => (await import("./platforms/ios.ts")).renderIos,
};

void RENDERERS[platform]().then((renderScreen) => {
	const url = tabUrl();
	const screen = renderScreen(phone, { url, showBars });
	startSheet({
		platform,
		root: screen.sheetLayer,
		systemLayer: screen.systemLayer,
		fromTab: (event) => event.source === screen.tab.contentWindow && event.origin === url.origin,
	});
});
