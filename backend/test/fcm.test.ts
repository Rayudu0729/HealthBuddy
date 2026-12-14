import { writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { describe, expect, it, vi } from 'vitest';

const sendEachForMulticast = vi.fn();
vi.mock('firebase-admin/app', () => ({ initializeApp: () => ({}), cert: () => ({}) }));
vi.mock('firebase-admin/messaging', () => ({ getMessaging: () => ({ sendEachForMulticast }) }));

import { createFcmSender } from '../src/push';

describe('FCM sender', () => {
  it('is disabled without a service-account file', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await createFcmSender('')).toBeNull();
    expect(log).toHaveBeenCalledWith('push: disabled');
    log.mockRestore();
  });

  it('sets channel/priority, logs the project id and reports unregistered/invalid tokens', async () => {
    const file = join(tmpdir(), `fcm-test-${process.pid}.json`);
    writeFileSync(file, JSON.stringify({ project_id: 'demo-proj', private_key: 'SECRET' }));
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const sender = (await createFcmSender(file))!;
    expect(log).toHaveBeenCalledWith('push: FCM enabled (project demo-proj)');
    expect(JSON.stringify(log.mock.calls)).not.toContain('SECRET');
    log.mockRestore();
    sendEachForMulticast.mockResolvedValue({ responses: [
      { success: true },
      { success: false, error: { code: 'messaging/registration-token-not-registered', message: 'x' } },
      { success: false, error: { code: 'messaging/invalid-registration-token', message: 'x' } },
      { success: false, error: { code: 'messaging/internal-error', message: 'x' } },
    ] });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const r = await sender.send(['t1', 't2', 't3', 't4'], { title: 'T', body: 'B', data: { type: 'SOS' }, tag: 'alert-1' });
    expect(r.invalid).toEqual(['t2', 't3']);
    const arg = sendEachForMulticast.mock.calls[0][0];
    expect(arg.android.priority).toBe('high');
    expect(arg.android.notification.channelId).toBe('bindu_alerts');
  });
});
