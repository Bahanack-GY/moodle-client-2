/*
  Warnings:

  - You are about to drop the column `moodleBaseUrl` on the `ServerConfig` table. All the data in the column will be lost.
  - You are about to drop the column `moodleService` on the `ServerConfig` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "ServerConfig" DROP COLUMN "moodleBaseUrl",
DROP COLUMN "moodleService",
ADD COLUMN     "announcement" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "moodleAdminTokenEnc" TEXT,
ADD COLUMN     "roleOverride" "UserRole";
