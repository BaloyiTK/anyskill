import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import { apiRequest, clearTokens, hasStoredAuthSession } from "./api";

export const PROVIDER_LOCATION_TASK = "ANYSKILL_PROVIDER_LIVE_LOCATION";
const MAX_ACCEPTED_ACCURACY_METRES = 50;
let locationUpdateInFlight = false;
let latestQueuedLocation: Location.LocationObject | null = null;

// Native task start/stop calls can overlap during app resume and availability
// changes. Serialize them so an offline action cannot be overtaken by a late start.
let locationTaskOperation: Promise<void> = Promise.resolve();
function runLocationTaskOperation(operation: () => Promise<void>): Promise<void> {
  const result = locationTaskOperation.then(operation, operation);
  locationTaskOperation = result.catch(() => undefined);
  return result;
}
// Expo replaces EXPO_OS at bundle time. Avoid importing Platform from
// react-native here: the web resolver can otherwise target a missing
// react-native-web internal export.
const IS_WEB = process.env.EXPO_OS === "web";

type ProviderLocationTaskData = {
  locations?: Location.LocationObject[];
};

if (!IS_WEB && !TaskManager.isTaskDefined(PROVIDER_LOCATION_TASK)) {
  TaskManager.defineTask<ProviderLocationTaskData>(
    PROVIDER_LOCATION_TASK,
    async ({ data, error }) => {
      console.info("[AnySkill location] Background task invoked", {
        hasError: Boolean(error),
        locationCount: data?.locations?.length ?? 0,
      });
      if (error) {
        console.error("[AnySkill location] Background task received OS error", error);
        return;
      }
      // A persisted OS task can outlive the screen that started it. Never
      // process GPS events after the user has signed out.
      if (!(await hasStoredAuthSession())) {
        latestQueuedLocation = null;
        console.info("[AnySkill location] No authenticated session; stopping background tracking");
        try {
          await stopProviderLocationUpdates();
        } catch (stopError) {
          console.error("[AnySkill location] Could not stop task without a session", stopError);
        }
        return;
      }
      if (!data?.locations?.length) {
        console.warn("[AnySkill location] Background task received no locations");
        return;
      }

      // Only the newest fix matters. Never replay an old queued position as live.
      const position = data.locations[data.locations.length - 1];
      if (!position) {
        console.warn("[AnySkill location] Newest location event was empty");
        return;
      }
      const { latitude, longitude, accuracy } = position.coords;
      if (
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        accuracy == null ||
        !Number.isFinite(accuracy) ||
        accuracy > MAX_ACCEPTED_ACCURACY_METRES
      ) {
        console.warn("[AnySkill location] GPS fix rejected", {
          hasLatitude: Number.isFinite(latitude),
          hasLongitude: Number.isFinite(longitude),
          accuracyMetres: accuracy,
          maximumAcceptedAccuracyMetres: MAX_ACCEPTED_ACCURACY_METRES,
        });
        return;
      }

      // Coalesce concurrent OS events to the newest valid fix. A slow API
      // request must never let an older queued coordinate overwrite a newer one.
      latestQueuedLocation = position;
      if (locationUpdateInFlight) return;
      locationUpdateInFlight = true;
      try {
        while (latestQueuedLocation) {
          const nextPosition = latestQueuedLocation;
          latestQueuedLocation = null;
          const nextAccuracy = nextPosition.coords.accuracy;
          console.info("[AnySkill location] Posting background GPS fix", {
            accuracyMetres: Number(nextAccuracy!.toFixed(1)),
          });
          const controller = new AbortController();
          const requestTimeout = setTimeout(() => controller.abort(), 12_000);
          try {
            const result = await apiRequest("/marketplace/provider-location/live", {
              method: "POST",
              body: JSON.stringify({
                latitude: Number(nextPosition.coords.latitude.toFixed(7)),
                longitude: Number(nextPosition.coords.longitude.toFixed(7)),
                accuracyM: Number(nextAccuracy!.toFixed(1)),
              }),
              signal: controller.signal,
            }, true);
            console.info("[AnySkill location] Background location API request succeeded", result);
          } catch (requestError) {
            console.error("[AnySkill location] Background location API request failed", requestError);
            if (requestError instanceof Error && /stops after the Seeker confirms arrival or remote readiness/i.test(requestError.message)) {
              latestQueuedLocation = null;
              console.info("[AnySkill location] Arrival confirmed; stopping background updates");
              try {
                await stopProviderLocationUpdates();
              } catch (stopError) {
                console.error("[AnySkill location] Could not stop task after arrival confirmation", stopError);
              }
              break;
            }
            if (requestError instanceof Error && /unauthorized|unauthorised|401/i.test(requestError.message)) {
              latestQueuedLocation = null;
              await clearTokens();
              try {
                await stopProviderLocationUpdates();
              } catch (stopError) {
                console.error("[AnySkill location] Could not stop task after authentication failure", stopError);
              }
              break;
            }
            // A later, newer OS fix is attempted next. Never replay this failed
            // coordinate or falsify freshness with a heartbeat.
          } finally {
            clearTimeout(requestTimeout);
          }
        }
      } finally {
        locationUpdateInFlight = false;
      }
    },
  );
}

