import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./index.ts" with { type: "cf-worker" };

// One site's workers.dev address (dcpm-lab-<site>.loft70.workers.dev).
// scripts/deploy-proxies.mjs deploys this once per site.
const site = process.env.LAB_SITE;
if (!site) throw new Error("LAB_SITE is not set");

export default defineConfig({
	worker: {
		name: `dcpm-lab-${site}`,
		compatibilityDate: "2026-12-08",
		entrypoint,
		workersDev: true,
		previewUrls: false,
		observability: { enabled: true },
		env: { LAB: bindings.worker({ worker: "dcpm-lab" }) },
	},
});
