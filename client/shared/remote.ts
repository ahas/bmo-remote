// The desktop's quality choices as the desktop socket takes them (docs/api.md, 「The desktop sockets」), held by
// the bundle itself.

export const REMOTE_DESKTOP_QUALITIES = ["fast", "balanced", "sharp"] as const;

export type RemoteDesktopQuality = (typeof REMOTE_DESKTOP_QUALITIES)[number];
