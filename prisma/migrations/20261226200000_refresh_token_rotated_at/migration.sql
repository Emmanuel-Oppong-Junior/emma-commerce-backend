-- P11-S.2 (UAT-127): only a token revoked by rotation is theft when presented again. Rows revoked before this
-- migration carry no evidence of how they were revoked, so they stay NULL (refused as revoked, not as theft).
ALTER TABLE "RefreshToken" ADD COLUMN "rotatedAt" TIMESTAMP(3);

ALTER TABLE "RefreshToken"
  ADD CONSTRAINT "RefreshToken_rotated_is_revoked_check" CHECK ("rotatedAt" IS NULL OR "revoked");
