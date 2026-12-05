// TypeScript resolves this shared entry point for type-checking. Metro selects the
// platform-specific .web.ts or .native.ts implementation at bundle time.
export { resolveJobLocationLabel } from "./job-location-geocoding.native";