export async function getInitialProviderLocation(): Promise<Location.LocationObject> {
  if (IS_WEB) {
    throw new Error("Live Provider location is available in the AnySkill Android and iOS apps.");
  }

  const foreground = await Location.requestForegroundPermissionsAsync();
  if (!foreground.granted) {
    throw new Error("Allow location access while using AnySkill before going online.");
  }

  // Android's user-initiated location foreground service can continue while
  // the app is backgrounded with its persistent notification. Avoid asking
  // for the broader ACCESS_BACKGROUND_LOCATION permission on Android.
  if (process.env.EXPO_OS === "ios") {
    const background = await Location.requestBackgroundPermissionsAsync();
    if (!background.granted) {
      throw new Error("Set AnySkill location access to Always so your live location can continue while the app is in the background.");
    }
  }

  const servicesEnabled = await Location.hasServicesEnabledAsync();
  if (!servicesEnabled) {
    throw new Error("Turn on your device's location services before going online.");
  }

  // A single getCurrentPositionAsync call can return the first usable fix
  // before Android has converged on an accurate GPS position. Keep listening
  // for a fresh high-accuracy fix instead of failing immediately. This uses
  // coordinates only; reverse geocoding and street names are not required.
  return new Promise<Location.LocationObject>((resolve, reject) => {
    let settled = false;
    let subscription: Location.LocationSubscription | null = null;
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      subscription?.remove();
      callback();
    };
    const timeout = setTimeout(() => {
      finish(() => reject(new Error(
        "AnySkill couldn't get a GPS fix accurate to 50 metres within 30 seconds. Move outdoors or to an area with a clearer GPS signal, then try again.",
      )));
    }, 30_000);

    void Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.High,
        timeInterval: 1_000,
        distanceInterval: 0,
        mayShowUserSettingsDialog: true,
      },
      (position) => {
        const { latitude, longitude, accuracy } = position.coords;
        if (
          !Number.isFinite(latitude) ||
          !Number.isFinite(longitude) ||
          accuracy == null ||
          !Number.isFinite(accuracy) ||
          accuracy > MAX_ACCEPTED_ACCURACY_METRES
        ) return;
        finish(() => resolve(position));
      },
    ).then((nextSubscription) => {
      if (settled) nextSubscription.remove();
      else subscription = nextSubscription;
    }).catch((error: unknown) => {
      finish(() => reject(error instanceof Error ? error : new Error("Could not read the device GPS location.")));
    });
  });
}

export async function startProviderLocationUpdates(): Promise<void> {
  if (IS_WEB) {
    throw new Error("Live Provider location tracking requires the AnySkill Android or iOS app.");
  }

  await runLocationTaskOperation(async () => {
    const alreadyStarted = await Location.hasStartedLocationUpdatesAsync(PROVIDER_LOCATION_TASK);
    if (alreadyStarted) {
      console.info("[AnySkill location] Background location updates already started");
      return;
    }

    await Location.startLocationUpdatesAsync(PROVIDER_LOCATION_TASK, {
      accuracy: Location.Accuracy.High,
      timeInterval: 15_000,
      // A 15-second heartbeat keeps location fresh for matching without the
      // unnecessary battery and API cost of requesting a fix every five seconds.
      distanceInterval: 0,
      deferredUpdatesInterval: 0,
      deferredUpdatesDistance: 0,
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      foregroundService: {
        notificationTitle: "AnySkill — You're online",
        notificationBody: "Sharing your live location so nearby service requests can reach you.",
        notificationColor: "#176B55",
        killServiceOnDestroy: false,
      },
    });
    console.info("[AnySkill location] Background location updates started");
  });
}

export async function stopProviderLocationUpdates(): Promise<void> {
  if (IS_WEB) return;
  latestQueuedLocation = null;

  await runLocationTaskOperation(async () => {
    const started = await Location.hasStartedLocationUpdatesAsync(PROVIDER_LOCATION_TASK);
    if (started) {
      await Location.stopLocationUpdatesAsync(PROVIDER_LOCATION_TASK);
      console.info("[AnySkill location] Background location updates stopped");
    }
  });
}
