-- Mesmo desvio já corrigido em 20261009000000 (consentLog): produção está com
-- RLS ligado em "twoFactor" e "stripeEvent" sem nenhuma política, e nenhuma
-- migration deste histórico ligou isso. Sem política, o Postgres nega tudo à
-- role da aplicação (app_runtime):
--   - ativar o 2FA falha com "new row violates row-level security policy";
--   - o webhook do Stripe não consegue registrar o evento recebido.
--
-- Nenhuma das duas tem "organizationId": são escopo de plataforma
-- ("twoFactor" pertence ao usuário; "stripeEvent" é o registro de
-- idempotência dos webhooks), então não há política por tenant a escrever.
-- Idempotente: no-op onde o RLS já está desligado.
ALTER TABLE "twoFactor" DISABLE ROW LEVEL SECURITY;
ALTER TABLE "stripeEvent" DISABLE ROW LEVEL SECURITY;
