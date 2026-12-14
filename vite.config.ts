import { cloudflare } from "@cloudflare/vite-plugin";
import { globSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite-plus";

// Every page of every site: sites/<site>/**/index.html. The Worker serves
// /sites/<site>/... to that site's origin only.
const pages = Object.fromEntries(globSync("sites/**/index.html").map((file) => [file.replace(/\/index\.html$/, ""), resolve(file)]));

export default defineConfig({
	plugins: [cloudflare()],
	// Pages belong to the client build only; the Worker build has its own entry.
	environments: { client: { build: { rollupOptions: { input: pages } } } },
	server: { allowedHosts: [".dcpm-lab.localhost"] },
	fmt: { useTabs: true },
	lint: {
		options: { typeAware: true, typeCheck: true },
	},
});
