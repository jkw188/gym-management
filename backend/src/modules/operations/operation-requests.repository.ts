// Tầng dữ liệu (EN-02 bước 3): nơi duy nhất đọc/ghi collection operation_requests.
// Ghi luôn nhận session rõ ràng để nằm trong transaction của lệnh nghiệp vụ; repository không tự mở transaction.
import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { Operation, OperationRequest } from './schemas/operation-request.schema';
import { FINANCIAL_INDEXES, hasFinancialIndex } from '../../infrastructure/transaction/financial-integrity';

export interface NewOperationRequest {
  actorId: Types.ObjectId;
  operation: Operation;
  clientKey: string;
  requestHash: string;
  resultIds: Record<string, unknown>;
  responseStatus: number;
  responseBody: Record<string, unknown>;
  committedAt: Date;
}

@Injectable()
export class OperationRequestsRepository implements OnModuleInit {
  constructor(
    @InjectModel("OperationRequest")
    private readonly requests: Model<OperationRequest>,
    private readonly config: ConfigService,
  ) {}

  // Dev/test tự tạo index; production chỉ kiểm tra index đã có (giống các repository khác).
  async onModuleInit(): Promise<void> {
    if (this.config.get("nodeEnv") !== "production")
      await this.requests.createIndexes();
    const expected = FINANCIAL_INDEXES.find(
      (item) => item.collection === "operation_requests",
    )!.index;
    if (
      !(await hasFinancialIndex(
        this.requests.db,
        "operation_requests",
        expected,
      ))
    ) {
      throw new Error(
        "DATABASE_INDEXES_REQUIRED: operation_requests must have a full unique index and no TTL; run npm run ensure-indexes",
      );
    }
  }

  // Không truyền session thì đọc dữ liệu đã commit (API lookup).
  findByKey(
    actorId: Types.ObjectId,
    operation: Operation,
    clientKey: string,
    session?: ClientSession,
  ) {
    return this.requests
      .findOne({ actor_id: actorId, operation, client_key: clientKey })
      .session(session ?? null)
      .maxTimeMS(5000)
      .lean()
      .exec();
  }

  // Kiểm tra đơn hàng có thuộc tài khoản này không, trước khi cho xem kết quả lệnh.
  async ownsOrder(accountId: string, orderId: unknown): Promise<boolean> {
    if (
      !(orderId instanceof Types.ObjectId) &&
      !(typeof orderId === "string" && /^[a-f\d]{24}$/i.test(orderId))
    )
      return false;
    const member = await this.requests.db
      .collection("members")
      .findOne(
        { account_id: new Types.ObjectId(accountId) },
        { projection: { _id: 1 } },
      );
    return Boolean(
      member &&
      (await this.requests.db
        .collection("orders")
        .findOne(
          { _id: new Types.ObjectId(String(orderId)), member_id: member._id },
          { projection: { _id: 1 } },
        )),
    );
  }

  // EN-02-D01: chỉ insert trong transaction của lệnh, nên lệnh lỗi rollback thì cũng không còn record.
  async insert(
    record: NewOperationRequest,
    session: ClientSession,
  ): Promise<void> {
    if (!session.inTransaction())
      throw new Error("OPERATION_REQUEST_TRANSACTION_REQUIRED");
    await this.requests.create(
      [
        {
          actor_id: record.actorId,
          operation: record.operation,
          client_key: record.clientKey,
          request_hash: record.requestHash,
          result_ids: record.resultIds,
          response_status: record.responseStatus,
          response_body: record.responseBody,
          committed_at: record.committedAt,
        },
      ],
      { session },
    );
  }
}
