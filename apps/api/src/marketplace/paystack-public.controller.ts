import { Controller, Get, HttpCode, Post, Query, Req, Res } from "@nestjs/common";
import { PaystackService } from "./paystack.service";

type PaystackWebhookRequest = {
  rawBody?: Buffer;
  headers?: Record<string, string | string[] | undefined>;
  body?: { event?: string; data?: { reference?: string; id?: number; status?: string } };
};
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
  webhook(@Req() request: PaystackWebhookRequest) {
    const header = request.headers?.["x-paystack-signature"];
    const signature = Array.isArray(header) ? header[0] : header;
    return this.paystack.handleWebhook(request.rawBody, signature, request.body ?? {});
  }
}
