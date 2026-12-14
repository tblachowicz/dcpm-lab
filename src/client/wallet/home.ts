// The wallet's own page: the cards it holds.
import { cardArtSvg } from "../../shared/card-art.ts";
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
</main>`;
