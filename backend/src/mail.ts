import nodemailer, { type Transporter } from 'nodemailer';

export interface MailMessage { to: string; subject: string; text: string }
export interface Mailer {
  /** true when mail really leaves the server (SMTP configured). */
  readonly delivers: boolean;
  send(m: MailMessage): Promise<void>;
}
export interface SmtpConfig { host: string; port: number; user: string; pass: string; from: string }

export class SmtpMailer implements Mailer {
  readonly delivers = true;
  private transport: Transporter;
  constructor(private cfg: SmtpConfig) {
    this.transport = nodemailer.createTransport({
      host: cfg.host, port: cfg.port, secure: cfg.port === 465,
      auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined,
    });
  }
  async send(m: MailMessage) {
    await this.transport.sendMail({ from: this.cfg.from, to: m.to, subject: m.subject, text: m.text });
  }
}

/** SMTP unset: the message (with its link) is written to the server log only, never returned to clients. */
export class LogMailer implements Mailer {
  readonly delivers = false;
  async send(m: MailMessage) {
    console.log(`[mail] SMTP unset, not sent. To: ${m.to} | ${m.subject}\n${m.text}`);
  }
}

export function createMailer(cfg: SmtpConfig): Mailer {
  return cfg.host ? new SmtpMailer(cfg) : new LogMailer();
}
