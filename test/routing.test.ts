import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";
import { handle, type Deps } from "../src/worker/index.ts";
import { originFor, publicOrigin, siteForHost } from "../src/shared/sites.ts";

describe("siteForHost", () => {
	it.each([
		["dcpm-lab.loft70.dev", "lab"],
		["shop.dcpm-lab.loft70.dev", "shop"],
		["browser.dcpm-lab.loft70.dev", "browser"],
		["yellow-wallet.dcpm-lab.loft70.dev", "yellow-wallet"],
		["orange-wallet.dcpm-lab.loft70.dev", "orange-wallet"],
		["blue-bank.dcpm-lab.loft70.dev", "blue-bank"],
		["purple-bank.dcpm-lab.loft70.dev", "purple-bank"],
		["SHOP.dcpm-lab.localhost", "shop"],
		["dcpm-lab.localhost", "lab"],
	])("maps %s to %s", (host, site) => {
		expect(siteForHost(host)).toBe(site);
	});

	it.each(["lab.dcpm-lab.loft70.dev", "evil.dcpm-lab.loft70.dev", "a.shop.dcpm-lab.loft70.dev", "example.com", "loft70.dev"])(
		"rejects %s",
		(host) => {
			expect(siteForHost(host)).toBeNull();
		},
	);
});

describe("originFor", () => {
	it("links sites within the same deployment", () => {
		expect(originFor("browser", "https://shop.dcpm-lab.loft70.dev")).toBe("https://browser.dcpm-lab.loft70.dev");
		expect(originFor("lab", "http://yellow-wallet.dcpm-lab.localhost:5173/x")).toBe("http://dcpm-lab.localhost:5173");
	});
});

describe("worker", () => {
	it("reports the site for a known host", async () => {
		const response = await exports.default.fetch("https://yellow-wallet.dcpm-lab.loft70.dev/__health");
		expect(await response.json()).toEqual({ site: "yellow-wallet", origin: "https://yellow-wallet.dcpm-lab.loft70.dev" });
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
		expect(await assetPathFor("https://shop.dcpm-lab.loft70.dev/")).toBe("/sites/shop/");
		expect(await assetPathFor("https://dcpm-lab.loft70.dev/x.html")).toBe("/sites/lab/x.html");
		expect(await assetPathFor("https://orange-wallet.dcpm-lab.loft70.dev/present/")).toBe("/sites/orange-wallet/present/");
	});

	it("cannot reach another site's pages by path", async () => {
		expect(await assetPathFor("https://shop.dcpm-lab.loft70.dev/sites/yellow-wallet/")).toBe("/sites/shop/sites/yellow-wallet/");
	});

	it("serves shared build output unscoped", async () => {
		expect(await assetPathFor("https://shop.dcpm-lab.loft70.dev/assets/main-abc.js")).toBe("/assets/main-abc.js");
	});

	it("routes the shop API on the shop origin only", async () => {
		const shop = await handle(new Request("https://shop.dcpm-lab.loft70.dev/api/orders", { method: "POST" }), fakeDeps());
		expect(await shop.text()).toBe("shop api");
		const deps = fakeDeps();
		await handle(new Request("https://browser.dcpm-lab.loft70.dev/api/orders", { method: "POST" }), deps);
		expect(deps.requested()).toBe("/sites/browser/api/orders");
	});

	it("lets the lab embed the phone, and the phone embed the shop and the wallets", async () => {
		const csp = async (url: string) => (await handle(new Request(url), fakeDeps())).headers.get("content-security-policy");
		expect(await csp("https://browser.dcpm-lab.loft70.dev/")).toBe("frame-ancestors https://dcpm-lab.loft70.dev");
		expect(await csp("https://shop.dcpm-lab.loft70.dev/")).toBe("frame-ancestors https://browser.dcpm-lab.loft70.dev https://dcpm-lab.loft70.dev");
		expect(await csp("https://yellow-wallet.dcpm-lab.loft70.dev/present/")).toBe(
			"frame-ancestors https://browser.dcpm-lab.loft70.dev https://dcpm-lab.loft70.dev",
		);
		expect(await csp("https://dcpm-lab.loft70.dev/")).toBe("frame-ancestors 'none'");
	});

	it("lets wallets embed the browser's record sync page, and nothing else of the browser", async () => {
		const csp = async (url: string) => (await handle(new Request(url), fakeDeps())).headers.get("content-security-policy");
		expect(await csp("https://browser.dcpm-lab.loft70.dev/sync/")).toBe(
			"frame-ancestors https://yellow-wallet.dcpm-lab.loft70.dev https://orange-wallet.dcpm-lab.loft70.dev https://blue-bank.dcpm-lab.loft70.dev https://purple-bank.dcpm-lab.loft70.dev https://dcpm-lab.loft70.dev",
		);
		expect(await csp("https://browser.dcpm-lab.loft70.dev/sync-not/")).toBe("frame-ancestors https://dcpm-lab.loft70.dev");
	});

	it("rejects unknown hosts", async () => {
		const response = await exports.default.fetch("https://example.com/");
		expect(response.status).toBe(404);
	});
});

describe("workers.dev addresses", () => {
	it("serves each site and calls itself by the loft70.dev name", () => {
		const host = "dcpm-lab-yellow-wallet.loft70.workers.dev";
		expect(siteForHost(host)).toBe("yellow-wallet");
		expect(originFor("lab", `https://${host}`)).toBe("https://dcpm-lab.loft70.workers.dev");
		expect(originFor("shop", `https://${host}`)).toBe("https://dcpm-lab-shop.loft70.workers.dev");
		expect(publicOrigin(`https://${host}`)).toBe("https://yellow-wallet.dcpm-lab.loft70.dev");
		expect(publicOrigin("https://dcpm-lab.loft70.workers.dev")).toBe("https://dcpm-lab.loft70.dev");
	});
});
