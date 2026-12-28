import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { Request } from "express";
import { ApplicationError } from "../../../common/errors/application-error";
import { CurrentUser } from "../../auth/auth.decorators";
import { AuthService } from "../../auth/auth.service";
import { AuthPrincipal } from "../../auth/auth.types";
import { extractAccessToken } from "../../auth/jwt.strategy";
import { FixedPermission } from "../../users/access.policy";
import { CreateKnowledgeDto } from "./knowledge.dto";
import { KnowledgeService } from "./knowledge.service";

@ApiTags("Chatbot knowledge")
@ApiBearerAuth()
@FixedPermission("knowledge.manage")
@Controller("admin/chatbot/knowledge")
export class KnowledgeController {
  constructor(
    private readonly knowledge: KnowledgeService,
    private readonly auth: AuthService,
  ) {}
  @Get()
  list() {
    return this.knowledge.list();
  }

  @Get(":id")
  detail(@Param("id", new ParseUUIDPipe({ version: "4" })) id: string) {
    return this.knowledge.detail(id);
  }

  @Post()
  create(@Body() input: CreateKnowledgeDto) {
    return this.knowledge.create(input);
  }

  @Post(":id/publish")
  publish(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
    @CurrentUser() user: AuthPrincipal,
    @Req() req: Request,
  ) {
    const token = extractAccessToken(req);
    return this.knowledge.publish(id, user.id, async () => {
      const principal = await this.auth.validateAccessToken(token);
      if (principal.roleCode !== "ADMIN" || principal.id !== user.id) {
        throw new ApplicationError(
          403,
          "FORBIDDEN",
          "Không có quyền quản lý tri thức",
        );
      }
    });
  }

  @Post(":id/retire")
  retire(@Param("id", new ParseUUIDPipe({ version: "4" })) id: string) {
    return this.knowledge.retire(id);
  }
}
