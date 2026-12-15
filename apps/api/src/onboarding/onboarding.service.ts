import { BadRequestException, Injectable, Logger } from "@nestjs/common";
import { MarketplaceRoleStatus, Prisma, ProviderApplicationStatus, RegistrationMode } from "@prisma/client";
import { PrismaService } from "../database/prisma.service";
import { MailService } from "../mail/mail.service";
import { getSkillRegulatoryReview, isJobAssessmentRequired } from "../marketplace/skill-regulatory-requirements";

type SectionInput = { profile?: Record<string, unknown>; skills?: unknown[]; portfolio?: unknown[] };

@Injectable()
export class OnboardingService {
  private readonly logger = new Logger(OnboardingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  private validatePayload(input: SectionInput) {
    const allowed = new Set([
      "accountType","marketplaceRole","marketplaceRoles","firstName","lastName","phone","phoneDialCode","profilePhotoUrl",
      "country","countryCode","province","city","suburb","address","houseNumber","postalCode",
      "businessName","businessRegistrationNumber","businessType","businessEmail","businessPhone","businessCountry","businessProvince","businessCity","businessAddress",
      "contactFirstName","contactLastName","contactJobTitle","contactEmail","contactPhone",
    ]);
    if (input.profile) {
      for (const [key,value] of Object.entries(input.profile)) {
        if (!allowed.has(key)) throw new BadRequestException(`Invalid profile field: ${key}`);
        if (key === "marketplaceRoles") {
          if (!Array.isArray(value) || value.length > 2 || value.some((role) => role !== "SEEKER" && role !== "PROVIDER") || new Set(value).size !== value.length) {
            throw new BadRequestException("Marketplace roles must be Skill Seeker, Skill Provider, or both.");
          }
          continue;
        }
        if (typeof value !== "string" || value.length > 1000) throw new BadRequestException(`Invalid profile field: ${key}`);
        if (key === "accountType" && !["INDIVIDUAL","BUSINESS"].includes(value)) {
          throw new BadRequestException("Account type must be INDIVIDUAL or BUSINESS.");
        }
        if (key === "marketplaceRole" && !["SEEKER","PROVIDER"].includes(value)) {
          throw new BadRequestException("Marketplace role must be SEEKER or PROVIDER.");
        }
      }
    }
    if (input.skills && (!Array.isArray(input.skills) || input.skills.length > 30)) throw new BadRequestException("Skills must be an array with no more than 30 entries.");
    if (input.portfolio && (!Array.isArray(input.portfolio) || input.portfolio.length > 30)) throw new BadRequestException("Portfolio must be an array with no more than 30 entries.");
    if (JSON.stringify(input).length > 50_000) throw new BadRequestException("Onboarding data is too large.");
    for (const skill of input.skills ?? []) {
      if (!skill || typeof skill !== "object" || Array.isArray(skill)) throw new BadRequestException("Each skill must be an object.");
      const item = skill as Record<string, unknown>;
      if (typeof item.category !== "string" || item.category.trim().length < 2 || item.category.length > 100) throw new BadRequestException("Each skill needs a valid category.");
      const isDrivingSkill = String(item.category).trim().toLocaleLowerCase("en-ZA") === "driving";
      if (isDrivingSkill && item.perKilometreRate !== undefined && item.perKilometreRate !== null && item.perKilometreRate !== "") {
        const rate = Number(item.perKilometreRate);
        if (!Number.isFinite(rate) || rate <= 0 || rate > 1000000 || !/^\d+(\.\d{1,2})?$/.test(String(item.perKilometreRate))) throw new BadRequestException("Each Driving skill needs a valid rate per kilometre greater than R0, with up to two decimal places.");
      }
      if (!isDrivingSkill && item.hourlyRate !== undefined && item.hourlyRate !== null && item.hourlyRate !== "") {
        const rate = Number(item.hourlyRate);
        if (!Number.isFinite(rate) || rate <= 0 || rate > 1000000 || !/^\d+(\.\d{1,2})?$/.test(String(item.hourlyRate))) throw new BadRequestException("Each skill needs a valid hourly rate greater than R0, with up to two decimal places.");
      }
      if (item.assessmentRequired !== undefined && typeof item.assessmentRequired !== "boolean") throw new BadRequestException("Assessment required must be Yes or No for each skill.");
      if (item.serviceModes !== undefined && (!Array.isArray(item.serviceModes) || item.serviceModes.length < 1 || item.serviceModes.length > 3 || item.serviceModes.some((mode) => !["ONSITE", "REMOTE", "EITHER"].includes(String(mode))))) throw new BadRequestException("Choose at least one valid service mode for each skill.");
      if (item.maxTravelDistanceKm !== undefined && (!Number.isInteger(Number(item.maxTravelDistanceKm)) || Number(item.maxTravelDistanceKm) < 1 || Number(item.maxTravelDistanceKm) > 200)) throw new BadRequestException("Each skill travel distance must be between 1 and 200 km.");
      if (item.drivingServiceType !== undefined && item.drivingServiceType !== "" && !["PASSENGER_E_HAILING", "DELIVERY", "OTHER"].includes(String(item.drivingServiceType))) throw new BadRequestException("Choose a valid Driving service type.");
      for (const key of ["vehicleMake", "vehicleModel", "vehicleYear", "vehicleColour", "vehicleRegistration", "passengerCapacity"]) {
        if (item[key] !== undefined && (typeof item[key] !== "string" || item[key].length > 100)) throw new BadRequestException(`Driving field ${key} must be 100 characters or fewer.`);
      }
      if (item.vehicleYear && (!/^\d{4}$/.test(String(item.vehicleYear)) || Number(item.vehicleYear) < 2010 || Number(item.vehicleYear) > new Date().getFullYear())) throw new BadRequestException("Choose a vehicle model year from 2010 to the current year.");
      if (item.passengerCapacity && (!/^\d{1,2}$/.test(String(item.passengerCapacity)) || Number(item.passengerCapacity) < 1 || Number(item.passengerCapacity) > 50)) throw new BadRequestException("Enter a valid passenger capacity.");
      if (item.assessmentFee !== undefined && item.assessmentFee !== null && item.assessmentFee !== "") {
        const fee = Number(item.assessmentFee);
        if (!Number.isFinite(fee) || fee < 0 || fee > 1000000 || !/^\d+(\.\d{1,2})?$/.test(String(item.assessmentFee))) throw new BadRequestException("Each skill needs a valid assessment fee of R0 or more, with up to two decimal places.");
      }
      if (item.description !== undefined && (typeof item.description !== "string" || item.description.length > 2000)) throw new BadRequestException("Skill descriptions must be 2,000 characters or fewer.");
      if (item.yearsOfExperience !== undefined && !(typeof item.yearsOfExperience === "string" || (typeof item.yearsOfExperience === "number" && Number.isFinite(item.yearsOfExperience)))) throw new BadRequestException("Years of experience must be text or a number.");
      if (item.licencesQualifications !== undefined && (!Array.isArray(item.licencesQualifications) || item.licencesQualifications.length > 20)) throw new BadRequestException("Each skill can have up to 20 licences or qualifications.");
      for (const qualification of (item.licencesQualifications as unknown[] | undefined) ?? []) { const q = qualification as Record<string, unknown>; if (!q || typeof q !== "object" || Array.isArray(q) || typeof q.name !== "string" || q.name.trim().length < 2 || q.name.length > 200 || typeof q.attachmentUrl !== "string" || q.attachmentUrl.length > 2000 || (q.hasExpiryDate !== undefined && typeof q.hasExpiryDate !== "boolean") || ((q.hasExpiryDate === true || (q.hasExpiryDate === undefined && Boolean(q.expiryDate))) && (typeof q.expiryDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(q.expiryDate) || !Number.isFinite(Date.parse(`${q.expiryDate}T00:00:00.000Z`)) || new Date(Date.parse(`${q.expiryDate}T00:00:00.000Z`)).toISOString().slice(0, 10) !== q.expiryDate)) || (q.hasExpiryDate === false && q.expiryDate !== undefined && q.expiryDate !== "")) throw new BadRequestException("Each document must declare whether it expires; provide a valid expiry date when it does."); }
      if (item.portfolio !== undefined && (!Array.isArray(item.portfolio) || item.portfolio.length > 30)) throw new BadRequestException("Each skill can have up to 30 portfolio items.");
      for (const portfolioItem of (item.portfolio as unknown[] | undefined) ?? []) {
        const work = portfolioItem as Record<string, unknown>;
        if (!work || typeof work !== "object" || Array.isArray(work)) throw new BadRequestException("Each portfolio item must be an object.");
        if (work.title !== undefined && (typeof work.title !== "string" || work.title.length > 200)) throw new BadRequestException("Portfolio titles must be 200 characters or fewer.");
        if (work.description !== undefined && (typeof work.description !== "string" || work.description.length > 2000)) throw new BadRequestException("Portfolio descriptions must be 2,000 characters or fewer.");
        if (work.linkTitle !== undefined && (typeof work.linkTitle !== "string" || work.linkTitle.length > 200)) throw new BadRequestException("Portfolio link titles must be 200 characters or fewer.");
        if (work.linkUrl !== undefined && (typeof work.linkUrl !== "string" || work.linkUrl.length > 2000)) throw new BadRequestException("Portfolio links must be valid text URLs.");
        for (const key of ["links", "imageUrls"]) if (work[key] !== undefined && (!Array.isArray(work[key]) || (work[key] as unknown[]).length > 20 || (work[key] as unknown[]).some((url) => typeof url !== "string" || url.length > 2000))) throw new BadRequestException(`Portfolio ${key} must be a list of valid references.`);
      }
    }
    const normalizedSkills = (input.skills ?? []).map((skill) => String((skill as Record<string, unknown>).category ?? "").trim().toLocaleLowerCase("en-ZA")).filter(Boolean);
    if (new Set(normalizedSkills).size !== normalizedSkills.length) throw new BadRequestException("Duplicate skills are not allowed. Keep one entry for each skill.");
    for (const item of input.portfolio ?? []) {
      if (!item || typeof item !== "object" || Array.isArray(item) || typeof (item as Record<string, unknown>).title !== "string") {
        throw new BadRequestException("Each portfolio item needs a title.");
      }
    }
  }

  private completion(data: { profile: any; skills: any; portfolio: any }) {
    const p = data.profile && typeof data.profile === "object" ? data.profile : {};
    const skills = Array.isArray(data.skills) ? data.skills : [];
    const portfolio = Array.isArray(data.portfolio) ? data.portfolio : [];
    const roles = Array.isArray(p.marketplaceRoles) ? p.marketplaceRoles : p.marketplaceRole ? [p.marketplaceRole] : [];
    const hasRole = roles.some((role: unknown) => role === "SEEKER" || role === "PROVIDER");
    const providerRequired = roles.includes("PROVIDER");
    const value = (item: unknown) => typeof item === "string" ? item.trim() : "";
    const validEmail = (item: unknown) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value(item));
    const validPhone = (...parts: unknown[]) => {
      const digits = parts.map(value).join("").replace(/\D/g, "");
      return digits.length >= 7 && digits.length <= 15;
    };
    const individualComplete = Boolean(
      value(p.firstName) && value(p.lastName) &&
      validPhone(p.phoneDialCode, p.phone),
    );
    const businessComplete = Boolean(
      value(p.businessName) && value(p.businessType) &&
      validEmail(p.businessEmail) && validPhone(p.businessPhone) &&
      value(p.businessCountry) && value(p.businessProvince) &&
      value(p.businessAddress) && value(p.contactFirstName) &&
      value(p.contactLastName) && value(p.contactJobTitle) &&
      validEmail(p.contactEmail) && validPhone(p.contactPhone),
    );
    const sections = {
      profile: Boolean(p.accountType && hasRole && (p.accountType === "BUSINESS" ? businessComplete : individualComplete)),
      // One valid skill category satisfies the agreed minimum. A description
      // is useful detail, but it is not a separate completion requirement.
      skills: !providerRequired || skills.some((s) => typeof s?.category === "string" && s.category.trim()),
      portfolio: skills.some((skill) => Array.isArray(skill?.portfolio) && skill.portfolio.some((item: any) => Boolean(item?.linkUrl?.trim?.() || item?.links?.length || item?.imageUrls?.length || item?.title?.trim?.()))) || portfolio.some((item) => typeof item?.title === "string" && item.title.trim()),
    };
    const completed = Object.values(sections).filter(Boolean).length;
    return { percentage: Math.round((completed / 3) * 100), sections };
  }

