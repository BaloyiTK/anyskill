import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { designSystem } from "./design-system";
import { Text, TextInput } from "./Typography";
import * as ImagePicker from "expo-image-picker";
import * as Crypto from "expo-crypto";
import { File, UploadType } from "expo-file-system";
import { CameraView, useCameraPermissions } from "expo-camera";
type CountryOption = { name: string; code: string; dialCode: string };
type AddressSuggestion = { placeId: string; label: string };
type PlaceAddressDetails = { placeId: string; label: string; street: string; houseNumber: string; suburb: string; city: string; province: string; country: string; postcode: string; latitude: number; longitude: number };
import { ActivityIndicator, Alert, Image, KeyboardAvoidingView, Modal, Platform, type ImageSourcePropType, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { apiRequest, authenticatedImageSource } from "./api";
import { VEHICLE_CATALOGUE } from "./vehicle-catalogue";
import { DatePickerField } from "./DatePickerField";

type Section = "Profile" | "Verification" | "Skills" | "Portfolio" | "Submit";
type AccountType = "INDIVIDUAL" | "BUSINESS";
type MarketplaceRole = "SEEKER" | "PROVIDER";
type Qualification = { name: string; attachmentUrl: string; attachmentName?: string; expiryDate?: string };
type SkillPortfolio = { title: string; description: string; links: string[]; imageUrls: string[]; linkTitle?: string; linkUrl?: string; imagePreviews?: string[] };
type SkillEntry = { category: string; description: string; yearsOfExperience: string; hourlyRate: string; perKilometreRate: string; assessmentRequired: boolean; serviceModes?: string[]; drivingServiceType?: "PASSENGER_E_HAILING" | "DELIVERY" | "OTHER" | ""; vehicleMake?: string; vehicleModel?: string; vehicleYear?: string; vehicleColour?: string; vehicleRegistration?: string; passengerCapacity?: string; regulatoryReview?: { reviewRequired: boolean; authority: string; scopeNote: string; evidenceToCheck: string[] }; licencesQualifications: Qualification[]; portfolio: SkillPortfolio[] };
type Payload = {
  profile: Record<string, string> & { marketplaceRoles?: MarketplaceRole[] };
  skills: SkillEntry[];
  portfolio: Array<{ title: string; description: string }>;
  percentage: number;
  sections: { profile: boolean; skills: boolean; portfolio: boolean };
  providerApplicationStatus?: string | null;
  skillReviewStatuses?: Array<{
    category: string;
    status: "PENDING" | "APPROVED" | "REJECTED";
    decisionReason?: string | null;
    submittedAt?: string | null;
  onboardingApprovedAt?: string | null;
  approvedSkillCount?: number;
    reviewedAt?: string | null;
  }>;
  submittedAt?: string | null;
  updatedAt?: string | null;
};

const empty: Payload = { profile: {}, skills: [], portfolio: [], percentage: 0, sections: { profile: false, skills: false, portfolio: false } };
const DRIVING_DOCUMENTS = ["Driver's Licence", "PrDP"] as const;
const withDrivingDocuments = (items: Qualification[] = []) => {
  const documents = [...items];
  for (const name of DRIVING_DOCUMENTS) {
    const aliases = name === "Driver's Licence" ? ["driver licence", "driving licence", "driver's licence"] : name === "PrDP" ? ["prdp", "professional driving permit"] : ["medical certificate"];
    if (!documents.some((item) => aliases.includes(item.name.trim().toLocaleLowerCase("en-ZA")))) documents.push({ name, attachmentUrl: "" });
  }
  return documents;
};
const emptySkill = (): SkillEntry => ({ category: "", description: "", yearsOfExperience: "", hourlyRate: "", perKilometreRate: "", assessmentRequired: true, serviceModes: ["ONSITE"], drivingServiceType: "", vehicleMake: "", vehicleModel: "", vehicleYear: "", vehicleColour: "", vehicleRegistration: "", passengerCapacity: "", licencesQualifications: [], portfolio: [] });
const SKILL_CATALOGUE = ["Plumbing","Electrical","Cleaning","Roadside Assistance","Driving","Garden Services","Locksmith","Moving Truck","Painting","Courier","Automotive","Air Conditioning","Appliance Repairs","Tiling","Welding","Carpentry","Roofing","Ceiling Installation","Flooring","Waterproofing","Gutter Cleaning","Glass and Window Repairs","Door Installation and Repairs","Garage Door Repairs","Handyman Services","Wall Partitioning","Plastering","Bricklaying","Deep Cleaning","Carpet Cleaning","Upholstery Cleaning","Window Cleaning","Lawn Mowing","Tree Trimming","Landscaping","Pool Cleaning","Pool Repairs","Pest Control","Waste Removal","Pressure Washing","Domestic Assistance","Mobile Mechanic","Car Battery Replacement","Tyre Replacement","Tyre Repairs","Car Diagnostics","Vehicle Towing","Car Wash","Car Detailing","Windscreen Repairs","Auto Electrical","Vehicle Air Conditioning","Furniture Removals","Household Moving","Small Deliveries","Heavy Goods Transport","Furniture Assembly","Driver for Hire","Refrigeration Repairs","Solar Installation","Solar Maintenance","Inverter Installation","Backup Power Systems","Generator Repairs","CCTV Installation","Alarm System Installation","Electric Fence Installation","Gate Motor Repairs","Internet and Wi-Fi Setup","Satellite Installation","Building Contractors","Home Renovations","Kitchen Renovations","Bathroom Renovations","Concrete Work","Paving","Fencing","Steel Fabrication","Cabinet Making","Decking Installation","Hairdressing","Barber Services","Makeup Services","Beauty Therapy","Massage Therapy","Personal Training","Photography","Videography","Tutoring","Computer Repairs","Event Planning","Catering","Baking","DJ Services","Sound System Hire","Event Decoration","Waitering","Security Services","Pet Grooming","Pet Sitting","Borehole Services","Septic Tank Services","Smart Home Installation","Safe Installation and Repairs","Chimney Cleaning","Drain Cleaning","Borehole Pump Repairs","Water Tank Installation","Water Filtration","Irrigation Systems","DStv Installation","Blinds and Curtain Installation","Furniture Restoration","Upholstery Repairs","Laundry and Ironing","Babysitting and Childcare","Elderly Care Assistance","House Sitting","Personal Shopping","Errand Services","Laundry Collection","Home Organisation","Cooking at Home","Moving and Packing Assistance","Computer Networking","Website Development","Graphic Design","IT Support","Data Recovery","Printing Services","Accounting and Bookkeeping","Tax Preparation","Business Consulting","Translation Services","CV Writing","Administrative Assistance","Motorcycle Repairs","Motorcycle Towing","Car Upholstery","Vehicle Spray Painting","Panel Beating","Vehicle Inspection","Car Audio Installation","Fleet Maintenance","Tailoring and Clothing Alterations","Sewing","Shoe Repairs","Photography Editing","Florists","Wedding Planning","Children's Party Services","Pet Training","Dog Walking","Pet Boarding","Accounting","Automotive Repair","Software Development","Web Development"];
const regulatoryReviewForCategory = (category: string, details?: { drivingServiceType?: string }): SkillEntry["regulatoryReview"] => {
  const value = category.trim().toLocaleLowerCase();
  const rules: Array<{ match: string[]; authority: string; scopeNote: string; evidenceToCheck: string[] }> = [
    { match: ["driving", "e-hailing", "ride-hailing"], authority: "Department of Transport / Provincial Regulatory Entity", scopeNote: "Confirm the service type. Passenger transport for reward/e-hailing requires the applicable driver permit and a valid vehicle operating licence. Delivery and other driving work have different vehicle- and goods-class requirements.", evidenceToCheck: ["Relevant driving licence", "PrDP where required for the vehicle/service class", "Vehicle operating licence for passenger/e-hailing services", "Vehicle documents and required safety equipment where applicable"] },
    { match: ["electrical", "electrician"], authority: "Department of Employment and Labour", scopeNote: "For electrical installation contracting, verify electrical contractor registration and the registered-person requirement. Not every general electrical task is installation work.", evidenceToCheck: ["Electrical contractor registration where applicable", "Registered person evidence and scope", "Trade or competency evidence"] },
    { match: ["plumbing", "plumber"], authority: "PIRB — scope-dependent", scopeNote: "Check the exact plumbing work and applicable local/by-law or contractual requirements. PIRB is useful competency evidence, not a universal statutory licence for every plumbing task.", evidenceToCheck: ["PIRB designation where applicable", "Trade test / plumbing qualification", "Scope and supervision evidence where applicable"] },
    { match: ["gas"], authority: "SAQCC Gas / Department of Employment and Labour", scopeNote: "Gas-system installation or removal must be performed by an authorised person within their registered scope.", evidenceToCheck: ["Current SAQCC Gas practitioner card", "Practitioner category matching the work", "Certificate of conformity capability where applicable"] },
    { match: ["security", "private investigator", "armed response"], authority: "PSiRA", scopeNote: "Confirm whether the activity is a regulated security service. Regulated persons and businesses must hold applicable PSiRA registration.", evidenceToCheck: ["Valid individual PSiRA registration", "Business/provider PSiRA registration where applicable", "Training and grade appropriate to the service"] },
    { match: ["healthcare", "nurse", "nursing", "doctor", "medical", "physiotherapy", "psychology", "pharmacy"], authority: "Relevant statutory health professional council", scopeNote: "Identify the profession and verify the applicable statutory council registration and scope of practice.", evidenceToCheck: ["Current registration with the relevant council", "Professional category and scope", "Practising status where applicable"] },
    { match: ["engineering"], authority: "ECSA", scopeNote: "Check whether the activity is identified engineering work requiring a registered person, and verify the category and scope.", evidenceToCheck: ["Current ECSA registration where required", "Registration category and discipline", "Scope / professional oversight arrangement"] },
    { match: ["property practitioner", "estate agent", "real estate"], authority: "PPRA", scopeNote: "For regulated property-practitioner activities, verify applicable registration and a valid Fidelity Fund Certificate.", evidenceToCheck: ["PPRA registration", "Valid Fidelity Fund Certificate where required", "Firm and practitioner status where applicable"] },
  ];
  const match = rules.find((rule) => rule.match.some((term) => value.includes(term)));
  if (match?.match.includes("driving")) {
    if (details?.drivingServiceType === "PASSENGER_E_HAILING") return { reviewRequired: true, authority: "Department of Transport / Provincial Regulatory Entity", scopeNote: "Passenger transport for reward/e-hailing requires the applicable driver licence, PrDP and a valid operating licence for the vehicle. Verify vehicle safety requirements too. AnySkill must separately register its app and platform with the NPTR; passenger/e-hailing dispatch stays disabled until that registration is confirmed and trip-based pricing is implemented.", evidenceToCheck: ["Relevant driving licence", "Valid PrDP for passenger transport", "Valid operating licence for this vehicle", "Vehicle licence disc / registration and required safety equipment"] };
    if (details?.drivingServiceType === "DELIVERY") return { reviewRequired: true, authority: "Department of Transport / Provincial Regulatory Entity", scopeNote: "Verify the delivery vehicle and goods class. A PrDP is required for the vehicle categories and goods transport covered by the National Road Traffic Act; operating permits may also apply.", evidenceToCheck: ["Relevant driving licence", "PrDP where required for the vehicle / goods class", "Vehicle licence disc / registration", "Operating permit where applicable"] };
    if (details?.drivingServiceType === "OTHER") return { reviewRequired: true, authority: "Department of Transport / Provincial Regulatory Entity", scopeNote: "Confirm the precise driving activity and vehicle class, then verify every permit required for that activity before approval.", evidenceToCheck: ["Relevant driving licence", "PrDP / operating permit where required for this activity", "Vehicle licence disc / registration"] };
  }
  return match ? { reviewRequired: true, authority: match.authority, scopeNote: match.scopeNote, evidenceToCheck: match.evidenceToCheck } : { reviewRequired: false, authority: "", scopeNote: "", evidenceToCheck: [] };
};
const colors = { ink: designSystem.colors.ink, muted: designSystem.colors.muted, primary: designSystem.colors.primary, green: designSystem.colors.accent, forest: designSystem.colors.primaryPressed, border: designSystem.colors.border, surface: designSystem.colors.surface, bg: designSystem.colors.canvas, hero: designSystem.colors.ink, soft: designSystem.colors.soft };

function MobileSelectionSheet({ visible, onClose, children }: { visible: boolean; onClose: () => void; children: ReactNode }) {
  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: "rgba(5, 23, 31, 0.46)" }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close selection" onPress={onClose} style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }} />
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1, justifyContent: "flex-end" }}>
          <View style={{ maxHeight: "82%", minHeight: 230, backgroundColor: "#FFFFFF", borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 12, paddingHorizontal: 18, paddingBottom: Platform.OS === "ios" ? 34 : 26 }}>
            <View style={{ width: 38, height: 4, borderRadius: 2, backgroundColor: "#CBD5D8", alignSelf: "center", marginBottom: 14 }} />
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>{children}</ScrollView>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

