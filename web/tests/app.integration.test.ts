/**
 * The whole server path against a real Postgres: sign-up, sign-in, one user's
 * data staying out of another's reach, and the sensor upload.
 *
 *   createdb bonsai_test
 *   DIRECT_URL=postgresql://localhost/bonsai_test npx prisma migrate deploy
 *   TEST_DATABASE_URL=postgresql://localhost/bonsai_test npm test
 *
 * Skipped without TEST_DATABASE_URL. Never point it at the live database.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const url = process.env.TEST_DATABASE_URL;
const ORIGIN = "http://localhost:3000";
const PASSWORD = "correct horse battery";

describe.skipIf(!url)("Bonsai server", () => {
  const run = Date.now();
  const alice = { email: `alice-${run}@example.com`, token: "", cookie: "" };
  const bob = { email: `bob-${run}@example.com`, token: "", cookie: "" };

  let db: typeof import("@/lib/db");
  let auth: typeof import("@/lib/auth");
  let plants: typeof import("@/app/api/plants/route");
  let plant: typeof import("@/app/api/plants/[id]/route");
  let readings: typeof import("@/app/api/plants/[id]/readings/route");
  let devices: typeof import("@/app/api/devices/route");
  let device: typeof import("@/app/api/devices/[id]/route");
  let diagnose: typeof import("@/app/api/plants/[id]/diagnose/route");
  let chat: typeof import("@/app/api/chat/route");
  let ingest: typeof import("@/app/api/ingest/route");
  let me: typeof import("@/app/api/me/route");
  let claude: typeof import("@/lib/ai/claude");
  let links: string[];

  const request = (path: string, token: string | null, body?: unknown, method = body === undefined ? "GET" : "POST") =>
    new Request(ORIGIN + path, {
      method,
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
  const params = (id: string) => ({ params: Promise.resolve({ id }) });
  const authPost = (path: string, body: unknown, origin = ORIGIN) =>
    auth.getAuth().handler(
      new Request(`${ORIGIN}/api/auth${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin },
        body: JSON.stringify(body),
      }),
    );

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.BETTER_AUTH_SECRET = "test-secret-that-is-long-enough-1234";
    process.env.BETTER_AUTH_URL = ORIGIN;
    delete process.env.RESEND_API_KEY;
    links = [];
    vi.spyOn(console, "log").mockImplementation((m: unknown) => {
      const link = String(m).match(/https?:\S+/)?.[0];
      if (link) links.push(link);
    });

    db = await import("@/lib/db");
    auth = await import("@/lib/auth");
    plants = await import("@/app/api/plants/route");
    plant = await import("@/app/api/plants/[id]/route");
    readings = await import("@/app/api/plants/[id]/readings/route");
    devices = await import("@/app/api/devices/route");
    device = await import("@/app/api/devices/[id]/route");
    diagnose = await import("@/app/api/plants/[id]/diagnose/route");
    chat = await import("@/app/api/chat/route");
    ingest = await import("@/app/api/ingest/route");
    me = await import("@/app/api/me/route");
    claude = await import("@/lib/ai/claude");
  });

  afterAll(async () => {
    await db.prisma.user.deleteMany({ where: { email: { in: [alice.email, bob.email] } } });
    await db.prisma.$disconnect();
  });

  it("needs a confirmed email before anyone can sign in", async () => {
    for (const who of [alice, bob]) {
      const up = await authPost("/sign-up/email", { email: who.email, password: PASSWORD, name: "Test", callbackURL: "/" });
      expect(up.status).toBe(200);

      const early = await authPost("/sign-in/email", { email: who.email, password: PASSWORD });
      expect(early.status).toBe(403);
      expect(early.headers.get("set-auth-token")).toBeNull();

      const confirm = await auth.getAuth().handler(new Request(links.at(-1)!));
      expect(confirm.status).toBeLessThan(400);

      const signIn = await authPost("/sign-in/email", { email: who.email, password: PASSWORD });
      expect(signIn.status).toBe(200);
      who.token = signIn.headers.get("set-auth-token")!;
      who.cookie = signIn.headers.get("set-cookie")!.split(";")[0];
    }

    const wrong = await authPost("/sign-in/email", { email: alice.email, password: "wrong password" });
    expect(wrong.status).toBe(401);
    const profile = await (await me.GET(request("/api/me", alice.token))).json();
    expect(profile.profile).toMatchObject({ email: alice.email, role: "user" });
  });

  it("accepts the browser's cookie, and refuses missing or unsigned tokens", async () => {
    const byCookie = new Request(`${ORIGIN}/api/plants`, { headers: { cookie: alice.cookie } });
    expect((await plants.GET(byCookie)).status).toBe(200);
    expect((await plants.GET(request("/api/plants", null))).status).toBe(401);
    const unsigned = decodeURIComponent(alice.token).split(".")[0];
    expect((await plants.GET(request("/api/plants", unsigned))).status).toBe(401);
  });

  it("refuses sign-in requests that send people to another site", async () => {
    const res = await authPost("/sign-in/email", { email: alice.email, password: PASSWORD, callbackURL: "https://evil.example" });
    expect(res.status).toBe(403);
  });

  it("gives admin to a listed address only once it is confirmed", async () => {
    const email = `admin-${run}@example.com`;
    await db.prisma.$executeRaw`insert into private.bootstrap_admin_emails values (${email.toUpperCase()})`;
    try {
      const user = await db.prisma.user.create({ data: { name: "A", email }, select: { id: true } });
      const role = async () => (await db.prisma.profile.findUnique({ where: { id: user.id } }))?.role;
      expect(await role()).toBe("user");
      await db.prisma.user.update({ where: { id: user.id }, data: { emailVerified: true } });
      expect(await role()).toBe("admin");
    } finally {
      await db.prisma.user.deleteMany({ where: { email } });
      await db.prisma.$executeRaw`delete from private.bootstrap_admin_emails where email = ${email.toUpperCase()}`;
    }
  });

  describe("with a plant and a device", () => {
    let plantId = "";
    let deviceToken = "";
    const post = async (body: unknown, token = deviceToken) => ingest.POST(request("/api/ingest", token, body));
    const accepted = async (body: unknown) => (await (await post(body)).json()).accepted;

    beforeAll(async () => {
      const created = await plants.POST(request("/api/plants", alice.token, { name: "Juniper" }));
      expect(created.status).toBe(201);
      plantId = (await created.json()).plant.id;
      const device = await devices.POST(request("/api/devices", alice.token, { plantId, name: "node" }));
      expect(device.status).toBe(201);
      deviceToken = (await device.json()).token;
    });

    it("hides one user's plant from another", async () => {
      expect((await (await plants.GET(request("/api/plants", bob.token))).json()).plants).toEqual([]);
      expect((await plant.GET(request("/x", bob.token), params(plantId))).status).toBe(404);
      expect((await plant.PATCH(request("/x", bob.token, { name: "Mine" }, "PATCH"), params(plantId))).status).toBe(404);
      expect((await plant.DELETE(request("/x", bob.token, undefined, "DELETE"), params(plantId))).status).toBe(404);
      expect((await readings.GET(request("/x?hours=24", bob.token), params(plantId))).status).toBe(404);
      expect((await devices.POST(request("/api/devices", bob.token, { plantId }))).status).toBe(404);
      expect((await (await devices.GET(request("/api/devices", bob.token))).json()).devices).toEqual([]);
    });

    it("never returns a device's token hash", async () => {
      const list = await (await devices.GET(request("/api/devices", alice.token))).text();
      const one = await (await plant.GET(request("/x", alice.token), params(plantId))).text();
      expect(list + one).not.toMatch(/token/i);
    });

    it("refuses bad uploads", async () => {
      expect((await post({ readings: [] }, "WRONG")).status).toBe(401);
      expect((await ingest.POST(request("/api/ingest", null, { readings: [] }))).status).toBe(401);
      expect((await post("not json")).status).toBe(400);
      expect((await post({ readings: Array.from({ length: 501 }, (_, i) => ({ seq: i + 1 })) })).status).toBe(413);
    });

    it("stores each reading once, however often it is sent", async () => {
      expect(await accepted({ readings: [1, 2, 3].map((seq) => ({ seq, moisture: 40 + seq })) })).toBe(3);
      expect(await accepted({ readings: [1, 2].map((seq) => ({ seq, moisture: 99 })) })).toBe(0);
      expect(await accepted({ readings: [3, 4, 4].map((seq) => ({ seq, moisture: 50 })) })).toBe(1);

      const batch = { readings: [5, 6].map((seq) => ({ seq, moisture: 48 })) };
      const both = await Promise.all([accepted(batch), accepted(batch)]);
      expect(both.sort()).toEqual([0, 2]);
      expect(await db.prisma.reading.count({ where: { plantId } })).toBe(6);
    });

    it("ignores a claimed plant, source or future time", async () => {
      const other = "99999999-9999-9999-9999-999999999999";
      const ts = new Date(Date.now() + 864e5).toISOString();
      expect(await accepted({ readings: [{ seq: 7, moisture: 120, source: "manual", plant_id: other, ts }] })).toBe(1);
      const row = await db.prisma.reading.findFirst({ where: { plantId, seq: 7 } });
      expect(row).toMatchObject({ source: "device", moisture: 100 });
      expect(row!.ts.getTime()).toBeLessThanOrEqual(Date.now());
    });

    it("shows device readings as live, and never simulated ones", async () => {
      const { deviceId } = (await db.prisma.reading.findFirst({ where: { plantId } }))!;
      await db.prisma.reading.create({
        data: { plantId, deviceId, moisture: 1, source: "simulated", ts: new Date(Date.now() + 1000) },
      });
      const latest = (await (await plant.GET(request("/x", alice.token), params(plantId))).json()).plant.latest;
      expect(latest).toMatchObject({ freshness: "live", moisture: 100 });
      await expect(
        db.prisma.reading.create({ data: { plantId, deviceId, source: "made up" } }),
      ).rejects.toThrow();
    });

    it("averages each hour and drops raw readings after three months", async () => {
      const hour = new Date(Date.now() - 5 * 3600e3);
      hour.setUTCMinutes(10, 0, 0);
      const old = new Date(Date.now() - 200 * 864e5).toISOString();
      const ts = hour.toISOString();
      await accepted({ readings: [{ seq: 20, moisture: 30, ts }, { seq: 21, moisture: 5, ts: old }] });
      await accepted({ readings: [{ seq: 22, moisture: 50, ts }] });

      hour.setUTCMinutes(0);
      const rows = await db.prisma.readingHourly.findMany({ where: { plantId, hour } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ moistureAvg: 40, moistureMin: 30, moistureMax: 50, n: 2 });
      expect(await db.prisma.reading.count({ where: { plantId, seq: 21 } })).toBe(0);

      const chart = await (await readings.GET(request("/x?hours=240", alice.token), params(plantId))).json();
      expect(chart.resolution).toBe("hourly");
    });

    it("records waterings and returns the target state", async () => {
      await db.prisma.desiredState.create({ data: { plantId, wateringEnabled: true, triggerPct: 28 } });
      const res = await (
        await post({ watering_events: [{ trigger_type: "manual", duration_seconds: 5 }, { trigger_type: "made up", duration_seconds: 5 }] })
      ).json();
      expect(res).toMatchObject({ events_accepted: 1, desired_state: { watering_enabled: true, trigger_pct: 28 } });
      const poll = await (await ingest.GET(request("/api/ingest", deviceToken))).json();
      expect(poll).toMatchObject({ last_seq: 22, desired_state: { max_run_seconds: 300 } });
    });

    it("stops a revoked device", async () => {
      const { id } = (await db.prisma.device.findFirst({ where: { plantId } }))!;
      for (const method of ["POST", "DELETE"] as const) {
        expect((await device[method](request("/x", bob.token, undefined, method), params(id))).status).toBe(404);
      }
      expect((await post({ readings: [] })).status).toBe(200);

      const rotated = await device.POST(request("/x", alice.token, undefined, "POST"), params(id));
      expect((await post({ readings: [] })).status).toBe(401);
      deviceToken = (await rotated.json()).token;
      expect((await post({ readings: [] })).status).toBe(200);

      expect((await device.DELETE(request("/x", alice.token, undefined, "DELETE"), params(id))).status).toBe(200);
      expect((await post({ readings: [] })).status).toBe(401);
      expect((await device.POST(request("/x", alice.token, undefined, "POST"), params(id))).status).toBe(404);
    });

    it("refuses malformed ids and levels outside 0 to 100", async () => {
      expect((await plant.GET(request("/x", alice.token), params("nope"))).status).toBe(404);
      expect((await devices.POST(request("/x", alice.token, { plantId: "nope" }))).status).toBe(404);
      expect((await plants.POST(request("/x", alice.token, { name: "P", refillPct: 101 }))).status).toBe(400);
      expect((await plant.PATCH(request("/x", alice.token, { triggerPct: -1 }, "PATCH"), params(plantId))).status).toBe(400);
    });

    it("refuses another plant's photo and long messages before spending an AI call", async () => {
      const theirs = await (await plants.POST(request("/x", bob.token, { name: "Elm" }))).json();
      const photo = await db.prisma.photo.create({ data: { plantId: theirs.plant.id, storagePath: "x" } });
      for (const photoId of [photo.id, "nope"]) {
        const body = { imageBase64: "a".repeat(200), photoId };
        expect((await diagnose.POST(request("/x", alice.token, body), params(plantId))).status).toBe(404);
      }
      expect((await chat.POST(request("/x", alice.token, { message: "a".repeat(8001) }))).status).toBe(413);
      const owner = (await db.prisma.user.findUnique({ where: { email: alice.email } }))!;
      expect(await db.prisma.llmUsage.count({ where: { userId: owner.id } })).toBe(0);
    });
  });

  it("holds the daily AI limit under simultaneous requests", async () => {
    const { id } = (await db.prisma.user.findUnique({ where: { email: bob.email } }))!;
    const results = await Promise.all(Array.from({ length: 9 }, () => claude.reserveCall(id, "species_id")));
    expect(results.filter(Boolean)).toHaveLength(claude.DAILY_LIMITS.species_id);
    await claude.recordTokens(id, "species_id", { input_tokens: 7, output_tokens: 3 });
    const usage = await db.prisma.llmUsage.findFirst({ where: { userId: id } });
    expect(usage).toMatchObject({ calls: 5, inputTokens: 7n });
  });
});
