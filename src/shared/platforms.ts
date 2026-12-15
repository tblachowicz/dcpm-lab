// The phones the lab emulates. Android with a Chrome-style browser comes
// first; iOS with Safari is a placeholder (DESIGN.md, "Phone emulation").

export type Platform = "android" | "ios";

export interface PlatformInfo {
	id: Platform;
	/** Operating system, as the stage labels it. */
	os: string;
	/** The browser the stand-in imitates, as the stage labels it. */
	browser: string;
	available: boolean;
}

export const PLATFORMS: Record<Platform, PlatformInfo> = {
	android: { id: "android", os: "Android", browser: "Chrome", available: true },
	ios: { id: "ios", os: "iOS", browser: "Safari", available: false },
};

export const DEFAULT_PLATFORM: Platform = "android";

export function platformFrom(value: string | null | undefined): Platform {
	return value === "ios" ? "ios" : DEFAULT_PLATFORM;
}

/** The emulated screen in CSS pixels: a common Android viewport. */
export const PHONE_VIEWPORT = { width: 412, height: 915 } as const;
