import { env } from "cloudflare:workers";
import { siteForHost } from "./sites.ts";

type AssetStore = Pick<Fetcher, "fetch">;

export async function handle(request: Request, assets: AssetStore): Promise<Response> {
	const url = new URL(request.url);
	const site = siteForHost(url.hostname);
	if (!site) return new Response("Unknown host", { status: 404 });

	if (url.pathname === "/__health") {
		return Response.json({ site, origin: url.origin });
	}

	// Serve this site's assets only: /x on shop.* maps to /shop/x in the
	// build output.
	const assetUrl = new URL(`/${site}${url.pathname}`, url);
	assetUrl.search = url.search;
	return assets.fetch(new Request(assetUrl, request));
}

export default {
	fetch(request): Promise<Response> {
		return handle(request, env.ASSETS);
	},
} satisfies ExportedHandler;
