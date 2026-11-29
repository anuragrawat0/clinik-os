import { displayName } from '@clinik/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { z } from 'zod';
import { pageLimit } from '../../core/pagination/cursor';

export const doctorListInput = z.strictObject({
  branchId: z.guid().toLowerCase().optional(),
  active: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  cursor: z.string().optional(),
  limit: pageLimit,
});
export type DoctorListInput = z.infer<typeof doctorListInput>;

export const doctorPatchInput = z
  .strictObject({
    displayName: displayName.refine((name) => name.length <= 200).optional(),
    specialty: z.string().trim().min(1).max(200).nullable().optional(),
    registrationNumber: z.string().trim().min(1).max(200).nullable().optional(),
    defaultSlotMinutes: z.number().int().min(5).max(240).optional(),
    bio: z.string().max(2000).nullable().optional(),
  })
  .refine((data) => Object.keys(data).length > 0);
export type DoctorPatchInput = z.infer<typeof doctorPatchInput>;

export class DoctorPatchDto {
  @ApiPropertyOptional({ type: String, maxLength: 200 }) declare displayName?: string;
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 200 }) declare specialty?:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 200 })
  declare registrationNumber?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 2000 }) declare bio?:
    string | null;
  @ApiPropertyOptional({ type: 'integer', minimum: 5, maximum: 240 })
  declare defaultSlotMinutes?: number;
}

export class DoctorDto {
  @ApiProperty({ type: String, format: 'uuid' }) declare id: string;
  @ApiProperty({ type: String, format: 'uuid' }) declare organizationId: string;
  @ApiProperty({ type: String, format: 'uuid' }) declare userId: string;
  @ApiProperty({ type: String }) declare displayName: string;
  @ApiProperty({ type: String, nullable: true }) declare specialty: string | null;
  @ApiProperty({ type: String, nullable: true }) declare registrationNumber: string | null;
  @ApiProperty({ type: String, nullable: true }) declare bio: string | null;
  @ApiProperty({ type: 'integer' }) declare defaultSlotMinutes: number;
  @ApiProperty({ type: Boolean }) declare isActive: boolean;
  @ApiProperty({ type: String, format: 'date-time' }) declare createdAt: Date;
  @ApiProperty({ type: String, format: 'date-time' }) declare updatedAt: Date;
}

export class DoctorPageDto {
  @ApiProperty({ type: [DoctorDto] }) declare items: DoctorDto[];
  @ApiProperty({ type: String, nullable: true }) declare nextCursor: string | null;
}