  async get(userId: string) {
    const [draft, providerApplication, providerSkills, user] = await Promise.all([
      this.prisma.onboardingDraft.findUnique({ where: { userId } }),
      this.prisma.providerRoleApplication.findUnique({ where: { userId }, select: { status: true } }),
      this.prisma.providerSkill.findMany({
        where: { userId },
        select: { category: true, hourlyRate: true, perKilometreRate: true, assessmentRequired: true, assessmentFee: true, details: true, status: true, isPaused: true, decisionReason: true, submittedAt: true, reviewedAt: true },
        orderBy: [{ category: "asc" }],
      }),
      this.prisma.user.findUnique({ where: { id: userId }, select: { onboardingApprovedAt: true, initialMode: true } }),
    ]);
    const draftProfile = draft?.profile && typeof draft.profile === "object" && !Array.isArray(draft.profile)
      ? draft.profile as Record<string, unknown> : {};
    const requestedRoles = Array.isArray(draftProfile.marketplaceRoles)
      ? draftProfile.marketplaceRoles
      : typeof draftProfile.marketplaceRole === "string" ? [draftProfile.marketplaceRole] : [];
    const providerRequested = user?.initialMode === "PROVIDER" || requestedRoles.includes("PROVIDER");
    const noRegulatoryReview = { reviewRequired: false, authority: "", scopeNote: "", evidenceToCheck: [] };
    // The onboarding draft is the editable source of truth when it contains
    // skills. Older accounts may only have submitted ProviderSkill records;
    // restore their full saved details instead of returning an empty manager.
    const draftSkills = Array.isArray(draft?.skills) ? draft.skills : [];
    const restoredProviderSkills = providerSkills.map((skill) => {
      const details = skill.details && typeof skill.details === "object" && !Array.isArray(skill.details)
        ? skill.details as Record<string, unknown>
        : {};
      const category = typeof details.category === "string" && details.category.trim() ? details.category : skill.category;
      return { ...details, category, hourlyRate: details.hourlyRate ?? (skill.hourlyRate == null ? "" : String(skill.hourlyRate)), perKilometreRate: details.perKilometreRate ?? (skill.perKilometreRate == null ? "" : String(skill.perKilometreRate)), assessmentRequired: category.trim().toLocaleLowerCase("en-ZA") === "driving" ? false : skill.assessmentRequired !== false, assessmentFee: "0", regulatoryReview: providerRequested ? getSkillRegulatoryReview(category, details) : noRegulatoryReview };
    });
    const persistedSkillByCategory = new Map(providerSkills.map((skill) => [skill.category.trim().toLocaleLowerCase("en-ZA"), skill]));
    const draftCategories = new Set(draftSkills.map((skill: any) => String(skill?.category ?? "").trim().toLocaleLowerCase("en-ZA")).filter(Boolean));
    const skills: unknown[] = [
      ...draftSkills.map((skill: any) => {
        const saved = persistedSkillByCategory.get(String(skill?.category ?? "").trim().toLocaleLowerCase("en-ZA"));
        const category = String(skill?.category ?? "").trim();
        return { ...skill, hourlyRate: skill?.hourlyRate ?? (saved?.hourlyRate == null ? "" : String(saved.hourlyRate)), perKilometreRate: skill?.perKilometreRate ?? (saved?.perKilometreRate == null ? "" : String(saved.perKilometreRate)), assessmentRequired: skill.assessmentRequired !== false, assessmentFee: "0", regulatoryReview: providerRequested ? getSkillRegulatoryReview(category, skill) : noRegulatoryReview };
      }),
      ...restoredProviderSkills.filter((skill) => !draftCategories.has(String(skill.category ?? "").trim().toLocaleLowerCase("en-ZA"))),
    ];
    const data = { profile: draft?.profile ?? {}, skills, portfolio: draft?.portfolio ?? [] };
    return {
      ...data,
      ...this.completion(data),
      providerApplicationStatus: providerApplication?.status ?? null,
      onboardingApprovedAt: user?.onboardingApprovedAt ?? null,
      approvedSkillCount: providerSkills.filter((skill) => skill.status === "APPROVED").length,
      skillReviewStatuses: providerSkills.map((skill) => ({
        category: skill.category,
        status: skill.status,
        isPaused: skill.isPaused,
        decisionReason: skill.decisionReason,
        submittedAt: skill.submittedAt,
        reviewedAt: skill.reviewedAt,
      })),
      submittedAt: draft?.submittedAt ?? null,
      updatedAt: draft?.updatedAt ?? null,
    };
  }

