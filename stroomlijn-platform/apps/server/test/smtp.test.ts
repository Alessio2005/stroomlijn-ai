import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { MailError, type EmailMessage } from '../src/mail/mailer.js';
import {
  SmtpMailer,
  buildMimeMessage,
  encodeHeader,
  envelopeAddress,
  stuffDots,
  type SmtpConnection,
  type SmtpOptions,
  type SmtpReply,
} from '../src/mail/smtp.js';

/**
 * De eigen SMTP-client.
 *
 * Dit bestaat zodat het platform te draaien is zonder account bij een
 * commerciele maildienst. De tests hieronder gaan daarom over twee dingen: dat
 * het protocol correct gevoerd wordt, en dat de dingen die stilletjes mis
 * kunnen gaan — een punt op een eigen regel, een nieuwe regel in een onderwerp,
 * inloggegevens over een onversleutelde verbinding — dat niet doen.
 */

const BERICHT: EmailMessage = {
  to: 'klant@voorbeeld.nl',
  subject: 'Uw wachtwoord opnieuw instellen',
  textBody: 'Klik op de link.',
  htmlBody: '<p>Klik op de link.</p>',
  tag: 'wachtwoord-herstel',
};

/** Een nagebootste server die een vast script afwerkt en alles onthoudt. */
function nepServer(antwoorden: readonly (number | [number, string])[]): {
  connection: SmtpConnection;
  verzonden: string[];
} {
  const verzonden: string[] = [];
  const wachtrij = [...antwoorden];
  const volgende = (): SmtpReply => {
    const item = wachtrij.shift();
    if (item === undefined) throw new Error('de test heeft geen antwoord meer klaarstaan');
    return typeof item === 'number' ? { code: item, text: `${item} ok` } : { code: item[0], text: item[1] };
  };

  return {
    verzonden,
    connection: {
      async command(line) {
        verzonden.push(line);
        return volgende();
      },
      async read() {
        return volgende();
      },
      async upgrade() {
        verzonden.push('<TLS>');
      },
      close() {
        verzonden.push('<CLOSE>');
      },
    },
  };
}

function opties(overrides: Partial<SmtpOptions> = {}): SmtpOptions {
  return {
    host: 'mail.voorbeeld.nl',
    port: 587,
    from: 'Stroomlijn <post@stroomlijn.ai>',
    replyTo: undefined,
    username: undefined,
    password: undefined,
    security: 'starttls',
    ...overrides,
  };
}

describe('Adressen en opmaak', () => {
  it('haalt het kale adres uit een weergavenaam', () => {
    expect(envelopeAddress('Stroomlijn <post@stroomlijn.ai>')).toBe('post@stroomlijn.ai');
    expect(envelopeAddress('post@stroomlijn.ai')).toBe('post@stroomlijn.ai');
  });

  it('verdubbelt een punt aan het begin van een regel', () => {
    // Een losse punt sluit het bericht af. Zonder verdubbeling zou de rest van
    // de tekst als SMTP-commando's binnenkomen.
    expect(stuffDots('regel\r\n.\r\nmeer')).toBe('regel\r\n..\r\nmeer');
    expect(stuffDots('.begin')).toBe('..begin');
  });

  it('laat een punt midden in een regel met rust', () => {
    expect(stuffDots('bedrag 12.50')).toBe('bedrag 12.50');
  });

  it('codeert niet-ASCII in een onderwerp', () => {
    const gecodeerd = encodeHeader('Betaling van €149,00 ontvangen');
    expect(gecodeerd.startsWith('=?UTF-8?B?')).toBe(true);
    expect(Buffer.from(gecodeerd.slice(10, -2), 'base64').toString('utf8')).toBe(
      'Betaling van €149,00 ontvangen',
    );
  });

  it('laat een gewoon ASCII-onderwerp ongemoeid', () => {
    expect(encodeHeader('Wachtwoord herstellen')).toBe('Wachtwoord herstellen');
  });

  it('houdt een nieuwe regel uit de headers', () => {
    // Anders schrijft de afzender zijn eigen extra headers bij: een Bcc naar
    // zichzelf is dan een kwestie van een \n in een onderwerp.
    const mime = buildMimeMessage({
      from: 'post@stroomlijn.ai',
      replyTo: undefined,
      message: { ...BERICHT, subject: 'Hallo\r\nBcc: aanvaller@elders.nl' },
    });
    const koppen = mime.split('\r\n\r\n')[0]?.split('\r\n') ?? [];
    // De tekst mag in het onderwerp blijven staan; wat niet mag is dat er een
    // eigen kopregel van gemaakt wordt.
    expect(koppen.some((regel) => regel.startsWith('Bcc:'))).toBe(false);
    expect(koppen.filter((regel) => regel.startsWith('Subject:'))).toHaveLength(1);
  });
});

