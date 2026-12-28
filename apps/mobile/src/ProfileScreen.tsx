import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { designSystem } from "./design-system";
import { Text, TextInput } from "./Typography";
import * as ImagePicker from "expo-image-picker";
import { File, UploadType } from "expo-file-system";
import { ContentLoader } from "./ContentLoader";
import { ActivityIndicator, Alert, Animated, Image, KeyboardAvoidingView, Modal, PanResponder, Platform, Pressable, ScrollView, StyleSheet, View, type ImageSourcePropType } from "react-native";
import { PaystackCheckout } from "./PaystackCheckout";
import { SafeAreaView } from "react-native-safe-area-context";
import { apiRequest, authenticatedImageSource } from "./api";
import { getInitialProviderLocation } from "./provider-location";
import { DatePickerField } from "./DatePickerField";
import { PersonalInformationEditor } from "./PersonalInformationEditor";
import { VEHICLE_CATALOGUE } from "./vehicle-catalogue";
import { SupportScreen } from "./SupportScreen";

type Mode = "seeker" | "provider";
type ProfileSkill = {
  category: string;
  drivingServiceType?: "PASSENGER_E_HAILING" | "DELIVERY" | "OTHER";
  vehicleMake?: string;
  vehicleModel?: string;
  vehicleYear?: string;
  vehicleColour?: string;
  vehicleRegistration?: string;
  passengerCapacity?: string;
  description?: string;
  yearsOfExperience?: string | number;
  hourlyRate?: string | number | null;
  perKilometreRate?: string | number | null;
  assessmentRequired?: boolean;
  assessmentFee?: string | number | null;
  serviceModes?: string[];
  /** Legacy persisted field; stripped on save and never used for matching. */
  maxTravelDistanceKm?: number | string;
  licencesQualifications?: Array<{ name: string; attachmentUrl: string; attachmentName?: string; hasExpiryDate?: boolean; expiryDate?: string }>;
  regulatoryReview?: { reviewRequired?: boolean };
  portfolio?: Array<{ title: string; description: string; links?: string[]; imageUrls?: string[]; linkTitle?: string; linkUrl?: string }>;
  isPaused?: boolean;
};
type SkillReviewStatus = { category: string; status: string; decisionReason?: string | null; submittedAt?: string | null; reviewedAt?: string | null };
type Identity = { status?: string; latestCase?: { status?: string } | null; idType?: "SMART_ID_CARD" | "GREEN_ID_BOOK" | null; idDocumentUploaded?: boolean; idFrontUploaded?: boolean; idBackUploaded?: boolean; bookPage1Uploaded?: boolean; bookPage2Uploaded?: boolean; selfieUploaded?: boolean; previewAssetIds?: Record<string, string | null> };
type SavedPaymentMethod = { id: string; provider: string; cardBrand?: string | null; lastFour?: string | null; status: string; isDefault: boolean; createdAt: string };
type OnboardingProfile = {
  profile?: { [key: string]: unknown; firstName?: string; lastName?: string; phone?: string; phoneDialCode?: string; country?: string; countryCode?: string; province?: string; city?: string; suburb?: string; address?: string; houseNumber?: string; postalCode?: string; marketplaceRoles?: string[] };
  skills?: ProfileSkill[];
  skillReviewStatuses?: SkillReviewStatus[];
};
type ProviderProfile = {
  publicName?: string;
  hourlyRate?: string | number | null;
  assessmentFee?: string | number | null;
  assessmentRequired?: boolean;
  serviceAreas?: string[];
  deliveryModes?: string[];
  maxTravelDistanceKm?: number;
  isAvailable?: boolean;
  skillCategories?: string[];
  ratings?: {
    overall: number;
    overallReviewCount: number;
    overallIsRated: boolean;
    skills: Array<{ category: string; rating: number | null; reviewCount: number; displayRating: number; isRated: boolean }>;
  };
};

type Props = {
  email: string;
  emailVerified: boolean;
  googleLinked: boolean;
  mode: Mode;
  providerStatus: string;
  seekerStatus: string;
  onModeChange: (mode: Mode) => Promise<boolean>;
  onConnectGoogle: () => void;
  onSignOut: () => void;
  onBeginDeleteProfile: () => void;
  showDeleteConfirmation: boolean;
  deleteConfirmation: string;
  onDeleteConfirmationChange: (value: string) => void;
  onCancelDeleteProfile: () => void;
  onConfirmDeleteProfile: () => void;
  busy: boolean;
  onStartVerification: () => void;
  onOpenWallet: () => void;
};

const colors = {
  ink: designSystem.colors.ink, muted: designSystem.colors.muted, primary: designSystem.colors.primary, border: designSystem.colors.border,
  surface: designSystem.colors.surface, bg: designSystem.colors.canvas, green: designSystem.colors.primary, greenBg: designSystem.colors.soft,
  amber: "#95651D", amberBg: "#FFF5E4",
};

const statusLabel = (value: string) => value.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());

