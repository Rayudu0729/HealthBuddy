import { EventEmitter } from 'events';

/** kind 'access': caregivers of deviceId changed (pair/accept/remove/leave/unpair); internal, never sent to clients. */
export type BusMessage = { kind: 'device' | 'event' | 'alert' | 'voice' | 'call' | 'vitals' | 'location' | 'location_state' | 'access'; deviceId: string; data: unknown };

export class Bus {
  private em = new EventEmitter();
  constructor() { this.em.setMaxListeners(0); }
  publish(m: BusMessage) { this.em.emit('msg', m); }
  subscribe(fn: (m: BusMessage) => void): () => void {
    this.em.on('msg', fn);
    return () => this.em.off('msg', fn);
  }
}
