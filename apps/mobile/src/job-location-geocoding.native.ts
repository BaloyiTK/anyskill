import * as Location from "expo-location";

export async function resolveJobLocationLabel(latitude: number, longitude: number): Promise<string> {
  const results = await Location.reverseGeocodeAsync({ latitude, longitude });
  const place = results[0];
  if (!place) throw new Error("We couldn't identify a readable address for this pin. Move the pin to a nearby street or search for the address.");

  // Put the street number first so it remains visible when the field is narrow.
  const streetAddress = [place.streetNumber, place.street]
    .map((part) => part?.trim())
    .filter((part): part is string => !!part);
  if (!streetAddress.length && place.name?.trim()) streetAddress.push(place.name.trim());
  const parts = [
    ...streetAddress,
    place.district || place.subregion,
    place.city,
    place.region,
    place.postalCode,
    place.country,
  ].map((part) => part?.trim()).filter((part): part is string => !!part);
  const unique = parts.filter((part, index) => parts.indexOf(part) === index);
  const label = unique.join(", ");
  if (!label) throw new Error("We couldn't identify a readable address for this pin. Move the pin to a nearby street or search for the address.");
  return label;
}
