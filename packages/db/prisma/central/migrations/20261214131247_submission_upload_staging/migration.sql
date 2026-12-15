-- DropIndex
DROP INDEX "SubmissionUpload_userId_idx";

-- AlterTable
ALTER TABLE "SubmissionUpload" ADD COLUMN     "assignmentId" TEXT;

-- CreateIndex
CREATE INDEX "SubmissionUpload_userId_assignmentId_idx" ON "SubmissionUpload"("userId", "assignmentId");
