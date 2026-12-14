import { ApiProperty } from '@nestjs/swagger';
import { z } from 'zod';

export const chatInput = z.strictObject({
  body: z
    .string()
    .trim()
    .min(1)
    .refine((body) => [...body].length <= 2000 && !body.includes('\0')),
});

export const videoStates = ['waiting', 'ready', 'live', 'ended', 'expired', 'unavailable'] as const;

export class VideoVisitDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String, format: 'uuid' }) organizationId!: string;
  @ApiProperty({ type: String }) clinic!: string;
  @ApiProperty({ type: String }) branch!: string;
  @ApiProperty({ type: String }) timezone!: string;
  @ApiProperty({ type: Date }) startsAt!: Date;
  @ApiProperty({ type: Date }) opensAt!: Date;
  @ApiProperty({ type: Date }) closesAt!: Date;
  @ApiProperty({ type: Date }) serverNow!: Date;
  @ApiProperty({ enum: videoStates }) state!: (typeof videoStates)[number];
  @ApiProperty({ enum: ['daily', 'fake'] }) videoMode!: 'daily' | 'fake';
  @ApiProperty({ type: Boolean }) canStart!: boolean;
  @ApiProperty({ type: Boolean }) canChat!: boolean;
  @ApiProperty({ type: Boolean }) visitStarted!: boolean;
}

export class VideoTokenDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Private Daily Prebuilt URL. Null in test mode.',
  })
  roomUrl!: string | null;
}

export class ChatInputDto {
  @ApiProperty({ type: String, minLength: 1, maxLength: 2000 }) body!: string;
}

export class ChatMessageDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String }) body!: string;
  @ApiProperty({ type: Date }) createdAt!: Date;
  @ApiProperty({ type: Boolean }) mine!: boolean;
}

export class ChatPageDto {
  @ApiProperty({ type: [ChatMessageDto] }) items!: ChatMessageDto[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
  @ApiProperty({ type: Boolean }) hasMore!: boolean;
}
