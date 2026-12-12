import { describe, expect, test } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/robots.txt/route";

describe("robots.txt", () => {
  test("não anuncia o painel da plataforma", async () => {
    const body = await GET(new NextRequest("https://bladiq.com/robots.txt", { headers: { host: "bladiq.com" } })).text();

    expect(body).not.toMatch(/superadmin/i);
    expect(body).toContain("Disallow: /dashboard");
  });
});
