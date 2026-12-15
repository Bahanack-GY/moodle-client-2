-- CreateTable
CREATE TABLE "Quiz" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "serverId" INTEGER,
    "courseId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "intro" TEXT,
    "allowOffline" BOOLEAN NOT NULL DEFAULT false,
    "timeLimit" INTEGER NOT NULL DEFAULT 0,
    "maxGrade" REAL NOT NULL DEFAULT 0,
    "sumGrades" REAL NOT NULL DEFAULT 0,
    "timeClose" DATETIME,
    "syncStatus" TEXT NOT NULL DEFAULT 'SYNCED',
    "version" TEXT,
    "lastSyncedAt" DATETIME
);

-- CreateTable
CREATE TABLE "QuizAttempt" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "serverId" INTEGER,
    "quizId" TEXT NOT NULL,
    "uniqueId" INTEGER NOT NULL,
    "state" TEXT NOT NULL,
    "pages" TEXT NOT NULL,
    "answers" TEXT NOT NULL DEFAULT '[]',
    "finishRequested" BOOLEAN NOT NULL DEFAULT false,
    "sumGrades" REAL,
    "syncStatus" TEXT NOT NULL DEFAULT 'SYNCED',
    "version" TEXT,
    "lastSyncedAt" DATETIME,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "QuizAttempt_quizId_fkey" FOREIGN KEY ("quizId") REFERENCES "Quiz" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "Quiz_serverId_key" ON "Quiz"("serverId");

-- CreateIndex
CREATE UNIQUE INDEX "QuizAttempt_serverId_key" ON "QuizAttempt"("serverId");
