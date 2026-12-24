export const phoneStages = [
  "Clock In tapped", "GPS located", "GPS blocked", "GPS unavailable", "GPS timed out",
  "Camera unavailable", "Face model unavailable", "Face unclear", "Selfie processing failed",
  "Theme check failed", "Pose check failed", "Cancelled", "Uploading selfie",
  "Requesting GPS review", "Connection interrupted", "Retrying upload", "Receipt confirmed",
  "Confirmation unavailable"
] as const;
export type PhoneStage = typeof phoneStages[number];
export const validAttempt = (id:unknown):id is string =>
  typeof id==="string" && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id);
