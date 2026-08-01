import { WorkerEntrypoint } from "cloudflare:workers";

export type CapturedEmail = {
  readonly subject: string;
  readonly text: string;
  readonly to: string;
};

export default class CapturedEmailWorker
  extends WorkerEntrypoint<MockEmailEnv> {
  async send(message: unknown): Promise<{ readonly messageId: string }> {
    const captured = capture_email(message);

    await this.env.EMAIL_MESSAGES.put("latest", JSON.stringify(captured));
    return { messageId: "test-email-message" };
  }

  async get_latest_email(): Promise<CapturedEmail | null> {
    const value = await this.env.EMAIL_MESSAGES.get("latest", "json");

    if (!is_record(value)) {
      return null;
    }

    if (
      typeof value.subject !== "string" ||
      typeof value.text !== "string" ||
      typeof value.to !== "string"
    ) {
      throw new Error("captured email storage contains an invalid message");
    }

    return {
      subject: value.subject,
      text: value.text,
      to: value.to,
    };
  }
}

function capture_email(message: unknown): CapturedEmail {
  if (!is_record(message)) {
    throw new Error("email binding received a non-object message");
  }

  if (
    typeof message.subject !== "string" ||
    typeof message.text !== "string" ||
    typeof message.to !== "string"
  ) {
    throw new Error(
      `email binding received invalid fields: ${JSON.stringify(message)}`,
    );
  }

  return {
    subject: message.subject,
    text: message.text,
    to: message.to,
  };
}

function is_record(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
