-- CreateTable
CREATE TABLE "memories" (
    "id" TEXT NOT NULL,
    "jid" TEXT NOT NULL,
    "fact" TEXT NOT NULL,
    "embedding" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "memories_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "memories_jid_idx" ON "memories"("jid");

-- CreateIndex
CREATE INDEX "memories_createdAt_idx" ON "memories"("createdAt");
