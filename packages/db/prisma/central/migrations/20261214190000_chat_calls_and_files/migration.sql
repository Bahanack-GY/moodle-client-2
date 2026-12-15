-- AlterTable
ALTER TABLE "ChatMessage" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'text',
ADD COLUMN "meta" JSONB;

-- CreateTable
CREATE TABLE "ChatFile" (
    "id" TEXT NOT NULL,
    "uploaderUserId" TEXT NOT NULL,
    "conversationKey" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "mimeType" TEXT,
    "fileSize" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatFile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ChatFile_conversationKey_idx" ON "ChatFile"("conversationKey");