export function OnboardingScreen(p: { identityStatus: string; initialMode: MarketplaceRole; seekerRoleStatus: string; onBack: () => void; onStartVerification: () => void; onIdentityUpdated?: () => void | Promise<unknown>; onComplete: () => void | Promise<void> }) {
  const [alsoProvider, setAlsoProvider] = useState(false);
  const [profileDirty, setProfileDirty] = useState(false);
  const [skillsDirty, setSkillsDirty] = useState(false);
  const isProvider = p.initialMode === "PROVIDER" || alsoProvider;
  // Only Service Provider registration requires a skill submission and skill approval.
  const tabs: Section[] = isProvider
    ? ["Profile", "Verification", "Skills", "Submit"]
    : ["Profile", "Verification", "Submit"];
  const [active, setActive] = useState<Section>("Profile");
  const scrollViewRef = useRef<ComponentRef<typeof ScrollView>>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => scrollViewRef.current?.scrollTo({ y: 0, animated: true }));
    return () => cancelAnimationFrame(frame);
  }, [active]);
  const [onboardingSubmitted, setOnboardingSubmitted] = useState(false);
  const [pendingResubmission, setPendingResubmission] = useState(false);
  const [data, setData] = useState<Payload>(empty);
  const [accountType, setAccountType] = useState<AccountType | "">("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [phoneDialCode, setPhoneDialCode] = useState("+27");
  const [phoneCountrySearch, setPhoneCountrySearch] = useState("");
  const [showPhoneCountries, setShowPhoneCountries] = useState(false);
  const [countries, setCountries] = useState<CountryOption[]>([{ name: "South Africa", code: "ZA", dialCode: "+27" }]);
  const [countrySearch, setCountrySearch] = useState("");
  const [showCountries, setShowCountries] = useState(false);
  const [country, setCountry] = useState("South Africa");
  const [countryCode, setCountryCode] = useState("ZA");
  const [regions, setRegions] = useState<string[]>([]);
  const [regionSearch, setRegionSearch] = useState("");
  const [showRegions, setShowRegions] = useState(false);
  const [regionsBusy, setRegionsBusy] = useState(false);
  const [province, setProvince] = useState("");
  const [city, setCity] = useState("");
  const [suburb, setSuburb] = useState("");
  const [address, setAddress] = useState("");
  const [houseNumber, setHouseNumber] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [businessRegistrationNumber, setBusinessRegistrationNumber] = useState("");
  const [businessType, setBusinessType] = useState("");
  const [businessEmail, setBusinessEmail] = useState("");
  const [businessPhone, setBusinessPhone] = useState("");
  const [businessCountry, setBusinessCountry] = useState("South Africa");
  const [businessProvince, setBusinessProvince] = useState("");
  const [businessCity, setBusinessCity] = useState("");
  const [businessSuburb, setBusinessSuburb] = useState("");
  const [businessHouseNumber, setBusinessHouseNumber] = useState("");
  const [businessPostalCode, setBusinessPostalCode] = useState("");
  const [businessAddress, setBusinessAddress] = useState("");
  const [businessAddressSearchBusy, setBusinessAddressSearchBusy] = useState(false);
  const [businessAddressSearchQuery, setBusinessAddressSearchQuery] = useState("");
  const [businessAddressSuggestions, setBusinessAddressSuggestions] = useState<AddressSuggestion[]>([]);
  const businessAddressSessionToken = useRef(Crypto.randomUUID().replaceAll("-", ""));
  const businessAddressSearchVersionRef = useRef(0);
  const businessAddressSearchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [contactFirstName, setContactFirstName] = useState("");
  const [contactLastName, setContactLastName] = useState("");
  const [contactJobTitle, setContactJobTitle] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [identityStatus, setIdentityStatus] = useState(p.identityStatus);
  useEffect(() => { setIdentityStatus(p.identityStatus); }, [p.identityStatus]);
  const [idDocumentReady, setIdDocumentReady] = useState(false);
  const [idType, setIdType] = useState<"SMART_ID_CARD" | "GREEN_ID_BOOK">("SMART_ID_CARD");
  const [idFrontReady, setIdFrontReady] = useState(false);
  const [idBackReady, setIdBackReady] = useState(false);
  const [bookPage1Ready, setBookPage1Ready] = useState(false);
  const [bookPage2Ready, setBookPage2Ready] = useState(false);
  const [selfieReady, setSelfieReady] = useState(false);
  const [identityPreviews, setIdentityPreviews] = useState<Record<string, ImageSourcePropType>>({});
  const [qualificationPreviews, setQualificationPreviews] = useState<Record<string, ImageSourcePropType>>({});
  const [identityAssetIds, setIdentityAssetIds] = useState<Record<string, string | null>>({});
  const [submittedIdentityAssetIds, setSubmittedIdentityAssetIds] = useState<Record<string, string | null>>({});
  const [submittedIdType, setSubmittedIdType] = useState<"SMART_ID_CARD" | "GREEN_ID_BOOK" | null>(null);
  const [uploadingIdentityPurpose, setUploadingIdentityPurpose] = useState<string | null>(null);
  const [identityUploadPercent, setIdentityUploadPercent] = useState(0);
  const [identityUploadPhase, setIdentityUploadPhase] = useState<"uploading" | "finalising">("uploading");
  const lastIdentityProgressUpdate = useRef(0);
  const lastIdentityProgressPercent = useRef(0);
  const assetUploadInProgressRef = useRef(false);
  const identitySubmissionInProgressRef = useRef(false);
  const onboardingMutationInProgressRef = useRef(false);
  const [selfieCameraOpen, setSelfieCameraOpen] = useState(false);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const selfieCameraRef = useRef<CameraView>(null);
  const [homeLatitude, setHomeLatitude] = useState("");
  const [homeLongitude, setHomeLongitude] = useState("");
  const [addressSearchBusy, setAddressSearchBusy] = useState(false);
  const [homeAddressSearchQuery, setHomeAddressSearchQuery] = useState("");
  const [addressSuggestions, setAddressSuggestions] = useState<AddressSuggestion[]>([]);
  const homeAddressSessionToken = useRef(Crypto.randomUUID().replaceAll("-", ""));
  const homeAddressSearchVersionRef = useRef(0);
  const homeAddressSearchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [skills, setSkillsState] = useState<SkillEntry[]>([emptySkill()]);
  const setSkills = (next: SkillEntry[] | ((current: SkillEntry[]) => SkillEntry[])) => {
    setSkillsState(next);
    if (active === "Skills") setSkillsDirty(true);
  };
  const [vehiclePicker, setVehiclePicker] = useState<"make" | "model" | "year" | "colour" | null>(null);
  const [vehicleSearch, setVehicleSearch] = useState("");
  const [skillSearch, setSkillSearch] = useState("");
  const [selectedSkillIndex, setSelectedSkillIndex] = useState(0);
  const [skillFormOpen, setSkillFormOpen] = useState(false);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const loadVersionRef = useRef(0);

  const load = async () => {
    const version = ++loadVersionRef.current;
    const isCurrent = () => version === loadVersionRef.current;
    setBusy(true); setError("");
    try {
      const [result, home, verification] = await Promise.all([
        apiRequest<Payload>("/profile/onboarding", {}, true),
        apiRequest<{homeLocationLabel:string|null;homeLatitude:number|null;homeLongitude:number|null}>("/profile/location/home", {}, true).catch(() => null),
        apiRequest<{status:string;latestCase:{status:string}|null;idDocumentUploaded:boolean;idType:"SMART_ID_CARD"|"GREEN_ID_BOOK"|null;idFrontUploaded:boolean;idBackUploaded:boolean;bookPage1Uploaded:boolean;bookPage2Uploaded:boolean;selfieUploaded:boolean;previewAssetIds?:Record<string,string|null>;submittedAssetIds?:Record<string,string|null>;submittedIdType?:"SMART_ID_CARD"|"GREEN_ID_BOOK"|null}>("/identity-verification/status", {}, true).catch(() => null),
      ]);
      if (!isCurrent()) return;
      if (verification) {
        setIdentityStatus(verification.latestCase?.status ?? verification.status);
        if (verification.idType) setIdType(verification.idType);
        const stablePreviewEntries = await Promise.all(Object.entries(verification.previewAssetIds ?? {}).map(async ([purpose, assetId]) => {
          if (!assetId) return null;
          try { return [purpose, await authenticatedImageSource(`/identity-verification/media/${assetId}/content`)] as const; }
          catch { return null; }
        }));
        if (!isCurrent()) return;
        const stablePreviewMap: Record<string, ImageSourcePropType> = {};
        for (const entry of stablePreviewEntries) {
          if (entry) stablePreviewMap[entry[0]] = entry[1];
        }
        setIdentityPreviews(stablePreviewMap);
        setIdentityAssetIds(verification.previewAssetIds ?? {});
        setSubmittedIdentityAssetIds(verification.submittedAssetIds ?? {});
        setSubmittedIdType(verification.submittedIdType ?? null);
        setIdDocumentReady(verification.idDocumentUploaded); setIdFrontReady(verification.idFrontUploaded); setIdBackReady(verification.idBackUploaded); setBookPage1Ready(verification.bookPage1Uploaded); setBookPage2Ready(verification.bookPage2Uploaded); setSelfieReady(verification.selfieUploaded);
      }
      setData(result);
      setOnboardingSubmitted(Boolean(result.submittedAt));
      setPendingResubmission(Boolean(result.submittedAt && result.updatedAt && new Date(result.updatedAt).getTime() > new Date(result.submittedAt).getTime()));
      const profile = result.profile ?? {};
      setAccountType(profile.accountType === "INDIVIDUAL" || profile.accountType === "BUSINESS" ? profile.accountType : "");
      const savedRoles = Array.isArray(profile.marketplaceRoles)
        ? profile.marketplaceRoles.filter((role: unknown): role is MarketplaceRole => role === "SEEKER" || role === "PROVIDER")
        : profile.marketplaceRole === "SEEKER" || profile.marketplaceRole === "PROVIDER" ? [profile.marketplaceRole] : [p.initialMode];
      setAlsoProvider(p.initialMode === "SEEKER" && savedRoles.includes("PROVIDER"));
      setFirstName(profile.firstName ?? ""); setLastName(profile.lastName ?? ""); setPhone(profile.phone ?? "");
      setPhoneDialCode(profile.phoneDialCode ?? "+27");
      setCountry(profile.country ?? "South Africa"); setCountryCode(profile.countryCode ?? "ZA"); setProvince(profile.province ?? ""); setCity(profile.city ?? "");
      setSuburb(profile.suburb ?? ""); setAddress(profile.address ?? ""); setHouseNumber(profile.houseNumber ?? "");
      setBusinessName(profile.businessName ?? ""); setBusinessRegistrationNumber(profile.businessRegistrationNumber ?? "");
      setBusinessType(profile.businessType ?? ""); setBusinessEmail(profile.businessEmail ?? ""); setBusinessPhone(profile.businessPhone ?? "");
      setBusinessCountry(profile.businessCountry ?? "South Africa"); setBusinessProvince(profile.businessProvince ?? "");
      setBusinessCity(profile.businessCity ?? ""); setBusinessAddress(profile.businessAddress ?? "");
      setContactFirstName(profile.contactFirstName ?? ""); setContactLastName(profile.contactLastName ?? "");
      setContactJobTitle(profile.contactJobTitle ?? ""); setContactEmail(profile.contactEmail ?? ""); setContactPhone(profile.contactPhone ?? "");
      setHomeLatitude(home?.homeLatitude == null ? "" : String(home.homeLatitude));
      setHomeLongitude(home?.homeLongitude == null ? "" : String(home.homeLongitude));
      const restored: SkillEntry[] = Array.isArray(result.skills) ? (result.skills as unknown[]).map((item: any): SkillEntry => ({ category: String(item?.category ?? ""), description: String(item?.description ?? ""), yearsOfExperience: String(item?.yearsOfExperience ?? ""), hourlyRate: String(item?.hourlyRate ?? ""), perKilometreRate: String(item?.perKilometreRate ?? ""), assessmentRequired: item?.assessmentRequired === false || String(item?.category ?? "").trim().toLocaleLowerCase() === "driving" ? false : true, serviceModes: Array.isArray(item?.serviceModes) && item.serviceModes.length ? item.serviceModes : ["ONSITE"], drivingServiceType: item?.drivingServiceType === "PASSENGER_E_HAILING" || item?.drivingServiceType === "DELIVERY" || item?.drivingServiceType === "OTHER" ? item.drivingServiceType : "", vehicleMake: String(item?.vehicleMake ?? ""), vehicleModel: String(item?.vehicleModel ?? ""), vehicleYear: String(item?.vehicleYear ?? ""), vehicleColour: String(item?.vehicleColour ?? ""), vehicleRegistration: String(item?.vehicleRegistration ?? ""), passengerCapacity: String(item?.passengerCapacity ?? ""), regulatoryReview: item?.regulatoryReview && typeof item.regulatoryReview === "object" ? item.regulatoryReview : undefined, licencesQualifications: Array.isArray(item?.licencesQualifications) ? item.licencesQualifications.map((q: any) => ({ name: String(q?.name ?? ""), attachmentUrl: String(q?.attachmentUrl ?? q?.url ?? ""), expiryDate: String(q?.expiryDate ?? "") })) : Array.isArray(item?.supportingDocuments) ? item.supportingDocuments.map((q: any) => ({ name: String(q?.name ?? ""), attachmentUrl: String(q?.url ?? ""), expiryDate: String(q?.expiryDate ?? "") })) : [], portfolio: String(item?.category ?? "").trim().toLocaleLowerCase() === "driving" ? [] : Array.isArray(item?.portfolio) ? item.portfolio.map((v: any) => ({ title: String(v?.title ?? ""), description: String(v?.description ?? ""), links: Array.isArray(v?.links) ? v.links.map(String) : [], imageUrls: Array.isArray(v?.imageUrls) ? v.imageUrls.map(String) : [], linkTitle: String(v?.linkTitle ?? ""), linkUrl: String(v?.linkUrl ?? "") })) : [] })) : [];
      if (Array.isArray(result.portfolio) && result.portfolio.length) {
        const legacyPortfolio = result.portfolio.map((v: any) => ({ title: String(v?.title ?? ""), description: String(v?.description ?? ""), links: [], imageUrls: [] }));
        const portfolioSkillIndex = restored.findIndex((item: SkillEntry) => item.category.trim().toLocaleLowerCase() !== "driving");
        if (portfolioSkillIndex >= 0 && !restored.some((item: SkillEntry) => item.portfolio.length)) {
          const existingSkill = restored[portfolioSkillIndex];
          if (existingSkill) restored[portfolioSkillIndex] = { ...existingSkill, portfolio: legacyPortfolio };
        } else if (restored.length === 0) {
          restored.push({ ...emptySkill(), portfolio: legacyPortfolio });
        }
      }
      const qualificationAssetIds = restored.flatMap((skill) => skill.licencesQualifications.map((item) => item.attachmentUrl).filter((id) => /^[0-9a-f-]{36}$/i.test(id)));
      const qualificationPreviewEntries = await Promise.all([...new Set(qualificationAssetIds)].map(async (assetId) => {
        try { return [assetId, await authenticatedImageSource(`/identity-verification/provider-evidence/${assetId}/content`)] as const; }
        catch { return null; }
      }));
      if (!isCurrent()) return;
      const restoredQualificationPreviews: Record<string, ImageSourcePropType> = {};
      for (const entry of qualificationPreviewEntries) if (entry) restoredQualificationPreviews[entry[0]] = entry[1];
      setQualificationPreviews(restoredQualificationPreviews);
      setSkillsState(restored.length ? restored : [emptySkill()]);
      setSkillsDirty(false);
      setProfileDirty(false);
      // Resume at the first actionable onboarding stage using server-persisted
      // progress. Identity and skill reviews can remain pending while the
      // Service Provider completes the other required submission steps.
      const resumeProvider = p.initialMode === "PROVIDER" || savedRoles.includes("PROVIDER");
      const restoredIdentityStatus = (verification?.latestCase?.status ?? verification?.status ?? p.identityStatus).toUpperCase();
      const identityAlreadySubmitted = ["PENDING", "PENDING_REVIEW", "SUBMITTED", "IN_REVIEW", "UNDER_REVIEW", "NEEDS_INFORMATION", "APPROVED", "VERIFIED", "COMPLETE", "COMPLETED"].includes(restoredIdentityStatus);
      const restoredSkillStatuses = result.skillReviewStatuses ?? [];
      const hasSubmittedSkill = restoredSkillStatuses.some((item) => item.status === "PENDING" || item.status === "APPROVED");
      const hasRejectedSkill = restoredSkillStatuses.some((item) => item.status === "REJECTED");
      const resumeStep: Section = !result.sections?.profile
        ? "Profile"
        : !identityAlreadySubmitted
          ? "Verification"
          : resumeProvider && (!hasSubmittedSkill || hasRejectedSkill)
            ? "Skills"
            : "Submit";
      setActive(resumeStep);
    } catch (e) {
      if (isCurrent()) setError(e instanceof Error ? e.message : "Could not load your saved profile.");
    } finally {
      if (isCurrent()) setBusy(false);
    }
  };
  useEffect(() => {
    void load();
    return () => {
      loadVersionRef.current += 1;
      homeAddressSearchVersionRef.current += 1;
      businessAddressSearchVersionRef.current += 1;
      if (homeAddressSearchTimerRef.current) clearTimeout(homeAddressSearchTimerRef.current);
      if (businessAddressSearchTimerRef.current) clearTimeout(businessAddressSearchTimerRef.current);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("https://restcountries.com/v3.1/all?fields=name,cca2,idd")
      .then((response) => { if (!response.ok) throw new Error("Country list unavailable"); return response.json(); })
      .then((items: Array<{ name?: { common?: string }; cca2?: string; idd?: { root?: string; suffixes?: string[] } }>) => {
        const parsed = items.map((item) => {
          const root = item.idd?.root ?? "";
          const suffix = item.idd?.suffixes?.length === 1 ? item.idd.suffixes[0] : "";
          return { name: item.name?.common ?? "", code: item.cca2 ?? "", dialCode: root + suffix };
        }).filter((item) => item.name && item.code && item.dialCode)
          .sort((a, b) => a.name.localeCompare(b.name));
        if (!cancelled && parsed.length) {
          setCountries(parsed);
          const selected = parsed.find((item) => item.code === countryCode || item.name === country) ?? parsed.find((item) => item.code === "ZA");
          if (selected) { setCountry(selected.name); setCountryCode(selected.code); }
        }
      })
      .catch(() => { /* Keep South Africa available as the offline-safe default. */ });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setRegions([]);
    if (!country) return;
    setRegionsBusy(true);
    fetch("https://countriesnow.space/api/v0.1/countries/states", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ country }),
    })
      .then((response) => { if (!response.ok) throw new Error("Regions unavailable"); return response.json(); })
      .then((result: { data?: { states?: Array<{ name?: string }> } }) => {
        if (!cancelled) setRegions((result.data?.states ?? []).map((item) => item.name ?? "").filter(Boolean).sort());
      })
      .catch(() => { if (!cancelled) setRegions([]); })
      .finally(() => { if (!cancelled) setRegionsBusy(false); });
    return () => { cancelled = true; };
  }, [country]);

  const save = async (section: "profile" | "skills" | "portfolio"): Promise<boolean> => {
    if (onboardingMutationInProgressRef.current) return false;
    onboardingMutationInProgressRef.current = true;
    setBusy(true); setError(""); setMessage("");
    try {
      const body = section === "profile" ? { profile: {
        accountType, marketplaceRoles: p.initialMode === "PROVIDER"
          ? ["PROVIDER", "SEEKER"]
          : ["SEEKER", ...(alsoProvider ? ["PROVIDER" as const] : [])],
        firstName, lastName, phone, phoneDialCode, country, countryCode, province, city, suburb, address, houseNumber, postalCode,
        businessName, businessRegistrationNumber, businessType, businessEmail, businessPhone, businessCountry, businessProvince, businessCity, businessAddress: [businessHouseNumber, businessAddress, businessSuburb, businessPostalCode].filter(Boolean).join(", "),
        contactFirstName, contactLastName, contactJobTitle, contactEmail, contactPhone,
      } }
        : section === "skills" ? { skills: skills.filter((v) => v.category.trim()).map((v) => ({ ...v, category: v.category.trim(), licencesQualifications: v.licencesQualifications.filter((q) => q.name.trim()), portfolio: v.portfolio.filter((item) => item.title.trim() || (item.linkUrl ?? item.links[0] ?? "").trim() || item.imageUrls.length > 0).map(({ imagePreviews: _imagePreviews, ...item }) => item) })), portfolio: [] }
        : { portfolio: [] };
      const hasHomeCoordinates = section === "profile" && (homeLatitude.trim() || homeLongitude.trim());
      if (hasHomeCoordinates) {
        if (!homeLatitude.trim() || !homeLongitude.trim()) throw new Error("Choose both latitude and longitude for your Home Location.");
        if (!Number.isFinite(Number(homeLatitude)) || !Number.isFinite(Number(homeLongitude)) || Number(homeLatitude) < -90 || Number(homeLatitude) > 90 || Number(homeLongitude) < -180 || Number(homeLongitude) > 180) throw new Error("Enter valid Home Location coordinates.");
      }
      const result = await apiRequest<Payload>("/profile/onboarding", { method: "PATCH", body: JSON.stringify(body) }, true);
      setData(result);
      if (hasHomeCoordinates) {
        try {
          await apiRequest("/profile/location/home", { method: "PATCH", body: JSON.stringify({ label: [address, suburb, city, province, country].filter(Boolean).join(", ") || "Saved Home Location", latitude: Number(homeLatitude), longitude: Number(homeLongitude) }) }, true);
        } catch (locationError) {
          setMessage("Your profile details were saved, but your Home Location was not updated.");
          setError(locationError instanceof Error ? locationError.message : "Could not save your Home Location. Please retry it.");
          return false;
        }
      }
      if (section === "profile") setProfileDirty(false);
      if (section === "skills") setSkillsDirty(false);
      if (onboardingSubmitted && (section === "profile" || section === "skills")) setPendingResubmission(true);
      setMessage("Your changes have been saved as a draft.");
      return true;
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save this section."); return false; }
    finally {
      onboardingMutationInProgressRef.current = false;
      setBusy(false);
    }
  };

  const fetchAddressSuggestions = async (query: string, sessionToken: string): Promise<AddressSuggestion[]> => {
    const params = new URLSearchParams({ input: query.trim(), sessionToken });
    const result = await apiRequest<{ suggestions: AddressSuggestion[] }>(`/marketplace/places/autocomplete?${params.toString()}`);
    return result.suggestions ?? [];
  };

  const fetchSelectedPlace = async (item: AddressSuggestion, sessionToken: string): Promise<PlaceAddressDetails> => {
    const params = new URLSearchParams({ sessionToken });
    return apiRequest<PlaceAddressDetails>(
      `/marketplace/places/details/${encodeURIComponent(item.placeId)}?${params.toString()}`,
    );
  };

  const searchHomeAddress = (query: string) => {
    setHomeAddressSearchQuery(query);
    const version = ++homeAddressSearchVersionRef.current;
    if (homeAddressSearchTimerRef.current) clearTimeout(homeAddressSearchTimerRef.current);
    if (query.trim().length < 3) {
      setAddressSuggestions([]);
      setAddressSearchBusy(false);
      return;
    }
    setAddressSearchBusy(true);
    homeAddressSearchTimerRef.current = setTimeout(async () => {
      try {
        const suggestions = await fetchAddressSuggestions(query, homeAddressSessionToken.current);
        if (version === homeAddressSearchVersionRef.current) setAddressSuggestions(suggestions);
      } catch (e) {
        if (version === homeAddressSearchVersionRef.current) {
          setAddressSuggestions([]);
          setError(e instanceof Error ? e.message : "Could not search for this address.");
        }
      } finally {
        if (version === homeAddressSearchVersionRef.current) setAddressSearchBusy(false);
      }
    }, 300);
  };

  const searchBusinessAddress = (query: string) => {
    setBusinessAddressSearchQuery(query);
    const version = ++businessAddressSearchVersionRef.current;
    if (businessAddressSearchTimerRef.current) clearTimeout(businessAddressSearchTimerRef.current);
    if (query.trim().length < 3) {
      setBusinessAddressSuggestions([]);
      setBusinessAddressSearchBusy(false);
      return;
    }
    setBusinessAddressSearchBusy(true);
    businessAddressSearchTimerRef.current = setTimeout(async () => {
      try {
        const suggestions = await fetchAddressSuggestions(query, businessAddressSessionToken.current);
        if (version === businessAddressSearchVersionRef.current) setBusinessAddressSuggestions(suggestions);
      } catch (e) {
        if (version === businessAddressSearchVersionRef.current) {
          setBusinessAddressSuggestions([]);
          setError(e instanceof Error ? e.message : "Could not search for this business address.");
        }
      } finally {
        if (version === businessAddressSearchVersionRef.current) setBusinessAddressSearchBusy(false);
      }
    }, 300);
  };

  const selectAddress = async (item: AddressSuggestion) => {
    setProfileDirty(true);
    const version = ++homeAddressSearchVersionRef.current;
    if (homeAddressSearchTimerRef.current) clearTimeout(homeAddressSearchTimerRef.current);
    setAddressSearchBusy(true);
    try {
      const details = await fetchSelectedPlace(item, homeAddressSessionToken.current);
      if (version !== homeAddressSearchVersionRef.current) return;
      setAddress(details.street || details.label);
      setHouseNumber(details.houseNumber || "");
      setPostalCode(details.postcode || "");
      setSuburb(details.suburb || "");
      setCity(details.city || "");
      setProvince(details.province || "");
      setCountry(details.country || "");
      const matchedCountry = countries.find((option) => option.name.toLowerCase() === details.country.toLowerCase());
      if (matchedCountry) setCountryCode(matchedCountry.code);
      setHomeLatitude(String(details.latitude));
      setHomeLongitude(String(details.longitude));
      setAddressSuggestions([]);
      setHomeAddressSearchQuery(details.label);
      homeAddressSessionToken.current = Crypto.randomUUID().replaceAll("-", "");
      setMessage("Google address selected. Review or edit the populated address fields.");
    } catch (e) {
      if (version === homeAddressSearchVersionRef.current) {
        setError(e instanceof Error ? e.message : "Could not load the selected Google address.");
      }
    } finally {
      if (version === homeAddressSearchVersionRef.current) setAddressSearchBusy(false);
    }
  };

  const selectBusinessAddress = async (item: AddressSuggestion) => {
    setProfileDirty(true);
    const version = ++businessAddressSearchVersionRef.current;
    if (businessAddressSearchTimerRef.current) clearTimeout(businessAddressSearchTimerRef.current);
    setBusinessAddressSearchBusy(true);
    try {
      const details = await fetchSelectedPlace(item, businessAddressSessionToken.current);
      if (version !== businessAddressSearchVersionRef.current) return;
      setBusinessAddress(details.street || details.label);
      setBusinessHouseNumber(details.houseNumber || "");
      setBusinessSuburb(details.suburb || "");
      setBusinessCity(details.city || "");
      setBusinessProvince(details.province || "");
      setBusinessPostalCode(details.postcode || "");
      setBusinessCountry(details.country || "");
      setBusinessAddressSuggestions([]);
      setBusinessAddressSearchQuery(details.label);
      businessAddressSessionToken.current = Crypto.randomUUID().replaceAll("-", "");
    } catch (e) {
      if (version === businessAddressSearchVersionRef.current) {
        setError(e instanceof Error ? e.message : "Could not load the selected Google business address.");
      }
    } finally {
      if (version === businessAddressSearchVersionRef.current) setBusinessAddressSearchBusy(false);
    }
  };

  const uploadIdentityAsset = async (purpose: "ID_DOCUMENT_FRONT" | "ID_DOCUMENT_BACK" | "ID_BOOK_PAGE_1" | "ID_BOOK_PAGE_2" | "ID_SELFIE", uri: string, mimeType?: string | null, fileSize?: number | null, originalFileName?: string | null) => {
    if (assetUploadInProgressRef.current) return;
    assetUploadInProgressRef.current = true;
    setBusy(true); setError(""); setMessage("");
    let stage: "read_file" | "reserve" | "cloudinary_upload" | "confirm" = "read_file";
    try {
      // Keep the image as a native File reference so the upload can stream
      // directly from local storage without copying its bytes into JS memory.
      const file = new File(uri);
      const fileName = originalFileName ?? file.name ?? (purpose === "ID_SELFIE" ? "identity-selfie.jpg" : purpose.toLowerCase().replaceAll("_", "-") + ".jpg");
      const allowedContentTypes = ["image/jpeg", "image/png", "image/webp"];
      const extension = fileName.split(".").pop()?.toLowerCase();
      const extensionMime: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
      const contentType = [file.type, mimeType, extensionMime[extension ?? ""]]
        .map((value) => value?.toLowerCase().split(";")[0]?.trim())
        .find((value) => value && allowedContentTypes.includes(value));
      if (!contentType) throw new Error("Please use a JPEG, PNG or WebP image.");
      if (!Number.isFinite(file.size) || file.size < 1) throw new Error("The selected image could not be read.");
      stage = "reserve";
      const reservation = await apiRequest<{
        assetId: string; cloudName: string; apiKey: string; timestamp: number;
        signature: string; publicId: string; assetFolder: string; maxBytes: number;
      }>("/identity-verification/uploads", {
        method: "POST",
        body: JSON.stringify({ fileName, contentType, sizeBytes: file.size, purpose }),
      }, true);
      if (file.size > reservation.maxBytes) throw new Error("The selected image exceeds the 10 MB upload limit.");
      if (!reservation.cloudName?.trim() || !reservation.apiKey?.trim() || !reservation.signature?.trim()) {
        throw new Error("The secure upload configuration is incomplete. Please contact support.");
      }

      // Upload directly from the native app to Cloudinary using the scoped
      // signature returned by our API. The native File upload API reports real
      // byte progress without changing the working multipart upload transport.
      stage = "cloudinary_upload";
      const uploadUrl = `https://api.cloudinary.com/v1_1/${reservation.cloudName}/image/upload`;
      setUploadingIdentityPurpose(purpose);
      setIdentityUploadPercent(0);
      setIdentityUploadPhase("uploading");
      lastIdentityProgressUpdate.current = 0;
      lastIdentityProgressPercent.current = 0;
      const uploadResponse = await file.upload(uploadUrl, {
        httpMethod: "POST",
        uploadType: UploadType.MULTIPART,
        fieldName: "file",
        mimeType: contentType,
        parameters: {
          api_key: reservation.apiKey,
          timestamp: String(reservation.timestamp),
          signature: reservation.signature,
          public_id: reservation.publicId,
          folder: reservation.assetFolder,
          type: "authenticated",
          overwrite: "false",
          unique_filename: "false",
          use_filename: "false",
        },
        onProgress: ({ bytesSent, totalBytes }) => {
          if (totalBytes <= 0) return;
          const percent = Math.min(99, Math.max(0, Math.floor((bytesSent / totalBytes) * 100)));
          const now = Date.now();
          // Limit React updates to roughly 8 per second; native upload continues uninterrupted.
          if (percent > lastIdentityProgressPercent.current && now - lastIdentityProgressUpdate.current >= 120) {
            lastIdentityProgressUpdate.current = now;
            lastIdentityProgressPercent.current = percent;
            setIdentityUploadPercent(percent);
          }
        },
      });
      if (uploadResponse.status < 200 || uploadResponse.status >= 300) {
        let cloudinaryMessage = "";
        try {
          const parsed = JSON.parse(uploadResponse.body) as { error?: { message?: string } };
          cloudinaryMessage = parsed.error?.message ?? "";
        } catch {
          cloudinaryMessage = uploadResponse.body;
        }
        const providerMessage = uploadResponse.headers["x-cld-error"] || cloudinaryMessage;
        const safeProviderMessage = providerMessage.replace(/[\\r\\n\\t]+/g, " ").slice(0, 240);
        console.error("[AnySkill][IdentityUpload] Cloudinary rejected upload", {
          httpStatus: uploadResponse.status,
          providerMessage: safeProviderMessage || "No provider detail returned",
          endpoint: "/image/upload",
          uploadUrl,
          responseContentType: uploadResponse.headers["content-type"] || "unknown",
        });
        throw new Error(
          safeProviderMessage
            ? `Cloudinary rejected the upload (HTTP ${uploadResponse.status}): ${safeProviderMessage}`
            : `Cloudinary rejected the upload (HTTP ${uploadResponse.status}). Please try again.`,
        );
      }
      setIdentityUploadPercent(100);
      setIdentityUploadPhase("finalising");
      stage = "confirm";
      await apiRequest("/identity-verification/uploads/confirm", { method: "POST", body: JSON.stringify({ assetId: reservation.assetId }) }, true);
      setIdentityPreviews((current) => ({ ...current, [purpose]: { uri } }));
      setIdentityAssetIds((current) => ({ ...current, [purpose]: reservation.assetId }));
      if (purpose === "ID_DOCUMENT_FRONT") setIdFrontReady(true);
      if (purpose === "ID_DOCUMENT_BACK") setIdBackReady(true);
      if (purpose === "ID_BOOK_PAGE_1") setBookPage1Ready(true);
      if (purpose === "ID_BOOK_PAGE_2") setBookPage2Ready(true);
      if (purpose === "ID_SELFIE") {
        setSelfieReady(true);
        await p.onIdentityUpdated?.();
      }
      setIdDocumentReady(idType === "SMART_ID_CARD" ? (purpose === "ID_DOCUMENT_FRONT" || idFrontReady) && (purpose === "ID_DOCUMENT_BACK" || idBackReady) : purpose === "ID_BOOK_PAGE_1" || bookPage1Ready);
      setMessage(purpose === "ID_SELFIE" ? "Live selfie captured and uploaded securely." : "ID image uploaded securely.");
    } catch (e) {
      const message = e instanceof Error ? e.message : "Could not upload verification image.";
      const errorCode = message.toLowerCase().includes("network") || message.toLowerCase().includes("fetch") ? "network_error" : "upload_failed";
      console.error("[AnySkill][IdentityUpload] Upload failed", { stage, purpose, errorCode, message });
      void apiRequest("/identity-verification/uploads/failure", {
        method: "POST",
        body: JSON.stringify({ purpose, stage, errorCode }),
      }, true).catch((reportError) => {
        console.warn("[AnySkill][IdentityUpload] Could not report failure to API logs", reportError instanceof Error ? reportError.message : "report_failed");
      });
      setError(`Upload failed during ${stage.replace("_", " ")}: ${message}`);
    }
    finally {
      assetUploadInProgressRef.current = false;
      setBusy(false);
      setUploadingIdentityPurpose(null);
      setIdentityUploadPercent(0);
      setIdentityUploadPhase("uploading");
    }
  };

  const removeIdentityAsset = (purpose: "ID_DOCUMENT_FRONT" | "ID_DOCUMENT_BACK" | "ID_BOOK_PAGE_1" | "ID_BOOK_PAGE_2" | "ID_SELFIE") => {
    const assetId = identityAssetIds[purpose];
    if (!assetId || busy) return;
    Alert.alert("Remove uploaded image?", "This will permanently remove this image. You will need to upload it again before submitting identity verification.", [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => {
        void (async () => {
          setBusy(true); setError(""); setMessage("");
          try {
            await apiRequest<{ removed: boolean }>(`/identity-verification/uploads/${assetId}/delete`, { method: "POST" }, true);
            setIdentityPreviews((current) => { const next = { ...current }; delete next[purpose]; return next; });
            setIdentityAssetIds((current) => ({ ...current, [purpose]: null }));
            setSubmittedIdentityAssetIds({});
            setSubmittedIdType(null);
            setIdentityStatus("NOT_STARTED");
            if (purpose === "ID_DOCUMENT_FRONT") setIdFrontReady(false);
            if (purpose === "ID_DOCUMENT_BACK") setIdBackReady(false);
            if (purpose === "ID_BOOK_PAGE_1") setBookPage1Ready(false);
            if (purpose === "ID_BOOK_PAGE_2") setBookPage2Ready(false);
            if (purpose === "ID_SELFIE") setSelfieReady(false);
            if (purpose !== "ID_SELFIE") setIdDocumentReady(false);
            setMessage("Image removed. Upload a replacement when you're ready.");
            await p.onIdentityUpdated?.();
          } catch (e) {
            setError(e instanceof Error ? e.message : "Could not remove the identity image.");
          } finally { setBusy(false); }
        })();
      } },
    ]);
  };


  const uploadSkillEvidence = async (purpose: "PROVIDER_QUALIFICATION" | "PROVIDER_PORTFOLIO_IMAGE", onUploaded: (assetId: string, fileName: string, uri: string) => void) => {
    if (assetUploadInProgressRef.current) return;
    assetUploadInProgressRef.current = true;
    let busyStarted = false;
    try {
      const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.9 });
      if (picked.canceled || !picked.assets[0]) return;
      const asset = picked.assets[0];
      const file = new File(asset.uri);
      const fileName = asset.fileName ?? file.name ?? (purpose === "PROVIDER_QUALIFICATION" ? "qualification-image.jpg" : "portfolio-image.jpg");
      const extension = fileName.split(".").pop()?.toLowerCase();
      const extensionMime: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
      const contentType = [file.type, asset.mimeType, extensionMime[extension ?? ""]]
        .map((value) => value?.toLowerCase().split(";")[0]?.trim())
        .find((value) => value && ["image/jpeg", "image/png", "image/webp"].includes(value));
      if (!contentType || !Number.isFinite(file.size) || file.size < 1) throw new Error("Choose a valid JPEG, PNG or WebP image.");
      if (file.size > 10 * 1024 * 1024) throw new Error("The selected image must be 10 MB or smaller.");
      setBusy(true); busyStarted = true; setError(""); setMessage("");
      const reservation = await apiRequest<{ assetId: string; cloudName: string; apiKey: string; timestamp: number; signature: string; publicId: string; assetFolder: string; maxBytes: number }>("/identity-verification/uploads", {
        method: "POST", body: JSON.stringify({ fileName, contentType, sizeBytes: file.size, purpose }),
      }, true);
      if (file.size > reservation.maxBytes) throw new Error("The selected image exceeds the secure upload limit.");
      if (!reservation.cloudName || !reservation.signature || !reservation.apiKey) throw new Error("Secure upload is not configured. Please contact support.");
      const upload = await file.upload(`https://api.cloudinary.com/v1_1/${reservation.cloudName}/image/upload`, {
        httpMethod: "POST", uploadType: UploadType.MULTIPART, fieldName: "file", mimeType: contentType,
        parameters: { api_key: reservation.apiKey, timestamp: String(reservation.timestamp), signature: reservation.signature, public_id: reservation.publicId, folder: reservation.assetFolder, type: "authenticated", overwrite: "false", unique_filename: "false", use_filename: "false" },
      });
      if (upload.status < 200 || upload.status >= 300) throw new Error("The image upload was rejected. Please try again.");
      await apiRequest("/identity-verification/uploads/confirm", { method: "POST", body: JSON.stringify({ assetId: reservation.assetId }) }, true);
      onUploaded(reservation.assetId, fileName, asset.uri);
      setMessage("File uploaded securely.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not upload this file.");
    } finally {
      assetUploadInProgressRef.current = false;
      if (busyStarted) setBusy(false);
    }
  };

  const openIdentityUploadOptions = (purpose: "ID_DOCUMENT_FRONT" | "ID_DOCUMENT_BACK" | "ID_BOOK_PAGE_1" | "ID_BOOK_PAGE_2") => {
    Alert.alert("Add document", "Choose how you want to add this image.", [
      { text: "Take picture", onPress: () => void uploadIdentityImage(purpose, "camera") },
      { text: "Choose from gallery", onPress: () => void uploadIdentityImage(purpose, "gallery") },
      { text: "Cancel", style: "cancel" },
    ]);
  };

  const uploadIdentityImage = async (purpose: "ID_DOCUMENT_FRONT" | "ID_DOCUMENT_BACK" | "ID_BOOK_PAGE_1" | "ID_BOOK_PAGE_2", source: "camera" | "gallery" = "camera") => {
    try {
      const picked = source === "gallery"
        ? await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.85 })
        : await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.85, cameraType: ImagePicker.CameraType.back });
      if (picked.canceled || !picked.assets[0]) return;
      const asset = picked.assets[0];
      await uploadIdentityAsset(purpose, asset.uri, asset.mimeType, asset.fileSize, asset.fileName);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not select the ID image."); }
  };

  const openSelfieCamera = async () => {
    setError(""); setMessage("");
    if (!cameraPermission?.granted) {
      const permission = await requestCameraPermission();
      if (!permission.granted) { setError("Camera permission is required to take your live selfie."); return; }
    }
    setSelfieCameraOpen(true);
  };

  const captureSelfie = async () => {
    if (!selfieCameraRef.current) { setError("The front camera is not ready yet. Please try again."); return; }
    setBusy(true); setError("");
    try {
      const photo = await selfieCameraRef.current.takePictureAsync({ quality: 0.85 });
      if (!photo?.uri) throw new Error("The selfie could not be captured. Please try again.");
      setSelfieCameraOpen(false);
      await uploadIdentityAsset("ID_SELFIE", photo.uri, "image/jpeg", undefined, "identity-selfie.jpg");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not capture your selfie.");
      setBusy(false);
    }
  };

  const submitIdentityVerification = async () => {
    if (identitySubmissionInProgressRef.current) return false;
    const idComplete = idType === "SMART_ID_CARD" ? idFrontReady && idBackReady : bookPage1Ready;
    if (!idComplete || !selfieReady) { setError("Complete both required ID images and take a live selfie before continuing."); return false; }
    identitySubmissionInProgressRef.current = true;
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await apiRequest<{status:string;message?:string}>("/identity-verification/submit", { method: "POST", body: JSON.stringify({ idType }) }, true);
      setIdentityStatus(result.status);
      setSubmittedIdentityAssetIds({ ...identityAssetIds });
      setSubmittedIdType(idType);
      setMessage(result.message ?? "Your identity documents were submitted for administrator review."); return true;
    } catch (e) { setError(e instanceof Error ? e.message : "Could not submit identity verification."); return false; }
    finally {
      identitySubmissionInProgressRef.current = false;
      setBusy(false);
    }
  };

  const saveCurrent = async () => {
    if (active === "Profile") return save("profile");
    if (active === "Skills") return save("skills");
    if (active === "Portfolio") return save("skills");
    if (active === "Verification") {
      return true;
    }
    if (profileDirty && !await save("profile")) return false;
    return isProvider && skillsDirty ? save("skills") : true;
  };

  const validateProfileBeforeContinue = (): boolean => {
    const missing: string[] = [];
    const validEmail = (value: string) => /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(value.trim());
    const validPhone = (dialCode: string, number: string) => {
      const digits = `${dialCode}${number}`.replace(/\\D/g, "");
      return digits.length >= 7 && digits.length <= 15;
    };

    if (!accountType) missing.push("Account type");
    if (accountType === "INDIVIDUAL") {
      if (!firstName.trim()) missing.push("First name");
      if (!lastName.trim()) missing.push("Last name");
      if (!validPhone(phoneDialCode, phone)) missing.push("A valid phone number");
    } else if (accountType === "BUSINESS") {
      if (!businessName.trim()) missing.push("Business name");
      if (!businessType.trim()) missing.push("Business type");
      if (!validEmail(businessEmail)) missing.push("Valid business email");
      if (!validPhone("", businessPhone)) missing.push("Valid business phone number");
      if (!businessCountry.trim()) missing.push("Business country");
      if (!businessProvince.trim()) missing.push("Business province");
      if (!businessAddress.trim()) missing.push("Business address");
      if (!contactFirstName.trim()) missing.push("Contact first name");
      if (!contactLastName.trim()) missing.push("Contact last name");
      if (!contactJobTitle.trim()) missing.push("Contact job title");
      if (!validEmail(contactEmail)) missing.push("Valid contact email");
      if (!validPhone("", contactPhone)) missing.push("Valid contact phone number");
    }

    if (missing.length) {
      setError(`Complete the following profile details before continuing: ${missing.join(", ")}.`);
      setMessage("");
      return false;
    }
    return true;
  };

  const continueCurrent = async () => {
    if (active === "Profile") {
      if (!validateProfileBeforeContinue()) return;
      if (!profileDirty || await save("profile")) setActive("Verification");
      return;
    }
    if (active === "Verification") {
      // Attempt submission when the documents are ready, but a verification
      // service error must never trap the user in onboarding or be hidden.
      let identitySent = identitySubmitted;
      let identityAttemptFailed = false;
      if (identityRequirementsComplete && (!identitySubmitted || identityChanged)) {
        identitySent = await submitIdentityVerification();
        identityAttemptFailed = !identitySent;
      }
      if (!identityAttemptFailed) setError("");
      setMessage(identitySent
        ? (isProvider ? "Identity verification is submitted and may remain pending while you complete your skill submission. Marketplace access stays locked until both approvals are complete." : "Identity verification is submitted and awaiting administrator approval. You can enter AnySkill once it is approved.")
        : identityAttemptFailed
          ? "Your identity submission could not be completed. Please retry before entering AnySkill."
          : "Complete identity verification before entering AnySkill.");
      setActive(isProvider ? "Skills" : "Submit");
      return;
    }
    if (active === "Skills") {
      if (skillFormOpen) {
        if (!skillsDirty) { setSkillFormOpen(false); setSkillSearch(""); return; }
        if (!skills[selectedSkillIndex]?.category.trim()) { setError("Choose or enter a skill before saving."); return; }
        if (await save("skills")) { setSkillFormOpen(false); setSkillSearch(""); setMessage("Skill saved. You can add another skill or continue."); }
        return;
      }
      if (!skills.some((v) => v.category.trim())) { setError("Add at least one skill before continuing."); return; }
      const incompleteDrivingIndex = skills.findIndex((skill) => skill.category.trim().toLocaleLowerCase("en-ZA") === "driving" && !["PASSENGER_E_HAILING", "DELIVERY", "OTHER"].includes(String(skill.drivingServiceType ?? "")));
      if (incompleteDrivingIndex >= 0) {
        setSelectedSkillIndex(incompleteDrivingIndex);
        setSkillFormOpen(true);
        setError("Choose Passenger / e-hailing, Delivery or Other driving in the Driving skill details before continuing.");
        return;
      }
      if (!skillsDirty || await save("skills")) setActive("Submit");
      return;
    }
    if (isProvider && !skills.some((v) => v.category.trim())) {
      setError("Add at least one skill before continuing.");
      return;
    }
    if (await saveCurrent()) await submit();
  };
  const submit = async () => {
    if (onboardingMutationInProgressRef.current) return;
    onboardingMutationInProgressRef.current = true;
    setBusy(true); setError(""); setMessage("");
    try {
      // Re-read the saved sections before final submission. A successful draft
      // save or permissive submit endpoint must never mark an incomplete
      // profile as complete.
      const latest = await apiRequest<Payload>("/profile/onboarding", {}, true);
      setData(latest);
      const latestDrivingIndex = (latest.skills ?? []).findIndex((skill) => String(skill?.category ?? "").trim().toLocaleLowerCase("en-ZA") === "driving" && (
        !["PASSENGER_E_HAILING", "DELIVERY", "OTHER"].includes(String(skill?.drivingServiceType ?? "")) ||
        ![skill?.vehicleMake, skill?.vehicleModel, skill?.vehicleYear, skill?.vehicleColour, skill?.vehicleRegistration].every((value) => typeof value === "string" && value.trim()) ||
        (skill?.drivingServiceType === "PASSENGER_E_HAILING" && (!String(skill?.passengerCapacity ?? "").trim() || Number(skill?.passengerCapacity) < 1))
      ));
      if (latestDrivingIndex >= 0) {
        const driving = latest.skills?.[latestDrivingIndex];
        setActive("Skills");
        setSelectedSkillIndex(latestDrivingIndex);
        setSkillFormOpen(true);
        setError(!["PASSENGER_E_HAILING", "DELIVERY", "OTHER"].includes(String(driving?.drivingServiceType ?? ""))
          ? "Choose Passenger / e-hailing, Delivery or Other driving in the Driving skill details."
          : ![driving?.vehicleMake, driving?.vehicleModel, driving?.vehicleYear, driving?.vehicleColour, driving?.vehicleRegistration].every((value) => typeof value === "string" && value.trim())
            ? "Complete the vehicle make, model, year, colour and registration for your Driving skill."
            : "Enter the passenger capacity for your passenger / e-hailing vehicle.");
        return;
      }
      const missingSections = [
        ...(!latest.sections?.profile ? ["Profile"] : []),
        ...(!latest.sections?.skills ? ["Skills"] : []),
      ];
      if (missingSections.length > 0) {
        setOnboardingSubmitted(false);
        setMessage("Profile not complete yet.");
        setError(`Complete the following section${missingSections.length > 1 ? "s" : ""} before submitting: ${missingSections.join(", ")}.`);
        return;
      }

      const result = await apiRequest<{ message: string }>("/profile/onboarding/submit", { method: "POST", body: "{}" }, true);
      setOnboardingSubmitted(true);
      setPendingResubmission(false);
      setMessage(result.message);
      setProfileDirty(false);
      setSkillsDirty(false);
      await p.onComplete();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not submit your profile."); }
    finally {
      onboardingMutationInProgressRef.current = false;
      setBusy(false);
    }
  };

  const submittedIdentityStatuses = ["PENDING", "PENDING_REVIEW", "SUBMITTED", "IN_REVIEW", "UNDER_REVIEW", "NEEDS_INFORMATION", "APPROVED", "VERIFIED", "COMPLETE", "COMPLETED"];
  const identitySubmitted = submittedIdentityStatuses.includes(identityStatus.toUpperCase());
  const canEditIdentityEvidence = true;
  const identityRequirementsComplete = idType === "SMART_ID_CARD"
    ? idFrontReady && idBackReady && selfieReady
    : bookPage1Ready && selfieReady;
  const identityChanged = identitySubmitted && (submittedIdType !== idType || ["ID_DOCUMENT_FRONT", "ID_DOCUMENT_BACK", "ID_BOOK_PAGE_1", "ID_BOOK_PAGE_2", "ID_SELFIE"].some((key) => (identityAssetIds[key] ?? null) !== (submittedIdentityAssetIds[key] ?? null)));
  const identityApproved = ["VERIFIED", "APPROVED", "COMPLETE", "COMPLETED"].includes(identityStatus.toUpperCase());
  const verificationComplete = identityApproved && identityRequirementsComplete;
  const verificationPending = identitySubmitted && !identityApproved;
  const hasApprovedSkill = Boolean(data.skillReviewStatuses?.some((skill) => skill.status === "APPROVED"));
  const skillsPending = Boolean(data.skillReviewStatuses?.some((skill) => skill.status === "PENDING"));
  const completionStates = isProvider
    ? [Boolean(data.sections?.profile), verificationComplete, hasApprovedSkill, onboardingSubmitted]
    : [Boolean(data.sections?.profile), verificationComplete, onboardingSubmitted];
  const pendingStates = isProvider
    ? [false, verificationPending, skillsPending, false]
    : [false, verificationPending, false];
  const reviewForSkill = (category: string) => data.skillReviewStatuses?.find((item) => item.category.trim().toLocaleLowerCase("en-ZA") === category.trim().toLocaleLowerCase("en-ZA"));
  // Progress must reflect every required onboarding milestone, not only the
  // profile/skills draft sections. Verification and final submission count too.
  const completionPercentage = Math.round((completionStates.filter(Boolean).length / completionStates.length) * 100);
  const status = (key: "profile" | "skills" | "portfolio") => data.sections?.[key] ? "Complete" : "Not complete";
  const Field = (label: string, value: string, change: (v: string) => void, multiline = false, required = false) => (
    <View style={st.field} key={label}><Text style={st.label}>{label}{required && <Text style={st.requiredStar}> *</Text>}</Text><TextInput value={value} onChangeText={(next) => { if (active === "Profile") setProfileDirty(true); else if (active === "Skills") setSkillsDirty(true); change(next); }} multiline={multiline} placeholder={label} placeholderTextColor="#93A099" style={[st.input, multiline && st.multiline]} /></View>
  );

  return <View style={st.container}>
    <View style={st.hero}>
      <View style={st.heroTop}>
        <Text style={st.kicker}>ONBOARDING</Text>
      </View>
      <Text style={st.heroTitle}>Let's build your profile.</Text>
      <Text style={st.heroSubtitle}>Tell us a little about yourself so we can create the right AnySkill experience.</Text>
    </View>
    <View style={st.progressWrap}>
      <View style={st.progressMeta}>
        <View><Text style={st.stepCount}>Step {tabs.indexOf(active) + 1} of {tabs.length}</Text></View>
        <Text style={st.percentStrong}>{completionPercentage}% complete</Text>
      </View>
      <View style={st.track}><View style={[st.fill, { width: `${completionPercentage}%` }]} /></View>
      <View style={st.tabs}>
        {tabs.map((tab, index) => {
          const completed = completionStates[index];
          const pending = pendingStates[index];
          const isActive = active === tab;
          const leftConnected = index > 0 && completionStates[index - 1];
          return <Pressable key={tab} onPress={() => setActive(tab)} accessibilityRole="button" accessibilityState={{ selected: isActive }} style={st.tab}>
            <View style={st.stepRow}>
              <View style={[st.connector, index === 0 && st.connectorHidden, leftConnected && st.connectorDone]} />
              <View style={[st.stepDot, isActive && st.activeDot, pending && st.pendingDot, completed && st.doneDot]}>
                <Text style={[st.stepDotText, isActive && st.activeDotText, pending && st.pendingDotText, completed && st.doneDotText]}>{completed ? "✓" : pending ? "−" : index + 1}</Text>
              </View>
              <View style={[st.connector, index === tabs.length - 1 && st.connectorHidden, completed && st.connectorDone]} />
            </View>
            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.68} style={[st.tabText, isActive && st.activeTabText, pending && st.pendingTabText, completed && st.doneTabText]}>{tab}</Text>
          </Pressable>;
        })}
      </View>
    </View>
    <ScrollView ref={scrollViewRef} style={st.body} contentContainerStyle={{ paddingBottom: 36 }} keyboardShouldPersistTaps="handled">
      {busy && <ActivityIndicator color={colors.primary} />}
      {active === "Profile" && <>
        <Text style={st.label}>Account type<Text style={st.requiredStar}> *</Text></Text>
        <View style={st.choiceRow}>
          <Choice compact label="Individual" description="A personal profile" selected={accountType === "INDIVIDUAL"} onPress={() => { setProfileDirty(true); setAccountType("INDIVIDUAL"); }} />
          <Choice compact label="Business" description="A company or organisation" selected={accountType === "BUSINESS"} onPress={() => { setProfileDirty(true); setAccountType("BUSINESS"); }} />
        </View>
        {p.initialMode === "SEEKER" && <>
          <Text style={st.label}>Additional marketplace role</Text>
          <RoleChoice label="I also want to register as a Service Provider" description="Offer your skills and services to people using AnySkill. Add the details relevant to each skill." selected={alsoProvider} onPress={() => {
            const next = !alsoProvider;
            setProfileDirty(true);
            setAlsoProvider(next);
            // This checkbox is only rendered on the Profile step, so no step reset is needed.
          }} />
        </>}
        {accountType === "BUSINESS" ? <>
          <Text style={st.sectionHeading}>Business information</Text>
          {Field("Business name", businessName, setBusinessName, false, true)}
          {Field("Business registration number (optional)", businessRegistrationNumber, setBusinessRegistrationNumber)}
          {Field("Business type", businessType, setBusinessType, false, true)}
          {Field("Business email address", businessEmail, setBusinessEmail, false, true)}
          {Field("Business contact number", businessPhone, setBusinessPhone, false, true)}
          <Text style={st.sectionHeading}>Authorised contact person</Text>
          <Text style={st.help}>Who should AnySkill contact about this business account?</Text>
          {Field("Contact person's first name", contactFirstName, setContactFirstName, false, true)}
          {Field("Contact person's last name", contactLastName, setContactLastName, false, true)}
          {Field("Position / job title", contactJobTitle, setContactJobTitle, false, true)}
          {Field("Contact person's email address", contactEmail, setContactEmail, false, true)}
          {Field("Contact person's phone number", contactPhone, setContactPhone, false, true)}
          <Text style={st.help}>The contact person will complete identity verification in the next step.</Text>
          <Text style={st.sectionHeading}>Business address</Text>
          <Text style={st.help}>Search for the business address, then select the correct suggestion. The address details below will be populated automatically and can be edited if needed.</Text>
          <Text style={st.label}>Search business address<Text style={st.requiredStar}> *</Text></Text>
          <TextInput accessibilityLabel="Search business address" value={businessAddressSearchQuery} onChangeText={(value) => void searchBusinessAddress(value)} placeholder="Type street, building, suburb or postcode" placeholderTextColor="#93A099" style={st.input} />
          {businessAddressSearchBusy && <ActivityIndicator color={colors.primary} />}
          {businessAddressSuggestions.length > 0 && <View style={st.optionPanel}>
            {businessAddressSuggestions.map((item, index) => <Pressable key={item.label + index} accessibilityRole="button" accessibilityLabel={`Select business address ${item.label}`} style={st.option} onPress={() => selectBusinessAddress(item)}>
              <Text style={st.optionText}>{item.label}</Text>
            </Pressable>)}
          </View>}
          {Field("House / Building number", businessHouseNumber, setBusinessHouseNumber)}
          {Field("Street name", businessAddress, setBusinessAddress)}
          {Field("Suburb / District", businessSuburb, setBusinessSuburb)}
          {Field("City", businessCity, setBusinessCity)}
          {Field("Province / State", businessProvince, setBusinessProvince)}
          {Field("Postal code", businessPostalCode, setBusinessPostalCode)}
          {Field("Country", businessCountry, setBusinessCountry, false, true)}
        </> : <>
          {Field("First name", firstName, setFirstName, false, true)}{Field("Last name", lastName, setLastName, false, true)}
        <Text style={st.label}>Contact number<Text style={st.requiredStar}> *</Text></Text>
        <View style={st.inlineFields}>
          <View style={st.codeField}>
            <Pressable accessibilityRole="button" accessibilityLabel={`Calling code ${phoneDialCode}`} style={st.selectInput} onPress={() => setShowPhoneCountries((value) => !value)}><Text style={st.selectText}>{phoneDialCode} ▾</Text></Pressable>
          </View>
          <View style={st.phoneField}><TextInput accessibilityLabel="Contact number" autoComplete="tel" textContentType="telephoneNumber" value={phone} onChangeText={(value) => { setProfileDirty(true); setPhone(value); }} keyboardType="phone-pad" placeholder="Phone number" placeholderTextColor="#93A099" style={st.input} /></View>
        </View>
        <MobileSelectionSheet visible={showPhoneCountries} onClose={() => { setShowPhoneCountries(false); setPhoneCountrySearch(""); }}>
          <Text style={st.sectionHeading}>Choose calling code</Text>
          <TextInput accessibilityLabel="Search calling code or country" value={phoneCountrySearch} onChangeText={setPhoneCountrySearch} placeholder="Search calling code or country" style={st.searchInput} />
          {countries.filter((item) => (item.name + " " + item.dialCode).toLowerCase().includes(phoneCountrySearch.toLowerCase())).slice(0, 100).map((item) =>
            <Pressable key={item.code} style={st.option} onPress={() => { setProfileDirty(true); setPhoneDialCode(item.dialCode); setShowPhoneCountries(false); setPhoneCountrySearch(""); }}>
              <Text style={st.optionText}>{item.name} ({item.dialCode})</Text>
            </Pressable>)}
        </MobileSelectionSheet>
        <Text style={st.sectionHeading}>Home Address</Text>
        <Text style={st.label}>Search home address<Text style={st.requiredStar}> *</Text></Text>
        <TextInput accessibilityLabel="Search home address" value={homeAddressSearchQuery} onChangeText={(value) => void searchHomeAddress(value)} placeholder="Type street, building, suburb or postcode" placeholderTextColor="#93A099" style={st.input} />
        {addressSearchBusy && <ActivityIndicator color={colors.primary} />}
        {addressSuggestions.length > 0 && <View style={st.optionPanel}>
          {addressSuggestions.map((item, index) => <Pressable key={item.label + index} accessibilityRole="button" accessibilityLabel={`Select home address ${item.label}`} style={st.option} onPress={() => selectAddress(item)}>
            <Text style={st.optionText}>{item.label}</Text>
          </Pressable>)}
        </View>}
        {Field("House / Building number", houseNumber, setHouseNumber)}
        {Field("Street name", address, setAddress)}
        {Field("Suburb / District", suburb, setSuburb)}
        {Field("City", city, setCity)}
        {regionsBusy || regions.length > 0 ? <>
          <Text style={st.label}>Province / State</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={province ? `Province ${province}` : "Choose province or state"} style={st.selectInput} onPress={() => setShowRegions((value) => !value)}><Text style={st.selectText}>{regionsBusy ? "Loading regions..." : province || "Select province / state"} ▾</Text></Pressable>
          <MobileSelectionSheet visible={showRegions} onClose={() => { setShowRegions(false); setRegionSearch(""); }}>
            <Text style={st.sectionHeading}>Choose province / state</Text>
            <TextInput accessibilityLabel="Search province or state" value={regionSearch} onChangeText={setRegionSearch} placeholder="Search province / state" style={st.searchInput} />
            {regions.filter((item) => item.toLowerCase().includes(regionSearch.toLowerCase())).map((item) =>
              <Pressable key={item} style={st.option} onPress={() => { setProfileDirty(true); setProvince(item); setShowRegions(false); setRegionSearch(""); }}>
                <Text style={st.optionText}>{item}</Text>
              </Pressable>)}
          </MobileSelectionSheet>
        </> : Field("Province / State", province, setProvince)}
        {Field("Postal code", postalCode, setPostalCode)}
        <Text style={st.label}>Country</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={`Country ${country}. Change country`} style={st.selectInput} onPress={() => setShowCountries((value) => !value)}><Text style={st.selectText}>{country} ▾</Text></Pressable>
        <MobileSelectionSheet visible={showCountries} onClose={() => { setShowCountries(false); setCountrySearch(""); }}>
          <Text style={st.sectionHeading}>Choose country</Text>
          <TextInput accessibilityLabel="Search country" value={countrySearch} onChangeText={setCountrySearch} placeholder="Search country" style={st.searchInput} />
          {countries.filter((item) => item.name.toLowerCase().includes(countrySearch.toLowerCase())).map((item) =>
            <Pressable key={item.code} style={st.option} onPress={() => { setProfileDirty(true); setCountry(item.name); setCountryCode(item.code); setProvince(""); setShowCountries(false); setCountrySearch(""); }}>
              <Text style={st.optionText}>{item.name}</Text>
            </Pressable>)}
        </MobileSelectionSheet>
        </>}
        <Text style={st.status}>Section: {status("profile")}</Text>
      </>}
      {active === "Verification" && <>
        <Text style={st.heading}>Identity verification</Text>
        <Text style={st.help}>{isProvider ? "Service Provider accounts remain in onboarding until identity verification and at least one Service Provider skill are approved." : "Customer accounts remain in onboarding until identity verification is approved. Customers do not submit skills."}</Text>
        <View style={st.card}>
          <Text style={st.label}>Current identity status</Text>
          <Text style={st.statusValue}>{identityStatus.toLowerCase().includes("pending") || ["submitted", "in_review", "under_review"].includes(identityStatus.toLowerCase()) ? "Pending review" : identityStatus.replace(/_/g, " ")}</Text>
          {!identitySubmitted ? <Text style={st.status}>Upload the required ID images and live selfie, then submit them for review.</Text> : null}
        </View>
        <Text style={st.label}>1. Choose your South African ID type <Text style={st.requiredStar}>*</Text></Text>
        <View style={st.choiceRow}>
          <Choice label="Smart ID card" required description="Front and back of the card" selected={idType === "SMART_ID_CARD"} onPress={() => setIdType("SMART_ID_CARD")} />
          <Choice label="Green ID book" required description="Photo and details page" selected={idType === "GREEN_ID_BOOK"} onPress={() => setIdType("GREEN_ID_BOOK")} />
        </View>
        {(idType === "SMART_ID_CARD" ? [
          { purpose: "ID_DOCUMENT_FRONT" as const, label: "Front of Smart ID card", ready: idFrontReady },
          { purpose: "ID_DOCUMENT_BACK" as const, label: "Back of Smart ID card", ready: idBackReady },
        ] : [
          { purpose: "ID_BOOK_PAGE_1" as const, label: "Green ID book: photo/details page", ready: bookPage1Ready },
        ]).map((item) => {
          const isUploading = uploadingIdentityPurpose === item.purpose;
          const caseStatus = identityStatus.toLowerCase();
          const isRejected = caseStatus.includes("reject");
          const isVerified = ["verified", "approved", "identity_verified"].includes(caseStatus);
          return <View key={item.purpose} style={st.card}>
            <Text style={st.label}>{item.label} <Text style={st.requiredStar}>*</Text></Text>
            <Pressable style={st.identityImageFrame} onPress={() => openIdentityUploadOptions(item.purpose)} disabled={busy}>
              {identityPreviews[item.purpose] ? <Image source={identityPreviews[item.purpose]} style={st.identityImage} resizeMode="contain" /> : <View style={st.identityImagePlaceholder}><Text style={st.identityPlaceholderText}>Your document image will appear here</Text></View>}
              <View style={st.identityStatusBadge}><Text style={[st.identityStatusBadgeText, isRejected ? st.identityRejectedText : isVerified ? st.identityVerifiedText : st.identityPendingText]}>{isUploading ? "Uploading" : isRejected ? "Rejected" : isVerified ? "Verified" : identitySubmitted && item.ready ? "Pending review" : item.ready ? "Ready to submit" : "Required"}</Text></View>
              {item.ready && identityAssetIds[item.purpose] && canEditIdentityEvidence ? <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${item.label}`} style={st.identityDeleteButton} onPress={() => removeIdentityAsset(item.purpose)} disabled={busy}><View style={st.identityBin}><View style={st.identityBinHandle} /><View style={st.identityBinLid} /><View style={st.identityBinBody}><View style={st.identityBinLine} /><View style={st.identityBinLine} /></View></View></Pressable> : null}
                  <View style={st.identityGlassControl}>
                <View style={st.identityCameraCircle}><Text style={st.identityCameraIcon}>📷</Text></View>
                <Text style={st.identityGlassText}>{item.ready ? "CHANGE DOCUMENT" : "UPLOAD DOCUMENT"}</Text>
              </View>
            </Pressable>
            {isUploading ? <View style={st.identityProgressWrap}>
              <View style={st.identityProgressHeader}>
                <View style={st.identityProgressCopy}><ActivityIndicator size="small" color={colors.primary} /><Text style={st.identityProgressLabel}>{identityUploadPhase === "finalising" ? "Finalising secure upload..." : "Uploading document securely..."}</Text></View>
                <Text style={st.identityProgressValue}>{identityUploadPercent}%</Text>
              </View>
              <View style={st.identityProgressTrack}>
                <View style={[st.identityProgressFill, { width: `${identityUploadPercent}%` }]} />
              </View>
            </View> : null}
            {!identitySubmitted && <Text style={st.status}>{isRejected ? "Your document was not approved. Please upload it again." : item.ready ? "Uploaded — ready to submit" : "Tap the image to upload a document."}</Text>}
          </View>;
        })}
        <Text style={st.label}>2. Live selfie <Text style={st.requiredStar}>*</Text></Text>
        {selfieCameraOpen ? <View style={st.cameraFrame}>
          <CameraView ref={selfieCameraRef} style={StyleSheet.absoluteFill} facing="front" />
          <View pointerEvents="none" style={st.cameraOverlay}>
            <Text style={st.cameraHint}>Position your face inside the oval</Text>
            <View style={st.headGuide} />
            <Text style={st.cameraHint}>Keep your head straight and look at the camera</Text>
          </View>
          <View style={st.cameraControls}>
            <Pressable style={[st.cameraButton, st.cameraCancel]} onPress={() => setSelfieCameraOpen(false)} disabled={busy}><Text style={st.cameraButtonText}>Cancel</Text></Pressable>
            <Pressable style={st.cameraButton} onPress={() => void captureSelfie()} disabled={busy}><Text style={st.cameraButtonText}>{busy ? "Please wait..." : "Take selfie"}</Text></Pressable>
          </View>
        </View> : <Pressable style={st.identityImageFrame} onPress={() => void openSelfieCamera()} disabled={busy}>
          {identityPreviews.ID_SELFIE ? <Image source={identityPreviews.ID_SELFIE} style={st.identityImage} resizeMode="contain" /> : <View style={st.identityImagePlaceholder}><Text style={st.identityPlaceholderText}>Your live selfie will appear here</Text></View>}
          <View style={st.identityStatusBadge}><Text style={[st.identityStatusBadgeText, identityStatus.toLowerCase().includes("reject") ? st.identityRejectedText : ["verified", "approved", "identity_verified"].includes(identityStatus.toLowerCase()) ? st.identityVerifiedText : st.identityPendingText]}>{uploadingIdentityPurpose === "ID_SELFIE" ? "Uploading" : identityStatus.toLowerCase().includes("reject") ? "Rejected" : ["verified", "approved", "identity_verified"].includes(identityStatus.toLowerCase()) ? "Verified" : identitySubmitted && selfieReady ? "Pending review" : selfieReady ? "Ready to submit" : "Required"}</Text></View>
          {selfieReady && identityAssetIds.ID_SELFIE && canEditIdentityEvidence ? <Pressable accessibilityRole="button" accessibilityLabel="Remove selfie" style={st.identityDeleteButton} onPress={() => removeIdentityAsset("ID_SELFIE")} disabled={busy}><View style={st.identityBin}><View style={st.identityBinHandle} /><View style={st.identityBinLid} /><View style={st.identityBinBody}><View style={st.identityBinLine} /><View style={st.identityBinLine} /></View></View></Pressable> : null}
          <View style={st.identityGlassControl}>
            <View style={st.identityCameraCircle}><Text style={st.identityCameraIcon}>📷</Text></View>
            <Text style={st.identityGlassText}>{selfieReady ? "RETAKE SELFIE" : "TAKE LIVE SELFIE"}</Text>
          </View>
        </Pressable>}
        {uploadingIdentityPurpose === "ID_SELFIE" ? <View style={st.identityProgressWrap}>
          <View style={st.identityProgressHeader}>
            <View style={st.identityProgressCopy}><ActivityIndicator size="small" color={colors.primary} /><Text style={st.identityProgressLabel}>{identityUploadPhase === "finalising" ? "Finalising secure upload..." : "Uploading selfie securely..."}</Text></View>
            <Text style={st.identityProgressValue}>{identityUploadPercent}%</Text>
          </View>
          <View style={st.identityProgressTrack}><View style={[st.identityProgressFill, { width: `${identityUploadPercent}%` }]} /></View>
        </View> : null}
        {!identitySubmitted ? <Text style={st.status}>{selfieReady ? "Live selfie uploaded — awaiting submission" : "Live selfie required"}</Text> : null}
      </>}
      {active === "Skills" && <>
        <Text style={st.heading}>Your skills & expertise</Text>
        {!skillFormOpen ? <>
          <Text style={st.help}>Review the skills you have added and their approval status. Add another skill whenever you need to.</Text>
          {skills.filter((skill) => skill.category.trim()).length ? skills.map((skill, index) => {
            if (!skill.category.trim()) return null;
            const review = reviewForSkill(skill.category);
            const reviewLabel = review?.status === "APPROVED" ? "Approved" : review?.status === "REJECTED" ? "Changes required" : review?.status === "PENDING" ? "Pending review" : "Not submitted";
            const experience = skill.yearsOfExperience.trim() || "Experience not added";
            const rate = skill.category.trim().toLocaleLowerCase() === "driving"
              ? (skill.perKilometreRate.trim() ? `R${skill.perKilometreRate}/km` : "Rate not added")
              : (skill.hourlyRate.trim() ? `R${skill.hourlyRate}/hour` : "Rate not added");
            return <View key={`submitted-skill-${index}`} style={st.submittedSkillCard}>
              <View style={st.submittedSkillTop}>
                <Text style={st.submittedSkillName}>{skill.category}</Text>
                <Text style={[st.submittedSkillStatus, review?.status === "APPROVED" ? st.submittedSkillApproved : review?.status === "REJECTED" ? st.submittedSkillRejected : st.submittedSkillPending]}>{reviewLabel}</Text>
              </View>
              <Text style={st.submittedSkillMeta}>{experience}  ·  {rate}</Text>
              {review?.decisionReason ? <Text style={st.skillReviewReason}>{review.decisionReason}</Text> : null}
              <Pressable style={st.submittedSkillEdit} onPress={() => { setSelectedSkillIndex(index); setSkillSearch(""); setSkillFormOpen(true); }}>
                <Text style={st.submittedSkillEditText}>View / Edit skill</Text>
              </Pressable>
            </View>;
          }) : <View style={st.emptySkillsState}><Text style={st.emptySkillsTitle}>No skills added yet</Text><Text style={st.help}>Add your first skill to continue with Service Provider onboarding.</Text></View>}
          <Action label="＋ Add skill" onPress={() => { const existingEmpty = skills.findIndex((skill) => !skill.category.trim()); const index = existingEmpty >= 0 ? existingEmpty : skills.length; if (existingEmpty < 0) setSkills((all) => [...all, emptySkill()]); setSelectedSkillIndex(index); setSkillSearch(""); setSkillFormOpen(true); setError(""); setMessage(""); }} disabled={busy}/>
          <Text style={st.status}>Section: {status("skills")}</Text>
        </> : <>
          <Pressable accessibilityRole="button" accessibilityLabel="Back to submitted skills" onPress={() => { setSkillFormOpen(false); setSkillSearch(""); setError(""); }} style={st.skillFormBack}><Text style={st.skillFormBackText}>‹ Back to submitted skills</Text></Pressable>
          <Text style={st.help}>Enter the details for this skill. Your existing skills remain saved separately.</Text>
        {skills[selectedSkillIndex] ? (() => {
          const skill = skills[selectedSkillIndex];
          const skillReview = reviewForSkill(skill.category);
          const updateSkill = (patch: Partial<SkillEntry>) => setSkills((all) => all.map((item, index) => index === selectedSkillIndex ? { ...item, ...patch } : item));
          const experienceOptions = ["1–2 years", "3–5 years", "6–10 years", "10+ years"];
          const chooseDrivingServiceType = (serviceType: "PASSENGER_E_HAILING" | "DELIVERY" | "OTHER") => {
            const requiredNames = serviceType === "PASSENGER_E_HAILING"
              ? ["Driver's Licence", "PrDP", "Medical Certificate", "Vehicle operating licence", "Vehicle licence disc"]
              : [...DRIVING_DOCUMENTS];
            const qualifications = withDrivingDocuments(skill.licencesQualifications);
            for (const name of requiredNames) {
              if (!qualifications.some((item) => item.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase())) {
                qualifications.push({ name, attachmentUrl: "", expiryDate: "" });
              }
            }
            const regulatoryReview = regulatoryReviewForCategory(skill.category, { drivingServiceType: serviceType });
            updateSkill({ drivingServiceType: serviceType, licencesQualifications: qualifications, ...(regulatoryReview ? { regulatoryReview } : {}) });
          };
          return <>
            {isProvider && skill.category.trim().toLocaleLowerCase() === "driving" ? <View style={st.card}>
              <Text style={st.sectionHeading}>Driving service details</Text>
              <Text style={st.label}>Service type (required)</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {([
                  { value: "PASSENGER_E_HAILING", label: "Passenger / e-hailing" },
                  { value: "DELIVERY", label: "Delivery" },
                  { value: "OTHER", label: "Other driving" },
                ] as const).map((choice) => {
                  const selected = skill.drivingServiceType === choice.value;
                  return <Pressable key={choice.value} accessibilityRole="radio" accessibilityState={{ selected }} onPress={() => chooseDrivingServiceType(choice.value)} style={[st.selectInput, { flexGrow: 1, flexBasis: "30%", borderColor: selected ? colors.primary : colors.border, backgroundColor: selected ? colors.primary : colors.surface, alignItems: "center", justifyContent: "center" }]}>
                    <Text style={[st.selectText, { color: selected ? "#FFFFFF" : colors.ink, textAlign: "center" }]}>{choice.label}</Text>
                  </Pressable>;
                })}
              </View>
              <Text style={st.label}>Vehicle make</Text>
              <Pressable accessibilityRole="button" accessibilityLabel={skill.vehicleMake ? `Vehicle make ${skill.vehicleMake}` : "Choose vehicle make"} style={st.selectInput} onPress={() => { setVehiclePicker(vehiclePicker === "make" ? null : "make"); setVehicleSearch(""); }}>
                <Text style={st.selectText}>{skill.vehicleMake || "Select vehicle make"}</Text>
              </Pressable>
              <MobileSelectionSheet visible={vehiclePicker === "make"} onClose={() => { setVehiclePicker(null); setVehicleSearch(""); }}>
                <Text style={st.sectionHeading}>Choose vehicle make</Text>
                <TextInput value={vehicleSearch} onChangeText={setVehicleSearch} placeholder="Search all makes..." placeholderTextColor="#93A099" style={st.searchInput}/>
                {VEHICLE_CATALOGUE.makes.filter((name) => name.toLowerCase().includes(vehicleSearch.trim().toLowerCase())).slice(0, 100).map((name) => <Pressable key={name} style={st.option} onPress={() => { updateSkill({ vehicleMake: name, vehicleModel: "" }); setVehiclePicker(null); setVehicleSearch(""); }}><Text style={st.optionText}>{name}</Text></Pressable>)}
                <Pressable style={st.option} onPress={() => { updateSkill({ vehicleMake: "", vehicleModel: "" }); setVehiclePicker(null); setVehicleSearch(""); }}><Text style={st.optionText}>Not listed — enter manually</Text></Pressable>
              </MobileSelectionSheet>
              {Field("Or enter make manually", skill.vehicleMake ?? "", (value) => updateSkill({ vehicleMake: value, vehicleModel: "" }))}
              <Text style={st.label}>Vehicle model</Text>
              <Pressable accessibilityRole="button" accessibilityLabel={skill.vehicleModel ? `Vehicle model ${skill.vehicleModel}` : "Choose vehicle model"} style={st.selectInput} disabled={!skill.vehicleMake} onPress={() => { setVehiclePicker(vehiclePicker === "model" ? null : "model"); setVehicleSearch(""); }}>
                <Text style={[st.selectText, !skill.vehicleMake && { color: colors.muted }]}>{skill.vehicleModel || (skill.vehicleMake ? "Select vehicle model" : "Select a make first")}</Text>
              </Pressable>
              <MobileSelectionSheet visible={vehiclePicker === "model"} onClose={() => { setVehiclePicker(null); setVehicleSearch(""); }}>
                <Text style={st.sectionHeading}>Choose vehicle model</Text>
                <TextInput value={vehicleSearch} onChangeText={setVehicleSearch} placeholder="Search models for this make..." placeholderTextColor="#93A099" style={st.searchInput}/>
                {(VEHICLE_CATALOGUE.modelsByMake[skill.vehicleMake as keyof typeof VEHICLE_CATALOGUE.modelsByMake] ?? []).filter((name) => name.toLowerCase().includes(vehicleSearch.trim().toLowerCase())).slice(0, 100).map((name) => <Pressable key={name} style={st.option} onPress={() => { updateSkill({ vehicleModel: name }); setVehiclePicker(null); setVehicleSearch(""); }}><Text style={st.optionText}>{name}</Text></Pressable>)}
                <Pressable style={st.option} onPress={() => { updateSkill({ vehicleModel: "" }); setVehiclePicker(null); setVehicleSearch(""); }}><Text style={st.optionText}>Not listed — enter manually</Text></Pressable>
              </MobileSelectionSheet>
              {Field("Or enter model manually", skill.vehicleModel ?? "", (value) => updateSkill({ vehicleModel: value }))}
              <Text style={st.label}>Vehicle year</Text>
              <Pressable accessibilityRole="button" accessibilityLabel={skill.vehicleYear ? `Vehicle year ${skill.vehicleYear}` : "Choose vehicle year"} style={st.selectInput} onPress={() => { setVehiclePicker(vehiclePicker === "year" ? null : "year"); setVehicleSearch(""); }}>
                <Text style={st.selectText}>{skill.vehicleYear || `Select year (2010–${new Date().getFullYear()})`}</Text>
              </Pressable>
              <MobileSelectionSheet visible={vehiclePicker === "year"} onClose={() => setVehiclePicker(null)}>
                <Text style={st.sectionHeading}>Choose vehicle year</Text>
                {Array.from({ length: new Date().getFullYear() - 2009 }, (_, index) => String(new Date().getFullYear() - index)).map((year) => <Pressable key={year} accessibilityRole="button" accessibilityLabel={`Select vehicle year ${year}`} accessibilityState={{ selected: skill.vehicleYear === year }} style={st.option} onPress={() => { updateSkill({ vehicleYear: year }); setVehiclePicker(null); }}><Text style={st.optionText}>{year}</Text></Pressable>)}
              </MobileSelectionSheet>
              <Text style={st.label}>Vehicle colour</Text>
              <Pressable accessibilityRole="button" accessibilityLabel={skill.vehicleColour ? `Vehicle colour ${skill.vehicleColour}` : "Choose vehicle colour"} style={[st.selectInput, { flexDirection: "row", alignItems: "center", gap: 10 }]} onPress={() => { setVehiclePicker(vehiclePicker === "colour" ? null : "colour"); setVehicleSearch(""); }}>
                <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: ({"White":"#FFFFFF","Black":"#111111","Silver":"#C0C0C0","Grey":"#808080","Red":"#D32F2F","Blue":"#1565C0","Brown":"#795548","Beige":"#D8C3A5","Green":"#2E7D32","Yellow":"#FDD835","Orange":"#EF6C00","Gold":"#D4AF37","Maroon":"#800000","Purple":"#7B1FA2"} as Record<string,string>)[skill.vehicleColour ?? ""] ?? "#E5E7EB", borderWidth: 1, borderColor: "#AAB4C0" }}/>
                <Text style={st.selectText}>{skill.vehicleColour || "Select vehicle colour"}</Text>
              </Pressable>
              <MobileSelectionSheet visible={vehiclePicker === "colour"} onClose={() => setVehiclePicker(null)}>
                <Text style={st.sectionHeading}>Choose vehicle colour</Text>
                {["White","Black","Silver","Grey","Red","Blue","Brown","Beige","Green","Yellow","Orange","Gold","Maroon","Purple","Other"].map((name) => {
                  const swatch = ({"White":"#FFFFFF","Black":"#111111","Silver":"#C0C0C0","Grey":"#808080","Red":"#D32F2F","Blue":"#1565C0","Brown":"#795548","Beige":"#D8C3A5","Green":"#2E7D32","Yellow":"#FDD835","Orange":"#EF6C00","Gold":"#D4AF37","Maroon":"#800000","Purple":"#7B1FA2"} as Record<string,string>)[name] ?? "#E5E7EB";
                  return <Pressable key={name} accessibilityRole="button" accessibilityLabel={`Select vehicle colour ${name}`} accessibilityState={{ selected: skill.vehicleColour === name }} style={[st.option, { flexDirection: "row", alignItems: "center", gap: 10 }]} onPress={() => { updateSkill({ vehicleColour: name }); setVehiclePicker(null); }}>
                    <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: swatch, borderWidth: 1, borderColor: "#AAB4C0" }}/><Text style={st.optionText}>{name}</Text>
                  </Pressable>;
                })}
              </MobileSelectionSheet>
              {Field("Vehicle registration number", skill.vehicleRegistration ?? "", (value) => updateSkill({ vehicleRegistration: value }))}
              {skill.drivingServiceType === "PASSENGER_E_HAILING" ? Field("Passenger capacity (excluding driver)", skill.passengerCapacity ?? "", (value) => updateSkill({ passengerCapacity: value })) : null}
              <Text style={st.help}>Vehicle catalogue includes global make/model data; availability may differ in South Africa. Use manual entry if your vehicle is not listed. Select a model year from 2010 onward. Attach the relevant driver, permit and vehicle documents in Licences & qualifications below. The exact requirements depend on the service and vehicle class.</Text>
            </View> : null}
            <View style={st.card}>
              <View style={st.inlineFields}><Text style={st.sectionHeading}>Your skills</Text>{skills.length > 1 ? <Pressable accessibilityRole="button" accessibilityLabel={`Remove skill ${skills[selectedSkillIndex]?.category || ""}`} onPress={() => { setSkills((all) => all.filter((_, index) => index !== selectedSkillIndex)); setSelectedSkillIndex(Math.max(0, selectedSkillIndex - 1)); }}><Text style={st.error}>Remove skill</Text></Pressable> : null}</View>
              {skillReview ? <View style={st.skillReviewCard}>
                <Text style={st.skillReviewTitle}>Skill review: {skillReview.status === "APPROVED" ? "Approved" : skillReview.status === "REJECTED" ? "Changes required" : "Pending review"}</Text>
                {skillReview.decisionReason ? <Text style={st.skillReviewReason}>{skillReview.decisionReason}</Text> : null}
                {skillReview.reviewedAt ? <Text style={st.skillReviewMeta}>Reviewed {new Date(skillReview.reviewedAt).toLocaleDateString()}</Text> : null}
              </View> : <Text style={st.status}>Not yet submitted for skill review.</Text>}
              <Text style={st.label}>Find a skill or add your own</Text>
              <View style={st.searchField}><Text style={st.searchGlyph}>⌕</Text><TextInput accessibilityLabel="Search or enter a skill category" value={skill.category} onChangeText={(value) => { const regulatoryReview = regulatoryReviewForCategory(value, skill.drivingServiceType ? { drivingServiceType: skill.drivingServiceType } : undefined); updateSkill({ category: value, assessmentRequired: value.trim().toLocaleLowerCase() === "driving" ? false : skill.category.trim().toLocaleLowerCase() === "driving" ? true : skill.assessmentRequired, ...(value.trim().toLocaleLowerCase() === "driving" ? { portfolio: [], licencesQualifications: withDrivingDocuments(skill.licencesQualifications) } : {}), ...(regulatoryReview ? { regulatoryReview } : {}) }); setSkillSearch(value); }} placeholder="Search skills, e.g. Electrical" placeholderTextColor="#93A099" style={st.searchFieldInput}/></View>
              {skillSearch.trim() ? <View style={st.optionPanel}>{SKILL_CATALOGUE.filter((name) => name.toLowerCase().includes(skillSearch.toLowerCase()) && !skills.some((item, index) => index !== selectedSkillIndex && item.category.trim().toLowerCase() === name.toLowerCase())).slice(0, 6).map((name) => <Pressable key={name} accessibilityRole="button" accessibilityLabel={"Select skill " + name} style={st.option} onPress={() => { const regulatoryReview = regulatoryReviewForCategory(name, skill.drivingServiceType ? { drivingServiceType: skill.drivingServiceType } : undefined); updateSkill({ category: name, assessmentRequired: name.toLocaleLowerCase() === "driving" ? false : skill.category.trim().toLocaleLowerCase() === "driving" ? true : skill.assessmentRequired, ...(name.toLocaleLowerCase() === "driving" ? { portfolio: [], licencesQualifications: withDrivingDocuments(skill.licencesQualifications) } : {}), ...(regulatoryReview ? { regulatoryReview } : {}) }); setSkillSearch(""); }}><Text style={st.optionText}>{name}</Text></Pressable>)}<Text style={st.optionHint}>Not listed? Keep your own skill name.</Text></View> : null}
              {Field("Skill overview / description", skill.description, (value) => updateSkill({ description: value }), true)}
              {isProvider && skill.category.trim().toLocaleLowerCase() !== "driving" ? <>
                <Text style={st.label}>Hourly rate (ZAR)</Text>
                <TextInput accessibilityLabel="Hourly rate in South African rand" value={skill.hourlyRate} onChangeText={(value) => updateSkill({ hourlyRate: value.replace(/[^0-9.]/g, "") })} placeholder="e.g. 350.00" keyboardType="decimal-pad" placeholderTextColor="#93A099" style={st.searchFieldInput}/>
                <Text style={st.help}>Set the hourly rate for this skill. You can change it later under Profile → My Skills.</Text>
              </> : null}
              {isProvider && skill.category.trim().toLocaleLowerCase() === "driving" ? <>
                <Text style={st.label}>Your rate per kilometre (ZAR)</Text>
                <TextInput accessibilityLabel="Rate per kilometre in South African rand" value={skill.perKilometreRate} onChangeText={(value) => updateSkill({ perKilometreRate: value.replace(/[^0-9.]/g, "") })} placeholder="e.g. 8.50" keyboardType="decimal-pad" placeholderTextColor="#93A099" style={st.searchFieldInput}/>
                <Text style={st.help}>Set the amount you charge for each kilometre travelled.</Text>
              </> : null}
              {isProvider ? <>
                <Text style={st.label}>Service modes for this skill</Text>
                <View style={{ flexDirection: "row", gap: 6 }}>
                  {(["ONSITE", "REMOTE", "EITHER"] as const).map((mode) => <Pressable key={mode} accessibilityRole="checkbox" accessibilityLabel={mode === "ONSITE" ? "On-site service" : mode === "REMOTE" ? "Remote service" : "Either service mode"} accessibilityState={{ checked: (skill.serviceModes ?? ["ONSITE"]).includes(mode) }} onPress={() => { const current = skill.serviceModes ?? ["ONSITE"]; const selected = current.includes(mode); const next = selected ? current.filter((item) => item !== mode) : [...current.filter((item) => item !== "EITHER" && mode !== "EITHER"), mode]; updateSkill({ serviceModes: next.length ? next : [mode] }); }} style={{ flex: 1, minHeight: 48, borderWidth: 1, borderColor: (skill.serviceModes ?? ["ONSITE"]).includes(mode) ? colors.primary : colors.border, backgroundColor: (skill.serviceModes ?? ["ONSITE"]).includes(mode) ? colors.soft : "#FFFFFF", alignItems: "center", justifyContent: "center" }}><Text style={{ color: colors.ink, fontSize: 10, fontWeight: "800" }}>{mode === "ONSITE" ? "On-site" : mode === "REMOTE" ? "Remote" : "Either"}</Text></Pressable>)}
                </View>
              </> : null}
              {isProvider && skill.category.trim().toLocaleLowerCase() !== "driving" ? <>
              <Text style={st.label}>Job assessment</Text>
              <View style={st.assessmentSetting}>
                <Text style={st.assessmentSettingTitle}>Required before work begins</Text>
                <Text style={st.assessmentSettingHint}>Choose whether this skill needs a work assessment before the final price is submitted.</Text>
                <View style={{ flexDirection: "row", gap: 7, marginTop: 8 }}>
                  {[{ value: true, label: "Required" }, { value: false, label: "Not required" }].map((choice) => <Pressable key={String(choice.value)} accessibilityRole="radio" accessibilityState={{ selected: skill.assessmentRequired === choice.value }} onPress={() => updateSkill({ assessmentRequired: choice.value })} style={{ flex: 1, minHeight: 48, borderWidth: 1, borderColor: skill.assessmentRequired === choice.value ? colors.primary : colors.border, backgroundColor: skill.assessmentRequired === choice.value ? colors.soft : "#FFFFFF", alignItems: "center", justifyContent: "center" }}><Text style={{ color: colors.ink, fontSize: 10, fontWeight: "800" }}>{choice.label}</Text></Pressable>)}
                </View>
              </View>
              </> : null}
              <Text style={st.label}>Years of experience</Text>
              <View style={st.experienceOptions}>{experienceOptions.map((option) => <Pressable key={option} accessibilityRole="button" accessibilityState={{ selected: skill.yearsOfExperience === option }} onPress={() => updateSkill({ yearsOfExperience: option })} style={[st.experienceOption, skill.yearsOfExperience === option && st.experienceOptionSelected]}><Text style={[st.experienceOptionText, skill.yearsOfExperience === option && st.experienceOptionTextSelected]}>{option}</Text></Pressable>)}</View>
            </View>
            {isProvider ? <View style={st.card}>
              <Text style={st.sectionHeading}>Licences & qualifications</Text>
              <Text style={st.help}>Add each qualification separately and attach its supporting document.</Text>
              {skill.licencesQualifications.map((qualification, index) => <View key={`qualification-${selectedSkillIndex}-${index}`} style={st.evidenceCard}>
                {skill.category.trim().toLocaleLowerCase() === "driving" ? <Text style={st.label}>{qualification.name}{qualification.name.toLocaleLowerCase() === "medical certificate" ? " (optional)" : " (required)"}</Text> : Field("Qualification name", qualification.name, (value) => updateSkill({ licencesQualifications: skill.licencesQualifications.map((item, i) => i === index ? { ...item, name: value } : item) }))}
                <Text style={st.label}>Expiry date (if applicable)</Text>
                <DatePickerField value={qualification.expiryDate ?? ""} disabled={busy} onChange={(value) => updateSkill({ licencesQualifications: skill.licencesQualifications.map((item, i) => i === index ? { ...item, expiryDate: value } : item) })} />
                <Pressable accessibilityRole="button" accessibilityLabel={qualification.attachmentUrl ? "Replace qualification document" : "Attach qualification document"} accessibilityState={{ disabled: busy }} disabled={busy} style={st.uploadTile} onPress={() => void uploadSkillEvidence("PROVIDER_QUALIFICATION", (assetId, fileName, uri) => { setQualificationPreviews((current) => ({ ...current, [assetId]: { uri } })); updateSkill({ licencesQualifications: skill.licencesQualifications.map((item, i) => i === index ? { ...item, attachmentUrl: assetId, attachmentName: fileName } : item) }); })}>
                  <Text style={st.uploadTileIcon}>↥</Text><View style={st.uploadTileCopy}><Text style={st.uploadTileTitle}>{qualification.attachmentUrl ? "Replace attachment" : "Attach document"}</Text><Text style={st.uploadTileHint}>{qualification.attachmentName ?? (qualification.attachmentUrl ? "Uploaded securely" : "Choose an image from your device")}</Text></View>
                  <Text style={st.uploadTileAction}>{qualification.attachmentUrl ? "Change" : "Browse files"}</Text>
                </Pressable>
                {qualification.attachmentUrl && qualificationPreviews[qualification.attachmentUrl] ? <Image source={qualificationPreviews[qualification.attachmentUrl]} resizeMode="contain" style={st.evidencePreviewImage} accessibilityLabel="Qualification attachment preview" /> : qualification.attachmentUrl ? <Text style={st.help}>Attachment uploaded. Preview is loading or unavailable.</Text> : null}
                {skill.category.trim().toLocaleLowerCase() !== "driving" || !["driver's licence", "driving licence", "driver licence", "prdp", "professional driving permit"].includes(qualification.name.trim().toLocaleLowerCase("en-ZA")) ? <Pressable onPress={() => updateSkill({ licencesQualifications: skill.licencesQualifications.filter((_, i) => i !== index) })}><Text style={st.removeText}>Remove qualification</Text></Pressable> : null}
              </View>)}
              <Action label="＋ Add qualification" onPress={() => updateSkill({ licencesQualifications: [...skill.licencesQualifications, { name: "", attachmentUrl: "", expiryDate: "" }] })} disabled={busy}/>
            </View> : null}
            {isProvider && skill.regulatoryReview?.reviewRequired ? <View style={st.card}>
              <Text style={st.sectionHeading}>Regulatory verification may apply</Text>
              <Text style={st.help}>{skill.regulatoryReview.authority}</Text>
              <Text style={st.help}>{skill.regulatoryReview.scopeNote}</Text>
              <Text style={st.label}>Evidence the reviewer may need to verify</Text>
              {skill.regulatoryReview.evidenceToCheck.map((item, index) => <Text key={`regulatory-${index}`} style={st.regulatoryEvidence}>• {item}</Text>)}
              <Text style={st.help}>Attach the relevant licences and qualifications above. Your skill remains unavailable until AnySkill has reviewed and approved it.</Text>
            </View> : null}
            {isProvider && skill.category.trim().toLocaleLowerCase() !== "driving" ? <View style={st.card}>
              <Text style={st.sectionHeading}>Your portfolio</Text>
              <Text style={st.help}>Add a link to your work and upload images as optional examples.</Text>
              {(() => {
                const portfolioItem: SkillPortfolio = {
                  title: "",
                  description: "",
                  links: skill.portfolio.flatMap((item) => item.links ?? []),
                  imageUrls: skill.portfolio.flatMap((item) => item.imageUrls ?? []),
                  linkTitle: "",
                  linkUrl: skill.portfolio.find((item) => item.linkUrl)?.linkUrl ?? skill.portfolio.flatMap((item) => item.links ?? [])[0] ?? "",
                  imagePreviews: skill.portfolio.flatMap((item) => item.imagePreviews ?? []),
                };
                const updatePortfolio = (patch: Partial<SkillPortfolio>) => updateSkill({ portfolio: [{ ...portfolioItem, ...patch }] });
                return <>
                  {Field("Portfolio link", portfolioItem.linkUrl ?? "", (value) => updatePortfolio({ linkUrl: value, links: value.trim() ? [value.trim()] : [] }))}
                  <Text style={st.label}>Additional images (optional)</Text>
                  <View style={st.portfolioImages}>{portfolioItem.imageUrls.map((imageId, imageIndex) => <View key={imageId + imageIndex} style={st.portfolioImageItem}>{portfolioItem.imagePreviews?.[imageIndex] ? <Image source={{ uri: portfolioItem.imagePreviews[imageIndex] }} style={st.portfolioImagePreview}/> : <View style={st.portfolioImagePlaceholder}><Text style={st.uploadedFileIcon}>▧</Text></View>}<Text numberOfLines={1} style={st.uploadedFileText}>Image {imageIndex + 1}</Text></View>)}</View>
                  <Pressable accessibilityRole="button" accessibilityLabel="Add portfolio images" accessibilityState={{ disabled: busy }} disabled={busy} style={st.uploadTile} onPress={() => void uploadSkillEvidence("PROVIDER_PORTFOLIO_IMAGE", (assetId, _fileName, uri) => updatePortfolio({ imageUrls: [...portfolioItem.imageUrls, assetId], imagePreviews: [...(portfolioItem.imagePreviews ?? []), uri] }))}>
                    <Text style={st.uploadTileIcon}>＋</Text><View style={st.uploadTileCopy}><Text style={st.uploadTileTitle}>Add images</Text><Text style={st.uploadTileHint}>Choose images from your device</Text></View><Text style={st.uploadTileAction}>Browse</Text>
                  </Pressable>
                </>;
              })()}
              <Text style={st.status}>Skill {selectedSkillIndex + 1} of {skills.length}</Text>
            </View> : null}
          </>;
        })() : null}
        </>}
      </>}
      {active === "Submit" && <>
        <Text style={st.heading}>Review and submit</Text><Text style={st.help}>Submit your profile and identity documents for administrator review. Customer marketplace access is unlocked once identity verification is approved.</Text>
        <View style={st.card}>
          <Text style={st.status}>Profile: {status("profile")}</Text>
          <Text style={st.status}>Identity: {identityApproved ? "Verified" : verificationPending ? "Pending review — onboarding remains locked until approval" : identityStatus.replace(/_/g, " ") + " — onboarding remains locked until approval"}</Text>
          {isProvider ? <Text style={st.status}>Skill approval: {hasApprovedSkill ? "At least one submitted Service Provider skill has been approved" : (skillsPending ? "One or more skills pending review" : data.skillReviewStatuses?.some((skill) => skill.status === "REJECTED") ? "Changes requested on one or more skills" : status("skills")) + " — at least one Service Provider skill must be approved before onboarding can be completed"}</Text> : <Text style={st.help}>No skill submission or approval is required for Customers.</Text>}
          <Text style={st.help}>{isProvider ? "You can enter AnySkill only after identity verification and at least one Service Provider skill are approved." : "You can enter AnySkill once identity verification is approved."}</Text>
          <Action label="Refresh approval status" onPress={async () => { await load(); await p.onIdentityUpdated?.(); }} disabled={busy} />
        </View>

      </>}
      {!!message && <Text style={st.success}>{message}</Text>}
      {!!error && <Text style={st.error}>{error}</Text>}
      <View style={st.saveButtons}>
        {active !== "Profile" && !(active === "Verification" && identitySubmitted && !identityChanged) ? <View style={st.saveButtonSlot}><Action label={active === "Skills" && skillFormOpen ? "Cancel" : "Back"} onPress={() => active === "Skills" && skillFormOpen ? (setSkillFormOpen(false), setSkillSearch(""), setError("")) : setActive(tabs[Math.max(0, tabs.indexOf(active) - 1)] ?? active)} disabled={busy} /></View> : null}
        {(active !== "Verification" || (identityRequirementsComplete && (!identitySubmitted || identityChanged))) && !(active === "Submit" && onboardingSubmitted && !pendingResubmission && !profileDirty && !skillsDirty) && !(active === "Skills" && skillFormOpen && !skillsDirty) && <View style={st.saveButtonSlot}><Action label={active === "Submit" ? onboardingSubmitted ? "Save Changes & Resubmit" : "Save and Submit" : active === "Skills" && skillFormOpen ? "Save skill" : active === "Profile" && !profileDirty ? "Continue" : active === "Skills" && !skillFormOpen && !skillsDirty ? "Continue" : "Save and Continue"} onPress={() => void continueCurrent()} disabled={busy} /></View>}
      </View>
    </ScrollView>
  </View>;
}

function Action(p: { label: string; onPress: () => void; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={p.label} accessibilityState={{ disabled: Boolean(p.disabled) }} onPress={p.onPress} disabled={p.disabled} style={[st.action, p.disabled && { opacity: 0.45 }]}><Text style={st.actionText}>{p.label}</Text></Pressable>;
}
function Choice(p: { label: string; description: string; selected: boolean; onPress: () => void; required?: boolean; compact?: boolean }) {
  return <Pressable accessibilityRole="radio" accessibilityState={{ selected: p.selected }} onPress={p.onPress} style={[st.choice, p.selected && st.choiceSelected, p.compact && st.choiceCompact]}>
    <View style={st.choiceTop}>
      <Text style={st.choiceTitle}>{p.label}{p.required ? <Text style={st.requiredStar}> *</Text> : null}</Text>
      <View style={[st.choiceRadio, p.selected && st.choiceRadioSelected]} />
    </View>
    <Text style={[st.choiceDescription, p.compact && st.choiceDescriptionCompact]}>{p.description}</Text>
  </Pressable>;
}
function RoleChoice(p: { label: string; description: string; selected: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: p.selected }} onPress={p.onPress} style={[st.choice, st.roleChoice, p.selected && st.choiceSelected]}>
    <View style={st.choiceTop}>
      <Text style={st.choiceTitle}>{p.label}</Text>
      <View style={[st.roleCheck, p.selected && st.roleCheckSelected]}>{p.selected ? <Text style={st.roleCheckText}>✓</Text> : null}</View>
    </View>
    <Text style={st.choiceDescription}>{p.description}</Text>
  </Pressable>;
}
const st = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  hero: { backgroundColor: colors.hero, paddingHorizontal: 12, paddingTop: 14, paddingBottom: 21, borderBottomLeftRadius: 24, borderBottomRightRadius: 24 },
  heroTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 16 },
  kicker: { color: "#B8C8DE", fontSize: 11, fontWeight: "900", letterSpacing: 1.15 },
  brand: { color: "#FFFFFF", fontSize: 21, fontWeight: "900", letterSpacing: 0.2 }, brandAccent: { color: colors.green },
  backButton: { borderRadius: 22, paddingHorizontal: 16, paddingVertical: 9, backgroundColor: "#191F1C", borderWidth: 1, borderColor: "#191F1C" }, back: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" },
  heroTitle: { color: "#FFFFFF", fontSize: 28, lineHeight: 34, fontWeight: "900", letterSpacing: -0.8 },
  heroSubtitle: { color: "#C3CDE0", fontSize: 13, lineHeight: 20, marginTop: 9, maxWidth: 340 },
  progressWrap: { paddingTop: 13, paddingBottom: 2, backgroundColor: colors.bg },
  progressMeta: { paddingHorizontal: 12, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  stepCount: { color: colors.ink, fontSize: 13, fontWeight: "900" },
  percent: { color: colors.muted, fontSize: 11, marginTop: 4 }, percentStrong: { color: colors.primary, fontSize: 12, fontWeight: "900" },
  track: { height: 7, marginHorizontal: 12, marginTop: 11, borderRadius: 10, backgroundColor: "#DDE5DF", overflow: "hidden" },
  fill: { height: 7, backgroundColor: colors.primary, borderRadius: 10 },
  tabs: { flexDirection: "row", flexWrap: "nowrap", paddingHorizontal: 8, paddingTop: 13, paddingBottom: 10, alignItems: "flex-start" },
  tab: { flex: 1, flexBasis: 0, minWidth: 0, alignItems: "center", justifyContent: "flex-start", gap: 7, paddingHorizontal: 0 },
  stepRow: { width: "100%", flexDirection: "row", alignItems: "center" },
  connector: { flex: 1, height: 2, backgroundColor: "#DDE5DF" },
  connectorHidden: { backgroundColor: "transparent" },
  connectorDone: { backgroundColor: colors.green },
  stepDot: { width: 27, height: 27, flexShrink: 0, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: "#F7F9F8", borderWidth: 1.5, borderColor: "#DDE5DF" },
  activeDot: { backgroundColor: colors.primary, borderColor: colors.primary },
  doneDot: { backgroundColor: colors.green, borderColor: colors.green },
  pendingDot: { backgroundColor: "#FFF4DF", borderColor: "#E6A23C" },
  stepDotText: { color: colors.muted, fontSize: 11, fontWeight: "900" },
  activeDotText: { color: "#FFFFFF" },
  pendingDotText: { color: "#91651C", fontSize: 16 },
  doneDotText: { color: "#FFFFFF", fontSize: 13 },
  tabText: { color: colors.muted, fontSize: 11, fontWeight: "800", textAlign: "center", includeFontPadding: false, flexShrink: 1 },
  activeTabText: { color: colors.primary },
  pendingTabText: { color: "#91651C" },
  doneTabText: { color: colors.forest },
  body: { flex: 1, paddingHorizontal: 10 },
  heading: { color: colors.ink, fontSize: 21, fontWeight: "900", letterSpacing: -0.45, marginBottom: 9 },
  photoCard: { flexDirection: "row", alignItems: "center", gap: 15, backgroundColor: colors.surface, borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 20, padding: 16, marginBottom: 20, shadowColor: "#191F1C", shadowOpacity: 0.055, shadowRadius: 14, shadowOffset: { width: 0, height: 5 }, elevation: 2 },
  avatar: { width: 78, height: 78, borderRadius: 24, backgroundColor: colors.soft, alignItems: "center", justifyContent: "center", overflow: "hidden", borderWidth: 2, borderColor: "#D5E7FA" },
  avatarImage: { width: "100%", height: "100%" }, avatarInitials: { color: colors.primary, fontSize: 24, fontWeight: "900" },
  photoCopy: { flex: 1 }, photoTitle: { color: colors.ink, fontSize: 15, fontWeight: "900" },
  photoHelp: { color: colors.muted, fontSize: 11, lineHeight: 16, marginTop: 4 },
  photoButton: { alignSelf: "flex-start", backgroundColor: colors.soft, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 9, marginTop: 10, borderWidth: 1, borderColor: "#DDE5DF" },
  photoButtonText: { color: colors.primary, fontSize: 12, fontWeight: "900" },
  help: { color: colors.muted, fontSize: 12, lineHeight: 19, marginBottom: 14 },
  choiceRow: { flexDirection: "row", gap: 9, marginBottom: 15 },
  choice: { flex: 1, minHeight: 98, borderWidth: 1.3, borderColor: "#DDE5DF", borderRadius: 16, backgroundColor: colors.surface, padding: 13, shadowColor: "#191F1C", shadowOpacity: 0.025, shadowRadius: 5, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
  choiceSelected: { borderColor: colors.primary, borderWidth: 1.8, backgroundColor: "#E9F7EF", padding: 13.7 },
  choiceCompact: { minHeight: 62, padding: 8 },
  choiceTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 },
  choiceTitle: { color: colors.ink, fontSize: 13, fontWeight: "800", flexShrink: 1 },
  choiceDescription: { color: colors.muted, fontSize: 11, lineHeight: 16, marginTop: 9 },
  choiceDescriptionCompact: { marginTop: 3, lineHeight: 12 },
  choiceRadio: { width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, borderColor: "#B9DFC7" },
  choiceRadioSelected: { borderWidth: 5, borderColor: colors.primary },
  roleChoice: { minHeight: 108 },
  roleCheck: { width: 21, height: 21, borderRadius: 6, borderWidth: 1.5, borderColor: "#B9DFC7", alignItems: "center", justifyContent: "center" },
  roleCheckSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  roleCheckText: { color: "#FFFFFF", fontSize: 13, fontWeight: "900" },
  roleHelp: { color: colors.forest, backgroundColor: "#EDF7EF", borderRadius: 12, padding: 12, fontSize: 12, fontWeight: "700", marginBottom: 18, overflow: "hidden" },
  sectionHeading: { color: colors.ink, fontSize: 17, fontWeight: "900", marginTop: 19, marginBottom: 12, letterSpacing: -0.2 },
  field: { marginBottom: 16 },
  label: { color: colors.ink, fontSize: 12, fontWeight: "800", marginBottom: 8 },
  requiredStar: { color: "#D93025", fontSize: 14, fontWeight: "900" },
  inlineFields: { flexDirection: "row", gap: 9, marginBottom: 15 }, codeField: { width: 104 }, phoneField: { flex: 1 },
  selectInput: { minHeight: 54, borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 14, backgroundColor: "#FFFFFF", paddingHorizontal: 15, justifyContent: "center", marginBottom: 13 },
  selectText: { color: colors.ink, fontSize: 14, fontWeight: "600" },
  optionPanel: { borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 14, backgroundColor: "#FFFFFF", marginBottom: 15, maxHeight: 230, overflow: "hidden" },
  searchInput: { minHeight: 48, borderBottomWidth: 1, borderBottomColor: "#E8EDF3", paddingHorizontal: 13, color: colors.ink },
  option: { minHeight: 48, paddingHorizontal: 14, paddingVertical: 12, justifyContent: "center", borderBottomWidth: 1, borderBottomColor: "#F0F3F7" },
  optionText: { color: colors.ink, fontSize: 13 }, optionHint: { color: colors.muted, padding: 13, fontSize: 12 },
  saveButtons: { width: "100%", marginTop: 10, paddingBottom: 8, flexDirection: "row", alignItems: "center", gap: 10 }, saveButtonSlot: { flex: 1 },
  searchField: { minHeight: 52, flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 14, backgroundColor: "#FFFFFF", paddingHorizontal: 13, marginBottom: 14 },
  searchGlyph: { color: colors.muted, fontSize: 23, marginRight: 9 },
  searchFieldInput: { flex: 1, minHeight: 50, color: colors.ink, fontSize: 16 },
  assessmentSetting: { borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 14, padding: 12, marginBottom: 15, backgroundColor: "#F8FAFC" },
  regulatoryEvidence: { color: colors.ink, fontSize: 12, lineHeight: 18, marginBottom: 5 },
  assessmentSettingTitle: { color: colors.ink, fontSize: 12, fontWeight: "900" },
  assessmentSettingHint: { color: colors.muted, fontSize: 11, lineHeight: 16, marginTop: 4 },
  experienceOptions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 14 },
  experienceOption: { minHeight: 48, justifyContent: "center", borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 22, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: "#FFFFFF" },
  experienceOptionSelected: { borderColor: colors.primary, backgroundColor: colors.soft },
  experienceOptionText: { color: colors.muted, fontSize: 11, fontWeight: "800" },
  experienceOptionTextSelected: { color: colors.primary },
  input: { minHeight: 52, borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 14, backgroundColor: "#FFFFFF", paddingHorizontal: 14, color: colors.ink, fontSize: 14 },
  multiline: { minHeight: 96, paddingTop: 13, textAlignVertical: "top" },
  status: { color: colors.muted, fontSize: 12, marginVertical: 7 }, statusValue: { color: colors.ink, fontWeight: "800", marginTop: 7, textTransform: "capitalize" },
  skillTabs: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8, paddingRight: 12 }, skillTab: { maxWidth: 170, borderRadius: 24, borderWidth: 1, borderColor: "#DDE5DF", backgroundColor: "#FFFFFF", paddingHorizontal: 16, paddingVertical: 11 }, skillTabActive: { borderColor: colors.primary, backgroundColor: colors.soft }, skillTabText: { color: colors.muted, fontSize: 12, fontWeight: "800" }, skillTabTextActive: { color: colors.primary }, addSkillTab: { borderRadius: 24, borderWidth: 1, borderStyle: "dashed", borderColor: colors.primary, paddingHorizontal: 14, paddingVertical: 11 }, addSkillTabText: { color: colors.primary, fontSize: 12, fontWeight: "900" }, evidenceHeader: { marginTop: 10 }, evidencePreviewImage: { width: "100%", height: 190, backgroundColor: "#F7F9F8", borderRadius: 8 }, evidenceCard: { borderWidth: 1, borderColor: "#E5EBF2", borderRadius: 14, padding: 12, marginVertical: 8, backgroundColor: "#FFFFFF" }, uploadTile: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1, borderStyle: "dashed", borderColor: "#B9DFC7", backgroundColor: "#E9F7EF", borderRadius: 13, padding: 12, marginVertical: 8 }, uploadTileIcon: { color: colors.primary, fontSize: 22, fontWeight: "800" }, uploadTileCopy: { flex: 1 }, uploadTileTitle: { color: colors.ink, fontSize: 12, fontWeight: "900" }, uploadTileHint: { color: colors.muted, fontSize: 11, marginTop: 3 }, uploadTileAction: { color: colors.primary, fontSize: 11, fontWeight: "900" }, removeText: { color: "#A12D2D", fontSize: 11, fontWeight: "800", marginTop: 8 }, portfolioImages: { flexDirection: "row", flexWrap: "wrap", gap: 9 }, portfolioImageItem: { width: 84, gap: 4 }, portfolioImagePreview: { width: 84, height: 72, borderRadius: 9, backgroundColor: "#E9F7EF" }, portfolioImagePlaceholder: { width: 84, height: 72, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: "#E9F7EF" }, uploadedFile: { flexDirection: "row", alignItems: "center", backgroundColor: "#E9F7EF", borderRadius: 9, paddingHorizontal: 9, paddingVertical: 7 }, uploadedFileIcon: { color: colors.primary, marginRight: 5 }, uploadedFileText: { color: colors.ink, fontSize: 11, fontWeight: "700" },
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 17, padding: 14, marginVertical: 11, shadowColor: "#191F1C", shadowOpacity: 0.025, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
  skillReviewCard: { backgroundColor: "#E9F7EF", borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 12, padding: 11, marginBottom: 12 },
  skillReviewTitle: { color: colors.ink, fontSize: 12, fontWeight: "900" },
  skillReviewReason: { color: colors.muted, fontSize: 11, lineHeight: 16, marginTop: 5 },
  skillReviewMeta: { color: colors.muted, fontSize: 11, marginTop: 5 },
  submittedSkillCard: { backgroundColor: colors.surface, borderWidth: 1, borderColor: "#DDE5DF", borderRadius: 14, padding: 13, marginBottom: 10 },
  submittedSkillTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  submittedSkillName: { color: colors.ink, fontSize: 15, fontWeight: "900", flex: 1 },
  submittedSkillStatus: { fontSize: 11, fontWeight: "900" },
  submittedSkillApproved: { color: "#26744B" }, submittedSkillRejected: { color: "#A33D35" }, submittedSkillPending: { color: "#91651C" },
  submittedSkillMeta: { color: colors.muted, fontSize: 11, marginTop: 8 },
  submittedSkillEdit: { alignSelf: "flex-start", marginTop: 10, paddingVertical: 5 },
  submittedSkillEditText: { color: colors.primary, fontSize: 12, fontWeight: "900" },
  emptySkillsState: { borderWidth: 1, borderColor: colors.border, borderRadius: 13, padding: 14, backgroundColor: "#FFFFFF", marginBottom: 12 },
  emptySkillsTitle: { color: colors.ink, fontSize: 14, fontWeight: "900", marginBottom: 5 },
  skillFormBack: { alignSelf: "flex-start", paddingVertical: 8, marginBottom: 5 },
  skillFormBackText: { color: colors.primary, fontSize: 12, fontWeight: "900" },
  imagePreview: { width: "100%", height: 190, backgroundColor: "#F7F9F8", borderRadius: 14, marginTop: 11 },
  identityImageFrame: { height: 190, borderRadius: 14, overflow: "hidden", backgroundColor: "#DDE5DF", position: "relative", justifyContent: "center", alignItems: "center", marginTop: 10 },
  identityImage: { width: "100%", height: "100%", backgroundColor: "#DDE5DF" },
  identityImagePlaceholder: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", padding: 20 },
  identityPlaceholderText: { color: "#71858A", fontSize: 12, fontWeight: "600", textAlign: "center" },
  identityDeleteButton: { position: "absolute", top: 9, left: 9, zIndex: 20, elevation: 8, width: 34, height: 34, borderRadius: 17, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#B42318", alignItems: "center", justifyContent: "center" },
  identityBin: { width: 18, height: 20, alignItems: "center", justifyContent: "flex-end" },
  identityBinHandle: { position: "absolute", top: 1, width: 6, height: 2, borderRadius: 1, backgroundColor: "#B42318" },
  identityBinLid: { position: "absolute", top: 4, width: 15, height: 2, borderRadius: 1, backgroundColor: "#B42318" },
  identityBinBody: { width: 11, height: 13, borderWidth: 1.5, borderTopWidth: 0, borderColor: "#B42318", borderBottomLeftRadius: 2, borderBottomRightRadius: 2, flexDirection: "row", justifyContent: "space-evenly", paddingTop: 2 },
  identityBinLine: { width: 1, height: 7, borderRadius: 1, backgroundColor: "#B42318" },
  identityStatusBadge: { position: "absolute", top: 9, right: 9, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 20, backgroundColor: "rgba(255,255,255,0.94)" },
  identityStatusBadgeText: { fontSize: 11, fontWeight: "800" },
  identityPendingText: { color: "#91651C" },
  identityVerifiedText: { color: "#26744B" },
  identityRejectedText: { color: "#A33D35" },
  identityGlassControl: { position: "absolute", alignItems: "center", justifyContent: "center", paddingHorizontal: 15, paddingVertical: 9, borderRadius: 17, backgroundColor: "rgba(255,255,255,0.66)", borderWidth: 1, borderColor: "rgba(255,255,255,0.8)" },
  identityCameraCircle: { width: 34, height: 34, borderRadius: 17, backgroundColor: "rgba(255,255,255,0.86)", alignItems: "center", justifyContent: "center" },
  identityCameraIcon: { color: "#263B43", fontSize: 19, lineHeight: 25, fontWeight: "700" },
  identityGlassText: { color: "#263B43", fontSize: 11, fontWeight: "900", letterSpacing: 0.55, marginTop: 4 },
  identityProgressWrap: { paddingTop: 10, paddingHorizontal: 2 },
  identityProgressHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 6 },
  identityProgressCopy: { flexDirection: "row", alignItems: "center", gap: 7 },
  identityProgressLabel: { color: colors.muted, fontSize: 11, fontWeight: "700" },
  identityProgressValue: { color: colors.primary, fontSize: 12, fontWeight: "900", fontVariant: ["tabular-nums"] },
  identityProgressTrack: { height: 5, borderRadius: 5, backgroundColor: "#DDE5DF", overflow: "hidden" },
  identityProgressFill: { height: 5, borderRadius: 5, backgroundColor: "#2995C9" },
  cameraFrame: { height: 440, overflow: "hidden", borderRadius: 20, backgroundColor: "#101827", marginVertical: 14 },
  cameraOverlay: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", paddingVertical: 20 },
  headGuide: { width: 218, height: 286, borderWidth: 3, borderColor: "#FFFFFF", borderRadius: 140, backgroundColor: "transparent", marginVertical: 14 },
  cameraHint: { color: "#FFFFFF", fontSize: 13, fontWeight: "800", textAlign: "center", paddingHorizontal: 18, textShadowColor: "#000000", textShadowRadius: 5 },
  cameraControls: { position: "absolute", left: 14, right: 14, bottom: 14, flexDirection: "row", gap: 10 },
  cameraButton: { flex: 1, minHeight: 52, borderRadius: 999, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  cameraCancel: { backgroundColor: "#495469" },
  cameraButtonText: { color: "#FFFFFF", fontWeight: "800", fontSize: 13 },
  action: { backgroundColor: colors.primary, borderRadius: 999, minHeight: 54, alignItems: "center", justifyContent: "center", paddingHorizontal: 18, marginTop: 9, shadowColor: colors.primary, shadowOpacity: 0.12, shadowRadius: 5, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
  actionText: { color: "#FFFFFF", fontWeight: "800", fontSize: 13 },
  nav: { marginTop: 12, marginBottom: 25 },
  success: { color: colors.primary, marginTop: 13, fontSize: 12, fontWeight: "700" },
  error: { color: "#A12D2D", marginTop: 13, fontSize: 12, fontWeight: "700" },
});