  async save(userId: string, input: SectionInput) {
    this.validatePayload(input);
    const data = {
      ...(input.profile !== undefined ? { profile: input.profile as Prisma.InputJsonValue } : {}),
      ...(input.skills !== undefined ? { skills: input.skills as Prisma.InputJsonValue } : {}),
      ...(input.portfolio !== undefined ? { portfolio: input.portfolio as Prisma.InputJsonValue } : {}),
      // Preserve the original submission marker when editing a submitted profile.
    };
    await this.prisma.$transaction(async (tx) => {
      const existingDraft = await tx.onboardingDraft.findUnique({ where: { userId }, select: { submittedAt: true } });
      await tx.onboardingDraft.upsert({
        where: { userId },
        create: { userId, profile: (input.profile ?? {}) as Prisma.InputJsonValue, skills: (input.skills ?? []) as Prisma.InputJsonValue, portfolio: (input.portfolio ?? []) as Prisma.InputJsonValue },
        update: data,
      });

      // For an already-submitted profile, removing a skill in the manager also
      // removes its live review record and public category. Draft-only edits
      // never create or re-submit review records; explicit submission does that.
      if (input.skills !== undefined && existingDraft?.submittedAt) {
        const retainedCategories = (input.skills as Array<Record<string, unknown>>)
          .map((skill) => typeof skill.category === "string" ? skill.category.trim().toLocaleLowerCase("en-ZA") : "")
          .filter(Boolean);
        await tx.providerSkill.deleteMany({
          where: { userId, ...(retainedCategories.length ? { category: { notIn: retainedCategories } } : {}) },
        });
        // Pause state is independent of approval and is stored on the authoritative skill record.
        for (const skill of input.skills as Array<Record<string, unknown>>) {
          const category = typeof skill.category === "string" ? skill.category.trim().toLocaleLowerCase("en-ZA") : "";
          if (!category) continue;
          const currentSkill = await tx.providerSkill.findUnique({ where: { userId_category: { userId, category } }, select: { details: true } });
          const currentDetails = currentSkill?.details && typeof currentSkill.details === "object" && !Array.isArray(currentSkill.details)
            ? currentSkill.details as Record<string, unknown> : {};
          const workflowDetails = {
            ...currentDetails,
            ...(Array.isArray(skill.serviceModes) ? { serviceModes: skill.serviceModes } : {}),
            ...(skill.maxTravelDistanceKm !== undefined ? { maxTravelDistanceKm: Number(skill.maxTravelDistanceKm) } : {}),
          };
          const update: Prisma.ProviderSkillUpdateManyMutationInput = {
            ...(typeof skill.isPaused === "boolean" ? { isPaused: skill.isPaused } : {}),
            ...(skill.hourlyRate !== undefined ? { hourlyRate: skill.hourlyRate === null || skill.hourlyRate === "" ? null : new Prisma.Decimal(String(skill.hourlyRate)) } : {}),
            ...(skill.perKilometreRate !== undefined ? { perKilometreRate: skill.perKilometreRate === null || skill.perKilometreRate === "" ? null : new Prisma.Decimal(String(skill.perKilometreRate)) } : {}),
            ...(Array.isArray(skill.serviceModes) || skill.maxTravelDistanceKm !== undefined ? { details: workflowDetails as Prisma.InputJsonValue } : {}),
            assessmentRequired: category === "driving" ? false : typeof skill.assessmentRequired === "boolean" ? skill.assessmentRequired : true,
            assessmentFee: new Prisma.Decimal(0),
          };
          if (Object.keys(update).length) await tx.providerSkill.updateMany({ where: { userId, category }, data: update });
        }
        const activeApprovedSkills = await tx.providerSkill.findMany({
          where: { userId, status: "APPROVED", isPaused: false },
          select: { category: true },
        });
        const providerProfile = await tx.providerProfile.findUnique({ where: { userId }, select: { id: true } });
        if (providerProfile) {
          await tx.providerProfile.update({
            where: { userId },
            data: { skillCategories: activeApprovedSkills.map((skill) => skill.category) },
          });
        }
      }
    });

    return this.get(userId);
  }

