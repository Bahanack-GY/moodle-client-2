import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsNotEmpty, IsNumber, IsOptional, IsString, Matches, MaxLength, Min, ValidateNested,
} from 'class-validator';
import type {
  CalendarEventInput, GradeSubmissionRequest, QuizAnswerDto, SaveQuizAnswersRequest, SaveSubmissionRequest, SendChatMessageRequest,
} from '@mc/types';

class QuizAnswerInput implements QuizAnswerDto {
  /** Moodle question field names: q<uniqueid>:<slot>_<field> */
  @IsString() @Matches(/^q\d+:\d+_[\w:-]*$/) @MaxLength(200) name!: string;
  @IsString() @MaxLength(20_000) value!: string;
}

export class SaveQuizAnswersDto implements SaveQuizAnswersRequest {
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => QuizAnswerInput)
  answers!: QuizAnswerInput[];

  @IsBoolean()
  finish!: boolean;
}

export class GradeSubmissionDto implements GradeSubmissionRequest {
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  grade!: number;

  @IsOptional()
  @IsString()
  @MaxLength(20_000)
  feedback?: string;
}

export class SaveSubmissionDto implements SaveSubmissionRequest {
  @IsString()
  @MaxLength(200_000)
  submissionText!: string;

  @IsIn(['DRAFT', 'SUBMITTED'])
  state!: 'DRAFT' | 'SUBMITTED';
}

export class CalendarEventInputDto implements CalendarEventInput {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  description?: string;

  @IsISO8601()
  timeStart!: string;

  @IsInt()
  @Min(0)
  timeDuration!: number;
}

export class SendChatMessageDto implements SendChatMessageRequest {
  @IsInt()
  @Min(1)
  recipientMoodleUserId!: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  body!: string;
}
