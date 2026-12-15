-- CreateTable
CREATE TABLE "Quiz" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "intro" TEXT,
    "allowOffline" BOOLEAN NOT NULL DEFAULT false,
    "timeLimit" INTEGER NOT NULL DEFAULT 0,
    "maxGrade" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "sumGrades" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "timeClose" TIMESTAMP(3),
    "serverId" INTEGER,
    "syncStatus" "SyncStatus" NOT NULL DEFAULT 'SYNCED',
    "localUpdatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSyncedAt" TIMESTAMP(3),

    CONSTRAINT "Quiz_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuizAttempt" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "quizId" TEXT NOT NULL,
    "serverId" INTEGER,
    "uniqueId" INTEGER NOT NULL,
    "state" TEXT NOT NULL,
    "pages" TEXT NOT NULL,
    "answers" TEXT NOT NULL DEFAULT '[]',
    "finishRequested" BOOLEAN NOT NULL DEFAULT false,
    "sumGrades" DOUBLE PRECISION,
    "syncStatus" "SyncStatus" NOT NULL DEFAULT 'SYNCED',
    "localUpdatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSyncedAt" TIMESTAMP(3),

    CONSTRAINT "QuizAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Quiz_userId_serverId_key" ON "Quiz"("userId", "serverId");

-- CreateIndex
CREATE UNIQUE INDEX "QuizAttempt_userId_serverId_key" ON "QuizAttempt"("userId", "serverId");

-- AddForeignKey
ALTER TABLE "Quiz" ADD CONSTRAINT "Quiz_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quiz" ADD CONSTRAINT "Quiz_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuizAttempt" ADD CONSTRAINT "QuizAttempt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuizAttempt" ADD CONSTRAINT "QuizAttempt_quizId_fkey" FOREIGN KEY ("quizId") REFERENCES "Quiz"("id") ON DELETE CASCADE ON UPDATE CASCADE;
