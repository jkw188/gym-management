// Hàm hỗ trợ chatbot: kiểm tra file InBody tải lên (loại, dung lượng) và chuẩn hóa các số đọc được.
import { ApplicationError } from '../../common/errors/application-error';
import sharp from 'sharp';
import type { getDocument as GetDocument } from 'pdfjs-dist';
import type { Evidence } from './chatbot.schema';
import type { BodyInput } from './chatbot.dto';

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_PIXELS = 24_000_000;
const MAX_PAGES = 5;

export const numericFields = {
  weightKg: {
    label: /(?:body\s*weight|cân\s*nặng|(?<![\w])weight)/iu,
    unit: "kg",
    min: 20,
    max: 350,
  },
  heightCm: {
    label: /(?:height|chiều\s*cao)/iu,
    unit: "cm",
    min: 80,
    max: 250,
  },
  bodyFatPercent: {
    label: /(?:percent\s*body\s*fat|body\s*fat\s*percent|tỷ\s*lệ\s*mỡ|pbf)/iu,
    unit: "%",
    min: 0,
    max: 100,
  },
  skeletalMuscleMassKg: {
    label: /(?:skeletal\s*muscle(?:\s*mass)?|khối\s*lượng\s*cơ\s*xương|smm)/iu,
    unit: "kg",
    min: 0,
    max: 200,
  },
  bodyFatMassKg: {
    label: /(?:body\s*fat\s*mass|khối\s*lượng\s*mỡ)/iu,
    unit: "kg",
    min: 0,
    max: 250,
  },
  deviceRestingEnergyKcal: {
    label:
      /(?:basal\s*metabolic\s*rate|resting\s*(?:energy|metabolic\s*rate)|chuyển\s*hóa\s*cơ\s*bản|bmr)/iu,
    unit: "kcal",
    min: 100,
    max: 6000,
  },
};
const dateLabel =
  /(?:test\s*date|measurement\s*date|measured\s*at|ngày\s*đo)/iu;

type FileInput = { buffer: Buffer; mimetype: string; size: number };
export interface CheckedFile {
  mime: string;
  data: Buffer;
  pages: number;
  localEvidence?: Evidence[];
}
const invalidFile = (message: string) =>
  new ApplicationError(400, "INBODY_INVALID_FILE", message);

// Đọc chỉ số trực tiếp từ chữ trong PDF bằng biểu thức tìm kiếm, không cần AI.
function localEvidence(text: string, page: number): Evidence[] {
  const result: Evidence[] = [];
  for (const [key, field] of Object.entries(numericFields)) {
    const pattern = new RegExp(
      "(" +
        field.label.source +
        ")\\s*[:=]?\\s*(?:\\(\\s*(" +
        field.unit +
        ")\\s*\\)\\s*)?(\\d{1,4}(?:[.,]\\d{1,2})?)\\s*(" +
        field.unit +
        ")?",
      "giu",
    );
    for (const match of text.matchAll(pattern)) {
      const unit = match[4] ?? match[2];
      if (unit)
        result.push({ key, label: match[1], value: match[3], unit, page });
    }
  }
  const datePattern = new RegExp(
    "(" +
      dateLabel.source +
      ")\\s*[:=]?\\s*(\\d{4}[-/]\\d{2}[-/]\\d{2}|\\d{2}/\\d{2}/\\d{4})",
    "giu",
  );
  for (const match of text.matchAll(datePattern))
    result.push({
      key: "measuredAt",
      label: match[1],
      value: match[2],
      unit: "",
      page,
    });
  return result;
}

