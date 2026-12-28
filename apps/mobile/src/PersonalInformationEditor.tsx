import { useEffect, useRef, useState, type ReactNode } from "react";
import { Text, TextInput } from "./Typography";
import { ActivityIndicator, Modal, Pressable, ScrollView, View } from "react-native";
import { apiRequest } from "./api";

type ProfileDetails = {
  firstName?: string; lastName?: string; phone?: string; phoneDialCode?: string;
  country?: string; countryCode?: string; province?: string; city?: string; suburb?: string;
  address?: string; houseNumber?: string; postalCode?: string;
};
type CountryOption = { name: string; code: string; dialCode: string };
type AddressSuggestion = { placeId: string; label: string };
type PlaceDetails = { placeId: string; label: string; street: string; houseNumber: string; suburb: string; city: string; province: string; country: string; postcode: string; latitude: number; longitude: number };

const primary = "#207E52";
const ink = "#191F1C";
const muted = "#59645E";
const border = "#DDE5DF";

export function PersonalInformationEditor({ initial, onSaved }: { initial: ProfileDetails; onSaved: (profile: ProfileDetails) => void }) {
  const [firstName, setFirstName] = useState(initial.firstName ?? "");
  const [lastName, setLastName] = useState(initial.lastName ?? "");
  const [phone, setPhone] = useState(initial.phone ?? "");
  const [phoneDialCode, setPhoneDialCode] = useState(initial.phoneDialCode ?? "+27");
  const [country, setCountry] = useState(initial.country ?? "South Africa");
  const [countryCode, setCountryCode] = useState(initial.countryCode ?? "ZA");
  const [province, setProvince] = useState(initial.province ?? "");
  const [city, setCity] = useState(initial.city ?? "");
  const [suburb, setSuburb] = useState(initial.suburb ?? "");
  const [address, setAddress] = useState(initial.address ?? "");
  const [houseNumber, setHouseNumber] = useState(initial.houseNumber ?? "");
  const [postalCode, setPostalCode] = useState(initial.postalCode ?? "");
  const [countries, setCountries] = useState<CountryOption[]>([{ name: "South Africa", code: "ZA", dialCode: "+27" }]);
  const [regions, setRegions] = useState<string[]>([]);
  const [regionBusy, setRegionBusy] = useState(false);
  const [showCountries, setShowCountries] = useState(false);
  const [showPhoneCountries, setShowPhoneCountries] = useState(false);
  const [showRegions, setShowRegions] = useState(false);
  const [countrySearch, setCountrySearch] = useState("");
  const [phoneCountrySearch, setPhoneCountrySearch] = useState("");
  const [regionSearch, setRegionSearch] = useState("");
  const [addressQuery, setAddressQuery] = useState([initial.address, initial.suburb, initial.city, initial.province, initial.country].filter(Boolean).join(", "));
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>([]);
  const [addressBusy, setAddressBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const versionRef = useRef(0);
  const sessionRef = useRef(`profile-${Date.now()}-${Math.random().toString(36).slice(2)}`);

  useEffect(() => {
    let cancelled = false;
    fetch("https://restcountries.com/v3.1/all?fields=name,cca2,idd")
      .then((response) => { if (!response.ok) throw new Error("Country list unavailable"); return response.json(); })
      .then((items: Array<{ name?: { common?: string }; cca2?: string; idd?: { root?: string; suffixes?: string[] } }>) => {
        const parsed = items.map((item) => {
          const root = item.idd?.root ?? "";
          const suffix = item.idd?.suffixes?.length === 1 ? item.idd.suffixes[0] : "";
          return { name: item.name?.common ?? "", code: item.cca2 ?? "", dialCode: root + suffix };
        }).filter((item) => item.name && item.code && item.dialCode).sort((a, b) => a.name.localeCompare(b.name));
        if (!cancelled && parsed.length) setCountries(parsed);
      }).catch(() => {});
    return () => { cancelled = true; if (timerRef.current) clearTimeout(timerRef.current); versionRef.current += 1; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setRegions([]);
    if (!country) return;
    setRegionBusy(true);
    fetch("https://countriesnow.space/api/v0.1/countries/states", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ country }),
    }).then((response) => { if (!response.ok) throw new Error("Regions unavailable"); return response.json(); })
      .then((result: { data?: { states?: Array<{ name?: string }> } }) => {
        if (!cancelled) setRegions((result.data?.states ?? []).map((item) => item.name ?? "").filter(Boolean).sort());
      }).catch(() => { if (!cancelled) setRegions([]); })
      .finally(() => { if (!cancelled) setRegionBusy(false); });
    return () => { cancelled = true; };
  }, [country]);

  const searchAddress = (query: string) => {
    setAddressQuery(query);
    const version = ++versionRef.current;
    if (timerRef.current) clearTimeout(timerRef.current);
    if (query.trim().length < 3) { setSuggestions([]); setAddressBusy(false); return; }
    setAddressBusy(true);
    timerRef.current = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ input: query.trim(), sessionToken: sessionRef.current });
        const result = await apiRequest<{ suggestions: AddressSuggestion[] }>(`/marketplace/places/autocomplete?${params.toString()}`);
        if (version === versionRef.current) setSuggestions(result.suggestions ?? []);
      } catch (e) {
        if (version === versionRef.current) { setSuggestions([]); setError(e instanceof Error ? e.message : "Could not search for this address."); }
      } finally { if (version === versionRef.current) setAddressBusy(false); }
    }, 300);
  };

  const selectAddress = async (item: AddressSuggestion) => {
    const version = ++versionRef.current;
    if (timerRef.current) clearTimeout(timerRef.current);
    setAddressBusy(true); setError("");
    try {
      const params = new URLSearchParams({ sessionToken: sessionRef.current });
      const details = await apiRequest<PlaceDetails>(`/marketplace/places/details/${encodeURIComponent(item.placeId)}?${params.toString()}`);
      if (version !== versionRef.current) return;
      setAddress(details.street || details.label);
      setHouseNumber(details.houseNumber || "");
      setPostalCode(details.postcode || "");
      setSuburb(details.suburb || "");
      setCity(details.city || "");
      setProvince(details.province || "");
      setCountry(details.country || "");
      const matched = countries.find((entry) => entry.name.toLowerCase() === details.country.toLowerCase());
      if (matched) setCountryCode(matched.code);
      setSuggestions([]);
      setAddressQuery(details.label);
      sessionRef.current = `profile-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    } catch (e) {
      if (version === versionRef.current) setError(e instanceof Error ? e.message : "Could not load the selected address.");
    } finally { if (version === versionRef.current) setAddressBusy(false); }
  };

  const save = async () => {
    if (saving) return;
    if (!firstName.trim() || !lastName.trim()) { setError("Enter your first and last name."); return; }
    if (!phone.trim()) { setError("Enter your contact number."); return; }
    setSaving(true); setError(""); setNotice("");
    try {
      const result = await apiRequest<{ profile?: ProfileDetails }>("/profile/onboarding", {
        method: "PATCH",
        body: JSON.stringify({ profile: {
          firstName: firstName.trim(), lastName: lastName.trim(), phone: phone.trim(), phoneDialCode,
          country, countryCode, province, city, suburb, address, houseNumber, postalCode,
        } }),
      }, true);
      const saved = result.profile ?? { firstName, lastName, phone, phoneDialCode, country, countryCode, province, city, suburb, address, houseNumber, postalCode };
      onSaved(saved);
      setNotice("Your personal information has been saved.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save your personal information."); }
    finally { setSaving(false); }
  };

  const field = (label: string, value: string, change: (value: string) => void, keyboardType?: "default" | "phone-pad" | "number-pad") => (
    <View style={{ gap: 5 }}>
      <Text style={{ color: ink, fontSize: 12, fontWeight: "800" }}>{label}</Text>
      <TextInput accessibilityLabel={label} value={value} onChangeText={(next) => { change(next); setError(""); }} keyboardType={keyboardType ?? "default"} placeholder={label} placeholderTextColor="#93A099" style={inputStyle} />
    </View>
  );
  const dropdown = (label: string, value: string, placeholder: string, open: () => void, busy = false, expanded = false) => (
    <View style={{ gap: 5 }}>
      <Text style={{ color: ink, fontSize: 12, fontWeight: "800" }}>{label}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={value ? label + ", " + value : label + ", " + placeholder} accessibilityState={{ expanded }} onPress={open} style={selectStyle}>
        <Text style={{ color: value ? ink : muted, fontSize: 14, flex: 1 }}>{busy ? "Loading..." : value || placeholder}</Text>
        <Text style={{ color: primary, fontSize: 17, fontWeight: "900" }}>▾</Text>
      </Pressable>
    </View>
  );
  const closeOptionSheets = () => { setShowCountries(false); setShowPhoneCountries(false); setShowRegions(false); };
  const optionPanel = (children: ReactNode) => <Modal transparent visible animationType="slide" statusBarTranslucent onRequestClose={closeOptionSheets}>
    <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(8, 24, 30, 0.42)" }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Close selection" onPress={closeOptionSheets} style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }} />
      <View style={{ maxHeight: "78%", minHeight: 220, backgroundColor: "#FFFFFF", borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingTop: 12, paddingHorizontal: 18, paddingBottom: 24 }}>
        <View style={{ width: 38, height: 4, borderRadius: 2, backgroundColor: "#CBD5D8", alignSelf: "center", marginBottom: 14 }} />
        <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>{children}</ScrollView>
      </View>
    </View>
  </Modal>;
  const option = (label: string, onPress: () => void, key: string, selected = false) => <Pressable key={key} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }} onPress={onPress} style={{ minHeight: 48, paddingHorizontal: 14, justifyContent: "center", borderBottomWidth: 1, borderBottomColor: "#EDF1F2" }}><Text style={{ color: ink, fontSize: 14 }}>{label}</Text></Pressable>;

  return <View style={{ gap: 10 }}>
    <Text style={groupHeading}>Personal details</Text>
    {field("First name", firstName, setFirstName)}
    {field("Last name", lastName, setLastName)}
    <View style={{ gap: 5 }}>
      <Text style={{ color: ink, fontSize: 12, fontWeight: "800" }}>Contact number</Text>
      <View style={{ flexDirection: "row", gap: 7 }}>
        <Pressable accessibilityRole="button" accessibilityLabel={"Calling code " + phoneDialCode + ". Choose country"} accessibilityState={{ expanded: showPhoneCountries }} onPress={() => setShowPhoneCountries((value) => !value)} style={{ minWidth: 92, minHeight: 48, paddingHorizontal: 10, borderWidth: 1, borderColor: border, borderRadius: 9, backgroundColor: "#FFFFFF", justifyContent: "center" }}><Text style={{ color: ink, fontSize: 14 }}>{phoneDialCode} ▾</Text></Pressable>
        <TextInput accessibilityLabel="Contact number" autoComplete="tel" textContentType="telephoneNumber" value={phone} onChangeText={(value) => { setPhone(value); setError(""); }} keyboardType="phone-pad" placeholder="Phone number" placeholderTextColor="#93A099" style={[inputStyle, { flex: 1 }]} />
      </View>
      {showPhoneCountries ? optionPanel(<>
        <TextInput accessibilityLabel="Search calling code or country" value={phoneCountrySearch} onChangeText={setPhoneCountrySearch} placeholder="Search calling code or country" style={searchStyle}/>
        {countries.filter((item) => (item.name + " " + item.dialCode).toLowerCase().includes(phoneCountrySearch.toLowerCase())).slice(0, 12).map((item) => option(`${item.name} (${item.dialCode})`, () => { setPhoneDialCode(item.dialCode); setShowPhoneCountries(false); setPhoneCountrySearch(""); }, item.code, item.dialCode === phoneDialCode && item.code === countryCode))}
      </>) : null}
    </View>
    <Text style={groupHeading}>Home address</Text>
    <Text style={{ color: muted, fontSize: 10, lineHeight: 15 }}>Search and select your home address. The fields below will be populated automatically and can be edited.</Text>
    <View style={{ gap: 5 }}>
      <Text style={{ color: ink, fontSize: 12, fontWeight: "800" }}>Search home address</Text>
      <TextInput accessibilityLabel="Search home address" value={addressQuery} onChangeText={searchAddress} placeholder="Type street, building, suburb or postcode" placeholderTextColor="#93A099" style={inputStyle}/>
      {addressBusy ? <ActivityIndicator color={primary}/> : null}
      {suggestions.length ? optionPanel(suggestions.map((item, index) => option(item.label, () => void selectAddress(item), item.placeId + index))) : null}
    </View>
    {field("House / Building number", houseNumber, setHouseNumber)}
    {field("Street name", address, setAddress)}
    {field("Suburb / District", suburb, setSuburb)}
    {field("City", city, setCity)}
    {regionBusy || regions.length > 0 ? dropdown("Province / State", province, "Select province / state", () => setShowRegions((value) => !value), regionBusy, showRegions) : field("Province / State", province, setProvince)}
    {showRegions ? optionPanel(<>
      <TextInput accessibilityLabel="Search province or state" value={regionSearch} onChangeText={setRegionSearch} placeholder="Search province / state" style={searchStyle}/>
      {regions.filter((item) => item.toLowerCase().includes(regionSearch.toLowerCase())).slice(0, 14).map((item) => option(item, () => { setProvince(item); setShowRegions(false); setRegionSearch(""); }, item, item === province))}
      {!regionBusy && regions.length === 0 ? <Text style={{ color: muted, fontSize: 12, padding: 10 }}>No regions available for this country. You can enter the province manually.</Text> : null}
    </>) : null}
    {field("Postal code", postalCode, setPostalCode)}
    {dropdown("Country", country, "Select country", () => setShowCountries((value) => !value), false, showCountries)}
    {showCountries ? optionPanel(<>
      <TextInput accessibilityLabel="Search country" value={countrySearch} onChangeText={setCountrySearch} placeholder="Search country" style={searchStyle}/>
      {countries.filter((item) => item.name.toLowerCase().includes(countrySearch.toLowerCase())).slice(0, 14).map((item) => option(item.name, () => { setCountry(item.name); setCountryCode(item.code); setProvince(""); setShowCountries(false); setCountrySearch(""); }, item.code, item.code === countryCode))}
    </>) : null}
    {!!error ? <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={{ color: "#B33B3B", fontSize: 12 }}>{error}</Text> : null}
    {!!notice ? <Text accessibilityRole="status" accessibilityLiveRegion="polite" style={{ color: "#23764D", fontSize: 12, fontWeight: "700" }}>{notice}</Text> : null}
    <Pressable accessibilityRole="button" disabled={saving} onPress={() => void save()} style={{ alignSelf: "flex-start", minHeight: 48, justifyContent: "center", paddingHorizontal: 16, borderRadius: 9, backgroundColor: primary, opacity: saving ? 0.6 : 1 }}>
      <Text style={{ color: "#FFFFFF", fontSize: 12, fontWeight: "800" }}>{saving ? "Saving..." : "Save changes"}</Text>
    </Pressable>
  </View>;
}

const inputStyle = { minHeight: 48, borderWidth: 1, borderColor: border, borderRadius: 9, paddingHorizontal: 11, color: ink, fontSize: 14, backgroundColor: "#FFFFFF" } as const;
const selectStyle = { minHeight: 48, borderWidth: 1, borderColor: border, borderRadius: 9, paddingHorizontal: 11, flexDirection: "row" as const, alignItems: "center" as const, justifyContent: "space-between" as const, backgroundColor: "#FFFFFF" };
const searchStyle = { minHeight: 48, paddingHorizontal: 14, color: ink, fontSize: 16, borderBottomWidth: 1, borderBottomColor: border } as const;
const groupHeading = { color: ink, fontSize: 11, fontWeight: "900" as const, marginTop: 4 };
