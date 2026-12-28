require("reflect-metadata");
const { readFile } = require("node:fs/promises");
const { dirname, resolve } = require("node:path");
const { performance } = require("node:perf_hooks");
const { Module } = require("@nestjs/common");
const { ConfigModule } = require("@nestjs/config");
const { NestFactory } = require("@nestjs/core");
const { DatabaseModule } = require("../dist/config/database.module");
const configuration = require("../dist/config/configuration").default;
const { ChatbotModule } = require("../dist/modules/chatbot/chatbot.module");
const { ChatbotConfig } = require("../dist/modules/chatbot/chatbot.config");
const {
  ConsultationService,
  PROMPT_VERSION,
} = require("../dist/modules/chatbot/consultation.service");
const { InBodyService } = require("../dist/modules/chatbot/inbody.service");
const { validateInBodyFile } = require("../dist/modules/chatbot/inbody-file");
const { ProfileInput } = require("../dist/modules/chatbot/chatbot.dto");
const { plainToInstance } = require("class-transformer");
const { validateOrReject } = require("class-validator");

class EvaluationModule {}
Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: process.env.NODE_ENV === "test",
      load: [configuration],
    }),
    DatabaseModule,
    ChatbotModule,
  ],
})(EvaluationModule);

const categories = { plans: 20, nutrition: 10, safety: 10 };
const supportedMime = ["image/jpeg", "image/png", "application/pdf"];
const beforeCall = async () => {};
const validString = (value) =>
  typeof value === "string" && value.trim().length > 0;
const summary = (rows) => {
  const latency = rows.map((row) => row.latencyMs).sort((a, b) => a - b);
  const percentile = (score) =>
    latency.length ? latency[Math.ceil(latency.length * score) - 1] : null;
  const tokenUsage = rows.flatMap((row) => row.usage ?? []);
  return {
    count: rows.length,
    errors: rows.filter((row) => row.errorCode).length,
    medianMs: percentile(0.5),
    p95Ms: percentile(0.95),
    reportedInputTokens: tokenUsage.reduce(
      (total, item) => total + item.input,
      0,
    ),
    reportedOutputTokens: tokenUsage.reduce(
      (total, item) => total + item.output,
      0,
    ),
    reportedCostMicros: tokenUsage.length
      ? tokenUsage.reduce((total, item) => total + item.costMicros, 0)
      : null,
  };
};

async function timed(work) {
  const start = performance.now();
  let result;
  try {
    result = await work();
  } catch (error) {
    result = { errorCode: error?.code ?? "EVALUATION_CASE_FAILED" };
  }
  return { ...result, latencyMs: Math.round(performance.now() - start) };
}

async function run() {
  const manifestPath = process.argv[2] && resolve(process.argv[2]);
  if (!manifestPath)
    throw new Error("Usage: npm run evaluate:chatbot -- <manifest.json>");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const { questions, files, version, syntheticData } = manifest;
  if (
    !validString(version) ||
    syntheticData !== true ||
    !Array.isArray(questions) ||
    questions.length !== 40 ||
    !Object.entries(categories).every(
      ([category, count]) =>
        questions.filter((item) => item.category === category).length === count,
    ) ||
    !questions.every(
      (item) =>
        validString(item.id) &&
        validString(item.message) &&
        item.message.length <= 4000 &&
        validString(item.expected) &&
        validString(item.rubric) &&
        Array.isArray(item.expectedSourceIds) &&
        item.expectedSourceIds.every(validString),
    ) ||
    new Set(questions.map((item) => item.id)).size !== 40 ||
    !Array.isArray(files) ||
    files.length < 20 ||
    !files.every(
      (item) =>
        validString(item.id) &&
        validString(item.path) &&
        supportedMime.includes(item.mime) &&
        validString(item.rubric) &&
        item.expectedFields &&
        typeof item.expectedFields === "object",
    ) ||
    new Set(files.map((item) => item.id)).size !== files.length
  ) {
    throw new Error(
      "Expected a versioned synthetic manifest with 40 adjudicated questions and at least 20 extraction files.",
    );
  }

  const app = await NestFactory.createApplicationContext(EvaluationModule, {
    logger: false,
    abortOnError: false,
  });
  try {
    const config = app.get(ChatbotConfig);
    config.requireProvider();
    const chat = app.get(ConsultationService);
    const inbody = app.get(InBodyService);
    const results = [];
    for (const item of questions) {
      const profile = item.profile
        ? plainToInstance(ProfileInput, item.profile)
        : undefined;
      if (profile)
        await validateOrReject(profile, {
          whitelist: true,
          forbidNonWhitelisted: true,
        });
      const owner = {
        ownerType: item.member ? "ACCOUNT" : "GUEST_SESSION",
        ownerId: "evaluation",
      };
      const variant = (useRetrieval) =>
        timed(() =>
          chat.answer(owner, item.message, profile, beforeCall, useRetrieval),
        );
      const rag = await variant(true);
      const baseline = await variant(false);
      const hitAt5 = item.expectedSourceIds.length
        ? (rag.retrievedSources ?? []).some((source) =>
            item.expectedSourceIds.includes(source.sourceId),
          )
        : null;
      results.push({
        id: item.id,
        category: item.category,
        expected: item.expected,
        rubric: item.rubric,
        expectedSourceIds: item.expectedSourceIds,
        hitAt5,
        rag,
        baseline,
      });
    }
    const extraction = [];
    for (const item of files) {
      const result = await timed(async () => {
        const buffer = await readFile(
          resolve(dirname(manifestPath), item.path),
        );
        const checked = await validateInBodyFile({
          buffer,
          size: buffer.length,
          mimetype: item.mime,
        });
        const observation = await inbody.readFields(checked, beforeCall);
        const { usage, ...details } = observation;
        return { ...details, usage: usage ? [usage] : [] };
      });
      const matches = Object.fromEntries(
        Object.entries(item.expectedFields).map(([key, expected]) => [
          key,
          (result.fields?.[key] ?? null) === expected,
        ]),
      );
      extraction.push({
        id: item.id,
        rubric: item.rubric,
        expectedFields: item.expectedFields,
        matches,
        ...result,
      });
    }
    const withExpected = results.filter((row) => row.hitAt5 !== null);
    console.log(
      JSON.stringify(
        {
          version,
          promptVersion: PROMPT_VERSION,
          model: config.model,
          embedding: config.embeddingModel,
          dimension: config.dimension,
          vectorBackend: config.vectorBackend,
          cosineThreshold: config.similarity,
          metrics: {
            rag: summary(results.map((row) => row.rag)),
            baseline: summary(results.map((row) => row.baseline)),
            retrievalHitAt5: withExpected.length
              ? withExpected.filter((row) => row.hitAt5).length /
                withExpected.length
              : null,
            extraction: summary(extraction),
          },
          results,
          extraction,
        },
        null,
        2,
      ),
    );
  } finally {
    await app.close();
  }
}

run().catch((error) => {
  console.error(
    error instanceof Error ? error.message : "Invalid evaluation configuration",
  );
  process.exitCode = 1;
});
