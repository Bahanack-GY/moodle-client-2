import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import type { LoginRequest, ReconnectRequest } from '@mc/types';

export class LoginDto implements LoginRequest {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  username!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  password!: string;
}

export class ReconnectDto implements ReconnectRequest {
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  password!: string;
}
