// Generated instrument art. Cards name their fictional bank as text; a bank
// account is that bank's logo alone.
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

/** The app icons of the Blue Bank and Purple Bank apps of the pda-dpc-poc project. */
const LOGO_COLOUR: Record<string, string> = {
	"Blue Bank": "#0a5ed9",
	"Purple Bank": "#7333bf",
};

/** The bank's square logo, in a 1024 x 1024 box. */
export function bankLogo(bank: string): string {
	const colour = LOGO_COLOUR[bank] ?? FALLBACK[0];
	return `<rect width="1024" height="1024" rx="230" fill="${colour}"/><path fill="#fff" d="M192 364 512 174l320 190zM212 384h600v50H212zM252 464h70v260h-70zM402 464h70v260h-70zM552 464h70v260h-70zM702 464h70v260h-70zM212 754h600v50H212z"/>`;
}

/** A bank account: the bank's square logo, centred on a transparent image with a card's proportions. */
export function bankArtSvg(bank: string, accountType: keyof typeof ACCOUNT_TYPE_NAMES, last4: string): string {
	const name = bank.replace(/[<>&"]/g, "");
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200" role="img" aria-label="${name} ${ACCOUNT_TYPE_NAMES[accountType].toLowerCase()} account ending in ${last4}">
<g transform="translate(60 0) scale(0.1953125)">${bankLogo(bank)}</g>
</svg>`;
}

export function instrumentArtSvg(art: InstrumentArt): string {
	return art.kind === "card" ? cardArtSvg(art.bank, art.fundingType, art.last4) : bankArtSvg(art.bank, art.accountType, art.last4);
}
