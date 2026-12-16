import { Controller, Get, HttpCode, Post, Query, Req, Res } from "@nestjs/common";
import { PaystackService } from "./paystack.service";

type PaystackWebhookRequest = { rawBody?: Buffer };
type HtmlResponse = { type(contentType: string): HtmlResponse; send(body: string): void };

@Controller("marketplace/payments/paystack")
export class PaystackPublicController {
  constructor(private readonly paystack: PaystackService) {}

  @Get("callback")
  callback(@Query("reference") reference: string | undefined, @Res() response: HtmlResponse) {
    response.type("text/html").send(this.paystack.callbackHtml(reference));
  }

  @Post("webhook")
  @HttpCode(200)
  async webhook(
    @Req() request: PaystackWebhookRequest,
    @Query() _query: Record<string, string>,
    @Res({ passthrough: true }) _response: unknown,
    @Req() signatureRequest: PaystackWebhookRequest & { headers?: Record<string, string | string[] | undefined> },
    @Req() eventRequest: PaystackWebhookRequest & { body?: { event?: string; data?: { reference?: string; id?: number; status?: string } } },
  ) {
    const header = signatureRequest.headers?.["x-paystack-signature"];
    const signature = Array.isArray(header) ? header[0] : header;
    return this.paystack.handleWebhook(request.rawBody, signature, eventRequest.body ?? {});
  }
}
