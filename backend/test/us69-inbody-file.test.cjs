const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const sharp = require("sharp");
const { validateInBodyFile } = require("../dist/modules/chatbot/inbody-file");

function pdfFixture(pages, scan) {
  const content = scan
    ? "q 40 0 0 40 10 25 cm /Scan Do Q"
    : "BT /F1 12 Tf 10 75 Td (Weight: 70.5 kg) Tj 0 -16 Td (Height: 175 cm) Tj ET";
  const stream = (data, props = "") =>
    Buffer.concat([
      Buffer.from("<< /Length " + data.length + " " + props + " >>\nstream\n"),
      data,
      Buffer.from("\nendstream"),
    ]);
  const objects = [
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"),
    Buffer.from(
      "<< /Type /Pages /Count " +
        pages +
        " /Kids [" +
        Array.from({ length: pages }, (_, index) => 5 + index + " 0 R").join(
          " ",
        ) +
        "] >>",
    ),
    stream(Buffer.from(content)),
    scan
      ? stream(
          scan,
          "/Type /XObject /Subtype /Image /Width 3 /Height 3 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode",
        )
      : Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"),
    ...Array.from({ length: pages }, () =>
      Buffer.from(
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 3 0 R " +
          "/Resources << " +
          (scan ? "/XObject << /Scan 4 0 R >>" : "/Font << /F1 4 0 R >>") +
          " >> >>",
      ),
    ),
  ];
  const buffers = [Buffer.from("%PDF-1.4\n")];
  const offsets = ["0000000000 65535 f \n"];
  let at = buffers[0].length;
  for (const [index, object] of objects.entries()) {
    const part = Buffer.concat([
      Buffer.from(index + 1 + " 0 obj\n"),
      object,
      Buffer.from("\nendobj\n"),
    ]);
    offsets.push(String(at).padStart(10, "0") + " 00000 n \n");
    buffers.push(part);
    at += part.length;
  }
  buffers.push(
    Buffer.from(
      "xref\n0 " +
        offsets.length +
        "\n" +
        offsets.join("") +
        "trailer\n<< /Root 1 0 R /Size " +
        offsets.length +
        " >>\nstartxref\n" +
        at +
        "\n%%EOF\n",
    ),
  );
  return Buffer.concat(buffers);
}
const attach = (buffer, mimetype) => ({
  buffer,
  mimetype,
  size: buffer.length,
});

describe("US-69 file validation and local extraction", () => {
  it("reads label, decimal and unit from a text PDF without a provider", async () => {
    const pdf = await validateInBodyFile(
      attach(pdfFixture(1), "application/pdf"),
    );

    assert.deepEqual(pdf.localEvidence, [
      { key: "weightKg", value: "70.5", unit: "kg", page: 1, label: "Weight" },
      { key: "heightCm", value: "175", unit: "cm", page: 1, label: "Height" },
    ]);
  });

  it("routes scan PDFs to the multimodal adapter after validating the PDF", async () => {
    const scan = await sharp({
      create: { width: 3, height: 3, channels: 3, background: "white" },
    })
      .jpeg()
      .toBuffer();
    const pdf = await validateInBodyFile(
      attach(pdfFixture(1, scan), "application/pdf"),
    );
    assert.equal(pdf.mime, "application/pdf");
    assert.equal(pdf.pages, 1);
    assert.equal(pdf.localEvidence, undefined);
    const jpg = await validateInBodyFile(attach(scan, "image/jpeg"));
    assert.equal(jpg.mime, "image/jpeg");
    assert.equal(jpg.pages, 1);
  });

  it("rejects unreadable PDFs and valid PDFs with more than five pages", async () => {
    await assert.rejects(
      validateInBodyFile(
        attach(Buffer.from("%PDF-1.4\nbroken"), "application/pdf"),
      ),
      { code: "INBODY_INVALID_FILE" },
    );
    await assert.rejects(
      validateInBodyFile(attach(pdfFixture(6), "application/pdf")),
      { code: "INBODY_INVALID_FILE" },
    );
  });
});
