import { PayOS } from "@payos/node";
import {
  payosLinkExpiredAtUnix,
  type PayosWebhookData,
} from "../../common/domain/payment";

export const PAYMENT_PROVIDER = Symbol("PAYMENT_PROVIDER");

export type CreateLinkInput = {
  orderCode: number;
  amount: number;
  description: string;
  expiresAt: Date;
};
export type CreatedLink = { checkoutUrl: string; paymentLinkId: string | null };

/** Provider not configured or unreachable: callers answer 503. */
export class PaymentProviderUnavailable extends Error {}
/**
 * PayOS already has a payment link for this orderCode on the channel
 * (code 231), e.g. created by another environment sharing the channel.
 * The caller should retry with a fresh orderCode.
 */
export class PaymentOrderCodeTaken extends PaymentProviderUnavailable {}
const PAYOS_ORDER_CODE_TAKEN = "231";
/** Webhook body failed signature/shape verification: callers answer 400. */
export class InvalidWebhookSignature extends Error {}

export interface PaymentProvider {
  readonly name: string;
  isConfigured(): boolean;
  createPaymentLink(input: CreateLinkInput): Promise<CreatedLink>;
  createPaymentLinkForConfig?(
    input: CreateLinkInput,
    config: PayosConfig,
  ): Promise<CreatedLink>;
  /** Verifies the raw webhook signature and returns the signed data. */
  verifyWebhook(body: unknown): Promise<PayosWebhookData>;
  verifyWebhookForConfig?(
    body: unknown,
    config: PayosConfig,
  ): Promise<PayosWebhookData>;
}

export type PayosConfig = {
  clientId: string;
  apiKey: string;
  checksumKey: string;
  returnUrl: string;
  cancelUrl: string;
};

export function payosConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): PayosConfig | null {
  const config = {
    clientId: env.PAYOS_CLIENT_ID?.trim() || "",
    apiKey: env.PAYOS_API_KEY?.trim() || "",
    checksumKey: env.PAYOS_CHECKSUM_KEY?.trim() || "",
    returnUrl: env.PAYOS_RETURN_URL?.trim() || "",
    cancelUrl: env.PAYOS_CANCEL_URL?.trim() || "",
  };
  return Object.values(config).every(Boolean) ? config : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** PayOS adapter on `@payos/node` v2 (`new PayOS({clientId, apiKey, checksumKey})`). */
export class PayosPaymentProvider implements PaymentProvider {
  readonly name = "payos";
  protected readonly client: PayOS | null;

  constructor(protected readonly config: PayosConfig | null) {
    this.client = config
      ? new PayOS({
          clientId: config.clientId,
          apiKey: config.apiKey,
          checksumKey: config.checksumKey,
          logger: null,
          maxRetries: 0,
          timeout: 10_000,
        })
      : null;
  }

  static fromEnv() {
    return new PayosPaymentProvider(payosConfigFromEnv());
  }

  isConfigured() {
    return this.client !== null;
  }

  protected requireClient() {
    if (!this.client || !this.config)
      throw new PaymentProviderUnavailable(
        "Cổng thanh toán chưa được cấu hình",
      );
    return { client: this.client, config: this.config };
  }

  async createPaymentLink(input: CreateLinkInput): Promise<CreatedLink> {
    const { client, config } = this.requireClient();
    return this.createLinkWithClient(client, config, input);
  }

  async createPaymentLinkForConfig(
    input: CreateLinkInput,
    config: PayosConfig,
  ): Promise<CreatedLink> {
    const client = new PayOS({
      clientId: config.clientId,
      apiKey: config.apiKey,
      checksumKey: config.checksumKey,
      logger: null,
      maxRetries: 0,
      timeout: 10_000,
    });
    return this.createLinkWithClient(client, config, input);
  }

  private async createLinkWithClient(
    client: PayOS,
    config: PayosConfig,
    input: CreateLinkInput,
  ): Promise<CreatedLink> {
    try {
      const link = await client.paymentRequests.create({
        orderCode: input.orderCode,
        amount: input.amount,
        description: input.description,
        returnUrl: config.returnUrl,
        cancelUrl: config.cancelUrl,
        expiredAt: payosLinkExpiredAtUnix(input.expiresAt, new Date()),
      });
      if (!link?.checkoutUrl) throw new Error("PayOS returned no checkoutUrl");
      return {
        checkoutUrl: link.checkoutUrl,
        paymentLinkId: link.paymentLinkId || null,
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "PayOS request failed";
      if (
        error !== null &&
        typeof error === "object" &&
        "code" in error &&
        String((error as { code: unknown }).code) === PAYOS_ORDER_CODE_TAKEN
      )
        throw new PaymentOrderCodeTaken(message);
      throw new PaymentProviderUnavailable(message);
    }
  }

  async verifyWebhook(body: unknown): Promise<PayosWebhookData> {
    const { client } = this.requireClient();
    return this.verifyWebhookWithClient(client, body);
  }

  async verifyWebhookForConfig(
    body: unknown,
    config: PayosConfig,
  ): Promise<PayosWebhookData> {
    const client = new PayOS({
      clientId: config.clientId,
      apiKey: config.apiKey,
      checksumKey: config.checksumKey,
      logger: null,
      maxRetries: 0,
      timeout: 10_000,
    });
    return this.verifyWebhookWithClient(client, body);
  }

  private async verifyWebhookWithClient(
    client: PayOS,
    body: unknown,
  ): Promise<PayosWebhookData> {
    if (
      !isRecord(body) ||
      !isRecord(body.data) ||
      typeof body.signature !== "string"
    )
      throw new InvalidWebhookSignature("Webhook không đúng định dạng");
    try {
      const data = await client.webhooks.verify(
        body as unknown as Parameters<PayOS["webhooks"]["verify"]>[0],
      );
      return data as unknown as PayosWebhookData;
    } catch {
      throw new InvalidWebhookSignature("Chữ ký webhook không hợp lệ");
    }
  }
}
