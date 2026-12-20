import assert from "node:assert/strict";
import { evaluateProximity, detectInAppBrowser } from "../js/geo.js";

const results = [];
function test(name, fn) {
  try {
    fn();
    results.push({ name, pass: true });
    console.log(`PASS: ${name}`);
  } catch (err) {
    results.push({ name, pass: false, error: err.message });
    console.error(`FAIL: ${name} -> ${err.message}`);
  }
}

const defaultSettings = { radiusMeters: 25, maxAccuracyMeters: 60 };

test("(distance 0.5, accuracy 35) is allowed when radius=25 and maxAccuracy=60", () => {
  const res = evaluateProximity(0.5, 35, defaultSettings);
  assert.equal(res.allowed, true);
  assert.equal(res.withinDistance, true);
  assert.equal(res.acceptableAccuracy, true);
});

test("(distance 30, accuracy 10) is denied (distance > radius)", () => {
  const res = evaluateProximity(30, 10, defaultSettings);
  assert.equal(res.allowed, false);
  assert.equal(res.withinDistance, false);
  assert.equal(res.acceptableAccuracy, true);
});

test("(distance 10, accuracy 80) is denied (accuracy > maxAccuracy)", () => {
  const res = evaluateProximity(10, 80, defaultSettings);
  assert.equal(res.allowed, false);
  assert.equal(res.withinDistance, true);
  assert.equal(res.acceptableAccuracy, false);
});

test("Missing maxAccuracyMeters falls back to 60", () => {
  const resAllowed = evaluateProximity(10, 55, { radiusMeters: 25 });
  assert.equal(resAllowed.maxAccuracy, 60);
  assert.equal(resAllowed.allowed, true);

  const resDenied = evaluateProximity(10, 65, { radiusMeters: 25 });
  assert.equal(resDenied.allowed, false);
});

test("detectInAppBrowser identifies Telegram/Facebook/Instagram/Line", () => {
  assert.equal(detectInAppBrowser("Mozilla/5.0 TelegramBot"), "Telegram");
  assert.equal(detectInAppBrowser("Mozilla/5.0 [FBAN/FBIOS;FBAV/400.0]"), "Facebook");
  assert.equal(detectInAppBrowser("Mozilla/5.0 Instagram 250.0"), "Instagram");
  assert.equal(detectInAppBrowser("Mozilla/5.0 Line/12.0"), "Line");
  assert.equal(detectInAppBrowser("Mozilla/5.0 Chrome/120.0 Safari/537.36"), null);
});

const failed = results.filter((r) => !r.pass).length;
process.exit(failed > 0 ? 1 : 0);
