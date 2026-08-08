/**
 * Uitgaande e-mail.
 *
 * Het platform verstuurt uitsluitend transactionele berichten: een herstellink,
 * een bevestiging, een uitnodiging, een beveiligingsmelding. Geen nieuwsbrieven.
 * Dat verschil is niet cosmetisch — het bepaalt de message stream bij Postmark
 * en daarmee de aflevering. Transactionele post die op een marketingstroom wordt
 * verzonden, komt trager en slechter aan.
 *
 * Er zijn drie implementaties, en dat is met opzet:
 *
 *  - `PostmarkMailer`  — productie.
 *  - `LoggingMailer`   — lokaal zonder token: schrijft naar het log in plaats van
 *    de verzending stilzwijgend te laten mislukken. Een ontwikkelaar kan de link
 *    dan uit de console halen.
 *  - `RecordingMailer` — tests: bewaart de berichten zodat er op de inhoud
 *    getoetst kan worden.
 */

export interface EmailMessage {
  readonly to: string;
  readonly subject: string;
  readonly textBody: string;
  readonly htmlBody: string;
  /** Groepeert berichten in de statistieken van Postmark. */
  readonly tag: string;
}

export interface SendResult {
  readonly messageId: string | null;
}

export interface Mailer {
  readonly id: string;
  /** Is er echt een bezorgkanaal, of verdwijnt de post in het log? */
  readonly delivers: boolean;
  send(message: EmailMessage): Promise<SendResult>;
}

export class MailError extends Error {
  readonly status: number;
  readonly providerCode: number | null;

  constructor(message: string, status: number, providerCode: number | null) {
    super(message);
    this.name = 'MailError';
    this.status = status;
    this.providerCode = providerCode;
  }
}

export interface PostmarkOptions {
  readonly token: string;
  readonly from: string;
  readonly replyTo: string | undefined;
  readonly messageStream: string;
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
  readonly fetch?: (input: string, init: RequestInit) => Promise<Response>;
}

export class PostmarkMailer implements Mailer {
  readonly id = 'postmark';
  readonly delivers = true;

  private readonly options: PostmarkOptions;
  private readonly fetchImpl: (input: string, init: RequestInit) => Promise<Response>;

  constructor(options: PostmarkOptions) {
    this.options = options;
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  }

  async send(message: EmailMessage): Promise<SendResult> {
    const base = (this.options.baseUrl ?? 'https://api.postmarkapp.com').replace(/\/$/, '');

    let response: Response;
    try {
      response = await this.fetchImpl(`${base}/email`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          'X-Postmark-Server-Token': this.options.token,
        },
        body: JSON.stringify({
          From: this.options.from,
          To: message.to,
          Subject: message.subject,
          TextBody: message.textBody,
          HtmlBody: message.htmlBody,
          MessageStream: this.options.messageStream,
          Tag: message.tag,
          ...(this.options.replyTo === undefined ? {} : { ReplyTo: this.options.replyTo }),
          // Postmark's open tracking plakt een pixel in de HTML. Bij een
          // herstelmail is dat het volgen van iemands beveiligingshandeling —
          // dat willen we niet weten en het hoort niet bij transactionele post.
          TrackOpens: false,
          TrackLinks: 'None',
        }),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000),
      });
    } catch (error) {
      throw new MailError(`Postmark was niet bereikbaar: ${(error as Error).message}`, 503, null);
    }

    const text = await response.text();
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // Postmark antwoordt altijd met JSON; iets anders is een storing of een
      // proxy ertussen. De ruwe tekst is dan de enige aanwijzing.
      if (!response.ok) throw new MailError(`Postmark gaf HTTP ${response.status}: ${text.slice(0, 200)}`, response.status, null);
    }

    const errorCode = typeof payload['ErrorCode'] === 'number' ? payload['ErrorCode'] : null;
    if (!response.ok || (errorCode !== null && errorCode !== 0)) {
      const detail = typeof payload['Message'] === 'string' ? payload['Message'] : text.slice(0, 200);
      throw new MailError(`Postmark weigerde het bericht: ${detail}`, response.status, errorCode);
    }

    return { messageId: typeof payload['MessageID'] === 'string' ? payload['MessageID'] : null };
  }
}

/** Geen token ingesteld: het bericht gaat naar het log, niet de wereld in. */
export class LoggingMailer implements Mailer {
  readonly id = 'log';
  readonly delivers = false;

  constructor(private readonly write: (message: EmailMessage) => void) {}

  async send(message: EmailMessage): Promise<SendResult> {
    this.write(message);
    return { messageId: null };
  }
}

/** Voor tests: bewaart alles wat er verstuurd zou zijn. */
export class RecordingMailer implements Mailer {
  readonly id = 'recording';
  readonly delivers = true;
  readonly sent: EmailMessage[] = [];

  async send(message: EmailMessage): Promise<SendResult> {
    this.sent.push(message);
    return { messageId: `test-${this.sent.length}` };
  }

  /** Het laatste bericht aan dit adres; handig in tests. */
  lastTo(email: string): EmailMessage | undefined {
    return [...this.sent].reverse().find((message) => message.to.toLowerCase() === email.toLowerCase());
  }

  clear(): void {
    this.sent.length = 0;
  }
}
