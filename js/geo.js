/**
 * Geolocation, watchPosition best-reading sampler, Haversine distance, and in-app browser detection.
 */

const EARTH_RADIUS_METERS = 6371000;

function toRadians(deg) {
  return (deg * Math.PI) / 180;
}

/**
 * Compute Haversine distance in meters between two lat/lng coordinates.
 */
export function haversineDistanceMeters(lat1, lng1, lat2, lng2) {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_METERS * c * 10) / 10;
}

function mapGeolocationError(err) {
  if (err && err.code === 1) {
    return {
      code: "PERMISSION_DENIED",
      message:
        "Location permission denied. Please enable GPS access in your browser settings. / សូមអនុញ្ញាតឱ្យប្រើប្រាស់ទីតាំង GPS នៅក្នុងកម្មវិធីរុករក។",
    };
  }
  if (err && err.code === 3) {
    return {
      code: "TIMEOUT",
      message:
        "GPS request timed out (20s). Please move near a window or outdoors and retry. / ការស្វែងរកទីតាំង GPS អស់ពេល (២០ វិនាទី)។ សូមព្យាយាមម្តងទៀត។",
    };
  }
  return {
    code: "POSITION_UNAVAILABLE",
    message:
      "Unable to determine your location. Please check device GPS. / មិនអាចកំណត់ទីតាំងរបស់អ្នកបានទេ។",
  };
}

/**
 * Watch high-accuracy GPS readings for up to `timeoutMs` (default 20s).
 * Stops early if `accuracy <= targetAccuracy` (default 20m); otherwise resolves
 * with the lowest-accuracy reading collected before timeout.
 * Always calls `clearWatch`.
 */
export function watchBestPositionHighAccuracy({
  timeoutMs = 20000,
  targetAccuracy = 20,
  onProgress = null,
} = {}) {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      reject({
        code: "UNSUPPORTED",
        message: "Browser does not support Geolocation / កម្មវិធីរុករកមិនគាំទ្រ GPS ទេ",
      });
      return;
    }

    let watchId = null;
    let timerId = null;
    let settled = false;
    let bestReading = null;

    function cleanup() {
      if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
      }
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
    }

    function finishWithBest() {
      if (settled) return;
      settled = true;
      cleanup();
      if (bestReading) {
        resolve(bestReading);
      } else {
        reject({
          code: "TIMEOUT",
          message:
            "GPS request timed out (20s). Please move near a window or outdoors and retry. / ការស្វែងរកទីតាំង GPS អស់ពេល (២០ វិនាទី)។ សូមព្យាយាមម្តងទៀត។",
        });
      }
    }

    timerId = setTimeout(finishWithBest, timeoutMs);

    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (settled) return;
        const reading = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy * 10) / 10,
        };

        if (!bestReading || reading.accuracy < bestReading.accuracy) {
          bestReading = reading;
        }

        if (typeof onProgress === "function") {
          onProgress(bestReading);
        }

        if (reading.accuracy <= targetAccuracy) {
          settled = true;
          cleanup();
          resolve(reading);
        }
      },
      (err) => {
        if (settled) return;
        // If permission denied, fail immediately; if transient error and we already have a reading, wait or use best
        if (err && err.code === 1) {
          settled = true;
          cleanup();
          reject(mapGeolocationError(err));
        } else if (bestReading) {
          finishWithBest();
        } else {
          settled = true;
          cleanup();
          reject(mapGeolocationError(err));
        }
      },
      {
        enableHighAccuracy: true,
        timeout: timeoutMs,
        maximumAge: 0,
      }
    );
  });
}

/**
 * Single-shot high-accuracy GPS helper (used by Admin "Use my current location").
 */
export function getCurrentPositionHighAccuracy(timeoutMs = 15000) {
  return watchBestPositionHighAccuracy({ timeoutMs, targetAccuracy: 20 });
}

/**
 * Evaluate proximity against radiusMeters and maxAccuracyMeters (default 60).
 */
export function evaluateProximity(distance, accuracy, settings = {}) {
  const radius = Number(settings.radiusMeters ?? 25);
  const maxAccuracy = Number(settings.maxAccuracyMeters ?? 60);

  const withinDistance = distance <= radius;
  const acceptableAccuracy = accuracy <= maxAccuracy;

  return {
    allowed: withinDistance && acceptableAccuracy,
    distance,
    accuracy,
    radius,
    maxAccuracy,
    withinDistance,
    acceptableAccuracy,
  };
}

/**
 * Validate whether staff position is within store radius AND GPS accuracy <= maxAccuracyMeters.
 */
export function validateStoreProximity({ lat, lng, accuracy }, settings = {}) {
  const distance = haversineDistanceMeters(
    lat,
    lng,
    Number(settings.storeLat),
    Number(settings.storeLng)
  );
  return evaluateProximity(distance, accuracy, settings);
}

/**
 * Detect common in-app browsers (Telegram, Facebook, Instagram, Line) that degrade GPS.
 */
export function detectInAppBrowser(uaString = typeof navigator !== "undefined" ? navigator.userAgent : "") {
  const ua = uaString || "";
  if (/Telegram/i.test(ua)) return "Telegram";
  if (/FBAN|FBAV/i.test(ua)) return "Facebook";
  if (/Instagram/i.test(ua)) return "Instagram";
  if (/Line\//i.test(ua)) return "Line";
  return null;
}
