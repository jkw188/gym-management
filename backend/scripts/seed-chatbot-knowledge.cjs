// Import local drafts or publish the reviewed demo corpus through the Admin API.
if (process.env.DEPLOYMENT_ENV !== "uat")
  require("dotenv").config({ quiet: true });
require("reflect-metadata");

const { NestFactory } = require("@nestjs/core");
const { plainToInstance } = require("class-transformer");
const { validateSync } = require("class-validator");
const { AppModule } = require("../dist/app.module");
const {
  CreateKnowledgeDto,
} = require("../dist/modules/chatbot/knowledge/knowledge.dto");
const {
  KnowledgeService,
} = require("../dist/modules/chatbot/knowledge/knowledge.service");
const { FOOD_CATALOG } = require("../dist/modules/chatbot/food-catalog");
const { configureHttp } = require("../dist/common/http/configure-http");
const { getConnectionToken } = require("@nestjs/mongoose");
const sources = [
  ...require("./data/us69-knowledge.json"),
  ...require("./data/us69-knowledge-expansion.json"),
  ...FOOD_CATALOG.map(({ fdcId, name, description, state, per100g }) => ({
    sourceId: "us69-fdc-" + fdcId,
    title: name + " · dữ liệu thành phần",
    author: "USDA FoodData Central, SR Legacy (CC0)",
    sourceUri: "https://fdc.nal.usda.gov/food-details/" + fdcId + "/nutrients",
    effectiveAt: "2018-04-01",
    version: 1,
    audience: "PUBLIC",
    content:
      name +
      ". Trạng thái mẫu: " +
      state +
      ". Tên gốc: " +
      description +
      ". Thành phần trên 100 g: " +
      per100g.energyKcal +
      " kcal; protein " +
      per100g.proteinG +
      " g; carbohydrate " +
      per100g.carbohydrateG +
      " g; chất béo " +
      per100g.fatG +
      " g" +
      ("fiberG" in per100g ? "; chất xơ " + per100g.fiberG + " g" : "") +
      ". Mã FDC " +
      fdcId +
      "." +
      " Giá trị áp dụng cho mẫu này, không phải khẩu phần hoặc mức ăn đề xuất.",
  })),
];

async function publishDrafts(drafts, { phone, password }) {
  if (!phone || !password)
    throw new Error("CHATBOT_DRAFT_IMPORT_ADMIN_REQUIRED");
  const app = await NestFactory.create(AppModule, {
    logger: false,
    abortOnError: false,
    bodyParser: false,
  });
  try {
    const db = app.get(getConnectionToken()).db;
    const hello = await db.admin().command({ hello: 1 });
    if (!hello.setName || !hello.isWritablePrimary)
      throw new Error("CHATBOT_DRAFT_IMPORT_REPLICA_REQUIRED");
    configureHttp(app);
    await app.listen(0, "127.0.0.1");
    const origin = app
      .get(require("@nestjs/config").ConfigService)
      .getOrThrow("frontendOrigin");
    const base =
      "http://127.0.0.1:" + app.getHttpServer().address().port + "/api";
    let token;
    async function post(route, body) {
      const response = await fetch(base + route, {
        method: "POST",
        signal: AbortSignal.timeout(45_000),
        headers: {
          "Content-Type": "application/json",
          Origin: origin,
          ...(token ? { Authorization: "Bearer " + token } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const error = new Error("CHATBOT_DRAFT_IMPORT_HTTP_ERROR");
        error.code = data.error?.code || data.code || "HTTP_" + response.status;
        throw error;
      }
      return data;
    }
    token = (await post("/auth/login", { phone, password })).accessToken;
    if (!token) throw new Error("CHATBOT_DRAFT_IMPORT_ADMIN_REQUIRED");
    const root = "/admin/chatbot/knowledge";
    try {
      for (const draft of drafts) {
        const current = await post(root, draft);
        const result = await post(root + "/" + current.id + "/publish");
        console.info(JSON.stringify({ sourceId: draft.sourceId, ...result }));
      }
      console.info(
        JSON.stringify({
          code: "CHATBOT_KNOWLEDGE_PUBLISHED",
          count: drafts.length,
        }),
      );
    } finally {
      await post("/auth/logout", {}).catch(() => {});
    }
  } finally {
    await app.close();
  }
}

async function main() {
  const nodeEnv = process.env.NODE_ENV ?? "development";
  const deploymentEnv = process.env.DEPLOYMENT_ENV ?? nodeEnv;
  const uri = process.env.MONGODB_URI ?? "";
  const localMongo =
    /^mongodb:\/\/(?:[^@/?]+@)?(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]+)?(?:[/?]|$)/i;
  const flags = process.argv.slice(2);
  const publish = flags.length === 1 && flags[0] === "--publish";
  const uat = deploymentEnv === "uat";
  if (uat) {
    require("./uat.cjs").assertUat(process.env);
    if (
      !publish ||
      process.env.UAT_DATA_CLASSIFICATION !== "DEMO_ONLY" ||
      process.env.UAT_CHATBOT_SEED !== "ALLOW_DEMO_ONLY"
    ) {
      throw new Error("CHATBOT_DRAFT_IMPORT_UAT_OPT_IN_REQUIRED");
    }
  } else if (
    nodeEnv !== "development" ||
    deploymentEnv !== "development" ||
    !localMongo.test(uri)
  ) {
    throw new Error("CHATBOT_DRAFT_IMPORT_LOCAL_DEV_ONLY");
  }
  if (flags.length && !publish)
    throw new Error("CHATBOT_DRAFT_IMPORT_INVALID_OPTIONS");

  const drafts = plainToInstance(CreateKnowledgeDto, sources);
  for (const draft of drafts) {
    const errors = validateSync(draft, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    if (errors.length) throw new Error("CHATBOT_DRAFT_IMPORT_INVALID_MANIFEST");
  }

  if (publish) {
    return publishDrafts(drafts, {
      phone:
        (!uat && process.env.SAMPLE_ADMIN_PHONE) ||
        process.env.SEED_ADMIN_PHONE,
      password:
        (!uat && process.env.SAMPLE_ADMIN_PASSWORD) ||
        process.env.SEED_ADMIN_PASSWORD,
    });
  }

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: false,
    abortOnError: false,
  });
  try {
    const knowledge = app.get(KnowledgeService);
    for (const draft of drafts) {
      const result = await knowledge.create(draft);
      console.info(JSON.stringify({ sourceId: draft.sourceId, ...result }));
    }
  } finally {
    await app.close();
  }
}

main().catch((error) => {
  const safeMessage =
    /^(CHATBOT_DRAFT_IMPORT_[A-Z_]+|UAT_ENVIRONMENT_REQUIRED)$/.test(
      error?.message,
    ) && error.message;
  const code = error?.code || safeMessage || "CHATBOT_DRAFT_IMPORT_FAILED";
  console.error(JSON.stringify({ code }));
  process.exitCode = 1;
});
