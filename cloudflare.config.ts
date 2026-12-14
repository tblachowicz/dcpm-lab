import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

// One Worker serves every party in the lab. Each party is a separate origin
// (see DESIGN.md, "Parties and origins"); src/sites.ts maps hostnames to sites.
export default defineConfig({
	worker: {
		name: "dcpm-lab",
		compatibilityDate: "2026-12-08",
		entrypoint,
		// Every request goes through the Worker, which picks the site's assets
		// by hostname, so one origin can never be served another site's files.
		assets: { runWorkerFirst: true },
		domains: [
			"dcpm-lab.loft70.net",
			"shop.dcpm-lab.loft70.net",
			"browser.dcpm-lab.loft70.net",
			"green-wallet.dcpm-lab.loft70.net",
			"orange-wallet.dcpm-lab.loft70.net",
		],
		workersDev: false,
		previewUrls: false,
		observability: { enabled: true },
		env: {
			ASSETS: bindings.assets(),
		},
	},
});
