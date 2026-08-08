import type { Database } from '../db/pool.js';
import { mailDeliveries } from '../observability/metrics.js';
import { MailError, type EmailMessage, type Mailer } from './mailer.js';

/**
 * Versturen én vastleggen.
 *
 * Twee dingen zitten hier bewust in elkaar. Elke verzending schrijft een regel
 * in `outbound_emails` — zónder de inhoud, want die bevat de herstellink. Wat er
 * wél staat is genoeg om de vraag "ik heb niets ontvangen" te beantwoorden
 * zonder bij de klant in te loggen.
 *
 * En: `deliver` gooit niet. Een mislukte verzending mag de handeling eromheen
 * niet terugdraaien. Wie een wachtwoord opnieuw instelt terwijl Postmark plat
 * ligt, moet niet ook nog een 500 krijgen — het token is geldig, de mail komt
 * later of via een tweede poging. De aanroeper krijgt het resultaat terug en
 * beslist zelf of dat zichtbaar moet zijn.
 */

export type DeliveryStatus = 'sent' | 'failed' | 'skipped';

export interface DeliveryResult {
  readonly status: DeliveryStatus;
  readonly messageId: string | null;
  readonly error: string | null;
}

export interface MailServiceDependencies {
  readonly mailer: Mailer;
  readonly database: Database;
  readonly log?: (level: 'info' | 'warn' | 'error', message: string, detail?: Record<string, unknown>) => void;
}

export class MailService {
  private readonly mailer: Mailer;
  private readonly database: Database;
  private readonly log: NonNullable<MailServiceDependencies['log']>;

  constructor(dependencies: MailServiceDependencies) {
    this.mailer = dependencies.mailer;
    this.database = dependencies.database;
    this.log = dependencies.log ?? ((): void => undefined);
  }

  /** Is er een echt bezorgkanaal ingericht? */
  get delivers(): boolean {
    return this.mailer.delivers;
  }

  async deliver(input: {
    readonly tenantId: string;
    readonly to: string;
    readonly message: EmailMessage;
  }): Promise<DeliveryResult> {
    const message: EmailMessage = { ...input.message, to: input.to };

    let result: DeliveryResult;
    if (!this.mailer.delivers) {
      // Geen token ingesteld. Dat is geen fout maar wel iets om te zien: in
      // productie betekent het dat niemand ooit een herstelmail krijgt.
      await this.mailer.send(message);
      result = { status: 'skipped', messageId: null, error: 'Er is geen e-mailkanaal ingericht' };
      this.log('warn', 'e-mail niet verzonden: geen kanaal ingericht', {
        to: input.to,
        template: message.tag,
      });
    } else {
      try {
        const sent = await this.mailer.send(message);
        result = { status: 'sent', messageId: sent.messageId, error: null };
      } catch (error) {
        const detail =
          error instanceof MailError
            ? `${error.message} (status ${error.status}${error.providerCode === null ? '' : `, code ${error.providerCode}`})`
            : (error as Error).message;
        result = { status: 'failed', messageId: null, error: detail.slice(0, 500) };
        this.log('error', 'verzenden van e-mail mislukte', { to: input.to, template: message.tag, detail });
      }
    }

    // Een oplopende `failed` hier is het eerste teken dat klanten hun
    // uitnodigingen en herstellinks niet krijgen — nog vóór iemand belt.
    mailDeliveries.inc({ template: message.tag, status: result.status });

    // Het logboek mag de handeling niet laten stranden; een volle schijf hoort
    // geen wachtwoordherstel te blokkeren.
    try {
      await this.database.withTenant(input.tenantId, (tx) =>
        tx.execute(
          `INSERT INTO outbound_emails (tenant_id, to_email, template, subject, status, provider_message_id, error)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            input.tenantId,
            input.to,
            message.tag,
            message.subject,
            result.status,
            result.messageId,
            result.error,
          ],
        ),
      );
    } catch (error) {
      this.log('error', 'vastleggen van verzonden e-mail mislukte', { detail: (error as Error).message });
    }

    return result;
  }
}
