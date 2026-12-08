import { PayOS } from "@payos/node";
import {
  type CreatedLink,
  type CreateLinkInput,
  PaymentOrderCodeTaken,
  PaymentProviderUnavailable,
  PayosPaymentProvider,
} from "../../src/modules/payments/payment-provider";

export const FAKE_PAYOS_CONFIG = {
  clientId: "test-client",
  apiKey: "test-api-key",
  checksumKey: "test-checksum-key-not-a-secret",
  returnUrl: "http://localhost:5173/payments/return",
  cancelUrl: "http://localhost:5173/payments/cancel",
};

/**
 * Real PayOS adapter (SDK signature verification) with the outbound
 * payment-link call replaced by an in-memory fake.
 */
export class FakePaymentProvider extends PayosPaymentProvider {
  readonly created: CreateLinkInput[] = [];
  failNext = false;
  disabled = false;
  /** Order codes PayOS reports as already used (code 231) on this channel. */
  readonly rejected: number[] = [];
  takenTimes = 0;
  private readonly signer = new PayOS({
    clientId: FAKE_PAYOS_CONFIG.clientId,
    apiKey: FAKE_PAYOS_CONFIG.apiKey,
    checksumKey: FAKE_PAYOS_CONFIG.checksumKey,
    logger: null,
  });

  constructor(configured = true) {
    super(configured ? FAKE_PAYOS_CONFIG : null);
  }

  override isConfigured() {
    return !this.disabled && super.isConfigured();
  }

  override async createPaymentLink(
    input: CreateLinkInput,
  ): Promise<CreatedLink> {
    this.requireClient();
    if (this.failNext) {
      this.failNext = false;
      throw new PaymentProviderUnavailable("fake provider down");
    }
    if (this.takenTimes > 0) {
      this.takenTimes -= 1;
      this.rejected.push(input.orderCode);
      throw new PaymentOrderCodeTaken("Đơn thanh toán đã tồn tại (code: 231)");
    }
    this.created.push(input);
    return {
      checkoutUrl: `https://pay.payos.test/web/${input.orderCode}`,
      paymentLinkId: `link-${input.orderCode}`,
    };
  }

  /** Builds a PayOS webhook body signed with the test checksum key. */
  async signedWebhook(
    data: Record<string, unknown>,
    top: { code?: string; success?: boolean } = {},
  ) {
    const full = {
      accountNumber: "12345678",
      description: "DATSAN",
      reference: "FT0001",
      transactionDateTime: "2030-01-07 17:01:00",
      currency: "VND",
      paymentLinkId: "link",
      code: "00",
      desc: "success",
      counterAccountBankId: "",
      counterAccountBankName: "",
      counterAccountName: "",
      counterAccountNumber: "",
      virtualAccountName: "",
      virtualAccountNumber: "",
      ...data,
    };
    const signature = await this.signer.crypto.createSignatureFromObj(
      full,
      FAKE_PAYOS_CONFIG.checksumKey,
    );
    return {
      code: top.code ?? "00",
      desc: "success",
      success: top.success ?? true,
      data: full,
      signature: signature!,
    };
  }
}
