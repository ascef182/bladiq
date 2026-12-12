import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { deleteRefundClaimsForOrgs } from "../helpers/db";

/**
 * Ciclo 0: o status de pagamento vem só do backend; liberar um hold nunca
 * derruba pagamento confirmado ou em processamento. Stripe é um dublê: nada
 * aqui fala com a API real.
 */

const mocks = vi.hoisted(() => ({
  refundsCreate: vi.fn(),
  sessionsCreate: vi.fn(),
  sessionsRetrieve: vi.fn(),
  sessionsExpire: vi.fn(),
  notify: vi.fn(),
  reminder: vi.fn(),
  waitlist: vi.fn(),
  host: "",
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: mocks.host }),
}));
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limit")>()),
  checkRateLimit: async () => ({ allowed: true }),
}));
vi.mock("@/lib/notifications", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/notifications")>()),
  enqueueBookingNotification: mocks.notify,
  enqueueBookingReminder: mocks.reminder,
  enqueueWaitlistNotification: mocks.waitlist,
}));
vi.mock("stripe", async (importOriginal) => {
  const mod = await importOriginal<typeof import("stripe")>();
  const Real = mod.default;
  class FakeStripe extends Real {
    constructor(...args: ConstructorParameters<typeof Real>) {
      super(...args);
      Object.defineProperty(this, "refunds", {
        value: { create: mocks.refundsCreate },
        configurable: true,
      });
      Object.defineProperty(this, "checkout", {
        value: {
          sessions: {
            create: mocks.sessionsCreate,
            retrieve: mocks.sessionsRetrieve,
            expire: mocks.sessionsExpire,
          },
        },
        configurable: true,
      });
    }
  }
  return { ...mod, default: FakeStripe };
});

import { prisma } from "@/lib/prisma";
import { db } from "@/lib/db";
import { getStripe } from "@/lib/stripe";
import { runWithPlatformScope, runWithTenant } from "@/lib/tenant-context";
import { expireStaleHolds } from "@/lib/services/booking-service";
import { getBookingStatusView } from "@/lib/services/booking-status-service";
import { previewCancellationForCustomer } from "@/lib/services/cancellation-preview-service";
import {
  cancelBooking,
  cancelBookingForCustomer,
} from "@/lib/services/booking-service";
import { listBookingsForUser } from "@/lib/services/customer-app-service";
import { createBookingAccessToken } from "@/lib/booking-access-token";
import { createBookingPaymentCheckout } from "@/app/_actions/create-booking-payment-checkout";
import { releaseBookingHold } from "@/app/_actions/release-booking-hold";
import { POST as connectWebhook } from "@/app/api/stripe/connect/webhook/route";

process.env.STRIPE_SECRET_KEY ||= "sk_test_fake";
process.env.BETTER_AUTH_SECRET ||= "secret-de-teste";
process.env.NEXT_PUBLIC_APP_URL ||= "http://lvh.me:3000";
// Os hosts abaixo são "<slug>.lvh.me": não depende da porta do .env local.
process.env.NEXT_PUBLIC_ROOT_DOMAIN = "lvh.me";
const CONNECT_SECRET = "whsec_test_cycle0";
process.env.STRIPE_CONNECT_WEBHOOK_SECRET = CONNECT_SECRET;

const suffix = randomUUID().slice(0, 8);
const org = {
  id: randomUUID(),
  slug: `c0pay-${suffix}`,
  acct: `acct_c0_${suffix}`,
};
const other = { id: randomUUID(), slug: `c0oth-${suffix}` };
const userId = randomUUID();
let base: {
  locationId: string;
  staffId: string;
  serviceId: string;
  customerId: string;
};
let slot = 0;