describe('MIME-bericht', () => {
  const mime = buildMimeMessage({
    from: 'Stroomlijn <post@stroomlijn.ai>',
    replyTo: 'antwoord@stroomlijn.ai',
    message: BERICHT,
    date: new Date('2026-08-18T09:00:00Z'),
    boundary: 'GRENS',
    messageId: '<vast@stroomlijn.ai>',
  });

  it('bevat beide varianten in een multipart/alternative', () => {
    expect(mime).toContain('Content-Type: multipart/alternative; boundary="GRENS"');
    expect(mime).toContain('Content-Type: text/plain; charset=utf-8');
    expect(mime).toContain('Content-Type: text/html; charset=utf-8');
    expect(mime).toContain('Klik op de link.');
    expect(mime).toContain('<p>Klik op de link.</p>');
    expect(mime.trimEnd().endsWith('--GRENS--')).toBe(true);
  });

  it('draagt afzender, ontvanger en antwoordadres', () => {
    expect(mime).toContain('From: Stroomlijn <post@stroomlijn.ai>');
    expect(mime).toContain('To: klant@voorbeeld.nl');
    expect(mime).toContain('Reply-To: antwoord@stroomlijn.ai');
  });

  it('gebruikt uitsluitend CRLF als regeleinde', () => {
    expect(/[^\r]\n/.test(mime)).toBe(false);
  });
});

describe('Het SMTP-gesprek', () => {
  it('voert de volledige dialoog met STARTTLS en AUTH', async () => {
    const server = nepServer([
      220, // begroeting
      250, // EHLO
      220, // STARTTLS
      250, // EHLO opnieuw
      334, // AUTH LOGIN
      334, // gebruikersnaam
      235, // wachtwoord
      250, // MAIL FROM
      250, // RCPT TO
      354, // DATA
      [250, '250 2.0.0 Ok: queued as 4ABCD12345'],
      221, // QUIT
    ]);

    const mailer = new SmtpMailer(
      opties({ username: 'postbus', password: 'geheim', connectImpl: async () => server.connection }),
    );
    const resultaat = await mailer.send(BERICHT);

    const stappen = server.verzonden;
    expect(stappen[0]).toBe('EHLO stroomlijn.ai');
    expect(stappen[1]).toBe('STARTTLS');
    expect(stappen[2]).toBe('<TLS>');
    // Opnieuw begroeten na de upgrade: de server mag dan andere mogelijkheden
    // aanbieden, en AUTH is er daar meestal een van.
    expect(stappen[3]).toBe('EHLO stroomlijn.ai');
    expect(stappen[4]).toBe('AUTH LOGIN');
    expect(Buffer.from(stappen[5] as string, 'base64').toString('utf8')).toBe('postbus');
    expect(Buffer.from(stappen[6] as string, 'base64').toString('utf8')).toBe('geheim');
    expect(stappen[7]).toBe('MAIL FROM:<post@stroomlijn.ai>');
    expect(stappen[8]).toBe('RCPT TO:<klant@voorbeeld.nl>');
    expect(stappen[9]).toBe('DATA');
    expect(stappen[10]).toContain('Subject:');
    expect(stappen[10]?.endsWith('\r\n.')).toBe(true);
    expect(stappen[11]).toBe('QUIT');
    expect(stappen.at(-1)).toBe('<CLOSE>');

    // Het queue-id is het enige waarmee een beheerder dit bericht terugvindt.
    expect(resultaat.messageId).toBe('4ABCD12345');
  });

  it('slaat AUTH over wanneer er geen inloggegevens zijn', async () => {
    const server = nepServer([220, 250, 220, 250, 250, 250, 354, 250, 221]);
    const mailer = new SmtpMailer(opties({ connectImpl: async () => server.connection }));
    await mailer.send(BERICHT);
    expect(server.verzonden).not.toContain('AUTH LOGIN');
  });

  it('slaat STARTTLS over bij implicit TLS', async () => {
    const server = nepServer([220, 250, 250, 250, 354, 250, 221]);
    const mailer = new SmtpMailer(
      opties({ port: 465, security: 'implicit', connectImpl: async () => server.connection }),
    );
    await mailer.send(BERICHT);
    expect(server.verzonden).not.toContain('STARTTLS');
    expect(server.verzonden).not.toContain('<TLS>');
  });

  it('stopt met een leesbare fout wanneer de server het wachtwoord weigert', async () => {
    const script: readonly (number | [number, string])[] = [
      220,
      250,
      220,
      250,
      334,
      334,
      [535, '535 5.7.8 Authentication credentials invalid'],
    ];
    const mailerVoor = (): SmtpMailer => {
      const server = nepServer([...script]);
      return new SmtpMailer(
        opties({ username: 'postbus', password: 'fout', connectImpl: async () => server.connection }),
      );
    };

    await expect(mailerVoor().send(BERICHT)).rejects.toThrowError(MailError);
    await expect(mailerVoor().send(BERICHT)).rejects.toThrowError(/wachtwoord/);
  });

  it('sluit de verbinding ook wanneer het misgaat', async () => {
    const server = nepServer([220, [500, '500 Syntax error']]);
    const mailer = new SmtpMailer(opties({ connectImpl: async () => server.connection }));
    await expect(mailer.send(BERICHT)).rejects.toThrowError(MailError);
    expect(server.verzonden).toContain('<CLOSE>');
  });

  it('laat een mislukte QUIT de verzending niet ongedaan maken', async () => {
    // Het bericht is al aangenomen; struikelen over het afscheid zou een
    // geslaagde verzending als mislukt rapporteren en tot een dubbele mail leiden.
    const server = nepServer([220, 250, 220, 250, 250, 250, 354, 250]);
    const mailer = new SmtpMailer(opties({ connectImpl: async () => server.connection }));
    await expect(mailer.send(BERICHT)).resolves.toBeDefined();
  });
});

