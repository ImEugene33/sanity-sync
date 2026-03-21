-- CreateTable
CREATE TABLE "SanityArticleSync" (
    "id" TEXT NOT NULL,
    "sanityDocumentId" TEXT NOT NULL,
    "shopifyArticleId" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SanityArticleSync_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SanityArticleSync_sanityDocumentId_key" ON "SanityArticleSync"("sanityDocumentId");
