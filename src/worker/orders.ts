import { DurableObject } from "cloudflare:workers";
import type { JWK } from "jose";
import type { Amount, LineItem, Offer, Pricing, QueryId } from "../shared/checkout.ts";

/** One authorization attempt: a signed request with its own nonce and response key. */
export interface Attempt {
	nonce: string;
	encryptionKey: JWK;
	transactionData: string[];
	/** The signed amount, and the Credential Queries it applies to (its credential_ids). */
	amount: Amount;
	credentialIds: QueryId[];
	createdAt: number;
}

export interface Order {
	orderId: string;
	items: LineItem[];
	/** The total before an instrument is chosen. */
	total: Amount;
	/** What this checkout accepts, and how the price depends on the instrument. */
	offer: Offer;
	pricing: Pricing;
	status: "created" | "paid";
	attempts: Attempt[];
	usedNonces: string[];
	paidAt?: number;
}

/** One Durable Object per order, so nonce checks are strongly consistent. */
export class Orders extends DurableObject {
	async create(order: Order): Promise<void> {
		await this.ctx.storage.put("order", order);
	}

	async get(): Promise<Order | undefined> {
		return this.ctx.storage.get<Order>("order");
	}

	async addAttempt(attempt: Attempt): Promise<Order | undefined> {
		const order = await this.get();
		if (!order || order.status !== "created") return undefined;
		order.attempts = [...order.attempts.slice(-4), attempt];
		await this.ctx.storage.put("order", order);
		return order;
	}

	/** Marks the order paid if the nonce belongs to it and has not been used. */
	async markPaid(nonce: string): Promise<"paid" | "unknown-nonce" | "replayed" | "not-found"> {
		const order = await this.get();
		if (!order) return "not-found";
		if (order.usedNonces.includes(nonce)) return "replayed";
		if (!order.attempts.some((a) => a.nonce === nonce)) return "unknown-nonce";
		order.usedNonces.push(nonce);
		order.status = "paid";
		order.paidAt = Date.now();
		await this.ctx.storage.put("order", order);
		return "paid";
	}
}