beforeAll(async () => {
  await prisma.organization.create({
    data: {
      id: org.id,
      slug: org.slug,
      name: "Pay Org",
      timezone: "America/Manaus",
      stripeConnectAccountId: org.acct,
      chargesEnabled: true,
    },
  });
  await prisma.organization.create({
    data: { id: other.id, slug: other.slug, name: "Outra" },
  });
  await prisma.user.create({
    data: { id: userId, name: "C", email: `${userId}@example.com` },
  });
  base = await runWithPlatformScope(async () => {
    const location = await db.location.create({
      data: {
        organizationId: org.id,
        name: "F",
        addressLine1: "Rua 1",
        postalCode: "00000",
        city: "Manaus",
      },
    });
    const staff = await db.staff.create({
      data: {
        organizationId: org.id,
        locationId: location.id,
        displayName: "Ana",
      },
    });
    const service = await db.service.create({
      data: {
        organizationId: org.id,
        name: "Corte",
        durationMinutes: 30,
        priceInCents: 6000,
        paymentMode: "DEPOSIT",
        depositPercent: 50,
      },
    });
    const customer = await db.customer.create({
      data: {
        organizationId: org.id,
        name: "C",
        email: `${userId}@example.com`,
        userId,
      },
    });
    return {
      locationId: location.id,
      staffId: staff.id,
      serviceId: service.id,
      customerId: customer.id,
    };
  });
});

afterAll(async () => {
  const owner = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    await owner.auditLog.deleteMany({ where: { organizationId: org.id } });
    await deleteRefundClaimsForOrgs(owner, [org.id]);
  } finally {
    await owner.$disconnect();
  }
  await runWithPlatformScope(async () => {
    await db.booking.deleteMany({ where: { organizationId: org.id } });
    await db.customer.deleteMany({ where: { organizationId: org.id } });
    await db.service.deleteMany({ where: { organizationId: org.id } });
    await db.staff.deleteMany({ where: { organizationId: org.id } });
    await db.location.deleteMany({ where: { organizationId: org.id } });
  });
  await prisma.user.deleteMany({ where: { id: userId } });
  await prisma.organization.deleteMany({
    where: { id: { in: [org.id, other.id] } },
  });
  await prisma.$disconnect();
});

beforeEach(() => {
  mocks.host = `${org.slug}.lvh.me`;
  mocks.waitlist.mockReset();
  mocks.sessionsExpire.mockResolvedValue({ status: "expired" });
  mocks.sessionsRetrieve.mockResolvedValue({
    status: "open",
    payment_status: "unpaid",
    url: "https://stripe.test/open",
  });
  mocks.sessionsCreate.mockResolvedValue({
    id: `cs_new_${randomUUID().slice(0, 8)}`,
    url: "https://stripe.test/new",
  });
  mocks.refundsCreate.mockResolvedValue({
    id: "re_1",
    status: "pending",
    amount: 3000,
  });
});
afterEach(async () => {
  vi.clearAllMocks();
  // Não deixa hold vencido para a varredura de outro arquivo (banco compartilhado).
  await runWithPlatformScope(() =>
    db.booking.updateMany({
      where: {
        organizationId: org.id,
        status: "PENDING_PAYMENT",
        expiresAt: { lt: new Date() },
      },
      data: { status: "CANCELLED" },
    }),
  );
});

type BookingData = Parameters<typeof db.booking.create>[0]["data"];
type Overrides = Partial<BookingData>;

async function booking(overrides: Overrides = {}) {
  slot += 1;
  const startAt = new Date(Date.now() + 72 * 3_600_000 + slot * 31 * 60_000);
  return runWithPlatformScope(() =>
    db.booking.create({
      data: {
        organizationId: org.id,
        locationId: base.locationId,
        staffId: base.staffId,
        serviceId: base.serviceId,
        customerId: base.customerId,
        startAt,
        endAt: new Date(startAt.getTime() + 30 * 60_000),
        status: "PENDING_PAYMENT",
        priceInCents: 6000,
        paymentMode: "DEPOSIT",
        paymentStatus: "PENDING",
        onlinePaymentAmountInCents: 3000,
        paymentReceivedInCents: 0,
        expiresAt: new Date(Date.now() + 30 * 60_000),
        stripeCheckoutSessionId: `cs_${randomUUID().replaceAll("-", "")}`,
        ...overrides,
      } as BookingData,
    }),
  );
}

const reload = (id: string) =>
  runWithPlatformScope(() => db.booking.findUniqueOrThrow({ where: { id } }));
const expiredHold = (overrides: Overrides = {}) =>
  booking({ expiresAt: new Date(Date.now() - 60_000), ...overrides });

