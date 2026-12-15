// The wallet's own page: the cards it holds. With ?app=1 it is the wallet's
// app on the emulated phone, opened by the browser from the empty payment
// sheet; its back button returns to the browser.
import "@fontsource-variable/roboto";
import { cardArtSvg } from "../../shared/card-art.ts";
import { platformFrom } from "../../shared/platforms.ts";
import { originFor } from "../../shared/sites.ts";
import { credentialFor } from "./credentials.ts";
import { thisWallet, walletCards } from "./store.ts";
import "./wallet.css";

const wallet = thisWallet();
const params = new URLSearchParams(location.search);
const asApp = params.get("app") === "1";
document.title = wallet.name;
document.documentElement.style.setProperty("--brand", wallet.color);
if (asApp) {
	document.documentElement.classList.add("app");
	document.documentElement.dataset.platform = platformFrom(params.get("platform"));
}
const cards = walletCards();

const BACK_ICON = `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path fill="currentColor" d="M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z"/></svg>`;
const empty = asApp
	? `<div class="no-cards"><p class="title">No cards yet</p><p>Adding a card is outside the lab: the scenario you choose beside the phone decides which cards each wallet holds.</p></div>`
	: `<p>This wallet holds no cards in the current scenario.</p>`;

document.getElementById("root")!.innerHTML = `${asApp ? `<header class="app-bar"><button class="back" aria-label="Back">${BACK_ICON}</button><span>${wallet.name}</span></header>` : ""}
<main class="home">
	${asApp ? "" : `<h1><span class="dot" aria-hidden="true"></span>${wallet.name}</h1>`}
	<p class="muted">A credential manager in the dcpm-lab. It holds payment cards and presents them when you pay with the Digital Credential Payment Method.</p>
	${cards.length ? `<ul class="cards">${cards.map((c) => `<li>${cardArtSvg(c.network, c.last4)}</li>`).join("")}</ul>` : empty}
	<p class="muted" id="credential-status" role="status"></p>
</main>`;

if (asApp) {
	document.querySelector(".back")!.addEventListener("click", () => {
		window.parent.postMessage({ type: "dcpm:close-app" }, originFor("browser", location.origin));
	});
}

// Each card is an SD-JWT VC from the demo issuer, bound to this device's key.
if (cards.length) {
	const status = document.getElementById("credential-status")!;
	Promise.all(cards.map(credentialFor)).then(
		() => (status.textContent = "Each card is a credential from the demo issuer, bound to a key that never leaves this device."),
		(e: Error) => (status.textContent = `Could not provision the cards: ${e.message}`),
	);
}
