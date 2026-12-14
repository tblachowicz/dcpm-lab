import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";
import { handle } from "../src/index.ts";
import { siteForHost } from "../src/sites.ts";

describe("siteForHost", () => {
	it.each([
		["dcpm-lab.loft70.net", "lab"],
		["shop.dcpm-lab.loft70.net", "shop"],
		["browser.dcpm-lab.loft70.net", "browser"],
		["green-wallet.dcpm-lab.loft70.net", "green-wallet"],
		["orange-wallet.dcpm-lab.loft70.net", "orange-wallet"],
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

describe("worker", () => {
	it("reports the site for a known host", async () => {
		const response = await exports.default.fetch("https://green-wallet.dcpm-lab.loft70.net/__health");
		expect(await response.json()).toEqual({ site: "green-wallet", origin: "https://green-wallet.dcpm-lab.loft70.net" });
	});

	// The asset store is not available in tests, so record what is asked of it.
	async function assetPathFor(url: string): Promise<string> {
		let requested = "";
		const assets = {
			fetch: async (input: RequestInfo | URL) => {
				requested = new URL(input instanceof Request ? input.url : input).pathname;
				return new Response("ok");
			},
		};
		await handle(new Request(url), assets as unknown as Fetcher);
		return requested;
	}

	it("serves each site from its own asset folder", async () => {
		expect(await assetPathFor("https://shop.dcpm-lab.loft70.net/")).toBe("/shop/");
		expect(await assetPathFor("https://dcpm-lab.loft70.net/x.js")).toBe("/lab/x.js");
		expect(await assetPathFor("https://orange-wallet.dcpm-lab.loft70.net/a/b")).toBe("/orange-wallet/a/b");
	});

	it("cannot reach another site's files by path", async () => {
		expect(await assetPathFor("https://shop.dcpm-lab.loft70.net/green-wallet/index.html")).toBe(
			"/shop/green-wallet/index.html",
		);
	});

	it("rejects unknown hosts", async () => {
		const response = await exports.default.fetch("https://example.com/");
		expect(response.status).toBe(404);
	});
});
