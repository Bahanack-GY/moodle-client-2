-- CreateTable
CREATE TABLE "CourseEnrolmentWindow" (
    "id" TEXT NOT NULL,
    "moodleCourseId" INTEGER NOT NULL,
    "open" BOOLEAN NOT NULL DEFAULT true,
    "opensAt" TIMESTAMP(3),
    "closesAt" TIMESTAMP(3),
    "updatedById" TEXT,
    "updatedByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CourseEnrolmentWindow_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CourseEnrolmentWindow_moodleCourseId_key" ON "CourseEnrolmentWindow"("moodleCourseId");
