export interface SmsAdapter {
  send(msg: { to: string; content: string; requestId: string }): Promise<void>;
}

/** No gateway key on this server: the SMS is recorded as failed at once, never as sent. */
export class SmsNotConfiguredError extends Error {
  constructor() { super('SMS is not set up on this server'); }
}

export class UnconfiguredSmsAdapter implements SmsAdapter {
  async send(msg: { to: string; content: string; requestId: string }) {
    console.warn(`[sms] not sent, HTTPSMS_API_KEY is not set: to=${maskPhone(msg.to)} "${redactLocation(msg.content)}"`);
    throw new SmsNotConfiguredError();
  }
}

/** Tests only: records messages and reports them as sent. */
export class FakeSmsAdapter implements SmsAdapter {
  sent: { to: string; content: string; requestId: string }[] = [];
  async send(msg: { to: string; content: string; requestId: string }) {
    this.sent.push(msg);
    // Logs never carry the full phone number or the location link (R4).
    console.log(`[fake-sms] to=${maskPhone(msg.to)} "${redactLocation(msg.content)}"`);
  }
}

export class HttpSmsAdapter implements SmsAdapter {
  constructor(private apiKey: string, private from: string) {}
  async send({ to, content, requestId }: { to: string; content: string; requestId: string }) {
    const res = await fetch('https://api.httpsms.com/v1/messages/send', {
      method: 'POST',
      headers: { 'x-api-key': this.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: this.from, to, content, request_id: requestId }),
    });
    if (!res.ok) throw new Error(`httpSMS ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
}

/** Google Maps link for a location (6 decimals ~ 0.1 m). */
export const mapsLink = (lat: number, lon: number) => `https://maps.google.com/?q=${lat.toFixed(6)},${lon.toFixed(6)}`;

/** "+919876543210" -> "+91******3210" for logs. */
export const maskPhone = (p: string) => (p.length > 6 ? p.slice(0, 3) + '*'.repeat(p.length - 7) + p.slice(-4) : '***');
/** Drops map links / coordinates from text before it is logged. */
export const redactLocation = (s: string) => s.replace(/https?:\/\/\S*maps\S*/gi, '[location]').replace(/-?\d{1,3}\.\d{3,},\s*-?\d{1,3}\.\d{3,}/g, '[location]');
