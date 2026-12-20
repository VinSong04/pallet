/**
 * Geolocation & Haversine distance utilities.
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

/**
 * Request high-accuracy GPS position with a 15-second timeout.
 * Rejects with a structured error: { code, message }.
 */
export function getCurrentPositionHighAccuracy(timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      reject({
        code: "UNSUPPORTED",
        message: "Browser does not support Geolocation / កម្មវិធីរុករកមិនគាំទ្រ GPS ទេ",
      });
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy * 10) / 10,
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          reject({
            code: "PERMISSION_DENIED",
            message:
              "Location permission denied. Please enable GPS access in your browser settings. / សូមអនុញ្ញាតឱ្យប្រើប្រាស់ទីតាំង GPS នៅក្នុងកម្មវិធីរុករក។",
          });
        } else if (err.code === err.TIMEOUT) {
          reject({
            code: "TIMEOUT",
            message:
              "GPS request timed out (15s). Please move near a window or outdoors and retry. / ការស្វែងរកទីតាំង GPS អស់ពេល (១៥ វិនាទី)។ សូមព្យាយាមម្តងទៀត។",
          });
        } else {
          reject({
            code: "POSITION_UNAVAILABLE",
            message:
              "Unable to determine your location. Please check device GPS. / មិនអាចកំណត់ទីតាំងរបស់អ្នកបានទេ។",
          });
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
 * Validate whether staff position is within store radius AND GPS accuracy is acceptable.
 */
export function validateStoreProximity({ lat, lng, accuracy }, settings) {
  const radius = Number(settings.radiusMeters ?? 25);
  const distance = haversineDistanceMeters(
    lat,
    lng,
    Number(settings.storeLat),
    Number(settings.storeLng)
  );

  const withinDistance = distance <= radius;
  const acceptableAccuracy = accuracy <= radius;

  return {
    allowed: withinDistance && acceptableAccuracy,
    distance,
    accuracy,
    radius,
    withinDistance,
    acceptableAccuracy,
  };
}
