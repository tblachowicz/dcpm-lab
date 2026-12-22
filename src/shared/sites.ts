// The parties in the lab, each served from its own origin.
// Production hosts live under dcpm-lab.loft70.dev; for local development the
// same names work under dcpm-lab.localhost, which browsers resolve to loopback.
export const SITES = ["lab", "shop", "browser", "yellow-wallet", "orange-wallet", "blue-bank", "purple-bank"] as const;

export type Site = (typeof SITES)[number];

const ROOTS = ["dcpm-lab.loft70.dev", "dcpm-lab.localhost"];

function rootOf(hostname: string): { root: string; label: string | null } | null {
	const host = hostname.toLowerCase();
	for (const root of ROOTS) {
		if (host === root) return { root, label: null };
		if (host.endsWith(`.${root}`)) return { root, label: host.slice(0, -(root.length + 1)) };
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
	url.hostname = site === "lab" ? parts.root : `${site}.${parts.root}`;
	return url.origin;
}
