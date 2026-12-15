-- CreateTable
CREATE TABLE "LocalUser" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "username" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'STUDENT',
    "moodleUserId" INTEGER NOT NULL,
    "deviceTokenEnc" TEXT,
    "moodleTokenExpired" BOOLEAN NOT NULL DEFAULT false
);

-- CreateTable
CREATE TABLE "SyncState" (
    "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'singleton',
    "cursor" DATETIME,
    "lastSyncedAt" DATETIME,
    "lastError" TEXT
);

-- CreateTable
CREATE TABLE "SyncLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" DATETIME,
    "status" TEXT NOT NULL,
    "pushed" INTEGER NOT NULL DEFAULT 0,
    "pulled" INTEGER NOT NULL DEFAULT 0,
    "conflicts" INTEGER NOT NULL DEFAULT 0,
    "errorMessage" TEXT
);

-- CreateTable
CREATE TABLE "SyncOutbox" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "entity" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "op" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT
);

-- CreateTable
CREATE TABLE "ConflictNote" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "entity" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seenAt" DATETIME
);

-- CreateTable
CREATE TABLE "Course" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "serverId" INTEGER,
    "title" TEXT NOT NULL,
    "shortName" TEXT,
    "summary" TEXT,
    "categoryName" TEXT,
    "startDate" DATETIME,
    "endDate" DATETIME,
    "visible" BOOLEAN NOT NULL DEFAULT true,
    "imageUrl" TEXT,
    "format" TEXT,
    "syncStatus" TEXT NOT NULL DEFAULT 'SYNCED',
    "version" TEXT,
    "lastSyncedAt" DATETIME
);

-- CreateTable
CREATE TABLE "Section" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "serverId" INTEGER,
    "courseId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sectionIndex" INTEGER NOT NULL,
    "summary" TEXT,
    "visible" BOOLEAN NOT NULL DEFAULT true,
    "syncStatus" TEXT NOT NULL DEFAULT 'SYNCED',
    "version" TEXT,
    "lastSyncedAt" DATETIME,
    CONSTRAINT "Section_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Module" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "serverId" INTEGER,
    "courseId" TEXT NOT NULL,
    "sectionId" TEXT,
    "name" TEXT NOT NULL,
    "modType" TEXT NOT NULL,
    "instance" INTEGER,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "visible" BOOLEAN NOT NULL DEFAULT true,
    "description" TEXT,
    "externalUrl" TEXT,
    "syncStatus" TEXT NOT NULL DEFAULT 'SYNCED',
    "version" TEXT,
    "lastSyncedAt" DATETIME,
    CONSTRAINT "Module_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Module_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "Section" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "LocalFile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "moduleId" TEXT,
    "filename" TEXT NOT NULL,
    "filepath" TEXT NOT NULL DEFAULT '/',
    "mimeType" TEXT,
    "fileSize" INTEGER,
    "localPath" TEXT,
    "version" TEXT,
    CONSTRAINT "LocalFile_moduleId_fkey" FOREIGN KEY ("moduleId") REFERENCES "Module" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "CourseParticipant" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "courseId" TEXT NOT NULL,
    "moodleUserId" INTEGER NOT NULL,
    "fullname" TEXT NOT NULL,
    "email" TEXT,
    "profileImageUrl" TEXT,
    "roles" TEXT NOT NULL DEFAULT '[]',
    CONSTRAINT "CourseParticipant_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Assignment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "serverId" INTEGER,
    "courseId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "intro" TEXT,
    "allowSubmissionsFromDate" DATETIME,
    "dueDate" DATETIME,
    "cutoffDate" DATETIME,
    "requiresText" BOOLEAN NOT NULL DEFAULT false,
    "requiresFile" BOOLEAN NOT NULL DEFAULT false,
    "maxFiles" INTEGER NOT NULL DEFAULT 1,
    "maxGrade" REAL NOT NULL DEFAULT 100,
    "syncStatus" TEXT NOT NULL DEFAULT 'SYNCED',
    "version" TEXT,
    "lastSyncedAt" DATETIME,
    CONSTRAINT "Assignment_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AssignmentSubmission" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "serverId" INTEGER,
    "assignmentId" TEXT NOT NULL,
    "moodleUserId" INTEGER NOT NULL,
    "attemptNumber" INTEGER NOT NULL DEFAULT 1,
    "submissionText" TEXT,
    "state" TEXT NOT NULL DEFAULT 'DRAFT',
    "grade" REAL,
    "gradedAt" DATETIME,
    "feedback" TEXT,
    "syncStatus" TEXT NOT NULL DEFAULT 'PENDING_PUSH',
    "version" TEXT,
    "lastSyncedAt" DATETIME,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AssignmentSubmission_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "Assignment" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Grade" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "serverId" INTEGER,
    "courseId" TEXT NOT NULL,
    "itemName" TEXT NOT NULL,
    "itemType" TEXT NOT NULL,
    "itemInstance" INTEGER,
    "grade" REAL,
    "maxGrade" REAL,
    "percentage" REAL,
    "feedback" TEXT,
    "syncStatus" TEXT NOT NULL DEFAULT 'SYNCED',
    "version" TEXT,
    "lastSyncedAt" DATETIME,
    CONSTRAINT "Grade_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "CalendarEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "serverId" INTEGER,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "eventType" TEXT NOT NULL,
    "timeStart" DATETIME NOT NULL,
    "timeDuration" INTEGER NOT NULL DEFAULT 0,
    "courseId" TEXT,
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "syncStatus" TEXT NOT NULL DEFAULT 'SYNCED',
    "version" TEXT,
    "lastSyncedAt" DATETIME,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CalendarEvent_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ChatMessage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "conversationKey" TEXT NOT NULL,
    "senderMoodleUserId" INTEGER NOT NULL,
    "recipientMoodleUserId" INTEGER NOT NULL,
    "body" TEXT NOT NULL,
    "sentAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "syncStatus" TEXT NOT NULL DEFAULT 'PENDING_PUSH',
    "version" TEXT,
    "lastSyncedAt" DATETIME
);

-- CreateIndex
CREATE UNIQUE INDEX "LocalUser_username_key" ON "LocalUser"("username");

-- CreateIndex
CREATE INDEX "SyncOutbox_createdAt_idx" ON "SyncOutbox"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SyncOutbox_entity_entityId_key" ON "SyncOutbox"("entity", "entityId");

-- CreateIndex
CREATE UNIQUE INDEX "Course_serverId_key" ON "Course"("serverId");

-- CreateIndex
CREATE UNIQUE INDEX "Section_serverId_key" ON "Section"("serverId");

-- CreateIndex
CREATE UNIQUE INDEX "Module_serverId_key" ON "Module"("serverId");

-- CreateIndex
CREATE UNIQUE INDEX "CourseParticipant_courseId_moodleUserId_key" ON "CourseParticipant"("courseId", "moodleUserId");

-- CreateIndex
CREATE UNIQUE INDEX "Assignment_serverId_key" ON "Assignment"("serverId");

-- CreateIndex
CREATE UNIQUE INDEX "AssignmentSubmission_serverId_key" ON "AssignmentSubmission"("serverId");

-- CreateIndex
CREATE UNIQUE INDEX "Grade_serverId_key" ON "Grade"("serverId");

-- CreateIndex
CREATE UNIQUE INDEX "CalendarEvent_serverId_key" ON "CalendarEvent"("serverId");

-- CreateIndex
CREATE INDEX "ChatMessage_conversationKey_sentAt_idx" ON "ChatMessage"("conversationKey", "sentAt");