export function ProfileScreen({ email, emailVerified, googleLinked, mode, providerStatus, seekerStatus, onModeChange, onConnectGoogle, onSignOut, onBeginDeleteProfile, showDeleteConfirmation, deleteConfirmation, onDeleteConfirmationChange, onCancelDeleteProfile, onConfirmDeleteProfile, busy, onStartVerification, onOpenWallet }: Props) {
  const [profile, setProfile] = useState<OnboardingProfile | null>(null);
  const [supportVisible, setSupportVisible] = useState(false);
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [identityPreviews, setIdentityPreviews] = useState<Record<string, ImageSourcePropType>>({});
  const [provider, setProvider] = useState<ProviderProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [editingSkills, setEditingSkills] = useState(false);
  const [skillDrawerVisible, setSkillDrawerVisible] = useState(false);
  const [skillDrawerMode, setSkillDrawerMode] = useState<"view" | "edit" | "add">("view");
  const [selectedSkillIndex, setSelectedSkillIndex] = useState<number | null>(null);
  const [removedSkillName, setRemovedSkillName] = useState("");
  const [skillDraft, setSkillDraft] = useState<ProfileSkill[]>([]);
  const [qualificationPreviews, setQualificationPreviews] = useState<Record<string, ImageSourcePropType>>({});
  const [skillSearch, setSkillSearch] = useState("");
  const [drivingVehiclePicker, setDrivingVehiclePicker] = useState<"make" | "model" | "year" | "colour" | "capacity" | null>(null);
  const [drivingVehicleSearch, setDrivingVehicleSearch] = useState("");
  const [savingSkills, setSavingSkills] = useState(false);
  const [skillError, setSkillError] = useState("");
  const [skillMessage, setSkillMessage] = useState("");
  const [paymentMethods, setPaymentMethods] = useState<SavedPaymentMethod[]>([]);
  const [paymentLoading, setPaymentLoading] = useState(false);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [paymentError, setPaymentError] = useState("");
  const [paymentNotice, setPaymentNotice] = useState("");
  const [paymentCheckoutUrl, setPaymentCheckoutUrl] = useState<string | null>(null);
  const [paymentSetupReference, setPaymentSetupReference] = useState<string | null>(null);
  const [paymentAccessCode, setPaymentAccessCode] = useState<string | null>(null);
  const [paymentPublicKey, setPaymentPublicKey] = useState<string | null>(null);
  const [paymentConsentAccepted, setPaymentConsentAccepted] = useState(false);
  const [serviceAreaPickerVisible, setServiceAreaPickerVisible] = useState(false);
  const [serviceAreaDraft, setServiceAreaDraft] = useState<string[]>([]);
  const [workingRadiusDraft, setWorkingRadiusDraft] = useState("25");
  const [savingServiceAreas, setSavingServiceAreas] = useState(false);
  const [serviceAreaError, setServiceAreaError] = useState("");
  const refreshVersionRef = useRef(0);
  const paymentRefreshVersionRef = useRef(0);
  const paymentMutationInProgressRef = useRef(false);
  const serviceAreaMutationInProgressRef = useRef(false);
  const skillMutationInProgressRef = useRef(false);
  const paymentResultHandlingRef = useRef(false);
  const modeSwipeX = useRef(new Animated.Value(0)).current;
  const [modeSwipeWidth, setModeSwipeWidth] = useState(0);
  const modeSwipeMax = Math.max(0, modeSwipeWidth - 42);
  const modeSwipeResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => !busy && modeSwipeMax > 0,
    onMoveShouldSetPanResponder: (_, gesture) => !busy && modeSwipeMax > 0 && Math.abs(gesture.dx) > 5 && Math.abs(gesture.dx) > Math.abs(gesture.dy),
    onPanResponderMove: (_, gesture) => modeSwipeX.setValue(Math.max(0, Math.min(modeSwipeMax, gesture.dx))),
    onPanResponderRelease: (_, gesture) => {
      const shouldSwitch = gesture.dx >= modeSwipeMax * 0.55 || gesture.vx >= 0.65;
      if (!shouldSwitch) {
        Animated.spring(modeSwipeX, { toValue: 0, useNativeDriver: true, bounciness: 4 }).start();
        return;
      }
      Animated.timing(modeSwipeX, { toValue: modeSwipeMax, duration: 140, useNativeDriver: true }).start(async ({ finished }) => {
        if (!finished) return;
        const switched = await onModeChange(mode === "provider" ? "seeker" : "provider");
        if (!switched) {
          Animated.spring(modeSwipeX, { toValue: 0, useNativeDriver: true, bounciness: 4 }).start();
        }
      });
    },
    onPanResponderTerminate: () => Animated.spring(modeSwipeX, { toValue: 0, useNativeDriver: true, bounciness: 4 }).start(),
  }), [busy, mode, modeSwipeMax, modeSwipeX, onModeChange]);

  const refresh = useCallback(async () => {
    const requestVersion = ++refreshVersionRef.current;
    const isLatestRequest = () => requestVersion === refreshVersionRef.current;
    setError("");
    setPaymentError("");
    try {
      const [onboarding, verification, providerProfile, savedMethods] = await Promise.all([
        apiRequest<OnboardingProfile>("/profile/onboarding", {}, true),
        apiRequest<Identity>("/identity-verification/status", {}, true),
        mode === "provider"
          ? apiRequest<ProviderProfile | null>("/marketplace/provider-profile", {}, true).catch((e) => {
              if (isLatestRequest()) setError(e instanceof Error ? e.message : "Could not load your Service Provider profile.");
              return null;
            })
          : Promise.resolve(null),
        mode === "seeker"
          ? apiRequest<SavedPaymentMethod[]>("/marketplace/payment-methods", {}, true).catch((e) => {
              if (isLatestRequest()) setPaymentError(e instanceof Error ? e.message : "Could not load saved cards.");
              return [];
            })
          : Promise.resolve([]),
      ]);
      if (!isLatestRequest()) return;
      setProfile(onboarding);
      setIdentity(verification);
      const qualificationAssetIds = (onboarding.skills ?? []).flatMap((skill) => (skill.licencesQualifications ?? []).map((item) => item.attachmentUrl).filter((id) => /^[0-9a-f-]{36}$/i.test(id)));
      const qualificationPreviewEntries = await Promise.all([...new Set(qualificationAssetIds)].map(async (assetId) => {
        try { return [assetId, await authenticatedImageSource(`/identity-verification/provider-evidence/${assetId}/content`)] as const; }
        catch { return null; }
      }));
      if (!isLatestRequest()) return;
      const restoredQualificationPreviews: Record<string, ImageSourcePropType> = {};
      for (const entry of qualificationPreviewEntries) if (entry) restoredQualificationPreviews[entry[0]] = entry[1];
      setQualificationPreviews(restoredQualificationPreviews);
      const previewEntries = await Promise.all(Object.entries(verification.previewAssetIds ?? {}).map(async ([purpose, assetId]) => {
        if (!assetId) return null;
        try { return [purpose, await authenticatedImageSource(`/identity-verification/media/${assetId}/content`)] as const; }
        catch { return null; }
      }));
      if (!isLatestRequest()) return;
      const previews: Record<string, ImageSourcePropType> = {};
      for (const entry of previewEntries) if (entry) previews[entry[0]] = entry[1];
      setIdentityPreviews(previews);
      setProvider(providerProfile);
      setPaymentMethods(savedMethods);
    } catch (e) {
      if (isLatestRequest()) setError(e instanceof Error ? e.message : "Could not load your profile.");
    } finally {
      if (isLatestRequest()) setLoading(false);
    }
  }, [email, mode]);

  useEffect(() => {
    void refresh();
    return () => {
      refreshVersionRef.current += 1;
      paymentRefreshVersionRef.current += 1;
    };
  }, [refresh]);

  const openServiceAreaPicker = () => {
    const savedAreas = (provider?.serviceAreas ?? []).map((area) => String(area).normalize("NFKC").trim().toLocaleLowerCase("en-ZA"));
    setServiceAreaDraft(["Johannesburg", "Pretoria"].filter((area) => savedAreas.some((saved) => saved.includes(area.toLocaleLowerCase("en-ZA")))));
    setWorkingRadiusDraft(String(provider?.maxTravelDistanceKm ?? 25));
    setServiceAreaError("");
    setServiceAreaPickerVisible(true);
  };

  const saveServiceAreas = async () => {
    const workingRadius = Number(workingRadiusDraft);
    if (!provider || savingServiceAreas || serviceAreaMutationInProgressRef.current || serviceAreaDraft.length === 0) return;
    if (!Number.isFinite(workingRadius) || workingRadius < 1 || workingRadius > 200) {
      setServiceAreaError("Working radius must be between 1 and 200 km.");
      return;
    }
    serviceAreaMutationInProgressRef.current = true;
    setSavingServiceAreas(true);
    setServiceAreaError("");
    try {
      const fix = provider.isAvailable ? await getInitialProviderLocation() : null;
      const updated = await apiRequest<ProviderProfile>("/marketplace/provider-profile", {
        method: "POST",
        body: JSON.stringify({
          publicName: provider.publicName || personName || "Service Provider",
          ...(provider.hourlyRate == null ? {} : { hourlyRate: Number(provider.hourlyRate) }),
          assessmentFee: Number(provider.assessmentFee ?? 0),
          skillCategories: provider.skillCategories ?? [],
          serviceAreas: serviceAreaDraft,
          deliveryModes: provider.deliveryModes?.length ? provider.deliveryModes : ["ONSITE"],
          isAvailable: provider.isAvailable === true,
          maxTravelDistanceKm: workingRadius,
          ...(fix ? {
            latitude: Number(fix.coords.latitude.toFixed(7)),
            longitude: Number(fix.coords.longitude.toFixed(7)),
            accuracyM: Number(fix.coords.accuracy?.toFixed(1)),
          } : {}),
        }),
      }, true);
      setProvider((current) => current ? { ...current, ...updated, serviceAreas: serviceAreaDraft, maxTravelDistanceKm: workingRadius } : { ...updated, serviceAreas: serviceAreaDraft, maxTravelDistanceKm: workingRadius });
      setServiceAreaPickerVisible(false);
    } catch (e) {
      setServiceAreaError(e instanceof Error ? e.message : "Could not update your service areas.");
    } finally {
      serviceAreaMutationInProgressRef.current = false;
      setSavingServiceAreas(false);
    }
  };

  const identityValue = identity?.latestCase?.status ?? identity?.status ?? "not_started";
  const identityVerified = ["verified", "approved"].includes(identityValue.toLowerCase());
  const skills = profile?.skills ?? [];
  const skillNames = skills.map((skill) => skill.category?.trim()).filter((value): value is string => Boolean(value));
  const portfolioSkills = skills.filter((skill) => skill.category.trim().toLocaleLowerCase() !== "driving");
  const portfolioCount = portfolioSkills.reduce((total, skill) => total + (skill.portfolio?.length ?? 0), 0);
  const approvedSkillCount = (profile?.skillReviewStatuses ?? []).filter((item) => item.status === "APPROVED").length;
  const pendingSkillCount = (profile?.skillReviewStatuses ?? []).filter((item) => item.status === "PENDING" || item.status === "UNDER_REVIEW").length;
  const rejectedSkillCount = (profile?.skillReviewStatuses ?? []).filter((item) => item.status === "REJECTED").length;
  const skillCatalogue = ["Accounting", "Automotive Repair", "Beauty Therapy", "Carpentry", "Cleaning", "Driving", "Electrical", "Graphic Design", "Hairdressing", "Landscaping", "Painting", "Photography", "Plumbing", "Software Development", "Tutoring", "Web Development"];
  const drivingDocumentNames = ["Driver's Licence", "PrDP"];
  const withDrivingDocuments = (items: NonNullable<ProfileSkill["licencesQualifications"]> = [], serviceType?: ProfileSkill["drivingServiceType"]) => {
    const documents = items.map((item) => ({ ...item }));
    const requiredNames = serviceType === "PASSENGER_E_HAILING"
      ? [...drivingDocumentNames, "Vehicle operating licence", "Vehicle licence disc"]
      : [...drivingDocumentNames];
    for (const name of requiredNames) {
      const aliases = name === "Driver's Licence" ? ["driver licence", "driving licence", "driver's licence"] : name === "PrDP" ? ["prdp", "professional driving permit"] : name === "Medical Certificate" ? ["medical certificate"] : name === "Vehicle operating licence" ? ["vehicle operating licence", "operating licence"] : ["vehicle licence disc"];
      if (!documents.some((item) => aliases.includes(item.name.trim().toLocaleLowerCase("en-ZA")))) documents.push({ name, attachmentUrl: "" });
    }
    return documents;
  };
  const cloneSkills = () => skills.map((skill) => { const { maxTravelDistanceKm: _legacyDistance, ...currentSkill } = skill; return ({ ...currentSkill, serviceModes: skill.serviceModes?.length ? [...skill.serviceModes] : (provider?.deliveryModes?.length ? [...provider.deliveryModes] : ["ONSITE"]), licencesQualifications: skill.category.trim().toLocaleLowerCase() === "driving" ? withDrivingDocuments(skill.licencesQualifications ?? [], skill.drivingServiceType) : (skill.licencesQualifications ?? []).map((item) => ({ ...item })), portfolio: skill.category.trim().toLocaleLowerCase() === "driving" ? [] : (skill.portfolio ?? []).map((item) => ({ ...item, links: [...(item.links ?? [])], imageUrls: [...(item.imageUrls ?? [])] })) }); });
  const openSkillDrawer = (index: number, drawerMode: "view" | "edit") => {
    setSkillDraft(cloneSkills()); setSelectedSkillIndex(index); setRemovedSkillName(""); setSkillDrawerMode(drawerMode);
    setSkillSearch(""); setSkillError(""); setSkillMessage(""); setEditingSkills(drawerMode === "edit"); setSkillDrawerVisible(true);
  };
  const startSkillEditing = () => {
    setSkillDraft(cloneSkills()); setSelectedSkillIndex(null); setRemovedSkillName(""); setSkillDrawerMode("add");
    setSkillSearch(""); setSkillError(""); setSkillMessage(""); setEditingSkills(true); setSkillDrawerVisible(true);
  };
  const closeSkillDrawer = () => { if (savingSkills) return; setSkillDrawerVisible(false); setSkillError(""); setSkillMessage(""); };
  const reviewForSkill = (category: string) => profile?.skillReviewStatuses?.find((item) => item.category.trim().toLowerCase() === category.trim().toLowerCase());
  const qualificationExpiryMessage = (expiryDate?: string) => {
    if (!expiryDate || !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) return null;
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const days = Math.round((Date.parse(`${expiryDate}T00:00:00.000Z`) - Date.parse(`${today}T00:00:00.000Z`)) / 86_400_000);
    if (days < 0) return "Expired — upload a valid replacement and submit it for approval before this skill can receive new requests.";
    if (days === 0) return "Expires today. Upload the renewal and submit it for approval.";
    if (days <= 30) return `Expires in ${days} days. Upload the renewal and submit it for approval.`;
    return null;
  };
  const updateSkill = (index: number, patch: Partial<ProfileSkill>) => setSkillDraft((current) => current.map((skill, itemIndex) => itemIndex === index ? { ...skill, ...patch } : skill));
  const toggleSkillPaused = async (index: number) => {
    const currentSkill = skills[index];
    if (!currentSkill || skillMutationInProgressRef.current || reviewForSkill(currentSkill.category)?.status !== "APPROVED") return;
    skillMutationInProgressRef.current = true;
    const isPaused = !currentSkill.isPaused;
    const next = cloneSkills().map((skill, itemIndex) =>
      itemIndex === index ? { ...skill, isPaused } : skill,
    );
    setSkillDraft(next); setSavingSkills(true); setSkillError("");
    try {
      const result = await apiRequest<OnboardingProfile>("/profile/onboarding", { method: "PATCH", body: JSON.stringify({ skills: next }) }, true);
      setProfile(result);
      setSkillMessage(isPaused ? `${currentSkill.category} has been paused.` : `${currentSkill.category} is active again.`);
    } catch (e) { setSkillError(e instanceof Error ? e.message : "Could not update this skill."); setSkillDraft(cloneSkills()); }
    finally { skillMutationInProgressRef.current = false; setSavingSkills(false); }
  };
  const removeSkill = (index: number) => {
    const currentSkill = skills[index];
    if (!currentSkill || savingSkills || skillMutationInProgressRef.current) return;
    Alert.alert(
      "Remove skill?",
      `Remove ${currentSkill.category} from your profile? This change will be saved immediately.`,
      [
        { text: "Keep skill", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: () => {
            void (async () => {
              if (skillMutationInProgressRef.current) return;
              skillMutationInProgressRef.current = true;
              const next = cloneSkills().filter((_, itemIndex) => itemIndex !== index);
              setSavingSkills(true);
              setSkillError("");
              setSkillMessage("");
              try {
                const result = await apiRequest<OnboardingProfile>("/profile/onboarding", {
                  method: "PATCH",
                  body: JSON.stringify({ skills: next }),
                }, true);
                setProfile(result);
                setSkillDraft(result.skills ?? []);
                setSkillMessage(`${currentSkill.category} was removed from your profile.`);
              } catch (e) {
                setSkillError(e instanceof Error ? e.message : "Could not remove this skill. Please try again.");
              } finally {
                skillMutationInProgressRef.current = false;
                setSavingSkills(false);
              }
            })();
          },
        },
      ],
    );
  };
  const updateQualification = (skillIndex: number, qualificationIndex: number, patch: Partial<{ name: string; attachmentUrl: string; attachmentName?: string; hasExpiryDate?: boolean; expiryDate?: string }>) => setSkillDraft((current) => current.map((skill, index) => index !== skillIndex ? skill : { ...skill, licencesQualifications: (skill.licencesQualifications ?? []).map((item, qIndex) => qIndex === qualificationIndex ? { ...item, ...patch } : item) }));
  const uploadQualification = async (skillIndex: number, qualificationIndex: number) => {
    if (skillMutationInProgressRef.current) return;
    skillMutationInProgressRef.current = true;
    try {
      const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.9 });
      if (picked.canceled || !picked.assets[0]) return;
      const asset = picked.assets[0];
      const file = new File(asset.uri);
      const fileName = asset.fileName ?? file.name ?? "qualification-image.jpg";
      const extension = fileName.split(".").pop()?.toLowerCase();
      const extensionMime: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
      const contentType = [file.type, asset.mimeType, extensionMime[extension ?? ""]]
        .map((value) => value?.toLowerCase().split(";")[0]?.trim())
        .find((value) => value && ["image/jpeg", "image/png", "image/webp"].includes(value));
      if (!contentType || !Number.isFinite(file.size) || file.size < 1) throw new Error("Choose a valid JPEG, PNG or WebP image.");
      if (file.size > 10 * 1024 * 1024) throw new Error("The selected image must be 10 MB or smaller.");
      setSavingSkills(true); setSkillError(""); setSkillMessage("");
      const reservation = await apiRequest<{ assetId: string; cloudName: string; apiKey: string; timestamp: number; signature: string; publicId: string; assetFolder: string; maxBytes: number }>("/identity-verification/uploads", {
        method: "POST", body: JSON.stringify({ fileName, contentType, sizeBytes: file.size, purpose: "PROVIDER_QUALIFICATION" }),
      }, true);
      if (file.size > reservation.maxBytes) throw new Error("The selected document exceeds the secure upload limit.");
      if (!reservation.cloudName || !reservation.signature || !reservation.apiKey) throw new Error("Secure upload is not configured. Please contact support.");
      const upload = await file.upload(`https://api.cloudinary.com/v1_1/${reservation.cloudName}/image/upload`, {
        httpMethod: "POST", uploadType: UploadType.MULTIPART, fieldName: "file", mimeType: contentType,
        parameters: { api_key: reservation.apiKey, timestamp: String(reservation.timestamp), signature: reservation.signature, public_id: reservation.publicId, folder: reservation.assetFolder, type: "authenticated", overwrite: "false", unique_filename: "false", use_filename: "false" },
      });
      if (upload.status < 200 || upload.status >= 300) throw new Error("The document upload was rejected. Please try again.");
      await apiRequest("/identity-verification/uploads/confirm", { method: "POST", body: JSON.stringify({ assetId: reservation.assetId }) }, true);
      setQualificationPreviews((current) => ({ ...current, [reservation.assetId]: { uri: asset.uri } }));
      updateQualification(skillIndex, qualificationIndex, { attachmentUrl: reservation.assetId, attachmentName: fileName });
      setSkillMessage("Supporting document uploaded securely. Submit the updated skill for approval.");
    } catch (e) {
      setSkillError(e instanceof Error ? e.message : "Could not upload this document.");
    } finally { skillMutationInProgressRef.current = false; setSavingSkills(false); }
  };
  const updatePortfolio = (skillIndex: number, portfolioIndex: number, patch: Partial<{ title: string; description: string; links?: string[]; imageUrls?: string[]; linkTitle?: string; linkUrl?: string }>) => setSkillDraft((current) => current.map((skill, index) => index !== skillIndex ? skill : { ...skill, portfolio: (skill.portfolio ?? []).map((item, pIndex) => pIndex === portfolioIndex ? { ...item, ...patch } : item) }));
  const addSkill = (category: string) => {
    const normalized = category.trim();
    if (!normalized || skillDraft.length >= 5 || skillDraft.some((skill) => skill.category?.trim().toLowerCase() === normalized.toLowerCase())) return;
    setSkillDraft((current) => [...current, { category: normalized, description: "", yearsOfExperience: "", hourlyRate: "", perKilometreRate: "", assessmentRequired: normalized.toLocaleLowerCase() === "driving" ? false : true, assessmentFee: "0", serviceModes: provider?.deliveryModes?.length ? [...provider.deliveryModes] : ["ONSITE"], licencesQualifications: normalized.toLocaleLowerCase() === "driving" ? withDrivingDocuments() : [], portfolio: [] }]);
    setSkillSearch(""); setSkillError("");
  };
  const cleanedSkillDraft = () => skillDraft.map((skill) => {
    const { maxTravelDistanceKm: _legacyDistance, ...currentSkill } = skill;
    return ({
    ...currentSkill,
    category: String(skill.category ?? "").trim(),
    description: String(skill.description ?? "").trim(),
    yearsOfExperience: String(skill.yearsOfExperience ?? "").trim(),
    licencesQualifications: (skill.licencesQualifications ?? []).filter((item) => item.name.trim() || item.attachmentUrl.trim()),
    portfolio: (skill.portfolio ?? []).filter((item) => item.title.trim() || item.description.trim() || item.linkUrl?.trim() || item.links?.length || item.imageUrls?.length),
  }); }).filter((skill) => skill.category);
  const persistSkillDraft = async () => {
    const cleaned = cleanedSkillDraft();
    if (cleaned.length > 5) throw new Error("You can add a maximum of 5 skills.");
    if (new Set(cleaned.map((skill) => skill.category.toLowerCase())).size !== cleaned.length) throw new Error("Each skill can only be added once.");
    const result = await apiRequest<OnboardingProfile>("/profile/onboarding", { method: "PATCH", body: JSON.stringify({ skills: cleaned }) }, true);
    setProfile(result);
    return cleaned;
  };
  const saveSkills = async () => {
    if (skillMutationInProgressRef.current) return;
    skillMutationInProgressRef.current = true;
    setSavingSkills(true); setSkillError(""); setSkillMessage("");
    try {
      await persistSkillDraft();
      setEditingSkills(false); setSkillDrawerVisible(false); setSkillSearch(""); setSkillMessage("Your skill changes have been saved.");
    } catch (e) { setSkillError(e instanceof Error ? e.message : "Could not save your skills."); }
    finally { skillMutationInProgressRef.current = false; setSavingSkills(false); }
  };
  const submitSkillsForReview = async () => {
    if (skillMutationInProgressRef.current) return;
    skillMutationInProgressRef.current = true;
    setSavingSkills(true); setSkillError(""); setSkillMessage("");
    try {
      for (const skill of skillDraft) {
        if (skill.category.trim().toLocaleLowerCase("en-ZA") === "driving") {
          if (!["PASSENGER_E_HAILING", "DELIVERY", "OTHER"].includes(String(skill.drivingServiceType ?? ""))) {
            throw new Error("Choose Passenger / e-hailing, Delivery or Other driving for your Driving skill.");
          }
          if (![skill.vehicleMake, skill.vehicleModel, skill.vehicleYear, skill.vehicleColour, skill.vehicleRegistration].every((value) => String(value ?? "").trim())) {
            throw new Error("Complete the vehicle make, model, year, colour and registration for your Driving skill.");
          }
          if (!/^\d{4}$/.test(String(skill.vehicleYear)) || Number(skill.vehicleYear) < 2010 || Number(skill.vehicleYear) > new Date().getFullYear()) {
            throw new Error("Choose a vehicle model year from 2010 to the current year.");
          }
          if (skill.drivingServiceType === "PASSENGER_E_HAILING" && (!String(skill.passengerCapacity ?? "").trim() || Number(skill.passengerCapacity) < 1)) {
            throw new Error("Enter the passenger capacity for your passenger / e-hailing vehicle.");
          }
          const documents = skill.licencesQualifications ?? [];
          const attached = (names: string[]) => documents.some((document) => names.includes(document.name.trim().toLocaleLowerCase("en-ZA")) && Boolean(document.attachmentUrl.trim()));
          if (!attached(["driver licence", "driving licence", "driver's licence"])) throw new Error("Attach your Driver's Licence before submitting the Driving skill.");
          if (!attached(["prdp", "professional driving permit"])) throw new Error("Attach your PrDP before submitting the Driving skill.");
          if (skill.drivingServiceType === "PASSENGER_E_HAILING") {
            if (!attached(["vehicle operating licence", "operating licence"])) throw new Error("Attach your vehicle operating licence before submitting passenger / e-hailing Driving.");
            if (!attached(["vehicle licence disc"])) throw new Error("Attach your vehicle licence disc before submitting passenger / e-hailing Driving.");
          }
        }
        for (const document of skill.licencesQualifications ?? []) {
          const hasExpiryDate = document.hasExpiryDate ?? Boolean(document.expiryDate);
          if (hasExpiryDate && !/^\d{4}-\d{2}-\d{2}$/.test(document.expiryDate ?? "")) {
            throw new Error(`Enter the expiry date shown on ${document.name || "each document"}, or uncheck the expiry option if the document has no expiry date.`);
          }
        }
      }
      await persistSkillDraft();
      await apiRequest("/profile/onboarding/submit", { method: "POST", body: "{}" }, true);
      const refreshed = await apiRequest<OnboardingProfile>("/profile/onboarding", {}, true);
      setProfile(refreshed); setSkillDraft(refreshed.skills ?? []);
      setEditingSkills(false); setSkillDrawerVisible(false); setSkillSearch(""); setSkillMessage("Your skill changes have been submitted for review.");
    } catch (e) { setSkillError(e instanceof Error ? e.message : "Could not submit your skills for review."); }
    finally { skillMutationInProgressRef.current = false; setSavingSkills(false); }
  };
  const refreshPaymentMethods = async () => {
    const requestVersion = ++paymentRefreshVersionRef.current;
    const isLatestRequest = () => requestVersion === paymentRefreshVersionRef.current;
    setPaymentLoading(true); setPaymentError("");
    try {
      const methods = await apiRequest<SavedPaymentMethod[]>("/marketplace/payment-methods", {}, true);
      if (!isLatestRequest()) return;
      setPaymentMethods(methods);
      setPaymentNotice("Your saved payment methods have been refreshed.");
    } catch (e) {
      if (isLatestRequest()) setPaymentError(e instanceof Error ? e.message : "Could not load saved cards.");
    } finally {
      if (isLatestRequest()) setPaymentLoading(false);
    }
  };
  const addPaymentCard = async () => {
    if (!paymentConsentAccepted) {
      setPaymentError("Please confirm the saved-card payment authorisation before continuing.");
      return;
    }
    if (paymentBusy || paymentMutationInProgressRef.current) return;
    paymentMutationInProgressRef.current = true;
    setPaymentBusy(true); setPaymentError(""); setPaymentNotice("");
    try {
      const result = await apiRequest<{ checkoutUrl: string; accessCode: string; publicKey: string; reference: string }>("/marketplace/payment-methods/paystack/setup", {
        method: "POST", body: JSON.stringify({ accepted: true }),
      }, true);
      if (!result.checkoutUrl || !/^https:\/\//i.test(result.checkoutUrl) || !result.reference
        || !result.accessCode || !result.publicKey?.startsWith("pk_test_")) {
        throw new Error("Paystack did not return a valid native card-registration session.");
      }
      setPaymentSetupReference(result.reference);
      setPaymentAccessCode(result.accessCode);
      setPaymentPublicKey(result.publicKey);
      setPaymentCheckoutUrl(result.checkoutUrl);
    } catch (e) { setPaymentError(e instanceof Error ? e.message : "Could not start secure card registration."); }
    finally { paymentMutationInProgressRef.current = false; setPaymentBusy(false); }
  };
  const handlePaystackCardSetupResult = async (rawMessage: string) => {
    let payload: { type?: string; reference?: string; message?: string };
    try { payload = JSON.parse(rawMessage); } catch { return; }
    if (payload.type === "PAYSTACK_CHECKOUT_CANCELLED") {
      setPaymentCheckoutUrl(null);
      setPaymentSetupReference(null);
      setPaymentAccessCode(null);
      setPaymentPublicKey(null);
      setPaymentNotice("Card registration was cancelled. You can try again.");
      return;
    }
    if (payload.type === "PAYSTACK_CHECKOUT_ERROR") {
      setPaymentError(payload.message || "Paystack could not open the card form.");
      return;
    }
    if (payload.type !== "PAYSTACK_CHECKOUT_RETURN" || paymentResultHandlingRef.current) return;
    const reference = payload.reference ?? paymentSetupReference;
    paymentResultHandlingRef.current = true;
    const requestVersion = ++paymentRefreshVersionRef.current;
    const isLatestRequest = () => requestVersion === paymentRefreshVersionRef.current;
    try {
      setPaymentCheckoutUrl(null);
    setPaymentSetupReference(null);
    setPaymentAccessCode(null);
    setPaymentPublicKey(null);
    if (!reference) {
      setPaymentNotice("Paystack did not return a payment reference. Refresh your saved cards before trying again.");
      return;
    }
    setPaymentNotice("Paystack returned to AnySkill. Verifying the transaction and initiating the automatic R1.00 refund…");
    await apiRequest(
      `/marketplace/payment-methods/verification/${encodeURIComponent(reference)}/verify`,
      { method: "POST" },
      true,
    ).catch(() => null);
    for (let attempt = 0; attempt < 6; attempt += 1) {
      if (!isLatestRequest()) return;
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 1800));
      try {
        const methods = await apiRequest<SavedPaymentMethod[]>("/marketplace/payment-methods", {}, true);
        if (!isLatestRequest()) return;
        setPaymentMethods(methods);
        const verification = await apiRequest<{ status: string; refundStatus?: string | null; refundProcessedAt?: string | null } | null>("/marketplace/payment-methods/verification-status", {}, true).catch(() => null);
        const active = methods.some((method) => method.provider === "PAYSTACK" && method.status === "ACTIVE");
        if (active) {
          const refundMessage = verification?.refundStatus === "PROCESSED"
            ? " The R1.00 refund is confirmed as processed."
            : verification?.refundStatus === "FAILED" || verification?.refundStatus === "NEEDS_ATTENTION"
              ? " Paystack has flagged the refund for follow-up; check the refund status with AnySkill support."
              : " The automatic R1.00 refund has been initiated and is being processed.";
          setPaymentNotice(`Your Paystack card is saved securely and ready for approved completed jobs.${refundMessage}`);
          return;
        }
        if (!active && verification?.status === "REFUND_PENDING"
          && verification.refundStatus === "PROCESSED") {
          setPaymentNotice("Paystack has refunded the R1.00 verification charge, but this card could not be saved. Try another card.");
          return;
        }
        if (!active && verification?.status === "REFUND_PENDING"
          && (verification.refundStatus === "FAILED" || verification.refundStatus === "NEEDS_ATTENTION")) {
          setPaymentNotice("No card was saved. Paystack needs follow-up to complete the automatic refund; contact AnySkill support.");
          return;
        }
      } catch {
        // ITN delivery and card registration can complete asynchronously.
      }
    }
      setPaymentNotice("Paystack verification or the automatic refund request is still processing. Refresh your saved cards shortly.");
    } finally {
      paymentResultHandlingRef.current = false;
    }
  };
  const chooseDefaultCard = async (methodId: string) => {
    if (paymentBusy || paymentMutationInProgressRef.current) return;
    paymentMutationInProgressRef.current = true;
    setPaymentBusy(true); setPaymentError(""); setPaymentNotice("");
    try {
      const result = await apiRequest<{ paymentMethods: SavedPaymentMethod[] }>(`/marketplace/payment-methods/${methodId}/default`, { method: "POST", body: "{}" }, true);
      setPaymentMethods(result.paymentMethods);
      setPaymentNotice("Your default payment card has been updated.");
    } catch (e) { setPaymentError(e instanceof Error ? e.message : "Could not update your default card."); }
    finally { paymentMutationInProgressRef.current = false; setPaymentBusy(false); }
  };
  const removePaymentCard = async (methodId: string) => {
    if (paymentBusy || paymentMutationInProgressRef.current) return;
    paymentMutationInProgressRef.current = true;
    setPaymentBusy(true); setPaymentError(""); setPaymentNotice("");
    try {
      await apiRequest(`/marketplace/payment-methods/${methodId}`, { method: "DELETE" }, true);
      await refreshPaymentMethods();
      setPaymentNotice("The card was removed from your AnySkill profile.");
    } catch (e) { setPaymentError(e instanceof Error ? e.message : "Could not remove this card."); }
    finally { paymentMutationInProgressRef.current = false; setPaymentBusy(false); }
  };

  const personName = [profile?.profile?.firstName, profile?.profile?.lastName].filter(Boolean).join(" ");
  const location = [profile?.profile?.houseNumber, profile?.profile?.address, profile?.profile?.suburb, profile?.profile?.city, profile?.profile?.province, profile?.profile?.postalCode, profile?.profile?.country].filter(Boolean).join(", ");
  const roleStatus = mode === "provider" ? providerStatus : seekerStatus;

  const rows = [
    { id: "personal", title: "Personal information", summary: personName || email, detail: [personName, profile?.profile?.phone, location].filter(Boolean).join("\n") || "Your personal details will appear here once saved." },
    { id: "identity", title: "Identity verification", summary: identityVerified ? "Verified" : statusLabel(identityValue), detail: identityVerified ? "Your identity verification has been approved." : "Complete or check your identity verification to unlock protected marketplace actions." },
    ...(mode === "provider" ? [
      { id: "skills", title: "Skills & Pricing", summary: `${skillNames.length} skills · ${approvedSkillCount} approved · ${pendingSkillCount} pending · ${rejectedSkillCount} rejected`, detail: skillNames.length ? skills.map((skill) => {
        const review = profile?.skillReviewStatuses?.find((item) => item.category.trim().toLowerCase() === skill.category.trim().toLowerCase());
        const parts = [`${skill.category} — ${statusLabel(review?.status ?? "NOT_SUBMITTED")}`];
        if (skill.category.trim().toLocaleLowerCase() === "driving" && skill.perKilometreRate != null && String(skill.perKilometreRate).trim()) parts.push(`Rate: R${skill.perKilometreRate}/km`);
        else if (skill.hourlyRate != null && String(skill.hourlyRate).trim()) parts.push(`Rate: R${skill.hourlyRate}/hour`);
        if (skill.category.trim().toLocaleLowerCase() !== "driving") parts.push("Assessment required · no additional fee");
        if (skill.yearsOfExperience) parts.push(`Experience: ${skill.yearsOfExperience}`);
        if (skill.description) parts.push(skill.description);
        if (review?.decisionReason) parts.push(`Review feedback: ${review.decisionReason}`);
        return parts.join("\n");
      }).join("\n\n") + (portfolioSkills.length ? `\n\n${portfolioCount} portfolio entries` : "") : "No skills have been added yet. Add your skills and supporting details here." },
      { id: "areas", title: "Service areas", summary: provider?.serviceAreas?.length ? provider.serviceAreas.join(", ") : location || "Not configured", detail: provider?.serviceAreas?.length ? provider.serviceAreas.join("\n") : "Your service locations will appear here when configured." },
      { id: "wallet", title: "Wallet", summary: "View your available balance and transaction history", detail: "Open your Service Provider wallet." },
    ] : [
      { id: "payments", title: "Payment methods", summary: paymentMethods.length ? `${paymentMethods.length} saved card${paymentMethods.length === 1 ? "" : "s"}` : "No saved cards", detail: "Manage the Paystack card used when you approve completed service work." },
    ]),
  ];

  return (
    <>
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <View style={styles.profileHeading}>
        <Text style={styles.profileScreenTitle}>Profile</Text>
        <Text style={styles.profileScreenSubtitle}>Manage your personal details and AnySkill account.</Text>
      </View>
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Your information</Text>
        <Text style={styles.sectionHint}>Tap a section to view or update it.</Text>
      </View>

      {loading ? <ContentLoader variant="section" rows={4} /> : rows.map((item) => {
        const isExpanded = expanded === item.id;
        const isIdentity = item.id === "identity";
        const isSkills = item.id === "skills";
        const isPayments = item.id === "payments";
        const isWallet = item.id === "wallet";
        return (
          <View key={item.id} style={styles.rowCard}>
            <Pressable accessibilityRole="button" accessibilityState={isWallet ? undefined : { expanded: isExpanded }} onPress={() => isWallet ? onOpenWallet() : setExpanded(isExpanded ? null : item.id)} style={styles.rowButton}>
              <View style={styles.rowIconTile}>
                <Text style={styles.rowIconGlyph}>{item.id === "personal" ? "◉" : item.id === "identity" ? "✓" : item.id === "skills" ? "✦" : item.id === "areas" ? "⌖" : item.id === "wallet" ? "R" : "▣"}</Text>
              </View>
              <View style={styles.rowCopy}>
                <Text style={styles.rowTitle}>{item.title}</Text>
                <Text style={styles.rowSummary} numberOfLines={1}>{item.summary}</Text>
              </View>
              {isIdentity ? <View style={[styles.statusBadge, identityVerified ? styles.goodBadge : styles.pendingBadge]}><Text style={[styles.statusText, identityVerified ? styles.goodText : styles.pendingText]}>{identityVerified ? "Verified" : "Review"}</Text></View> : null}
              <Text style={styles.chevron}>{isWallet ? "›" : isExpanded ? "−" : "+"}</Text>
            </Pressable>
            {isExpanded ? <View style={styles.detail}>
              {!isSkills && !isPayments && !isIdentity && item.id !== "areas" && item.id !== "personal" ? <Text style={styles.detailText}>{item.detail}</Text> : null}
              {item.id === "personal" ? <PersonalInformationEditor initial={profile?.profile ?? {}} onSaved={(saved) => setProfile((current) => current ? { ...current, profile: { ...(current.profile ?? {}), ...saved } } : { profile: saved })} /> : null}
              {item.id === "areas" ? <View style={styles.serviceAreaSettings}>
                <Text style={styles.detailText}>Choose where you want to receive service requests. You can select one or both areas.</Text>
                <Pressable accessibilityRole="button" accessibilityLabel="Choose service areas" onPress={openServiceAreaPicker} style={styles.serviceAreaDropdown}>
                  <Text style={styles.serviceAreaDropdownText}>{provider?.serviceAreas?.length ? provider.serviceAreas.join(" · ") : "Select service areas"}</Text>
                  <Text style={styles.serviceAreaDropdownChevron}>⌄</Text>
                </Pressable>
                <Text style={styles.skillLimitHint}>Available areas for now: Johannesburg and Pretoria.</Text>
              </View> : null}
              {isIdentity ? <View style={styles.identityAttachments}>
                <Text style={styles.identitySectionLabel}>Identity documents</Text>
                {((identity?.idType ?? "SMART_ID_CARD") === "GREEN_ID_BOOK"
                  ? [{ purpose: "ID_BOOK_PAGE_1", title: "Green ID book · Photo/details page", uploaded: identity?.bookPage1Uploaded }]
                  : [{ purpose: "ID_DOCUMENT_FRONT", title: "Smart ID card · Front", uploaded: identity?.idFrontUploaded }, { purpose: "ID_DOCUMENT_BACK", title: "Smart ID card · Back", uploaded: identity?.idBackUploaded }])
                  .map((item) => <View key={item.purpose} style={styles.identityAttachment}>
                    <View style={styles.identityAttachmentHeader}><Text style={styles.identityAttachmentTitle}>{item.title}</Text><Text style={[styles.identityAttachmentStatus, identityVerified ? styles.goodText : item.uploaded ? styles.pendingText : styles.missingText]}>{identityVerified ? "Verified" : item.uploaded ? statusLabel(identityValue) : "Not uploaded"}</Text></View>
                    {identityPreviews[item.purpose] ? <Image source={identityPreviews[item.purpose]} resizeMode="contain" style={styles.identityPreviewImage} /> : <Text style={styles.detailText}>{item.uploaded ? "Document uploaded. Preview unavailable." : "No document attached."}</Text>}
                  </View>)}
                <View style={styles.identityAttachment}>
                  <View style={styles.identityAttachmentHeader}><Text style={styles.identityAttachmentTitle}>Live selfie</Text><Text style={[styles.identityAttachmentStatus, identityVerified ? styles.goodText : identity?.selfieUploaded ? styles.pendingText : styles.missingText]}>{identityVerified ? "Verified" : identity?.selfieUploaded ? statusLabel(identityValue) : "Not uploaded"}</Text></View>
                  {identityPreviews.ID_SELFIE ? <Image source={identityPreviews.ID_SELFIE} resizeMode="contain" style={styles.identityPreviewImage} /> : <Text style={styles.detailText}>{identity?.selfieUploaded ? "Selfie uploaded. Preview unavailable." : "No selfie attached."}</Text>}
                </View>
                {!identityVerified ? <Pressable accessibilityRole="button" onPress={onStartVerification} style={styles.detailAction}><Text style={styles.detailActionText}>Open verification</Text></Pressable> : null}
              </View> : null}
              {isPayments ? <View style={styles.paymentManager}>
                {!paymentCheckoutUrl ? <>
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: paymentConsentAccepted }}
                    onPress={() => { setPaymentConsentAccepted((current) => !current); setPaymentError(""); }}
                    style={styles.paymentConsentRow}
                  >
                    <View style={[styles.paymentConsentBox, paymentConsentAccepted && styles.paymentConsentBoxChecked]}>
                      {paymentConsentAccepted ? <Text style={styles.paymentConsentTick}>✓</Text> : null}
                    </View>
                    <Text style={styles.paymentConsentText}>I authorise AnySkill to charge this card for completed jobs I approve.</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    disabled={paymentBusy || !paymentConsentAccepted}
                    onPress={() => { setPaymentError(""); setPaymentNotice(""); void addPaymentCard(); }}
                    style={[styles.paymentAddButton, (paymentBusy || !paymentConsentAccepted) && styles.paymentAddButtonDisabled]}
                  >
                    <Text style={styles.paymentAddButtonText}>{paymentBusy ? "Preparing secure checkout…" : "＋ Add payment card"}</Text>
                  </Pressable>
                </> : <View style={styles.paymentInlineCheckout}>
                  <View style={styles.paymentCheckoutHeader}>
                    <View style={styles.paymentModalCopy}>
                      <Text style={styles.paymentModalTitle}>Secure card registration</Text>
                      
                    </View>
                    <Pressable accessibilityRole="button" accessibilityLabel="Close card form" onPress={() => {
                      setPaymentCheckoutUrl(null);
                      setPaymentSetupReference(null);
                      setPaymentAccessCode(null);
                      setPaymentPublicKey(null);
                      setPaymentNotice("Card registration closed. Your saved cards have not changed.");
                    }} style={styles.drawerClose}><Text style={styles.drawerCloseText}>×</Text></Pressable>
                  </View>
                  <View style={styles.paymentInlineCheckoutWebView}>
                    <PaystackCheckout url={paymentCheckoutUrl} reference={paymentSetupReference ?? ""} accessCode={paymentAccessCode ?? ""} publicKey={paymentPublicKey ?? ""} onResult={(message) => { void handlePaystackCardSetupResult(message); }} />
                  </View>
                </View>}
                {paymentBusy ? <ActivityIndicator size="small" color={colors.primary} /> : null}
                {paymentMethods.length ? paymentMethods.map((method) => <View key={method.id} style={styles.paymentCard}>
                  <View style={styles.paymentCardCopy}>
                    <Text style={styles.paymentCardTitle}>{method.cardBrand || "Bank card"}{method.lastFour ? ` ending ••${method.lastFour}` : ""}</Text>
                    <Text style={styles.paymentCardHint}>{method.isDefault ? "Default card" : "Saved card"}</Text>
                  </View>
                  {method.isDefault ? <View style={styles.statusBadge}><Text style={[styles.statusText, styles.goodText]}>DEFAULT</Text></View> : <Pressable disabled={paymentBusy} onPress={() => void chooseDefaultCard(method.id)} style={styles.paymentAction}><Text style={styles.paymentActionText}>Make default</Text></Pressable>}
                  <Pressable disabled={paymentBusy} onPress={() => void removePaymentCard(method.id)} style={styles.paymentRemove}><Text style={styles.paymentRemoveText}>Remove</Text></Pressable>
                </View>) : null}
                {!!paymentNotice && <Text style={styles.skillSuccess}>{paymentNotice}</Text>}
                {!!paymentError && <Text style={styles.skillError}>{paymentError}</Text>}
              </View> : null}
              {isSkills ? <View style={styles.skillManager}>
                {skills.length ? skills.map((skill, index) => {
                  const review = reviewForSkill(skill.category);
                  const reviewStatus = review?.status ?? "NOT_SUBMITTED";
                  const statusStyle = reviewStatus === "APPROVED" ? styles.goodBadge : reviewStatus === "REJECTED" ? styles.rejectedBadge : reviewStatus === "PENDING" || reviewStatus === "UNDER_REVIEW" ? styles.pendingBadge : styles.neutralBadge;
                  const statusTextStyle = reviewStatus === "APPROVED" ? styles.goodText : reviewStatus === "REJECTED" ? styles.rejectedText : reviewStatus === "PENDING" || reviewStatus === "UNDER_REVIEW" ? styles.pendingText : styles.neutralText;
                  return <View key={skill.category.toLowerCase()} style={[styles.profileSkillRow, skill.isPaused && styles.profileSkillPaused]}>
                    <View style={styles.profileSkillCopy}>
                      <Text style={styles.profileSkillName}>{skill.category}{skill.isPaused ? " · Paused" : ""}</Text>
                      <View style={[styles.skillStatusBadge, statusStyle]}><Text style={[styles.skillStatusText, statusTextStyle]}>{statusLabel(reviewStatus)}</Text></View>
                    </View>
                    <View style={styles.skillIconActions}>
                      <Pressable accessibilityRole="button" accessibilityLabel={`View ${skill.category}`} onPress={() => openSkillDrawer(index, "view")} hitSlop={4} style={styles.skillIconButton}><Text style={styles.skillViewIcon}>👁</Text></Pressable>
                      <Pressable accessibilityRole="button" accessibilityLabel={`Edit ${skill.category}`} onPress={() => openSkillDrawer(index, "edit")} hitSlop={4} style={styles.skillIconButton}><Text style={styles.skillEditIcon}>✎</Text></Pressable>
                      <Pressable accessibilityRole="button" accessibilityLabel={`${skill.isPaused ? "Resume" : "Pause"} ${skill.category}`} accessibilityState={{ disabled: savingSkills || reviewStatus !== "APPROVED" }} disabled={savingSkills || reviewStatus !== "APPROVED"} onPress={() => void toggleSkillPaused(index)} hitSlop={4} style={[styles.skillIconButton, skill.isPaused && styles.skillPausedButton, reviewStatus !== "APPROVED" && styles.skillDisabled]}><Text style={styles.skillPauseIcon}>{skill.isPaused ? "▶" : "Ⅱ"}</Text></Pressable>
                      <Pressable accessibilityRole="button" accessibilityLabel={`Delete ${skill.category}`} accessibilityHint="Deletes this skill after confirmation" disabled={savingSkills} onPress={() => removeSkill(index)} hitSlop={4} style={styles.skillRemoveButton}><Text style={styles.skillRemoveIcon}>×</Text></Pressable>
                    </View>
                  </View>;
                }) : <Text style={styles.skillLimitHint}>No skills added yet. Add your first skill to your Service Provider profile.</Text>}
                {!!skillMessage && <Text style={styles.skillSuccess}>{skillMessage}</Text>}
                {!!skillError && <Text style={styles.skillError}>{skillError}</Text>}
                <Pressable accessibilityRole="button" disabled={skills.length >= 5} onPress={startSkillEditing} style={[styles.detailAction, skills.length >= 5 && styles.skillDisabled]}><Text style={styles.detailActionText}>＋ Add skill</Text></Pressable>
                <Text style={styles.skillLimitHint}>Up to 5 skills · Manage each skill separately</Text>
              </View> : null}

            </View> : null}
          </View>
        );
      })}

      {!loading && !error && mode === "provider" && !provider && <Text style={styles.helper}>Your Service Provider profile has not been configured yet.</Text>}
      {!!error && <View style={styles.errorBox}><Text style={styles.errorText}>{error}</Text><Pressable onPress={() => void refresh()}><Text style={styles.retry}>Try again</Text></Pressable></View>}

      {mode === "provider" && provider ? <View style={styles.ratingsCard}>
        <Text style={styles.ratingsTitle}>Your AnySkill ratings</Text>
        <View style={styles.overallRating}>
          <Text style={styles.overallValue}>{provider.ratings?.overallIsRated ? `${provider.ratings.overall.toFixed(1)} ★` : "—"}</Text>
          <View style={styles.overallCopy}>
            <Text style={styles.ratingLabel}>Overall platform rating</Text>
            <Text style={styles.ratingHint}>
              {provider.ratings?.overallIsRated
                ? `${provider.ratings.overallReviewCount} customer reviews`
                : "No customer reviews yet"}
            </Text>
          </View>
        </View>
        {(provider.ratings?.skills ?? (provider.skillCategories ?? skillNames).map((category) => ({
          category, rating: null, reviewCount: 0, displayRating: 5, isRated: false,
        }))).map((item) => <View key={item.category} style={styles.ratingSkillRow}>
          <Text style={styles.ratingSkillName}>{item.category}</Text>
          <Text style={styles.ratingSkillValue}>{item.isRated ? `${item.displayRating.toFixed(1)} ★` : "Not yet rated"}</Text>
          <Text style={styles.ratingHint}>{item.isRated ? `${item.reviewCount} reviews` : "Not yet rated"}</Text>
        </View>)}
      </View> : null}

      <Pressable accessibilityRole="button" onPress={() => setSupportVisible(true)} style={[styles.rowCard, { padding: 16, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }]}>
        <View style={styles.rowCopy}>
          <Text style={styles.rowTitle}>Help & support</Text>
          <Text style={styles.rowSummary}>Create a support request and track replies from AnySkill.</Text>
        </View>
        <Text style={styles.chevron}>›</Text>
      </Pressable>
      <View style={styles.rowCard}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: expanded === "account" }}
          onPress={() => setExpanded(expanded === "account" ? null : "account")}
          style={styles.rowButton}
        >
          <View style={styles.rowCopy}>
            <Text style={styles.rowTitle}>Account settings</Text>
            <Text style={styles.rowSummary}>Email, security and account controls</Text>
          </View>
          <Text style={styles.chevron}>{expanded === "account" ? "−" : "+"}</Text>
        </Pressable>
        {expanded === "account" ? <View style={styles.detail}>
          <View style={styles.accountSettingItem}>
            <Text style={styles.accountSettingTitle}>Email address</Text>
            <Text style={styles.accountSettingValue}>{email}</Text>
            <Text style={[styles.accountSettingStatus, emailVerified ? styles.accountSettingStatusGood : styles.accountSettingStatusPending]}>{emailVerified ? "Verified" : "Not verified"}</Text>
          </View>
          <View style={styles.accountSettingDivider} />
          <View style={styles.accountSettingItem}>
            <Text style={styles.accountSettingTitle}>Security</Text>
            <Text style={styles.accountSettingValue}>{googleLinked ? "Google sign-in is connected." : "Email and password sign-in is active."}</Text>
            {!googleLinked ? <Pressable accessibilityRole="button" disabled={busy} onPress={onConnectGoogle}><Text style={styles.accountSettingAction}>Connect Google account</Text></Pressable> : null}
          </View>
          <View style={styles.accountSettingDivider} />
          <View style={styles.accountSettingItem}>
            <Text style={styles.accountSettingTitle}>Marketplace roles</Text>
            <Text style={styles.accountSettingValue}>Customer: {statusLabel(seekerStatus)} · Service Provider: {statusLabel(providerStatus)}</Text>
            <Text style={styles.accountSettingHint}>Swipe below to switch between your active roles.</Text>
          </View>
          <View style={styles.accountSettingDivider} />
          <View style={styles.accountSettingItem}>
            <Text style={styles.accountSettingTitle}>Delete profile</Text>
            <Text style={styles.accountSettingValue}>Permanently close your AnySkill account and remove your profile, identity-verification data, saved devices and notifications. Job and transaction records that must be retained for payment, legal or dispute purposes will be kept with your account details anonymised.</Text>
            <Pressable accessibilityRole="button" disabled={busy} onPress={onBeginDeleteProfile}><Text style={[styles.accountSettingAction, { color: "#B33B3B" }]}>Delete profile</Text></Pressable>
            {showDeleteConfirmation ? <View style={styles.deleteConfirmPanel}>
              <Text style={styles.detailText}>To confirm, type DELETE below. This action cannot be undone.</Text>
              <TextInput
                accessibilityLabel="Type DELETE to confirm account deletion"
                value={deleteConfirmation}
                onChangeText={onDeleteConfirmationChange}
                autoCapitalize="characters"
                autoCorrect={false}
                placeholder="Type DELETE"
                style={styles.deleteConfirmationInput}
              />
              <Pressable accessibilityRole="button" disabled={busy || deleteConfirmation.trim() !== "DELETE"} onPress={onConfirmDeleteProfile} style={[styles.deleteConfirmButton, (busy || deleteConfirmation.trim() !== "DELETE") && styles.skillDisabled]}>
                <Text style={styles.deleteConfirmButtonText}>{busy ? "Please wait…" : "Permanently delete my account"}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" disabled={busy} onPress={onCancelDeleteProfile} style={styles.deleteCancelButton}><Text style={styles.deleteCancelButtonText}>Cancel</Text></Pressable>
            </View> : null}
          </View>
        </View> : null}
      </View>
      <Pressable accessibilityRole="button" disabled={busy} onPress={onSignOut} style={[styles.signOutButton, busy && styles.skillDisabled]}>
        <Text style={styles.signOutButtonText}>{busy ? "Please wait…" : "Sign out"}</Text>
      </Pressable>
      {((mode === "provider" && seekerStatus === "ACTIVE") || (mode === "seeker" && providerStatus === "ACTIVE")) ? <View style={styles.customerModeToggleRow}>
        <View style={styles.customerModeToggleCopy}>
          <Text style={styles.customerModeToggleTitle}>{mode === "provider" ? "Switch to Customer mode" : "Switch to Service Provider mode"}</Text>
          <Text style={styles.customerModeToggleHint}>Swipe to switch modes.</Text>
        </View>
        <View
          accessibilityRole="adjustable"
          accessibilityLabel={mode === "provider" ? "Swipe to switch to Customer mode" : "Swipe to switch to Service Provider mode"}
          accessibilityHint="Swipe the handle from left to right to change modes."
          onLayout={(event) => setModeSwipeWidth(event.nativeEvent.layout.width)}
          style={[styles.modeSwipeTrack, busy && styles.skillDisabled]}
          {...modeSwipeResponder.panHandlers}
        >
          <Text pointerEvents="none" style={styles.modeSwipeTrackText}>SWIPE</Text>
          <Animated.View style={[styles.modeSwipeThumb, { transform: [{ translateX: modeSwipeX }] }]}>
            <Text style={styles.modeSwipeArrow}>››</Text>
          </Animated.View>
        </View>
      </View> : null}
    </ScrollView>
    <Modal visible={serviceAreaPickerVisible} transparent animationType="slide" onRequestClose={() => { if (!savingServiceAreas) setServiceAreaPickerVisible(false); }} statusBarTranslucent>
      <View style={styles.serviceAreaModalBackdrop}>
        <SafeAreaView edges={["top", "bottom"]} style={styles.serviceAreaSafeArea}>
          <View style={styles.serviceAreaModal}>
            <View style={styles.drawerHeader}>
              <View style={styles.drawerHeadingCopy}>
                <Text style={styles.paymentModalTitle}>Service areas</Text>
                <Text style={styles.paymentModalSubtitle}>Choose where you work and how far you are willing to travel.</Text>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel="Close service area selector" disabled={savingServiceAreas} onPress={() => setServiceAreaPickerVisible(false)} style={styles.drawerClose}><Text style={styles.drawerCloseText}>×</Text></Pressable>
            </View>
            {["Johannesburg", "Pretoria"].map((area) => {
              const selected = serviceAreaDraft.includes(area);
              return <Pressable key={area} accessibilityRole="checkbox" accessibilityState={{ checked: selected }} disabled={savingServiceAreas} onPress={() => setServiceAreaDraft((current) => selected ? current.filter((value) => value !== area) : [...current, area])} style={styles.serviceAreaOption}>
                <Text style={styles.serviceAreaOptionText}>{area}</Text>
                <View style={[styles.serviceAreaCheck, selected && styles.serviceAreaCheckSelected]}>{selected ? <Text style={styles.serviceAreaCheckMark}>✓</Text> : null}</View>
              </Pressable>;
            })}
            <View style={styles.serviceAreaRadius}>
              <Text style={styles.fieldLabel}>Working radius</Text>
              <View style={styles.serviceAreaRadiusInputRow}>
                <TextInput
                  accessibilityLabel="Working radius in kilometres"
                  value={workingRadiusDraft}
                  onChangeText={(value) => { const cleaned = value.replace(/[^0-9.]/g, "").replace(/(\\..*)\\./g, "$1").replace(/(\\.\\d).+/g, "$1"); setWorkingRadiusDraft(cleaned); setServiceAreaError(""); }}
                  keyboardType="decimal-pad"
                  placeholder="25"
                  placeholderTextColor="#59645E"
                  editable={!savingServiceAreas}
                  style={styles.serviceAreaRadiusInput}
                />
                <Text style={styles.serviceAreaRadiusUnit}>km</Text>
              </View>
              <Text style={styles.helper}>Set a radius from 1 to 200 km around your current working location.</Text>
            </View>
            {!!serviceAreaError && <Text accessibilityRole="alert" style={[styles.skillError, { marginHorizontal: 16, marginTop: 8 }]}>{serviceAreaError}</Text>}
            <View style={styles.serviceAreaActions}>
              <Pressable disabled={savingServiceAreas} onPress={() => setServiceAreaPickerVisible(false)} style={styles.skillCancel}><Text style={styles.skillCancelText}>Cancel</Text></Pressable>
              <Pressable accessibilityRole="button" disabled={savingServiceAreas || serviceAreaDraft.length === 0} onPress={() => void saveServiceAreas()} style={[styles.detailAction, (savingServiceAreas || serviceAreaDraft.length === 0) && styles.skillDisabled]}>
                <Text style={styles.detailActionText}>{savingServiceAreas ? "Saving…" : "Save settings"}</Text>
              </Pressable>
            </View>
          </View>
        </SafeAreaView>
      </View>
    </Modal>
    <Modal visible={skillDrawerVisible} transparent animationType="slide" onRequestClose={closeSkillDrawer} statusBarTranslucent>
      <KeyboardAvoidingView style={styles.skillDrawerBackdrop} behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close skill drawer" style={styles.skillDrawerDismiss} onPress={closeSkillDrawer}/>
        <SafeAreaView edges={["bottom"]} style={styles.skillDrawerSafeArea}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close skill drawer" style={styles.skillDrawerDismiss} onPress={closeSkillDrawer}/>
        <View style={styles.skillDrawer}>
          <View style={styles.drawerHandle}/>
          <View style={styles.drawerHeader}>
            <View style={styles.drawerHeadingCopy}>
              <Text style={styles.skillEditorTitle}>{removedSkillName ? "Remove skill" : skillDrawerMode === "add" ? "Add a skill" : skillDrawerMode === "edit" ? "Edit skill" : "Skill details"}</Text>
              <Text style={styles.skillLimitHint}>{removedSkillName ? `Confirm removal of ${removedSkillName}` : skillDrawerMode === "add" ? `${skills.length} of 5 skills currently added` : skillDraft[selectedSkillIndex ?? -1]?.category ?? "Manage your skill"}</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={closeSkillDrawer} style={styles.drawerClose}><Text style={styles.drawerCloseText}>×</Text></Pressable>
          </View>
          <ScrollView style={styles.drawerScroll} contentContainerStyle={styles.drawerContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" automaticallyAdjustKeyboardInsets={Platform.OS === "ios"} nestedScrollEnabled>
            {removedSkillName ? <View style={styles.drawerFields}><Text style={styles.drawerReadValue}>This will remove {removedSkillName} from your Service Provider profile when you save the change.</Text></View> : null}
            {skillDrawerMode === "add" && selectedSkillIndex === null ? <>
              <Text style={styles.fieldLabel}>Choose a skill</Text>
              <TextInput accessibilityLabel="Search or type a skill" value={skillSearch} onChangeText={setSkillSearch} placeholder="Search or type a skill" placeholderTextColor="#59645E" style={styles.skillSearchInput} autoCorrect={false}/>
              {skillSearch.trim() ? <View style={styles.skillSuggestions}>
                {skillCatalogue.filter((name) => name.toLowerCase().includes(skillSearch.trim().toLowerCase()) && !skillDraft.some((item) => item.category?.trim().toLowerCase() === name.toLowerCase())).slice(0, 8).map((name) => <Pressable key={name} accessibilityRole="button" accessibilityLabel={"Add skill " + name} onPress={() => { addSkill(name); setSelectedSkillIndex(skillDraft.length); }} style={styles.skillSuggestion}><Text style={styles.skillSuggestionText}>{name}</Text><Text style={styles.skillAddIcon}>＋</Text></Pressable>)}
                {!skillCatalogue.some((name) => name.toLowerCase() === skillSearch.trim().toLowerCase()) && !skillDraft.some((item) => item.category?.trim().toLowerCase() === skillSearch.trim().toLowerCase()) ? <Pressable accessibilityRole="button" accessibilityLabel={"Add skill " + skillSearch.trim()} onPress={() => { addSkill(skillSearch); setSelectedSkillIndex(skillDraft.length); }} style={styles.skillSuggestion}><Text style={styles.skillSuggestionText}>Add “{skillSearch.trim()}”</Text><Text style={styles.skillAddIcon}>＋</Text></Pressable> : null}
              </View> : null}
              {skillDraft.length < 5 ? <Text style={styles.skillLimitHint}>Select a skill to open its details for completion.</Text> : <Text style={styles.skillLimitHint}>You have reached the 5-skill limit.</Text>}
            </> : null}
            {selectedSkillIndex !== null && skillDraft[selectedSkillIndex] ? (() => {
              const skill = skillDraft[selectedSkillIndex];
              const review = reviewForSkill(skill.category);
              const isReadOnly = skillDrawerMode === "view";
              return <View style={styles.drawerFields}>
                <Text style={styles.fieldLabel}>Skill</Text>
                <Text style={styles.drawerSkillCategory}>{skill.category}</Text>
                {review?.status ? <View style={styles.drawerStatus}><Text style={styles.skillStatusText}>{statusLabel(review.status)}</Text></View> : null}
                {review?.decisionReason ? <View style={styles.reviewFeedback}><Text style={styles.reviewFeedbackTitle}>Reviewer feedback</Text><Text style={styles.reviewFeedbackText}>{review.decisionReason}</Text></View> : null}
                <Text style={styles.fieldLabel}>Skill description</Text>
                {isReadOnly ? <Text style={styles.drawerReadValue}>{skill.description || "Not provided"}</Text> : <TextInput value={skill.description ?? ""} onChangeText={(value) => updateSkill(selectedSkillIndex, { description: value })} placeholder="Describe the work you can do" placeholderTextColor="#59645E" style={[styles.skillSearchInput, styles.skillMultiline]} multiline/>}
                {skill.category.trim().toLocaleLowerCase() === "driving" ? <>
                  <Text style={styles.fieldLabel}>Driving service type (required)</Text>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}>
                    {([
                      { value: "PASSENGER_E_HAILING", label: "Passenger / e-hailing" },
                      { value: "DELIVERY", label: "Delivery" },
                      { value: "OTHER", label: "Other driving" },
                    ] as const).map((choice) => {
                      const selected = skill.drivingServiceType === choice.value;
                      return <Pressable key={choice.value} accessibilityRole="radio" accessibilityState={{ selected }} disabled={isReadOnly} onPress={() => updateSkill(selectedSkillIndex, { drivingServiceType: choice.value, licencesQualifications: withDrivingDocuments(skill.licencesQualifications ?? [], choice.value) })} style={{ flexGrow: 1, flexBasis: "30%", minHeight: 42, paddingHorizontal: 8, borderWidth: 1, borderColor: selected ? "#207E52" : "#DDE5DF", backgroundColor: selected ? "#E9F7EF" : "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
                        <Text style={{ color: selected ? "#207E52" : "#59645E", fontSize: 10, fontWeight: "800", textAlign: "center" }}>{choice.label}</Text>
                      </Pressable>;
                    })}
                  </View>
                  <Text style={styles.drawerReadMuted}>Choose the driving service you offer. These vehicle details are required only for the Driving skill.</Text>
                  {([
                    { key: "make", label: "Vehicle make", value: skill.vehicleMake, placeholder: "Select vehicle make" },
                    { key: "model", label: "Vehicle model", value: skill.vehicleModel, placeholder: skill.vehicleMake ? "Select vehicle model" : "Select a make first" },
                    { key: "year", label: "Vehicle year (2010 or newer)", value: skill.vehicleYear, placeholder: "Select vehicle year" },
                    { key: "colour", label: "Vehicle colour", value: skill.vehicleColour, placeholder: "Select vehicle colour" },
                    ...(skill.drivingServiceType === "PASSENGER_E_HAILING" ? [{ key: "capacity", label: "Passenger capacity (excluding driver)", value: skill.passengerCapacity, placeholder: "Select passenger capacity" }] : []),
                  ] as const).map((field) => <View key={field.key} style={{ gap: 5 }}>
                    <Text style={styles.fieldLabel}>{field.label}</Text>
                    {isReadOnly
                      ? <Text style={styles.drawerReadValue}>{String(field.value ?? "").trim() || "Not provided"}</Text>
                      : <>
                        <Pressable accessibilityRole="button" accessibilityLabel={field.label + ": " + (field.value || field.placeholder)} accessibilityState={{ expanded: drivingVehiclePicker === field.key, disabled: field.key === "model" && !skill.vehicleMake }} disabled={field.key === "model" && !skill.vehicleMake} onPress={() => { setDrivingVehiclePicker(drivingVehiclePicker === field.key ? null : field.key as "make" | "model" | "year" | "colour" | "capacity"); setDrivingVehicleSearch(""); }} style={[styles.skillSearchInput, { minHeight: 44, justifyContent: "center", opacity: field.key === "model" && !skill.vehicleMake ? 0.55 : 1 }]}>
                          <Text style={{ color: field.value ? "#18343B" : "#59645E", fontSize: 13 }}>{field.value || field.placeholder}</Text>
                        </Pressable>
                        {drivingVehiclePicker === field.key ? <View style={{ borderWidth: 1, borderColor: "#DCE5E8", backgroundColor: "#FFFFFF", maxHeight: 220 }}>
                          {field.key === "make" || field.key === "model" ? <TextInput accessibilityLabel={field.key === "make" ? "Search vehicle makes" : "Search vehicle models"} value={drivingVehicleSearch} onChangeText={setDrivingVehicleSearch} placeholder={field.key === "make" ? "Search vehicle makes..." : "Search vehicle models..."} placeholderTextColor="#59645E" style={styles.skillSearchInput}/> : null}
                          <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled">
                            {(field.key === "make"
                              ? VEHICLE_CATALOGUE.makes.filter((name) => name.toLowerCase().includes(drivingVehicleSearch.trim().toLowerCase())).slice(0, 100)
                              : field.key === "model"
                                ? (VEHICLE_CATALOGUE.modelsByMake[skill.vehicleMake as keyof typeof VEHICLE_CATALOGUE.modelsByMake] ?? []).filter((name) => name.toLowerCase().includes(drivingVehicleSearch.trim().toLowerCase())).slice(0, 100)
                                : field.key === "year"
                                  ? Array.from({ length: new Date().getFullYear() - 2009 }, (_, index) => String(new Date().getFullYear() - index))
                                  : field.key === "colour"
                                    ? ["White","Black","Silver","Grey","Red","Blue","Brown","Beige","Green","Yellow","Orange","Gold","Maroon","Purple","Other"]
                                    : Array.from({ length: 8 }, (_, index) => String(index + 1))
                            ).map((option) => <Pressable key={option} accessibilityRole="button" accessibilityState={{ selected: String(field.value ?? "") === option }} onPress={() => {
                              const patch: Partial<ProfileSkill> = field.key === "make" ? { vehicleMake: option, vehicleModel: "" }
                                : field.key === "model" ? { vehicleModel: option }
                                : field.key === "year" ? { vehicleYear: option }
                                : field.key === "colour" ? { vehicleColour: option }
                                : { passengerCapacity: option };
                              updateSkill(selectedSkillIndex, patch);
                              setDrivingVehiclePicker(null);
                              setDrivingVehicleSearch("");
                            }} style={{ minHeight: 40, justifyContent: "center", paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: "#EEF2F4" }}>
                              <Text style={{ color: "#18343B", fontSize: 13 }}>{option}</Text>
                            </Pressable>)}
                          </ScrollView>
                        </View> : null}
                      </>}
                  </View>)}
                  <View style={{ gap: 5 }}>
                    <Text style={styles.fieldLabel}>Vehicle registration number</Text>
                    {isReadOnly
                      ? <Text style={styles.drawerReadValue}>{String(skill.vehicleRegistration ?? "").trim() || "Not provided"}</Text>
                      : <TextInput accessibilityLabel="Vehicle registration number" value={String(skill.vehicleRegistration ?? "")} onChangeText={(value) => updateSkill(selectedSkillIndex, { vehicleRegistration: value })} placeholder="e.g. ABC 123 GP" placeholderTextColor="#59645E" autoCapitalize="characters" style={styles.skillSearchInput}/>}
                  </View>
                  <Text style={styles.fieldLabel}>Rate per kilometre (ZAR)</Text>
                  {isReadOnly ? <Text style={styles.drawerReadValue}>{skill.perKilometreRate != null && String(skill.perKilometreRate).trim() ? `R${skill.perKilometreRate} / km` : "Not configured"}</Text> : <TextInput accessibilityLabel="Rate per kilometre in South African rand" value={String(skill.perKilometreRate ?? "")} onChangeText={(value) => updateSkill(selectedSkillIndex, { perKilometreRate: value.replace(/[^0-9.]/g, "") })} placeholder="e.g. 8.50" keyboardType="decimal-pad" style={styles.skillSearchInput}/>}
                  <Text style={styles.drawerReadMuted}>Your rate is multiplied by the Google Maps trip distance.</Text>
                </> : <>
                  <Text style={styles.fieldLabel}>Hourly rate (ZAR)</Text>
                  {isReadOnly ? <Text style={styles.drawerReadValue}>{skill.hourlyRate != null && String(skill.hourlyRate).trim() ? `R${skill.hourlyRate} / hour` : "Not configured"}</Text> : <TextInput accessibilityLabel="Hourly rate in South African rand" value={String(skill.hourlyRate ?? "")} onChangeText={(value) => updateSkill(selectedSkillIndex, { hourlyRate: value.replace(/[^0-9.]/g, "") })} placeholder="e.g. 350.00" keyboardType="decimal-pad" style={styles.skillSearchInput}/>}
                  <Text style={styles.drawerReadMuted}>This rate applies only to {skill.category} and is used as the default when you send an offer.</Text>
                  <Text style={styles.fieldLabel}>Assessment</Text>
                  {isReadOnly ? <Text style={styles.drawerReadValue}>{skill.assessmentRequired === false ? "Not required" : "Required"}</Text> : <View style={{ flexDirection: "row", gap: 7 }}>
                    {[{ value: true, label: "Required" }, { value: false, label: "Not required" }].map((choice) => <Pressable key={String(choice.value)} accessibilityRole="radio" accessibilityState={{ selected: skill.assessmentRequired === choice.value }} onPress={() => updateSkill(selectedSkillIndex, { assessmentRequired: choice.value })} style={{ flex: 1, minHeight: 48, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: skill.assessmentRequired === choice.value ? "#207E52" : "#DDE5DF", backgroundColor: skill.assessmentRequired === choice.value ? "#E9F7EF" : "#FFFFFF" }}><Text style={{ color: skill.assessmentRequired === choice.value ? "#207E52" : "#59645E", fontSize: 10, fontWeight: "800" }}>{choice.label}</Text></Pressable>)}
                  </View>}
                  <Text style={styles.drawerReadMuted}>This setting applies only to this skill. No call-out or assessment fee applies.</Text>
                </>}
                <Text style={styles.fieldLabel}>Service modes for this skill</Text>
                <View style={{ flexDirection: "row", gap: 6 }}>
                  {(["ONSITE", "REMOTE", "EITHER"] as const).map((mode) => {
                    const selected = (skill.serviceModes ?? ["ONSITE"]).includes(mode);
                    return <Pressable key={mode} accessibilityRole="checkbox" accessibilityLabel={mode === "ONSITE" ? "On-site service" : mode === "REMOTE" ? "Remote service" : "Either service mode"} accessibilityState={{ checked: selected, disabled: isReadOnly }} disabled={isReadOnly} onPress={() => {
                      const current = skill.serviceModes ?? ["ONSITE"];
                      const next = selected ? current.filter((item) => item !== mode) : [...current.filter((item) => item !== "EITHER" && mode !== "EITHER"), mode];
                      updateSkill(selectedSkillIndex, { serviceModes: next.length ? next : [mode] });
                    }} style={{ flex: 1, minHeight: 48, borderWidth: 1, borderColor: selected ? "#207E52" : "#DDE5DF", backgroundColor: selected ? "#E9F7EF" : "#FFFFFF", alignItems: "center", justifyContent: "center", paddingHorizontal: 4 }}>
                      <Text style={{ color: selected ? "#207E52" : "#59645E", fontSize: 9, fontWeight: "800" }}>{mode === "ONSITE" ? "On-site" : mode === "REMOTE" ? "Remote" : "Either"}</Text>
                    </Pressable>;
                  })}
                </View>
                <Text style={styles.fieldLabel}>Years of experience</Text>
                {isReadOnly ? <Text style={styles.drawerReadValue}>{String(skill.yearsOfExperience || "Not provided")}</Text> : <TextInput accessibilityLabel="Years of experience" value={String(skill.yearsOfExperience ?? "")} onChangeText={(value) => updateSkill(selectedSkillIndex, { yearsOfExperience: value })} placeholder="e.g. 3 years" placeholderTextColor="#59645E" style={styles.skillSearchInput}/>}
                <View style={styles.subsectionHeader}><Text style={styles.subsectionTitle}>Qualifications & licences</Text>{!isReadOnly ? <Pressable onPress={() => updateSkill(selectedSkillIndex, { licencesQualifications: [...(skill.licencesQualifications ?? []), { name: "", attachmentUrl: "", expiryDate: "" }] })}><Text style={styles.inlineAdd}>＋ Add</Text></Pressable> : null}</View>
                {(skill.licencesQualifications ?? []).length ? (skill.licencesQualifications ?? []).map((qualification, qIndex) => <View key={qIndex} style={styles.nestedEditor}>
                  {isReadOnly ? <><Text style={styles.drawerReadValue}>{qualification.name || "Qualification"}</Text><Text style={styles.drawerReadMuted}>{qualification.attachmentName || (qualification.attachmentUrl ? "Uploaded securely" : "Awaiting upload")}</Text>{qualification.attachmentUrl && qualificationPreviews[qualification.attachmentUrl] ? <Image source={qualificationPreviews[qualification.attachmentUrl]} resizeMode="contain" style={styles.identityPreviewImage} accessibilityLabel="Qualification attachment preview" /> : qualification.attachmentUrl ? <Text style={styles.drawerReadMuted}>Attachment preview unavailable.</Text> : null}{qualification.expiryDate ? <Text style={styles.drawerReadMuted}>Expires: {qualification.expiryDate}</Text> : null}{qualificationExpiryMessage(qualification.expiryDate) ? <Text style={[styles.drawerReadMuted, { color: "#B33B3B" }]}>{qualificationExpiryMessage(qualification.expiryDate)}</Text> : null}</> : <>
                    {skill.category.trim().toLocaleLowerCase() === "driving" ? <Text style={styles.drawerReadValue}>{qualification.name}{qualification.name.toLocaleLowerCase() === "medical certificate" ? " (optional)" : " (required)"}</Text> : <TextInput value={qualification.name} onChangeText={(value) => updateQualification(selectedSkillIndex, qIndex, { name: value })} placeholder="Qualification or licence name" placeholderTextColor="#59645E" style={styles.skillSearchInput}/>} 
                    <Pressable accessibilityRole="button" accessibilityLabel={qualification.attachmentUrl ? "Replace supporting document for " + (qualification.name || "qualification") : "Attach supporting document for " + (qualification.name || "qualification")} accessibilityState={{ disabled: savingSkills }} disabled={savingSkills} onPress={() => void uploadQualification(selectedSkillIndex, qIndex)} style={[styles.detailAction, savingSkills && styles.skillDisabled]}><Text style={styles.detailActionText}>{qualification.attachmentUrl ? "Replace supporting document" : "Attach supporting document"}</Text></Pressable>
                    <Text style={styles.drawerReadMuted}>{qualification.attachmentName ?? (qualification.attachmentUrl ? "Uploaded securely" : "No document attached")}</Text>
                      {qualification.attachmentUrl && qualificationPreviews[qualification.attachmentUrl] ? <Image source={qualificationPreviews[qualification.attachmentUrl]} resizeMode="contain" style={styles.identityPreviewImage} accessibilityLabel="Qualification attachment preview" /> : qualification.attachmentUrl ? <Text style={styles.drawerReadMuted}>Attachment preview unavailable.</Text> : null}
                     <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: qualification.hasExpiryDate ?? Boolean(qualification.expiryDate) }} onPress={() => { const hasExpiryDate = !(qualification.hasExpiryDate ?? Boolean(qualification.expiryDate)); updateQualification(selectedSkillIndex, qIndex, { hasExpiryDate, ...(hasExpiryDate ? {} : { expiryDate: "" }) }); }} style={styles.detailAction}>
                      <Text style={styles.detailActionText}>{(qualification.hasExpiryDate ?? Boolean(qualification.expiryDate)) ? "☑ This document has an expiry date" : "□ This document has an expiry date"}</Text>
                    </Pressable>
                    {(qualification.hasExpiryDate ?? Boolean(qualification.expiryDate)) ? <>
                      <Text style={styles.fieldLabel}>Expiry date (required)</Text>
                      <DatePickerField value={qualification.expiryDate ?? ""} onChange={(value) => updateQualification(selectedSkillIndex, qIndex, { expiryDate: value })} />
                      {qualificationExpiryMessage(qualification.expiryDate) ? <Text style={[styles.drawerReadMuted, { color: "#B33B3B" }]}>{qualificationExpiryMessage(qualification.expiryDate)}</Text> : null}
                    </> : qualification.attachmentUrl ? <Text style={styles.drawerReadMuted}>No expiry date declared. The administrator will verify this against the uploaded document.</Text> : null}
                    {skill.category.trim().toLocaleLowerCase() !== "driving" || !["driver licence", "driving licence", "driver's licence", "prdp", "professional driving permit"].includes(qualification.name.trim().toLocaleLowerCase("en-ZA")) ? <Pressable accessibilityRole="button" accessibilityLabel={"Remove " + (qualification.name || "qualification")} hitSlop={8} onPress={() => updateSkill(selectedSkillIndex, { licencesQualifications: (skill.licencesQualifications ?? []).filter((_, itemIndex) => itemIndex !== qIndex) })}><Text style={styles.skillRemove}>Remove qualification</Text></Pressable> : null}
                  </>}
                </View>) : <Text style={styles.drawerReadMuted}>No qualifications or licences added.</Text>}
                {skill.category.trim().toLocaleLowerCase() !== "driving" ? <>
                <View style={styles.subsectionHeader}><Text style={styles.subsectionTitle}>Work portfolio</Text>{!isReadOnly ? <Pressable onPress={() => updateSkill(selectedSkillIndex, { portfolio: [...(skill.portfolio ?? []), { title: "", description: "", links: [], imageUrls: [] }] })}><Text style={styles.inlineAdd}>＋ Add</Text></Pressable> : null}</View>
                {(skill.portfolio ?? []).length ? (skill.portfolio ?? []).map((work, pIndex) => <View key={pIndex} style={styles.nestedEditor}>
                  {isReadOnly ? <><Text style={styles.drawerReadValue}>{work.title || "Portfolio item"}</Text><Text style={styles.drawerReadMuted}>{work.description || "No description"}</Text>{work.linkUrl || work.links?.[0] ? <Text style={styles.drawerReadMuted}>{work.linkUrl || work.links?.[0]}</Text> : null}</> : <>
                    <TextInput value={work.title} onChangeText={(value) => updatePortfolio(selectedSkillIndex, pIndex, { title: value })} placeholder="Project / work title" placeholderTextColor="#59645E" style={styles.skillSearchInput}/>
                    <TextInput value={work.description} onChangeText={(value) => updatePortfolio(selectedSkillIndex, pIndex, { description: value })} placeholder="What did you do?" placeholderTextColor="#59645E" style={[styles.skillSearchInput, styles.skillMultiline]} multiline/>
                    <TextInput value={work.linkUrl ?? work.links?.[0] ?? ""} onChangeText={(value) => updatePortfolio(selectedSkillIndex, pIndex, { linkUrl: value, links: value ? [value, ...(work.links ?? []).slice(1)] : [] })} placeholder="Portfolio link (optional)" placeholderTextColor="#59645E" style={styles.skillSearchInput}/>
                    <Pressable accessibilityRole="button" accessibilityLabel={"Remove portfolio item " + (work.title || String(pIndex + 1))} hitSlop={8} onPress={() => updateSkill(selectedSkillIndex, { portfolio: (skill.portfolio ?? []).filter((_, itemIndex) => itemIndex !== pIndex) })}><Text style={styles.skillRemove}>Remove portfolio item</Text></Pressable>
                  </>}
                </View>) : <Text style={styles.drawerReadMuted}>No portfolio items added.</Text>}
                </> : null}
              </View>;
            })() : null}
            {!!skillError && <Text style={styles.skillError}>{skillError}</Text>}
          </ScrollView>
          {skillDrawerMode !== "view" ? <View style={styles.drawerActions}>
            <Pressable accessibilityRole="button" disabled={savingSkills} onPress={closeSkillDrawer} style={styles.skillCancel}><Text style={styles.skillCancelText}>Cancel</Text></Pressable>
            <Pressable accessibilityRole="button" disabled={savingSkills || (selectedSkillIndex === null && !removedSkillName)} onPress={() => void saveSkills()} style={[styles.detailAction, (savingSkills || selectedSkillIndex === null) && styles.skillDisabled]}><Text style={styles.detailActionText}>{savingSkills ? "Saving…" : "Save draft"}</Text></Pressable>
            <Pressable accessibilityRole="button" disabled={savingSkills || (skillDraft.length === 0 && !removedSkillName) || (selectedSkillIndex === null && !removedSkillName)} onPress={() => void submitSkillsForReview()} style={[styles.submitReviewButton, (savingSkills || skillDraft.length === 0 || selectedSkillIndex === null) && styles.skillDisabled]}><Text style={styles.submitReviewText}>{savingSkills ? "Processing…" : "Submit for review"}</Text></Pressable>
          </View> : <View style={styles.drawerActions}><Pressable accessibilityRole="button" onPress={() => { if (selectedSkillIndex !== null) { setSkillDrawerMode("edit"); setEditingSkills(true); } }} style={styles.detailAction}><Text style={styles.detailActionText}>Edit skill</Text></Pressable></View>}
        </View>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
      <Modal visible={supportVisible} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => setSupportVisible(false)}><SupportScreen onBack={() => setSupportVisible(false)} /></Modal>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: 10, paddingTop: 12, paddingBottom: 24, gap: 11 },
  hero: { backgroundColor: colors.primary, borderRadius: 22, padding: 18, flexDirection: "row", alignItems: "center", gap: 12, minHeight: 116 },
  avatar: { width: 54, height: 54, borderRadius: 27, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" },
  avatarText: { color: colors.primary, fontSize: 17, fontWeight: "900" },
  heroCopy: { flex: 1 },
  customerModeSwitch: { alignSelf: "flex-end", minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 13, borderRadius: 10, borderWidth: 1, borderColor: colors.primary, backgroundColor: colors.surface },
  customerModeSwitchText: { color: colors.primary, fontSize: 11, fontWeight: "800" },
  customerModeSwitchArrow: { color: colors.primary, fontSize: 14, fontWeight: "900" },
  eyebrow: { color: "#C7E7F0", fontSize: 11, fontWeight: "900", letterSpacing: 1.1 },
  title: { color: "#FFFFFF", fontSize: 23, fontWeight: "900", marginTop: 3 },
  subtitle: { color: "#E1F1F5", fontSize: 11, lineHeight: 15, marginTop: 3 },
  approvedBadge: { backgroundColor: "rgba(255,255,255,0.16)", borderRadius: 20, paddingHorizontal: 9, paddingVertical: 6, maxWidth: 86 },
  approvedText: { color: "#FFFFFF", fontSize: 11, fontWeight: "800", textAlign: "center" },
  modeSwitch: { flexDirection: "row", backgroundColor: "#E7EFF1", padding: 4, borderRadius: 13, gap: 4 },
  modeButton: { flex: 1, minHeight: 48, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  modeSelected: { backgroundColor: colors.surface, shadowColor: "#191F1C", shadowOpacity: 0.08, shadowRadius: 5, elevation: 1 },
  modeText: { color: colors.muted, fontSize: 12, fontWeight: "800" },
  modeTextSelected: { color: colors.primary },
  ratingsCard: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 15, padding: 15, gap: 3, marginTop: 12 },
  ratingsTitle: { color: colors.ink, fontSize: 14, fontWeight: "900", marginBottom: 5 },
  overallRating: { flexDirection: "row", alignItems: "center", gap: 13, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: colors.border },
  overallValue: { color: colors.primary, fontSize: 25, fontWeight: "900" },
  overallCopy: { flex: 1, gap: 3 },
  ratingLabel: { color: colors.ink, fontSize: 11, fontWeight: "800" },
  ratingHint: { color: colors.muted, fontSize: 11, marginTop: 2 },
  ratingSkillRow: { minHeight: 40, flexDirection: "row", alignItems: "center", gap: 8, borderBottomWidth: 1, borderBottomColor: "#EDF1EE" },
  ratingSkillName: { flex: 1, color: colors.ink, fontSize: 11, fontWeight: "600" },
  ratingSkillValue: { color: colors.primary, fontSize: 11, fontWeight: "800" },
  profileHeading: { paddingTop: 3, paddingBottom: 5, gap: 4 },
  profileScreenTitle: { color: colors.ink, fontSize: 25, fontWeight: "900", letterSpacing: -0.5 },
  profileScreenSubtitle: { color: colors.muted, fontSize: 11, lineHeight: 17 },
  sectionHeader: { marginTop: 9, gap: 3 },
  sectionTitle: { color: colors.ink, fontSize: 17, fontWeight: "900" },
  sectionHint: { color: colors.muted, fontSize: 11 },
  rowCard: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 15, overflow: "hidden" },
  rowButton: { minHeight: 76, flexDirection: "row", alignItems: "center", paddingHorizontal: 13, paddingVertical: 11, gap: 11 },
  rowIconTile: { width: 38, height: 38, borderRadius: 11, backgroundColor: "#E9F7EF", alignItems: "center", justifyContent: "center" },
  rowIconGlyph: { color: colors.primary, fontSize: 19, fontWeight: "800" },
  rowCopy: { flex: 1, gap: 4 },
  rowTitle: { color: colors.ink, fontSize: 13, fontWeight: "800" },
  rowSummary: { color: colors.muted, fontSize: 11 },
  statusBadge: { borderRadius: 15, paddingHorizontal: 8, paddingVertical: 5 },
  goodBadge: { backgroundColor: colors.greenBg },
  pendingBadge: { backgroundColor: colors.amberBg },
  statusText: { fontSize: 11, fontWeight: "900" },
  goodText: { color: colors.green },
  pendingText: { color: colors.amber },
  chevron: { color: colors.primary, fontSize: 20, fontWeight: "700", width: 18, textAlign: "center" },
  detail: { borderTopWidth: 1, borderTopColor: colors.border, paddingHorizontal: 14, paddingVertical: 13, gap: 10 },
  identityAttachments: { gap: 11 },
  identitySectionLabel: { color: colors.ink, fontSize: 11, fontWeight: "900" },
  identityAttachment: { borderWidth: 1, borderColor: colors.border, borderRadius: 11, padding: 10, gap: 8, backgroundColor: "#FFFFFF" },
  identityAttachmentHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  identityAttachmentTitle: { flex: 1, color: colors.ink, fontSize: 11, fontWeight: "800" },
  identityAttachmentStatus: { fontSize: 11, fontWeight: "900" },
  missingText: { color: colors.muted },
  identityPreviewImage: { width: "100%", height: 170, backgroundColor: "#F4F8F9", borderRadius: 8 },
  detailText: { color: colors.muted, fontSize: 11, lineHeight: 18 },
  detailAction: { alignSelf: "flex-start", backgroundColor: colors.primary, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 9 },
  detailActionText: { color: "#FFFFFF", fontSize: 11, fontWeight: "800" },
  paymentManager: { gap: 12 },
  paymentIntroCard: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 13, backgroundColor: "#F2F7F9", borderWidth: 1, borderColor: "#DCE8EC" },
  paymentIntroIcon: { width: 42, height: 42, borderRadius: 12, backgroundColor: "#DDEEF4", alignItems: "center", justifyContent: "center" },
  paymentIntroIconText: { color: colors.primary, fontSize: 22, fontWeight: "900" },
  paymentIntroCopy: { flex: 1, gap: 4 },
  paymentIntroTitle: { color: colors.ink, fontSize: 12, fontWeight: "900" },
  paymentIntroText: { color: colors.muted, fontSize: 11, lineHeight: 15 },
  paymentSecurityNote: { padding: 13, gap: 5, borderRadius: 11, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: colors.border },
  paymentSecurityTitle: { color: colors.primary, fontSize: 11, fontWeight: "900" },
  paymentSecurityText: { color: colors.ink, fontSize: 11, lineHeight: 16 },
  paymentVerificationNote: { flexDirection: "row", alignItems: "flex-start", gap: 9, padding: 11, borderRadius: 10, backgroundColor: "#FFF7E9", borderWidth: 1, borderColor: "#F1E2C6" },
  paymentTestBadge: { paddingHorizontal: 7, paddingVertical: 4, borderRadius: 5, backgroundColor: "#F5E6C9" },
  paymentTestBadgeText: { color: "#80591C", fontSize: 11, fontWeight: "900", letterSpacing: 0.5 },
  paymentVerificationText: { flex: 1, color: "#76551F", fontSize: 11, lineHeight: 14 },
  paymentConsentRow: { flexDirection: "row", alignItems: "flex-start", gap: 9, paddingVertical: 3 },
  paymentConsentBox: { width: 19, height: 19, borderRadius: 5, borderWidth: 1.5, borderColor: "#9AAEB4", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", marginTop: 1 },
  paymentConsentBoxChecked: { borderColor: colors.primary, backgroundColor: colors.primary },
  paymentConsentTick: { color: "#FFFFFF", fontSize: 13, lineHeight: 15, fontWeight: "900" },
  paymentConsentText: { flex: 1, color: colors.ink, fontSize: 11, lineHeight: 15 },
  paymentAddButton: { minHeight: 48, borderRadius: 999, alignItems: "center", justifyContent: "center", paddingHorizontal: 14, backgroundColor: colors.primary },
  paymentAddButtonDisabled: { opacity: 0.45 },
  paymentAddButtonText: { color: "#FFFFFF", fontSize: 11, fontWeight: "900" },
  paymentModalBackdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(5, 23, 31, 0.52)" },
  paymentModal: { backgroundColor: colors.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24, overflow: "hidden" },
  paymentCheckoutBackdrop: { justifyContent: "flex-start" },
  paymentCheckoutModal: { width: "100%", height: "100%", borderRadius: 0, backgroundColor: "#FFFFFF" },
  paymentCheckoutContainer: { flex: 1, backgroundColor: "#FFFFFF" },
  paymentCheckoutHeader: { minHeight: 64, paddingHorizontal: 18, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border, flexDirection: "row", alignItems: "center", gap: 12 },
  paymentCheckoutWebView: { flex: 1, minHeight: 0 },
  paymentInlineCheckout: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, overflow: "hidden", backgroundColor: "#FFFFFF" },
  paymentInlineCheckoutWebView: { height: 620, backgroundColor: "#FFFFFF" },
  paymentModalHeader: { backgroundColor: "#FFFFFF", paddingHorizontal: 18, paddingTop: 22, paddingBottom: 16, borderBottomWidth: 1, borderBottomColor: colors.border, flexDirection: "row", alignItems: "flex-start", gap: 12 },
  paymentModalCopy: { flex: 1, gap: 5 },
  paymentModalEyebrow: { color: colors.primary, fontSize: 11, fontWeight: "900", letterSpacing: 1 },
  paymentModalTitle: { color: colors.ink, fontSize: 21, fontWeight: "900" },
  paymentModalSubtitle: { color: colors.muted, fontSize: 11, lineHeight: 17 },
  paymentFormBody: { padding: 18, gap: 14 },
  paymentAcceptedTitle: { color: colors.ink, fontSize: 11, fontWeight: "800" },
  paymentSecureNote: { backgroundColor: "#E9F7EF", borderRadius: 12, padding: 13, gap: 6 },
  paymentSecureTitle: { color: colors.primary, fontSize: 11, fontWeight: "900" },
  paymentSecureText: { color: colors.ink, fontSize: 11, lineHeight: 16 },
  paymentContinueButton: { backgroundColor: colors.primary, borderRadius: 999, minHeight: 48, alignItems: "center", justifyContent: "center", paddingHorizontal: 14 },
  paymentContinueText: { color: "#FFFFFF", fontSize: 12, fontWeight: "900" },
  paymentCancelButton: { minHeight: 48, alignItems: "center", justifyContent: "center" },
  paymentCancelText: { color: colors.muted, fontSize: 11, fontWeight: "800" },
  paymentFormFootnote: { color: colors.muted, fontSize: 11, lineHeight: 14, textAlign: "center" },
  paymentCard: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 11, backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 7, flexWrap: "wrap" },
  paymentCardCopy: { flex: 1, minWidth: 115, gap: 4 },
  paymentCardTitle: { color: colors.ink, fontSize: 11, fontWeight: "900" },
  paymentCardHint: { color: colors.muted, fontSize: 11 },
  paymentAction: { minHeight: 48, justifyContent: "center", backgroundColor: "#E9F7EF", borderRadius: 999, paddingHorizontal: 9, paddingVertical: 7 },
  paymentActionText: { color: colors.primary, fontSize: 11, fontWeight: "800" },
  paymentRemove: { minHeight: 48, justifyContent: "center", paddingHorizontal: 7, paddingVertical: 7 },
  paymentRemoveText: { color: "#B33B3B", fontSize: 11, fontWeight: "800" },
  paymentRefresh: { alignSelf: "flex-start", minHeight: 48, justifyContent: "center", paddingVertical: 7 },
  paymentRefreshText: { color: colors.primary, fontSize: 11, fontWeight: "800" },
  skillManager: { gap: 9 },
  assessmentChoices: { flexDirection: "row", gap: 8 },
  assessmentChoice: { flex: 1, minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: 10, alignItems: "center", justifyContent: "center", paddingHorizontal: 8, backgroundColor: "#FFFFFF" },
  assessmentChoiceSelected: { borderColor: colors.primary, backgroundColor: "#E9F7EF" },
  assessmentChoiceText: { color: colors.muted, fontSize: 11, fontWeight: "800", textAlign: "center" },
  assessmentChoiceTextSelected: { color: colors.primary },
  skillLimitHint: { color: colors.muted, fontSize: 11, lineHeight: 15 },
  skillEditorTitle: { color: colors.ink, fontSize: 13, fontWeight: "900" },
  skillCard: { borderWidth: 1, borderColor: colors.border, borderRadius: 13, padding: 11, gap: 8, backgroundColor: "#FFFFFF" },
  skillCardHeader: { flexDirection: "row", alignItems: "center", gap: 7 },
  skillCardTitleWrap: { flex: 1, gap: 3 },
  skillDraftName: { color: colors.ink, fontSize: 12, fontWeight: "800" },
  skillMeta: { color: colors.muted, fontSize: 11 },
  skillStatusBadge: { borderRadius: 14, paddingHorizontal: 8, paddingVertical: 5 },
  skillStatusText: { fontSize: 11, fontWeight: "900" },
  rejectedBadge: { backgroundColor: "#FCEBEC" },
  rejectedText: { color: "#B33B3B" },
  neutralBadge: { backgroundColor: "#EDF1F3" },
  neutralText: { color: colors.muted },
  reviewFeedback: { backgroundColor: "#FFF5E4", borderRadius: 9, padding: 9, gap: 3 },
  reviewFeedbackTitle: { color: colors.amber, fontSize: 11, fontWeight: "900" },
  reviewFeedbackText: { color: colors.ink, fontSize: 11, lineHeight: 15 },
  fieldLabel: { color: colors.ink, fontSize: 11, fontWeight: "800", marginTop: 2 },
  subsectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 5 },
  subsectionTitle: { color: colors.ink, fontSize: 11, fontWeight: "900" },
  inlineAdd: { color: colors.primary, fontSize: 11, fontWeight: "900", padding: 5 },
  nestedEditor: { borderLeftWidth: 2, borderLeftColor: "#D7E5EA", paddingLeft: 9, gap: 7 },
  skillMultiline: { minHeight: 70, textAlignVertical: "top", paddingTop: 10 },
  skillSuccess: { color: colors.green, fontSize: 11, fontWeight: "700" },
  submitReviewButton: { alignSelf: "stretch", backgroundColor: "#E9F7EF", borderWidth: 1, borderColor: "#B9DFC7", borderRadius: 999, alignItems: "center", padding: 12 },
  submitReviewText: { color: colors.primary, fontSize: 11, fontWeight: "900" },
  profileSkillRow: { minHeight: 48, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: colors.border, borderRadius: 11, paddingHorizontal: 9, paddingVertical: 6, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 },
  profileSkillPaused: { backgroundColor: "#F4F6F8", borderColor: "#CDD5DB" },
  profileSkillCopy: { flex: 1, gap: 5 },
  profileSkillName: { color: colors.ink, fontSize: 12, fontWeight: "800" },
  skillIconActions: { flexDirection: "row", alignItems: "center", gap: 6 },
  skillIconButton: { width: 40, height: 40, borderRadius: 9, backgroundColor: "#E9F7EF", alignItems: "center", justifyContent: "center" },
  skillViewIcon: { color: colors.primary, fontSize: 16, fontWeight: "800" },
  skillPauseIcon: { color: colors.primary, fontSize: 14, fontWeight: "900" },
  skillPausedButton: { backgroundColor: "#FFF2E5" },
  skillEditIcon: { color: colors.primary, fontSize: 18, fontWeight: "800" },
  skillDrawerBackdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(5, 23, 31, 0.48)" },
  skillDrawerSafeArea: { maxHeight: "94%", justifyContent: "flex-end" },
  skillDrawerDismiss: { flex: 1 },
  skillDrawer: { height: "88%", maxHeight: "100%", minHeight: "42%", backgroundColor: colors.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 9, overflow: "hidden" },
  drawerHandle: { alignSelf: "center", width: 42, height: 4, borderRadius: 3, backgroundColor: "#B8C8CD", marginBottom: 12 },
  drawerHeader: { paddingHorizontal: 18, paddingBottom: 13, borderBottomWidth: 1, borderBottomColor: colors.border, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  drawerHeadingCopy: { flex: 1, gap: 4 },
  drawerClose: { width: 32, height: 32, borderRadius: 16, backgroundColor: "#E7EFF1", alignItems: "center", justifyContent: "center" },
  drawerCloseText: { color: colors.ink, fontSize: 23, lineHeight: 25 },
  drawerScroll: { flex: 1 },
  drawerContent: { padding: 16, gap: 10, paddingBottom: 32 },
  drawerFields: { gap: 10 },
  drawerSkillCategory: { color: colors.ink, fontSize: 16, fontWeight: "900" },
  drawerStatus: { alignSelf: "flex-start", backgroundColor: "#E8F1F4", borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5 },
  drawerReadValue: { color: colors.ink, fontSize: 12, lineHeight: 18, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: 11 },
  drawerReadMuted: { color: colors.muted, fontSize: 11, lineHeight: 17 },
  drawerActions: { paddingHorizontal: 18, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.border, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" },
  skillRemove: { color: "#B33B3B", fontSize: 11, fontWeight: "800", padding: 7 },
  skillRemoveButton: { width: 40, height: 40, borderRadius: 15, backgroundColor: "#FDECEC", borderWidth: 1, borderColor: "#F4CACA", alignItems: "center", justifyContent: "center" },
  skillRemoveIcon: { color: "#B33B3B", fontSize: 22, lineHeight: 24, fontWeight: "500" },
  skillSearchInput: { minHeight: 52, borderWidth: 1, borderColor: colors.border, borderRadius: 14, paddingHorizontal: 11, color: colors.ink, fontSize: 16, backgroundColor: "#FFFFFF" },
  skillSuggestions: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, overflow: "hidden" },
  skillSuggestion: { minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 11, borderBottomWidth: 1, borderBottomColor: colors.border },
  skillSuggestionText: { color: colors.ink, fontSize: 11, fontWeight: "600" },
  skillAddIcon: { color: colors.primary, fontSize: 16, fontWeight: "900" },
  skillError: { color: "#B33B3B", fontSize: 11 },
  skillEditorActions: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 9 },
  skillCancel: { paddingHorizontal: 12, paddingVertical: 10 },
  skillCancelText: { color: colors.muted, fontSize: 11, fontWeight: "800" },
  skillDisabled: { opacity: 0.55 },
  helper: { color: colors.muted, fontSize: 11, lineHeight: 17 },
  errorBox: { backgroundColor: "#FCEDEE", borderRadius: 12, padding: 13, gap: 7 },
  errorText: { color: "#A12D2D", fontSize: 11 },
  retry: { color: colors.primary, fontWeight: "900", fontSize: 11 },
  customerModeToggleRow: { minHeight: 68, marginTop: 12, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 13, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  modeSwipeTrack: { width: 112, height: 42, borderRadius: 22, backgroundColor: "#E5EEF1", justifyContent: "center", padding: 3, overflow: "hidden" },
  modeSwipeTrackText: { position: "absolute", alignSelf: "center", color: colors.muted, fontSize: 11, fontWeight: "900", letterSpacing: 1.1 },
  modeSwipeThumb: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center", elevation: 2 },
  modeSwipeArrow: { color: "#FFFFFF", fontSize: 20, lineHeight: 22, fontWeight: "900" },
  signOutButton: { minHeight: 48, marginTop: 10, borderWidth: 1, borderColor: colors.border, borderRadius: 999, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", paddingHorizontal: 14 },
  signOutButtonText: { color: "#B33B3B", fontSize: 12, fontWeight: "800" },
  customerModeToggleCopy: { flex: 1, gap: 4 },
  customerModeToggleTitle: { color: colors.ink, fontSize: 12, fontWeight: "800" },
  customerModeToggleHint: { color: colors.muted, fontSize: 11 },
  accountSettingsDropdown: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 14, marginTop: 8, overflow: "hidden" },
  accountSettingsHeader: { minHeight: 64, paddingHorizontal: 15, paddingVertical: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  accountSettingsHeaderCopy: { flex: 1, gap: 4 },
  settingsTitle: { color: colors.ink, fontSize: 13, fontWeight: "900" },
  settingsCopy: { color: colors.muted, fontSize: 11 },
  accountSettingsChevron: { color: colors.primary, fontSize: 22, fontWeight: "800" },
  accountSettingsContent: { borderTopWidth: 1, borderTopColor: colors.border, paddingHorizontal: 15 },
  accountSettingItem: { paddingVertical: 12, gap: 4 },
  accountSettingTitle: { color: colors.ink, fontSize: 12, fontWeight: "800" },
  accountSettingValue: { color: colors.muted, fontSize: 11 },
  accountSettingStatus: { fontSize: 11, fontWeight: "800" },
  accountSettingStatusGood: { color: colors.green },
  accountSettingStatusPending: { color: colors.amber },
  accountSettingAction: { color: colors.primary, fontSize: 11, fontWeight: "800", paddingTop: 3 },
  accountSettingUnavailable: { color: colors.amber, fontSize: 11, fontWeight: "700" },
  accountSettingHint: { color: colors.muted, fontSize: 11 },
  accountSettingDivider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  deleteConfirmPanel: { marginTop: 10, padding: 12, borderWidth: 1, borderColor: "#E8CACA", borderRadius: 11, backgroundColor: "#FFF8F8", gap: 8 },
  deleteConfirmationInput: { minHeight: 48, borderWidth: 1, borderColor: "#E2CACA", borderRadius: 9, paddingHorizontal: 11, color: colors.ink, backgroundColor: "#FFFFFF", fontSize: 16 },
  deleteConfirmButton: { minHeight: 48, borderRadius: 999, backgroundColor: "#B33B3B", alignItems: "center", justifyContent: "center", paddingHorizontal: 10 },
  deleteConfirmButtonText: { color: "#FFFFFF", fontSize: 11, fontWeight: "900" },
  deleteCancelButton: { minHeight: 48, alignItems: "center", justifyContent: "center" },
  deleteCancelButtonText: { color: colors.muted, fontSize: 11, fontWeight: "800" },
  serviceAreaSettings: { gap: 10 },
  serviceAreaDropdown: { minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: 11, backgroundColor: "#FFFFFF", paddingHorizontal: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  serviceAreaDropdownText: { color: colors.ink, fontSize: 12, fontWeight: "700", flex: 1 },
  serviceAreaDropdownChevron: { color: colors.primary, fontSize: 20, fontWeight: "900", marginLeft: 8 },
  serviceAreaModalBackdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(5, 23, 31, 0.52)" },
  serviceAreaSafeArea: { flex: 1, justifyContent: "flex-end" },
  serviceAreaModal: { maxHeight: "92%", backgroundColor: colors.bg, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingBottom: 12, overflow: "hidden" },
  serviceAreaRadius: { paddingHorizontal: 16, paddingTop: 16, gap: 7 },
  serviceAreaRadiusInputRow: { minHeight: 48, flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: colors.border, borderRadius: 10, backgroundColor: "#FFFFFF", paddingHorizontal: 12 },
  serviceAreaRadiusInput: { flex: 1, color: colors.ink, fontSize: 16, fontWeight: "800", paddingVertical: 9 },
  serviceAreaRadiusUnit: { color: colors.muted, fontSize: 12, fontWeight: "800" },
  serviceAreaOption: { minHeight: 54, marginHorizontal: 16, borderBottomWidth: 1, borderBottomColor: colors.border, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  serviceAreaOptionText: { color: colors.ink, fontSize: 13, fontWeight: "700" },
  serviceAreaCheck: { width: 23, height: 23, borderRadius: 6, borderWidth: 1, borderColor: colors.border, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" },
  serviceAreaCheckSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  serviceAreaCheckMark: { color: "#FFFFFF", fontSize: 14, fontWeight: "900" },
  serviceAreaActions: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingTop: 15 },
  loader: { padding: 22 },
});