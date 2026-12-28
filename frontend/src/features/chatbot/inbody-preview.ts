// Tầng giao diện – hàm hỗ trợ: vẽ trước ảnh/PDF InBody và tạo file đã che thông tin riêng trước khi gửi.
const MAX_PIXELS = 24_000_000;
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_PREVIEW_SIZE = 2000;

// Vẽ ảnh hoặc từng trang PDF ra canvas để xem trước; từ chối file quá 10 MB hoặc quá 5 trang.
export async function previewPages(file: File): Promise<HTMLCanvasElement[]> {
  if (file.size > MAX_BYTES)
    throw new Error("Tệp InBody phải từ 10 MB trở xuống.");
  if (file.type === "application/pdf") {
    const [{ getDocument, GlobalWorkerOptions }, { default: workerUrl }] =
      await Promise.all([
        import("pdfjs-dist"),
        import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
      ]);
    GlobalWorkerOptions.workerSrc = workerUrl;
    const task = getDocument({
      data: await file.arrayBuffer(),
      stopAtErrors: true,
      useSystemFonts: true,
      enableXfa: false,
      maxImageSize: MAX_PIXELS,
      verbosity: 0,
    });
    try {
      const pdf = await task.promise;
      if (pdf.numPages < 1 || pdf.numPages > 5)
        throw new Error("PDF cần có từ một đến năm trang.");
      const pages = [];
      for (let number = 1; number <= pdf.numPages; number++) {
        const page = await pdf.getPage(number);
        const size = page.getViewport({ scale: 1 });
        const scale = Math.min(
          2.5,
          MAX_PREVIEW_SIZE / Math.max(size.width, size.height),
        );
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({ canvas, viewport }).promise;
        pages.push(canvas);
      }
      return pages;
    } finally {
      await task.destroy();
    }
  }
  if (!["image/jpeg", "image/png"].includes(file.type))
    throw new Error("Hãy chọn tệp JPG, PNG hoặc PDF.");
  const image = await createImageBitmap(file);
  try {
    if (image.width * image.height > MAX_PIXELS)
      throw new Error("Ảnh vượt giới hạn 24 triệu pixel.");
    const ratio = Math.min(
      1,
      MAX_PREVIEW_SIZE / Math.max(image.width, image.height),
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * ratio);
    canvas.height = Math.round(image.height * ratio);
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("Trình duyệt không thể hiển thị ảnh.");
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return [canvas];
  } finally {
    image.close();
  }
}

// Đổi canvas thành ảnh JPEG.
async function jpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob
          ? resolve(blob)
          : reject(new Error("Không tạo được bản đã che thông tin.")),
      "image/jpeg",
      0.92,
    ),
  );
}

// Tạo file mới từ các trang đã che, nên file gửi đi không còn phần thông tin bị che.
export async function redactedFile(file: File, pages: HTMLCanvasElement[]) {
  if (file.type !== "application/pdf") {
    return new File([await jpeg(pages[0])], "inbody-redacted.jpg", {
      type: "image/jpeg",
    });
  }
  const { PDFDocument } = await import("pdf-lib");
  // Rasterized pages ensure the hidden text layer and metadata are absent from the uploaded PDF.
  const pdf = await PDFDocument.create();
  for (const canvas of pages) {
    const image = await pdf.embedJpg(await (await jpeg(canvas)).arrayBuffer());
    const page = pdf.addPage([canvas.width, canvas.height]);
    page.drawImage(image, {
      x: 0,
      y: 0,
      width: canvas.width,
      height: canvas.height,
    });
  }
  const data = await pdf.save();
  return new File([new Uint8Array(data)], "inbody-redacted.pdf", {
    type: "application/pdf",
  });
}
