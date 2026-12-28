import { randomUUID } from "node:crypto";
import request from "supertest";
import sharp from "sharp";
import { toVndDecimal } from "../src/common/utils/vnd-money";
import { ChatbotLimits } from "../src/modules/chatbot/chatbot-limits.service";
import {
  Conversation,
  GuestSession,
} from "../src/modules/chatbot/chatbot.schema";
import {
  origin,
  seedUs18World,
  startUs18App,
  stopUs18App,
  Us18App,
  Us18World,
} from "./helpers/us18-fixture";

const root = "/api/chatbot";
const knowledge = "/api/admin/chatbot/knowledge";
const consent = {
  version: "us69-v1",
  history: true,
  personalData: true,
  saveProfile: false,
};
const personal = {
  age: 25,
  heightCm: 175,
  weightKg: 70,
  activity: "MODERATE",
  equationCategory: "MALE",
  safety: "NONE",
};
const vector = [1, ...Array(127).fill(0)];

describe("US-69 API through MongoDB and both Nest instances", () => {
  let started: Us18App;
  let world: Us18World;
  let generate: (data: Record<string, unknown>) => object | Promise<object>;
  let generated: Record<string, unknown>[];
  const server = (index = 0) => request(started.apps[index].getHttpServer());
  const auth = (token: string) => ({
    Authorization: "Bearer " + token,
    Origin: origin,
  });
  const path = (id: string) => root + "/conversations/" + id;
  const store = () =>
    started.connection.collection<Conversation>("chat_conversations");
  const response = (value: object) =>
    new Response(JSON.stringify(value), { status: 200 });
  const defaultAnswer = (data: Record<string, unknown>) => {
    const sources = data.sources as { chunkId: string }[];
    const plans = data.candidates as { id: string }[];
    return {
      answer: sources.length ? "Hội viên được tập trong giờ mở cửa." : "",
      followUpQuestions: [],
      chunkIds: sources.slice(0, 1).map((item) => item.chunkId),
      recommendations: plans
        .slice(0, 1)
        .map((item) => ({
          planId: item.id,
          reason: "Có quyền lợi tập gym.",
          tradeOff: "Cần tự sắp xếp thời gian.",
        })),
    };
  };
  const modelResponse = (value: object) =>
    response({
      candidates: [
        {
          finishReason: "STOP",
          content: { parts: [{ text: JSON.stringify(value) }] },
        },
      ],
      usageMetadata: { promptTokenCount: 230, candidatesTokenCount: 60 },
    });

  beforeAll(async () => {
    started = await startUs18App(
      "gym_management_test_us69_chatbot",
      {
        CHATBOT_ENABLED: "true",
        GEMINI_API_KEY: "fixture-not-an-api-key",
        CHATBOT_EMBEDDING_DIMENSION: "128",
        CHATBOT_DAILY_BUDGET_USD: "1",
        CHATBOT_TOTAL_BUDGET_USD: "10",
        CHATBOT_VECTOR_INDEX: "",
      },
      2,
    );
  });
  afterAll(async () => {
    await stopUs18App(started);
  });
  beforeEach(async () => {
    world = await seedUs18World(started.app, started.connection);
    generate = defaultAnswer;
    generated = [];
    jest.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (!url.startsWith("https://generativelanguage.googleapis.com/"))
        throw new Error("Unexpected network request");
      if (url.endsWith(":embedContent"))
        return response({
          embedding: { values: vector },
          usageMetadata: { promptTokenCount: 50 },
        });
      if (url.endsWith(":countTokens")) return response({ totalTokens: 1600 });
      const body = JSON.parse(String(init?.body));
      const data = JSON.parse(body.contents[0].parts[0].text) as Record<
        string,
        unknown
      >;
      generated.push(data);
      return modelResponse(await generate(data));
    });
  });
  afterEach(() => jest.restoreAllMocks());

  async function guest() {
    const result = await server()
      .post(root + "/guest-session")
      .set("Origin", origin)
      .send({})
      .expect(204);
    const cookies = result.headers["set-cookie"] as unknown as string[];
    expect(cookies[0]).toMatch(/HttpOnly; SameSite=Lax/);
    return cookies[0].split(";")[0];
  }
  async function create(
    headers: Record<string, string> = auth(world.tokens.unlinked),
  ) {
    return (
      await server()
        .post(root + "/conversations")
        .set(headers)
        .send({ consent })
        .expect(201)
    ).body.id as string;
  }
  function post(
    id: string,
    version: number,
    message: string,
    headers: Record<string, string> = auth(world.tokens.unlinked),
  ) {
    return server()
      .post(path(id) + "/messages")
      .set(headers)
      .send({
        consent,
        message,
        clientTurnId: randomUUID(),
        conversationVersion: version,
      })
      .expect(202);
  }
  async function finish(id: string) {
    for (let attempt = 0; attempt < 50; attempt++) {
      const doc = await store().findOne({ _id: id });
      if (doc && !doc.pending) return doc;
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    throw new Error("Turn did not finish");
  }
  async function draft(
    version: number,
    audience = "PUBLIC",
    sourceId = "gym-rights",
  ) {
    return (
      await server()
        .post(knowledge)
        .set(auth(world.tokens.ADMIN))
        .send({
          sourceId,
          audience,
          version,
          title: "Quyền lợi Gym",
          author: "Nhóm test",
          sourceUri: "fixture/gym-rights",
          effectiveAt: "2025-01-01",
          content:
            "Hội viên được tập trong giờ mở cửa. Vui lòng xem danh mục để biết giá mới.",
        })
        .expect(201)
    ).body.id as string;
  }

  it("isolates guest, member and admin histories, validates Origin and claims only with both credentials", async () => {
    const cookie = await guest();
    const headers = { Cookie: cookie, Origin: origin };
    const stranger = { Cookie: await guest(), Origin: origin };
    const id = await create(headers);
    const session = await started.connection
      .collection<GuestSession>("guest_sessions")
      .findOne();
    expect(session?.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(cookie).not.toContain(session?.tokenHash);
    await server().get(path(id)).set(stranger).expect(404);
    await server()
      .delete(path(id))
      .set({ ...headers, Origin: "http://other.test" })
      .expect(403);
    await server().get(path(id)).set(auth(world.tokens.ADMIN)).expect(403);
    await server()
      .post(path(id) + "/claim")
      .set(auth(world.tokens.member))
      .send({})
      .expect(404);
    await server()
      .post(path(id) + "/claim")
      .set({ ...headers, ...auth(world.tokens.member) })
      .send({})
      .expect(200);
    await server().get(path(id)).set(auth(world.tokens.member)).expect(200);
    await server()
      .get(path(id))
      .set(auth(world.tokens.otherMember))
      .expect(404);
    await server().get(path(id)).set(headers).expect(401);
  });

  it("publishes real embedded chunks, separates audience/versions and rechecks live plans", async () => {
    const source = await draft(1);
    const restricted = await draft(1, "MEMBER", "member-rights");
    await server()
      .post(knowledge + "/" + source + "/publish")
      .set(auth(world.tokens.member))
      .send({})
      .expect(403);
    await server()
      .post(knowledge + "/" + source + "/publish")
      .set(auth(world.tokens.ADMIN))
      .send({})
      .expect(201);
    await server()
      .post(knowledge + "/" + restricted + "/publish")
      .set(auth(world.tokens.ADMIN))
      .send({})
      .expect(201);
    const replacement = await draft(2);
    await server()
      .post(knowledge + "/" + replacement + "/publish")
      .set(auth(world.tokens.ADMIN))
      .send({})
      .expect(201);
    const headers = { Origin: origin, Cookie: await guest() };
    const id = await create(headers);
    await started.connection
      .collection("plans")
      .updateOne(
        { _id: world.plan._id },
        { $set: { price: toVndDecimal("450000") }, $inc: { version: 1 } },
      );
    await post(id, 0, "Tôi muốn đăng ký gói GYM và hỏi quyền lợi.", headers);
    const first = (await finish(id)).turns[0];
    expect(first.state).toBe("COMPLETED");
    expect(first.result?.sources).toEqual([
      expect.objectContaining({ sourceId: "gym-rights", version: 2 }),
    ]);
    expect(first.result?.recommendations).toEqual([
      expect.objectContaining({ price: "450000", version: 1 }),
    ]);
    expect(generated[0].sources).toHaveLength(1);
    await server()
      .post(knowledge + "/" + replacement + "/retire")
      .set(auth(world.tokens.ADMIN))
      .send({})
      .expect(201);
    await started.connection
      .collection("plans")
      .updateOne({ _id: world.plan._id }, { $set: { status: "INACTIVE" } });
    await post(id, 1, "Tôi muốn đăng ký gói GYM.", headers);
    const second = (await finish(id)).turns[1];
    expect(second.result?.recommendations).toEqual([]);
    expect(second.result?.sources).toEqual([]);
    expect(generated).toHaveLength(1);
  });

  it("fences duplicate turns across servers and reuses requestId after an uncertain provider outcome", async () => {
    const id = await create();
    generate = async () => {
      throw new Error("Provider timeout simulation");
    };
    const input = {
      consent,
      message: "Gói gym nào phù hợp?",
      clientTurnId: randomUUID(),
      conversationVersion: 0,
      profileInput: personal,
    };
    const [first, second] = await Promise.all(
      [0, 1].map((index) =>
        server(index)
          .post(path(id) + "/messages")
          .set(auth(world.tokens.unlinked))
          .send(input)
          .expect(202),
      ),
    );
    expect(first.body.turn.runId).toBe(second.body.turn.runId);
    const history = await finish(id);
    expect(history.turns).toHaveLength(1);
    expect(history.turns[0].state).toBe("UNKNOWN");
    expect(generated).toHaveLength(1);
    await server()
      .post(path(id) + "/messages")
      .set(auth(world.tokens.unlinked))
      .send(input)
      .expect(202);
    expect(generated).toHaveLength(1);
  });

  it("prevents calls when the shared budget is insufficient, including across server instances", async () => {
    const limits = started.apps.map((app) => app.get(ChatbotLimits));
    const reservations = await Promise.allSettled(
      limits.map((item) => item.reserveCost(700_000)),
    );
    expect(
      reservations.filter((item) => item.status === "fulfilled"),
    ).toHaveLength(1);
    expect(reservations.filter((item) => item.status === "rejected")).toEqual([
      expect.objectContaining({
        reason: expect.objectContaining({
          status: 429,
          code: "CHATBOT_BUDGET_EXHAUSTED",
        }),
      }),
    ]);
  });

  it("revocation fences a late answer and prevents reuse of a removed turn ID", async () => {
    const id = await create();
    const headers = auth(world.tokens.unlinked);
    let start!: () => void;
    const entered = new Promise<void>((resolve) => {
      start = resolve;
    });
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    generate = async (data) => {
      start();
      await hold;
      return defaultAnswer(data);
    };
    const input = {
      consent,
      message: "Gói gym nào phù hợp?",
      clientTurnId: randomUUID(),
      conversationVersion: 0,
      profileInput: personal,
    };
    try {
      await server()
        .post(path(id) + "/messages")
        .set(headers)
        .send(input)
        .expect(202);
      await entered;
      await server(1)
        .post(path(id) + "/revoke-consent")
        .set(headers)
        .send({})
        .expect(204);
      await server()
        .post(path(id) + "/messages")
        .set(headers)
        .send({ ...input, conversationVersion: 2 })
        .expect(409);
    } finally {
      release();
    }
    await new Promise((resolve) => setTimeout(resolve, 70));
    const history = (await server().get(path(id)).set(headers).expect(200))
      .body;
    expect(history.messages).toHaveLength(0);
    expect(history.consent.personalData).toBe(false);
  });

  it("rejects spoofed MIME and requires InBody confirmation before use", async () => {
    generate = () => ({
      evidence: [
        {
          key: "weightKg",
          label: "Weight",
          value: "70,0",
          unit: "kg",
          page: 1,
        },
        { key: "heightCm", label: "Height", value: "175", unit: "cm", page: 1 },
      ],
    });
    const id = await create();
    const headers = auth(world.tokens.unlinked);
    const png = await sharp({
      create: { width: 3, height: 3, channels: 3, background: "white" },
    })
      .png()
      .toBuffer();
    const upload = (buffer: Buffer) =>
      server()
        .post(root + "/inbody-uploads")
        .set(headers)
        .field("conversationId", id)
        .field("requestId", randomUUID())
        .field("consentVersion", consent.version)
        .field("fileConsent", "true")
        .attach("file", buffer, {
          filename: "fixture.png",
          contentType: "image/png",
        });
    await upload(Buffer.from("not PNG")).expect(400);
    expect(generated).toHaveLength(0);
    const incoming = await upload(png).expect(202);
    const uploadPath = root + "/inbody-uploads/" + incoming.body.id;
    await server()
      .get(uploadPath)
      .set(auth(world.tokens.otherMember))
      .expect(404);
    let item = incoming.body;
    for (
      let attempt = 0;
      attempt < 50 && item.state === "PROCESSING";
      attempt++
    ) {
      item = (await server().get(uploadPath).set(headers).expect(200)).body;
      if (item.state === "PROCESSING")
        await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(item.state).toBe("NEEDS_CONFIRMATION");
    const version = (await server().get(path(id)).set(headers).expect(200)).body
      .version;
    const message = {
      consent,
      clientTurnId: randomUUID(),
      message: "Tính năng lượng nghỉ",
      conversationVersion: version,
      profileInput: { ...personal, heightCm: undefined, weightKg: undefined },
      confirmedUploadId: incoming.body.id,
    };
    await server()
      .post(path(id) + "/messages")
      .set(headers)
      .send(message)
      .expect(409);
    await server()
      .post(uploadPath + "/confirm")
      .set(headers)
      .send({
        version: item.version,
        ownData: true,
        fields: { heightCm: 1.75 },
      })
      .expect(400);
    await server()
      .post(uploadPath + "/confirm")
      .set(headers)
      .send({ version: item.version, ownData: true, fields: item.fields })
      .expect(200);
    await server()
      .post(path(id) + "/messages")
      .set(headers)
      .send({ ...message, conversationVersion: version + 1 })
      .expect(202);
    const complete = await finish(id);
    expect(complete.turns[0].result?.nutritionEstimate?.restingEnergyKcal).toBe(
      1673.75,
    );
    await server().delete(uploadPath).set(headers).expect(204);
    const removed = await server().get(path(id)).set(headers).expect(200);
    expect(removed.body.messages).toEqual([]);
    expect(removed.body.uploads).toEqual([]);
  });
});
