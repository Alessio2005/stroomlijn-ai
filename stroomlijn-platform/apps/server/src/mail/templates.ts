import type { EmailMessage } from './mailer.js';

/**
 * De sjablonen.
 *
 * Geen sjabloonmotor en geen afbeeldingen. E-mailclients zijn niet te vertrouwen
 * met moderne CSS, en elke externe afbeelding is een verzoek naar onze server op
 * het moment dat iemand zijn mail opent — bij een herstelmail is dat precies het
 * soort telemetrie dat je niet wilt hebben.
 *
 * Elke tekst bestaat in twee vormen. De platte-tekstversie is niet de restpost:
 * die is wat er overblijft in een spamfilter, een screenreader of een
 * doorgestuurd bericht.
 */

const BRAND = 'Stroomlijn AI';

/** Naam van een klant kan alles bevatten; ongeëscapet in HTML is dat injectie. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

interface LayoutInput {
  readonly heading: string;
  readonly paragraphs: readonly string[];
  readonly action?: { readonly label: string; readonly url: string };
  readonly footnote?: string;
}

function layout(input: LayoutInput): string {
  const paragraphs = input.paragraphs
    .map((text) => `<p style="margin:0 0 16px;line-height:1.6;color:#1f2933;">${text}</p>`)
    .join('');

  const button =
    input.action === undefined
      ? ''
      : `<p style="margin:24px 0;">
           <a href="${escapeHtml(input.action.url)}"
              style="display:inline-block;padding:12px 24px;background:#0f766e;color:#ffffff;
                     text-decoration:none;border-radius:6px;font-weight:600;">
             ${escapeHtml(input.action.label)}
           </a>
         </p>
         <p style="margin:0 0 16px;line-height:1.6;color:#52606d;font-size:13px;">
           Werkt de knop niet? Plak deze link in je browser:<br>
           <span style="word-break:break-all;">${escapeHtml(input.action.url)}</span>
         </p>`;

  const footnote =
    input.footnote === undefined
      ? ''
      : `<p style="margin:24px 0 0;padding-top:16px;border-top:1px solid #e4e7eb;
                   line-height:1.6;color:#52606d;font-size:13px;">${input.footnote}</p>`;

  return `<!doctype html>
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${escapeHtml(input.heading)}</title></head>
<body style="margin:0;padding:24px;background:#f5f7fa;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:10px;
         border:1px solid #e4e7eb;" cellpadding="0" cellspacing="0" width="100%">
    <tr><td style="padding:32px;">
      <p style="margin:0 0 24px;font-weight:700;font-size:18px;color:#0f766e;">${BRAND}</p>
      <h1 style="margin:0 0 16px;font-size:20px;color:#102a43;">${escapeHtml(input.heading)}</h1>
      ${paragraphs}
      ${button}
      ${footnote}
    </td></tr>
  </table>
</body></html>`;
}

function plain(lines: readonly string[]): string {
  return `${lines.join('\n')}\n\n— ${BRAND}\n`;
}

/* -------------------------------------------------------------------------- */

export function passwordResetEmail(input: {
  readonly name: string;
  readonly url: string;
  readonly expiresMinutes: number;
}): EmailMessage {
  const naam = escapeHtml(input.name);
  return {
    to: '',
    tag: 'wachtwoord-herstel',
    subject: 'Stel je Stroomlijn-wachtwoord opnieuw in',
    htmlBody: layout({
      heading: 'Wachtwoord opnieuw instellen',
      paragraphs: [
        `Hallo ${naam},`,
        'Je hebt gevraagd om je wachtwoord opnieuw in te stellen. Klik op de knop hieronder om een nieuw wachtwoord te kiezen.',
        `Deze link is <strong>${input.expiresMinutes} minuten</strong> geldig en werkt één keer.`,
      ],
      action: { label: 'Nieuw wachtwoord kiezen', url: input.url },
      footnote:
        'Heb je dit niet zelf aangevraagd? Dan hoef je niets te doen — je wachtwoord blijft ongewijzigd. ' +
        'Gebeurt het vaker, laat het ons dan weten.',
    }),
    textBody: plain([
      `Hallo ${input.name},`,
      '',
      'Je hebt gevraagd om je Stroomlijn-wachtwoord opnieuw in te stellen.',
      'Open deze link om een nieuw wachtwoord te kiezen:',
      '',
      input.url,
      '',
      `De link is ${input.expiresMinutes} minuten geldig en werkt één keer.`,
      '',
      'Heb je dit niet zelf aangevraagd? Dan hoef je niets te doen; je wachtwoord blijft ongewijzigd.',
    ]),
  };
}

