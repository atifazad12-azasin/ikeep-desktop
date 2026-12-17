// Standalone (license) build = no server account: local users, no sync. Set by build.mjs (profile "standalone").
export const STANDALONE = (import.meta as any).env?.VITE_REQUIRE_LICENSE === "true";
