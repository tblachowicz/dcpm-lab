// The wallet's own page: the cards and bank accounts it holds.
import { instrumentArtSvg } from "../../shared/card-art.ts";
import { artOf } from "../../shared/wallets.ts";
import { svgDataUrl, walletIconSvg } from "../../shared/wallet-icons.ts";
import { credentialFor } from "./credentials.ts";
import { thisWallet, walletInstruments } from "./store.ts";
import "./wallet.css";

const wallet = thisWallet();
document.title = wallet.name;
document.querySelector<HTMLLinkElement>('link[rel="icon"]')!.href = svgDataUrl(walletIconSvg(wallet.site));
document.documentElement.style.setProperty("--brand", wallet.color);
const instruments = walletInstruments();

document.getElementById("root")!.innerHTML = `<main class="home">
	<h1><span class="app-icon" aria-hidden="true">${walletIconSvg(wallet.site)}</span>${wallet.name}</h1>
	<p class="muted">A credential manager in the DCPM Lab. It holds payment cards and bank accounts and presents them when you pay with the Digital Credential Payment Method.</p>
	${instruments.length ? `<ul class="cards">${instruments.map((i) => `<li>${instrumentArtSvg(artOf(i))}</li>`).join("")}</ul>` : `<p>This wallet holds no cards or accounts in the current scenario.</p>`}
	<p class="muted" id="credential-status" role="status"></p>
</main>`;

// Each instrument is an SD-JWT VC from the demo issuer, bound to this device's key.
if (instruments.length) {
	const status = document.getElementById("credential-status")!;
	Promise.all(instruments.map(credentialFor)).then(
		() => (status.textContent = "Each one is a credential from the demo issuer, bound to a key that never leaves this device."),
		(e: Error) => (status.textContent = `Could not provision the credentials: ${e.message}`),
	);
}
