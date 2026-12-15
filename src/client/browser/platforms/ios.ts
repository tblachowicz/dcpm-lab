// Placeholder for iOS with Safari (DESIGN.md, "Phone emulation"). The stage
// already offers the platform; this screen says it is planned.
import "./ios.css";

export function renderPlaceholder(root: HTMLElement): void {
	root.className = "ios-placeholder";
	root.innerHTML = `<div>
		<p class="title">iOS with Safari</p>
		<p>This platform is planned. The lab currently emulates an Android phone with a Chrome-style browser.</p>
	</div>`;
}