function webhook(
  type: string,
  target: { id: string; stripeCheckoutSessionId: string | null },
  paymentStatus?: string,
  eventId = `evt_${randomUUID()}`,
) {
  const body = JSON.stringify({
    id: eventId,
    type,
    account: org.acct,
    data: {
      object: {
        id: target.stripeCheckoutSessionId,
        payment_intent: `pi_${target.id.slice(0, 8)}`,
        metadata: { bookingId: target.id },
        ...(paymentStatus ? { payment_status: paymentStatus } : {}),
      },
    },
  });
  const signature = getStripe().webhooks.generateTestHeaderString({
    payload: body,
    secret: CONNECT_SECRET,
  });
  return connectWebhook(
    new Request("http://localhost/api/stripe/connect/webhook", {
      method: "POST",
      body,
      headers: { "stripe-signature": signature },
    }),
  );
}

describe("webhooks: só dinheiro recebido confirma", () => {
  test("completed com payment_status unpaid fica em processamento e sem prazo", async () => {
    const hold = await booking();
    expect(
      (await webhook("checkout.session.completed", hold, "unpaid")).status,
    ).toBe(200);
    const after = await reload(hold.id);
    expect(after).toMatchObject({
      status: "PENDING_PAYMENT",
      paymentStatus: "PENDING",
      paidAt: null,
      expiresAt: null,
    });
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  test("async_payment_succeeded confirma", async () => {
    const hold = await booking();
    await webhook("checkout.session.completed", hold, "unpaid");
    await webhook("checkout.session.async_payment_succeeded", hold, "paid");
    expect(await reload(hold.id)).toMatchObject({
      status: "CONFIRMED",
      paymentStatus: "PAID",
      paymentReceivedInCents: 3000,
    });
    expect(mocks.notify).toHaveBeenCalledWith({
      bookingId: hold.id,
      type: "confirmation",
    });
  });

  test("pagamento assíncrono recusado cancela sem reembolso", async () => {
    const hold = await booking();
    await webhook("checkout.session.completed", hold, "unpaid");
    await webhook("checkout.session.async_payment_failed", hold, "unpaid");
    expect(await reload(hold.id)).toMatchObject({
      status: "CANCELLED",
      paymentStatus: "PENDING",
    });
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });

  test("fora de ordem: succeeded antes do completed unpaid continua confirmada", async () => {
    const hold = await booking();
    await webhook("checkout.session.async_payment_succeeded", hold, "paid");
    await webhook("checkout.session.completed", hold, "unpaid");
    expect(await reload(hold.id)).toMatchObject({
      status: "CONFIRMED",
      paymentStatus: "PAID",
    });
  });

  test("duplicado com outro event.id não repete confirmação nem reembolsa", async () => {
    const hold = await booking();
    await webhook("checkout.session.completed", hold, "paid");
    await webhook("checkout.session.completed", hold, "paid");
    expect(mocks.notify).toHaveBeenCalledTimes(1);
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });

  test("expired depois de completed não cancela reserva paga", async () => {
    const hold = await booking();
    await webhook("checkout.session.completed", hold, "paid");
    await webhook("checkout.session.expired", hold);
    expect((await reload(hold.id)).status).toBe("CONFIRMED");
  });
});

describe("liberação de holds vencidos", () => {
  test("sessão aberta é expirada no Stripe antes de liberar", async () => {
    const hold = await expiredHold();
    expect(await expireStaleHolds()).toContain(hold.id);
    expect(mocks.sessionsExpire).toHaveBeenCalledWith(
      hold.stripeCheckoutSessionId,
      {},
      { stripeAccount: org.acct },
    );
    expect((await reload(hold.id)).status).toBe("CANCELLED");
  });

  test("Checkout concluído (pago ou processando) nunca é liberado", async () => {
    const hold = await expiredHold();
    mocks.sessionsRetrieve.mockResolvedValue({
      status: "complete",
      payment_status: "paid",
    });
    expect(await expireStaleHolds()).not.toContain(hold.id);
    expect(await reload(hold.id)).toMatchObject({
      status: "PENDING_PAYMENT",
      expiresAt: null,
    });
    await webhook("checkout.session.completed", hold, "paid");
    expect((await reload(hold.id)).status).toBe("CONFIRMED");
  });

  test("Stripe indisponível: mantém e tenta de novo depois", async () => {
    const hold = await expiredHold();
    mocks.sessionsRetrieve.mockRejectedValue(new Error("timeout"));
    expect(await expireStaleHolds()).not.toContain(hold.id);
    expect((await reload(hold.id)).status).toBe("PENDING_PAYMENT");
  });

  test("depois de 24h nenhuma sessão do Stripe segue aberta: libera mesmo sem resposta", async () => {
    const hold = await booking({
      expiresAt: new Date(Date.now() - 25 * 3_600_000),
    });
    mocks.sessionsRetrieve.mockRejectedValue(new Error("timeout"));
    expect(await expireStaleHolds()).toContain(hold.id);
  });

  test("reserva paga entre a leitura e a escrita não é cancelada", async () => {
    const hold = await expiredHold();
    mocks.sessionsExpire.mockImplementation(async (sessionId: string) => {
      if (sessionId === hold.stripeCheckoutSessionId)
        await webhook("checkout.session.completed", hold, "paid");
      return { status: "expired" };
    });
    expect(await expireStaleHolds()).not.toContain(hold.id);
    expect(await reload(hold.id)).toMatchObject({
      status: "CONFIRMED",
      paymentStatus: "PAID",
    });
  });

  test("reserva confirmada nunca entra na varredura", async () => {
    const paid = await expiredHold({
      status: "CONFIRMED",
      paymentStatus: "PAID",
    });
    expect(await expireStaleHolds()).not.toContain(paid.id);
    expect((await reload(paid.id)).status).toBe("CONFIRMED");
  });

  test("hold sem sessão no Stripe é liberado direto", async () => {
    const hold = await expiredHold({ stripeCheckoutSessionId: null });
    expect(await expireStaleHolds()).toContain(hold.id);
  });
});

const checkoutFor = (bookingId: string) =>
  createBookingPaymentCheckout({
    bookingId,
    ...createBookingAccessToken(bookingId),
  });

describe("pagar de novo e liberar pelo link", () => {
  test("o id da reserva sozinho não abre cobrança nem entrega o link assinado", async () => {
    const hold = await booking({ stripeCheckoutSessionId: null });
    const result = await createBookingPaymentCheckout({
      bookingId: hold.id,
      ...createBookingAccessToken(randomUUID()),
    });
    expect(result?.serverError).toBeDefined();
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
  });

  test("duas tentativas mandam os mesmos parâmetros ao Stripe (idempotência)", async () => {
    const hold = await booking({ stripeCheckoutSessionId: null });
    await checkoutFor(hold.id);
    await runWithPlatformScope(() =>
      db.booking.update({
        where: { id: hold.id },
        data: { stripeCheckoutSessionId: null },
      }),
    );
    await new Promise((resolve) => setImmediate(resolve));
    await checkoutFor(hold.id);
    const [[first], [second]] = mocks.sessionsCreate.mock.calls;
    expect(second.success_url).toBe(first.success_url);
  });

  test("reserva liberada enquanto a cobrança era criada: sessão é encerrada", async () => {
    const hold = await booking({ stripeCheckoutSessionId: null });
    mocks.sessionsCreate.mockImplementationOnce(async () => {
      await runWithPlatformScope(() =>
        db.booking.update({
          where: { id: hold.id },
          data: { status: "CANCELLED" },
        }),
      );
      return { id: "cs_late", url: "https://stripe.test/late" };
    });
    const result = await checkoutFor(hold.id);
    expect(result?.serverError).toBeDefined();
    expect(result?.data).toBeUndefined();
    expect(mocks.sessionsExpire.mock.calls[0]?.[0]).toBe("cs_late");
    expect((await reload(hold.id)).stripeCheckoutSessionId).toBeNull();
  });

  test("reaproveita a sessão aberta em vez de criar uma segunda cobrança", async () => {
    const hold = await booking();
    const result = await checkoutFor(hold.id);
    expect(result?.data?.url).toBe("https://stripe.test/open");
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
  });

  test("não abre nova cobrança se o Checkout já foi concluído", async () => {
    const hold = await booking();
    mocks.sessionsRetrieve.mockResolvedValue({
      status: "complete",
      payment_status: "paid",
    });
    const result = await checkoutFor(hold.id);
    expect(result?.serverError).toBeDefined();
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
  });

  test("o retorno do Stripe aponta para a página de status assinada", async () => {
    const hold = await booking({ stripeCheckoutSessionId: null });
    await checkoutFor(hold.id);
    const [params] = mocks.sessionsCreate.mock.calls[0]!;
    expect(params.success_url).toContain(
      `/booking/status?booking=${hold.id}&expires=`,
    );
    expect(params.success_url).not.toContain("booking=success");
    expect(params.cancel_url).toBe(params.success_url);
  });

  test("liberar com token válido cancela o hold", async () => {
    const hold = await booking();
    const result = await releaseBookingHold({
      bookingId: hold.id,
      ...createBookingAccessToken(hold.id),
    });
    expect(result?.data).toBeDefined();
    expect((await reload(hold.id)).status).toBe("CANCELLED");
  });

  test("liberar com token de outra reserva é recusado", async () => {
    const hold = await booking();
    const result = await releaseBookingHold({
      bookingId: hold.id,
      ...createBookingAccessToken(randomUUID()),
    });
    expect(result?.serverError).toBeDefined();
    expect((await reload(hold.id)).status).toBe("PENDING_PAYMENT");
  });

  test("liberar com pagamento em processamento é recusado", async () => {
    const hold = await booking();
    mocks.sessionsRetrieve.mockResolvedValue({
      status: "complete",
      payment_status: "unpaid",
    });
    const result = await releaseBookingHold({
      bookingId: hold.id,
      ...createBookingAccessToken(hold.id),
    });
    expect(result?.serverError).toBeDefined();
    expect((await reload(hold.id)).status).toBe("PENDING_PAYMENT");
  });
});

describe("página de status", () => {
  const view = (
    id: string,
    access = createBookingAccessToken(id),
    organizationId = org.id,
  ) =>
    runWithTenant(organizationId, () =>
      getBookingStatusView({ bookingId: id, ...access }),
    );

  test("sem token válido não revela nada", async () => {
    const hold = await booking();
    expect(
      await view(hold.id, { token: "forjado", expiresAt: Date.now() + 1000 }),
    ).toBeNull();
  });

  test("o token não atravessa estabelecimentos", async () => {
    const hold = await booking();
    expect(
      await view(hold.id, createBookingAccessToken(hold.id), other.id),
    ).toBeNull();
  });

  test("pendente, em processamento e pago vêm do banco e do Stripe", async () => {
    const hold = await booking();
    expect((await view(hold.id))?.state).toBe("awaiting_payment");
    mocks.sessionsRetrieve.mockResolvedValue({
      status: "complete",
      payment_status: "paid",
    });
    expect((await view(hold.id))?.state).toBe("processing");
    await webhook("checkout.session.completed", hold, "paid");
    expect(await view(hold.id)).toMatchObject({
      state: "paid",
      timezone: "America/Manaus",
    });
  });

  test("não expõe dados do cliente", async () => {
    const hold = await booking();
    expect(JSON.stringify(await view(hold.id))).not.toContain("@example.com");
  });
});

describe("prévia do cancelamento", () => {
  const preview = (id: string, customerId = base.customerId, now?: Date) =>
    runWithTenant(org.id, () =>
      previewCancellationForCustomer(id, customerId, now),
    );

  test("dentro do prazo grátis: devolve o sinal e não cancela nada", async () => {
    const paid = await booking({
      status: "CONFIRMED",
      paymentStatus: "PAID",
      expiresAt: null,
    });
    expect(await preview(paid.id)).toMatchObject({
      allowed: true,
      lateCancellation: false,
      refundInCents: 3000,
      retainedInCents: 0,
    });
    expect((await reload(paid.id)).status).toBe("CONFIRMED");
  });

  test("tardio: o sinal fica retido", async () => {
    const paid = await booking({
      status: "CONFIRMED",
      paymentStatus: "PAID",
      expiresAt: null,
    });
    const almostThere = new Date(paid.startAt.getTime() - 60_000);
    expect(await preview(paid.id, base.customerId, almostThere)).toMatchObject({
      lateCancellation: true,
      refundInCents: 0,
      retainedInCents: 3000,
    });
  });

  test("reserva de outra pessoa não é revelada", async () => {
    const paid = await booking({ status: "CONFIRMED" });
    await expect(preview(paid.id, randomUUID())).rejects.toThrow(
      "Reserva não encontrada.",
    );
  });
});

describe("minhas reservas no app", () => {
  test("leva o fuso do estabelecimento e preserva o instante gravado", async () => {
    const created = await booking({ status: "CONFIRMED" });
    const list = await listBookingsForUser(userId);
    const found = list.find((item) => item.id === created.id)!;
    expect(found.organization.timezone).toBe("America/Manaus");
    expect(found.startAt.getTime()).toBe(created.startAt.getTime());
  });
});

const markPaidAfterCancel = (hold: {
  id: string;
  stripeCheckoutSessionId: string | null;
}) =>
  prisma.stripeEvent.create({
    data: {
      id: `paid-after-cancel:${hold.id}:${hold.stripeCheckoutSessionId}`,
      type: "paid_after_cancel",
      status: "PROCESSED",
    },
  });

describe("retomada e concorrência (apontamentos da revisão do PR 31)", () => {
  test("reenvio do mesmo evento conclui a confirmação que ficou pela metade", async () => {
    const hold = await booking();
    const eventId = `evt_${randomUUID()}`;
    mocks.notify.mockRejectedValueOnce(new Error("fila fora do ar"));
    const first = await webhook("checkout.session.completed", hold, "paid", eventId);
    expect(first.status).toBe(500);

    const retry = await webhook("checkout.session.completed", hold, "paid", eventId);

    expect(retry.status).toBe(200);
    expect(mocks.notify).toHaveBeenCalledTimes(2);
    expect(mocks.reminder).toHaveBeenCalledTimes(1);
    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });

  test("retoma o reembolso quando o pagamento já tinha sido registrado", async () => {
    const hold = await booking({
      status: "CANCELLED",
      cancelledAt: new Date(Date.now() - 60_000),
      paymentStatus: "PAID",
      paidAt: new Date(),
      paymentReceivedInCents: 3000,
    });
    await runWithPlatformScope(() =>
      db.booking.update({
        where: { id: hold.id },
        data: { stripePaymentIntentId: `pi_${hold.id.slice(0, 8)}` },
      }),
    );

    // A entrega anterior deste mesmo evento falhou depois de registrar o pagamento.
    const eventId = `evt_${randomUUID()}`;
    await prisma.stripeEvent.create({
      data: { id: eventId, type: "checkout.session.completed", status: "FAILED" },
    });

    await markPaidAfterCancel(hold);
    await webhook("checkout.session.completed", hold, "paid", eventId);

    expect(mocks.refundsCreate).toHaveBeenCalledTimes(1);
  });

  test("sinal retido por cancelamento tardio não é devolvido por evento repetido", async () => {
    const hold = await booking({
      status: "CANCELLED",
      cancelledAt: new Date(),
      paymentStatus: "PAID",
      paidAt: new Date(Date.now() - 3_600_000),
      paymentReceivedInCents: 3000,
    });
    await runWithPlatformScope(() =>
      db.booking.update({
        where: { id: hold.id },
        data: { stripePaymentIntentId: `pi_${hold.id.slice(0, 8)}` },
      }),
    );

    const eventId = `evt_${randomUUID()}`;
    await prisma.stripeEvent.create({
      data: { id: eventId, type: "checkout.session.completed", status: "FAILED" },
    });

    await webhook("checkout.session.completed", hold, "paid", eventId);

    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });

  test("liberar um hold que o Stripe já cancelou conta como liberado", async () => {
    const hold = await booking();
    mocks.sessionsExpire.mockImplementationOnce(async () => {
      await runWithPlatformScope(() =>
        db.booking.update({ where: { id: hold.id }, data: { status: "CANCELLED" } }),
      );
      return { status: "expired" };
    });

    const result = await releaseBookingHold({
      bookingId: hold.id,
      ...createBookingAccessToken(hold.id),
    });

    expect(result?.serverError).toBeUndefined();
    expect(result?.data).toBeDefined();
  });

  test("liberar pelo link avisa quem está na fila de espera", async () => {
    const hold = await booking();
    const entry = await runWithPlatformScope(() =>
      db.waitlistEntry.create({
        data: {
          organizationId: org.id,
          serviceId: base.serviceId,
          customerId: base.customerId,
          desiredFrom: new Date(hold.startAt.getTime() - 60_000),
          desiredUntil: new Date(hold.endAt.getTime() + 60_000),
        },
      }),
    );

    await releaseBookingHold({ bookingId: hold.id, ...createBookingAccessToken(hold.id) });

    const after = await runWithPlatformScope(() =>
      db.waitlistEntry.findUniqueOrThrow({ where: { id: entry.id } }),
    );
    expect(after.status).toBe("NOTIFIED");
    await runWithPlatformScope(() => db.waitlistEntry.delete({ where: { id: entry.id } }));
  });

  test("um hold com erro não impede a liberação dos outros", async () => {
    const first = await expiredHold({ stripeCheckoutSessionId: null });
    const second = await expiredHold({ stripeCheckoutSessionId: null });
    const spy = vi
      .spyOn(db.booking, "updateMany")
      .mockRejectedValueOnce(new Error("conexão caiu"));

    const released = await expireStaleHolds();
    spy.mockRestore();

    expect(released.filter((id) => [first.id, second.id].includes(id))).toHaveLength(1);
  });

  test("cancelar com o valor de reembolso desatualizado pede nova confirmação", async () => {
    const paid = await booking({
      status: "CONFIRMED",
      paymentStatus: "PAID",
      paymentReceivedInCents: 3000,
      expiresAt: null,
    });

    await expect(
      runWithTenant(org.id, () =>
        cancelBookingForCustomer(paid.id, base.customerId, userId, 9999),
      ),
    ).rejects.toThrow(/condições/);
    expect((await reload(paid.id)).status).toBe("CONFIRMED");
  });
});

describe("apontamentos da revisão do PR 37", () => {
  const failedEvent = async () => {
    const id = `evt_${randomUUID()}`;
    await prisma.stripeEvent.create({
      data: { id, type: "checkout.session.completed", status: "FAILED" },
    });
    return id;
  };

  test("aviso da fila que não entrou volta a ficar disponível", async () => {
    const hold = await booking();
    const entry = await runWithPlatformScope(() =>
      db.waitlistEntry.create({
        data: {
          organizationId: org.id,
          serviceId: base.serviceId,
          customerId: base.customerId,
          desiredFrom: new Date(hold.startAt.getTime() - 60_000),
          desiredUntil: new Date(hold.endAt.getTime() + 60_000),
        },
      }),
    );
    mocks.waitlist.mockRejectedValue(new Error("fila fora do ar"));

    const result = await releaseBookingHold({
      bookingId: hold.id,
      ...createBookingAccessToken(hold.id),
    });

    expect(result?.data).toBeDefined();
    const after = await runWithPlatformScope(() =>
      db.waitlistEntry.findUniqueOrThrow({ where: { id: entry.id } }),
    );
    expect(after).toMatchObject({ status: "ACTIVE", notifyExpiresAt: null });
    await runWithPlatformScope(() => db.waitlistEntry.delete({ where: { id: entry.id } }));
  });

  test("retomar o reembolso repõe o valor recebido que não foi gravado", async () => {
    const hold = await booking({
      status: "CANCELLED",
      cancelledAt: new Date(Date.now() - 60_000),
      paymentStatus: "PAID",
      paidAt: new Date(),
      paymentReceivedInCents: 0,
    });
    await runWithPlatformScope(() =>
      db.booking.update({
        where: { id: hold.id },
        data: { stripePaymentIntentId: `pi_${hold.id.slice(0, 8)}` },
      }),
    );

    await markPaidAfterCancel(hold);
    await webhook("checkout.session.completed", hold, "paid", await failedEvent());

    expect((await reload(hold.id)).paymentReceivedInCents).toBe(3000);
    expect(mocks.refundsCreate).toHaveBeenCalledTimes(1);
  });

  test("retomar a confirmação não apaga o restante já recebido no balcão", async () => {
    const hold = await booking({
      status: "CONFIRMED",
      paymentStatus: "PAID",
      paidAt: new Date(),
      paymentReceivedInCents: 6000,
      expiresAt: null,
    });

    await webhook("checkout.session.completed", hold, "paid", await failedEvent());

    expect((await reload(hold.id)).paymentReceivedInCents).toBe(6000);
  });

  test("o cancelamento confere o reembolso no mesmo passo em que grava", async () => {
    const paid = await booking({
      status: "CONFIRMED",
      paymentStatus: "PAID",
      paymentReceivedInCents: 3000,
      expiresAt: null,
    });

    await expect(
      runWithTenant(org.id, () => cancelBooking(paid.id, userId, undefined, 9999)),
    ).rejects.toThrow(/condições/);
    expect((await reload(paid.id)).status).toBe("CONFIRMED");
  });
});

describe("segunda rodada de apontamentos do PR 37", () => {
  test("o pagamento depois do cancelamento deixa a marca que permite retomar", async () => {
    const hold = await booking({ status: "CANCELLED", cancelledAt: new Date() });

    await webhook("checkout.session.completed", hold, "paid");

    const marker = await prisma.stripeEvent.findUnique({
      where: { id: `paid-after-cancel:${hold.id}:${hold.stripeCheckoutSessionId}` },
    });
    expect(marker?.status).toBe("PROCESSED");
  });

  test("sinal retido não volta mesmo se o balcão regravou a data do pagamento", async () => {
    const hold = await booking({
      status: "CANCELLED",
      cancelledAt: new Date(Date.now() - 3_600_000),
      paymentStatus: "PAID",
      // recordOnSitePayment terminou depois do cancelamento.
      paidAt: new Date(),
      paymentReceivedInCents: 6000,
    });
    await runWithPlatformScope(() =>
      db.booking.update({
        where: { id: hold.id },
        data: { stripePaymentIntentId: `pi_${hold.id.slice(0, 8)}` },
      }),
    );
    const eventId = `evt_${randomUUID()}`;
    await prisma.stripeEvent.create({
      data: { id: eventId, type: "checkout.session.completed", status: "FAILED" },
    });

    await webhook("checkout.session.completed", hold, "paid", eventId);

    expect(mocks.refundsCreate).not.toHaveBeenCalled();
  });

  test("falha passageira no envio é repetida e a oferta continua valendo", async () => {
    const hold = await booking();
    const entry = await runWithPlatformScope(() =>
      db.waitlistEntry.create({
        data: {
          organizationId: org.id,
          serviceId: base.serviceId,
          customerId: base.customerId,
          desiredFrom: new Date(hold.startAt.getTime() - 60_000),
          desiredUntil: new Date(hold.endAt.getTime() + 60_000),
        },
      }),
    );
    mocks.waitlist.mockRejectedValueOnce(new Error("resposta perdida"));

    await releaseBookingHold({ bookingId: hold.id, ...createBookingAccessToken(hold.id) });

    const after = await runWithPlatformScope(() =>
      db.waitlistEntry.findUniqueOrThrow({ where: { id: entry.id } }),
    );
    expect(after.status).toBe("NOTIFIED");
    expect(mocks.waitlist).toHaveBeenCalledTimes(2);
    await runWithPlatformScope(() => db.waitlistEntry.delete({ where: { id: entry.id } }));
  });
});

describe("marca do pagamento depois do cancelamento", () => {
  test("falha ao gravar a marca não perde o reembolso no reenvio", async () => {
    const hold = await booking({ status: "CANCELLED", cancelledAt: new Date() });
    const eventId = `evt_${randomUUID()}`;
    const spy = vi
      .spyOn(db.stripeEvent, "upsert")
      .mockRejectedValueOnce(new Error("conexão caiu"));

    const first = await webhook("checkout.session.completed", hold, "paid", eventId);
    spy.mockRestore();
    const retry = await webhook("checkout.session.completed", hold, "paid", eventId);

    expect(first.status).toBe(500);
    expect(retry.status).toBe(200);
    expect(mocks.refundsCreate).toHaveBeenCalledTimes(1);
    expect((await reload(hold.id)).paymentReceivedInCents).toBe(3000);
  });
});
