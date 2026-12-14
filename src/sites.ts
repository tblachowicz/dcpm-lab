// The parties in the lab, each served from its own origin.
// Production hosts live under dcpm-lab.loft70.net; for local development the
// same names work under dcpm-lab.localhost, which browsers resolve to loopback.
export const SITES = ["lab", "shop", "browser", "green-wallet", "orange-wallet"] as const;

export type Site = (typeof SITES)[number];

const ROOTS = ["dcpm-lab.loft70.net", "dcpm-lab.localhost"];

/** Returns the site a hostname belongs to, or null for an unknown host. */
export function siteForHost(hostname: string): Site | null {
	const host = hostname.toLowerCase();
	for (const root of ROOTS) {
		if (host === root) return "lab";
		if (host.endsWith(`.${root}`)) {
			const label = host.slice(0, -(root.length + 1));
			return (SITES as readonly string[]).includes(label) && label !== "lab" ? (label as Site) : null;
		}
	}
	return null;
}
