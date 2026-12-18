// Generated instrument art. Generic on purpose: names as text, no logos.
import { ACCOUNT_TYPE_NAMES, FUNDING_TYPE_NAMES, type FundingType, type InstrumentArt } from "./wallets.ts";

/** Each issuing bank has its colour, named in the bank's name. */
const PALETTE: Record<string, [string, string]> = {
	"Blue Bank": ["#1b3a6b", "#3d6fb6"],
	"Purple Bank": ["#4a2a6b", "#8a5db8"],
};
const FALLBACK: [string, string] = ["#2b2d42", "#5c4b51"];

export function cardArtSvg(bank: string, fundingType: FundingType, last4: string): string {
	const [from, to] = PALETTE[bank] ?? FALLBACK;
	const id = `g-card-${last4}`;
	const name = bank.replace(/[<>&"]/g, "");
	const kind = `${FUNDING_TYPE_NAMES[fundingType]} Card`;
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200" role="img" aria-label="${name} ${kind.toLowerCase()} ending in ${last4}">
<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>
<rect width="320" height="200" rx="16" fill="url(#${id})"/>
<text x="28" y="44" fill="#fff" font-family="system-ui, sans-serif" font-size="22" font-weight="700">${name}</text>
<rect x="28" y="64" width="44" height="34" rx="6" fill="#d9c27a" opacity="0.9"/>
<text x="28" y="150" fill="#fff" font-family="ui-monospace, Menlo, monospace" font-size="22" letter-spacing="2">•••• ${last4}</text>
<text x="292" y="176" fill="#fff" font-family="system-ui, sans-serif" font-size="18" text-anchor="end">${kind}</text>
</svg>`;
}

/** A bank account: the bank's name, the account type and the last four digits. */
export function bankArtSvg(bank: string, accountType: keyof typeof ACCOUNT_TYPE_NAMES, last4: string): string {
	const id = `g-bank-${last4}`;
	const [from, to] = PALETTE[bank] ?? FALLBACK;
	const name = bank.replace(/[<>&"]/g, "");
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200" role="img" aria-label="${name} ${ACCOUNT_TYPE_NAMES[accountType].toLowerCase()} account ending in ${last4}">
<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>
<rect width="320" height="200" rx="16" fill="url(#${id})"/>
<path d="M28 60 L52 46 L76 60 Z M32 64h40v4H32z M35 70h5v18h-5z M49 70h6v18h-6z M64 70h5v18h-5z M30 90h44v5H30z" fill="#fff" opacity="0.9"/>
<text x="88" y="78" fill="#fff" font-family="system-ui, sans-serif" font-size="22" font-weight="700">${name}</text>
<text x="28" y="150" fill="#fff" font-family="ui-monospace, Menlo, monospace" font-size="22" letter-spacing="2">•••• ${last4}</text>
<text x="292" y="176" fill="#fff" font-family="system-ui, sans-serif" font-size="18" text-anchor="end">${ACCOUNT_TYPE_NAMES[accountType]}</text>
</svg>`;
}

export function instrumentArtSvg(art: InstrumentArt): string {
	return art.kind === "card" ? cardArtSvg(art.bank, art.fundingType, art.last4) : bankArtSvg(art.bank, art.accountType, art.last4);
}
