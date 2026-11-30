import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { PrismaService } from "../database/prisma.service";

type PayFastConfig = {
  merchantId: string;
  merchantKey: string;
  passphrase: string;
  publicApiUrl: string;
  returnUrl: string;
  cancelUrl: string;
  sandboxHost: string;
};

type PayFastItn = Record<string, string | undefined>;

const PAYFAST_IP_RANGES = [
  "197.97.145.144/28",
  "41.74.179.192/27",
  "102.216.36.0/28",
  "102.216.36.128/28",
  "144.126.193.139/32",
];

@Injectable()
export class PayFastService {
  constructor(private readonly prisma: PrismaService) {}

  private config(): PayFastConfig {
    if ((process.env.PAYFAST_MODE ?? "sandbox").trim().toLowerCase() !== "sandbox") {
      throw new ServiceUnavailableException("Only PayFast sandbox mode is enabled in this AnySkill build.");
    }
    const merchantId = process.env.PAYFAST_MERCHANT_ID?.trim();
    const merchantKey = process.env.PAYFAST_MERCHANT_KEY?.trim();
    const passphrase = process.env.PAYFAST_PASSPHRASE;
    const publicApiUrl = process.env.PAYFAST_PUBLIC_API_URL?.trim().replace(/\/$/, "");
    const returnUrl = process.env.PAYFAST_RETURN_URL?.trim();
    const cancelUrl = process.env.PAYFAST_CANCEL_URL?.trim();
    if (!merchantId || !merchantKey || !passphrase || !publicApiUrl || !returnUrl || !cancelUrl) {
      throw new ServiceUnavailableException("PayFast sandbox is not configured. Set the PAYFAST_* environment variables on the API.");
    }
    if (!/^\d{8}$/.test(merchantId)) throw new ServiceUnavailableException("PAYFAST_MERCHANT_ID must be the 8-digit sandbox merchant ID.");
    if (!/^https:\/\//i.test(publicApiUrl) || !/^https:\/\//i.test(returnUrl) || !/^https:\/\//i.test(cancelUrl)) {
      throw new ServiceUnavailableException("PayFast public API, return and cancel URLs must use HTTPS.");
    }
    return {
      merchantId, merchantKey, passphrase, publicApiUrl, returnUrl, cancelUrl,
      sandboxHost: "https://sandbox.payfast.co.za",
    };
  }

