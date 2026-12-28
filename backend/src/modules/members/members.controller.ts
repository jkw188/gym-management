// Tầng API: xem, tạo, sửa hồ sơ hội viên và liên kết hồ sơ với tài khoản.
import { Body, Controller, Get, Param, Patch, Post, Query, Res, UseFilters } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { IdempotencyKey } from '../../common/decorators/idempotency-key.decorator';
import { ErrorResponseDto } from '../../common/http/error.dto';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { AuthPrincipal } from '../auth/auth.types';
import { CreateMemberDto, LinkCandidatesQueryDto, LinkCandidatesResponseDto, LinkMemberDto, LinkMemberResponseDto, MemberDto, MemberDetailResponseDto, UpdateMemberDto, UpdateMemberResponseDto } from './members.dto';
import { MembersService } from './members.service';
import { MemberProfileErrorFilter } from './member-profile-error.filter';
import { MembersQueryService } from './members-query.service';
import { MemberDetailQueryDto, MemberListResponseDto, MemberMembershipPageDto, MemberPaginationDto, MembersQueryDto, MemberTransactionPageDto } from './members-query.dto';

@ApiTags("members")
@ApiBearerAuth()
@Roles("STAFF", "ADMIN")
@ApiResponse({ status: 400, type: ErrorResponseDto })
@ApiResponse({ status: 401, type: ErrorResponseDto })
@ApiResponse({ status: 403, type: ErrorResponseDto })
@ApiResponse({ status: 404, type: ErrorResponseDto })
@ApiResponse({ status: 409, type: ErrorResponseDto })
@ApiResponse({ status: 503, type: ErrorResponseDto })
@Controller("members")
export class MembersController {
  constructor(
    private readonly members: MembersService,
    private readonly queries: MembersQueryService,
  ) {}

  // Danh sách hội viên, có tìm kiếm, lọc và chia trang.
  @Get()
  @ApiOkResponse({ type: MemberListResponseDto })
  list(@Query() query: MembersQueryDto) {
    return this.queries.list(query);
  }

  // Tìm tài khoản theo số điện thoại để liên kết với hồ sơ hội viên.
  @Get("link-candidates")
  @ApiOkResponse({ type: LinkCandidatesResponseDto })
  candidates(@Query() query: LinkCandidatesQueryDto) {
    return this.members.linkCandidates(query.phone);
  }

  // Chi tiết một hội viên và quyền sử dụng gói.
  @Get(":id")
  @UseFilters(MemberProfileErrorFilter)
  @ApiOkResponse({ type: MemberDetailResponseDto })
  detail(@Param("id") id: string, @Query() _query: MemberDetailQueryDto) {
    return this.queries.detail(id);
  }

  // Các gói của một hội viên.
  @Get(":id/memberships")
  @ApiOkResponse({ type: MemberMembershipPageDto })
  memberships(@Param("id") id: string, @Query() query: MemberPaginationDto) {
    return this.queries.memberships(id, query);
  }

  // Các giao dịch của một hội viên.
  @Get(":id/transactions")
  @ApiOkResponse({ type: MemberTransactionPageDto })
  transactions(@Param("id") id: string, @Query() query: MemberPaginationDto) {
    return this.queries.transactions(id, query);
  }

  // Sửa hồ sơ hội viên.
  @Patch(":id")
  @UseFilters(MemberProfileErrorFilter)
  @ApiOkResponse({ type: UpdateMemberResponseDto })
  update(
    @CurrentUser() actor: AuthPrincipal,
    @Param("id") id: string,
    @Body() input: UpdateMemberDto,
  ) {
    return this.members.update(actor, id, input);
  }

  // Tạo hồ sơ hội viên. Idempotency-Key giúp gửi lại không tạo trùng.
  @Post()
  @ApiCreatedResponse({ type: MemberDto })
  @ApiHeader({ name: "Idempotency-Key", required: true })
  async create(
    @CurrentUser() actor: AuthPrincipal,
    @Body() input: CreateMemberDto,
    @IdempotencyKey() key: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.members.create(actor, input, key);
    response.status(result.status);
    return result.body;
  }

  // Liên kết hồ sơ hội viên với tài khoản đăng nhập.
  @Post(":id/link")
  @ApiOkResponse({ type: LinkMemberResponseDto })
  @ApiHeader({ name: "Idempotency-Key", required: true })
  async link(
    @CurrentUser() actor: AuthPrincipal,
    @Param("id") id: string,
    @Body() input: LinkMemberDto,
    @IdempotencyKey() key: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.members.link(actor, id, input, key);
    response.status(result.status);
    return result.body;
  }
}
