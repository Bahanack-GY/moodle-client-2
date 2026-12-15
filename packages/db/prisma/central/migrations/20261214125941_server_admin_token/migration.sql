/*
  Warnings:

  - You are about to drop the column `moodleAdminTokenEnc` on the `User` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "ServerConfig" ADD COLUMN     "moodleAdminTokenEnc" TEXT,
ADD COLUMN     "moodleAdminTokenSetAt" TIMESTAMP(3),
ADD COLUMN     "moodleAdminUsername" TEXT;

-- AlterTable
ALTER TABLE "User" DROP COLUMN "moodleAdminTokenEnc";
