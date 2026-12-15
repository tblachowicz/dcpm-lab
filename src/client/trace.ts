// Reports a step to the lab inspector on the lab stage (the top frame). Lab
// tooling only: nothing here affects the payment. If the page is not inside
// the stage, the message has no recipient and is dropped.
import { originFor } from "../shared/sites.ts";
import type { StepId, TraceMessage } from "../shared/trace.ts";

export function trace(step: StepId, data?: unknown): void {
	try {
		const message: TraceMessage = { type: "dcpm:trace", step, data: data === undefined ? undefined : JSON.parse(JSON.stringify(data)) };
		window.top?.postMessage(message, originFor("lab", location.origin));
	} catch {
		// Tracing must never break the page.
	}
}
