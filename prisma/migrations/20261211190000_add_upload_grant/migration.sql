-- BLQ-SEC-008: token de uso único para upload de foto de referência.
--
-- Tabela nova e vazia; nenhuma linha existente é tocada. O segredo do grant
-- nunca é gravado (só o SHA-256 em "tokenHash"). O consumo é um UPDATE
-- condicional em "usedAt" (atômico), e a RLS e a FK composta mantêm o isolamento
-- entre tenants, no mesmo padrão de "bookingAttachment".
--
-- ROLLBACK (só depois de reverter o código que usa a tabela; os grants são
-- efêmeros, expiram em 15 minutos, então não há dado a preservar):
--   remover a tabela "uploadGrant" e depois o tipo "UploadGrantPurpose".

-- CreateEnum
CREATE TYPE "UploadGrantPurpose" AS ENUM ('BOOKING_REFERENCE');

-- CreateTable
CREATE TABLE "uploadGrant" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "purpose" "UploadGrantPurpose" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ NOT NULL,
    "usedAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "uploadGrant_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "uploadGrant_organizationId_tokenHash_key" ON "uploadGrant"("organizationId", "tokenHash");

-- CreateIndex
CREATE INDEX "uploadGrant_bookingId_idx" ON "uploadGrant"("bookingId");

-- CreateIndex
CREATE INDEX "uploadGrant_expiresAt_idx" ON "uploadGrant"("expiresAt");

-- AddForeignKey
ALTER TABLE "uploadGrant" ADD CONSTRAINT "uploadGrant_bookingId_organizationId_fkey" FOREIGN KEY ("bookingId", "organizationId") REFERENCES "booking"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- RLS: mesmo padrão de "bookingAttachment". Os grants para app_runtime já vêm de
-- ALTER DEFAULT PRIVILEGES (20260720120000_add_rls_policies); o consumo precisa
-- de UPDATE, então ele NÃO é revogado aqui. DELETE fica disponível para a
-- limpeza futura de grants expirados.
ALTER TABLE "uploadGrant" ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "uploadGrant"
  USING ("organizationId" = current_setting('app.tenant_id', true) OR current_setting('app.bypass_rls', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.tenant_id', true) OR current_setting('app.bypass_rls', true) = 'on');
