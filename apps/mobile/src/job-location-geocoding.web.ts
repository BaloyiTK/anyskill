import { loadGoogleMaps } from "./google-maps-loader.web";

export async function resolveJobLocationLabel(latitude: number, longitude: number): Promise<string> {
  const google = await loadGoogleMaps();
  if (!google.maps?.Geocoder) throw new Error("Google Maps address lookup is unavailable.");
  const geocoder = new google.maps.Geocoder();
  const result = await new Promise<any>((resolve, reject) => {
    geocoder.geocode({ location: { lat: latitude, lng: longitude } }, (results: any[], status: string) => {
      if (status !== "OK" || !results?.length) {
        reject(new Error("We couldn't identify a street address for this pin. Move the pin to a nearby street or search for the address."));
        return;
      }
      resolve(results[0]);
    });
  });
  const label = String(result.formatted_address ?? "").trim();
  if (!label || /^plus code/i.test(label)) {
    throw new Error("We couldn't identify a readable street address for this pin. Move the pin to a nearby street or search for the address.");
  }
  return label;
}
