-- CreateEnum
CREATE TYPE "EnrolmentRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TeacherApplicationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- AlterTable
ALTER TABLE "ServerConfig" ADD COLUMN     "studentSignupOpen" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "teacherApplicationsOpen" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "EnrolmentRequest" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "moodleCourseId" INTEGER NOT NULL,
    "courseName" TEXT NOT NULL,
    "courseShortName" TEXT,
    "message" TEXT,
    "status" "EnrolmentRequestStatus" NOT NULL DEFAULT 'PENDING',
    "pendingKey" TEXT,
    "decidedById" TEXT,
    "decidedByName" TEXT,
    "decidedAt" TIMESTAMP(3),
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EnrolmentRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TeacherApplication" (
    "id" TEXT NOT NULL,
    "status" "TeacherApplicationStatus" NOT NULL DEFAULT 'PENDING',
    "firstname" TEXT NOT NULL,
    "lastname" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "institution" TEXT NOT NULL,
    "subjects" TEXT NOT NULL,
    "message" TEXT,
    "passwordEnc" TEXT,
    "passwordHash" TEXT,
    "pendingUsername" TEXT,
    "pendingEmail" TEXT,
    "decidedById" TEXT,
    "decidedByUsername" TEXT,
    "decidedAt" TIMESTAMP(3),
    "reason" TEXT,
    "moodleUserId" INTEGER,
    "documentsDeletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TeacherApplication_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TeacherApplicationDocument" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "storedName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeacherApplicationDocument_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EnrolmentRequest_pendingKey_key" ON "EnrolmentRequest"("pendingKey");

-- CreateIndex
CREATE INDEX "EnrolmentRequest_moodleCourseId_status_idx" ON "EnrolmentRequest"("moodleCourseId", "status");

-- CreateIndex
CREATE INDEX "EnrolmentRequest_userId_createdAt_idx" ON "EnrolmentRequest"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TeacherApplication_pendingUsername_key" ON "TeacherApplication"("pendingUsername");

-- CreateIndex
CREATE UNIQUE INDEX "TeacherApplication_pendingEmail_key" ON "TeacherApplication"("pendingEmail");

-- CreateIndex
CREATE INDEX "TeacherApplication_status_createdAt_idx" ON "TeacherApplication"("status", "createdAt");

-- CreateIndex
CREATE INDEX "TeacherApplication_username_idx" ON "TeacherApplication"("username");

-- CreateIndex
CREATE INDEX "TeacherApplicationDocument_applicationId_idx" ON "TeacherApplicationDocument"("applicationId");

-- AddForeignKey
ALTER TABLE "EnrolmentRequest" ADD CONSTRAINT "EnrolmentRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherApplicationDocument" ADD CONSTRAINT "TeacherApplicationDocument_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "TeacherApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE;

