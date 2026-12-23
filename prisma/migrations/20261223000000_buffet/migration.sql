
CREATE TABLE "BuffetCounter" (
 "date" TEXT PRIMARY KEY NOT NULL, "employeeId" TEXT NOT NULL, "assignedBy" TEXT NOT NULL, "updatedAt" DATETIME NOT NULL
);
CREATE TABLE "BuffetOrder" (
 "id" TEXT PRIMARY KEY NOT NULL, "submission" TEXT NOT NULL, "token" TEXT NOT NULL,
 "date" TEXT NOT NULL, "phone" TEXT NOT NULL, "veg" INTEGER NOT NULL, "nonVeg" INTEGER NOT NULL,
 "paise" INTEGER NOT NULL, "paidBy" TEXT NOT NULL, "paidAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "redeemedAt" DATETIME, "redeemedBy" TEXT, "sms" TEXT NOT NULL DEFAULT 'Pending', "attemptedAt" DATETIME
);
CREATE UNIQUE INDEX "BuffetOrder_submission_key" ON "BuffetOrder"("submission");
CREATE UNIQUE INDEX "BuffetOrder_token_key" ON "BuffetOrder"("token");
CREATE INDEX "BuffetOrder_date_paidAt_idx" ON "BuffetOrder"("date","paidAt");
