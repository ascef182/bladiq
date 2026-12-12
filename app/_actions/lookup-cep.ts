"use server";
import { z } from "zod";
import { authActionClient } from "@/lib/safe-action";
import {
  normalizeCep,
  parseViaCepResponse,
  type CepAddress,
} from "@/lib/br/cep";

export type CepLookupResult =
  | { status: "found"; address: CepAddress }
  | { status: "not_found" }
  | { status: "unavailable" };

const VIACEP_TIMEOUT_MS = 4000;

/**
 * Busca de endereço por CEP no ViaCEP. Roda no servidor, não no navegador:
 * não depende de CORS nem de liberar a origem na CSP, e o tempo de espera é
 * limitado para a tela nunca ficar travada. Qualquer falha vira
 * "unavailable" e o formulário segue com preenchimento manual.
 * Exige sessão (o cadastro de negócio só abre para quem já tem conta).
 */
export const lookupCep = authActionClient
  .inputSchema(z.object({ cep: z.string().max(20) }))
  .action(async ({ parsedInput }): Promise<CepLookupResult> => {
    const cep = normalizeCep(parsedInput.cep);
    if (!cep) return { status: "not_found" };

    try {
      const response = await fetch(`https://viacep.com.br/ws/${cep}/json/`, {
        signal: AbortSignal.timeout(VIACEP_TIMEOUT_MS),
        cache: "no-store",
        headers: { accept: "application/json" },
      });
      if (!response.ok) return { status: "unavailable" };
      const address = parseViaCepResponse(await response.json());
      return address ? { status: "found", address } : { status: "not_found" };
    } catch {
      return { status: "unavailable" };
    }
  });
