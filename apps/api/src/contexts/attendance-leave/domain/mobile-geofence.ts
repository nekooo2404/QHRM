import type { CheckInVerificationStatus } from '@qhrm/shared';

export interface WorkLocationPolicy {
  id: string;
  code: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
  radiusMeters: number;
  allowedIps: string[];
  requireGps: boolean;
  requireOfficeIp: boolean;
  allowOutOfZoneFlagged: boolean;
  active: boolean;
}

export interface MobileCheckInLocationInput {
  latitude?: number | null;
  longitude?: number | null;
  clientIp?: string | null;
  preferredLocationId?: string | null;
}

export type CheckInLocationVerification =
  | {
      allowed: true;
      verificationStatus: CheckInVerificationStatus;
      matchedLocationId: string | null;
      matchedLocationName: string | null;
      distanceMeters: number | null;
      reason: string;
    }
  | {
      allowed: false;
      matchedLocationId: string | null;
      matchedLocationName: string | null;
      distanceMeters: number | null;
      reason: string;
    };

const EARTH_RADIUS_METERS = 6_371_000;

/**
 * Pure Haversine spherical distance in rounded meters between two WGS84 coordinates.
 */
export function calculateHaversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_METERS * c);
}

function normalizeIp(raw: string): string {
  const first = raw.split(',')[0]?.trim() ?? '';
  return first.startsWith('::ffff:') ? first.slice(7) : first;
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    num = (num << 8) | octet;
  }
  return num >>> 0;
}

/**
 * Checks whether a client IPv4 address matches an exact IP or IPv4 CIDR block (e.g. `192.168.1.0/24`).
 */
export function isIpAllowed(clientIpRaw: string | null | undefined, allowedIps: string[]): boolean {
  if (!clientIpRaw || allowedIps.length === 0) return false;
  const clientIp = normalizeIp(clientIpRaw);
  const clientInt = ipv4ToInt(clientIp);

  for (const entryRaw of allowedIps) {
    const entry = entryRaw.trim();
    if (!entry) continue;
    if (entry === clientIp) return true;

    if (entry.includes('/') && clientInt !== null) {
      const [networkStr, prefixStr] = entry.split('/');
      const prefix = Number(prefixStr);
      const networkInt = ipv4ToInt(networkStr);
      if (networkInt === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) continue;
      const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
      if ((clientInt & mask) === (networkInt & mask)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Verifies a Mobile PWA check-in against configured Work Locations (GPS Geofencing + Office IP).
 * Strictly NO Selfie / photo requirement per ADR-0006 Q9.
 */
export function verifyCheckInLocation(
  locations: WorkLocationPolicy[],
  input: MobileCheckInLocationInput,
): CheckInLocationVerification {
  const activeLocations = locations.filter((loc) => loc.active);
  if (activeLocations.length === 0) {
    return {
      allowed: true,
      verificationStatus: 'REMOTE',
      matchedLocationId: null,
      matchedLocationName: null,
      distanceMeters: null,
      reason: 'Chấm công hợp lệ (không cấu hình giới hạn vị trí).',
    };
  }

  const candidates = input.preferredLocationId
    ? activeLocations.filter((l) => l.id === input.preferredLocationId)
    : activeLocations;
  const pool = candidates.length > 0 ? candidates : activeLocations;

  const hasCoords =
    typeof input.latitude === 'number' &&
    Number.isFinite(input.latitude) &&
    typeof input.longitude === 'number' &&
    Number.isFinite(input.longitude);

  // Evaluate each candidate location and pick the best verified match or closest failed location
  let closestOutOfZone: {
    loc: WorkLocationPolicy;
    distance: number | null;
    reason: string;
  } | null = null;

  for (const loc of pool) {
    const gpsApplicable = loc.requireGps && loc.latitude !== null && loc.longitude !== null;
    const ipApplicable = loc.requireOfficeIp && loc.allowedIps.length > 0;

    if (!gpsApplicable && !ipApplicable) {
      return {
        allowed: true,
        verificationStatus: 'VERIFIED',
        matchedLocationId: loc.id,
        matchedLocationName: loc.name,
        distanceMeters: null,
        reason: `Chấm công hợp lệ tại ${loc.name}.`,
      };
    }

    const distance =
      hasCoords && loc.latitude !== null && loc.longitude !== null
        ? calculateHaversineDistanceMeters(
            input.latitude!,
            input.longitude!,
            loc.latitude,
            loc.longitude,
          )
        : null;

    const gpsPassed = !gpsApplicable || (distance !== null && distance <= loc.radiusMeters);
    const ipPassed = !ipApplicable || isIpAllowed(input.clientIp, loc.allowedIps);

    // If BOTH GPS and IP are enabled, passing BOTH verifies immediately;
    // if only one is enabled, passing that one verifies immediately.
    if (gpsPassed && ipPassed) {
      const distLabel = distance !== null ? ` (cách ${distance}m)` : '';
      return {
        allowed: true,
        verificationStatus: 'VERIFIED',
        matchedLocationId: loc.id,
        matchedLocationName: loc.name,
        distanceMeters: distance,
        reason: `Xác thực thành công tại ${loc.name}${distLabel}.`,
      };
    }

    const failureReasons: string[] = [];
    if (gpsApplicable && !gpsPassed) {
      failureReasons.push(
        distance === null
          ? `chưa bật định vị GPS cho ${loc.name}`
          : `cách ${loc.name} ${distance}m (vượt bán kính ${loc.radiusMeters}m)`,
      );
    }
    if (ipApplicable && !ipPassed) {
      failureReasons.push(`IP ${normalizeIp(input.clientIp ?? '') || 'không xác định'} không thuộc mạng văn phòng ${loc.name}`);
    }
    const reasonText = failureReasons.join(' và ');

    if (
      !closestOutOfZone ||
      (distance !== null &&
        (closestOutOfZone.distance === null || distance < closestOutOfZone.distance))
    ) {
      closestOutOfZone = { loc, distance, reason: reasonText };
    }
  }

  const best = closestOutOfZone!;
  if (best.loc.allowOutOfZoneFlagged) {
    return {
      allowed: true,
      verificationStatus: 'FLAGGED_OUT_OF_ZONE',
      matchedLocationId: best.loc.id,
      matchedLocationName: best.loc.name,
      distanceMeters: best.distance,
      reason: `Ngoài vùng chấm công (${best.reason}) — chờ Quản lý/HR duyệt ngoại lệ.`,
    };
  }

  return {
    allowed: false,
    matchedLocationId: best.loc.id,
    matchedLocationName: best.loc.name,
    distanceMeters: best.distance,
    reason: `Không thể chấm công: ${best.reason}.`,
  };
}
