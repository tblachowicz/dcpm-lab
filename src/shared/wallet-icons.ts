// The credential managers' app icons: the ones of the Yellow Wallet, Orange
// Wallet, Blue Bank and Purple Bank apps of the pda-dpc-poc project, redrawn as SVG.
import { bankLogo } from "./card-art.ts";
import type { WalletSite } from "./wallets.ts";

/** A bank's app has the bank's logo as its icon. */
const BANKS = { "blue-bank": "Blue Bank", "purple-bank": "Purple Bank" } as const;

const COLORS: Record<Exclude<WalletSite, keyof typeof BANKS>, { background: string; foreground: string }> = {
	"yellow-wallet": { background: "#ffc700", foreground: "#2b2100" },
	"orange-wallet": { background: "#ff8a00", foreground: "#331700" },
};

export function walletIconSvg(wallet: WalletSite): string {
	if (wallet === "blue-bank" || wallet === "purple-bank") return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" aria-hidden="true">${bankLogo(BANKS[wallet])}</svg>`;
	const { background, foreground } = COLORS[wallet];
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" aria-hidden="true"><rect width="1024" height="1024" rx="230" fill="${background}"/><path fill="${foreground}" d="M367 219h69q15 0 15 15v6c0 35 25 56 61 56s60-21 60-56v-6q0-15 15-15h70c58 0 85 28 85 85v416c0 57-27 85-85 85H367c-58 0-85-28-85-85V304c0-57 27-85 85-85z"/><g fill="${background}"><rect x="391" y="389" width="242" height="34" rx="17"/><rect x="391" y="486" width="132" height="34" rx="17"/></g></svg>`;
}

export const svgDataUrl = (svg: string): string =>
	`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
