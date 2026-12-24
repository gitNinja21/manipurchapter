ALTER TABLE "AttendanceRecord" ADD COLUMN "clockInAttempt" TEXT;
CREATE UNIQUE INDEX "AttendanceRecord_clockInAttempt_key" ON "AttendanceRecord"("clockInAttempt");
CREATE TABLE "ClockInEvent" (
  "id" TEXT NOT NULL PRIMARY KEY, "userId" TEXT NOT NULL, "attempt" TEXT NOT NULL,
  "stage" TEXT NOT NULL, "detail" TEXT, "deviceAt" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ClockInEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ClockInEvent_createdAt_idx" ON "ClockInEvent"("createdAt");
CREATE INDEX "ClockInEvent_userId_attempt_idx" ON "ClockInEvent"("userId","attempt");
