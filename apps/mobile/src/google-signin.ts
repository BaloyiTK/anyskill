import { Platform } from "react-native";

type NativeGoogleSignInModule = typeof import("@react-native-google-signin/google-signin");

let configuredWebClientId: string | null = null;

/**
 * Runs Google's native account picker on Android/iOS and returns an ID token
 * for the existing AnySkill API token-verification endpoint.
 *
 * Returns null only when the user explicitly cancels the Google sheet.
 */
export async function getNativeGoogleIdToken(
  webClientId: string,
  iosClientId: string,
): Promise<string | null> {
  if (Platform.OS === "web") {
    throw new Error("Native Google sign-in is not available on web.");
  }
  if (!webClientId) {
    throw new Error("Google web OAuth client ID is missing.");
  }

  // Keep the native package out of the browser runtime. Metro resolves this
  // module only when this function is actually called on Android/iOS.
  const google = require("@react-native-google-signin/google-signin") as NativeGoogleSignInModule;

  if (configuredWebClientId !== webClientId) {
    google.GoogleSignin.configure({
      webClientId,
      ...(Platform.OS === "ios" && iosClientId ? { iosClientId } : {}),
    });
    configuredWebClientId = webClientId;
  }

  if (Platform.OS === "android") {
    await google.GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  }

  const response = await google.GoogleSignin.signIn();
  if (google.isCancelledResponse(response)) return null;
  if (!google.isSuccessResponse(response)) {
    throw new Error("Google sign-in did not complete. Please try again.");
  }

  const idToken = response.data.idToken ?? (await google.GoogleSignin.getTokens()).idToken;
  if (!idToken) {
    throw new Error("Google did not return an ID token. Check the Web OAuth client configuration.");
  }

  return idToken;
}
