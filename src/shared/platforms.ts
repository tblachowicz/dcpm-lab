// The phones the lab emulates: Android with a Chrome-style browser and iOS with
// a Safari-style one (DESIGN.md, "Phone emulation").

export type Platform = "android" | "ios";

export interface PlatformInfo {
	id: Platform;
	/** Operating system, as the stage labels it. */
	os: string;
	/** The browser the stand-in imitates, as the stage labels it. */
	browser: string;
	/** The emulated screen in CSS pixels. */
	viewport: { width: number; height: number };
}

export const PLATFORMS: Record<Platform, PlatformInfo> = {
	android: { id: "android", os: "Android", browser: "Chrome", viewport: { width: 412, height: 915 } },
	ios: { id: "ios", os: "iOS", browser: "Safari", viewport: { width: 402, height: 874 } },
};

export const DEFAULT_PLATFORM: Platform = "android";

export function platformFrom(value: string | null | undefined): Platform {
	return value === "ios" ? "ios" : DEFAULT_PLATFORM;
}