describe('Configuratie van SMTP', () => {
  const basis = {
    NODE_ENV: 'test',
    STROOMLIJN_DATABASE_URL: 'postgresql://owner:pw@127.0.0.1:5432/stroomlijn_control',
    STROOMLIJN_APP_DATABASE_URL: 'postgresql://app:pw@127.0.0.1:5432/stroomlijn_control',
    STROOMLIJN_MASTER_KEY: 'a'.repeat(64),
    STROOMLIJN_JWT_SECRET: 'j'.repeat(48),
    STROOMLIJN_INTERNAL_TOKEN: 'i'.repeat(48),
    STROOMLIJN_CORS_ORIGINS: 'https://app.stroomlijn.test',
  };

  it('staat uit zolang er geen host is ingesteld', () => {
    expect(loadConfig(basis).smtp).toBeUndefined();
  });

  it('kiest STARTTLS op 587 en implicit TLS op 465', () => {
    const starttls = loadConfig({
      ...basis,
      STROOMLIJN_SMTP_HOST: 'mail.voorbeeld.nl',
      STROOMLIJN_MAIL_FROM: 'post@stroomlijn.ai',
    });
    expect(starttls.smtp?.port).toBe(587);
    expect(starttls.smtp?.security).toBe('starttls');

    const implicit = loadConfig({
      ...basis,
      STROOMLIJN_SMTP_HOST: 'mail.voorbeeld.nl',
      STROOMLIJN_SMTP_PORT: '465',
      STROOMLIJN_MAIL_FROM: 'post@stroomlijn.ai',
    });
    expect(implicit.smtp?.security).toBe('implicit');
  });

  it('weigert een host zonder afzender', () => {
    expect(() => loadConfig({ ...basis, STROOMLIJN_SMTP_HOST: 'mail.voorbeeld.nl' })).toThrowError(
      /STROOMLIJN_MAIL_FROM/,
    );
  });

  it('weigert een half ingevulde inlog', () => {
    expect(() =>
      loadConfig({
        ...basis,
        STROOMLIJN_SMTP_HOST: 'mail.voorbeeld.nl',
        STROOMLIJN_MAIL_FROM: 'post@stroomlijn.ai',
        STROOMLIJN_SMTP_USERNAME: 'postbus',
      }),
    ).toThrowError(/samen op/);
  });

  it('weigert onversleuteld mailen naar een externe host', () => {
    // Anders gaan inloggegevens en de inhoud van herstelmails open over het net.
    expect(() =>
      loadConfig({
        ...basis,
        STROOMLIJN_SMTP_HOST: 'mail.voorbeeld.nl',
        STROOMLIJN_MAIL_FROM: 'post@stroomlijn.ai',
        STROOMLIJN_SMTP_SECURITY: 'none',
      }),
    ).toThrowError(/alleen bij een server op deze machine/);
  });

  it('staat een onversleutelde relay op dezelfde machine wel toe', () => {
    const config = loadConfig({
      ...basis,
      STROOMLIJN_SMTP_HOST: '127.0.0.1',
      STROOMLIJN_SMTP_PORT: '25',
      STROOMLIJN_MAIL_FROM: 'post@stroomlijn.ai',
      STROOMLIJN_SMTP_SECURITY: 'none',
    });
    expect(config.smtp?.security).toBe('none');
  });
});
