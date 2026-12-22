import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/worker/index.ts" with { type: "cf-worker" };

// One Worker serves every party in the lab. Each party is a separate origin
// (see DESIGN.md, "Parties and origins"); src/shared/sites.ts maps hostnames to sites.
export default defineConfig({
	worker: {
		name: "dcpm-lab",
		compatibilityDate: "2026-12-08",
		entrypoint,
		// Every request goes through the Worker, which picks the site's assets
		// by hostname, so one origin is never served another site's pages.
		assets: { runWorkerFirst: true },
		domains: [
			"dcpm-lab.loft70.dev",
			"shop.dcpm-lab.loft70.dev",
			"browser.dcpm-lab.loft70.dev",
			"yellow-wallet.dcpm-lab.loft70.dev",
			"orange-wallet.dcpm-lab.loft70.dev",
			"blue-bank.dcpm-lab.loft70.dev",
			"purple-bank.dcpm-lab.loft70.dev",
		],
		// Also at dcpm-lab.loft70.workers.dev; the other sites get there through proxy/.
		workersDev: true,
		previewUrls: false,
		observability: { enabled: true },
		env: {
			ASSETS: bindings.assets(),
			// PKCS#8 PEM of the merchant's request-signing key (certs/merchant.pem).
			MERCHANT_SIGNING_KEY: bindings.secret(),
			// PKCS#8 PEM of the demo card issuer's key (public half in src/shared/demo-issuer.ts).
			DEMO_ISSUER_KEY: bindings.secret(),
		},
		exports: {
			Orders: exports.durableObject({ storage: "sqlite" }),
		},
	},
});
