import { describe, expect, it } from 'vitest';
import {
  calculateHaversineDistanceMeters,
  isIpAllowed,
  verifyCheckInLocation,
  type WorkLocationPolicy,
} from './mobile-geofence';

describe('Mobile PWA Geofence & Office IP Check-in Verification (No Selfie)', () => {
  const hanoiOffice: WorkLocationPolicy = {
    id: 'loc-hn',
    code: 'HN-HQ',
    name: 'Trụ sở Hà Nội',
    latitude: 21.028511,
    longitude: 105.804817,
    radiusMeters: 150,
    allowedIps: ['103.75.185.136', '192.168.1.0/24'],
    requireGps: true,
    requireOfficeIp: false,
    allowOutOfZoneFlagged: true,
    active: true,
  };

  it('computes accurate Haversine distance (~111m per 0.001 degree latitude)', () => {
    const dist = calculateHaversineDistanceMeters(21.028511, 105.804817, 21.029511, 105.804817);
    expect(dist).toBeGreaterThanOrEqual(108);
    expect(dist).toBeLessThanOrEqual(114);
  });

  it('matches exact IPv4, IPv4-mapped IPv6, and CIDR ranges accurately', () => {
    expect(isIpAllowed('103.75.185.136', ['103.75.185.136'])).toBe(true);
    expect(isIpAllowed('::ffff:192.168.1.55', ['192.168.1.0/24'])).toBe(true);
    expect(isIpAllowed('192.168.2.55', ['192.168.1.0/24'])).toBe(false);
    expect(isIpAllowed('10.0.0.1, 103.75.185.136', ['10.0.0.0/8'])).toBe(true);
  });

  it('returns VERIFIED when employee checks in within 150m GPS radius', () => {
    const res = verifyCheckInLocation([hanoiOffice], {
      latitude: 21.0289,
      longitude: 105.8049,
      clientIp: '14.232.10.20',
    });
    expect(res.allowed).toBe(true);
    if (!res.allowed) return;
    expect(res.verificationStatus).toBe('VERIFIED');
    expect(res.matchedLocationId).toBe('loc-hn');
    expect(res.distanceMeters).toBeLessThanOrEqual(60);
  });

  it('flags out-of-zone check-in as FLAGGED_OUT_OF_ZONE when allowOutOfZoneFlagged=true', () => {
    const res = verifyCheckInLocation([hanoiOffice], {
      latitude: 21.035,
      longitude: 105.804817,
      clientIp: '14.232.10.20',
    });
    expect(res.allowed).toBe(true);
    if (!res.allowed) return;
    expect(res.verificationStatus).toBe('FLAGGED_OUT_OF_ZONE');
    expect(res.distanceMeters).toBeGreaterThan(600);
  });

  it('hard-rejects out-of-zone check-in when allowOutOfZoneFlagged=false', () => {
    const strictOffice: WorkLocationPolicy = { ...hanoiOffice, allowOutOfZoneFlagged: false };
    const res = verifyCheckInLocation([strictOffice], {
      latitude: 21.035,
      longitude: 105.804817,
      clientIp: '14.232.10.20',
    });
    expect(res.allowed).toBe(false);
  });

  it('supports office-IP-only verification without requiring GPS', () => {
    const ipOnlyOffice: WorkLocationPolicy = {
      ...hanoiOffice,
      requireGps: false,
      requireOfficeIp: true,
    };
    const ok = verifyCheckInLocation([ipOnlyOffice], { clientIp: '192.168.1.42' });
    expect(ok.allowed).toBe(true);
    if (ok.allowed) expect(ok.verificationStatus).toBe('VERIFIED');

    const outside = verifyCheckInLocation([ipOnlyOffice], { clientIp: '8.8.8.8' });
    expect(outside.allowed).toBe(true);
    if (outside.allowed) expect(outside.verificationStatus).toBe('FLAGGED_OUT_OF_ZONE');
  });
});
