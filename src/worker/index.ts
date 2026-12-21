import { env } from "cloudflare:workers";
import { originFor, siteForHost, type Site } from "../shared/sites.ts";
import { WALLET_SITES } from "../shared/wallets.ts";
import { handleWalletApi } from "./issuer.ts";
import { Orders } from "./orders.ts";
import { handleShopApi } from "./shop.ts";

export { Orders };

const isWallet = (site: Site): boolean => (WALLET_SITES as readonly string[]).includes(site);

type AssetStore = Pick<Fetcher, "fetch">;

export interface Deps {
	assets: AssetStore;
	shopApi: (request: Request) => Promise<Response>;
	walletApi: (request: Request) => Promise<Response>;
}

/**
 * Paths shared by every site: hashed build output, and Vite's module paths
 * during local development. Everything else is scoped to the site.
 */
const SHARED_PREFIXES = ["/assets/", "/@", "/node_modules/", "/src/"];

/**
 * Who may embed each page. The lab stage embeds the browser (the phone's
 * screen), which embeds the shop in its tab and the wallets as system prompts.
 * For scenario set-up, the stage embeds each wallet's sync page, which embeds
 * the browser's sync page. frame-ancestors checks every ancestor, so inner
 * frames list the lab too.
 */
function frameAncestors(site: Site, origin: string, pathname: string): string {
	const lab = originFor("lab", origin);
	if (site === "browser" && pathname.startsWith("/sync/")) {
		return `${WALLET_SITES.map((w) => originFor(w, origin)).join(" ")} ${lab}`;
	}
	if (site === "browser") return lab;
	if (site === "shop" || isWallet(site)) return `${originFor("browser", origin)} ${lab}`;
	return "'none'";
}

export async function handle(request: Request, deps: Deps): Promise<Response> {
	const url = new URL(request.url);
	const site = siteForHost(url.hostname);
	if (!site) return new Response("Unknown host", { status: 404 });

	if (url.pathname === "/__health") return Response.json({ site, origin: url.origin });
	if (site === "shop" && url.pathname.startsWith("/api/")) return deps.shopApi(request);
	if (isWallet(site) && url.pathname.startsWith("/api/")) return deps.walletApi(request);

	const shared = SHARED_PREFIXES.some((p) => url.pathname.startsWith(p));
	const assetUrl = new URL(shared ? url.pathname : `/sites/${site}${url.pathname}`, url);
	assetUrl.search = url.search;
	const response = await deps.assets.fetch(new Request(assetUrl, request));

	if (!response.headers.get("content-type")?.includes("text/html")) return response;
	const headers = new Headers(response.headers);
	headers.set("content-security-policy", `frame-ancestors ${frameAncestors(site, url.origin, url.pathname)}`);
	headers.set("referrer-policy", "no-referrer");
	return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export default {
	fetch(request, _env, ctx): Promise<Response> {
		return handle(request, {
			assets: env.ASSETS,
			shopApi: (r) => handleShopApi(r, { orders: ctx.exports.Orders, signingKey: env.MERCHANT_SIGNING_KEY }),
			walletApi: (r) => handleWalletApi(r, { issuerKey: env.DEMO_ISSUER_KEY }),
		});
	},
} satisfies ExportedHandler<Env>;