// Kiểm tra file thật sự là ảnh hoặc PDF hợp lệ và không quá dung lượng.
export async function validateInBodyFile(
  file: FileInput,
): Promise<CheckedFile> {
  const { buffer, mimetype } = file;
  if (!Buffer.isBuffer(buffer) || !buffer.length)
    throw invalidFile("Vui lòng chọn một ảnh JPG/PNG hoặc PDF");
  if (file.size > MAX_FILE_BYTES || buffer.length > MAX_FILE_BYTES) {
    throw new ApplicationError(
      413,
      "INBODY_TOO_LARGE",
      "Tệp InBody phải từ 10 MB trở xuống",
    );
  }
  if (
    mimetype === "application/pdf" &&
    buffer.subarray(0, 5).toString("ascii") === "%PDF-"
  ) {
    // PDF.js runs in Node without a DOM. Parse locally without rendering, actions, or fetching fonts/URLs.
    // Use native require so Node loads the ESM distribution from this CommonJS backend.
    const { getDocument } = require("pdfjs-dist/legacy/build/pdf.mjs") as {
      getDocument: typeof GetDocument;
    };
    const task = getDocument({
      data: Uint8Array.from(buffer),
      stopAtErrors: true,
      disableFontFace: true,
      useSystemFonts: false,
      enableXfa: false,
      isOffscreenCanvasSupported: false,
      verbosity: 0,
    });
    const timer = setTimeout(() => {
      void task.destroy().catch(() => undefined);
    }, 8000);
    try {
      const pdf = await task.promise;
      if (pdf.numPages < 1 || pdf.numPages > MAX_PAGES)
        throw invalidFile("PDF InBody phải có từ một đến năm trang");
      const evidence: Evidence[] = [];
      let allPagesRecognized = true;
      for (let page = 1; page <= pdf.numPages; page++) {
        const content = await (await pdf.getPage(page)).getTextContent();
        const text = content.items
          .map((item) =>
            "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "",
          )
          .join("");
        const found = localEvidence(text, page);
        evidence.push(...found);
        allPagesRecognized &&=
          found.some((item) => item.key === "weightKg") &&
          found.some((item) => item.key !== "weightKg");
      }
      return {
        mime: mimetype,
        data: buffer,
        pages: pdf.numPages,
        localEvidence: allPagesRecognized ? evidence : undefined,
      };
    } catch (error) {
      if (error instanceof ApplicationError) throw error;
      throw invalidFile(
        "PDF bị lỗi hoặc có mật khẩu. Hãy chọn bản PDF khác hoặc nhập tay",
      );
    } finally {
      clearTimeout(timer);
      await task.destroy().catch(() => undefined);
    }
  }
  const jpeg =
    buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) &&
    mimetype === "image/jpeg";
  const png =
    buffer
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
    mimetype === "image/png";
  if (!jpeg && !png)
    throw invalidFile("Định dạng thực tế của tệp phải là JPG, PNG hoặc PDF");
  try {
    const image = sharp(buffer, {
      failOn: "warning",
      limitInputPixels: MAX_PIXELS,
    });
    const metadata = await image.metadata();
    if (
      metadata.format !== (jpeg ? "jpeg" : "png") ||
      !metadata.width ||
      !metadata.height ||
      (metadata.pages ?? 1) > 1
    ) {
      throw invalidFile("Ảnh InBody không hợp lệ hoặc có nhiều khung");
    }
    const data = await image
      .autoOrient()
      .resize({
        width: 2400,
        height: 2400,
        fit: "inside",
        withoutEnlargement: true,
      })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 92 })
      .timeout({ seconds: 8 })
      .toBuffer();
    return { mime: "image/jpeg", data, pages: 1 };
  } catch {
    throw invalidFile(
      "Ảnh bị lỗi hoặc vượt giới hạn 24 triệu pixel. Hãy chọn ảnh khác hoặc nhập tay",
    );
  }
}

// Lọc các chỉ số đọc được: bỏ số sai khuôn và cảnh báo khi một chỉ số có nhiều giá trị khác nhau.
export function normalizeEvidence(value: unknown, pageCount: number) {
  const warnings: string[] = [];
  const evidence: Evidence[] = [];
  const fields: BodyInput = {};
  const values = new Map<string, Set<number | string>>();
  if (Array.isArray(value)) {
    for (const raw of value.slice(0, 45)) {
      if (!raw || typeof raw !== "object") continue;
      const item = raw as Partial<Evidence>;
      const { key, page, label, value: readValue, unit } = item;
      if (
        typeof key !== "string" ||
        typeof label !== "string" ||
        label.length > 65 ||
        typeof unit !== "string" ||
        typeof readValue !== "string" ||
        !Number.isInteger(page) ||
        page! < 1 ||
        page! > pageCount
      )
        continue;
      const rule = Object.hasOwn(numericFields, key)
        ? numericFields[key as keyof typeof numericFields]
        : undefined;
      const safeLabel =
        key === "measuredAt"
          ? label.match(dateLabel)?.[0]
          : label.match(rule?.label ?? /$^/)?.[0];
      if (!safeLabel) continue;
      let normalized: number | string | undefined;
      if (key === "measuredAt") {
        const dayFirst = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(readValue);
        const date = dayFirst
          ? [dayFirst[3], dayFirst[2], dayFirst[1]].join("-")
          : readValue.replace(/\//g, "-");
        const timestamp = Date.parse(date);
        if (
          /^\d{4}-\d{2}-\d{2}$/.test(date) &&
          Number.isFinite(timestamp) &&
          timestamp <= Date.now() &&
          new Date(timestamp).toISOString().slice(0, 10) === date
        )
          normalized = date;
      } else if (
        rule &&
        rule.unit === unit.toLowerCase().trim() &&
        /^\d{1,4}(?:[.,]\d{1,2})?$/.test(readValue)
      ) {
        const number = Number(readValue.replace(",", "."));
        if (number >= rule.min && number <= rule.max) normalized = number;
      }
      if (normalized === undefined) continue;
      const seen = values.get(key) ?? new Set();
      seen.add(normalized);
      values.set(key, seen);
      evidence.push({
        key,
        page: page!,
        label: safeLabel,
        unit: rule?.unit ?? "",
        value: readValue,
      });
    }
  }
  const ambiguous = [...values.values()].some((items) => items.size > 1);
  if (ambiguous)
    warnings.push(
      "Báo cáo có nhiều ngày đo hoặc giá trị mâu thuẫn. Hãy chọn một lần đo rồi nhập lại các chỉ số.",
    );
  if (!ambiguous) {
    for (const [key, items] of values)
      Object.assign(fields, { [key]: [...items][0] });
  }
  if (values.size < 7)
    warnings.push(
      "Một số chỉ số thiếu, khó đọc hoặc có đơn vị chưa khớp. Vui lòng đối chiếu trước khi xác nhận.",
    );
  return { fields, evidence, warnings };
}
