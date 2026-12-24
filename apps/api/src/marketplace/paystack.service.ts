import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { PrismaService } from "../database/prisma.service";
import { ProviderPayoutService } from "./provider-payout.service";

type PaystackResponse<T> = { status: boolean; message?: string; data: T };
type PaystackTransaction = {
  id: number;
  status: string;
  reference: string;
  amount: number;
  currency: string;
  customer?: { email?: string };
  authorization?: {
    authorization_code?: string;
    reusable?: boolean;
    signature?: string;
    card_type?: string;
    brand?: string;
    last4?: string;
    exp_month?: string;
    exp_year?: string;
  };
};

@Injectable()
export class PaystackService {
  constructor(private readonly prisma: PrismaService, private readonly payouts: ProviderPayoutService) {}

  private config() {
    const mode = (process.env.PAYSTACK_MODE ?? "test").trim().toLowerCase();
    const secretKey = process.env.PAYSTACK_SECRET_KEY?.trim();
    const publicKey = process.env.PAYSTACK_PUBLIC_KEY?.trim();
    const publicApiUrl = process.env.PAYSTACK_PUBLIC_API_URL?.trim().replace(/\/$/, "");
    if (mode !== "test" || !secretKey?.startsWith("sk_test_")) {
      throw new ServiceUnavailableException("AnySkill payments are restricted to Paystack Test Mode. Configure PAYSTACK_MODE=test and a Paystack sk_test_ key.");
    }
    if (!publicApiUrl || !/^https:\/\//i.test(publicApiUrl)) {
      throw new ServiceUnavailableException("PAYSTACK_PUBLIC_API_URL must be the HTTPS base URL of the AnySkill API.");
    }
    return { secretKey, publicKey, publicApiUrl, apiUrl: "https://api.paystack.co" };
  }

  private tokenKey(): Buffer {
    const secret = process.env.PAYSTACK_TOKEN_ENCRYPTION_KEY?.trim();
    if (!secret || secret.length < 32) {
      throw new ServiceUnavailableException("PAYSTACK_TOKEN_ENCRYPTION_KEY must contain at least 32 characters before saved-card payments can be enabled.");
    }
    return createHash("sha256").update(secret, "utf8").digest();
  }

