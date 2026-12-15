import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsObject, IsOptional, IsString, IsUUID, ValidateNested } from 'class-validator';
import type { PushEntity, SyncChange, SyncPushRequest } from '@mc/types';

const PUSH_ENTITIES: PushEntity[] = ['assignment_submission', 'calendar_event', 'chat_message', 'submission_grade', 'quiz_attempt'];

export class SyncChangeDto implements SyncChange {
  @IsIn(PUSH_ENTITIES)
  entity!: PushEntity;

  @IsUUID()
  id!: string;

  @IsIn(['upsert', 'delete'])
  op!: 'upsert' | 'delete';

  @IsOptional()
  @IsString()
  baseVersion!: string | null;

  @IsOptional()
  @IsObject()
  data!: Record<string, unknown> | null;
}

export class SyncPushDto implements SyncPushRequest {
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => SyncChangeDto)
  changes!: SyncChangeDto[];
}