  async submit(userId: string) {
    const [onboarding, user] = await Promise.all([
      this.get(userId),
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { initialMode: true, email: true },
      }),
    ]);
    let shouldSendWelcomeEmail = false;
    let welcomeEmailOutboxId: string | null = null;
    const profile =
      onboarding.profile && typeof onboarding.profile === "object" && !Array.isArray(onboarding.profile)
        ? (onboarding.profile as Record<string, unknown>)
        : {};
    const roles: unknown[] = Array.isArray(profile.marketplaceRoles)
      ? profile.marketplaceRoles
      : typeof profile.marketplaceRole === "string" ? [profile.marketplaceRole] : [];
    const requestedRoles = new Set<string>(
      roles.filter((role): role is string => role === "SEEKER" || role === "PROVIDER"),
    );
    if (user?.initialMode === "SEEKER" || user?.initialMode === "PROVIDER") requestedRoles.add(user.initialMode);
    const wantsProvider = requestedRoles.has("PROVIDER");
    const missingSections = [
      ...(!onboarding.sections.profile ? ["Profile (complete contact details)"] : []),
      ...(wantsProvider && !onboarding.sections.skills ? ["Skills (at least one valid skill)"] : []),
    ];
    if (missingSections.length) {
      throw new BadRequestException(
        `Profile not complete yet. Complete the following section${missingSections.length > 1 ? "s" : ""}: ${missingSections.join(", ")}.`,
      );
    }

    // The initial registration mode is always a requested role, even when
    // older clients have not yet persisted marketplaceRoles in the profile.
    if (requestedRoles.size === 0) {
      throw new BadRequestException("Select at least one marketplace role before submitting.");
    }

    const profileData = profile as Record<string, unknown>;
    const skills = Array.isArray(onboarding.skills)
      ? onboarding.skills
          .map((item: any) => typeof item?.category === "string" ? item.category.trim() : "")
          .filter(Boolean)
      : [];
    const portfolio = Array.isArray(onboarding.portfolio)
      ? onboarding.portfolio
          .map((item: any) => typeof item?.title === "string" ? item.title.trim() : "")
          .filter(Boolean)
      : [];
    const skillDetails: Prisma.JsonObject[] = Array.isArray(onboarding.skills)
      ? (onboarding.skills as unknown[]).filter((item): item is Prisma.JsonObject => item !== null && typeof item === "object" && !Array.isArray(item))
      : [];
    const publicName = [
      profileData.businessName,
      [profileData.firstName, profileData.lastName].filter((value) => typeof value === "string" && value.trim()).join(" "),
    ].find((value) => typeof value === "string" && value.trim()) as string | undefined;

    // Submission must update the role lifecycle as well as the onboarding
    // draft. Provider access remains pending until a reviewer approves it.
    const submittedAt = new Date();

    if (wantsProvider) {
      for (const skill of skillDetails) {
        if (String(skill.category ?? "").trim().toLocaleLowerCase("en-ZA") !== "driving") continue;
        const serviceType = skill.drivingServiceType;
        if (!["PASSENGER_E_HAILING", "DELIVERY", "OTHER"].includes(String(serviceType))) {
          throw new BadRequestException("Choose Passenger / e-hailing, Delivery or Other driving for your Driving skill.");
        }
        if (![skill.vehicleMake, skill.vehicleModel, skill.vehicleYear, skill.vehicleColour, skill.vehicleRegistration].every((value) => typeof value === "string" && value.trim())) {
          throw new BadRequestException("Complete the vehicle make, model, year, colour and registration for your Driving skill.");
        }
        if (serviceType === "PASSENGER_E_HAILING" && (!String(skill.passengerCapacity ?? "").trim() || Number(skill.passengerCapacity) < 1)) {
          throw new BadRequestException("Enter the passenger capacity for your passenger / e-hailing vehicle.");
        }
        const documents = Array.isArray(skill.licencesQualifications) ? skill.licencesQualifications as Array<Record<string, unknown>> : [];
        const hasAttachedDocument = (term: string) => documents.some((item) => typeof item.name === "string" && item.name.toLocaleLowerCase("en-ZA").includes(term) && typeof item.attachmentUrl === "string" && item.attachmentUrl.trim());
        if (!hasAttachedDocument("driving licence") && !hasAttachedDocument("driver licence") && !hasAttachedDocument("driver's licence")) {
          throw new BadRequestException("Attach a copy of your Driver's Licence under Licences & qualifications.");
        }
        if (!hasAttachedDocument("prdp") && !hasAttachedDocument("professional driving permit")) {
          throw new BadRequestException("Attach your Professional Driving Permit (PrDP) under Licences & qualifications.");
        }
        // A medical certificate is optional and never blocks submission or approval.
        if (serviceType === "PASSENGER_E_HAILING") {
          for (const [term, label] of [["prdp", "PrDP"], ["operating licence", "vehicle operating licence"], ["vehicle licence disc", "vehicle licence disc"]] as const) {
            if (!hasAttachedDocument(term)) throw new BadRequestException(`Attach the ${label} under Licences & qualifications before submitting passenger / e-hailing Driving.`);
          }
        }
      }
    }
    if (wantsProvider && skillDetails.some((skill) => {
      const driving = String(skill.category ?? "").trim().toLocaleLowerCase("en-ZA") === "driving";
      const value = driving ? skill.perKilometreRate : skill.hourlyRate;
      const rate = Number(value);
      return !Number.isFinite(rate) || rate <= 0 || rate > 1000000 || !/^\d+(\.\d{1,2})?$/.test(String(value ?? ""));
    })) {
      throw new BadRequestException("Set a valid rate for every Provider skill before submitting your application.");
    }
    await this.prisma.$transaction(async (tx) => {
      // Atomically claim the first submission so concurrent submit calls
      // cannot send duplicate welcome emails. Later submissions still refresh
      // the timestamp but do not claim the one-time welcome message.
      const firstSubmission = await tx.onboardingDraft.updateMany({
        where: { userId, submittedAt: null },
        data: { submittedAt },
      });
      shouldSendWelcomeEmail = firstSubmission.count === 1;
      if (firstSubmission.count === 0) {
        await tx.onboardingDraft.update({
          where: { userId },
          data: { submittedAt },
        });
      }

      const currentUser = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: {
          seekerRoleStatus: true,
          providerRoleStatus: true,
          activeMarketplaceMode: true,
        },
      });

      const wantsSeeker = requestedRoles.has("SEEKER");
      let seekerRoleStatus = currentUser.seekerRoleStatus;
      let providerRoleStatus = currentUser.providerRoleStatus;

      if (wantsSeeker && seekerRoleStatus !== MarketplaceRoleStatus.SUSPENDED) {
        seekerRoleStatus = MarketplaceRoleStatus.ACTIVE;
      }

      if (skillDetails.length > 0) {
        // Every account must submit at least one skill for administrator approval.
        // Persist each skill independently. Draft saves never enter the
        // review queue; explicit submission creates new reviews and a changed
        // or rejected skill is returned to PENDING without disturbing other
        // approved skills.
        const submittedSkillCategories: string[] = [];
        for (const skill of skillDetails) {
          const category = typeof skill.category === "string"
            ? skill.category.trim().toLocaleLowerCase("en-ZA")
            : "";
          if (!category) continue;
          const existingSkill = await tx.providerSkill.findUnique({
            where: { userId_category: { userId, category } },
            select: { status: true, details: true },
          });
          const isDrivingSkill = category === "driving";
          const hourlyRate = isDrivingSkill || skill.hourlyRate === undefined || skill.hourlyRate === null || skill.hourlyRate === ""
            ? null
            : new Prisma.Decimal(String(skill.hourlyRate));
          const perKilometreRate = isDrivingSkill && skill.perKilometreRate !== undefined && skill.perKilometreRate !== null && skill.perKilometreRate !== ""
            ? new Prisma.Decimal(String(skill.perKilometreRate)) : null;
          const reviewDetails = JSON.parse(JSON.stringify(skill)) as Record<string, unknown>;
          delete reviewDetails.isPaused;
          delete reviewDetails.hourlyRate;
          delete reviewDetails.perKilometreRate;
          if (isDrivingSkill) { delete reviewDetails.portfolio; delete reviewDetails.workSamples; delete reviewDetails.portfolioLinks; delete reviewDetails.portfolioImages; }
          delete reviewDetails.assessmentRequired;
          delete reviewDetails.assessmentFee;
          delete reviewDetails.regulatoryReview;
          if (!existingSkill) {
            await tx.providerSkill.create({
              data: { userId, category, hourlyRate, perKilometreRate, assessmentRequired: isDrivingSkill ? false : skill.assessmentRequired !== false, assessmentFee: new Prisma.Decimal(0), details: reviewDetails as Prisma.InputJsonValue },
            });
            submittedSkillCategories.push(category);
            continue;
          }
          await tx.providerSkill.update({ where: { userId_category: { userId, category } }, data: { hourlyRate, perKilometreRate, assessmentRequired: isDrivingSkill ? false : skill.assessmentRequired !== false, assessmentFee: new Prisma.Decimal(0) } });
          const existingReviewDetails = JSON.parse(JSON.stringify(existingSkill.details ?? {})) as Record<string, unknown>;
          delete existingReviewDetails.isPaused;
          delete existingReviewDetails.hourlyRate;
          delete existingReviewDetails.perKilometreRate;
          if (isDrivingSkill) { delete existingReviewDetails.portfolio; delete existingReviewDetails.workSamples; delete existingReviewDetails.portfolioLinks; delete existingReviewDetails.portfolioImages; }
          delete existingReviewDetails.assessmentRequired;
          delete existingReviewDetails.assessmentFee;
          delete existingReviewDetails.regulatoryReview;
          const detailsChanged = JSON.stringify(existingReviewDetails) !== JSON.stringify(reviewDetails);
          if (existingSkill.status === "REJECTED" || (existingSkill.status === "APPROVED" && detailsChanged)) {
            await tx.providerSkill.update({
              where: { userId_category: { userId, category } },
              data: {
                status: "PENDING",
                details: reviewDetails as Prisma.InputJsonValue,
                decisionReason: null,
                reviewerId: null,
                reviewedAt: null,
                submittedAt,
              },
            });
            submittedSkillCategories.push(category);
          } else if (existingSkill.status === "PENDING") {
            await tx.providerSkill.update({
              where: { userId_category: { userId, category } },
              data: { details: reviewDetails as Prisma.InputJsonValue, hourlyRate, perKilometreRate, submittedAt, assessmentRequired: isDrivingSkill ? false : skill.assessmentRequired !== false, assessmentFee: new Prisma.Decimal(0) },
            });
          }
        }

        // Notify the account holder as well as the review team. These durable
        // in-app notification records are consumed by the normal push worker.
        if (submittedSkillCategories.length > 0) {
          const submittedLabel = submittedSkillCategories
            .map((category) => category.split(/\s+/).map((word) => word ? word.charAt(0).toLocaleUpperCase("en-ZA") + word.slice(1) : word).join(" "))
            .join(", ");
          await tx.appNotification.create({
            data: {
              userId,
              title: "Skill submitted for approval",
              body: `Your ${submittedLabel} skill submission has been received and is awaiting review.`,
              data: {
                type: "PROVIDER_SKILL_SUBMITTED",
                categories: submittedSkillCategories,
              },
            },
          });

          // Notify every active skill reviewer and administrator in the same
          // transaction as the pending review records.
          const reviewers = await tx.staffMembership.findMany({
            where: {
              isActive: true,
              role: { in: ["PROVIDER_REVIEWER", "ADMIN", "SUPER_ADMIN"] },
            },
            select: { userId: true },
          });
          if (reviewers.length > 0) {
            await tx.appNotification.createMany({
              data: reviewers.map((reviewer) => ({
                userId: reviewer.userId,
                title: "New skill awaiting approval",
                body: `${publicName?.trim() || "A user"} submitted ${submittedLabel} for review.`,
                data: {
                  type: "PROVIDER_SKILL_SUBMITTED",
                  providerId: userId,
                  categories: submittedSkillCategories,
                },
              })),
            });
          }
        }

        const activeApprovedSkills = await tx.providerSkill.findMany({
          where: { userId, status: "APPROVED", isPaused: false },
          select: { category: true },
        });
        await tx.providerProfile.updateMany({
          where: { userId },
          data: { skillCategories: activeApprovedSkills.map((skill) => skill.category) },
        });

        if (wantsProvider) {
        if (!publicName || skills.length === 0) {
          throw new BadRequestException("Provider applications require a public name and at least one skill.");
        }

        const existingApplication = await tx.providerRoleApplication.findUnique({
          where: { userId },
          select: { status: true },
        });
        const applicationAlreadyInReview =
          existingApplication?.status === ProviderApplicationStatus.PENDING ||
          existingApplication?.status === ProviderApplicationStatus.UNDER_REVIEW;

        if (
          providerRoleStatus !== MarketplaceRoleStatus.ACTIVE &&
          providerRoleStatus !== MarketplaceRoleStatus.SUSPENDED &&
          !applicationAlreadyInReview
        ) {
          const applicationData = JSON.parse(JSON.stringify({
            publicName: publicName.trim(),
            skills: [...new Set(skills.map((value) => value.toLocaleLowerCase("en-ZA")))],
            skillDetails,
            portfolio: skillDetails.flatMap((skill) => Array.isArray(skill.portfolio) ? skill.portfolio : []).filter((item) => item && typeof item === "object"),
            qualifications: skillDetails.flatMap((skill) => Array.isArray(skill.licencesQualifications) ? skill.licencesQualifications : []),
          })) as Prisma.InputJsonObject;
          await tx.providerRoleApplication.upsert({
            where: { userId },
            create: {
              userId,
              status: ProviderApplicationStatus.PENDING,
              applicationData,
              submittedAt,
            },
            update: {
              status: ProviderApplicationStatus.PENDING,
              applicationData,
              submittedAt,
              reviewedAt: null,
              reviewerId: null,
              decisionReason: null,
            },
          });
          providerRoleStatus = MarketplaceRoleStatus.PENDING;
          await tx.appNotification.create({
            data: {
              userId,
              title: "Provider application submitted",
              body: "Your Provider application is awaiting manual review. Your existing marketplace access remains available.",
              data: { type: "PROVIDER_ROLE_APPLICATION_SUBMITTED" },
            },
          });
        }
        }
      }

      const activeMarketplaceMode =
        currentUser.activeMarketplaceMode === RegistrationMode.SEEKER && seekerRoleStatus === MarketplaceRoleStatus.ACTIVE
          ? RegistrationMode.SEEKER
          : currentUser.activeMarketplaceMode === RegistrationMode.PROVIDER && providerRoleStatus === MarketplaceRoleStatus.ACTIVE
            ? RegistrationMode.PROVIDER
            : seekerRoleStatus === MarketplaceRoleStatus.ACTIVE
              ? RegistrationMode.SEEKER
              : providerRoleStatus === MarketplaceRoleStatus.ACTIVE
                ? RegistrationMode.PROVIDER
                : null;

      await tx.user.update({
        where: { id: userId },
        data: {
          seekerRoleStatus,
          providerRoleStatus,
          activeMarketplaceMode,
        },
      });

      if (firstSubmission.count === 1 && user?.email) {
        const outbox = await tx.welcomeEmailOutbox.create({
          data: {
            userId,
            recipientEmail: user.email,
            displayName: publicName ?? "",
            providerReviewPending: wantsProvider && onboarding.providerApplicationStatus !== ProviderApplicationStatus.APPROVED,
          },
          select: { id: true },
        });
        welcomeEmailOutboxId = outbox.id;
      }
    });

    // The welcome message is durably queued in the same transaction as
    // profile submission. Attempt immediate delivery for a fast experience;
    // the marketplace worker retries any transient SMTP failure.
    let welcomeEmailSent = false;
    if (shouldSendWelcomeEmail && welcomeEmailOutboxId) {
      const claimed = await this.prisma.welcomeEmailOutbox.updateMany({
        where: {
          id: welcomeEmailOutboxId,
          status: "PENDING",
          nextAttemptAt: { lte: new Date() },
        },
        data: { status: "SENDING", attempts: { increment: 1 } },
      });
      if (claimed.count === 1) {
        try {
          const outbox = await this.prisma.welcomeEmailOutbox.findUniqueOrThrow({
            where: { id: welcomeEmailOutboxId },
            select: { recipientEmail: true, displayName: true, providerReviewPending: true },
          });
          await this.mail.sendWelcomeEmail(outbox.recipientEmail, outbox.displayName, outbox.providerReviewPending);
          await this.prisma.welcomeEmailOutbox.update({
            where: { id: welcomeEmailOutboxId },
            data: { status: "SENT", sentAt: new Date(), lastError: null },
          });
          welcomeEmailSent = true;
        } catch (error) {
          const code =
            typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
              ? error.code.slice(0, 64)
              : "unknown";
          await this.prisma.welcomeEmailOutbox.updateMany({
            where: { id: welcomeEmailOutboxId, status: "SENDING" },
            data: {
              status: "PENDING",
              nextAttemptAt: new Date(Date.now() + 15_000),
              lastError: code,
            },
          });
          this.logger.error(`Profile submission succeeded; welcome email queued for retry (code=${code}).`);
        }
      }
    }

    return {
      submittedAt,
      welcomeEmailSent,
      message: wantsProvider
        ? "Your profile has been submitted. Your Provider application is awaiting review."
        : "Your profile has been submitted successfully.",
    };
  }
}