  private encryptToken(token: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.tokenKey(), iv);
    const encrypted = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
    return {
      encryptedToken: encrypted.toString("base64"),
      tokenIv: iv.toString("hex"),
      tokenAuthTag: cipher.getAuthTag().toString("hex"),
    };
  }

  private decryptToken(record: { encryptedToken: string; tokenIv: string; tokenAuthTag: string }): string {
    const decipher = createDecipheriv("aes-256-gcm", this.tokenKey(), Buffer.from(record.tokenIv, "hex"));
    decipher.setAuthTag(Buffer.from(record.tokenAuthTag, "hex"));
    return Buffer.concat([
      decipher.update(Buffer.from(record.encryptedToken, "base64")),
      decipher.final(),
    ]).toString("utf8");
  }

  private async request<T>(path: string, body?: Record<string, unknown>): Promise<T> {
    const config = this.config();
    const response = await fetch(`${config.apiUrl}${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        authorization: `Bearer ${config.secretKey}`,
        "content-type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    if (!response) throw new ServiceUnavailableException("Paystack could not be reached. Payment status has not been assumed.");
    const payload = await response.json().catch(() => ({})) as PaystackResponse<T>;
    if (!response.ok || payload.status !== true || payload.data === undefined) {
      throw new BadGatewayException(payload.message ?? "Paystack could not complete the payment request.");
    }
    return payload.data;
  }

  private async verifyTransaction(reference: string): Promise<PaystackTransaction> {
    const data = await this.request<PaystackTransaction>(`/transaction/verify/${encodeURIComponent(reference)}`);
    if (data.reference !== reference) throw new ForbiddenException("Paystack transaction reference did not match AnySkill's payment record.");
    return data;
  }

  private async createOrRecoverRefund(reference: string, transactionReference: string, amountCents: number, currency: string) {
    try {
      return await this.request<{ id: number; status?: string; reference?: string }>("/refund", {
        transaction: transactionReference, amount: amountCents, currency, reference,
        customer_note: "AnySkill saved-card verification refund",
        merchant_note: "Automatic refund of the R1.00 AnySkill card verification charge",
      });
    } catch (error) {
      // Paystack rejects a duplicate custom refund reference with HTTP 409.
      // Recover the existing refund instead of issuing another refund or
      // treating an ambiguous timeout as a completed refund.
      try {
        const result = await this.request<Array<{ id: number; status?: string; reference?: string }>>(`/refund?reference=${encodeURIComponent(reference)}`);
        const existing = Array.isArray(result) ? result.find((item) => item.reference?.toLowerCase() === reference.toLowerCase()) : undefined;
        if (existing) return existing;
      } catch {
        // Keep the original error so Paystack retries the webhook.
      }
      throw error;
    }
  }

  private async initializeTransaction(input: {
    email: string; amountCents: number; reference: string; callbackUrl: string; metadata: Record<string, unknown>;
    channels?: Array<"card" | "bank" | "ussd" | "mobile_money" | "bank_transfer" | "eft">;
  }) {
    const data = await this.request<{ authorization_url: string; access_code: string; reference: string }>("/transaction/initialize", {
      email: input.email,
      amount: input.amountCents,
      currency: "ZAR",
      reference: input.reference,
      callback_url: input.callbackUrl,
      metadata: input.metadata,
      ...(input.channels ? { channels: input.channels } : {}),
    });
    if (data.reference !== input.reference || !/^https:\/\/checkout\.paystack\.com\//i.test(data.authorization_url)) {
      throw new BadGatewayException("Paystack returned an invalid secure checkout session.");
    }
    return data;
  }

  private newReference(prefix: string) {
    return `AS-${prefix}-${randomBytes(18).toString("hex")}`;
  }

  private async getPayableJob(seekerId: string, requestId: string) {
    const job = await this.prisma.jobEngagement.findUnique({
      where: { requestId },
      include: { request: { include: { seeker: { select: { email: true } } } } },
    });
    if (!job) throw new NotFoundException("Selected job not found.");
    if (job.seekerId !== seekerId) throw new ForbiddenException("Only the Customer assigned to this job can pay.");
    if (job.status !== "COMPLETED" || job.finalAmountDue === null) {
      throw new ConflictException("The Service Provider's completion must be approved before payment.");
    }
    if (!job.providerId) throw new ConflictException("This completed job has no assigned Service Provider and cannot be paid.");
    if (job.paymentStatus !== "UNPAID" && job.paymentStatus !== "PAYSTACK_PENDING") {
      throw new ConflictException("This job already has a payment recorded or is being processed.");
    }
    return job;
  }

  async createJobCheckout(seekerId: string, requestId: string, saveCard: boolean) {
    const config = this.config();
    if (saveCard) {
      throw new BadRequestException("Register a Paystack card from your Profile to enable future saved-card payments.");
    }
    const job = await this.getPayableJob(seekerId, requestId);
    const existing = await this.prisma.paystackCheckout.findFirst({
      where: { engagementId: job.id, status: "PENDING" },
      orderBy: { createdAt: "desc" },
    });
    if (existing) {
      if (!existing.authorizationUrl) {
        throw new ConflictException("A saved-card charge is already being processed. Wait for its verified result before starting another payment.");
      }
      return { checkoutUrl: existing.authorizationUrl, reference: existing.reference, amount: existing.amount.toFixed(2), saveCard: false, mode: "PAYSTACK_TEST" };
    }
    if (job.paymentStatus !== "UNPAID") {
      throw new ConflictException("A payment session is already being processed. Refresh payment status before starting another checkout.");
    }
    const reference = this.newReference("JOB");
    const amount = job.finalAmountDue!;
    const email = job.request.seeker?.email;
    if (!email) throw new BadRequestException("A verified account email is required to start payment.");
    const initialized = await this.initializeTransaction({
      email, amountCents: Math.round(Number(amount) * 100), reference,
      callbackUrl: `${config.publicApiUrl}/api/v1/marketplace/payments/paystack/callback`,
      metadata: { purpose: "JOB_PAYMENT", engagementId: job.id, seekerId, saveCard },
    });
    const checkout = await this.prisma.$transaction(async (tx) => {
      const created = await tx.paystackCheckout.create({
        data: { userId: seekerId, engagementId: job.id, reference, authorizationUrl: initialized.authorization_url, mode: "TEST", amount, currency: "ZAR", status: "PENDING", saveCard },
      });
      const reserved = await tx.jobEngagement.updateMany({
        where: { id: job.id, status: "COMPLETED", paymentStatus: "UNPAID", finalAmountDue: amount },
        data: { paymentStatus: "PAYSTACK_PENDING" },
      });
      if (reserved.count !== 1) throw new ConflictException("Another payment session has already started. Refresh payment status before trying again.");
      return created;
    });
    return { checkoutUrl: checkout.authorizationUrl, reference: checkout.reference, amount: checkout.amount.toFixed(2), saveCard, mode: "PAYSTACK_TEST" };
  }

  async createSavedCardSetup(userId: string) {
    const config = this.config();
    this.tokenKey();
    if (!config.publicKey?.startsWith("pk_test_")) {
      throw new ServiceUnavailableException("PAYSTACK_PUBLIC_KEY must be configured with the Paystack Test Mode public key before native card registration can be used.");
    }
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true, emailVerifiedAt: true } });
    if (!user?.email || !user.emailVerifiedAt) throw new BadRequestException("Verify your AnySkill email address before registering a card.");
    const existing = await this.prisma.paystackCardSetup.findFirst({
      where: { userId, status: "PENDING" },
      orderBy: { createdAt: "desc" },
    });
    if (existing) {
      // Never blindly reopen a previously issued checkout URL. Paystack may have
      // already completed or expired that session while its webhook was delayed.
      const verified = await this.verifyTransaction(existing.reference);
      if (verified.status === "success") {
        await this.completeCardSetup(existing, verified);
        const saved = await this.prisma.savedPaymentMethod.findFirst({
          where: { userId, provider: "PAYSTACK", status: "ACTIVE" },
          select: { id: true },
        });
        if (saved) throw new ConflictException("Your Paystack card is already saved. Refresh Payment methods.");
      } else if (verified.status === "failed" || verified.status === "abandoned") {
        await this.prisma.paystackCardSetup.updateMany({
          where: { id: existing.id, status: "PENDING" },
          data: { status: "FAILED", failedAt: new Date(), failureReason: "The previous Paystack card verification session failed or expired." },
        });
      } else {
        throw new ConflictException("Your previous card verification is still processing. Please wait for Paystack to confirm its result before starting another session.");
      }
    }
    const reference = this.newReference("CARD");
    const setup = await this.prisma.paystackCardSetup.create({
      data: { userId, reference, status: "PENDING", consentAt: new Date(), consentVersion: "ANY_SKILL_CARD_ON_FILE_V2" },
    });
    try {
      const initialized = await this.initializeTransaction({
        email: user.email, amountCents: 100, reference,
        callbackUrl: `${config.publicApiUrl}/api/v1/marketplace/payments/paystack/callback`,
        metadata: { purpose: "CARD_VERIFICATION", cardSetupId: setup.id, userId },
        channels: ["card"],
      });
      await this.prisma.paystackCardSetup.update({ where: { id: setup.id }, data: { authorizationUrl: initialized.authorization_url } });
      return {
        checkoutUrl: initialized.authorization_url,
        accessCode: initialized.access_code,
        publicKey: config.publicKey,
        reference,
        amount: "1.00",
        mode: "PAYSTACK_TEST",
        refund: "AUTOMATIC",
      };
    } catch (error) {
      await this.prisma.paystackCardSetup.update({ where: { id: setup.id }, data: { status: "FAILED", failureReason: "Could not initialize Paystack card verification." } });
      throw error;
    }
  }

  async verifyCardSetup(userId: string, reference: string) {
    const setup = await this.prisma.paystackCardSetup.findUnique({ where: { reference } });
    if (!setup || setup.userId !== userId) throw new NotFoundException("Card verification session not found.");
    if (setup.status !== "PENDING" && setup.status !== "FAILED") return this.getCardVerificationStatus(userId);
    const transaction = await this.verifyTransaction(reference);
    if (transaction.status === "success") {
      await this.completeCardSetup(setup, transaction);
    } else if (transaction.status === "failed" || transaction.status === "abandoned") {
      await this.prisma.paystackCardSetup.updateMany({
        where: { id: setup.id, status: "PENDING" },
        data: { status: "FAILED", failedAt: new Date(), failureReason: "Paystack did not complete the card verification charge." },
      });
    }
    return this.getCardVerificationStatus(userId);
  }

  async getCardVerificationStatus(userId: string) {
    const setup = await this.prisma.paystackCardSetup.findFirst({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: { status: true, refundStatus: true, refundProcessedAt: true, createdAt: true },
    });
    if (!setup) return null;
    return {
      status: setup.status,
      refundStatus: setup.refundStatus,
      refundProcessedAt: setup.refundProcessedAt,
      createdAt: setup.createdAt,
    };
  }

  async listSavedPaymentMethods(userId: string) {
    return this.prisma.savedPaymentMethod.findMany({
      where: { userId, provider: "PAYSTACK", status: "ACTIVE" },
      select: { id: true, provider: true, cardBrand: true, lastFour: true, status: true, isDefault: true, createdAt: true },
      orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
    });
  }

  async setDefaultSavedPaymentMethod(userId: string, methodId: string) {
    const method = await this.prisma.savedPaymentMethod.findFirst({
      where: { id: methodId, userId, provider: "PAYSTACK", status: "ACTIVE" }, select: { id: true },
    });
    if (!method) throw new NotFoundException("Saved card not found. Choose an active Paystack card.");
    await this.prisma.$transaction(async (tx) => {
      await tx.savedPaymentMethod.updateMany({ where: { userId, provider: "PAYSTACK", status: "ACTIVE" }, data: { isDefault: false } });
      await tx.savedPaymentMethod.update({ where: { id: method.id }, data: { isDefault: true } });
    });
    return { success: true, paymentMethods: await this.listSavedPaymentMethods(userId) };
  }

  async removeSavedPaymentMethod(userId: string, methodId: string) {
    const method = await this.prisma.savedPaymentMethod.findFirst({
      where: { id: methodId, userId, provider: "PAYSTACK", status: "ACTIVE" },
    });
    if (!method) throw new NotFoundException("Saved Paystack card not found.");
    await this.prisma.savedPaymentMethod.update({
      where: { id: method.id }, data: { status: "REVOKED", isDefault: false },
    });
    return { success: true };
  }

  async chargeDefaultSavedCard(seekerId: string, requestId: string) {
    const methods = await this.prisma.savedPaymentMethod.findMany({
      where: { userId: seekerId, provider: "PAYSTACK", status: "ACTIVE" },
      orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
    });
    const method = methods.find((item) => item.isDefault) ?? (methods.length === 1 ? methods[0] : null);
    if (!method) return {
      success: false,
      status: methods.length === 0 ? "PAYMENT_METHOD_REQUIRED" : "PAYMENT_METHOD_SELECTION_REQUIRED",
      message: methods.length === 0 ? "Add a saved Paystack card to your profile to complete payment." : "Choose a default Paystack card in your profile before approving payment.",
    };
    return this.chargeSavedCard(seekerId, requestId, method.id);
  }

  async chargeSavedCard(seekerId: string, requestId: string, paymentMethodId: string) {
    const config = this.config();
    const job = await this.getPayableJob(seekerId, requestId);
    if (job.paymentStatus === "PAYSTACK_PENDING") throw new ConflictException("A Paystack payment is already pending. Wait for its confirmation before trying again.");
    const method = await this.prisma.savedPaymentMethod.findFirst({
      where: { id: paymentMethodId, userId: seekerId, provider: "PAYSTACK", status: "ACTIVE" },
    });
    if (!method) throw new NotFoundException("Saved Paystack card not found.");
    const authorizationCode = this.decryptToken(method);
    const reference = this.newReference("JOB");
    const amount = job.finalAmountDue!;
    const email = method.customerEmail;
    if (!email) throw new ConflictException("This saved card has no verified Paystack customer email. Register it again.");
    const checkout = await this.prisma.$transaction(async (tx) => {
      const created = await tx.paystackCheckout.create({
        data: { userId: seekerId, engagementId: job.id, reference, authorizationUrl: "", mode: "TEST", amount, currency: "ZAR", status: "PENDING", saveCard: false },
      });
      const reserved = await tx.jobEngagement.updateMany({
        where: { id: job.id, status: "COMPLETED", paymentStatus: "UNPAID", finalAmountDue: amount },
        data: { paymentStatus: "PAYSTACK_PENDING" },
      });
      if (reserved.count !== 1) throw new ConflictException("Another payment session has already started.");
      return created;
    });
    try {
      const charge = await this.request<PaystackTransaction>("/transaction/charge_authorization", {
        authorization_code: authorizationCode, email, amount: Math.round(Number(amount) * 100), currency: "ZAR", reference,
        metadata: { purpose: "JOB_PAYMENT", engagementId: job.id, seekerId, savedPaymentMethodId: method.id },
      });
      if (charge.reference !== reference) throw new ForbiddenException("Paystack returned a different reference for the saved-card charge.");
      if (charge.status === "success") {
        const verified = await this.verifyTransaction(reference);
        await this.completeJobPayment(checkout, verified);
        return { success: true, status: "COMPLETE", reference, amount: amount.toFixed(2), mode: "PAYSTACK_TEST" };
      }
      if (charge.status === "failed" || charge.status === "abandoned") {
        throw new BadGatewayException("Paystack declined the saved-card payment. No successful payment has been recorded.");
      }
    } catch (error) {
      // An ambiguous transport response must remain pending to avoid duplicate charges.
      if (error instanceof ServiceUnavailableException || error instanceof BadGatewayException) {
        // A timeout or provider-side error can happen after a charge was accepted.
        // Verify before deciding whether to release the reservation.
        try {
          const verified = await this.verifyTransaction(reference);
          if (verified.status === "success") {
            await this.completeJobPayment(checkout, verified);
            return { success: true, status: "COMPLETE", reference, amount: amount.toFixed(2), mode: "PAYSTACK_TEST" };
          }
          if (verified.status !== "failed" && verified.status !== "abandoned") {
            return { success: true, status: "PENDING_CONFIRMATION", reference, amount: amount.toFixed(2), mode: "PAYSTACK_TEST" };
          }
        } catch {
          return { success: true, status: "PENDING_CONFIRMATION", reference, amount: amount.toFixed(2), mode: "PAYSTACK_TEST" };
        }
      }
      await this.releaseFailedCheckout(checkout.id, job.id, "Paystack rejected the saved-card charge.");
      throw error;
    }
    return { success: true, status: "PENDING_CONFIRMATION", reference, amount: amount.toFixed(2), mode: "PAYSTACK_TEST" };
  }

  private async releaseFailedCheckout(checkoutId: string, engagementId: string, reason: string) {
    await this.prisma.$transaction(async (tx) => {
      const failedAt = new Date();
      const claimed = await tx.paystackCheckout.updateMany({
        where: { id: checkoutId, status: "PENDING" }, data: { status: "FAILED", failedAt, failureReason: reason },
      });
      if (claimed.count) {
        await tx.jobEngagement.updateMany({ where: { id: engagementId, paymentStatus: "PAYSTACK_PENDING" }, data: { paymentStatus: "UNPAID" } });
        await tx.jobFinancialTransaction.updateMany({
          where: { engagementId, transactionType: "SEEKER_PAYMENT", status: "PENDING" },
          data: { mode: "PAYSTACK_TEST", status: "FAILED", externalProvider: "PAYSTACK", failedAt, failureReason: reason },
        });
      }
    });
  }

  private async completeJobPayment(checkout: {
    id: string; userId: string; engagementId: string; reference: string; amount: { toString(): string }; createdAt: Date;
  }, transaction: PaystackTransaction) {
    if (transaction.status !== "success" || transaction.currency !== "ZAR"
      || transaction.amount !== Math.round(Number(checkout.amount) * 100)) {
      throw new BadRequestException("Verified Paystack payment amount, currency or status does not match AnySkill's checkout.");
    }
    const completedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.paystackCheckout.updateMany({
        where: { id: checkout.id, status: "PENDING" },
        data: { status: "COMPLETE", externalPaymentId: String(transaction.id), completedAt },
      });
      if (!claimed.count) return;
      const job = await tx.jobEngagement.findUnique({ where: { id: checkout.engagementId } });
      if (!job || job.seekerId !== checkout.userId || job.status !== "COMPLETED"
        || job.paymentStatus !== "PAYSTACK_PENDING" || !job.finalAmountDue
        || !job.finalAmountDue.equals(checkout.amount.toString())) {
        throw new ConflictException("The approved job amount or payment state changed; Paystack confirmation needs reconciliation.");
      }
      const providerPayoutAmount = job.finalAmountDue.mul("0.90").toDecimalPlaces(2);
      const platformCommissionAmount = job.finalAmountDue.minus(providerPayoutAmount).toDecimalPlaces(2);
      const paid = await tx.jobEngagement.updateMany({
        where: { id: job.id, seekerId: checkout.userId, status: "COMPLETED", paymentStatus: "PAYSTACK_PENDING", finalAmountDue: job.finalAmountDue },
        data: { paymentStatus: "PAYSTACK_PAID", providerPayoutStatus: "WALLET_CREDITED", paymentSimulatedAt: null, providerPayoutSimulatedAt: null },
      });
      if (!paid.count) throw new ConflictException("Job payment state changed during Paystack confirmation.");
      const common = { mode: "PAYSTACK_TEST", status: "COMPLETED", currency: "ZAR", externalProvider: "PAYSTACK", externalReference: String(transaction.id), completedAt, failedAt: null, failureReason: null };
      await tx.jobFinancialTransaction.upsert({
        where: { engagementId_transactionType: { engagementId: job.id, transactionType: "SEEKER_PAYMENT" } },
        create: { engagementId: job.id, transactionType: "SEEKER_PAYMENT", amount: checkout.amount as never, idempotencyKey: `${job.id}:SEEKER_PAYMENT`, initiatedAt: checkout.createdAt, ...common },
        update: { amount: checkout.amount as never, ...common },
      });
      const wallet = await tx.providerWallet.upsert({
        where: { providerId: job.providerId! },
        create: { providerId: job.providerId!, currency: "ZAR", availableBalance: providerPayoutAmount },
        update: { availableBalance: { increment: providerPayoutAmount } },
      });
      const walletIdempotencyKey = `job-earning:${job.id}`;
      await tx.providerWalletTransaction.create({
        data: {
          walletId: wallet.id,
          engagementId: job.id,
          type: "JOB_EARNING",
          status: "COMPLETED",
          amount: providerPayoutAmount,
          currency: "ZAR",
          balanceAfter: wallet.availableBalance,
          description: "Earnings from completed service",
          idempotencyKey: walletIdempotencyKey,
          metadata: { paymentReference: String(transaction.id), paymentMode: "PAYSTACK_TEST" },
        },
      });
      await tx.jobFinancialTransaction.upsert({
        where: { engagementId_transactionType: { engagementId: job.id, transactionType: "PROVIDER_PAYOUT" } },
        create: {
          engagementId: job.id, transactionType: "PROVIDER_PAYOUT", amount: providerPayoutAmount,
          idempotencyKey: `${job.id}:PROVIDER_PAYOUT`, initiatedAt: completedAt,
          mode: "WALLET", status: "COMPLETED", currency: "ZAR",
          externalProvider: "ANYSKILL_WALLET", externalReference: walletIdempotencyKey, completedAt,
        },
        update: {
          amount: providerPayoutAmount, mode: "WALLET", status: "COMPLETED",
          externalProvider: "ANYSKILL_WALLET", externalReference: walletIdempotencyKey,
          initiatedAt: completedAt, completedAt, failedAt: null, failureReason: null,
        },
      });
      await tx.jobFinancialTransaction.upsert({
        where: { engagementId_transactionType: { engagementId: job.id, transactionType: "PLATFORM_COMMISSION" } },
        create: { engagementId: job.id, transactionType: "PLATFORM_COMMISSION", amount: platformCommissionAmount, idempotencyKey: `${job.id}:PLATFORM_COMMISSION`, initiatedAt: completedAt, ...common },
        update: { amount: platformCommissionAmount, ...common },
      });
    });
  }

  private safeEqual(left: string, right: string) {
    const a = Buffer.from(left, "hex");
    const b = Buffer.from(right, "hex");
    return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
  }

  private async completeCardSetup(setup: {
    id: string; userId: string; reference: string; status: string; consentAt: Date;
  }, transaction: PaystackTransaction) {
    if (setup.status !== "PENDING" && setup.status !== "FAILED") return;
    if (transaction.status !== "success" || !Number.isInteger(transaction.amount) || transaction.amount <= 0 || !transaction.currency) {
      await this.prisma.paystackCardSetup.updateMany({
        where: { id: setup.id, status: "PENDING" },
        data: { status: "FAILED", failedAt: new Date(), failureReason: "Paystack did not confirm a successful card verification charge." },
      });
      return;
    }

    // Refund every successful verification charge, even if Paystack does not
    // return a reusable authorization or the amount/currency is unexpected.
    const refundReference = `AS-REFUND-${setup.reference.slice(-32)}`;
    const refund = await this.createOrRecoverRefund(refundReference, setup.reference, transaction.amount, transaction.currency);

    const authorization = transaction.authorization;
    const authorizationCode = authorization?.authorization_code;
    const signature = authorization?.signature;
    const customerEmail = transaction.customer?.email?.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { id: setup.userId }, select: { email: true } });
    const expectedCharge = transaction.amount === 100 && transaction.currency === "ZAR";
    const reusableAuthorization = Boolean(
      expectedCharge && authorizationCode && authorization?.reusable === true
      && signature && customerEmail && customerEmail === user?.email.toLowerCase(),
    );

    if (!reusableAuthorization) {
      await this.prisma.paystackCardSetup.updateMany({
        where: { id: setup.id, status: { in: ["PENDING", "FAILED"] } },
        data: {
          status: "REFUND_PENDING",
          externalPaymentId: String(transaction.id),
          completedAt: new Date(),
          refundReference,
          refundStatus: (refund.status ?? "pending").toUpperCase(),
          failureReason: expectedCharge
            ? "The R1.00 charge is being refunded, but Paystack did not return a reusable authorization for this account. No card was saved."
            : "The verification charge amount or currency was unexpected. The full charge is being refunded and no card was saved.",
        },
      });
      return;
    }

    const encrypted = this.encryptToken(authorizationCode!);
    // Paystack test authorizations can be shared across sandbox customers. Scope the
    // deduplication key to the AnySkill account so one test card can be used by
    // separate test accounts without sharing or overwriting their saved tokens.
    const tokenHash = createHash("sha256").update(`${setup.userId}:${signature!}`, "utf8").digest("hex");
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.paystackCardSetup.updateMany({
        where: { id: setup.id, status: { in: ["PENDING", "FAILED"] } },
        data: {
          status: "REFUND_PENDING",
          externalPaymentId: String(transaction.id),
          completedAt: new Date(),
          refundReference,
          refundStatus: (refund.status ?? "pending").toUpperCase(),
          cardBrand: authorization!.brand ?? authorization!.card_type ?? null,
          lastFour: authorization!.last4 && /^\d{4}$/.test(authorization!.last4) ? authorization!.last4 : null,
        },
      });
      if (!claimed.count) return;
      const existing = await tx.savedPaymentMethod.findUnique({ where: { tokenHash } });
      if (existing && existing.userId !== setup.userId) throw new ConflictException("This Paystack card authorization is already linked to another AnySkill account.");
      const hasDefault = await tx.savedPaymentMethod.count({ where: { userId: setup.userId, provider: "PAYSTACK", status: "ACTIVE", isDefault: true } });
      if (existing) {
        await tx.savedPaymentMethod.update({
          where: { id: existing.id },
          data: {
            ...encrypted, provider: "PAYSTACK", customerEmail: customerEmail!, status: "ACTIVE",
            isDefault: existing.isDefault || hasDefault === 0,
            cardBrand: authorization!.brand ?? authorization!.card_type ?? existing.cardBrand,
            lastFour: authorization!.last4 ?? existing.lastFour,
            consentAt: setup.consentAt, consentVersion: "ANY_SKILL_CARD_ON_FILE_V2",
          },
        });
      } else {
        await tx.savedPaymentMethod.create({
          data: {
            userId: setup.userId, provider: "PAYSTACK", tokenHash, ...encrypted, customerEmail: customerEmail!,
            cardBrand: authorization!.brand ?? authorization!.card_type ?? null,
            lastFour: authorization!.last4 && /^\d{4}$/.test(authorization!.last4) ? authorization!.last4 : null,
            isDefault: hasDefault === 0, consentAt: setup.consentAt, consentVersion: "ANY_SKILL_CARD_ON_FILE_V2",
          },
        });
      }
    });
  }

  async handleWebhook(rawBody: Buffer | undefined, signature: string | undefined, event: {
    event?: string;
    data?: {
      reference?: string;
      refund_reference?: string | null;
      transaction_reference?: string;
      transaction?: { reference?: string };
      id?: number;
      status?: string;
      transfer_code?: string;
    };
  }) {
    const config = this.config();
    if (!rawBody || !signature) throw new ForbiddenException("Paystack webhook signature or raw request body is missing.");
    const expected = createHmac("sha512", config.secretKey).update(rawBody).digest("hex");
    if (!this.safeEqual(signature, expected)) throw new ForbiddenException("Paystack webhook signature is invalid.");
    const data = event.data;
    if (!data) return { received: true };
    if (event.event?.startsWith("transfer.")) {
      await this.payouts.handleTransferWebhook(event.event, data);
      return { received: true };
    }
    if (event.event?.startsWith("refund.")) {
      const refundStatus = event.event.slice("refund.".length).toUpperCase().replace(/-/g, "_");
      const refundReference = data.refund_reference;
      const transactionReference = data.transaction_reference ?? data.transaction?.reference;
      const lookup = [
        ...(refundReference ? [{ refundReference }] : []),
        ...(transactionReference ? [{ reference: transactionReference }] : []),
        ...(data.reference ? [{ refundReference: data.reference }, { reference: data.reference }] : []),
      ];
      if (lookup.length) {
        await this.prisma.paystackCardSetup.updateMany({
          where: { OR: lookup },
          data: {
            refundStatus,
            ...(refundStatus === "PROCESSED" ? { refundProcessedAt: new Date() } : {}),
            ...(refundStatus === "FAILED" || refundStatus === "NEEDS_ATTENTION"
              ? { failureReason: `Paystack refund requires attention: ${refundStatus.toLowerCase()}.` }
              : {}),
          },
        });
      }
      return { received: true };
    }
    if (!data.reference) return { received: true };
    if (event.event === "charge.failed") {
      const failedSetup = await this.prisma.paystackCardSetup.updateMany({
        where: { reference: data.reference, status: "PENDING" },
        data: { status: "FAILED", failedAt: new Date(), failureReason: "Paystack declined the R1.00 card verification charge." },
      });
      if (failedSetup.count) return { received: true };
      const failedCheckout = await this.prisma.paystackCheckout.findUnique({ where: { reference: data.reference } });
      if (failedCheckout) await this.releaseFailedCheckout(failedCheckout.id, failedCheckout.engagementId, "Paystack declined the payment.");
      return { received: true };
    }
    if (event.event !== "charge.success") return { received: true };
    const setup = await this.prisma.paystackCardSetup.findUnique({ where: { reference: data.reference } });
    const checkout = setup ? null : await this.prisma.paystackCheckout.findUnique({ where: { reference: data.reference } });
    if (!setup && !checkout) return { received: true };
    const verified = await this.verifyTransaction(data.reference);
    if (setup) await this.completeCardSetup(setup, verified);
    else if (checkout) await this.completeJobPayment(checkout, verified);
    return { received: true };
  }

  callbackHtml(reference?: string) {
    const safeReference = JSON.stringify((reference ?? "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 100));
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Return to AnySkill</title></head><body><main><h1>Payment submitted</h1><p>Return to AnySkill. The app will refresh the verified payment status.</p></main><script>(function(){var reference=${safeReference};if(window.ReactNativeWebView&&window.ReactNativeWebView.postMessage){window.ReactNativeWebView.postMessage(JSON.stringify({type:"PAYSTACK_CHECKOUT_RETURN",reference:reference}));}})();</script></body></html>`;
  }
}
