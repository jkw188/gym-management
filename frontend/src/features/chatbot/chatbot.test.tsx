import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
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
    // Vitest đọc cả file .env của máy, nên cố định trạng thái bật cho mọi test.
    vi.stubEnv("VITE_CHATBOT_ENABLED", "true");
    vi.spyOn(chatbotApi, "list").mockResolvedValue({ items: [] });
    vi.spyOn(chatbotApi, "openGuest").mockResolvedValue(undefined);
    vi.spyOn(chatbotApi, "create").mockResolvedValue({ id, version: 0 });
    vi.spyOn(chatbotApi, "get").mockResolvedValue(conversation);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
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
    expect(screen.queryByRole("checkbox")).toBeNull();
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
    // Chỉ gõ, chưa gửi thì chưa tạo hội thoại trên máy chủ.
    expect(chatbotApi.create).not.toHaveBeenCalled();
  });

  it("shows the storage notice instead of a checkbox and sends a guest FAQ without profile input", async () => {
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
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(
      screen.getByText(/đồng ý lưu hội thoại trên máy chủ tối đa 30 ngày/),
    ).toBeDefined();
    const user = userEvent.setup();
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
    expect(chatbotApi.create).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      id,
      expect.objectContaining({ consent, message: reply.message }),
    );
    expect(send.mock.calls[0][1].profileInput).toBeUndefined();
  });

  it("sends a suggested question with one click", async () => {
    const send = vi
      .spyOn(chatbotApi, "send")
      .mockImplementation(async (_id, input) => ({
        turn: {
          id: input.clientTurnId,
          runId: "run",
          message: input.message,
          state: "PROCESSING",
        },
        version: 1,
      }));
    render(
      <MemoryRouter initialEntries={["/chatbot"]}>
        <ChatbotPage />
      </MemoryRouter>,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Lập lịch tập tăng cơ" }),
    );
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        id,
        expect.objectContaining({ message: "Lập lịch tập tăng cơ" }),
      ),
    );
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("keeps the question when the first message fails to send", async () => {
    vi.spyOn(chatbotApi, "send").mockRejectedValue(
      new ApiError("Mất kết nối", 503),
    );
    render(
      <MemoryRouter initialEntries={["/chatbot"]}>
        <ChatbotPage />
      </MemoryRouter>,
    );
    await userEvent.type(screen.getByLabelText("Câu hỏi"), "Tập gì hôm nay?");
    await userEvent.click(screen.getByRole("button", { name: "Gửi câu hỏi" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Mất kết nối",
    );
    await waitFor(() =>
      expect(
        (screen.getByLabelText("Câu hỏi") as HTMLTextAreaElement).value,
      ).toBe("Tập gì hôm nay?"),
    );
  });

  it("opens the profile tools before the first question", async () => {
    render(
      <MemoryRouter initialEntries={["/chatbot"]}>
        <ChatbotPage />
      </MemoryRouter>,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Hồ sơ tư vấn và InBody" }),
    );
    expect(
      await screen.findByRole("button", {
        name: "Hồ sơ tư vấn và InBody",
        pressed: true,
      }),
    ).toBeDefined();
  });

  it("is locked from the start when VITE_CHATBOT_ENABLED is false", () => {
    vi.stubEnv("VITE_CHATBOT_ENABLED", "false");
    render(
      <MemoryRouter initialEntries={["/chatbot"]}>
        <ChatbotPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole("status").textContent).toContain(
      "Trợ lý đang tạm ngưng",
    );
    expect(
      (screen.getByLabelText("Câu hỏi") as HTMLTextAreaElement).disabled,
    ).toBe(true);
    expect(
      (
        screen.getByRole("button", {
          name: "Lập lịch tập tăng cơ",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(chatbotApi.create).not.toHaveBeenCalled();
  });

  it("locks after the server reports CHATBOT_DISABLED and hides the run id", async () => {
    vi.spyOn(chatbotApi, "send").mockImplementation(async (_id, input) => {
      const turn = {
        id: input.clientTurnId,
        runId: "run-secret",
        message: input.message,
        state: "FAILED" as const,
        errorCode: "CHATBOT_DISABLED",
      };
      vi.mocked(chatbotApi.get).mockResolvedValue({
        ...conversation,
        version: 1,
        messages: [turn],
      });
      return { turn, version: 1 };
    });
    render(
      <MemoryRouter initialEntries={["/chatbot"]}>
        <ChatbotPage />
      </MemoryRouter>,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Lập lịch tập tăng cơ" }),
    );
    await waitFor(() =>
      expect(
        (screen.getByLabelText("Câu hỏi") as HTMLTextAreaElement).disabled,
      ).toBe(true),
    );
    expect(document.body.textContent).not.toContain("run-secret");
    // Vẫn xóa được hội thoại khi chat đang khóa.
    expect(screen.getByRole("button", { name: "Xóa hội thoại" })).toBeDefined();
  });

  it("does not lock because of an old CHATBOT_DISABLED turn in history", async () => {
    vi.mocked(chatbotApi.get).mockResolvedValue({
      ...conversation,
      messages: [
        {
          id: "old",
          runId: "run",
          message: "Câu cũ",
          state: "FAILED",
          errorCode: "CHATBOT_DISABLED",
        },
      ],
    });
    render(
      <MemoryRouter initialEntries={["/chatbot?id=" + id]}>
        <ChatbotPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText("Câu cũ")).toBeDefined();
    expect(
      (screen.getByLabelText("Câu hỏi") as HTMLTextAreaElement).disabled,
    ).toBe(false);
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
