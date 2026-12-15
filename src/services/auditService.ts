import type { AuditEvent, EnterprisePortal } from '@/types/security';
import { INITIAL_AUDIT_EVENTS } from '@/mocks/portalData';

class AuditService {
  private events: AuditEvent[] = [];
  private seq = 0;

  logEvent(event: Omit<AuditEvent, 'id' | 'timestamp'>): AuditEvent {
    this.seq += 1;
    const newEvent: AuditEvent = {
      ...event,
      id: `aud-${this.seq}`,
      timestamp: new Date().toISOString(),
    };
    this.events.unshift(newEvent);
    return newEvent;
  }

  getAuditHistory(portal?: EnterprisePortal): AuditEvent[] {
    if (!portal) return [...this.events];
    return this.events.filter((e) => e.portal === portal || e.sourceDomain === portal);
  }

  getRecentSecurityAlerts(portal?: EnterprisePortal): AuditEvent[] {
    const filtered = this.getAuditHistory(portal);
    return filtered.filter(
      (e) =>
        e.event === 'failed_access_attempt' ||
        e.event === 'route_guard_rejection' ||
        e.event === 'cross_portal_projection_read'
    );
  }
}

export const auditService = new AuditService();
