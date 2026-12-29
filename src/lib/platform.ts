import { isTauri } from "@tauri-apps/api/core";

const isMobile = () => /Android|iPhone|iPad/i.test(navigator.userAgent);

export const isDesktopApp = () => isTauri() && !isMobile();
export const isMobileApp = () => isTauri() && isMobile();
