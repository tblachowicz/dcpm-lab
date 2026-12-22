// Deploys the workers.dev proxy of every site but the lab itself, which is the
// lab's own Worker. Deploy that one first: the proxies bind to it.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SITES = ["shop", "browser", "yellow-wallet", "orange-wallet", "blue-bank", "purple-bank"];
const cwd = fileURLToPath(new URL("../proxy", import.meta.url));

for (const site of SITES) {
	execFileSync("npx", ["cf", "deploy"], { cwd, stdio: "inherit", env: { ...process.env, LAB_SITE: site } });
}
