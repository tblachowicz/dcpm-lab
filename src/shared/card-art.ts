// Generated instrument art. Generic on purpose: names as text, no logos.
import { ACCOUNT_TYPE_NAMES, NETWORK_NAMES, type InstrumentArt, type Network } from "./wallets.ts";

const PALETTE: Record<Network, [string, string]> = {
	mastercard: ["#2b2d42", "#5c4b51"],
	visa: ["#1b3a6b", "#3d6fb6"],
};

export function cardArtSvg(network: Network, last4: string): string {
	const [from, to] = PALETTE[network];
	const id = `g-${network}-${last4}`;
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200" role="img" aria-label="${NETWORK_NAMES[network]} card ending in ${last4}">
<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>
<rect width="320" height="200" rx="16" fill="url(#${id})"/>
<rect x="28" y="64" width="44" height="34" rx="6" fill="#d9c27a" opacity="0.9"/>
<text x="28" y="150" fill="#fff" font-family="ui-monospace, Menlo, monospace" font-size="22" letter-spacing="2">•••• ${last4}</text>
<text x="292" y="176" fill="#fff" font-family="system-ui, sans-serif" font-size="22" font-weight="700" text-anchor="end">${NETWORK_NAMES[network]}</text>
</svg>`;
}

/** A bank account: the bank's name, the account type and the last four digits. */
export function bankArtSvg(bank: string, accountType: keyof typeof ACCOUNT_TYPE_NAMES, last4: string): string {
	const id = `g-bank-${last4}`;
	const name = bank.replace(/[<>&"]/g, "");
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200" role="img" aria-label="${name} ${ACCOUNT_TYPE_NAMES[accountType].toLowerCase()} account ending in ${last4}">
<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0f5c4c"/><stop offset="1" stop-color="#3f8f74"/></linearGradient></defs>
<rect width="320" height="200" rx="16" fill="url(#${id})"/>
<path d="M28 60 L52 46 L76 60 Z M32 64h40v4H32z M35 70h5v18h-5z M49 70h6v18h-6z M64 70h5v18h-5z M30 90h44v5H30z" fill="#fff" opacity="0.9"/>
<text x="88" y="78" fill="#fff" font-family="system-ui, sans-serif" font-size="22" font-weight="700">${name}</text>
<text x="28" y="150" fill="#fff" font-family="ui-monospace, Menlo, monospace" font-size="22" letter-spacing="2">•••• ${last4}</text>
<text x="292" y="176" fill="#fff" font-family="system-ui, sans-serif" font-size="18" text-anchor="end">${ACCOUNT_TYPE_NAMES[accountType]}</text>
</svg>`;
}

export function instrumentArtSvg(art: InstrumentArt): string {
	return art.kind === "card" ? cardArtSvg(art.network, art.last4) : bankArtSvg(art.bank, art.accountType, art.last4);
}
