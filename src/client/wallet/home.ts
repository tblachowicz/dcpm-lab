// The wallet's own page: the cards it holds.
import { cardArtSvg } from "../../shared/card-art.ts";
import { credentialFor } from "./credentials.ts";
import { thisWallet, walletCards } from "./store.ts";
import "./wallet.css";

const wallet = thisWallet();
document.title = wallet.name;
document.documentElement.style.setProperty("--brand", wallet.color);
const cards = walletCards();

document.getElementById("root")!.innerHTML = `<main class="home">
	<h1><span class="dot" aria-hidden="true"></span>${wallet.name}</h1>
	<p class="muted">A credential manager in the dcpm-lab. It holds payment cards and presents them when you pay with the Digital Credential Payment Method.</p>
	${cards.length ? `<ul class="cards">${cards.map((c) => `<li>${cardArtSvg(c.network, c.last4)}</li>`).join("")}</ul>` : `<p>This wallet holds no cards in the current scenario.</p>`}
	<p class="muted" id="credential-status" role="status"></p>
</main>`;

// Each card is an SD-JWT VC from the demo issuer, bound to this device's key.
if (cards.length) {
	const status = document.getElementById("credential-status")!;
	Promise.all(cards.map(credentialFor)).then(
		() => (status.textContent = "Each card is a credential from the demo issuer, bound to a key that never leaves this device."),
		(e: Error) => (status.textContent = `Could not provision the cards: ${e.message}`),
	);
}
