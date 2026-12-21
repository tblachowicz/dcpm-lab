import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";
import { handle, type Deps } from "../src/worker/index.ts";
import { originFor, siteForHost } from "../src/shared/sites.ts";

describe("siteForHost", () => {
	it.each([
		["dcpm-lab.loft70.net", "lab"],
		["shop.dcpm-lab.loft70.net", "shop"],
		["browser.dcpm-lab.loft70.net", "browser"],
		["yellow-wallet.dcpm-lab.loft70.net", "yellow-wallet"],
		["orange-wallet.dcpm-lab.loft70.net", "orange-wallet"],
		["blue-bank.dcpm-lab.loft70.net", "blue-bank"],
		["purple-bank.dcpm-lab.loft70.net", "purple-bank"],
		["SHOP.dcpm-lab.localhost", "shop"],
		["dcpm-lab.localhost", "lab"],
	])("maps %s to %s", (host, site) => {
		expect(siteForHost(host)).toBe(site);
	});

	it.each(["lab.dcpm-lab.loft70.net", "evil.dcpm-lab.loft70.net", "a.shop.dcpm-lab.loft70.net", "example.com", "loft70.net"])(
		"rejects %s",
		(host) => {
			expect(siteForHost(host)).toBeNull();
		},
	);
});

describe("originFor", () => {
	it("links sites within the same deployment", () => {
		expect(originFor("browser", "https://shop.dcpm-lab.loft70.net")).toBe("https://browser.dcpm-lab.loft70.net");
		expect(originFor("lab", "http://yellow-wallet.dcpm-lab.localhost:5173/x")).toBe("http://dcpm-lab.localhost:5173");
	});
});

describe("worker", () => {
	it("reports the site for a known host", async () => {
		const response = await exports.default.fetch("https://yellow-wallet.dcpm-lab.loft70.net/__health");
		expect(await response.json()).toEqual({ site: "yellow-wallet", origin: "https://yellow-wallet.dcpm-lab.loft70.net" });
	});

	// The asset store is not available in tests, so record what is asked of it.
	function fakeDeps(): Deps & { requested: () => string; headers: Record<string, string> } {
		let requested = "";
		const headers: Record<string, string> = {};
		return {
			requested: () => requested,
			headers,
			assets: {
				fetch: async (input: RequestInfo | URL) => {
					requested = new URL(input instanceof Request ? input.url : input).pathname;
					return new Response("<!DOCTYPE html>", { headers: { "content-type": "text/html", ...headers } });
				},
			} as unknown as Fetcher,
			shopApi: async () => new Response("shop api"),
			walletApi: async () => new Response("wallet api"),
		};
	}

	async function assetPathFor(url: string): Promise<string> {
		const deps = fakeDeps();
		await handle(new Request(url), deps);
		return deps.requested();
	}

	it("serves each site from its own pages folder", async () => {
		expect(await assetPathFor("https://shop.dcpm-lab.loft70.net/")).toBe("/sites/shop/");
		expect(await assetPathFor("https://dcpm-lab.loft70.net/x.html")).toBe("/sites/lab/x.html");
		expect(await assetPathFor("https://orange-wallet.dcpm-lab.loft70.net/present/")).toBe("/sites/orange-wallet/present/");
	});

	it("cannot reach another site's pages by path", async () => {
		expect(await assetPathFor("https://shop.dcpm-lab.loft70.net/sites/yellow-wallet/")).toBe("/sites/shop/sites/yellow-wallet/");
	});

	it("serves shared build output unscoped", async () => {
		expect(await assetPathFor("https://shop.dcpm-lab.loft70.net/assets/main-abc.js")).toBe("/assets/main-abc.js");
	});

	it("routes the shop API on the shop origin only", async () => {
		const shop = await handle(new Request("https://shop.dcpm-lab.loft70.net/api/orders", { method: "POST" }), fakeDeps());
		expect(await shop.text()).toBe("shop api");
		const deps = fakeDeps();
		await handle(new Request("https://browser.dcpm-lab.loft70.net/api/orders", { method: "POST" }), deps);
		expect(deps.requested()).toBe("/sites/browser/api/orders");
	});

	it("lets the lab embed the phone, and the phone embed the shop and the wallets", async () => {
		const csp = async (url: string) => (await handle(new Request(url), fakeDeps())).headers.get("content-security-policy");
		expect(await csp("https://browser.dcpm-lab.loft70.net/")).toBe("frame-ancestors https://dcpm-lab.loft70.net");
		expect(await csp("https://shop.dcpm-lab.loft70.net/")).toBe("frame-ancestors https://browser.dcpm-lab.loft70.net https://dcpm-lab.loft70.net");
		expect(await csp("https://yellow-wallet.dcpm-lab.loft70.net/present/")).toBe(
			"frame-ancestors https://browser.dcpm-lab.loft70.net https://dcpm-lab.loft70.net",
		);
		expect(await csp("https://dcpm-lab.loft70.net/")).toBe("frame-ancestors 'none'");
	});

	it("lets wallets embed the browser's record sync page, and nothing else of the browser", async () => {
		const csp = async (url: string) => (await handle(new Request(url), fakeDeps())).headers.get("content-security-policy");
		expect(await csp("https://browser.dcpm-lab.loft70.net/sync/")).toBe(
			"frame-ancestors https://yellow-wallet.dcpm-lab.loft70.net https://orange-wallet.dcpm-lab.loft70.net https://blue-bank.dcpm-lab.loft70.net https://purple-bank.dcpm-lab.loft70.net https://dcpm-lab.loft70.net",
		);
		expect(await csp("https://browser.dcpm-lab.loft70.net/sync-not/")).toBe("frame-ancestors https://dcpm-lab.loft70.net");
	});

	it("rejects unknown hosts", async () => {
		const response = await exports.default.fetch("https://example.com/");
		expect(response.status).toBe(404);
	});
});
