/** What a platform's phone screen gives the browser stand-in to draw into. */
export interface PhoneScreen {
	tab: HTMLIFrameElement;
	sheetLayer: HTMLElement;
	systemLayer: HTMLElement;
}