export function emailVerificationEmail(input: {
  readonly name: string;
  readonly url: string;
  readonly expiresHours: number;
}): EmailMessage {
  const naam = escapeHtml(input.name);
  return {
    to: '',
    tag: 'e-mail-bevestigen',
    subject: 'Bevestig je e-mailadres bij Stroomlijn',
    htmlBody: layout({
      heading: 'Bevestig je e-mailadres',
      paragraphs: [
        `Hallo ${naam},`,
        'Nog één klik en je omgeving is compleet. We bevestigen je adres zodat we je kunnen bereiken als een automatisering stilvalt — en zodat wachtwoordherstel werkt.',
        `Deze link is <strong>${input.expiresHours} uur</strong> geldig.`,
      ],
      action: { label: 'E-mailadres bevestigen', url: input.url },
    }),
    textBody: plain([
      `Hallo ${input.name},`,
      '',
      'Bevestig je e-mailadres bij Stroomlijn met deze link:',
      '',
      input.url,
      '',
      `De link is ${input.expiresHours} uur geldig.`,
    ]),
  };
}

const ROLE_LABEL: Readonly<Record<string, string>> = {
  admin: 'beheerder',
  member: 'medewerker',
  viewer: 'meekijker',
};

export function invitationEmail(input: {
  readonly inviterName: string;
  readonly tenantName: string;
  readonly role: string;
  readonly url: string;
  readonly expiresDays: number;
}): EmailMessage {
  const uitnodiger = escapeHtml(input.inviterName);
  const bedrijf = escapeHtml(input.tenantName);
  const rol = ROLE_LABEL[input.role] ?? input.role;
  return {
    to: '',
    tag: 'uitnodiging',
    subject: `${input.inviterName} nodigt je uit voor ${input.tenantName} op Stroomlijn`,
    htmlBody: layout({
      heading: `Uitnodiging voor ${bedrijf}`,
      paragraphs: [
        `${uitnodiger} heeft je uitgenodigd om mee te werken in de Stroomlijn-omgeving van <strong>${bedrijf}</strong>, als ${escapeHtml(rol)}.`,
        'Je kiest zelf je wachtwoord; niemand anders krijgt het te zien.',
        `Deze uitnodiging verloopt over <strong>${input.expiresDays} dagen</strong>.`,
      ],
      action: { label: 'Uitnodiging accepteren', url: input.url },
      footnote: 'Ken je de afzender niet? Negeer dit bericht dan; er gebeurt niets zolang je de link niet opent.',
    }),
    textBody: plain([
      `${input.inviterName} heeft je uitgenodigd voor de Stroomlijn-omgeving van ${input.tenantName}, als ${rol}.`,
      '',
      'Accepteer de uitnodiging via deze link en kies zelf je wachtwoord:',
      '',
      input.url,
      '',
      `De uitnodiging verloopt over ${input.expiresDays} dagen.`,
    ]),
  };
}

/**
 * Beveiligingsmelding.
 *
 * Deze mail is geen bevestiging voor de gebruiker maar een alarm voor het geval
 * hij het níét zelf was. Daarom wordt hij ook verstuurd als de handeling gelukt
 * is, en staat er expliciet in wat te doen als je dit niet herkent.
 */
export function securityNoticeEmail(input: {
  readonly name: string;
  readonly event: 'totp_enabled' | 'totp_disabled' | 'password_changed';
  readonly at: Date;
}): EmailMessage {
  const naam = escapeHtml(input.name);
  const wanneer = input.at.toLocaleString('nl-NL', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Europe/Amsterdam' });

  const wording: Readonly<Record<typeof input.event, { subject: string; heading: string; body: string }>> = {
    totp_enabled: {
      subject: 'Tweefactorauthenticatie ingeschakeld',
      heading: 'Tweefactorauthenticatie staat aan',
      body: 'Vanaf nu vraagt Stroomlijn bij het inloggen om een code uit je authenticator-app.',
    },
    totp_disabled: {
      subject: 'Tweefactorauthenticatie uitgeschakeld',
      heading: 'Tweefactorauthenticatie staat uit',
      body: 'Inloggen kan vanaf nu weer met alleen je wachtwoord.',
    },
    password_changed: {
      subject: 'Je wachtwoord is gewijzigd',
      heading: 'Je wachtwoord is gewijzigd',
      body: 'Alle openstaande sessies zijn beëindigd; je moet opnieuw inloggen op je andere apparaten.',
    },
  };
  const text = wording[input.event];

  return {
    to: '',
    tag: `beveiliging-${input.event}`,
    subject: `${text.subject} — Stroomlijn`,
    htmlBody: layout({
      heading: text.heading,
      paragraphs: [`Hallo ${naam},`, escapeHtml(text.body), `Dit gebeurde op ${escapeHtml(wanneer)}.`],
      footnote:
        'Was jij dit niet? Stel dan direct je wachtwoord opnieuw in en neem contact met ons op. ' +
        'Iemand anders heeft dan toegang tot je account.',
    }),
    textBody: plain([
      `Hallo ${input.name},`,
      '',
      text.body,
      `Dit gebeurde op ${wanneer}.`,
      '',
      'Was jij dit niet? Stel direct je wachtwoord opnieuw in en neem contact met ons op.',
    ]),
  };
}
