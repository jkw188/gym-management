// Tầng API: tạo, xem, xóa cuộc trò chuyện, gửi câu hỏi, tải phiếu InBody và rút lại đồng ý.
import { Body, Controller, DefaultValuePipe, Delete, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Post, Query, Req, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { ApplicationError } from '../../common/errors/application-error';
import { Public } from '../auth/auth.decorators';
import { ChatMessageDto, ConfirmInBodyDto, StartConversationDto, UploadInBodyDto } from './chatbot.dto';
import { ChatbotOriginGuard, ChatbotPrincipalService } from './chatbot-principal.service';
import { ChatbotService } from './chatbot.service';
import { MAX_FILE_BYTES } from './inbody-file';
import { InBodyService } from './inbody.service';

const uuid = new ParseUUIDPipe({ version: "4" });

@ApiTags("Chatbot")
@Public()
@UseGuards(ChatbotOriginGuard)
@Controller("chatbot")
export class ChatbotController {
  constructor(
    private readonly principals: ChatbotPrincipalService,
    private readonly chat: ChatbotService,
    private readonly inbody: InBodyService,
  ) {}

  // Mở phiên chat cho khách chưa đăng nhập, nhận ra khách bằng cookie.
  @Post("guest-session")
  @HttpCode(204)
  guest(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.principals.openGuest(req, res);
  }

  // Danh sách cuộc trò chuyện của người gọi.
  @Get("conversations")
  async list(@Req() req: Request) {
    return this.chat.list(await this.principals.principal(req));
  }

  // Tạo cuộc trò chuyện mới sau khi người dùng đồng ý điều khoản.
  @Post("conversations")
  async create(@Req() req: Request, @Body() input: StartConversationDto) {
    return this.chat.create(
      await this.principals.principal(req),
      input.consent,
    );
  }

  // Xem nội dung một cuộc trò chuyện, tải dần tin nhắn cũ bằng offset.
  @Get("conversations/:id")
  async get(
    @Req() req: Request,
    @Param("id", uuid) id: string,
    @Query("offset", new DefaultValuePipe(0), ParseIntPipe) offset: number,
  ) {
    if (offset < 0 || offset > 120)
      throw new ApplicationError(
        400,
        "VALIDATION_ERROR",
        "Vị trí phân trang không hợp lệ",
      );
    return this.chat.get(await this.principals.principal(req), id, offset);
  }

  // Xóa một cuộc trò chuyện của mình.
  @Delete("conversations/:id")
  @HttpCode(204)
  async delete(@Req() req: Request, @Param("id", uuid) id: string) {
    await this.chat.delete(await this.principals.principal(req), id);
  }

  // Rút lại sự đồng ý: xóa dữ liệu cá nhân và nội dung đã lưu.
  @Post("conversations/:id/revoke-consent")
  @HttpCode(204)
  async revoke(@Req() req: Request, @Param("id", uuid) id: string) {
    await this.chat.revoke(await this.principals.principal(req), id);
  }

  // Xóa chỉ số cơ thể đã lưu trong cuộc trò chuyện.
  @Delete("conversations/:id/profile")
  @HttpCode(204)
  async deleteProfile(@Req() req: Request, @Param("id", uuid) id: string) {
    await this.chat.deleteProfile(await this.principals.principal(req), id);
  }

  // Chuyển cuộc trò chuyện lúc còn là khách sang tài khoản vừa đăng nhập.
  @Post("conversations/:id/claim")
  @HttpCode(200)
  claim(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param("id", uuid) id: string,
  ) {
    return this.principals.claim(id, req, res);
  }

  // Gửi một câu hỏi. Trả 202 ngay, câu trả lời được xử lý sau.
  @Post("conversations/:id/messages")
  @HttpCode(202)
  async message(
    @Req() req: Request,
    @Param("id", uuid) id: string,
    @Body() input: ChatMessageDto,
  ) {
    return this.chat.post(await this.principals.principal(req), id, input);
  }

  // Tải phiếu InBody lên. Trả 202 ngay, việc đọc chỉ số xử lý sau.
  @Post("inbody-uploads")
  @HttpCode(202)
  @ApiOperation({ summary: "Trích xuất InBody có sự đồng ý của chủ tệp" })
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      required: [
        "file",
        "conversationId",
        "requestId",
        "consentVersion",
        "fileConsent",
      ],
      properties: {
        file: { type: "string", format: "binary" },
        conversationId: { type: "string", format: "uuid" },
        requestId: { type: "string", format: "uuid" },
        consentVersion: { type: "string" },
        fileConsent: { type: "string", enum: ["true"] },
      },
    },
  })
  @UseInterceptors(
    FileInterceptor("file", {
      limits: {
        fileSize: MAX_FILE_BYTES,
        files: 1,
        fields: 4,
        fieldSize: 200,
        parts: 6,
      },
    }),
  )
  async upload(
    @Req() req: Request,
    @Body() input: UploadInBodyDto,
    @UploadedFile() file?: { buffer: Buffer; mimetype: string; size: number },
  ) {
    return this.inbody.upload(
      await this.principals.principal(req),
      input,
      file,
    );
  }

  // Xem tiến độ và chỉ số đọc được của phiếu InBody.
  @Get("inbody-uploads/:id")
  async getUpload(@Req() req: Request, @Param("id", uuid) id: string) {
    return this.inbody.get(await this.principals.principal(req), id);
  }

  // Người dùng xác nhận (hoặc sửa) chỉ số InBody trước khi dùng để tư vấn.
  @Post("inbody-uploads/:id/confirm")
  @HttpCode(200)
  async confirm(
    @Req() req: Request,
    @Param("id", uuid) id: string,
    @Body() input: ConfirmInBodyDto,
  ) {
    return this.inbody.confirm(await this.principals.principal(req), id, input);
  }

  // Xóa một phiếu InBody đã tải lên.
  @Delete("inbody-uploads/:id")
  @HttpCode(204)
  async deleteUpload(@Req() req: Request, @Param("id", uuid) id: string) {
    await this.inbody.delete(await this.principals.principal(req), id);
  }
}
