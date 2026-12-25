import { BadGatewayException, BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { PrismaService } from "../database/prisma.service";

@Injectable()
export class ProviderPayoutService {
  private readonly logger = new Logger(ProviderPayoutService.name);
  constructor(private readonly prisma: PrismaService) {}
  private config() {
    const secretKey = process.env.PAYSTACK_SECRET_KEY?.trim();
    if ((process.env.PAYSTACK_MODE ?? "test").trim().toLowerCase() !== "test" || !secretKey?.startsWith("sk_test_"))
      throw new ServiceUnavailableException("Provider withdrawals are restricted to Paystack Test Mode.");
    return { secretKey, url: "https://api.paystack.co" };
  }
  private key() {
    const value = process.env.PAYSTACK_TOKEN_ENCRYPTION_KEY?.trim();
    if (!value || value.length < 32) throw new ServiceUnavailableException("PAYSTACK_TOKEN_ENCRYPTION_KEY must contain at least 32 characters.");
    return createHash("sha256").update(value).digest();
  }
  private encrypt(value: string) {
    const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", this.key(), iv);
    const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    return { encryptedRecipient: encrypted.toString("base64"), recipientIv: iv.toString("hex"), recipientAuthTag: cipher.getAuthTag().toString("hex") };
  }
  private decrypt(row: { encryptedRecipient: string; recipientIv: string; recipientAuthTag: string }) {
    const decipher = createDecipheriv("aes-256-gcm", this.key(), Buffer.from(row.recipientIv, "hex"));
    decipher.setAuthTag(Buffer.from(row.recipientAuthTag, "hex"));
    return Buffer.concat([decipher.update(Buffer.from(row.encryptedRecipient, "base64")), decipher.final()]).toString("utf8");
  }
  private async request<T>(path: string, body?: Record<string, unknown>): Promise<T> {
    const cfg = this.config();
    const response = await fetch(cfg.url + path, {
      method: body ? "POST" : "GET",
      headers: { authorization: "Bearer " + cfg.secretKey, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20000),
    }).catch(() => null);
    if (!response) throw new ServiceUnavailableException("Paystack is unreachable. The withdrawal remains pending for reconciliation.");
    const payload = await response.json().catch(() => ({})) as { status?: boolean; message?: string; data?: T };
    if (!response.ok || payload.status !== true || payload.data === undefined) {
      const message = payload.message ?? "Paystack rejected the payout request.";
      const definitiveRejection = (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429)
        || (response.ok && payload.status === false);
      if (definitiveRejection) throw new BadRequestException(message);
      throw new BadGatewayException(message);
    }
    return payload.data;
  }
  async listBanks() {
    const banks = await this.request<Array<{ name: string; code: string }>>("/bank?currency=ZAR&enabled_for_verification=true");
    return (banks ?? []).filter(b => b.code && b.name).map(b => ({ code: b.code, name: b.name }));
  }
  async listBankAccounts(providerId: string) {
    return this.prisma.providerBankAccount.findMany({
      where: { providerId, status: "ACTIVE" }, orderBy: { createdAt: "desc" },
      select: { id: true, bankCode: true, bankName: true, accountName: true, accountLastFour: true, status: true, createdAt: true },
    });
  }
  async addBankAccount(providerId: string, input: {
    bankCode: string; bankName: string; accountName: string; accountNumber: string;
    documentType: string; documentNumber: string; accountType?: string;
  }) {
    const number = input.accountNumber.trim(), doc = input.documentNumber.trim();
    if (!/^\d{6,20}$/.test(number) || !input.accountName.trim() || !doc) throw new BadRequestException("Enter valid bank account details.");
    const bank = (await this.listBanks()).find(b => b.code === input.bankCode);
    if (!bank) throw new BadRequestException("Choose a supported South African bank.");
    // Identity document data is sent to Paystack for validation only; it is never persisted.
    const validation = await this.request<{
      verified?: boolean; verificationMessage?: string; accountHolderMatch?: boolean;
      accountAcceptsCredits?: boolean; accountOpen?: boolean;
    }>("/bank/validate", {
      bank_code: input.bankCode, country_code: "ZA", account_number: number, account_name: input.accountName.trim(),
      account_type: input.accountType ?? "personal", document_type: input.documentType, document_number: doc,
    });
    // Paystack's ZA /bank/validate response contains verification flags, not account_name/account_number.
    // Only create a transfer recipient when the holder matches and the account is open and accepts credits.
    if (validation.verified !== true || validation.accountHolderMatch !== true
      || validation.accountAcceptsCredits !== true || validation.accountOpen !== true)
      throw new BadRequestException(validation.verificationMessage || "Paystack could not verify this bank account.");
    const verifiedName = input.accountName.trim();
    const fingerprint = createHash("sha256").update(providerId + ":" + input.bankCode + ":" + number).digest("hex");
    if (await this.prisma.providerBankAccount.findFirst({ where: { providerId, accountFingerprint: fingerprint, status: "ACTIVE" } }))
      throw new ConflictException("This bank account is already saved.");
    const recipient = await this.request<{ recipient_code?: string }>("/transferrecipient", {
      type: "basa", name: verifiedName, account_number: number, bank_code: input.bankCode, currency: "ZAR",
    });
    if (!recipient.recipient_code) throw new BadGatewayException("Paystack did not return a bank recipient.");
    return this.prisma.providerBankAccount.create({
      data: { providerId, bankCode: bank.code, bankName: bank.name, accountName: verifiedName, accountLastFour: number.slice(-4),
        accountFingerprint: fingerprint, ...this.encrypt(recipient.recipient_code) },
      select: { id: true, bankCode: true, bankName: true, accountName: true, accountLastFour: true, status: true, createdAt: true },
    });
  }
  async removeBankAccount(providerId: string, id: string) {
    const row = await this.prisma.providerBankAccount.findFirst({ where: { id, providerId, status: "ACTIVE" } });
    if (!row) throw new NotFoundException("Saved bank account not found.");
    const pending = await this.prisma.providerWalletWithdrawal.count({ where: { bankAccountId: id, status: { in: ["PENDING", "PROCESSING"] } } });
    if (pending) throw new ConflictException("This bank account has a withdrawal in progress.");
    await this.prisma.providerBankAccount.update({ where: { id }, data: { status: "REMOVED" } });
    return { success: true };
  }
  async withdraw(providerId: string, input: { bankAccountId: string; amount: string; idempotencyKey: string }) {
    const amount = Number(input.amount);
    if (!/^\d{1,8}(\.\d{1,2})?$/.test(input.amount) || !Number.isFinite(amount) || amount <= 0) throw new BadRequestException("Enter a valid withdrawal amount.");
    if (!/^[a-zA-Z0-9._:-]{8,180}$/.test(input.idempotencyKey)) throw new BadRequestException("Invalid withdrawal request key.");
    const old = await this.prisma.providerWalletWithdrawal.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (old) {
      if (old.providerId !== providerId) throw new ForbiddenException("Withdrawal key belongs to another account.");
      return { id: old.id, reference: old.reference, amount: old.amount.toFixed(2), status: old.status };
    }
    this.config();
    const bank = await this.prisma.providerBankAccount.findFirst({ where: { id: input.bankAccountId, providerId, status: "ACTIVE" } });
    if (!bank) throw new NotFoundException("Choose one of your saved bank accounts.");
    // Validate the encryption key and decrypt before reserving funds, so a
    // configuration error cannot leave the provider's money stuck pending.
    const recipient = this.decrypt(bank);
    const wallet = await this.prisma.providerWallet.findUnique({ where: { providerId } });
    if (!wallet) throw new ConflictException("Your wallet has no available funds.");
    const reference = "AS-WD-" + randomBytes(16).toString("hex");
    const withdrawal = await this.prisma.$transaction(async tx => {
      const reserved = await tx.providerWallet.updateMany({
        where: { id: wallet.id, availableBalance: { gte: amount } },
        data: { availableBalance: { decrement: amount }, pendingBalance: { increment: amount } },
      });
      if (reserved.count !== 1) throw new ConflictException("Your available wallet balance is insufficient.");
      const after = await tx.providerWallet.findUniqueOrThrow({ where: { id: wallet.id }, select: { availableBalance: true } });
      const row = await tx.providerWalletWithdrawal.create({ data: {
        walletId: wallet.id, providerId, bankAccountId: bank.id, reference, idempotencyKey: input.idempotencyKey, amount, status: "PENDING",
      }});
      await tx.providerWalletTransaction.create({ data: {
        walletId: wallet.id, type: "WITHDRAWAL_REQUEST", status: "PENDING", amount: -amount, currency: "ZAR",
        balanceAfter: after.availableBalance, description: "Withdrawal requested to " + bank.bankName + " •••• " + bank.accountLastFour,
        idempotencyKey: "withdrawal-request:" + reference, metadata: { reference },
      }});
      return row;
    });
    let transfer: { reference: string; status: string; transfer_code?: string } | undefined;
    try {
      transfer = await this.request<{ reference: string; status: string; transfer_code?: string }>("/transfer", {
        source: "balance", amount: Math.round(amount * 100), recipient, reference,
        reason: "AnySkill Service Provider wallet withdrawal",
      });
    } catch (error) {
      // A definitive Paystack rejection means no transfer was accepted: release
      // the reservation. Transport/5xx errors remain pending because acceptance
      // may have happened before the response was lost.
      if (error instanceof BadRequestException) await this.failWithdrawal(withdrawal.id, reference, error.message);
    }
    if (transfer) {
      if (transfer.reference !== reference) throw new BadGatewayException("Paystack returned a different withdrawal reference.");
      await this.prisma.providerWalletWithdrawal.updateMany({
        where: { id: withdrawal.id, status: "PENDING" }, data: { status: "PROCESSING", transferCode: transfer.transfer_code ?? null },
      });
      if (["success", "failed", "reversed"].includes(transfer.status)) await this.reconcile(reference, transfer.status);
    }
    const current = await this.prisma.providerWalletWithdrawal.findUniqueOrThrow({ where: { id: withdrawal.id } });
    return { id: current.id, reference, amount: current.amount.toFixed(2), status: current.status };
  }
  private async failWithdrawal(withdrawalId: string, reference: string, reason: string) {
    const withdrawal = await this.prisma.providerWalletWithdrawal.findUnique({ where: { id: withdrawalId } });
    if (!withdrawal || withdrawal.status !== "PENDING") return;
    await this.prisma.$transaction(async tx => {
      const claimed = await tx.providerWalletWithdrawal.updateMany({
        where: { id: withdrawal.id, status: "PENDING" },
        data: { status: "FAILED", failedAt: new Date(), failureReason: reason },
      });
      if (claimed.count !== 1) return;
      const wallet = await tx.providerWallet.update({ where: { id: withdrawal.walletId }, data: {
        pendingBalance: { decrement: withdrawal.amount }, availableBalance: { increment: withdrawal.amount },
      }});
      await tx.providerWalletTransaction.create({ data: {
        walletId: withdrawal.walletId, type: "WITHDRAWAL_RETURNED", status: "COMPLETED",
        amount: withdrawal.amount, currency: "ZAR", balanceAfter: wallet.availableBalance,
        description: "Withdrawal returned to wallet (Paystack rejected the transfer)",
        idempotencyKey: "withdrawal-returned:" + reference, metadata: { reference, reason },
      }});
    });
  }

  async listWithdrawals(providerId: string) {
    const rows = await this.prisma.providerWalletWithdrawal.findMany({
      where: { providerId }, orderBy: { createdAt: "desc" }, take: 30,
      select: { id: true, reference: true, amount: true, currency: true, status: true, failureReason: true, createdAt: true, completedAt: true, failedAt: true,
        bankAccount: { select: { bankName: true, accountLastFour: true, accountName: true } } },
    });
    return rows.map(row => ({ ...row, amount: row.amount.toFixed(2) }));
  }
  async handleTransferWebhook(event: string, data: { reference?: string }) {
    if (!data.reference) return;
    const status = event.slice("transfer.".length).toLowerCase();
    if (["success", "failed", "reversed"].includes(status)) await this.reconcile(data.reference, status);
  }
  /**
   * Recover withdrawals when the process stopped after reserving funds or when
   * Paystack's transfer webhook was delayed/lost. Unknown/404/network outcomes
   * are deliberately left pending: resubmitting an ambiguous transfer risks
   * paying the Provider twice.
   */
  async reconcilePendingWithdrawals() {
    const olderThan = new Date(Date.now() - 60_000);
    const rows = await this.prisma.providerWalletWithdrawal.findMany({
      where: { status: { in: ["PENDING", "PROCESSING"] }, createdAt: { lte: olderThan } },
      orderBy: { updatedAt: "asc" },
      take: 5,
      select: { id: true, reference: true, status: true },
    });
    // Verify a small batch concurrently so a slow Paystack response cannot
    // block the marketplace worker for minutes.
    await Promise.all(rows.map(async (row) => {
      try {
        const verified = await this.request<{ reference: string; status: string; transfer_code?: string }>(
          "/transfer/verify/" + encodeURIComponent(row.reference),
        );
        if (verified.reference !== row.reference) {
          this.logger.error(`Paystack returned a mismatched reference while reconciling withdrawal ${row.reference}.`);
        } else {
          const status = verified.status.toLowerCase();
          if (["success", "failed", "reversed"].includes(status)) {
            await this.applyVerifiedTransfer(row.reference, verified, status);
          }
        }
      } catch (error) {
        // In particular, a not-found response is not proof that Paystack never
        // accepted the original transfer. Keep the reservation for safe review.
        this.logger.warn(`Could not verify pending withdrawal ${row.reference}; it remains reserved: ${String(error)}`);
      } finally {
        // Rotate unresolved rows to the back of the bounded scan so older
        // ambiguous references cannot starve newer withdrawals.
        await this.prisma.providerWalletWithdrawal.updateMany({
          where: { id: row.id, status: row.status },
          data: { updatedAt: new Date() },
        }).catch((error) => this.logger.warn(`Could not reschedule withdrawal reconciliation ${row.reference}: ${String(error)}`));
      }
    }));
  }

  private async reconcile(reference: string, expected: string) {
    const verified = await this.request<{ reference: string; status: string; transfer_code?: string }>(
      "/transfer/verify/" + encodeURIComponent(reference),
    );
    if (verified.reference !== reference) throw new ForbiddenException("Paystack transfer reference mismatch.");
    if (verified.status.toLowerCase() !== expected || !["success", "failed", "reversed"].includes(expected)) return;
    await this.applyVerifiedTransfer(reference, verified, expected);
  }

  private async applyVerifiedTransfer(
    reference: string,
    verified: { reference: string; status: string; transfer_code?: string },
    expected: string,
  ) {
    if (verified.reference !== reference) throw new ForbiddenException("Paystack transfer reference mismatch.");
    const status = verified.status.toLowerCase();
    if (status !== expected || !["success", "failed", "reversed"].includes(status)) return;
    const withdrawal = await this.prisma.providerWalletWithdrawal.findUnique({ where: { reference } });
    if (!withdrawal) return;
    const eligibleStatuses = status === "reversed"
      ? ["PENDING", "PROCESSING", "COMPLETED"]
      : ["PENDING", "PROCESSING"];
    if (!eligibleStatuses.includes(withdrawal.status)) return;
    await this.prisma.$transaction(async tx => {
      const claimed = await tx.providerWalletWithdrawal.updateMany({
        where: { id: withdrawal.id, status: withdrawal.status },
        data: { status: status === "success" ? "COMPLETED" : status === "reversed" ? "REVERSED" : "FAILED",
          transferCode: verified.transfer_code ?? withdrawal.transferCode,
          ...(status === "success" ? { completedAt: new Date() } : { failedAt: new Date(), failureReason: "Paystack transfer " + status + "." }) },
      });
      if (claimed.count !== 1) return;
      const wallet = await tx.providerWallet.findUniqueOrThrow({ where: { id: withdrawal.walletId } });
      if (status === "success") {
        await tx.providerWallet.update({ where: { id: wallet.id }, data: { pendingBalance: { decrement: withdrawal.amount } } });
        await tx.providerWalletTransaction.create({ data: {
          walletId: wallet.id, type: "WITHDRAWAL_PAID", status: "COMPLETED", amount: -withdrawal.amount, currency: "ZAR",
          balanceAfter: wallet.availableBalance, description: "Paystack bank withdrawal completed",
          idempotencyKey: "withdrawal-paid:" + reference, metadata: { reference },
        }});
      } else {
        const wasCompleted = withdrawal.status === "COMPLETED";
        const updated = await tx.providerWallet.update({ where: { id: wallet.id }, data: {
          ...(!wasCompleted ? { pendingBalance: { decrement: withdrawal.amount } } : {}),
          availableBalance: { increment: withdrawal.amount },
        }});
        await tx.providerWalletTransaction.create({ data: {
          walletId: wallet.id, type: "WITHDRAWAL_RETURNED", status: "COMPLETED", amount: withdrawal.amount, currency: "ZAR",
          balanceAfter: updated.availableBalance, description: "Withdrawal returned to wallet (" + status + ")",
          idempotencyKey: "withdrawal-returned:" + reference, metadata: { reference, status },
        }});
      }
    });
  }
}
