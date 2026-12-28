import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { IdentityVerificationStatus, MarketplaceRoleStatus, ProviderApplicationStatus, RegistrationMode, StaffRole, VerificationCaseStatus } from "@prisma/client";
import { PrismaService } from "../database/prisma.service";
import { getMissingRequiredDrivingEvidence, getRequiredDrivingEvidence, getSkillRegulatoryReview } from "./skill-regulatory-requirements";
import { MediaService } from "./media.service";

export type StaffMemberUpdate = { role?: StaffRole; isActive?: boolean };

export type ProviderApplicationInput = {
  publicName: string;
  skills: string[];
  portfolio: string[];
  qualifications?: string[];
};

@Injectable()
export class MarketplaceRolesService {
  constructor(private readonly prisma: PrismaService, private readonly media: MediaService) {}

  async getRoles(userId: string) {
    const [user, application] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: {
          seekerRoleStatus: true,
          providerRoleStatus: true,
          activeMarketplaceMode: true,
          initialMode: true,
        },
      }),
      this.prisma.providerRoleApplication.findUnique({
        where: { userId },
        select: { status: true, submittedAt: true, reviewedAt: true, decisionReason: true },
      }),
    ]);
    // The active workspace is independent from the immutable registration role.
    // Heal legacy accounts whose active mode was never persisted, choosing only
    // a role that is actually active. Once selected, this value is authoritative.
    let activeMode = user.activeMarketplaceMode;
    if (!activeMode) {
      const preferredMode = user.initialMode;
      const fallbackMode =
        (preferredMode === RegistrationMode.SEEKER && user.seekerRoleStatus === MarketplaceRoleStatus.ACTIVE)
          || (preferredMode === RegistrationMode.PROVIDER && user.providerRoleStatus === MarketplaceRoleStatus.ACTIVE)
          ? preferredMode
          : user.seekerRoleStatus === MarketplaceRoleStatus.ACTIVE
            ? RegistrationMode.SEEKER
            : user.providerRoleStatus === MarketplaceRoleStatus.ACTIVE
              ? RegistrationMode.PROVIDER
              : null;
      if (fallbackMode) {
        const saved = await this.prisma.user.updateMany({
          where: { id: userId, activeMarketplaceMode: null },
          data: { activeMarketplaceMode: fallbackMode },
        });
        if (saved.count === 1) activeMode = fallbackMode;
        else {
          const latest = await this.prisma.user.findUniqueOrThrow({
            where: { id: userId },
            select: { activeMarketplaceMode: true },
          });
          activeMode = latest.activeMarketplaceMode;
        }
      }
    }
    return {
      seekerStatus: user.seekerRoleStatus,
      providerStatus: user.providerRoleStatus,
      activeMode,
      providerApplication: application,
    };
  }

  async switchMode(userId: string, mode: RegistrationMode) {
    const roleField = mode === "SEEKER" ? "seekerRoleStatus" : "providerRoleStatus";
    const updated = await this.prisma.user.updateMany({
      where: { id: userId, [roleField]: MarketplaceRoleStatus.ACTIVE },
      data: { activeMarketplaceMode: mode },
    });
    if (updated.count !== 1) {
      throw new ForbiddenException({
        code: "MARKETPLACE_ROLE_NOT_ACTIVE",
        role: mode,
        message: "You can switch only to a marketplace role that has been activated for your account.",
      });
    }
    return this.getRoles(userId);
  }

  async activateSeeker(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { seekerRoleStatus: true, providerRoleStatus: true, activeMarketplaceMode: true },
    });
    if (user.seekerRoleStatus === MarketplaceRoleStatus.SUSPENDED) {
      throw new ForbiddenException("Seeker access is suspended. Contact AnySkill support.");
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        seekerRoleStatus: MarketplaceRoleStatus.ACTIVE,
        activeMarketplaceMode: user.activeMarketplaceMode === RegistrationMode.PROVIDER && user.providerRoleStatus === MarketplaceRoleStatus.ACTIVE
          ? RegistrationMode.PROVIDER
          : RegistrationMode.SEEKER,
      },
    });
    return this.getRoles(userId);
  }

  async submitProviderApplication(userId: string, input: ProviderApplicationInput) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { providerRoleStatus: true },
    });
    if (user.providerRoleStatus === MarketplaceRoleStatus.ACTIVE) {
      throw new ConflictException("Your Provider role is already active.");
    }
    if (user.providerRoleStatus === MarketplaceRoleStatus.PENDING) {
      throw new ConflictException("Your Provider application is already awaiting review.");
    }
    if (user.providerRoleStatus === MarketplaceRoleStatus.SUSPENDED) {
      throw new ForbiddenException("Provider access is suspended. Contact AnySkill support.");
    }

    const applicationData = {
      publicName: input.publicName.trim(),
      skills: [...new Set(input.skills.map((value) => value.trim().toLocaleLowerCase("en-ZA")).filter(Boolean))],
      portfolio: input.portfolio.map((value) => value.trim()).filter(Boolean),
      qualifications: (input.qualifications ?? []).map((value) => value.trim()).filter(Boolean),
    };
    if (!applicationData.publicName || applicationData.skills.length === 0 || applicationData.portfolio.length === 0) {
      throw new ConflictException("Add your public name, at least one skill and at least one portfolio item before submitting.");
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.providerRoleApplication.upsert({
        where: { userId },
        create: { userId, status: ProviderApplicationStatus.PENDING, applicationData },
        update: {
          status: ProviderApplicationStatus.PENDING,
          applicationData,
          submittedAt: new Date(),
          reviewedAt: null,
          reviewerId: null,
          decisionReason: null,
        },
      });
      await tx.user.update({
        where: { id: userId },
        data: { providerRoleStatus: MarketplaceRoleStatus.PENDING },
      });
      await tx.appNotification.create({
        data: {
          userId,
          title: "Provider application submitted",
          body: "Your Provider application is awaiting manual review. Your existing marketplace access remains available.",
          data: { type: "PROVIDER_ROLE_APPLICATION_SUBMITTED" },
        },
      });
    });

    return this.getRoles(userId);
  }

  async listStaffMembers() {
    return this.prisma.staffMembership.findMany({
      orderBy: [{ role: "asc" }, { createdAt: "asc" }],
      select: {
        id: true, role: true, isActive: true, createdAt: true,
        user: { select: { id: true, email: true, createdAt: true } },
      },
    });
  }

  async createStaffMember(actorId: string, email: string, role: StaffRole) {
    if (role === StaffRole.SUPER_ADMIN) {
      throw new ForbiddenException("The single Super Administrator account is provisioned separately and cannot be created from staff management.");
    }
    const normalizedEmail = email.trim().toLocaleLowerCase("en-ZA");
    const target = await this.prisma.user.findUnique({ where: { email: normalizedEmail }, select: { id: true, email: true } });
    if (!target) throw new NotFoundException("No AnySkill account exists with that email. Ask the person to register first.");
    if (target.id === actorId) throw new ForbiddenException("You cannot assign staff access to yourself.");
    const existing = await this.prisma.staffMembership.findUnique({ where: { userId: target.id } });
    if (existing) throw new ConflictException("This user already has a staff membership. Update their existing membership instead.");
    const created = await this.prisma.$transaction(async (tx) => {
      const membership = await tx.staffMembership.create({ data: { userId: target.id, role, isActive: true }, select: { id: true, role: true, isActive: true, createdAt: true } });
      await tx.staffAuditLog.create({ data: { actorId, targetUserId: target.id, action: "STAFF_MEMBER_CREATED", metadata: { email: target.email, role } } });
      return membership;
    });
    return { ...created, user: target };
  }

  async updateStaffMember(actorId: string, targetUserId: string, input: StaffMemberUpdate) {
    if (input.role === undefined && input.isActive === undefined) {
      throw new BadRequestException("Choose a staff role or active status change.");
    }
    if (targetUserId === actorId && (input.isActive === false || (input.role && input.role !== StaffRole.SUPER_ADMIN))) {
      throw new ForbiddenException("You cannot remove or change your own Super Administrator access.");
    }
    if (input.role === StaffRole.SUPER_ADMIN) {
      throw new ForbiddenException("The Super Administrator role is reserved for the single bootstrap account.");
    }
    const existing = await this.prisma.staffMembership.findUnique({ where: { userId: targetUserId }, select: { id: true, role: true, isActive: true } });
    if (!existing) throw new NotFoundException("Staff membership not found.");
    if (existing.role === StaffRole.SUPER_ADMIN) throw new ForbiddenException("The Super Administrator membership cannot be changed here.");
    const updated = await this.prisma.$transaction(async (tx) => {
      const membership = await tx.staffMembership.update({
        where: { userId: targetUserId },
        data: { ...(input.role ? { role: input.role } : {}), ...(typeof input.isActive === "boolean" ? { isActive: input.isActive } : {}) },
        select: { id: true, role: true, isActive: true, createdAt: true },
      });
      await tx.staffAuditLog.create({ data: { actorId, targetUserId, action: "STAFF_MEMBER_UPDATED", metadata: { before: existing, after: { role: membership.role, isActive: membership.isActive } } } });
      return membership;
    });
    return { ...updated, user: await this.prisma.user.findUnique({ where: { id: targetUserId }, select: { id: true, email: true, createdAt: true } }) };
  }

  async listAdminAccounts() {
    const users = await this.prisma.user.findMany({
      where: { deletedAt: null },
      orderBy: { createdAt: "desc" },
      take: 500,
      select: {
        id: true, email: true, initialMode: true, seekerRoleStatus: true,
        providerRoleStatus: true, identityVerification: true,
        onboardingDraft: { select: { profile: true } },
        identityCases: { orderBy: { submittedAt: "desc" }, take: 1,
          select: { status: true, decisionReason: true, reviewedAt: true } },
        providerSkills: { orderBy: { category: "asc" },
          select: { id: true, category: true, status: true, decisionReason: true, submittedAt: true, reviewedAt: true } },
      },
    });
    return users.map((user) => {
      const modes: string[] = [];
      const profile = user.onboardingDraft?.profile && typeof user.onboardingDraft.profile === "object" && !Array.isArray(user.onboardingDraft.profile)
        ? user.onboardingDraft.profile as Record<string, unknown> : {};
      const requestedModes = Array.isArray(profile.marketplaceRoles)
        ? profile.marketplaceRoles
        : typeof profile.marketplaceRole === "string" ? [profile.marketplaceRole] : [];
      if (user.initialMode === RegistrationMode.SEEKER || requestedModes.includes("SEEKER")) modes.push("Seeker");
      if (user.initialMode === RegistrationMode.PROVIDER || requestedModes.includes("PROVIDER")) modes.push("Provider");
      const latestIdentity = user.identityCases[0] ?? null;
      return {
        id: user.id,
        email: user.email,
        mode: modes,
        seekerRoleStatus: user.seekerRoleStatus,
        providerRoleStatus: user.providerRoleStatus,
        identity: {
          status: user.identityVerification === IdentityVerificationStatus.FAILED ? "REJECTED" : user.identityVerification,
          reason: latestIdentity?.decisionReason ?? null,
          reviewedAt: latestIdentity?.reviewedAt ?? null,
        },
        skills: user.providerSkills.map((skill) => ({
          id: skill.id, name: skill.category, status: skill.status,
          reason: skill.decisionReason, submittedAt: skill.submittedAt, reviewedAt: skill.reviewedAt,
        })),
      };
    });
  }

  async listIdentityReviews() {
    const cases = await this.prisma.identityVerificationCase.findMany({
      where: { status: { in: [VerificationCaseStatus.SUBMITTED, VerificationCaseStatus.UNDER_REVIEW] } },
      orderBy: { submittedAt: "asc" },
      take: 200,
      select: {
        id: true, status: true, submittedAt: true,
        user: { select: { id: true, email: true, identityVerification: true } },
      },
    });
    return Promise.all(cases.map(async (item) => {
      const previews = await Promise.all(
        (["ID_DOCUMENT_FRONT", "ID_DOCUMENT_BACK", "ID_BOOK_PAGE_1", "ID_BOOK_PAGE_2", "ID_SELFIE"] as const)
          .map(async (purpose) => {
            try {
              const preview = await this.media.getIdentityPreviewUrl(item.user.id, purpose);
              return [purpose, preview?.url ?? null] as const;
            } catch {
              return [purpose, null] as const;
            }
          }),
      );
      return { ...item, documents: Object.fromEntries(previews) };
    }));
  }

  async decideIdentityVerification(reviewerId: string, caseId: string, decision: "APPROVED" | "REJECTED", reason: string) {
    const trimmedReason = reason.trim();
    if (decision === "REJECTED" && trimmedReason.length < 5) {
      throw new ConflictException("A rejection reason of at least 5 characters is required.");
    }
    const verificationCase = await this.prisma.identityVerificationCase.findUnique({
      where: { id: caseId },
      select: { id: true, userId: true, status: true },
    });
    if (!verificationCase) throw new NotFoundException("Identity verification case not found.");
    if (verificationCase.userId === reviewerId) throw new ForbiddenException("Reviewers cannot verify their own identity.");
    if (verificationCase.status !== VerificationCaseStatus.SUBMITTED && verificationCase.status !== VerificationCaseStatus.UNDER_REVIEW) {
      throw new ConflictException("This identity verification case has already been decided.");
    }
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      // Match the lock used by provider go-online and marketplace actions so
      // a concurrent approval/rejection cannot race the availability write.
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${verificationCase.userId}::uuid FOR UPDATE`;
      const changed = await tx.identityVerificationCase.updateMany({
        where: { id: caseId, status: { in: [VerificationCaseStatus.SUBMITTED, VerificationCaseStatus.UNDER_REVIEW] } },
        data: { status: decision === "APPROVED" ? VerificationCaseStatus.APPROVED : VerificationCaseStatus.REJECTED,
          reviewerId, reviewedAt: now, decisionReason: trimmedReason || null },
      });
      if (changed.count !== 1) throw new ConflictException("This identity verification case has already been decided.");
      const approvedSkills = await tx.providerSkill.findMany({
        where: { userId: verificationCase.userId, status: "APPROVED" },
        select: { category: true, isPaused: true },
        orderBy: { category: "asc" },
      });
      const activeApprovedSkills = approvedSkills.filter((skill) => !skill.isPaused);
      const user = await tx.user.findUniqueOrThrow({ where: { id: verificationCase.userId },
        select: { initialMode: true, onboardingApprovedAt: true, providerRoleStatus: true, seekerRoleStatus: true, activeMarketplaceMode: true } });
      const draft = await tx.onboardingDraft.findUnique({ where: { userId: verificationCase.userId }, select: { profile: true } });
      const profile = draft?.profile && typeof draft.profile === "object" && !Array.isArray(draft.profile)
        ? draft.profile as Record<string, unknown> : {};
      const requestedRoles = Array.isArray(profile.marketplaceRoles)
        ? profile.marketplaceRoles
        : typeof profile.marketplaceRole === "string" ? [profile.marketplaceRole] : [];
      const wantsProvider = user.initialMode === RegistrationMode.PROVIDER || requestedRoles.includes("PROVIDER");
      const wantsSeeker = user.initialMode === RegistrationMode.SEEKER || requestedRoles.includes("SEEKER");
      const identityStatus = decision === "APPROVED" ? IdentityVerificationStatus.VERIFIED : IdentityVerificationStatus.FAILED;
      const onboardingEligible = decision === "APPROVED" && (!wantsProvider || approvedSkills.length > 0);
      const providerActive = onboardingEligible && wantsProvider && activeApprovedSkills.length > 0 && user.providerRoleStatus !== MarketplaceRoleStatus.SUSPENDED;
      if (providerActive) {
        const fullName = [profile.firstName, profile.lastName].filter((value) => typeof value === "string" && value.trim()).join(" ");
        const publicName = [profile.businessName, fullName].find((value) => typeof value === "string" && value.trim()) as string | undefined;
        // Keep the matcher's profile skill index in sync with the authoritative
        // approved-skill records even when the user has not supplied a public name.
        // A missing display name must never make an otherwise approved Provider
        // invisible to matching.
        await tx.providerProfile.upsert({
          where: { userId: verificationCase.userId },
          create: {
            userId: verificationCase.userId,
            ...(publicName ? { publicName: publicName.trim() } : {}),
            skillCategories: activeApprovedSkills.map((item) => item.category),
            isAvailable: false,
          },
          update: {
            ...(publicName ? { publicName: publicName.trim() } : {}),
            skillCategories: activeApprovedSkills.map((item) => item.category),
          },
        });
      }
      if (!providerActive) {
        // Rejected/unqualified Providers must immediately disappear from public
        // discovery and stop sharing their last GPS position.
        await tx.providerProfile.updateMany({
          where: { userId: verificationCase.userId },
          data: { isAvailable: false, liveLatitude: null, liveLongitude: null, liveAccuracyM: null, liveLocationUpdatedAt: null },
        });
      }
      await tx.user.update({ where: { id: verificationCase.userId }, data: {
        identityVerification: identityStatus, identityVerifiedAt: decision === "APPROVED" ? now : null,
        onboardingApprovedAt: onboardingEligible ? user.onboardingApprovedAt ?? now : user.onboardingApprovedAt,
        seekerRoleStatus: user.seekerRoleStatus === MarketplaceRoleStatus.SUSPENDED
          ? MarketplaceRoleStatus.SUSPENDED
          : wantsSeeker && onboardingEligible ? MarketplaceRoleStatus.ACTIVE : user.seekerRoleStatus,
        providerRoleStatus: user.providerRoleStatus === MarketplaceRoleStatus.SUSPENDED
          ? MarketplaceRoleStatus.SUSPENDED
          : wantsProvider ? (providerActive ? MarketplaceRoleStatus.ACTIVE : MarketplaceRoleStatus.PENDING) : MarketplaceRoleStatus.NOT_REQUESTED,
        activeMarketplaceMode: user.activeMarketplaceMode === RegistrationMode.PROVIDER && !providerActive
          ? (user.seekerRoleStatus === MarketplaceRoleStatus.ACTIVE ? RegistrationMode.SEEKER : null)
          : providerActive && user.activeMarketplaceMode === null && (user.initialMode === RegistrationMode.PROVIDER || !wantsSeeker)
            ? RegistrationMode.PROVIDER
            : onboardingEligible && wantsSeeker && user.activeMarketplaceMode === null ? RegistrationMode.SEEKER : user.activeMarketplaceMode,
      } });
      await tx.staffAuditLog.create({ data: { actorId: reviewerId, targetUserId: verificationCase.userId,
        action: `IDENTITY_VERIFICATION_${decision}`, metadata: { caseId, reason: trimmedReason || null } } });
      await tx.appNotification.create({ data: { userId: verificationCase.userId,
        title: decision === "APPROVED" ? "Identity verified" : "Identity verification rejected",
        body: decision === "APPROVED" ? "Your identity has been verified." : trimmedReason,
        data: { type: "IDENTITY_VERIFICATION_DECISION", caseId, decision } } });
    });
    return { caseId, status: decision === "APPROVED" ? "VERIFIED" : "REJECTED", reason: trimmedReason || null };
  }

  async listSkillReviews() {
    const skills = await this.prisma.providerSkill.findMany({
      where: { status: "PENDING" },
      orderBy: { submittedAt: "asc" },
      take: 300,
      select: { id: true, category: true, details: true, status: true, submittedAt: true,
        user: { select: { id: true, email: true, identityVerification: true, initialMode: true, onboardingDraft: { select: { profile: true } } } } },
    });

    return Promise.all(skills.map(async (skill) => {
      const details = skill.details && typeof skill.details === "object" && !Array.isArray(skill.details)
        ? skill.details as Record<string, unknown>
        : {};
      const assetIds = new Set<string>();
      for (const qualification of Array.isArray(details.licencesQualifications) ? details.licencesQualifications : []) {
        if (qualification && typeof qualification === "object" &&
            typeof (qualification as Record<string, unknown>).attachmentUrl === "string") {
          assetIds.add(String((qualification as Record<string, unknown>).attachmentUrl));
        }
      }
      for (const work of Array.isArray(details.portfolio) ? details.portfolio : []) {
        if (work && typeof work === "object" && Array.isArray((work as Record<string, unknown>).imageUrls)) {
          for (const assetId of (work as Record<string, unknown>).imageUrls as unknown[]) {
            if (typeof assetId === "string") assetIds.add(assetId);
          }
        }
      }
      const providerEvidence = Object.fromEntries(await Promise.all([...assetIds].map(async (assetId) => {
        try {
          const preview = await this.media.getProviderEvidencePreviewUrl(skill.user.id, assetId);
          return [assetId, preview?.url ?? null] as const;
        } catch {
          return [assetId, null] as const;
        }
      })));
      const profile = skill.user.onboardingDraft?.profile && typeof skill.user.onboardingDraft.profile === "object" && !Array.isArray(skill.user.onboardingDraft.profile)
        ? skill.user.onboardingDraft.profile as Record<string, unknown> : {};
      const roles = Array.isArray(profile.marketplaceRoles) ? profile.marketplaceRoles : typeof profile.marketplaceRole === "string" ? [profile.marketplaceRole] : [];
      const providerRequested = skill.user.initialMode === RegistrationMode.PROVIDER || roles.includes("PROVIDER");
      const regulatoryReview = providerRequested
        ? getSkillRegulatoryReview(skill.category, skill.details)
        : { reviewRequired: false, authority: "", scopeNote: "", evidenceToCheck: [] };
      return { ...skill, regulatoryReview, providerEvidence };
    }));
  }

  async decideSkill(reviewerId: string, skillId: string, decision: "APPROVED" | "REJECTED", reason: string, regulatoryVerified = false) {
    const trimmedReason = reason.trim();
    if (decision === "REJECTED" && trimmedReason.length < 5) {
      throw new ConflictException("A rejection reason of at least 5 characters is required.");
    }
    const skill = await this.prisma.providerSkill.findUnique({ where: { id: skillId },
      select: { id: true, userId: true, category: true, details: true, status: true, user: { select: { identityVerification: true, initialMode: true, onboardingApprovedAt: true, providerRoleStatus: true, seekerRoleStatus: true, activeMarketplaceMode: true, onboardingDraft: { select: { profile: true } } } } } });
    if (!skill) throw new NotFoundException("Skill not found.");
    if (skill.userId === reviewerId) throw new ForbiddenException("Reviewers cannot approve their own skills.");
    if (skill.status !== "PENDING") throw new ConflictException("This skill has already been decided.");
    const skillProfile = skill.user.onboardingDraft?.profile && typeof skill.user.onboardingDraft.profile === "object" && !Array.isArray(skill.user.onboardingDraft.profile)
      ? skill.user.onboardingDraft.profile as Record<string, unknown> : {};
    const skillRoles = Array.isArray(skillProfile.marketplaceRoles) ? skillProfile.marketplaceRoles : typeof skillProfile.marketplaceRole === "string" ? [skillProfile.marketplaceRole] : [];
    const providerRequested = skill.user.initialMode === RegistrationMode.PROVIDER || skillRoles.includes("PROVIDER");
    const regulatoryReview = providerRequested
      ? getSkillRegulatoryReview(skill.category, skill.details)
      : { reviewRequired: false, authority: "", scopeNote: "", evidenceToCheck: [] };
    const skillDetails = skill.details && typeof skill.details === "object" && !Array.isArray(skill.details) ? skill.details as Record<string, unknown> : {};
    const today = new Date().toISOString().slice(0, 10);
    const hasExpiredEvidence = Array.isArray(skillDetails.licencesQualifications) && skillDetails.licencesQualifications.some((item) =>
      item && typeof item === "object"
      && String((item as Record<string, unknown>).name ?? "").trim().toLocaleLowerCase("en-ZA") !== "medical certificate"
      && typeof (item as Record<string, unknown>).expiryDate === "string"
      && String((item as Record<string, unknown>).expiryDate) < today);
    if (decision === "APPROVED" && regulatoryReview.reviewRequired && hasExpiredEvidence) {
      throw new ConflictException("This skill includes an expired licence or qualification. Request an updated document before approval.");
    }
    if (decision === "APPROVED" && regulatoryReview.reviewRequired && regulatoryVerified !== true) {
      throw new ConflictException("Confirm that the applicable regulatory registration, scope and supporting evidence have been checked before approving this skill.");
    }
    if (decision === "APPROVED" && regulatoryReview.reviewRequired) {
      const qualifications = Array.isArray(skillDetails.licencesQualifications)
        ? skillDetails.licencesQualifications.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)))
        : [];
      const isDrivingSkill = String(skill.category).trim().toLocaleLowerCase("en-ZA") === "driving";
      // Driving approval validates only the service's mandatory evidence. Optional
      // documents (notably the Medical Certificate) may be absent without blocking approval.
      const requiredDrivingEvidence = isDrivingSkill
        ? getRequiredDrivingEvidence(qualifications, skillDetails.drivingServiceType)
        : [];
      if (isDrivingSkill) {
        const missing = getMissingRequiredDrivingEvidence(qualifications, skillDetails.drivingServiceType);
        if (missing.length) {
          throw new ConflictException(`A valid uploaded ${missing[0]} document is required before approving this Driving skill.`);
        }
      }
      const attached = isDrivingSkill
        ? requiredDrivingEvidence
        : qualifications.filter((item) => typeof item.attachmentUrl === "string" && item.attachmentUrl.trim());
      const hasUnattachedQualification = qualifications.some((item) =>
        typeof item.name === "string"
        && item.name.trim().length > 0
        && !(typeof item.attachmentUrl === "string" && item.attachmentUrl.trim().length > 0));
      if (!isDrivingSkill && hasUnattachedQualification) {
        throw new ConflictException("Attach supporting documents for every licence or qualification listed before approving this regulated skill.");
      }
      const validAssets = new Set<string>();
      for (const item of attached) {
        const assetId = String(item.attachmentUrl ?? "").trim();
        try {
          const preview = await this.media.getProviderEvidencePreviewUrl(skill.userId, assetId);
          if (preview?.url) validAssets.add(assetId);
        } catch {
          // Treat an invalid or inaccessible attachment as unverified evidence.
        }
      }
      if (validAssets.size !== attached.length) {
        throw new ConflictException("One or more required regulatory documents are unavailable or do not belong to this Provider. Request valid uploaded evidence.");
      }
    }
    if (decision === "APPROVED" && skill.user.identityVerification !== IdentityVerificationStatus.VERIFIED) {
      throw new ConflictException("Identity must be verified before a skill can be approved.");
    }
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.providerSkill.updateMany({ where: { id: skillId, status: "PENDING" },
        data: { status: decision, reviewerId, reviewedAt: now, decisionReason: trimmedReason || null } });
      if (changed.count !== 1) throw new ConflictException("This skill has already been decided.");
      const approvedSkills = await tx.providerSkill.findMany({
        where: { userId: skill.userId, status: "APPROVED" },
        select: { category: true, isPaused: true },
        orderBy: { category: "asc" },
      });
      const activeApprovedSkills = approvedSkills.filter((item) => !item.isPaused);
      const draft = await tx.onboardingDraft.findUnique({ where: { userId: skill.userId }, select: { profile: true } });
      const profile = draft?.profile && typeof draft.profile === "object" && !Array.isArray(draft.profile)
        ? draft.profile as Record<string, unknown> : {};
      const requestedRoles = Array.isArray(profile.marketplaceRoles)
        ? profile.marketplaceRoles
        : typeof profile.marketplaceRole === "string" ? [profile.marketplaceRole] : [];
      const wantsProvider = skill.user.initialMode === RegistrationMode.PROVIDER || requestedRoles.includes("PROVIDER");
      const wantsSeeker = skill.user.initialMode === RegistrationMode.SEEKER || requestedRoles.includes("SEEKER");
      const onboardingEligible = skill.user.identityVerification === IdentityVerificationStatus.VERIFIED &&
        (!wantsProvider || approvedSkills.length > 0);
      const providerActive = onboardingEligible && wantsProvider &&
        activeApprovedSkills.length > 0 && skill.user.providerRoleStatus !== MarketplaceRoleStatus.SUSPENDED;
      if (providerActive) {
        const fullName = [profile.firstName, profile.lastName]
          .filter((value) => typeof value === "string" && value.trim()).join(" ");
        const publicName = [profile.businessName, fullName]
          .find((value) => typeof value === "string" && value.trim()) as string | undefined;
        // Matching reads skillCategories from ProviderProfile and separately
        // verifies ProviderSkill approval. Always synchronize both records;
        // publicName is presentation data, not an eligibility requirement.
        await tx.providerProfile.upsert({
          where: { userId: skill.userId },
          create: {
            userId: skill.userId,
            ...(publicName ? { publicName: publicName.trim() } : {}),
            skillCategories: activeApprovedSkills.map((item) => item.category),
            isAvailable: false,
          },
          update: {
            ...(publicName ? { publicName: publicName.trim() } : {}),
            skillCategories: activeApprovedSkills.map((item) => item.category),
          },
        });
      }
      if (!providerActive) {
        await tx.providerProfile.updateMany({
          where: { userId: skill.userId },
          data: { isAvailable: false, liveLatitude: null, liveLongitude: null, liveAccuracyM: null, liveLocationUpdatedAt: null },
        });
      }
      await tx.user.update({ where: { id: skill.userId }, data: {
        onboardingApprovedAt: onboardingEligible ? skill.user.onboardingApprovedAt ?? now : skill.user.onboardingApprovedAt,
        seekerRoleStatus: skill.user.seekerRoleStatus === MarketplaceRoleStatus.SUSPENDED
          ? MarketplaceRoleStatus.SUSPENDED
          : wantsSeeker && onboardingEligible ? MarketplaceRoleStatus.ACTIVE : skill.user.seekerRoleStatus,
        providerRoleStatus: skill.user.providerRoleStatus === MarketplaceRoleStatus.SUSPENDED
          ? MarketplaceRoleStatus.SUSPENDED
          : wantsProvider ? (providerActive ? MarketplaceRoleStatus.ACTIVE : MarketplaceRoleStatus.PENDING) : MarketplaceRoleStatus.NOT_REQUESTED,
        activeMarketplaceMode: skill.user.activeMarketplaceMode === RegistrationMode.PROVIDER && !providerActive
          ? (skill.user.seekerRoleStatus === MarketplaceRoleStatus.ACTIVE ? RegistrationMode.SEEKER : null)
          : providerActive && skill.user.activeMarketplaceMode === null && (skill.user.initialMode === RegistrationMode.PROVIDER || !wantsSeeker)
            ? RegistrationMode.PROVIDER
            : onboardingEligible && wantsSeeker && skill.user.activeMarketplaceMode === null ? RegistrationMode.SEEKER : skill.user.activeMarketplaceMode,
      } });
      await tx.staffAuditLog.create({ data: { actorId: reviewerId, targetUserId: skill.userId,
        action: `PROVIDER_SKILL_${decision}`, metadata: { skillId, reason: trimmedReason || null, regulatoryReviewRequired: regulatoryReview.reviewRequired, regulatoryVerified: regulatoryReview.reviewRequired ? regulatoryVerified : null } } });
      await tx.appNotification.create({ data: { userId: skill.userId,
        title: decision === "APPROVED" ? "Skill approved" : "Skill rejected",
        body: decision === "APPROVED" ? `Your skill "${skillId}" has been approved.` : trimmedReason,
        data: { type: "PROVIDER_SKILL_DECISION", skillId, decision } } });
    });
    return { skillId, status: decision, reason: trimmedReason || null, regulatoryVerified: regulatoryReview.reviewRequired ? regulatoryVerified : null };
  }

  async getAdminDashboardMetrics() {
    const now = new Date();
    const [
      activeProviders, activeSeekers, jobsInProgress, completedJobs, scheduledJobs, pendingJobs,
      pendingApplications, applicationsUnderReview, assessmentsPending, estimatesPending,
      completionPending, openDisputes, completedPaymentPending, successfulPayFastPayments,
      simulatedPayments, pendingProviderPayouts, completedJobValue, jobsAwaitingRatings,
    ] = await Promise.all([
      this.prisma.user.count({ where: { providerRoleStatus: MarketplaceRoleStatus.ACTIVE, identityVerification: "VERIFIED", deletedAt: null } }),
      this.prisma.user.count({ where: { seekerRoleStatus: MarketplaceRoleStatus.ACTIVE, deletedAt: null } }),
      this.prisma.jobEngagement.count({ where: { status: "IN_PROGRESS" } }),
      this.prisma.jobEngagement.count({ where: { status: "COMPLETED" } }),
      this.prisma.jobEngagement.count({ where: { status: "ESTIMATE_APPROVED", request: { preferredStartAt: { gt: now } } } }),
      this.prisma.serviceRequest.count({ where: { status: "OPEN" } }),
      this.prisma.providerRoleApplication.count({ where: { status: ProviderApplicationStatus.PENDING } }),
      this.prisma.providerRoleApplication.count({ where: { status: ProviderApplicationStatus.UNDER_REVIEW } }),
      this.prisma.jobEngagement.count({ where: { status: "ASSESSMENT_PENDING" } }),
      this.prisma.jobEngagement.count({ where: { status: "ESTIMATE_SUBMITTED" } }),
      this.prisma.jobEngagement.count({ where: { status: "COMPLETION_PENDING" } }),
      this.prisma.jobEngagement.count({ where: { status: "DISPUTED" } }),
      this.prisma.jobEngagement.count({ where: { status: "COMPLETED", paymentStatus: { in: ["UNPAID", "PAYFAST_PENDING"] } } }),
      this.prisma.jobEngagement.count({ where: { status: "COMPLETED", paymentStatus: "PAYFAST_PAID" } }),
      this.prisma.jobEngagement.count({ where: { paymentStatus: "SIMULATED_PAID" } }),
      this.prisma.jobEngagement.count({ where: { providerPayoutStatus: "PENDING" } }),
      this.prisma.jobEngagement.aggregate({ where: { status: "COMPLETED" }, _sum: { finalAmountDue: true } }),
      this.prisma.jobEngagement.count({ where: { status: "COMPLETED", paymentStatus: { in: ["PAYFAST_PAID", "SIMULATED_PAID"] }, OR: [{ review: null }, { seekerReview: null }] } }),
    ]);
    return {
      activeProviders, activeSeekers, jobsInProgress, completedJobs, scheduledJobs, pendingJobs,
      pendingApplications, applicationsUnderReview, assessmentsPending, estimatesPending,
      completionPending, openDisputes, completedPaymentPending, successfulPayFastPayments,
      simulatedPayments, pendingProviderPayouts,
      completedJobValue: Number(completedJobValue._sum.finalAmountDue ?? 0),
      jobsAwaitingRatings, generatedAt: now.toISOString(),
    };
  }

  async listAdminJobs() {
    const jobs = await this.prisma.jobEngagement.findMany({
      orderBy: { updatedAt: "desc" },
      take: 250,
      select: {
        id: true, status: true, createdAt: true, updatedAt: true,
        providerArrivedAt: true, assessmentCompletedAt: true, estimateSubmittedAt: true, estimateDecidedAt: true,
        finalApprovedAt: true, workStartedAt: true, workEndedAt: true,
        finalAmountDue: true, paymentStatus: true, providerPayoutStatus: true,
        request: { select: { id: true, title: true, skillCategory: true, status: true, createdAt: true, preferredStartAt: true, seeker: { select: { id: true, email: true } } } },
        response: { select: { provider: { select: { id: true, email: true } } } },
        financialTransactions: { select: { transactionType: true, status: true, amount: true, currency: true, mode: true, completedAt: true } },
        review: { select: { skillRating: true, platformRating: true, createdAt: true } },
        seekerReview: { select: { rating: true, createdAt: true } },
        disputes: { where: { status: { in: ["OPEN", "UNDER_REVIEW"] } }, select: { id: true, status: true, createdAt: true } },
      },
    });
    return jobs.map((job) => ({
      ...job,
      seeker: job.request.seeker,
      provider: job.response.provider,
      request: { id: job.request.id, title: job.request.title, skillCategory: job.request.skillCategory, status: job.request.status, createdAt: job.request.createdAt, preferredStartAt: job.request.preferredStartAt },
      finalAmountDue: job.finalAmountDue?.toString() ?? null,
      financialTransactions: job.financialTransactions.map((transaction) => ({
        ...transaction, amount: transaction.amount.toString(),
      })),
    }));
  }



  async listAdminPlatformData(section: string) {
    const take = 250;
    switch (section) {
      case "providers":
        return this.prisma.user.findMany({
          where: { deletedAt: null, providerRoleStatus: { not: MarketplaceRoleStatus.NOT_REQUESTED } },
          orderBy: { createdAt: "desc" }, take,
          select: {
            id: true, email: true, phone: true, createdAt: true, identityVerification: true,
            providerRoleStatus: true, seekerRoleStatus: true,
            providerProfile: { select: { publicName: true, hourlyRate: true, skillCategories: true, serviceAreas: true, maxTravelDistanceKm: true, isAvailable: true } },
            providerSkills: { select: { id: true, category: true, status: true, isPaused: true, hourlyRate: true, submittedAt: true, reviewedAt: true } },
            _count: { select: { providerReviewsReceived: true } },
          },
        }).then(rows => rows.map(row => ({
          ...row,
          providerProfile: row.providerProfile ? { ...row.providerProfile, hourlyRate: row.providerProfile.hourlyRate?.toString() ?? null } : null,
          providerSkills: row.providerSkills.map(skill => ({ ...skill, hourlyRate: skill.hourlyRate?.toString() ?? null })),
        })));
      case "seekers":
        return this.prisma.user.findMany({
          where: { deletedAt: null, seekerRoleStatus: { not: MarketplaceRoleStatus.NOT_REQUESTED } },
          orderBy: { createdAt: "desc" }, take,
          select: {
            id: true, email: true, phone: true, createdAt: true, identityVerification: true,
            seekerRoleStatus: true, providerRoleStatus: true,
            _count: { select: { serviceRequests: true, seekerReviewsReceived: true } },
          },
        });
      case "requests":
        return this.prisma.serviceRequest.findMany({
          orderBy: { createdAt: "desc" }, take,
          select: {
            id: true, title: true, skillCategory: true, description: true, status: true,
            location: true, searchRadiusKm: true, deliveryMode: true, preferredStartAt: true,
            matchingWave: true, matchingNextAt: true, matchingExhaustedAt: true, createdAt: true, updatedAt: true,
            seeker: { select: { id: true, email: true } },
            matches: { select: { id: true, providerId: true, score: true, wave: true, status: true, notifiedAt: true } },
            providerResponses: { select: { id: true, status: true, createdAt: true, provider: { select: { id: true, email: true } } } },
            jobEngagement: { select: { id: true, status: true, finalAmountDue: true, paymentStatus: true, providerPayoutStatus: true } },
          },
        }).then(rows => rows.map(row => ({
          ...row,
          jobEngagement: row.jobEngagement ? { ...row.jobEngagement, finalAmountDue: row.jobEngagement.finalAmountDue?.toString() ?? null } : null,
        })));
      case "transactions":
        return this.prisma.jobFinancialTransaction.findMany({
          orderBy: { createdAt: "desc" }, take,
          select: {
            id: true, transactionType: true, mode: true, status: true, amount: true, currency: true,
            externalProvider: true, externalReference: true, initiatedAt: true, completedAt: true, failedAt: true, failureReason: true,
            engagement: { select: { id: true, status: true, request: { select: { title: true, skillCategory: true, seeker: { select: { email: true } } } }, response: { select: { provider: { select: { email: true } } } } } },
          },
        }).then(rows => rows.map(row => ({ ...row, amount: row.amount.toString() })));
      case "payouts":
        return this.prisma.jobEngagement.findMany({
          where: { providerPayoutStatus: { not: "NOT_SENT" } },
          orderBy: { updatedAt: "desc" }, take,
          select: {
            id: true, status: true, finalAmountDue: true, paymentStatus: true, providerPayoutStatus: true,
            providerPayoutSimulatedAt: true, updatedAt: true,
            request: { select: { title: true, skillCategory: true, seeker: { select: { email: true } } } },
            response: { select: { provider: { select: { email: true } } } },
            financialTransactions: { select: { transactionType: true, status: true, amount: true, currency: true, mode: true } },
          },
        }).then(rows => rows.map(row => ({ ...row, finalAmountDue: row.finalAmountDue?.toString() ?? null, financialTransactions: row.financialTransactions.map(tx => ({ ...tx, amount: tx.amount.toString() })) })));
      case "notifications":
        return this.prisma.appNotification.findMany({
          orderBy: { createdAt: "desc" }, take,
          select: {
            id: true, title: true, body: true, data: true, deliveryStatus: true, attempts: true,
            readAt: true, sentAt: true, createdAt: true,
            user: { select: { id: true, email: true } },
            deviceDeliveries: { select: { status: true, attempts: true, acceptedAt: true, receiptCheckedAt: true, lastError: true, updatedAt: true } },
          },
        });
      case "audit":
        return this.prisma.staffAuditLog.findMany({
          orderBy: { createdAt: "desc" }, take,
          select: {
            id: true, action: true, metadata: true, createdAt: true,
            actor: { select: { id: true, email: true } },
            targetUser: { select: { id: true, email: true } },
          },
        });
      case "reviews": {
        const [providerReviews, seekerReviews] = await Promise.all([
          this.prisma.providerReview.findMany({
            orderBy: { createdAt: "desc" }, take,
            select: { id: true, skillCategory: true, skillRating: true, platformRating: true, comment: true, createdAt: true, seeker: { select: { email: true } }, provider: { select: { email: true } }, engagement: { select: { id: true, status: true, request: { select: { title: true } } } } },
          }),
          this.prisma.seekerReview.findMany({
            orderBy: { createdAt: "desc" }, take,
            select: { id: true, rating: true, comment: true, createdAt: true, seeker: { select: { email: true } }, provider: { select: { email: true } }, engagement: { select: { id: true, status: true, request: { select: { title: true } } } } },
          }),
        ]);
        return [
          ...providerReviews.map(review => ({ ...review, reviewType: "PROVIDER_REVIEW" })),
          ...seekerReviews.map(review => ({ ...review, reviewType: "SEEKER_REVIEW" })),
        ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, take);
      }
      case "media":
        return this.prisma.mediaAsset.findMany({
          orderBy: { createdAt: "desc" }, take,
          select: { id: true, originalName: true, contentType: true, sizeBytes: true, purpose: true, status: true, expiresAt: true, uploadedAt: true, createdAt: true, user: { select: { id: true, email: true } } },
        });
      default:
        throw new NotFoundException("This platform data section is not available.");
    }
  }

}
