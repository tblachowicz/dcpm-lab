// The parties in the lab, each served from its own origin.
// A deployment names its sites in one of two ways: as subdomains of the lab's
// host (shop.dcpm-lab.loft70.dev), or, on workers.dev, where there is only one
// level under the account, as prefixed names (dcpm-lab-shop.loft70.workers.dev).
// For local development the first way works under dcpm-lab.localhost, which
// browsers resolve to loopback.
export const SITES = ["lab", "shop", "browser", "yellow-wallet", "orange-wallet", "blue-bank", "purple-bank"] as const;

export type Site = (typeof SITES)[number];

// A site's host is the root itself for the lab, and label + separator + root for the others.
const ROOTS = [
	{ root: "dcpm-lab.loft70.dev", separator: "." },
	{ root: "dcpm-lab.localhost", separator: "." },
	{ root: "dcpm-lab.loft70.workers.dev", separator: "-" },
];

function rootOf(hostname: string): { root: string; separator: string; label: string | null } | null {
	const host = hostname.toLowerCase();
	for (const { root, separator } of ROOTS) {
		if (host === root) return { root, separator, label: null };
		// "dcpm-lab-shop.loft70.workers.dev" is "dcpm-lab.loft70.workers.dev" with "-shop" after its first label.
		const [prefix, suffix] = separator === "." ? ["", `.${root}`] : [`${root.slice(0, root.indexOf("."))}-`, root.slice(root.indexOf("."))];
		if (host.startsWith(prefix) && host.endsWith(suffix)) {
			return { root, separator, label: host.slice(prefix.length, -suffix.length) };
		}
	}
	return null;
}

/** Returns the site a hostname belongs to, or null for an unknown host. */
export function siteForHost(hostname: string): Site | null {
	const parts = rootOf(hostname);
	if (!parts) return null;
	if (parts.label === null) return "lab";
	return (SITES as readonly string[]).includes(parts.label) && parts.label !== "lab" ? (parts.label as Site) : null;
}

/**
 * Returns the origin of `site` in the same deployment as `from` (an origin or
 * URL of any lab site), so that local and production builds link correctly.
 */
export function originFor(site: Site, from: string): string {
	const url = new URL(from);
	const parts = rootOf(url.hostname);
	if (!parts) throw new Error(`Not a lab origin: ${url.origin}`);
	const dot = parts.root.indexOf(".");
	if (site === "lab") url.hostname = parts.root;
	else if (parts.separator === ".") url.hostname = `${site}.${parts.root}`;
	else url.hostname = `${parts.root.slice(0, dot)}-${site}${parts.root.slice(dot)}`;
	return url.origin;
}

/**
 * The origin a lab page goes by, in the protocol and on the emulated phone. The
 * workers.dev address is only a way around web filters, so there the lab still
 * calls itself by its loft70.dev names: in client_id, expected_origins, the
 * payee's website and the key binding's audience, and in the browser's toolbar.
 * Frames and messages use the real origins.
 */
export function publicOrigin(origin: string): string {
	const url = new URL(origin);
	const parts = rootOf(url.hostname);
	if (parts?.separator !== "-") return url.origin;
	return `https://${parts.label === null ? "" : `${parts.label}.`}dcpm-lab.loft70.dev`;
}
