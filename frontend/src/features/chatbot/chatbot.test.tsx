import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../api/client";
import { ChatbotPage } from "./ChatbotPage";
import { chatbotApi, type Conversation } from "./chatbot.api";

const auth = vi.hoisted(() => ({
  user: null as { id: string; roleCode: string } | null,
}));
vi.mock("../auth/AuthProvider", () => ({
  useAuth: () => ({
    ...auth,
    status: auth.user ? "authenticated" : "anonymous",
  }),
}));

const id = "5f8221cc-64fa-40e9-bd60-4510f97471f1";
const consent = {
  version: "us69-v1",
  history: true,
  personalData: false,
  saveProfile: false,
};
const conversation: Conversation = {
  id,
  version: 0,
  consent,
  messages: [],
  nextOffset: null,
  uploads: [],
};

describe("US-69 chatbot UI", () => {
  beforeEach(() => {
    auth.user = null;
    vi.spyOn(chatbotApi, "list").mockResolvedValue({ items: [] });
    vi.spyOn(chatbotApi, "openGuest").mockResolvedValue(undefined);
    vi.spyOn(chatbotApi, "create").mockResolvedValue({ id, version: 0 });
    vi.spyOn(chatbotApi, "get").mockResolvedValue(conversation);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("opens from a regular page and preserves the draft when minimized", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/services"]}>
        <ChatbotPage />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("region", { name: "Trợ lý Gym" })).toBeNull();
    expect(chatbotApi.list).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Mở trợ lý Gym" }));
    await user.click(
      screen.getByRole("checkbox", { name: /đồng ý lưu hội thoại/ }),
    );
    await user.click(screen.getByRole("button", { name: "Tạo hội thoại" }));
    await user.type(
      await screen.findByLabelText("Câu hỏi"),
      "Lịch tập tại nhà",
    );
    await user.click(screen.getByRole("button", { name: "Lịch sử" }));
    await user.click(screen.getByRole("button", { name: "Lịch sử" }));
    await user.click(screen.getByRole("button", { name: "Thu gọn chat" }));
    expect(screen.queryByRole("region", { name: "Trợ lý Gym" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Mở trợ lý Gym" }));
    expect(
      (screen.getByLabelText("Câu hỏi") as HTMLTextAreaElement).value,
    ).toBe("Lịch tập tại nhà");
  });

  it("requests history consent and sends a guest FAQ without profile input", async () => {
    const result = {
      answer: "Gói hiện có trong danh mục.",
      followUpQuestions: [],
      warnings: [],
      sources: [],
      recommendations: [],
    };
    const reply = {
      id: "turn",
      runId: "run",
      message: "Gói gym nào phù hợp?",
      state: "COMPLETED" as const,
      result,
    };
    let submitReply!: () => void;
    const send = vi.spyOn(chatbotApi, "send").mockImplementation(
      () =>
        new Promise((resolve) => {
          submitReply = () => {
            vi.mocked(chatbotApi.get).mockResolvedValue({
              ...conversation,
              version: 1,
              messages: [reply],
            });
            resolve({ turn: reply, version: 1 });
          };
        }),
    );
    render(
      <MemoryRouter initialEntries={["/chatbot"]}>
        <ChatbotPage />
      </MemoryRouter>,
    );
    const create = screen.getByRole("button", {
      name: "Tạo hội thoại",
    }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("checkbox", { name: /đồng ý lưu hội thoại/ }),
    );
    await user.click(create);
    await user.type(await screen.findByLabelText("Câu hỏi"), reply.message);
    await user.click(screen.getByRole("button", { name: "Gửi câu hỏi" }));
    expect(
      screen.getByRole("status", { name: "Trợ lý Gym đang soạn tin nhắn" }),
    ).toBeDefined();
    expect(
      within(screen.getByRole("log")).getByText(reply.message),
    ).toBeDefined();
    submitReply();
    expect(await screen.findByText(reply.result.answer)).toBeDefined();
    expect(
      screen.queryByRole("status", { name: "Trợ lý Gym đang soạn tin nhắn" }),
    ).toBeNull();
    expect(send).toHaveBeenCalledWith(
      id,
      expect.objectContaining({
        consent,
        profileInput: undefined,
        message: reply.message,
      }),
    );
  });

  it("claims a guest conversation only after a member explicitly selects claim", async () => {
    auth.user = { id: "member", roleCode: "MEMBER" };
    vi.mocked(chatbotApi.get).mockRejectedValueOnce(
      new ApiError("Không tìm thấy dữ liệu chatbot", 404),
    );
    const claim = vi.spyOn(chatbotApi, "claim").mockResolvedValue({ id });
    render(
      <MemoryRouter initialEntries={["/chatbot?id=" + id + "&fromGuest=1"]}>
        <ChatbotPage />
      </MemoryRouter>,
    );
    const control = await screen.findByRole("button", {
      name: "Nhận hội thoại khách vào tài khoản",
    });
    expect(claim).not.toHaveBeenCalled();
    await userEvent.click(control);
    expect(claim).toHaveBeenCalledWith(id);
    expect(await screen.findByLabelText("Câu hỏi")).toBeDefined();
  });
});
