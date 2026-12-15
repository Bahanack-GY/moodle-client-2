-- AlterTable
ALTER TABLE "AssignmentSubmission" ADD COLUMN     "submittedFiles" TEXT;

-- CreateTable
CREATE TABLE "SubmissionUpload" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "mimeType" TEXT,
    "fileSize" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SubmissionUpload_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SubmissionUpload_userId_idx" ON "SubmissionUpload"("userId");

-- AddForeignKey
ALTER TABLE "SubmissionUpload" ADD CONSTRAINT "SubmissionUpload_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