  private tokenKey(): Buffer {
    const secret = process.env.PAYFAST_TOKEN_ENCRYPTION_KEY?.trim();
    if (!secret || secret.length < 32) {
      throw new ServiceUnavailableException("PAYFAST_TOKEN_ENCRYPTION_KEY must contain at least 32 characters before saved-card payments can be enabled.");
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

  private phpUrlEncode(value: string): string {
    return encodeURIComponent(value)
      .replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
      .replace(/%20/g, "+");
  }

  private formSignature(fields: Record<string, string>, passphrase: string): string {
    const parts = Object.entries(fields)
      .filter(([, value]) => value !== "")
      .map(([key, value]) => `${key}=${this.phpUrlEncode(value)}`);
    parts.push(`passphrase=${this.phpUrlEncode(passphrase)}`);
    return createHash("md5").update(parts.join("&"), "utf8").digest("hex");
  }

  private apiSignature(values: Record<string, string>, passphrase: string): string {
    const fields: Record<string, string> = { ...values, passphrase };
    const encoded = Object.keys(fields).sort().map((key) => `${key}=${this.phpUrlEncode(fields[key] ?? "")}`).join("&");
    return createHash("md5").update(encoded, "utf8").digest("hex");
  }

  private async getPayableJob(seekerId: string, requestId: string) {
    const job = await this.prisma.jobEngagement.findUnique({
      where: { requestId },
      include: { request: { include: { seeker: { select: { email: true } } } } },
    });
    if (!job) throw new NotFoundException("Selected job not found.");
    if (job.seekerId !== seekerId) throw new ForbiddenException("Only the Skill Seeker assigned to this job can pay.");
    if (job.status !== "COMPLETED" || job.finalAmountDue === null) {
      throw new ConflictException("The Provider's completion must be approved before payment.");
    }
    if (!job.providerId) throw new ConflictException("This completed job has no assigned Provider and cannot be paid.");
    if (job.paymentStatus !== "UNPAID" && job.paymentStatus !== "PAYFAST_PENDING") {
      throw new ConflictException("This job already has a payment recorded or is being processed.");
    }
    if (Number(job.finalAmountDue) < 5) {
      throw new BadRequestException("PayFast requires a minimum payment of R5.00.");
    }
    return job;
  }

  async createJobCheckout(seekerId: string, requestId: string, saveCard: boolean) {
    const config = this.config();
    if (saveCard) this.tokenKey();
    const job = await this.getPayableJob(seekerId, requestId);
    const existing = await this.prisma.payFastCheckout.findFirst({
      where: { engagementId: job.id, status: "PENDING" },
      orderBy: { createdAt: "desc" },
    });
    if (existing) {
      const reusable = saveCard && !existing.saveCard
        ? await this.prisma.payFastCheckout.update({ where: { id: existing.id }, data: { saveCard: true } })
        : existing;
      return {
        checkoutUrl: `${config.publicApiUrl}/api/v1/marketplace/payments/payfast/checkout/${reusable.merchantPaymentId}`,
        merchantPaymentId: reusable.merchantPaymentId,
        amount: reusable.amount.toFixed(2),
        saveCard: reusable.saveCard,
        mode: "PAYFAST_SANDBOX",
      };
    }

    if (job.paymentStatus !== "UNPAID") {
      throw new ConflictException("A payment session is already being processed. Refresh the payment status before starting another checkout.");
    }
    const merchantPaymentId = `AS-${cryptoRandomId()}`;
    const amount = job.finalAmountDue!;
    const checkout = await this.prisma.$transaction(async (tx) => {
      const created = await tx.payFastCheckout.create({
        data: {
          userId: seekerId,
          engagementId: job.id,
          merchantPaymentId,
          mode: "SANDBOX",
          amount,
          currency: "ZAR",
          status: "PENDING",
          saveCard,
        },
      });
      const reserved = await tx.jobEngagement.updateMany({
        where: { id: job.id, status: "COMPLETED", paymentStatus: "UNPAID", finalAmountDue: amount },
        data: { paymentStatus: "PAYFAST_PENDING" },
      });
      if (reserved.count !== 1) {
        throw new ConflictException("Another payment session has already started. Refresh the payment status before trying again.");
      }
      return created;
    });

    return {
      checkoutUrl: `${config.publicApiUrl}/api/v1/marketplace/payments/payfast/checkout/${checkout.merchantPaymentId}`,
      merchantPaymentId: checkout.merchantPaymentId,
      amount: checkout.amount.toFixed(2),
      saveCard,
      mode: "PAYFAST_SANDBOX",
    };
  }

  private async createOnsitePaymentIdentifier(fields: Record<string, string>, config: PayFastConfig): Promise<string> {
    // PayFast Onsite Payments: create a one-time UUID server-side. Card data is
    // entered only into PayFast's hosted payment engine, never AnySkill servers.
    fields.signature = this.formSignature(fields, config.passphrase);
    const response = await fetch(`${config.sandboxHost}/onsite/process`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields).toString(),
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    if (!response) throw new BadGatewayException("PayFast Onsite could not be reached. Please try again.");
    const payload = await response.json().catch(() => ({})) as { uuid?: string; error?: string; message?: string };
    if (!response.ok || !payload.uuid || !/^[a-zA-Z0-9-]{8,100}$/.test(payload.uuid)) {
      throw new BadGatewayException(payload.message ?? payload.error ?? "PayFast did not create an onsite payment session.");
    }
    return payload.uuid;
  }

  async getCheckoutHtml(merchantPaymentId: string): Promise<string> {
    const config = this.config();
    const checkout = await this.prisma.payFastCheckout.findUnique({
      where: { merchantPaymentId },
      include: { user: { select: { email: true } } },
    });

    const setup = checkout ? null : await this.prisma.payFastCardSetup.findUnique({
      where: { merchantPaymentId },
      include: { user: { select: { email: true } } },
    });

    if (!checkout && (!setup || setup.status !== "PENDING")) {
      throw new NotFoundException("This PayFast payment session has expired. Return to AnySkill and try again.");
    }
    if (checkout && checkout.status !== "PENDING") {
      throw new NotFoundException("This PayFast payment session has expired. Return to AnySkill and try again.");
    }

    const user = checkout?.user ?? setup!.user;
    const fields: Record<string, string> = {
      merchant_id: config.merchantId,
      merchant_key: config.merchantKey,
      email_address: user.email,
      m_payment_id: merchantPaymentId,
      amount: checkout ? checkout.amount.toFixed(2) : "0.00",
      item_name: checkout
        ? `AnySkill service ${merchantPaymentId}`.slice(0, 100)
        : "AnySkill saved card setup",
      item_description: checkout
        ? "AnySkill completed service payment"
        : "Register a card for future AnySkill service payments",
      notify_url: `${config.publicApiUrl}/api/v1/marketplace/payments/payfast/itn`,
    };
    // PayFast tokenization agreement; the resulting token is received via ITN.
    if (setup || checkout?.saveCard) fields.subscription_type = "2";

    const uuid = await this.createOnsitePaymentIdentifier(fields, config);
    const safeUuid = JSON.stringify(uuid);
    const engineUrl = `${config.sandboxHost}/onsite/engine.js`;

    // This page is intended to be loaded inside AnySkill's WebView. The PayFast
    // engine owns the card fields. A callback only closes/updates the UI;
    // verified ITN remains the sole source of truth for payment success.
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="strict-origin-when-cross-origin">
<title>Secure payment | AnySkill</title>
<style>
:root{color-scheme:light;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
body{margin:0;background:#f7fafc;color:#17324d;min-height:100vh;display:grid;place-items:center}
main{width:min(100% - 32px,480px);padding:28px 22px;box-sizing:border-box;background:#fff;border:1px solid #e5edf3;border-radius:18px;text-align:center}
h1{font-size:21px;margin:0 0 10px}p{font-size:14px;line-height:1.55;color:#536779}
#status{margin-top:18px;font-weight:600;color:#176b52}
</style>
<script src="${engineUrl}"></script>
</head>
<body>
<main>
<h1>Secure payment</h1>
<p>Your card details are entered securely through PayFast. AnySkill does not receive or store your card number or CVV.</p>
<p id="status" role="status">Opening secure PayFast payment…</p>
</main>
<script>
(function(){
  const uuid=${safeUuid};
  const status=document.getElementById("status");
  function notifyApp(result){
    const payload=JSON.stringify({type:"PAYFAST_ONSITE_RESULT",result:result===true?"COMPLETED_IN_GATEWAY":"CLOSED"});
    if(window.ReactNativeWebView&&window.ReactNativeWebView.postMessage){window.ReactNativeWebView.postMessage(payload);}
  }
  if(typeof window.payfast_do_onsite_payment!=="function"){
    status.textContent="The secure payment form could not load. Please return to AnySkill and try again.";
    notifyApp(false); return;
  }
  try{
    window.payfast_do_onsite_payment({uuid:uuid},function(result){
      status.textContent=result===true
        ?"Payment submitted. AnySkill is confirming the result securely."
        :"Payment window closed. No payment has been confirmed.";
      notifyApp(result);
    });
  }catch(error){
    status.textContent="Unable to open the secure payment form. Please return to AnySkill.";
    notifyApp(false);
  }
})();
</script>
</body>
</html>`;
  }

  private withPaymentReference(url: string, merchantPaymentId: string): string {
    const target = new URL(url);
    target.searchParams.set("m_payment_id", merchantPaymentId);
    return target.toString();
  }

  private escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[character]!);
  }

  async createSavedCardSetup(userId: string) {
    const config = this.config();
    this.tokenKey();
    const existing = await this.prisma.payFastCardSetup.findFirst({
      where: { userId, status: "PENDING" },
      orderBy: { createdAt: "desc" },
    });
    const setup = existing ?? await this.prisma.payFastCardSetup.create({
      data: {
        userId,
        merchantPaymentId: `AS-CARD-${cryptoRandomId()}`,
        status: "PENDING",
        consentAt: new Date(),
        consentVersion: "ANY_SKILL_CARD_ON_FILE_V1",
      },
    });
    return {
      checkoutUrl: `${config.publicApiUrl}/api/v1/marketplace/payments/payfast/checkout/${setup.merchantPaymentId}`,
      merchantPaymentId: setup.merchantPaymentId,
      amount: "0.00",
      mode: "PAYFAST_SANDBOX",
    };
  }

  async setDefaultSavedPaymentMethod(userId: string, methodId: string) {
    const method = await this.prisma.savedPaymentMethod.findFirst({
      where: { id: methodId, userId, provider: "PAYFAST", status: "ACTIVE" },
      select: { id: true },
    });
    if (!method) throw new NotFoundException("Saved card not found. Choose an active payment method.");
    await this.prisma.$transaction(async (tx) => {
      await tx.savedPaymentMethod.updateMany({ where: { userId, status: "ACTIVE" }, data: { isDefault: false } });
      await tx.savedPaymentMethod.update({ where: { id: method.id }, data: { isDefault: true } });
    });
    return { success: true, paymentMethods: await this.listSavedPaymentMethods(userId) };
  }

  async listSavedPaymentMethods(userId: string) {
    return this.prisma.savedPaymentMethod.findMany({
      where: { userId, status: "ACTIVE" },
      select: { id: true, provider: true, cardBrand: true, lastFour: true, status: true, isDefault: true, createdAt: true },
      orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
    });
  }

  async removeSavedPaymentMethod(userId: string, methodId: string) {
    const config = this.config();
    const method = await this.prisma.savedPaymentMethod.findFirst({
      where: { id: methodId, userId, status: "ACTIVE" },
    });
    if (!method) throw new NotFoundException("Saved payment method not found.");
    const token = this.decryptToken(method);
    const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, "+00:00");
    const signedValues = { "merchant-id": config.merchantId, version: "v1", timestamp };
    const signature = this.apiSignature(signedValues, config.passphrase);
    const response = await fetch(`https://api.payfast.co.za/subscriptions/${encodeURIComponent(token)}/cancel?testing=true`, {
      method: "PUT",
      headers: { "merchant-id": config.merchantId, version: "v1", timestamp, signature },
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    const payload = await response?.json().catch(() => ({})) as { data?: { response?: boolean } } | undefined;
    if (!response?.ok || payload?.data?.response !== true) {
      throw new BadGatewayException("PayFast could not revoke this saved card. It remains available until PayFast confirms cancellation.");
    }
    await this.prisma.savedPaymentMethod.update({
      where: { id: method.id },
      data: { status: "REVOKED", isDefault: false },
    });
    return { success: true };
  }

  async chargeDefaultSavedCard(seekerId: string, requestId: string) {
    const methods = await this.prisma.savedPaymentMethod.findMany({
      where: { userId: seekerId, provider: "PAYFAST", status: "ACTIVE" },
      orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
    });
    const method = methods.find((item) => item.isDefault) ?? (methods.length === 1 ? methods[0] : null);
    if (!method) {
      return {
        success: false,
        status: methods.length === 0 ? "PAYMENT_METHOD_REQUIRED" : "PAYMENT_METHOD_SELECTION_REQUIRED",
        message: methods.length === 0
          ? "Add a saved PayFast card to your profile to complete payment."
          : "Choose a default PayFast card in your profile before approving payment.",
      };
    }
    return this.chargeSavedCard(seekerId, requestId, method.id);
  }

  async chargeSavedCard(seekerId: string, requestId: string, paymentMethodId: string) {
    const config = this.config();
    const job = await this.getPayableJob(seekerId, requestId);
    if (job.paymentStatus === "PAYFAST_PENDING") throw new ConflictException("A PayFast checkout is already pending. Resume that checkout or wait for its confirmation before charging a saved card.");
    const method = await this.prisma.savedPaymentMethod.findFirst({
      where: { id: paymentMethodId, userId: seekerId, provider: "PAYFAST", status: "ACTIVE" },
    });
    if (!method) throw new NotFoundException("Saved card not found. Choose another payment method.");
    const token = this.decryptToken(method);
    const merchantPaymentId = `AS-${cryptoRandomId()}`;
    const amount = job.finalAmountDue!;
    const checkout = await this.prisma.$transaction(async (tx) => {
      const created = await tx.payFastCheckout.create({
        data: { userId: seekerId, engagementId: job.id, merchantPaymentId, mode: "SANDBOX", amount, status: "PENDING" },
      });
      const reserved = await tx.jobEngagement.updateMany({
        where: { id: job.id, status: "COMPLETED", paymentStatus: "UNPAID", finalAmountDue: amount },
        data: { paymentStatus: "PAYFAST_PENDING" },
      });
      if (reserved.count !== 1) {
        throw new ConflictException("Another payment session has already started. Refresh the payment status before trying again.");
      }
      return created;
    });

    const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, "+00:00");
    const body: Record<string, string> = {
      amount: String(Math.round(Number(amount) * 100)),
      item_name: `AnySkill service ${merchantPaymentId}`.slice(0, 100),
      item_description: "AnySkill completed service payment",
      itn: "true",
      m_payment_id: merchantPaymentId,
    };
    const signedValues = { ...body, "merchant-id": config.merchantId, version: "v1", timestamp };
    const signature = this.apiSignature(signedValues, config.passphrase);
    const response = await fetch(`https://api.payfast.co.za/subscriptions/${encodeURIComponent(token)}/adhoc?testing=true`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "merchant-id": config.merchantId,
        version: "v1",
        timestamp,
        signature,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    }).catch(async () => null);

    if (!response) {
      return { success: true, status: "PENDING_CONFIRMATION", merchantPaymentId, amount: amount.toFixed(2), mode: "PAYFAST_SANDBOX" };
    }
    const payload = await response.json().catch(() => ({})) as {
      status?: string; data?: { response?: boolean | number; message?: string; pf_payment_id?: string };
    };
    if (!response.ok || payload.data?.response !== true) {
      // A transport/server error without an explicit PayFast rejection is
      // ambiguous: ITN may still confirm the debit. Keep the checkout pending
      // rather than risking a second charge on retry.
      if (payload.data?.response !== false) {
        return { success: true, status: "PENDING_CONFIRMATION", merchantPaymentId, amount: amount.toFixed(2), mode: "PAYFAST_SANDBOX" };
      }
      let checkoutStatus: string | null = null;
      await this.prisma.$transaction(async (tx) => {
        const failedAt = new Date();
        const failed = await tx.payFastCheckout.updateMany({
          where: { id: checkout.id, status: "PENDING" },
          data: { status: "FAILED", failedAt, failureReason: "PayFast rejected the saved-card payment." },
        });
        if (failed.count === 1) {
          await tx.jobEngagement.updateMany({ where: { id: job.id, paymentStatus: "PAYFAST_PENDING" }, data: { paymentStatus: "UNPAID" } });
          await tx.jobFinancialTransaction.updateMany({
            where: { engagementId: job.id, transactionType: "SEEKER_PAYMENT", status: "PENDING" },
            data: { mode: "PAYFAST_SANDBOX", status: "FAILED", externalProvider: "PAYFAST", failedAt, failureReason: "PayFast rejected the saved-card payment." },
          });
          checkoutStatus = "FAILED";
        } else {
          const currentCheckout = await tx.payFastCheckout.findUnique({ where: { id: checkout.id } });
          checkoutStatus = currentCheckout?.status ?? null;
        }
      });
      if (checkoutStatus === "COMPLETE") {
        return { success: true, status: "COMPLETE", merchantPaymentId, amount: amount.toFixed(2), mode: "PAYFAST_SANDBOX" };
      }
      if (checkoutStatus !== "FAILED") {
        return { success: true, status: "PENDING_CONFIRMATION", merchantPaymentId, amount: amount.toFixed(2), mode: "PAYFAST_SANDBOX" };
      }
      throw new BadGatewayException("PayFast rejected the saved-card payment. No successful payment has been recorded.");
    }
    if (payload.data.pf_payment_id) {
      await this.prisma.payFastCheckout.update({
        where: { id: checkout.id },
        data: { externalPaymentId: String(payload.data.pf_payment_id) },
      });
    }
    return { success: true, status: "PENDING_CONFIRMATION", merchantPaymentId, amount: amount.toFixed(2), mode: "PAYFAST_SANDBOX" };
  }

  private ipv4Number(address: string): number | null {
    const parts = address.replace(/^::ffff:/, "").split(".");
    if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return null;
    return parts.reduce((value, part) => ((value << 8) | Number(part)) >>> 0, 0);
  }

  private isAllowedPayFastIp(address: string): boolean {
    const ip = this.ipv4Number(address);
    if (ip === null) return false;
    return PAYFAST_IP_RANGES.some((range) => {
      const [network, prefixText] = range.split("/");
      if (!network || !prefixText) return false;
      const prefix = Number(prefixText);
      const networkIp = this.ipv4Number(network);
      if (networkIp === null) return false;
      const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
      return (ip & mask) === (networkIp & mask);
    });
  }

  private safeEqual(left: string, right: string): boolean {
    const a = Buffer.from(left.toLowerCase(), "utf8");
    const b = Buffer.from(right.toLowerCase(), "utf8");
    return a.length === b.length && timingSafeEqual(a, b);
  }

  private async validateItnWithPayFast(body: PayFastItn, config: PayFastConfig): Promise<boolean> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(body)) {
      if (key !== "signature" && value !== undefined) params.append(key, value);
    }
    const response = await fetch(`${config.sandboxHost}/eng/query/validate`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: params.toString(),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    if (!response?.ok) return false;
    return (await response.text()).trim() === "VALID";
  }

  private async completeSavedCardSetup(setup: { id: string; userId: string; status: string; consentAt: Date }, body: PayFastItn) {
    if (setup.status === "COMPLETE") return { success: true, duplicate: true, cardSetup: true };
    if (body.payment_status !== "COMPLETE") {
      // PayFast may send PENDING before the terminal card-token notification.
      // Keep the setup available for the later COMPLETE ITN.
      if (body.payment_status !== "FAILED") {
        return { success: true, cardSetup: true, status: "PENDING" };
      }
      const failed = await this.prisma.payFastCardSetup.updateMany({
        where: { id: setup.id, status: "PENDING" },
        data: { status: "FAILED", failedAt: new Date(), failureReason: "PayFast reported a failed card registration." },
      });
      if (failed.count !== 1) return { success: true, duplicate: true, cardSetup: true };
      return { success: true, cardSetup: true, status: "FAILED" };
    }
    const gross = Number(body.amount_gross);
    if (!Number.isFinite(gross) || Math.abs(gross) > 0.009) {
      throw new BadRequestException("PayFast card registration amount did not match the expected zero-value setup.");
    }
    const token = body.token;
    if (!token) throw new BadRequestException("PayFast card registration notification did not include a token.");
    const tokenHash = createHash("sha256").update(token, "utf8").digest("hex");
    const completedAt = new Date();
    const processed = await this.prisma.$transaction(async (tx) => {
      // Claim the setup record inside the same transaction as token persistence.
      // Replayed ITNs cannot race into duplicate saved-card creation.
      const claimed = await tx.payFastCardSetup.updateMany({
        where: { id: setup.id, status: "PENDING" },
        data: {
          status: "COMPLETE",
          completedAt,
          externalPaymentId: body.pf_payment_id ?? null,
          cardBrand: body.card_type ?? null,
          lastFour: body.card_last_four && /^\d{4}$/.test(body.card_last_four) ? body.card_last_four : null,
        },
      });
      if (claimed.count !== 1) return false;
      const encrypted = this.encryptToken(token);
      const existing = await tx.savedPaymentMethod.findUnique({ where: { tokenHash } });
      if (existing && existing.userId !== setup.userId) {
        throw new ConflictException("PayFast returned a payment token already linked to another AnySkill account.");
      }
      if (existing) {
        const hasOtherDefault = await tx.savedPaymentMethod.count({
          where: { userId: setup.userId, status: "ACTIVE", isDefault: true, id: { not: existing.id } },
        });
        await tx.savedPaymentMethod.update({
          where: { id: existing.id },
          data: {
            ...encrypted,
            status: "ACTIVE",
            isDefault: existing.isDefault || hasOtherDefault === 0,
            consentAt: setup.consentAt,
            consentVersion: "ANY_SKILL_CARD_ON_FILE_V1",
            cardBrand: body.card_type ?? existing.cardBrand,
            lastFour: body.card_last_four && /^\d{4}$/.test(body.card_last_four) ? body.card_last_four : existing.lastFour,
          },
        });
      } else {
        const hasDefault = await tx.savedPaymentMethod.count({ where: { userId: setup.userId, status: "ACTIVE", isDefault: true } });
        await tx.savedPaymentMethod.create({
          data: {
            userId: setup.userId,
            tokenHash,
            ...encrypted,
            cardBrand: body.card_type ?? null,
            lastFour: body.card_last_four && /^\d{4}$/.test(body.card_last_four) ? body.card_last_four : null,
            isDefault: hasDefault === 0,
            consentAt: setup.consentAt,
            consentVersion: "ANY_SKILL_CARD_ON_FILE_V1",
          },
        });
      }
      return true;
    });
    if (!processed) return { success: true, duplicate: true, cardSetup: true };
    return { success: true, cardSetup: true, status: "COMPLETE" };
  }

  async handleItn(body: PayFastItn, sourceIp: string) {
    const config = this.config();
    if (!sourceIp || !this.isAllowedPayFastIp(sourceIp)) {
      throw new ForbiddenException("PayFast notification source IP is not allowed.");
    }
    const signature = body.signature;
    if (!signature) throw new BadRequestException("PayFast notification signature is missing.");
    const signatureFields: Record<string, string> = {};
    for (const [key, value] of Object.entries(body)) {
      if (key !== "signature" && value !== undefined) signatureFields[key] = value;
    }
    if (!this.safeEqual(signature, this.formSignature(signatureFields, config.passphrase))) {
      throw new ForbiddenException("PayFast notification signature is invalid.");
    }
    if (body.merchant_id !== config.merchantId) throw new ForbiddenException("PayFast merchant ID does not match.");
    if (!(await this.validateItnWithPayFast(body, config))) {
      throw new ForbiddenException("PayFast could not validate this transaction notification.");
    }
    const merchantPaymentId = body.m_payment_id;
    if (!merchantPaymentId) throw new BadRequestException("PayFast merchant payment reference is missing.");
    const cardSetup = await this.prisma.payFastCardSetup.findUnique({ where: { merchantPaymentId } });
    if (cardSetup) return this.completeSavedCardSetup(cardSetup, body);

    const checkout = await this.prisma.payFastCheckout.findUnique({
      where: { merchantPaymentId },
      include: { engagement: true },
    });
    if (!checkout) throw new NotFoundException("PayFast checkout reference was not found.");
    if (checkout.status === "COMPLETE") return { success: true, duplicate: true };
    const gross = Number(body.amount_gross);
    if (!Number.isFinite(gross) || Math.abs(gross - Number(checkout.amount)) > 0.009) {
      throw new BadRequestException("PayFast amount does not match the AnySkill payment.");
    }

    if (body.payment_status !== "COMPLETE") {
      // PayFast can send a PENDING notification before the terminal COMPLETE
      // notification. Never make a pending callback terminal or block a later success.
      if (body.payment_status !== "FAILED") {
        return { success: true, paymentStatus: "PENDING" };
      }
      await this.prisma.$transaction(async (tx) => {
        const failedAt = new Date();
        const failed = await tx.payFastCheckout.updateMany({
          where: { id: checkout.id, status: "PENDING" },
          data: { status: "FAILED", failedAt, failureReason: "PayFast reported a failed payment." },
        });
        if (failed.count !== 1) return;
        await tx.jobEngagement.updateMany({ where: { id: checkout.engagementId, paymentStatus: "PAYFAST_PENDING" }, data: { paymentStatus: "UNPAID" } });
        await tx.jobFinancialTransaction.updateMany({
          where: { engagementId: checkout.engagementId, transactionType: "SEEKER_PAYMENT", status: "PENDING" },
          data: { mode: "PAYFAST_SANDBOX", status: "FAILED", externalProvider: "PAYFAST", externalReference: body.pf_payment_id ?? null, failedAt, failureReason: "PayFast reported a failed payment." },
        });
      });
      return { success: true, paymentStatus: "FAILED" };
    }

    const completedAt = new Date();
    const pfPaymentId = body.pf_payment_id ?? null;
    const processed = await this.prisma.$transaction(async (tx) => {
      // Claim the checkout with a conditional transition before writing any ledger
      // rows. A retried/concurrent ITN can therefore commit the payment only once.
      const claimed = await tx.payFastCheckout.updateMany({
        where: { id: checkout.id, status: "PENDING" },
        data: { status: "COMPLETE", externalPaymentId: pfPaymentId, completedAt },
      });
      if (claimed.count !== 1) return false;

      const currentJob = await tx.jobEngagement.findUnique({ where: { id: checkout.engagementId } });
      if (!currentJob || currentJob.seekerId !== checkout.userId
        || currentJob.status !== "COMPLETED"
        || (currentJob.paymentStatus !== "PAYFAST_PENDING" && currentJob.paymentStatus !== "UNPAID")
        || !currentJob.finalAmountDue
        || !currentJob.finalAmountDue.equals(checkout.amount)) {
        throw new ConflictException("The job payment state or approved amount has changed; PayFast confirmation needs reconciliation.");
      }
      const providerPayoutAmount = currentJob.finalAmountDue.mul("0.90").toDecimalPlaces(2);
      const platformCommissionAmount = currentJob.finalAmountDue.minus(providerPayoutAmount).toDecimalPlaces(2);
      const jobPaid = await tx.jobEngagement.updateMany({
        where: {
          id: checkout.engagementId,
          seekerId: checkout.userId,
          status: "COMPLETED",
          paymentStatus: { in: ["PAYFAST_PENDING", "UNPAID"] },
          finalAmountDue: checkout.amount,
        },
        data: {
          paymentStatus: "PAYFAST_PAID",
          providerPayoutStatus: "PENDING",
          paymentSimulatedAt: null,
          providerPayoutSimulatedAt: null,
        },
      });
      if (jobPaid.count !== 1) {
        throw new ConflictException("The job payment state changed during PayFast confirmation; reconciliation is required.");
      }
      await tx.jobFinancialTransaction.upsert({
        where: { engagementId_transactionType: { engagementId: checkout.engagementId, transactionType: "PROVIDER_PAYOUT" } },
        create: {
          engagementId: checkout.engagementId,
          transactionType: "PROVIDER_PAYOUT",
          mode: "PAYFAST_SANDBOX",
          status: "PENDING",
          amount: providerPayoutAmount,
          currency: "ZAR",
          externalProvider: "PAYFAST",
          externalReference: pfPaymentId,
          idempotencyKey: `${checkout.engagementId}:PROVIDER_PAYOUT`,
          initiatedAt: completedAt,
        },
        update: {
          mode: "PAYFAST_SANDBOX",
          status: "PENDING",
          amount: providerPayoutAmount,
          externalProvider: "PAYFAST",
          externalReference: pfPaymentId,
          initiatedAt: completedAt,
          completedAt: null,
          failedAt: null,
          failureReason: null,
        },
      });
      await tx.jobFinancialTransaction.upsert({
        where: { engagementId_transactionType: { engagementId: checkout.engagementId, transactionType: "SEEKER_PAYMENT" } },
        create: {
          engagementId: checkout.engagementId,
          transactionType: "SEEKER_PAYMENT",
          mode: "PAYFAST_SANDBOX",
          status: "COMPLETED",
          amount: checkout.amount,
          currency: "ZAR",
          externalProvider: "PAYFAST",
          externalReference: pfPaymentId,
          idempotencyKey: `${checkout.engagementId}:SEEKER_PAYMENT`,
          initiatedAt: checkout.createdAt,
          completedAt,
        },
        update: {
          mode: "PAYFAST_SANDBOX",
          status: "COMPLETED",
          amount: checkout.amount,
          externalProvider: "PAYFAST",
          externalReference: pfPaymentId,
          completedAt,
          failedAt: null,
          failureReason: null,
        },
      });

      await tx.jobFinancialTransaction.upsert({
        where: { engagementId_transactionType: { engagementId: checkout.engagementId, transactionType: "PLATFORM_COMMISSION" } },
        create: {
          engagementId: checkout.engagementId, transactionType: "PLATFORM_COMMISSION", mode: "PAYFAST_SANDBOX", status: "COMPLETED",
          amount: platformCommissionAmount, currency: "ZAR", externalProvider: "PAYFAST", externalReference: pfPaymentId,
          idempotencyKey: `${checkout.engagementId}:PLATFORM_COMMISSION`, initiatedAt: checkout.createdAt, completedAt,
        },
        update: {
          mode: "PAYFAST_SANDBOX", status: "COMPLETED", amount: platformCommissionAmount, externalProvider: "PAYFAST",
          externalReference: pfPaymentId, completedAt, failedAt: null, failureReason: null,
        },
      });
      if (checkout.saveCard && body.token) {
        const token = body.token;
        const tokenHash = createHash("sha256").update(token, "utf8").digest("hex");
        const encrypted = this.encryptToken(token);
        const existing = await tx.savedPaymentMethod.findUnique({ where: { tokenHash } });
        if (existing && existing.userId !== checkout.userId) {
          throw new ConflictException("PayFast returned a payment token already linked to another AnySkill account.");
        }
        if (existing) {
          await tx.savedPaymentMethod.update({
            where: { id: existing.id },
            data: { ...encrypted, status: "ACTIVE", cardBrand: body.card_type ?? existing.cardBrand, lastFour: body.card_last_four ?? existing.lastFour },
          });
        } else {
          const hasDefault = await tx.savedPaymentMethod.count({ where: { userId: checkout.userId, status: "ACTIVE", isDefault: true } });
          await tx.savedPaymentMethod.create({
            data: {
              userId: checkout.userId,
              tokenHash,
              ...encrypted,
              cardBrand: body.card_type ?? null,
              lastFour: body.card_last_four && /^\d{4}$/.test(body.card_last_four) ? body.card_last_four : null,
              isDefault: hasDefault === 0,
              consentAt: completedAt,
            },
          });
        }
      }
      await tx.appNotification.create({
        data: {
          userId: checkout.engagement.providerId!,
          title: "Seeker payment confirmed",
          body: "PayFast confirmed payment for your completed AnySkill job. Provider payout is pending settlement and is not yet marked as transferred.",
          data: { type: "PAYFAST_PAYMENT_CONFIRMED", requestId: checkout.engagement.requestId },
        },
      });
      return true;
    });
    if (!processed) return { success: true, duplicate: true };
    return { success: true, paymentStatus: "PAYFAST_PAID", providerPayoutStatus: "PENDING" };
  }
}

function cryptoRandomId(): string {
  return randomBytes(16).toString("hex");
}
