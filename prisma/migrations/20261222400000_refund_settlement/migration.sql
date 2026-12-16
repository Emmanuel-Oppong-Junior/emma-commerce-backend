-- AlterTable: a provider refund stays SENDING until the provider reports it processed or failed (P10-P.2)
ALTER TABLE "Refund" ADD COLUMN     "providerCheckedAt" TIMESTAMP(3),
ADD COLUMN     "providerStatus" TEXT;
