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

/** Pale background for a bank's account tile, so an account does not look like a card. */
const TINT: Record<string, string> = {
	"Blue Bank": "#e8f0fc",
	"Purple Bank": "#f1e9f8",
};

/** A bank account: a generic bank icon in the bank's colour on a pale tile, with its name, the account type and the last four digits. */
export function bankArtSvg(bank: string, accountType: keyof typeof ACCOUNT_TYPE_NAMES, last4: string): string {
	const [colour] = PALETTE[bank] ?? FALLBACK;
	const tint = TINT[bank] ?? "#eceef2";
	const name = bank.replace(/[<>&"]/g, "");
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200" role="img" aria-label="${name} ${ACCOUNT_TYPE_NAMES[accountType].toLowerCase()} account ending in ${last4}">
<rect x="1.5" y="1.5" width="317" height="197" rx="16" fill="${tint}" stroke="${colour}" stroke-width="3"/>
<g transform="translate(22 38) scale(5.5)" fill="${colour}"><path d="M12 2 2 8v1.5h20V8z"/><rect x="4" y="11" width="3" height="7"/><rect x="10.5" y="11" width="3" height="7"/><rect x="17" y="11" width="3" height="7"/><rect x="2" y="19.5" width="20" height="2.5"/></g>
<text x="164" y="92" fill="${colour}" font-family="system-ui, sans-serif" font-size="22" font-weight="700">${name}</text>
<text x="164" y="118" fill="${colour}" font-family="system-ui, sans-serif" font-size="18">${ACCOUNT_TYPE_NAMES[accountType]}</text>
<text x="164" y="146" fill="${colour}" font-family="ui-monospace, Menlo, monospace" font-size="16" letter-spacing="1">•••• ${last4}</text>
</svg>`;
}

export function instrumentArtSvg(art: InstrumentArt): string {
	return art.kind === "card" ? cardArtSvg(art.bank, art.fundingType, art.last4) : bankArtSvg(art.bank, art.accountType, art.last4);
}
