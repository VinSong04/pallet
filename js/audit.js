import { db, addDoc, collection, serverTimestamp } from "./firebase-config.js";

/**
 * Write an audit log entry to `auditLogs` collection.
 */
export async function logAudit({
  actorUid,
  actorName,
  action,
  targetCollection,
  targetId,
  month = "",
  reason = "",
  details = {},
}) {
  await addDoc(collection(db, "auditLogs"), {
    actorUid,
    actorName,
    action,
    targetCollection,
    targetId,
    month,
    reason,
    details,
    timestamp: serverTimestamp(),
  });
}
